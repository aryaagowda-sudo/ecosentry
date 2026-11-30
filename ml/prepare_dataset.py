"""
EcoSentry Module A - Dataset Builder (A2)

Builds `ml/audio_dataset/{train,validation,test}/{chainsaw,gunshot,vehicle,human,forest,other}/`
using:
1. Auto-downloaded ESC-50 for chainsaw, vehicle, human, forest, and other.
2. User-supplied clips in `ml/raw/gunshot/` (and optional Freesound API download).
3. Group-level splitting by source recording ID so adjacent clips NEVER leak across splits.
"""

import argparse
import io
import os
import zipfile
from pathlib import Path
import pandas as pd
import numpy as np
import requests
import soundfile as sf
from sklearn.model_selection import GroupShuffleSplit
from tqdm import tqdm

from preprocess import load_audio_mono_16k, segment_audio, TARGET_SR

BASE_DIR = Path(__file__).resolve().parent
RAW_DIR = BASE_DIR / "raw"
DATASET_DIR = BASE_DIR / "audio_dataset"

CLASSES = ["chainsaw", "gunshot", "vehicle", "human", "forest", "other"]

ESC50_URL = "https://github.com/karolpiczak/ESC-50/archive/refs/heads/master.zip"

ESC50_CLASS_MAP = {
    "chainsaw": "chainsaw",
    "engine": "vehicle",
    "car_horn": "vehicle",
    "siren": "vehicle",
    "airplane": "vehicle",
    "helicopter": "vehicle",
    "train": "vehicle",
    "footsteps": "human",
    "laughing": "human",
    "coughing": "human",
    "clapping": "human",
    "sneezing": "human",
    "chirping_birds": "forest",
    "insects": "forest",
    "wind": "forest",
    "rain": "forest",
    "crickets": "forest",
    "crow": "forest",
    "thunderstorm": "forest",
    "water_drops": "forest",
    "dog": "other",
    "rooster": "other",
    "frog": "other",
    "clock_tick": "other",
    "door_wood_knock": "other",
    "glass_breaking": "other",
}


def download_esc50() -> Path:
    esc_root = RAW_DIR / "ESC-50-master"
    if (esc_root / "meta" / "esc50.csv").exists():
        print(f"[Dataset] ESC-50 already present at {esc_root}")
        return esc_root

    RAW_DIR.mkdir(parents=True, exist_ok=True)
    print(f"[Dataset] Downloading ESC-50 from {ESC50_URL} ...")
    resp = requests.get(ESC50_URL, timeout=180)
    resp.raise_for_status()
    with zipfile.ZipFile(io.BytesIO(resp.content)) as zf:
        zf.extractall(RAW_DIR)
    print(f"[Dataset] Extracted ESC-50 to {esc_root}")
    return esc_root


def fetch_freesound_gunshots(api_key: str, limit: int = 35) -> None:
    """Optionally download gunshot WAV/MP3 previews from Freesound API v2."""
    out_dir = RAW_DIR / "gunshot"
    out_dir.mkdir(parents=True, exist_ok=True)
    print(f"[Dataset] Querying Freesound API for up to {limit} gunshot clips...")
    search_url = "https://freesound.org/apiv2/search/text/"
    params = {
        "query": "gunshot rifle pistol",
        "filter": "duration:[0.3 TO 8.0]",
        "fields": "id,name,previews",
        "page_size": limit,
        "token": api_key,
    }
    res = requests.get(search_url, params=params, timeout=30)
    res.raise_for_status()
    results = res.json().get("results", [])
    for item in tqdm(results, desc="Downloading gunshots"):
        preview_url = item.get("previews", {}).get("preview-hq-mp3")
        if not preview_url:
            continue
        clip_path = out_dir / f"freesound_{item['id']}.mp3"
        if not clip_path.exists():
            audio_resp = requests.get(preview_url, timeout=30)
            if audio_resp.ok:
                clip_path.write_bytes(audio_resp.content)


def collect_records(esc_root: Path) -> pd.DataFrame:
    records = []

    # 1. ESC-50 mapped records (grouped by src_file to prevent leakage!)
    meta = pd.read_csv(esc_root / "meta" / "esc50.csv")
    for _, row in meta.iterrows():
        mapped = ESC50_CLASS_MAP.get(row["category"])
        if mapped:
            records.append(
                {
                    "path": str(esc_root / "audio" / row["filename"]),
                    "label": mapped,
                    "source_group": f"esc50_{row['src_file']}",
                }
            )

    # 2. Custom local folders in ml/raw/<class>/ (e.g., ml/raw/gunshot/)
    for cls in CLASSES:
        cls_dir = RAW_DIR / cls
        if not cls_dir.exists():
            continue
        for audio_file in cls_dir.rglob("*"):
            if audio_file.suffix.lower() in {".wav", ".mp3", ".ogg", ".flac"}:
                # Group by stem prefix before _seg to keep same-source clips together
                stem_group = audio_file.stem.split("_seg")[0]
                records.append(
                    {
                        "path": str(audio_file),
                        "label": cls,
                        "source_group": f"local_{cls}_{stem_group}",
                    }
                )

    df = pd.DataFrame(records)
    return df


def split_by_group(df: pd.DataFrame) -> pd.DataFrame:
    """Split DataFrame into train (70%), validation (15%), test (15%) grouped by source_group."""
    df = df.copy()
    df["split"] = "train"

    # Split per class while keeping source_group integrity
    for cls, cls_df in df.groupby("label"):
        if len(cls_df) < 3 or cls_df["source_group"].nunique() < 3:
            print(f"[WARN] Class '{cls}' has <3 unique source recordings ({len(cls_df)} files). Assigning to train.")
            continue

        gss1 = GroupShuffleSplit(n_splits=1, test_size=0.30, random_state=42)
        train_idx, temp_idx = next(gss1.split(cls_df, groups=cls_df["source_group"]))
        temp_df = cls_df.iloc[temp_idx]

        if temp_df["source_group"].nunique() >= 2:
            gss2 = GroupShuffleSplit(n_splits=1, test_size=0.50, random_state=42)
            val_rel, test_rel = next(gss2.split(temp_df, groups=temp_df["source_group"]))
            df.loc[temp_df.iloc[val_rel].index, "split"] = "validation"
            df.loc[temp_df.iloc[test_rel].index, "split"] = "test"
        else:
            df.loc[temp_df.index, "split"] = "validation"

    return df


def augment_train_segment(seg: np.ndarray, forest_pool: list[np.ndarray], rng: np.random.Generator) -> list[np.ndarray]:
    """Generate realistic forest-domain augmentations for minority/threat training segments."""
    augmented = []
    # 1. Circular time shift (teaches shift-invariance for gunshots & transient sounds)
    shift = int(rng.integers(int(0.1 * len(seg)), int(0.6 * len(seg))))
    augmented.append(np.roll(seg, shift).astype(np.float32))

    # 2. Slight speed/pitch perturbation (±4%)
    rate = float(rng.choice([0.96, 1.04]))
    idx = np.linspace(0, len(seg) - 1, int(len(seg) / rate))
    warped = np.interp(idx, np.arange(len(seg)), seg)
    if len(warped) < len(seg):
        padded = np.zeros_like(seg)
        padded[: len(warped)] = warped
        warped = padded
    else:
        warped = warped[: len(seg)]
    augmented.append(warped.astype(np.float32))

    # 3. Mix with random forest ambient background at +10 to +18 dB SNR
    if forest_pool:
        bg = forest_pool[int(rng.integers(0, len(forest_pool)))]
        snr_db = float(rng.uniform(10.0, 18.0))
        sig_rms = float(np.sqrt(np.mean(seg ** 2))) + 1e-6
        bg_rms = float(np.sqrt(np.mean(bg ** 2))) + 1e-6
        scale = sig_rms / (bg_rms * (10.0 ** (snr_db / 20.0)))
        mixed = seg + bg * scale
        peak = float(np.max(np.abs(mixed)))
        if peak > 1e-6:
            mixed = mixed / peak
        augmented.append(mixed.astype(np.float32))

    return augmented


def export_segments(df: pd.DataFrame) -> None:
    import shutil
    if DATASET_DIR.exists():
        shutil.rmtree(DATASET_DIR)

    for split in ("train", "validation", "test"):
        for cls in CLASSES:
            (DATASET_DIR / split / cls).mkdir(parents=True, exist_ok=True)

    counts = {s: {c: 0 for c in CLASSES} for s in ("train", "validation", "test")}
    train_forest_pool: list[np.ndarray] = []
    train_augment_candidates: list[tuple[str, str, np.ndarray]] = []

    for _, row in tqdm(df.iterrows(), total=len(df), desc="Preprocessing segments"):
        try:
            y = load_audio_mono_16k(row["path"], sr=TARGET_SR)
            segs = segment_audio(y, min_rms=0.008)
            stem = Path(row["path"]).stem
            for seg_i, seg in enumerate(segs):
                out_name = f"{stem}_seg{seg_i:02d}.wav"
                out_path = DATASET_DIR / row["split"] / row["label"] / out_name
                sf.write(out_path, seg, TARGET_SR)
                counts[row["split"]][row["label"]] += 1

                if row["split"] == "train":
                    if row["label"] == "forest":
                        train_forest_pool.append(seg)
                    elif row["label"] in ("chainsaw", "gunshot"):
                        train_augment_candidates.append((row["label"], f"{stem}_seg{seg_i:02d}", seg))
        except Exception as exc:
            print(f"[WARN] Skipped {row['path']}: {exc}")

    # Balance minority threat classes (chainsaw & gunshot) on train split ONLY
    rng = np.random.default_rng(42)
    for cls, base_name, seg in tqdm(train_augment_candidates, desc="Augmenting chainsaw/gunshot"):
        repeats = 3 if cls == "gunshot" else 2
        for rep in range(repeats):
            augs = augment_train_segment(seg, train_forest_pool, rng)
            for aug_i, aug_seg in enumerate(augs):
                out_name = f"{base_name}_aug{rep}_{aug_i}.wav"
                out_path = DATASET_DIR / "train" / cls / out_name
                sf.write(out_path, aug_seg, TARGET_SR)
                counts["train"][cls] += 1

    print("\n=== Dataset Segment Summary ===")
    for split, cls_counts in counts.items():
        print(f"  {split:10s}: {cls_counts}")


def main():
    parser = argparse.ArgumentParser(description="Build EcoSentry audio dataset")
    parser.add_argument("--freesound-key", type=str, default=os.getenv("FREESOUND_API_KEY", ""))
    parser.add_argument("--skip-esc50", action="store_true")
    args = parser.parse_args()

    if args.freesound_key:
        fetch_freesound_gunshots(args.freesound_key)

    esc_root = RAW_DIR / "ESC-50-master"
    if not args.skip_esc50:
        esc_root = download_esc50()

    df = collect_records(esc_root)
    if df.empty:
        raise RuntimeError("No audio files collected. Ensure ESC-50 or ml/raw/<class>/ has audio.")

    if "gunshot" not in df["label"].values:
        print(
            "\n[IMPORTANT] No 'gunshot' clips found in ml/raw/gunshot/.\n"
            "Add gunshot WAV/MP3 clips to ml/raw/gunshot/ or pass --freesound-key <KEY> before training.\n"
        )

    df = split_by_group(df)
    export_segments(df)


if __name__ == "__main__":
    main()
