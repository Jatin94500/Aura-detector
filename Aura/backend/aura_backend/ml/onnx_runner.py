"""Lightweight CPU-only ONNX Runtime wrapper for AuraFusionNet (<3 ms inference)."""

from __future__ import annotations

import json
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import numpy as np

from . import CLASSES, WIN_LEN

DEFAULT_NORM = {
    "em_scale": 2000.0,
    "rf_scale": 100.0,
    "temp_offset": 30.0,
    "temp_scale": 10.0,
    "delta_scale": 1.0,
}


def _softmax(logits: np.ndarray) -> np.ndarray:
    shifted = logits - np.max(logits)
    exps = np.exp(shifted)
    return exps / np.sum(exps)


class OnnxFusionRunner:
    def __init__(self, model_path: Path, metrics_path: Path) -> None:
        self.model_path = model_path
        self.metrics_path = metrics_path
        self._session = None
        self.norm: Dict[str, float] = dict(DEFAULT_NORM)
        self.metrics: Optional[Dict[str, Any]] = None
        self.output_names: List[str] = []
        self.load()

    def load(self) -> bool:
        self._session = None
        self.metrics = None
        if self.metrics_path.exists():
            try:
                self.metrics = json.loads(self.metrics_path.read_text(encoding="utf-8"))
                norm_cfg = self.metrics.get("normalization")
                if isinstance(norm_cfg, dict):
                    self.norm.update({k: float(v) for k, v in norm_cfg.items() if k in DEFAULT_NORM})
            except Exception:
                self.metrics = None

        if not self.model_path.exists():
            return False

        try:
            import onnxruntime as ort

            opts = ort.SessionOptions()
            opts.intra_op_num_threads = 2
            opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
            self._session = ort.InferenceSession(
                str(self.model_path),
                sess_options=opts,
                providers=["CPUExecutionProvider"],
            )
            self.output_names = [o.name for o in self._session.get_outputs()]
            return True
        except Exception:
            self._session = None
            return False

    @property
    def available(self) -> bool:
        return self._session is not None

    def predict_window(
        self,
        em_series: np.ndarray,
        rf_series: np.ndarray,
        temp_series: np.ndarray,
    ) -> Tuple[str, float, Dict[str, float], Dict[str, float], float]:
        """Run inference on 30-step arrays (em mV, rf hits, temp C)."""
        if self._session is None:
            raise RuntimeError("ONNX model is not loaded")

        n = self.norm
        em = (np.asarray(em_series, dtype=np.float32) / n["em_scale"]).reshape(1, 1, WIN_LEN)
        rf = (np.asarray(rf_series, dtype=np.float32) / n["rf_scale"]).reshape(1, 1, WIN_LEN)
        temp_arr = np.asarray(temp_series, dtype=np.float32)
        temp_delta = temp_arr - temp_arr[0]
        th = np.stack(
            [
                (temp_arr - n["temp_offset"]) / n["temp_scale"],
                temp_delta / n["delta_scale"],
            ],
            axis=0,
        ).reshape(1, 2, WIN_LEN)

        t0 = time.perf_counter()
        outputs = self._session.run(None, {"em": em, "rf": rf, "th": th})
        latency_ms = (time.perf_counter() - t0) * 1000.0

        logits = np.asarray(outputs[0][0], dtype=np.float64)
        probs = _softmax(logits)
        best_idx = int(np.argmax(probs))
        label = CLASSES[best_idx]
        conf = float(probs[best_idx])

        probs_dict = {CLASSES[i]: round(float(probs[i]), 4) for i in range(len(CLASSES))}
        if len(outputs) >= 2:
            w = np.asarray(outputs[1][0], dtype=np.float64)
            attn = {"em": round(float(w[0]), 3), "rf": round(float(w[1]), 3), "thermal": round(float(w[2]), 3)}
        else:
            attn = {"em": 0.34, "rf": 0.33, "thermal": 0.33}

        return label, conf, probs_dict, attn, round(latency_ms, 3)
