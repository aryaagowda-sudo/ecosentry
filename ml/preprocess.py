"""
EcoSentry Module A - Audio Preprocessing & Feature Extraction (Librosa)

Pipeline:
1. Load audio & resample to 16,000 Hz
2. Convert to mono
3. Normalize amplitude
4. Segment into fixed-length windows (0.975s = 15,600 samples for YAMNet compatibility)
5. Compute log-Mel spectrograms & MFCCs for Custom CNN and acoustic analysis
"""

import numpy as np
import librosa

TARGET_SR = 16000
YAMNET_WINDOW_SAMPLES = 15600  # 0.975s at 16 kHz (exact YAMNet frame size)
DEFAULT_HOP_SAMPLES = 7800     # 50% overlap


def load_audio_mono_16k(file_path: str, sr: int = TARGET_SR) -> np.ndarray:
    """Load an audio file, convert to mono, resample to 16 kHz, and peak-normalize."""
    y, _ = librosa.load(file_path, sr=sr, mono=True)
    if len(y) == 0:
        return np.zeros(YAMNET_WINDOW_SAMPLES, dtype=np.float32)
    peak = np.max(np.abs(y))
    if peak > 1e-6:
        y = y / peak
    return y.astype(np.float32)


def segment_audio(
    y: np.ndarray,
    window_samples: int = YAMNET_WINDOW_SAMPLES,
    hop_samples: int = DEFAULT_HOP_SAMPLES,
    min_rms: float = 0.005,
) -> list[np.ndarray]:
    """
    Slice mono waveform into fixed-length segments.
    Pads short clips with zeros; filters near-silent segments unless all segments are silent.
    """
    if len(y) < window_samples:
        padded = np.zeros(window_samples, dtype=np.float32)
        padded[: len(y)] = y
        return [padded]

    segments = []
    for start in range(0, len(y) - window_samples + 1, hop_samples):
        seg = y[start : start + window_samples]
        rms = float(np.sqrt(np.mean(seg ** 2)))
        if rms >= min_rms:
            segments.append(seg.astype(np.float32))

    if not segments:
        segments.append(y[:window_samples].astype(np.float32))

    return segments


def extract_mel_spectrogram(
    y: np.ndarray,
    sr: int = TARGET_SR,
    n_mels: int = 64,
    n_fft: int = 1024,
    hop_length: int = 256,
) -> np.ndarray:
    """
    Compute normalized log-Mel spectrogram (n_mels x time_frames) for Custom CNN input.
    """
    mel = librosa.feature.melspectrogram(
        y=y,
        sr=sr,
        n_fft=n_fft,
        hop_length=hop_length,
        n_mels=n_mels,
        fmin=50.0,
        fmax=sr / 2.0,
    )
    log_mel = librosa.power_to_db(mel, ref=np.max)
    mean = np.mean(log_mel)
    std = np.std(log_mel) + 1e-6
    norm_mel = (log_mel - mean) / std
    return norm_mel.astype(np.float32)


def extract_mfcc(
    y: np.ndarray,
    sr: int = TARGET_SR,
    n_mfcc: int = 40,
) -> np.ndarray:
    """Extract normalized MFCC features."""
    mfcc = librosa.feature.mfcc(y=y, sr=sr, n_mfcc=n_mfcc)
    return ((mfcc - np.mean(mfcc)) / (np.std(mfcc) + 1e-6)).astype(np.float32)
