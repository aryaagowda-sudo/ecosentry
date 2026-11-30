"""
EcoSentry Module A - Approach 1: YAMNet Transfer Learning & TF.js Export (A4 & A5)

1. Loads Google's pretrained YAMNet from TensorFlow Hub
2. Extracts 1024-D embeddings for train/validation/test segments
3. Trains a regularized classifier head with balanced class weighting & LR scheduling
4. Evaluates Precision, Recall, F1-score, and Confusion Matrix
5. Exports the classifier head to TensorFlow.js in `public/models/ecosentry-audio-v1/`
   using a pure-Python Keras -> TF.js layers-model exporter.
"""

import json
import struct
from pathlib import Path
import numpy as np
import soundfile as sf
import tensorflow as tf
import tensorflow_hub as hub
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
MODEL_VERSION = "ecosentry-audio-v2"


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
    reg = tf.keras.regularizers.l2(1e-4)
    model = tf.keras.Sequential(
        [
            tf.keras.layers.Input(shape=(1024,), name="yamnet_embedding"),
            tf.keras.layers.Dense(256, activation="relu", kernel_regularizer=reg, name="dense_1"),
            tf.keras.layers.BatchNormalization(name="bn_1"),
            tf.keras.layers.Dropout(0.35, name="drop_1"),
            tf.keras.layers.Dense(128, activation="relu", kernel_regularizer=reg, name="dense_2"),
            tf.keras.layers.Dropout(0.25, name="drop_2"),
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


def export_keras_to_tfjs(model: tf.keras.Model, export_dir: Path) -> None:
    """Export Sequential Dense+BatchNorm+Dropout Keras model to TF.js layers-model format."""
    export_dir.mkdir(parents=True, exist_ok=True)

    weight_specs = []
    weight_chunks = []

    def add_weight(name: str, arr: np.ndarray):
        arr32 = np.asarray(arr, dtype=np.float32)
        weight_specs.append(
            {"name": name, "shape": list(arr32.shape), "dtype": "float32"}
        )
        weight_chunks.append(arr32.tobytes(order="C"))

    d1_w, d1_b = model.get_layer("dense_1").get_weights()
    add_weight("dense_1/kernel", d1_w)
    add_weight("dense_1/bias", d1_b)

    bn_gamma, bn_beta, bn_mean, bn_var = model.get_layer("bn_1").get_weights()
    add_weight("bn_1/gamma", bn_gamma)
    add_weight("bn_1/beta", bn_beta)
    add_weight("bn_1/moving_mean", bn_mean)
    add_weight("bn_1/moving_variance", bn_var)

    d2_w, d2_b = model.get_layer("dense_2").get_weights()
    add_weight("dense_2/kernel", d2_w)
    add_weight("dense_2/bias", d2_b)

    out_w, out_b = model.get_layer("threat_probs").get_weights()
    add_weight("threat_probs/kernel", out_w)
    add_weight("threat_probs/bias", out_b)

    (export_dir / "group1-shard1of1.bin").write_bytes(b"".join(weight_chunks))

    topology = {
        "format": "layers-model",
        "generatedBy": "keras v2-compat",
        "convertedBy": "EcoSentry Pure-Python Exporter",
        "modelTopology": {
            "class_name": "Sequential",
            "config": {
                "name": "ecosentry_yamnet_head",
                "layers": [
                    {
                        "class_name": "InputLayer",
                        "config": {
                            "batch_input_shape": [None, 1024],
                            "dtype": "float32",
                            "sparse": False,
                            "name": "yamnet_embedding",
                        },
                    },
                    {
                        "class_name": "Dense",
                        "config": {
                            "name": "dense_1",
                            "trainable": True,
                            "dtype": "float32",
                            "units": 256,
                            "activation": "relu",
                            "use_bias": True,
                        },
                    },
                    {
                        "class_name": "BatchNormalization",
                        "config": {
                            "name": "bn_1",
                            "trainable": True,
                            "dtype": "float32",
                            "axis": [1],
                            "momentum": 0.99,
                            "epsilon": 0.001,
                            "center": True,
                            "scale": True,
                        },
                    },
                    {
                        "class_name": "Dropout",
                        "config": {
                            "name": "drop_1",
                            "trainable": True,
                            "dtype": "float32",
                            "rate": 0.35,
                        },
                    },
                    {
                        "class_name": "Dense",
                        "config": {
                            "name": "dense_2",
                            "trainable": True,
                            "dtype": "float32",
                            "units": 128,
                            "activation": "relu",
                            "use_bias": True,
                        },
                    },
                    {
                        "class_name": "Dropout",
                        "config": {
                            "name": "drop_2",
                            "trainable": True,
                            "dtype": "float32",
                            "rate": 0.25,
                        },
                    },
                    {
                        "class_name": "Dense",
                        "config": {
                            "name": "threat_probs",
                            "trainable": True,
                            "dtype": "float32",
                            "units": len(CLASSES),
                            "activation": "softmax",
                            "use_bias": True,
                        },
                    },
                ],
            },
        },
        "weightsManifest": [
            {"paths": ["group1-shard1of1.bin"], "weights": weight_specs}
        ],
    }
    (export_dir / "model.json").write_text(json.dumps(topology))


def balance_training_set(
    X: np.ndarray,
    y: np.ndarray,
    target_per_class: int = 600,
    seed: int = 42,
) -> tuple[np.ndarray, np.ndarray]:
    """Resample training embeddings so every class has an equal 1:1 proportionate count."""
    rng = np.random.default_rng(seed)
    balanced_X = []
    balanced_y = []

    for cls_idx in range(len(CLASSES)):
        idx = np.where(y == cls_idx)[0]
        if len(idx) == 0:
            continue
        if len(idx) >= target_per_class:
            chosen = rng.choice(idx, size=target_per_class, replace=False)
            balanced_X.append(X[chosen])
        else:
            extra_needed = target_per_class - len(idx)
            extra_idx = rng.choice(idx, size=extra_needed, replace=True)
            jitter = rng.normal(0.0, 0.01, size=(extra_needed, X.shape[1])).astype(np.float32)
            balanced_X.append(np.vstack([X[idx], X[extra_idx] + jitter]))
        balanced_y.append(np.full(target_per_class, cls_idx, dtype=y.dtype))

    X_bal = np.vstack(balanced_X)
    y_bal = np.concatenate(balanced_y)
    perm = rng.permutation(len(y_bal))
    return X_bal[perm], y_bal[perm]


def main():
    ARTIFACTS_DIR.mkdir(parents=True, exist_ok=True)
    EXPORT_DIR.mkdir(parents=True, exist_ok=True)

    print("[YAMNet] Loading pretrained YAMNet from TF-Hub...")
    yamnet = hub.load(YAMNET_HANDLE)

    X_train, y_train = load_split_embeddings(yamnet, "train")
    X_val, y_val = load_split_embeddings(yamnet, "validation")
    X_test, y_test = load_split_embeddings(yamnet, "test")

    print(f"[YAMNet] Raw embeddings shapes -> Train: {X_train.shape}, Val: {X_val.shape}, Test: {X_test.shape}")
    if len(X_train) == 0:
        raise RuntimeError("No training embeddings found. Run prepare_dataset.py first.")

    X_train, y_train = balance_training_set(X_train, y_train, target_per_class=600)
    unique_cls, cls_counts = np.unique(y_train, return_counts=True)
    print("[YAMNet] Balanced train distribution:", {CLASSES[int(c)]: int(n) for c, n in zip(unique_cls, cls_counts)})

    present_classes = np.unique(y_train)
    weights = compute_class_weight("balanced", classes=present_classes, y=y_train)
    class_weights = {int(c): float(w) for c, w in zip(present_classes, weights)}

    head = build_classifier_head(len(CLASSES))
    callbacks = [
        tf.keras.callbacks.ReduceLROnPlateau(
            monitor="val_loss" if len(X_val) > 0 else "loss",
            factor=0.5,
            patience=3,
            min_lr=1e-5,
            verbose=1,
        ),
        tf.keras.callbacks.EarlyStopping(
            monitor="val_loss" if len(X_val) > 0 else "loss",
            patience=7,
            restore_best_weights=True,
        ),
    ]

    fit_kwargs = {
        "x": X_train,
        "y": y_train,
        "epochs": 45,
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
    export_keras_to_tfjs(head, EXPORT_DIR)
    metadata = {
        "model_version": MODEL_VERSION,
        "architecture": "yamnet_transfer_head",
        "classes": CLASSES,
        "sample_rate": 16000,
        "window_samples": 15600,
        "default_threshold": 0.45,
    }
    (EXPORT_DIR / "metadata.json").write_text(json.dumps(metadata, indent=2))
    print(f"[YAMNet] Exported TF.js classifier head to {EXPORT_DIR}")


if __name__ == "__main__":
    main()
