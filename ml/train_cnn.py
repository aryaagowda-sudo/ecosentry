"""
EcoSentry Module A - Approach 2: Custom Mel-Spectrogram CNN (A4 & A5)

Trains a 2D Convolutional Neural Network directly on normalized log-Mel spectrograms
for Review 2 quantitative comparison against YAMNet Transfer Learning.
"""

import json
from pathlib import Path
import numpy as np
import soundfile as sf
import tensorflow as tf
from sklearn.metrics import classification_report, confusion_matrix
from sklearn.utils.class_weight import compute_class_weight
import matplotlib.pyplot as plt
import seaborn as sns

from preprocess import extract_mel_spectrogram

BASE_DIR = Path(__file__).resolve().parent
DATASET_DIR = BASE_DIR / "audio_dataset"
ARTIFACTS_DIR = BASE_DIR / "artifacts"

CLASSES = ["chainsaw", "gunshot", "vehicle", "human", "forest", "other"]


def load_mel_split(split: str):
    specs = []
    labels = []
    split_dir = DATASET_DIR / split

    for label_idx, cls in enumerate(CLASSES):
        cls_dir = split_dir / cls
        if not cls_dir.exists():
            continue
        for wav_path in sorted(cls_dir.glob("*.wav")):
            audio, sr = sf.read(wav_path, dtype="float32")
            if sr != 16000:
                continue
            mel = extract_mel_spectrogram(audio, sr=sr)
            specs.append(mel[..., np.newaxis])
            labels.append(label_idx)

    if not specs:
        return np.empty((0, 64, 61, 1), dtype=np.float32), np.empty((0,), dtype=np.int32)

    return np.array(specs, dtype=np.float32), np.array(labels, dtype=np.int32)


def build_custom_cnn(input_shape, num_classes: int = len(CLASSES)) -> tf.keras.Model:
    model = tf.keras.Sequential(
        [
            tf.keras.layers.Input(shape=input_shape, name="log_mel_spectrogram"),
            tf.keras.layers.Conv2D(32, (3, 3), padding="same", activation="relu"),
            tf.keras.layers.BatchNormalization(),
            tf.keras.layers.MaxPooling2D((2, 2)),
            tf.keras.layers.Conv2D(64, (3, 3), padding="same", activation="relu"),
            tf.keras.layers.BatchNormalization(),
            tf.keras.layers.MaxPooling2D((2, 2)),
            tf.keras.layers.Conv2D(128, (3, 3), padding="same", activation="relu"),
            tf.keras.layers.BatchNormalization(),
            tf.keras.layers.GlobalAveragePooling2D(),
            tf.keras.layers.Dropout(0.35),
            tf.keras.layers.Dense(128, activation="relu"),
            tf.keras.layers.Dropout(0.25),
            tf.keras.layers.Dense(num_classes, activation="softmax"),
        ],
        name="ecosentry_custom_mel_cnn",
    )
    model.compile(
        optimizer=tf.keras.optimizers.Adam(learning_rate=1e-3),
        loss="sparse_categorical_crossentropy",
        metrics=["accuracy"],
    )
    return model


def main():
    ARTIFACTS_DIR.mkdir(parents=True, exist_ok=True)

    X_train, y_train = load_mel_split("train")
    X_val, y_val = load_mel_split("validation")
    X_test, y_test = load_mel_split("test")

    if len(X_train) == 0:
        raise RuntimeError("No Mel-spectrogram training data found. Run prepare_dataset.py first.")

    present_classes = np.unique(y_train)
    weights = compute_class_weight("balanced", classes=present_classes, y=y_train)
    class_weights = {int(c): float(w) for c, w in zip(present_classes, weights)}

    cnn = build_custom_cnn(X_train.shape[1:], len(CLASSES))
    callbacks = [
        tf.keras.callbacks.EarlyStopping(
            monitor="val_loss" if len(X_val) > 0 else "loss",
            patience=6,
            restore_best_weights=True,
        )
    ]

    fit_kwargs = {
        "x": X_train,
        "y": y_train,
        "epochs": 35,
        "batch_size": 32,
        "class_weight": class_weights,
        "callbacks": callbacks,
        "verbose": 1,
    }
    if len(X_val) > 0:
        fit_kwargs["validation_data"] = (X_val, y_val)

    cnn.fit(**fit_kwargs)

    if len(X_test) > 0:
        probs = cnn.predict(X_test, verbose=0)
        y_pred = np.argmax(probs, axis=1)
        report = classification_report(
            y_test,
            y_pred,
            labels=list(range(len(CLASSES))),
            target_names=CLASSES,
            output_dict=True,
            zero_division=0,
        )
        cm = confusion_matrix(y_test, y_pred, labels=list(range(len(CLASSES))))

        eval_payload = {
            "model_name": "Custom Mel-Spectrogram CNN",
            "classes": CLASSES,
            "classification_report": report,
            "confusion_matrix": cm.tolist(),
        }
        (ARTIFACTS_DIR / "cnn_eval.json").write_text(json.dumps(eval_payload, indent=2))

        plt.figure(figsize=(8, 6))
        sns.heatmap(cm, annot=True, fmt="d", cmap="Blues", xticklabels=CLASSES, yticklabels=CLASSES)
        plt.title("EcoSentry Custom Mel-CNN Confusion Matrix")
        plt.xlabel("Predicted")
        plt.ylabel("Actual")
        plt.tight_layout()
        plt.savefig(ARTIFACTS_DIR / "cnn_confusion_matrix.png", dpi=150)
        plt.close()

        print("\n=== Custom Mel-CNN Test Set Evaluation ===")
        print(classification_report(y_test, y_pred, labels=list(range(len(CLASSES))), target_names=CLASSES, zero_division=0))


if __name__ == "__main__":
    main()
