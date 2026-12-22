"""Train AuraFusionNet on synthetic or custom ESP32 CSV and export ONNX + metrics.

Usage:
    # Train on generated physics-informed multi-device synthetic dataset:
    python -m aura_backend.ml.train_fusion_net

    # Train on your own recorded ESP32 CSV (columns: window_id,device,step,em_pp,rf_hits,temp_c,label):
    python -m aura_backend.ml.train_fusion_net --csv path/to/custom_esp32.csv --epochs 25
"""

from __future__ import annotations

import argparse
import json
import random
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Dict, List, Tuple

import numpy as np
import pandas as pd
import torch
import torch.nn as nn
from sklearn.metrics import classification_report, confusion_matrix
from torch.utils.data import DataLoader, Dataset

from ..config import DATA_DIR, MODELS_DIR
from . import CLASSES, SHORT_CLASSES, WIN_LEN
from .aura_fusion_net import AuraFusionNet
from .dataset_gen import generate_dataset_csv

NORMALIZATION = {
    "em_scale": 2000.0,
    "rf_scale": 100.0,
    "temp_offset": 30.0,
    "temp_scale": 10.0,
    "delta_scale": 1.0,
}

DEFAULT_SYNTH_CSV = DATA_DIR / "datasets" / "aura_synthetic_dataset.csv"
DEFAULT_PT_PATH = MODELS_DIR / "aura_fusion_best.pt"
DEFAULT_ONNX_PATH = MODELS_DIR / "aura_fusion_net.onnx"
DEFAULT_METRICS_PATH = MODELS_DIR / "aura_fusion_metrics.json"


def _build_tensors(df: pd.DataFrame) -> Tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    em_list, rf_list, th_list, y_list = [], [], [], []
    n = NORMALIZATION
    for _, grp in df.groupby("window_id"):
        grp = grp.sort_values("step")
        if len(grp) != WIN_LEN:
            continue
        em = grp["em_pp"].values.astype(np.float32)
        rf = grp["rf_hits"].values.astype(np.float32)
        temp = grp["temp_c"].values.astype(np.float32)
        temp_delta = temp - temp[0]

        em_list.append((em / n["em_scale"])[None, :])
        rf_list.append((rf / n["rf_scale"])[None, :])
        th_list.append(
            np.stack(
                [
                    (temp - n["temp_offset"]) / n["temp_scale"],
                    temp_delta / n["delta_scale"],
                ],
                axis=0,
            )
        )
        y_list.append(int(grp["label"].iloc[0]))

    return (
        np.array(em_list, dtype=np.float32),
        np.array(rf_list, dtype=np.float32),
        np.array(th_list, dtype=np.float32),
        np.array(y_list, dtype=np.int64),
    )


class AuraDataset(Dataset):
    def __init__(self, tensors: Tuple[np.ndarray, ...], augment: bool = False) -> None:
        self.em, self.rf, self.th, self.y = tensors
        self.augment = augment

    def __len__(self) -> int:
        return len(self.y)

    def __getitem__(self, idx: int):
        em = self.em[idx].copy()
        rf = self.rf[idx].copy()
        th = self.th[idx].copy()
        if self.augment:
            # Amplitude scale (+/-10%), small Gaussian noise, mild time shift
            em = em * np.random.uniform(0.9, 1.1) + np.random.normal(0, 0.02, em.shape)
            rf = np.clip(rf + np.random.normal(0, 0.02, rf.shape), 0.0, 1.5)
            th[0] += np.random.normal(0, 0.05)  # random room temperature shift
            shift = int(np.random.randint(-2, 3))
            if shift != 0:
                em = np.roll(em, shift, axis=-1)
                rf = np.roll(rf, shift, axis=-1)
        return (
            torch.tensor(em, dtype=torch.float32),
            torch.tensor(rf, dtype=torch.float32),
            torch.tensor(th, dtype=torch.float32),
            torch.tensor(self.y[idx], dtype=torch.long),
        )


def train_and_export(
    csv_path: Path | None = None,
    epochs: int = 25,
    windows_per_class: int = 350,
    seed: int = 42,
) -> Dict:
    random.seed(seed)
    np.random.seed(seed)
    torch.manual_seed(seed)

    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")

    if csv_path is None:
        provenance = "synthetic_physics"
        csv_path = DEFAULT_SYNTH_CSV
        gen_stats = generate_dataset_csv(csv_path, windows_per_class_per_device=windows_per_class, seed=seed)
        print(f"Generated {csv_path} -> {gen_stats}")
    else:
        provenance = "custom_hardware_csv"

    df = pd.read_csv(csv_path)
    devices = sorted(df["device"].astype(str).unique().tolist())

    if len(devices) >= 3:
        test_devs = [devices[-1]]
        val_devs = [devices[-2]]
        train_devs = devices[:-2]
    elif len(devices) == 2:
        train_devs = [devices[0]]
        val_devs = [devices[1]]
        test_devs = [devices[1]]
    else:
        # Single-device fallback: split by window_id order (never shuffled overlapping windows!)
        wids = sorted(df["window_id"].unique().tolist())
        n_w = len(wids)
        train_w = set(wids[: int(0.7 * n_w)])
        val_w = set(wids[int(0.7 * n_w) : int(0.85 * n_w)])
        test_w = set(wids[int(0.85 * n_w) :])
        X_tr = _build_tensors(df[df["window_id"].isin(train_w)])
        X_va = _build_tensors(df[df["window_id"].isin(val_w)])
        X_te = _build_tensors(df[df["window_id"].isin(test_w)])
        train_devs, val_devs, test_devs = devices, devices, devices

    if len(devices) >= 2:
        X_tr = _build_tensors(df[df["device"].isin(train_devs)])
        X_va = _build_tensors(df[df["device"].isin(val_devs)])
        X_te = _build_tensors(df[df["device"].isin(test_devs)])

    print(
        f"Split | train={train_devs} ({len(X_tr[3])}) "
        f"| val={val_devs} ({len(X_va[3])}) "
        f"| test={test_devs} ({len(X_te[3])})"
    )

    train_loader = DataLoader(AuraDataset(X_tr, augment=True), batch_size=64, shuffle=True)
    val_loader = DataLoader(AuraDataset(X_va, augment=False), batch_size=64)
    test_loader = DataLoader(AuraDataset(X_te, augment=False), batch_size=64)

    model = AuraFusionNet(num_classes=len(CLASSES)).to(device)
    param_count = int(sum(p.numel() for p in model.parameters()))
    optimizer = torch.optim.AdamW(model.parameters(), lr=1e-3, weight_decay=1e-4)
    scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, T_max=epochs)
    criterion = nn.CrossEntropyLoss()

    DEFAULT_PT_PATH.parent.mkdir(parents=True, exist_ok=True)
    best_val_acc = -1.0
    history: List[Dict[str, float]] = []

    for epoch in range(1, epochs + 1):
        model.train()
        total_loss = 0.0
        for em, rf, th, y in train_loader:
            em, rf, th, y = em.to(device), rf.to(device), th.to(device), y.to(device)
            optimizer.zero_grad()
            logits, _ = model(em, rf, th)
            loss = criterion(logits, y)
            loss.backward()
            optimizer.step()
            total_loss += float(loss.item()) * y.size(0)
        scheduler.step()

        model.eval()
        correct = 0
        total = 0
        with torch.no_grad():
            for em, rf, th, y in val_loader:
                em, rf, th, y = em.to(device), rf.to(device), th.to(device), y.to(device)
                logits, _ = model(em, rf, th)
                preds = logits.argmax(dim=1)
                correct += int((preds == y).sum().item())
                total += int(y.size(0))
        val_acc = correct / max(total, 1)
        train_loss = total_loss / max(len(X_tr[3]), 1)
        history.append({"epoch": epoch, "loss": round(train_loss, 4), "val_acc": round(val_acc, 4)})
        if val_acc > best_val_acc:
            best_val_acc = val_acc
            torch.save(model.state_dict(), DEFAULT_PT_PATH)
        if epoch == 1 or epoch % 5 == 0 or epoch == epochs:
            print(f"Epoch {epoch:02d}/{epochs} | loss={train_loss:.4f} | val_acc={val_acc*100:.2f}%")

    # Evaluate on held-out unseen test device
    model.load_state_dict(torch.load(DEFAULT_PT_PATH, map_location=device, weights_only=True))
    model.eval()

    y_true: List[int] = []
    y_pred: List[int] = []
    attn_by_class: Dict[int, List[np.ndarray]] = {i: [] for i in range(len(CLASSES))}
    with torch.no_grad():
        for em, rf, th, y in test_loader:
            logits, weights = model(em.to(device), rf.to(device), th.to(device))
            preds = logits.argmax(dim=1).cpu().numpy()
            w_np = weights.cpu().numpy()
            y_np = y.numpy()
            y_pred.extend(preds.tolist())
            y_true.extend(y_np.tolist())
            for yi, wi in zip(y_np, w_np):
                attn_by_class[int(yi)].append(wi)

    report = classification_report(
        y_true,
        y_pred,
        labels=list(range(len(CLASSES))),
        target_names=SHORT_CLASSES,
        output_dict=True,
        zero_division=0,
    )
    cm = confusion_matrix(y_true, y_pred, labels=list(range(len(CLASSES)))).tolist()
    test_acc = float(report["accuracy"])

    mean_attention: Dict[str, Dict[str, float]] = {}
    for i, name in enumerate(SHORT_CLASSES):
        arr = np.array(attn_by_class[i]) if attn_by_class[i] else np.zeros((1, 3))
        m = arr.mean(axis=0)
        mean_attention[name] = {
            "em": round(float(m[0]), 3),
            "rf": round(float(m[1]), 3),
            "thermal": round(float(m[2]), 3),
        }

    # Export ONNX opset 17 (classic exporter for reliable dynamic_axes compatibility)
    model_cpu = model.cpu().eval()
    dummy_em = torch.randn(1, 1, WIN_LEN)
    dummy_rf = torch.randn(1, 1, WIN_LEN)
    dummy_th = torch.randn(1, 2, WIN_LEN)
    export_kwargs = dict(
        input_names=["em", "rf", "th"],
        output_names=["logits", "attn_weights"],
        dynamic_axes={
            "em": {0: "batch"},
            "rf": {0: "batch"},
            "th": {0: "batch"},
            "logits": {0: "batch"},
            "attn_weights": {0: "batch"},
        },
        opset_version=17,
    )
    try:
        torch.onnx.export(model_cpu, (dummy_em, dummy_rf, dummy_th), str(DEFAULT_ONNX_PATH), dynamo=False, **export_kwargs)
    except TypeError:
        torch.onnx.export(model_cpu, (dummy_em, dummy_rf, dummy_th), str(DEFAULT_ONNX_PATH), **export_kwargs)

    # Benchmark CPU latency with onnxruntime
    import onnxruntime as ort

    sess = ort.InferenceSession(str(DEFAULT_ONNX_PATH), providers=["CPUExecutionProvider"])
    feed = {"em": dummy_em.numpy(), "rf": dummy_rf.numpy(), "th": dummy_th.numpy()}
    for _ in range(10):
        sess.run(None, feed)
    t0 = time.perf_counter()
    iters = 100
    for _ in range(iters):
        sess.run(None, feed)
    avg_latency_ms = ((time.perf_counter() - t0) * 1000.0) / iters

    per_class = {}
    for cls_name in SHORT_CLASSES:
        row = report[cls_name]
        per_class[cls_name] = {
            "precision": round(float(row["precision"]), 4),
            "recall": round(float(row["recall"]), 4),
            "f1": round(float(row["f1-score"]), 4),
            "support": int(row["support"]),
        }

    metrics = {
        "model_name": "AuraFusionNet",
        "architecture": "Multi-Branch 1D-CNN (EM k=3,5 + RF k=3,5) + BiLSTM (Thermal) + Attention Gate",
        "provenance": provenance,
        "dataset_csv": csv_path.name,
        "trained_at_utc": datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z"),
        "param_count": param_count,
        "onnx_size_kb": round(DEFAULT_ONNX_PATH.stat().st_size / 1024.0, 1),
        "avg_latency_ms": round(avg_latency_ms, 3),
        "window_len": WIN_LEN,
        "fs_hz": 10,
        "epochs": epochs,
        "train_devices": train_devs,
        "val_devices": val_devs,
        "test_devices": test_devs,
        "train_windows": int(len(X_tr[3])),
        "val_windows": int(len(X_va[3])),
        "test_windows": int(len(X_te[3])),
        "best_val_accuracy": round(float(best_val_acc), 4),
        "test_accuracy": round(test_acc, 4),
        "classes": SHORT_CLASSES,
        "per_class": per_class,
        "confusion_matrix": cm,
        "mean_attention": mean_attention,
        "normalization": NORMALIZATION,
        "history": history,
    }
    DEFAULT_METRICS_PATH.write_text(json.dumps(metrics, indent=2), encoding="utf-8")

    print(f"\nExported {DEFAULT_ONNX_PATH} ({metrics['onnx_size_kb']} KB)")
    print(f"Unseen test device ({test_devs}) accuracy: {test_acc*100:.2f}%")
    print(f"Mean ONNX CPU latency: {avg_latency_ms:.3f} ms / window")
    print(classification_report(y_true, y_pred, target_names=SHORT_CLASSES, digits=4, zero_division=0))
    return metrics


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Train AuraFusionNet and export ONNX")
    parser.add_argument("--csv", type=Path, default=None, help="Custom labeled ESP32 CSV")
    parser.add_argument("--epochs", type=int, default=25)
    parser.add_argument("--windows", type=int, default=350, help="Synthetic windows/class/device")
    args = parser.parse_args()
    train_and_export(csv_path=args.csv, epochs=args.epochs, windows_per_class=args.windows)
