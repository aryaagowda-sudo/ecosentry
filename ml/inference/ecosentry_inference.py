"""
EcoSentry Module A — Python Acoustic Inference Module (FastAPI-ready)

Standardizes incoming sensor audio to 16 kHz mono, runs YAMNet + EcoSentry
classifier head inference, applies calibrated unknown-sound rejection, and
returns a structured advisory payload (never auto-confirming an incident).
"""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import librosa
import numpy as np
import tensorflow as tf
import tensorflow_hub as hub

TARGET_SR = 16000
WINDOW_SAMPLES = 15600
HOP_SAMPLES = 7800
THREAT_CLASSES = {"vehicle", "human", "chainsaw", "gunshot"}
YAMNET_HANDLE = "https://tfhub.dev/google/yamnet/1"

DEFAULT_MODEL_DIR = Path(__file__).resolve().parents[2] / "public" / "models" / "ecosentry-audio-v1"


class EcoSentryAudioClassifier:
    """Loads YAMNet + EcoSentry classifier head (TF.js weights or Keras/TFLite)."""

    def __init__(self, model_dir: Path | str = DEFAULT_MODEL_DIR):
        self.model_dir = Path(model_dir)
        meta_path = self.model_dir / "metadata.json"
        if not meta_path.exists():
            raise FileNotFoundError(f"Missing metadata.json in {self.model_dir}")

        meta = json.loads(meta_path.read_text(encoding="utf-8"))
        self.classes: list[str] = meta["classes"]
        self.threshold: float = float(meta.get("default_threshold", 0.45))
        self.model_version: str = meta.get("model_version", "ecosentry-audio-v2")

        self.yamnet = hub.load(YAMNET_HANDLE)
        self._tfjs_weights = self._load_tfjs_weights()

    def _load_tfjs_weights(self) -> dict[str, np.ndarray]:
        model_json = json.loads((self.model_dir / "model.json").read_text(encoding="utf-8"))
        bin_bytes = (self.model_dir / "group1-shard1of1.bin").read_bytes()
        weights: dict[str, np.ndarray] = {}
        offset = 0
        for spec in model_json["weightsManifest"][0]["weights"]:
            count = int(np.prod(spec["shape"]))
            arr = np.frombuffer(bin_bytes, dtype=np.float32, count=count, offset=offset).reshape(spec["shape"])
            weights[spec["name"]] = arr.copy()
            offset += count * 4
        return weights

    def _predict_head_numpy(self, embeddings: np.ndarray) -> np.ndarray:
        w = self._tfjs_weights
        x = np.maximum(0.0, embeddings @ w["dense_1/kernel"] + w["dense_1/bias"])
        x = (
            w["bn_1/gamma"]
            * (x - w["bn_1/moving_mean"])
            / np.sqrt(w["bn_1/moving_variance"] + 1e-3)
            + w["bn_1/beta"]
        )
        x = np.maximum(0.0, x @ w["dense_2/kernel"] + w["dense_2/bias"])
        logits = x @ w["threat_probs/kernel"] + w["threat_probs/bias"]
        exp_logits = np.exp(logits - np.max(logits, axis=-1, keepdims=True))
        return exp_logits / np.sum(exp_logits, axis=-1, keepdims=True)

    @staticmethod
    def preprocess_audio(file_path: str | Path) -> np.ndarray | None:
        try:
            y, _ = librosa.load(str(file_path), sr=TARGET_SR, mono=True)
            if len(y) == 0 or not np.isfinite(y).all():
                return None
            peak = float(np.max(np.abs(y)))
            if peak < 1e-5:
                return None
            return (y / peak).astype(np.float32)
        except Exception:
            return None

    def predict(
        self,
        file_path: str | Path,
        sensor_id: str = "SENSOR_001",
        confidence_threshold: float | None = None,
    ) -> dict[str, Any]:
        thr = self.threshold if confidence_threshold is None else float(confidence_threshold)
        y = self.preprocess_audio(file_path)
        timestamp = datetime.now(timezone.utc).isoformat()

        if y is None:
            return {
                "sensor_id": sensor_id,
                "predicted_class": "unknown",
                "confidence": 0.0,
                "status": "unreadable_audio",
                "verified_incident": False,
                "timestamp": timestamp,
                "model_version": self.model_version,
                "class_probabilities": {},
            }

        _, embeddings, _ = self.yamnet(y)
        frame_probs = self._predict_head_numpy(embeddings.numpy())
        if len(frame_probs) > 1:
            pooled = 0.85 * np.max(frame_probs, axis=0) + 0.15 * np.mean(frame_probs, axis=0)
        else:
            pooled = frame_probs[0]
        pooled = pooled / (float(np.sum(pooled)) + 1e-8)

        best_idx = int(np.argmax(pooled))
        best_conf = float(pooled[best_idx])
        is_uncertain = best_conf < thr
        predicted_class = "unknown" if is_uncertain else self.classes[best_idx]

        if predicted_class in THREAT_CLASSES:
            status = "potential_threat"
        elif predicted_class == "unknown":
            status = "uncertain_review_required"
        else:
            status = "nominal_ambience"

        return {
            "sensor_id": sensor_id,
            "predicted_class": predicted_class,
            "confidence": round(best_conf, 4),
            "status": status,
            "verified_incident": False,  # Ranger/mesh verification always required
            "threshold_used": thr,
            "timestamp": timestamp,
            "model_version": self.model_version,
            "class_probabilities": {
                cls: round(float(pooled[i]), 4) for i, cls in enumerate(self.classes)
            },
        }


def create_fastapi_app():
    """Optional FastAPI wrapper for microservice deployment."""
    from fastapi import FastAPI, File, Form, UploadFile
    import tempfile

    app = FastAPI(title="EcoSentry Acoustic Inference API", version="2.0.0")
    classifier = EcoSentryAudioClassifier()

    @app.post("/predict")
    async def predict_endpoint(
        file: UploadFile = File(...),
        sensor_id: str = Form("SENSOR_001"),
    ):
        suffix = Path(file.filename or "audio.wav").suffix or ".wav"
        with tempfile.NamedTemporaryFile(suffix=suffix, delete=True) as tmp:
            tmp.write(await file.read())
            tmp.flush()
            return classifier.predict(tmp.name, sensor_id=sensor_id)

    return app


if __name__ == "__main__":
    import sys

    clf = EcoSentryAudioClassifier()
    sample = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("public/samples/chainsaw.wav")
    print(json.dumps(clf.predict(sample, sensor_id="SENSOR_001"), indent=2))
