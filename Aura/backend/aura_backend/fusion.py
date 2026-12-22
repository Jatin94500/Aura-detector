"""Multi-modal signal fusion engine supporting three classifiers:

  - onnx_fusion:   AuraFusionNet (Multi-Branch 1D-CNN + BiLSTM + Attention Gate)
                   running via CPU onnxruntime (<3 ms per 3 s window). Auto-selected
                   when `data/models/aura_fusion_net.onnx` exists.
  - hybrid_rules:  interpretable statistical z-score + physical threshold fusion
  - random_forest: scikit-learn RandomForestClassifier (.joblib)
"""

from __future__ import annotations

import math
import threading
import uuid
from collections import deque
from typing import Deque, Dict, List, Optional, Tuple

import numpy as np

from .config import DEFAULT_THRESHOLDS, ONNX_METRICS_PATH, ONNX_MODEL_PATH, RF_MODEL_PATH
from .ml import WIN_LEN
from .ml.onnx_runner import OnnxFusionRunner
from .models import EventLabel, EventPayload, FusionMode, ModalityContribution, TelemetryFrame


class FusionEngine:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.thresholds: Dict[str, float] = dict(DEFAULT_THRESHOLDS)
        self._rf_model = None
        self._rf_classes: List[str] = []
        self._onnx = OnnxFusionRunner(ONNX_MODEL_PATH, ONNX_METRICS_PATH)
        self._try_load_rf()
        self.mode: FusionMode = "onnx_fusion" if self._onnx.available else "hybrid_rules"

        # Rolling windows
        self._em_hist: Deque[float] = deque(maxlen=300)
        self._rf_hist: Deque[float] = deque(maxlen=300)
        self._temp_hist: Deque[Tuple[float, float]] = deque(maxlen=150)
        # Time-indexed 3.5 s buffer for resampling onto 30 uniform 10 Hz steps
        self._win_hist: Deque[Tuple[float, float, float, float]] = deque(maxlen=160)

        # Calibration snapshot
        self._calibrating = False
        self._cal_em: List[float] = []
        self._cal_rf: List[float] = []
        self._cal_temp: List[float] = []
        self._fixed_em_base: Optional[Tuple[float, float]] = None
        self._fixed_rf_base: Optional[Tuple[float, float]] = None

        # Cooldown tracking
        self._last_event_ts_s: Dict[str, float] = {}
        self._state_start_s: float = 0.0
        self._last_state: EventLabel = "Idle / Standby"

    def _try_load_rf(self) -> bool:
        if RF_MODEL_PATH.exists():
            try:
                import joblib

                bundle = joblib.load(RF_MODEL_PATH)
                self._rf_model = bundle["model"]
                self._rf_classes = list(bundle["classes"])
                return True
            except Exception:
                self._rf_model = None
                self._rf_classes = []
        return False

    def reload_models(self) -> Dict[str, bool]:
        with self._lock:
            onnx_ok = self._onnx.load()
            rf_ok = self._try_load_rf()
            if onnx_ok and self.mode == "hybrid_rules":
                self.mode = "onnx_fusion"
            return {"onnx_fusion": onnx_ok, "random_forest": rf_ok}

    @property
    def onnx_available(self) -> bool:
        return self._onnx.available

    @property
    def onnx_metrics(self) -> Optional[Dict]:
        return self._onnx.metrics

    @property
    def rf_available(self) -> bool:
        return self._rf_model is not None

    def set_thresholds(self, updates: Dict[str, float], mode: Optional[FusionMode] = None) -> Dict[str, float]:
        with self._lock:
            for k, v in updates.items():
                if k in self.thresholds and math.isfinite(float(v)):
                    self.thresholds[k] = float(v)
            if mode is not None:
                if mode == "onnx_fusion":
                    if not self._onnx.available:
                        self._onnx.load()
                    self.mode = "onnx_fusion" if self._onnx.available else "hybrid_rules"
                elif mode == "random_forest":
                    if not self.rf_available:
                        self._try_load_rf()
                    self.mode = "random_forest" if self.rf_available else "hybrid_rules"
                else:
                    self.mode = "hybrid_rules"
            return dict(self.thresholds)

    def start_calibration(self) -> None:
        with self._lock:
            self._calibrating = True
            self._cal_em.clear()
            self._cal_rf.clear()
            self._cal_temp.clear()

    def finish_calibration(self) -> Dict[str, float]:
        with self._lock:
            self._calibrating = False
            em_mean = float(np.median(self._cal_em)) if self._cal_em else 120.0
            em_std = float(max(np.std(self._cal_em), 12.0)) if self._cal_em else 18.0
            rf_mean = float(np.median(self._cal_rf)) if self._cal_rf else 2.0
            rf_std = float(max(np.std(self._cal_rf), 2.0)) if self._cal_rf else 2.0
            self._fixed_em_base = (em_mean, em_std)
            self._fixed_rf_base = (rf_mean, rf_std)
            temp_mean = float(np.mean(self._cal_temp)) if self._cal_temp else 0.0
            return {
                "samples": float(len(self._cal_em)),
                "em_baseline_mv": round(em_mean, 2),
                "em_std_mv": round(em_std, 2),
                "rf_baseline_hits": round(rf_mean, 2),
                "rf_std_hits": round(rf_std, 2),
                "temp_baseline_c": round(temp_mean, 2),
            }

    @property
    def is_calibrating(self) -> bool:
        return self._calibrating

    def reset(self) -> None:
        with self._lock:
            self._em_hist.clear()
            self._rf_hist.clear()
            self._temp_hist.clear()
            self._win_hist.clear()
            self._last_event_ts_s.clear()
            self._fixed_em_base = None
            self._fixed_rf_base = None
            self._calibrating = False
            self._last_state = "Idle / Standby"
            self._state_start_s = 0.0

    @staticmethod
    def _robust_stats(values: List[float], min_std: float) -> Tuple[float, float]:
        if len(values) < 8:
            med = float(np.median(values)) if values else 0.0
            return med, min_std
        arr = np.asarray(values, dtype=np.float64)
        med = float(np.median(arr))
        mad = float(np.median(np.abs(arr - med)))
        robust_std = max(1.4826 * mad, min_std)
        return med, robust_std

    def _compute_thermal_slope(self, t_s: float, window_s: float = 10.0) -> Tuple[float, float]:
        pts = [(ts, temp) for ts, temp in self._temp_hist if (t_s - ts) <= window_s]
        if len(pts) < 6:
            return 0.0, 0.0
        xs = np.array([p[0] - pts[0][0] for p in pts], dtype=np.float64)
        ys = np.array([p[1] for p in pts], dtype=np.float64)
        span = float(xs[-1] - xs[0])
        if span < 1.5:
            return 0.0, 0.0
        xm = float(np.mean(xs))
        ym = float(np.mean(ys))
        denom = float(np.sum((xs - xm) ** 2))
        if denom < 1e-6:
            return 0.0, 0.0
        slope = float(np.sum((xs - xm) * (ys - ym)) / denom)
        return slope, float(ys[-1] - ys[0])

    def _resampled_window(self, t_now: float) -> Optional[Tuple[np.ndarray, np.ndarray, np.ndarray]]:
        """Resample past 2.9 s of history onto 30 uniform 10 Hz timestamps."""
        if len(self._win_hist) < 8:
            return None
        hist = list(self._win_hist)
        ts = np.array([h[0] for h in hist], dtype=np.float64)
        if ts[-1] - ts[0] < 1.2:
            return None
        # Ensure strictly non-decreasing timestamps
        grid = np.linspace(t_now - 2.9, t_now, WIN_LEN)
        em = np.interp(grid, ts, np.array([h[1] for h in hist], dtype=np.float64))
        rf = np.interp(grid, ts, np.array([h[2] for h in hist], dtype=np.float64))
        tp = np.interp(grid, ts, np.array([h[3] for h in hist], dtype=np.float64))
        return em, rf, tp

    def process_frame(
        self,
        frame: TelemetryFrame,
        session_id: str,
        device_label: str,
    ) -> Tuple[TelemetryFrame, Optional[EventPayload]]:
        t_s = frame.ts_ms / 1000.0
        with self._lock:
            if self._calibrating:
                self._cal_em.append(frame.em_pp_mv)
                self._cal_rf.append(float(frame.rf_hits))
                if frame.temp_c is not None:
                    self._cal_temp.append(frame.temp_c)

            if self._fixed_em_base is not None:
                em_base, em_std = self._fixed_em_base
            else:
                em_base, em_std = self._robust_stats(list(self._em_hist), min_std=16.0)

            if self._fixed_rf_base is not None:
                rf_base, rf_std = self._fixed_rf_base
            else:
                rf_base, rf_std = self._robust_stats(list(self._rf_hist), min_std=2.5)

            em_delta = frame.em_pp_mv - em_base
            em_z = em_delta / em_std if em_std > 0 else 0.0
            rf_delta = float(frame.rf_hits) - rf_base
            rf_z = rf_delta / rf_std if rf_std > 0 else 0.0

            temp_val = frame.temp_c if frame.temp_c is not None else (
                self._temp_hist[-1][1] if self._temp_hist else 29.5
            )
            if frame.temp_c is not None:
                self._temp_hist.append((t_s, frame.temp_c))
            self._win_hist.append((t_s, frame.em_pp_mv, float(frame.rf_hits), temp_val))
            slope_c_s, delta_c = self._compute_thermal_slope(t_s, window_s=10.0)

            if len(self._em_hist) < 25 or em_z < 3.5:
                self._em_hist.append(frame.em_pp_mv)
            if len(self._rf_hist) < 25 or rf_z < 3.0:
                self._rf_hist.append(float(frame.rf_hits))

            frame.em_baseline_mv = round(em_base, 2)
            frame.em_delta_mv = round(em_delta, 2)
            frame.em_z = round(em_z, 2)
            frame.rf_baseline_hits = round(rf_base, 2)
            frame.rf_z = round(rf_z, 2)
            frame.thermal_slope_c_s = round(slope_c_s, 4)
            frame.thermal_delta_c = round(delta_c, 3)

            label, confidence, contrib, classifier_name, notes, probs, inf_ms = self._classify(
                t_s=t_s,
                frame=frame,
                em_delta=em_delta,
                em_z=em_z,
                rf_delta=rf_delta,
                rf_z=rf_z,
                slope_c_s=slope_c_s,
            )

            frame.active_state = label
            frame.attention = contrib.model_dump()
            frame.class_probs = probs
            frame.inference_ms = inf_ms

            if label != self._last_state:
                self._last_state = label
                self._state_start_s = t_s

            if label == "Idle / Standby":
                return frame, None

            th = self.thresholds
            if confidence < th["rf_min_confidence"]:
                return frame, None

            last_t = self._last_event_ts_s.get(label, -1e9)
            if (t_s - last_t) < th["event_cooldown_s"]:
                return frame, None

            self._last_event_ts_s[label] = t_s
            duration_s = round(max(0.25, t_s - self._state_start_s + 0.25), 2)

            event = EventPayload(
                event_id=f"EV-{uuid.uuid4().hex[:8].upper()}",
                session_id=session_id,
                device_label=device_label,
                ts_utc=frame.ts_utc,
                label=label,
                confidence=round(confidence, 3),
                source=frame.source,
                duration_s=duration_s,
                em_pp_mv=round(frame.em_pp_mv, 2),
                em_delta_mv=round(em_delta, 2),
                em_z=round(em_z, 2),
                rf_hits=int(frame.rf_hits),
                rf_peak_ch=int(frame.rf_peak_ch),
                temp_c=round(frame.temp_c, 2) if frame.temp_c is not None else None,
                thermal_slope_c_s=round(slope_c_s, 4),
                contributions=contrib,
                classifier=classifier_name,
                inference_ms=inf_ms,
                notes=notes,
            )
            return frame, event

    def _classify(
        self,
        t_s: float,
        frame: TelemetryFrame,
        em_delta: float,
        em_z: float,
        rf_delta: float,
        rf_z: float,
        slope_c_s: float,
    ) -> Tuple[EventLabel, float, ModalityContribution, str, str, Optional[Dict[str, float]], Optional[float]]:
        th = self.thresholds

        if self.mode == "onnx_fusion" and self._onnx.available:
            win = self._resampled_window(t_s)
            if win is not None:
                em_w, rf_w, tp_w = win
                raw_label, conf, probs, attn, lat_ms = self._onnx.predict_window(em_w, rf_w, tp_w)
                valid_labels = ("Idle / Standby", "Screen Wake", "Network Burst", "High Processing")
                label: EventLabel = raw_label if raw_label in valid_labels else "Idle / Standby"  # type: ignore
                contrib = ModalityContribution(
                    em=attn["em"],
                    rf=attn["rf"],
                    thermal=attn["thermal"],
                )
                return (
                    label,
                    conf,
                    contrib,
                    "AuraFusionNet (ONNX)",
                    (
                        f"ONNX 1D-CNN+BiLSTM attention p={conf:.2f} in {lat_ms:.2f} ms "
                        f"(attn EM {attn['em']*100:.0f}%, RF {attn['rf']*100:.0f}%, IR {attn['thermal']*100:.0f}%)"
                    ),
                    probs,
                    lat_ms,
                )

        if self.mode == "random_forest" and self._rf_model is not None:
            vec = np.array(
                [[
                    frame.em_pp_mv,
                    em_delta,
                    em_z,
                    float(frame.rf_hits),
                    rf_z,
                    frame.temp_c if frame.temp_c is not None else 29.5,
                    slope_c_s,
                ]],
                dtype=np.float64,
            )
            probs_arr = self._rf_model.predict_proba(vec)[0]
            best_idx = int(np.argmax(probs_arr))
            raw_label = str(self._rf_classes[best_idx])
            conf = float(probs_arr[best_idx])
            valid_labels = ("Idle / Standby", "Screen Wake", "Network Burst", "High Processing")
            label = raw_label if raw_label in valid_labels else "Idle / Standby"  # type: ignore
            em_c = max(0.0, em_z)
            rf_c = max(0.0, rf_z)
            th_c = max(0.0, slope_c_s / max(th["thermal_slope_c_s"], 0.01) * 2.5)
            tot = max(em_c + rf_c + th_c, 1e-6)
            return (
                label,
                conf,
                ModalityContribution(
                    em=round(em_c / tot, 3),
                    rf=round(rf_c / tot, 3),
                    thermal=round(th_c / tot, 3),
                ),
                "RandomForestClassifier (.joblib)",
                f"RF inference p={conf:.2f} (EM z={em_z:.1f}, RF hits={frame.rf_hits}, dT/dt={slope_c_s:+.3f} C/s)",
                {str(c): round(float(p), 4) for c, p in zip(self._rf_classes, probs_arr)},
                None,
            )

        # Hybrid statistical rules fallback
        em_score = max(0.0, em_z / max(th["em_wake_z"], 0.5))
        rf_score = max(0.0, max(rf_delta / max(th["rf_burst_hits"], 1.0), rf_z / max(th["rf_burst_z"], 0.5)))
        th_score = max(0.0, slope_c_s / max(th["thermal_slope_c_s"], 0.005))
        denom = max(em_score + rf_score + th_score, 1e-6)
        contrib = ModalityContribution(
            em=round(em_score / denom, 3),
            rf=round(rf_score / denom, 3),
            thermal=round(th_score / denom, 3),
        )

        if (rf_delta >= th["rf_burst_hits"] or rf_z >= th["rf_burst_z"]) and frame.rf_hits >= 10:
            conf = min(0.97, 0.55 + 0.16 * min(rf_score, 2.0) + 0.06 * min(em_score, 1.5))
            return (
                "Network Burst",
                conf,
                contrib,
                "hybrid_rules_v1",
                f"2.4 GHz RPD burst ({frame.rf_hits} hits, peak ch {frame.rf_peak_ch}) with EM delta {em_delta:+.1f} mV",
                None,
                None,
            )

        if (em_z >= th["em_high_z"] and em_delta >= th["em_high_min_mv"]) and slope_c_s >= th["thermal_slope_c_s"]:
            conf = min(0.96, 0.58 + 0.15 * min(em_score, 1.5) + 0.15 * min(th_score, 1.5))
            return (
                "High Processing",
                conf,
                contrib,
                "hybrid_rules_v1",
                f"Sustained EM (+{em_delta:.1f} mV, z={em_z:.1f}) paired with thermal rise ({slope_c_s:+.3f} C/s)",
                None,
                None,
            )

        if em_z >= th["em_wake_z"] and em_delta >= th["em_wake_min_mv"]:
            conf = min(0.94, 0.56 + 0.18 * min(em_score, 2.0))
            return (
                "Screen Wake",
                conf,
                contrib,
                "hybrid_rules_v1",
                f"Sharp near-field EM transient (+{em_delta:.1f} mV p-p, z={em_z:.1f}) with flat RF/thermal",
                None,
                None,
            )

        return (
            "Idle / Standby",
            0.9,
            contrib,
            "hybrid_rules_v1",
            "Signals within calibrated baseline envelope",
            None,
            None,
        )
