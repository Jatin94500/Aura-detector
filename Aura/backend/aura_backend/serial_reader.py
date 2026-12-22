"""ESP32 USB Serial reader with NDJSON + CSV parsing and two-way commands."""

from __future__ import annotations

import json
import math
import threading
import time
from typing import Callable, Dict, List, Optional

import serial
import serial.tools.list_ports

from .models import SensorHealth, SerialPortInfo, TelemetryFrame
from .pqc_signer import utc_now_iso


def list_serial_ports() -> List[SerialPortInfo]:
    ports = []
    for p in serial.tools.list_ports.comports():
        ports.append(
            SerialPortInfo(
                device=p.device,
                description=p.description or "Serial Device",
                hwid=p.hwid or "",
            )
        )
    return ports


def parse_serial_line(line: str, fallback_seq: int) -> Optional[TelemetryFrame]:
    """Parse NDJSON, key-value (`EM:<val>,RF:<hits>,TEMP:<degC>`), 5-field 125-ch CSV, or legacy CSV."""
    text = line.strip()
    if not text or text.startswith("#") or text.lower().startswith("ms"):
        return None

    now_ms = int(time.time() * 1000)

    if text.startswith("{"):
        try:
            obj = json.loads(text)
        except json.JSONDecodeError:
            return None
        if obj.get("type") not in (None, "frame"):
            return None
        i2c = obj.get("i2c") or {}
        bins = obj.get("rf_bins")
        if isinstance(bins, list) and len(bins) == 25:
            rf_bins = [int(x) for x in bins]
        else:
            rf_bins = [0] * 25
        raw_spec = obj.get("rf_spectrum_125")
        if isinstance(raw_spec, list) and len(raw_spec) == 125:
            rf_spec_125 = [max(0, min(5, int(x))) for x in raw_spec]
        else:
            rf_spec_125 = [0] * 125
        temp_val = obj.get("temp_c")
        amb_val = obj.get("amb_c")
        return TelemetryFrame(
            seq=int(obj.get("seq", fallback_seq)),
            ts_utc=utc_now_iso(),
            ts_ms=now_ms,
            source="serial",
            em_pp_mv=float(obj.get("em_pp", 0.0)),
            em_rms_mv=float(obj.get("em_rms", 0.0)),
            em_dc_mv=float(obj.get("em_dc", 0.0)),
            rf_hits=int(obj.get("rf_hits", 0)),
            rf_active_ch=int(obj.get("rf_ch", 0)),
            rf_peak_ch=int(obj.get("rf_peak_ch", -1)),
            rf_bins=rf_bins,
            rf_spectrum_125=rf_spec_125,
            temp_c=float(temp_val) if temp_val is not None else None,
            amb_c=float(amb_val) if amb_val is not None else None,
            sensors=SensorHealth(
                ads1115=bool(i2c.get("ads", False)),
                mlx90614=bool(i2c.get("mlx", False)),
                nrf24l01=bool(obj.get("nrf", False)),
                oled_ssd1306=bool(i2c.get("oled", False)),
            ),
            raw_line=text,
        )

    # Key-value format: EM:<val>,RF:<hits>,TEMP:<degC>
    if ":" in text and "," in text:
        kv: Dict[str, str] = {}
        valid_kv = True
        for part in text.split(","):
            if ":" not in part:
                valid_kv = False
                break
            k, v = part.split(":", 1)
            kv[k.strip().upper()] = v.strip()
        if valid_kv and "EM" in kv and "RF" in kv and "TEMP" in kv:
            try:
                em_pp = float(kv["EM"])
                rf_hits = int(float(kv["RF"]))
                if not math.isfinite(em_pp):
                    return None
                temp_raw = kv["TEMP"]
                if temp_raw.upper() in ("", "NA", "N/A", "NAN", "NULL", "NONE"):
                    temp_c: Optional[float] = None
                else:
                    parsed_temp = float(temp_raw)
                    temp_c = parsed_temp if (math.isfinite(parsed_temp) and parsed_temp > -20) else None
            except ValueError:
                return None
            return TelemetryFrame(
                seq=fallback_seq,
                ts_utc=utc_now_iso(),
                ts_ms=now_ms,
                source="serial",
                em_pp_mv=em_pp,
                em_rms_mv=round(em_pp / 2.828, 2),
                em_dc_mv=1650.0,
                rf_hits=rf_hits,
                rf_active_ch=min(125, rf_hits),
                rf_peak_ch=-1,
                temp_c=temp_c,
                sensors=SensorHealth(
                    ads1115=True,
                    mlx90614=temp_c is not None,
                    nrf24l01=True,
                    oled_ssd1306=False,
                ),
                raw_line=text,
            )

    # aura_trace.py 5-field CSV with 125-channel 2.4 GHz spectrum: ms,em_mV,rf_hits,temp_c,<125 digits>
    # and legacy 4-field CSV fallback: ts_ms,em_pp_mv,rf_hits,temp_c
    parts = [p.strip() for p in text.split(",")]
    if len(parts) == 5 and len(parts[4]) == 125 and parts[4].isdigit():
        try:
            em_pp = float(parts[1])
            rf_hits = int(float(parts[2]))
            temp_c = float(parts[3])
            if not (math.isfinite(em_pp) and math.isfinite(temp_c)):
                return None
        except ValueError:
            return None
        spectrum_125 = [min(5, int(c)) for c in parts[4]]
        rf_bins = [sum(spectrum_125[i * 5 : (i + 1) * 5]) for i in range(25)]
        active_ch = sum(1 for v in spectrum_125 if v > 0)
        max_v = max(spectrum_125)
        peak_ch = spectrum_125.index(max_v) if max_v > 0 else -1
        return TelemetryFrame(
            seq=fallback_seq,
            ts_utc=utc_now_iso(),
            ts_ms=now_ms,
            source="serial",
            em_pp_mv=em_pp,
            em_rms_mv=round(em_pp / 2.828, 2),
            em_dc_mv=1650.0,
            rf_hits=rf_hits,
            rf_active_ch=active_ch,
            rf_peak_ch=peak_ch,
            rf_bins=rf_bins,
            rf_spectrum_125=spectrum_125,
            temp_c=temp_c if temp_c > -20 else None,
            sensors=SensorHealth(
                ads1115=True,
                mlx90614=temp_c > -20,
                nrf24l01=True,
                oled_ssd1306=False,
            ),
            raw_line=text,
        )

    if len(parts) >= 4:
        try:
            em_pp = float(parts[1])
            rf_hits = int(float(parts[2]))
            temp_c = float(parts[3])
        except ValueError:
            return None
        return TelemetryFrame(
            seq=fallback_seq,
            ts_utc=utc_now_iso(),
            ts_ms=now_ms,
            source="serial",
            em_pp_mv=em_pp,
            em_rms_mv=round(em_pp / 2.828, 2),
            em_dc_mv=1650.0,
            rf_hits=rf_hits,
            rf_active_ch=min(125, rf_hits),
            rf_peak_ch=-1,
            temp_c=temp_c if temp_c > -20 else None,
            sensors=SensorHealth(ads1115=True, mlx90614=True, nrf24l01=True, oled_ssd1306=False),
            raw_line=text,
        )

    return None


class SerialReader:
    def __init__(
        self,
        on_frame: Callable[[TelemetryFrame], None],
        on_raw: Callable[[str], None],
        on_error: Callable[[str], None],
    ) -> None:
        self._on_frame = on_frame
        self._on_raw = on_raw
        self._on_error = on_error
        self._ser: Optional[serial.Serial] = None
        self._thread: Optional[threading.Thread] = None
        self._stop_evt = threading.Event()
        self._lock = threading.Lock()
        self.port: Optional[str] = None
        self.baud: int = 115200
        self.connected: bool = False
        self.last_error: Optional[str] = None
        self._seq = 0

    def connect(self, port: str, baud: int = 115200) -> None:
        self.disconnect()
        with self._lock:
            self._ser = serial.Serial(port=port, baudrate=baud, timeout=0.5)
            self.port = port
            self.baud = baud
            self.connected = True
            self.last_error = None
            self._seq = 0
            self._stop_evt.clear()
            self._thread = threading.Thread(target=self._run, name="aura-serial", daemon=True)
            self._thread.start()

    def send_command(self, cmd: str) -> bool:
        with self._lock:
            if not self._ser or not self._ser.is_open:
                return False
            data = (cmd.strip() + "\n").encode("ascii", errors="ignore")
            self._ser.write(data)
            self._ser.flush()
            return True

    def disconnect(self) -> None:
        self._stop_evt.set()
        with self._lock:
            if self._ser is not None:
                try:
                    self._ser.close()
                except Exception:
                    pass
                self._ser = None
            self.connected = False
            self.port = None
        if self._thread is not None and self._thread.is_alive():
            self._thread.join(timeout=1.5)
        self._thread = None

    def _run(self) -> None:
        while not self._stop_evt.is_set():
            try:
                ser = self._ser
                if ser is None or not ser.is_open:
                    break
                raw_bytes = ser.readline()
                if not raw_bytes:
                    continue
                line = raw_bytes.decode("utf-8", errors="replace").strip()
                if not line:
                    continue
                self._on_raw(line)
                self._seq += 1
                frame = parse_serial_line(line, fallback_seq=self._seq)
                if frame is not None:
                    self._on_frame(frame)
            except Exception as exc:
                msg = f"Serial connection error: {exc}"
                self.last_error = msg
                self.connected = False
                self._on_error(msg)
                break
