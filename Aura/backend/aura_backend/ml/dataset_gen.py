"""Physics-informed multi-device synthetic dataset generator for AURA-TRACE.

Matches the sub-INR-3,000 hardware build:
  - Copper Loop -> LM358L (101x AC gain, 1.65V bias) -> ADS1115 (16-bit, 0-2000 mV p-p)
  - nRF24L01 125-channel 2.4 GHz RPD sweep (0-125 hits)
  - MLX90614 contactless IR sensor (0.02 C quantization steps)

Simulates 4 distinct virtual phones (`Phone_A`..`Phone_D`) with different EM floors,
gains, probe-distance attenuation, RF bias, and ambient temperatures so cross-device
generalization can be measured honestly on held-out `Phone_D`.
"""

from __future__ import annotations

import csv
import random
from pathlib import Path
from typing import Dict, List, Tuple

import numpy as np

from . import FS_HZ, SHORT_CLASSES, WIN_LEN

DEVICES: Dict[str, Dict[str, float]] = {
    "Phone_A": {"em_gain": 1.00, "em_floor": 120.0, "rf_bias": 1.00, "temp_base": 29.5},
    "Phone_B": {"em_gain": 0.75, "em_floor": 95.0, "rf_bias": 0.80, "temp_base": 31.0},
    "Phone_C": {"em_gain": 1.25, "em_floor": 150.0, "rf_bias": 1.20, "temp_base": 28.0},
    "Phone_D": {"em_gain": 0.90, "em_floor": 110.0, "rf_bias": 1.10, "temp_base": 30.2},  # Held-out test
}


def generate_window(
    label_idx: int,
    dev_cfg: Dict[str, float],
    rng: np.random.Generator,
) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    t = np.arange(WIN_LEN, dtype=np.float64) / FS_HZ
    gain = dev_cfg["em_gain"] * rng.uniform(0.85, 1.15)  # probe distance variation (1-2 cm)
    floor = dev_cfg["em_floor"] + rng.normal(0, 15.0)
    t_base = dev_cfg["temp_base"] + rng.normal(0, 1.2)

    em = floor + rng.normal(0, 18.0, WIN_LEN)
    rf = rng.poisson(lam=1.8 * dev_cfg["rf_bias"], size=WIN_LEN).astype(np.float64)
    temp = t_base + rng.normal(0, 0.02, WIN_LEN)

    if label_idx == 0:  # Idle
        if rng.random() < 0.25:
            idx = int(rng.integers(0, WIN_LEN))
            rf[idx] += int(rng.integers(3, 9))

    elif label_idx == 1:  # Screen Wake
        onset = int(rng.integers(3, 18))
        amp = rng.uniform(700.0, 1600.0) * gain
        decay = np.exp(-np.maximum(0.0, t - t[onset]) / rng.uniform(0.25, 0.6))
        spike = np.where(np.arange(WIN_LEN) >= onset, amp * decay, 0.0)
        screen_on_floor = np.where(
            np.arange(WIN_LEN) >= onset,
            rng.uniform(140.0, 260.0) * gain,
            0.0,
        )
        em += spike + screen_on_floor + rng.normal(0, 35.0, WIN_LEN)
        rf += rng.poisson(lam=2.5, size=WIN_LEN)
        temp += np.linspace(0.0, rng.uniform(0.01, 0.06), WIN_LEN)

    elif label_idx == 2:  # Network Burst
        n_bursts = int(rng.integers(2, 5))
        for _ in range(n_bursts):
            start = int(rng.integers(0, WIN_LEN - 5))
            dur = int(rng.integers(3, 8))
            end = min(WIN_LEN, start + dur)
            burst_strength = rng.uniform(25.0, 75.0) * dev_cfg["rf_bias"]
            rf[start:end] += rng.uniform(0.6, 1.2, end - start) * burst_strength
            em[start:end] += rng.uniform(250.0, 650.0, end - start) * gain
        temp += np.linspace(0.0, rng.uniform(0.04, 0.14), WIN_LEN)

    elif label_idx == 3:  # High Processing
        cpu_level = rng.uniform(450.0, 1100.0) * gain
        ripple = (
            120.0
            * gain
            * np.sin(2.0 * np.pi * rng.uniform(1.5, 3.5) * t + rng.uniform(0.0, 6.28))
        )
        em += cpu_level + ripple + rng.normal(0, 95.0 * gain, WIN_LEN)
        temp_rise = rng.uniform(0.25, 0.85)
        tau = rng.uniform(1.2, 2.5)
        temp += temp_rise * (1.0 - np.exp(-t / tau))
        if rng.random() < 0.35:
            rf += rng.poisson(lam=4.0, size=WIN_LEN)

    # Realistic hardware limits: LM358L 3.3V swing (0..2000 mV), nRF24L01 125ch, MLX90614 0.02C step
    em = np.clip(em, 0.0, 2000.0)
    rf = np.clip(np.round(rf), 0.0, 125.0)
    temp = np.round(temp / 0.02) * 0.02

    return em, rf, temp


def generate_dataset_csv(
    out_path: Path,
    windows_per_class_per_device: int = 350,
    seed: int = 42,
) -> Dict[str, int]:
    random.seed(seed)
    rng = np.random.default_rng(seed)
    out_path.parent.mkdir(parents=True, exist_ok=True)

    window_id = 0
    total_rows = 0
    with out_path.open("w", encoding="utf-8", newline="") as fh:
        writer = csv.writer(fh)
        writer.writerow(["window_id", "device", "step", "em_pp", "rf_hits", "temp_c", "label"])
        for dev_name, dev_cfg in DEVICES.items():
            for label_idx in range(len(SHORT_CLASSES)):
                for _ in range(windows_per_class_per_device):
                    em, rf, temp = generate_window(label_idx, dev_cfg, rng)
                    for step in range(WIN_LEN):
                        writer.writerow([
                            window_id,
                            dev_name,
                            step,
                            f"{em[step]:.2f}",
                            int(rf[step]),
                            f"{temp[step]:.2f}",
                            label_idx,
                        ])
                        total_rows += 1
                    window_id += 1

    return {"windows": window_id, "rows": total_rows, "devices": len(DEVICES)}
