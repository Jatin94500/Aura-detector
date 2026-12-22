"""Physics-informed multi-modal hardware simulator for UI testing and demos.

Matches the exact physical scales of `aura_backend.ml.dataset_gen` (LM358L 101x
AC stage 0-2000 mV p-p, nRF24L01 125-channel RPD hits, MLX90614 0.02 C steps) at
10 Hz so AuraFusionNet runs genuine real-time inference over sliding 3 s windows.
Always stamps `source="simulator"` so demos are never confused with live hardware.
"""

from __future__ import annotations

import json
import math
import random
import threading
import time
from typing import Callable, List, Literal, Optional, Tuple

from .models import SensorHealth, TelemetryFrame
from .pqc_signer import utc_now_iso

Scenario = Literal["mixed_forensic", "idle_baseline", "burst_stress"]

_MIXED_SCRIPT: List[Tuple[float, str]] = [
    (5.0, "Idle / Standby"),
    (3.5, "Screen Wake"),
    (4.5, "Idle / Standby"),
    (6.0, "Network Burst"),
    (4.0, "Idle / Standby"),
    (9.0, "High Processing"),
    (5.0, "Idle / Standby"),
    (3.5, "Screen Wake"),
    (5.5, "Network Burst"),
]

_BURST_SCRIPT: List[Tuple[float, str]] = [
    (3.0, "Idle / Standby"),
    (3.5, "Screen Wake"),
    (5.0, "Network Burst"),
    (7.5, "High Processing"),
    (3.0, "Idle / Standby"),
]


class HardwareSimulator:
    def __init__(self, on_frame: Callable[[TelemetryFrame], None]) -> None:
        self._on_frame = on_frame
        self._stop_evt = threading.Event()
        self._lock = threading.Lock()
        self._thread: Optional[threading.Thread] = None
        self.running = False
        self.scenario: Scenario = "mixed_forensic"
        self.interval_ms = 100  # 10 Hz matching AuraFusionNet training FS
        self._seq = 0
        self._temp_c = 29.6
        self._amb_c = 26.2
        self._rng = random.Random(3108)
        self._prev_label = "Idle / Standby"
        self._label_t0 = 0.0
        self._override_label: Optional[str] = None
        self._override_t0 = 0.0
        self._override_until = 0.0

    def start(self, scenario: Scenario = "mixed_forensic", interval_ms: int = 100) -> None:
        self.stop()
        self.scenario = scenario
        self.interval_ms = max(80, min(500, interval_ms))
        self._seq = 0
        self._temp_c = 29.6
        self._prev_label = "Idle / Standby"
        self._label_t0 = 0.0
        with self._lock:
            self._override_label = None
            self._override_until = 0.0
            self._override_t0 = 0.0
        self._stop_evt.clear()
        self.running = True
        self._thread = threading.Thread(target=self._run, name="aura-sim", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop_evt.set()
        self.running = False
        with self._lock:
            self._override_label = None
            self._override_until = 0.0
            self._override_t0 = 0.0
        if self._thread is not None and self._thread.is_alive():
            self._thread.join(timeout=1.5)
        self._thread = None

    def inject_event(self, label: str, duration_s: float = 4.0) -> None:
        allowed = {"Screen Wake", "Network Burst", "High Processing", "Idle / Standby"}
        if label not in allowed:
            raise ValueError(f"Unsupported event label: {label}")
        dur = max(0.5, min(30.0, float(duration_s)))
        now = time.monotonic()
        with self._lock:
            self._override_label = label
            self._override_t0 = now
            self._override_until = now + dur

    def _active_label(self, elapsed_s: float) -> str:
        if self.scenario == "idle_baseline":
            return "Idle / Standby"
        script = _BURST_SCRIPT if self.scenario == "burst_stress" else _MIXED_SCRIPT
        cycle = sum(d for d, _ in script)
        pos = elapsed_s % cycle
        acc = 0.0
        for dur, label in script:
            acc += dur
            if pos <= acc:
                return label
        return "Idle / Standby"

    def _make_bins(self, label: str) -> Tuple[List[int], List[int], int, int, int]:
        bins = [0] * 25
        # Light ambient 2.4 GHz beacons (ch 1 -> bin 2, ch 6 -> bin 7, ch 11 -> bin 12)
        for b in (2, 7, 12):
            if self._rng.random() < 0.25:
                bins[b] = self._rng.randint(1, 2)
        if label == "Network Burst":
            center = self._rng.choice([2, 7, 12])
            for offset in (-2, -1, 0, 1, 2):
                idx = center + offset
                if 0 <= idx < 25:
                    bins[idx] += self._rng.randint(6, 12 if offset == 0 else 8)
            for ble_bin in (0, 5, 16):
                bins[ble_bin] += self._rng.randint(2, 5)
        elif label == "High Processing":
            if self._rng.random() < 0.35:
                bins[7] += self._rng.randint(2, 5)
        elif label == "Screen Wake":
            if self._rng.random() < 0.30:
                bins[12] += self._rng.randint(1, 3)

        # Derive 125-channel energy spectrum (0-5 per MHz, 2400-2524 MHz) matching aura_trace.py
        spectrum_125 = [0] * 125
        for b_idx, val in enumerate(bins):
            if val <= 0:
                continue
            for sub in range(5):
                ch = b_idx * 5 + sub
                if sub == 2:
                    lvl = min(5, max(1, round(val / 2.2)))
                else:
                    raw_lvl = val / 2.8 - abs(sub - 2) * 0.6 + self._rng.uniform(-0.4, 0.5)
                    lvl = min(5, max(0, round(raw_lvl)))
                spectrum_125[ch] = lvl

        total_hits = min(125, sum(bins))
        active_ch = sum(1 for v in spectrum_125 if v > 0)
        max_v = max(spectrum_125)
        peak_ch = spectrum_125.index(max_v) if max_v > 0 else -1
        return bins, spectrum_125, total_hits, active_ch, peak_ch

    def _run(self) -> None:
        t0 = time.monotonic()
        while not self._stop_evt.is_set():
            now_mono = time.monotonic()
            elapsed = now_mono - t0
            dt = self.interval_ms / 1000.0
            override_age: Optional[float] = None
            with self._lock:
                if self._override_label is not None and now_mono < self._override_until:
                    label = self._override_label
                    override_age = now_mono - self._override_t0
                else:
                    if self._override_label is not None:
                        self._override_label = None
                        self._override_until = 0.0
                    label = self._active_label(elapsed)
            if override_age is not None:
                self._prev_label = label
                self._label_t0 = elapsed - override_age
                age = override_age
            else:
                if label != self._prev_label:
                    self._prev_label = label
                    self._label_t0 = elapsed
                age = elapsed - self._label_t0
            self._seq += 1

            em_dc = 1650.0 + 4.0 * math.sin(elapsed * 0.2) + self._rng.gauss(0, 2.0)
            em_floor = 120.0 + self._rng.gauss(0, 14.0)

            bins, spectrum_125, rf_hits, rf_ch, rf_peak = self._make_bins(label)

            if label == "Screen Wake":
                # Sharp backlight boost-converter spike decaying over ~0.4 s
                spike = 1150.0 * math.exp(-age / 0.42)
                em_pp = em_floor + spike + 190.0 + self._rng.gauss(0, 32.0)
                target_temp = 29.75
                tau = 16.0
            elif label == "Network Burst":
                burst = 430.0 if rf_hits >= 18 else 140.0
                em_pp = em_floor + burst + self._rng.gauss(0, 40.0)
                target_temp = 30.15
                tau = 15.0
            elif label == "High Processing":
                ripple = 110.0 * math.sin(2.0 * math.pi * 2.4 * elapsed)
                em_pp = em_floor + 760.0 + ripple + self._rng.gauss(0, 75.0)
                target_temp = 32.4
                tau = 5.5
            else:
                em_pp = em_floor
                target_temp = 29.5
                tau = 8.0

            em_pp = max(8.0, min(2000.0, em_pp))
            em_rms = em_pp / 2.85 + abs(self._rng.gauss(0, 2.5))
            self._temp_c += (target_temp - self._temp_c) * (dt / tau) + self._rng.gauss(0, 0.015)
            temp_q = round(round(self._temp_c / 0.02) * 0.02, 2)

            raw_obj = {
                "type": "frame",
                "seq": self._seq,
                "t": int(elapsed * 1000),
                "em_pp": round(em_pp, 2),
                "em_rms": round(em_rms, 2),
                "em_dc": round(em_dc, 1),
                "rf_hits": rf_hits,
                "rf_ch": rf_ch,
                "rf_peak_ch": rf_peak,
                "rf_bins": bins,
                "temp_c": temp_q,
                "amb_c": round(self._amb_c, 2),
                "i2c": {"ads": True, "mlx": True, "oled": False},
                "nrf": True,
            }

            frame = TelemetryFrame(
                seq=self._seq,
                ts_utc=utc_now_iso(),
                ts_ms=int(time.time() * 1000),
                source="simulator",
                em_pp_mv=round(em_pp, 2),
                em_rms_mv=round(em_rms, 2),
                em_dc_mv=round(em_dc, 1),
                rf_hits=rf_hits,
                rf_active_ch=rf_ch,
                rf_peak_ch=rf_peak,
                rf_bins=bins,
                rf_spectrum_125=spectrum_125,
                temp_c=temp_q,
                amb_c=round(self._amb_c, 2),
                ground_truth=label,
                sensors=SensorHealth(ads1115=True, mlx90614=True, nrf24l01=True, oled_ssd1306=False),
                raw_line=json.dumps(raw_obj, separators=(",", ":")),
            )
            self._on_frame(frame)
            self._stop_evt.wait(dt)
