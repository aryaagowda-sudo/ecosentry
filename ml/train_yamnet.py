"""
EcoSentry Module A - Approach 1: YAMNet Transfer Learning & TF.js Export (A4 & A5)

1. Loads Google's pretrained YAMNet from TensorFlow Hub
2. Extracts 1024-D embeddings for train/validation/test segments
3. Trains a lightweight classifier head with class weighting
4. Evaluates Precision, Recall, F1-score, and Confusion Matrix
5. Exports the classifier head to TensorFlow.js in `public/models/ecosentry-audio-v1/`
"""

import json
from pathlib import Path
import numpy as np
import soundfile as sf
import tensorflow as tf
import tensorflow_hub as hub
import tensorflowjs as tfjs
from sklearn.metrics import classification_report, confusion_matrix
from sklearn.utils.class_weight import compute_class_weight
import matplotlib.pyplot as plt
import seaborn as sns

BASE_DIR = Path(__file__).resolve().parent
DATASET_DIR = BASE_DIR / "audio_dataset"
ARTIFACTS_DIR = BASE_DIR / "artifacts"
EXPORT_DIR = BASE_DIR.parent / "public" / "models" / "ecosentry-audio-v1"

CLASSES = ["chainsaw", "gunshot", "vehicle", "human", "forest", "other"]
YAMNET_HANDLE = "https://tfhub.dev/google/yamnet/1"
MODEL_VERSION = "ecosentry-audio-v1"


def load_split_embeddings(yamnet_model, split: str):
    embeddings_list = []
    labels_list = []
    split_dir = DATASET_DIR / split

    for label_idx, cls in enumerate(CLASSES):
        cls_dir = split_dir / cls
        if not cls_dir.exists():
            continue
        wav_files = sorted(cls_dir.glob("*.wav"))
        for wav_path in wav_files:
            audio, sr = sf.read(wav_path, dtype="float32")
            if sr != 16000:
                continue
            _, embeddings, _ = yamnet_model(audio)
            # Average frame embeddings over the 0.975s segment -> (1024,)
            mean_emb = tf.reduce_mean(embeddings, axis=0).numpy()
            embeddings_list.append(mean_emb)
            labels_list.append(label_idx)

    if not embeddings_list:
        return np.empty((0, 1024), dtype=np.float32), np.empty((0,), dtype=np.int32)

    return np.array(embeddings_list, dtype=np.float32), np.array(labels_list, dtype=np.int32)


def build_classifier_head(num_classes: int = len(CLASSES)) -> tf.keras.Model:
    model = tf.keras.Sequential(
        [
            tf.keras.layers.Input(shape=(1024,), name="yamnet_embedding"),
            tf.keras.layers.Dense(256, activation="relu"),
            tf.keras.layers.BatchNormalization(),
            tf.keras.layers.Dropout(0.35),
            tf.keras.layers.Dense(128, activation="relu"),
            tf.keras.layers.Dropout(0.25),
            tf.keras.layers.Dense(num_classes, activation="softmax", name="threat_probs"),
        ],
        name="ecosentry_yamnet_head",
    )
    model.compile(
        optimizer=tf.keras.optimizers.Adam(learning_rate=1e-3),
        loss="sparse_categorical_crossentropy",
        metrics=["accuracy"],
    )
    return model


def main():
    ARTIFACTS_DIR.mkdir(parents=True, exist_ok=True)
    EXPORT_DIR.mkdir(parents=True, exist_ok=True)

    print("[YAMNet] Loading pretrained YAMNet from TF-Hub...")
    yamnet = hub.load(YAMNET_HANDLE)

    X_train, y_train = load_split_embeddings(yamnet, "train")
    X_val, y_val = load_split_embeddings(yamnet, "validation")
    X_test, y_test = load_split_embeddings(yamnet, "test")

    print(f"[YAMNet] Embeddings shapes -> Train: {X_train.shape}, Val: {X_val.shape}, Test: {X_test.shape}")
    if len(X_train) == 0:
        raise RuntimeError("No training embeddings found. Run prepare_dataset.py first.")

    present_classes = np.unique(y_train)
    weights = compute_class_weight("balanced", classes=present_classes, y=y_train)
    class_weights = {int(c): float(w) for c, w in zip(present_classes, weights)}

    head = build_classifier_head(len(CLASSES))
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
        "epochs": 40,
        "batch_size": 32,
        "class_weight": class_weights,
        "callbacks": callbacks,
        "verbose": 1,
    }
    if len(X_val) > 0:
        fit_kwargs["validation_data"] = (X_val, y_val)

    head.fit(**fit_kwargs)

    # Evaluate on held-out test set
    if len(X_test) > 0:
        probs = head.predict(X_test, verbose=0)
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
            "model_name": "YAMNet Transfer Learning",
            "model_version": MODEL_VERSION,
            "classes": CLASSES,
            "classification_report": report,
            "confusion_matrix": cm.tolist(),
        }
        (ARTIFACTS_DIR / "yamnet_eval.json").write_text(json.dumps(eval_payload, indent=2))

        plt.figure(figsize=(8, 6))
        sns.heatmap(cm, annot=True, fmt="d", cmap="Greens", xticklabels=CLASSES, yticklabels=CLASSES)
        plt.title(f"EcoSentry YAMNet Head Confusion Matrix ({MODEL_VERSION})")
        plt.xlabel("Predicted")
        plt.ylabel("Actual")
        plt.tight_layout()
        plt.savefig(ARTIFACTS_DIR / "yamnet_confusion_matrix.png", dpi=150)
        plt.close()

        print("\n=== YAMNet Test Set Evaluation ===")
        print(classification_report(y_test, y_pred, labels=list(range(len(CLASSES))), target_names=CLASSES, zero_division=0))

    # Export classifier head to TensorFlow.js
    tfjs.converters.save_keras_model(head, str(EXPORT_DIR))
    metadata = {
        "model_version": MODEL_VERSION,
        "architecture": "yamnet_transfer_head",
        "classes": CLASSES,
        "sample_rate": 16000,
        "window_samples": 15600,
        "default_threshold": 0.65,
    }
    (EXPORT_DIR / "metadata.json").write_text(json.dumps(metadata, indent=2))
    print(f"[YAMNet] Exported TF.js classifier head to {EXPORT_DIR}")


if __name__ == "__main__":
    main()
