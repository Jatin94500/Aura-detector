# Connecting Real Hardware to AURA-TRACE

This guide walks through connecting the physical ESP32 multi-modal sensor box (or any custom microcontroller / Raspberry Pi outputting the same serial format) directly to the live AURA-TRACE dashboard, calibrating sensors, and retraining the AI model on real captures.

---

## 1. Supported Hardware Stack (Sub-₹3,000 Prototype)

| Subsystem | Module | Bus / Pins (ESP32-DevKitC) | Voltage |
|---|---|---|---|
| **Near-Field EM Probe** | 2 cm copper loop (10–15 turns or RG174 coax) → **LM358L** (101× AC amp, zero-diode, 1.65 V midpoint bias) → **ADS1115** (16-bit, `0x48`) | I2C: `SDA → GPIO 21`, `SCL → GPIO 22` (`ADDR → GND`) | **3.3 V** |
| **IR Thermal Sensor** | **MLX90614** non-contact IR (`0x5A`, 0.02 °C resolution) | Shared I2C: `SDA → GPIO 21`, `SCL → GPIO 22` | **3.3 V** |
| **2.4 GHz RF Monitor** | **nRF24L01** (+ **10 µF capacitor** across VCC/GND) | VSPI: `CE → 4`, `CSN → 5`, `SCK → 18`, `MOSI → 23`, `MISO → 19` | **3.3 V ONLY** (5 V destroys it) |
| **Optional Display** | 0.96" **SSD1306** OLED (`0x3C`, enable with `#define ENABLE_OLED 1`) | Shared I2C: `SDA → GPIO 21`, `SCL → GPIO 22` | **3.3 V** |

See [firmware/WIRING.md](firmware/WIRING.md) for full resistor/capacitor values (`3× 100 kΩ`, `2× 1 kΩ`, `2× 10 µF`, `2× 100 nF`).

---

## 2. Flash & Verify the ESP32 Firmware

### Step A: Bring-up diagnostic
1. Open Arduino IDE → install **ESP32 board support** and libraries: `Adafruit ADS1X15`, `Adafruit MLX90614`, `RF24` (TMRh20), and optionally `Adafruit SSD1306`.
2. Open [firmware/hardware_test/hardware_test.ino](firmware/hardware_test/hardware_test.ino) and upload to your ESP32.
3. Open **Serial Monitor** at **`115200` baud** and confirm:
   - I2C detects `0x48` (ADS1115) and `0x5A` (MLX90614).
   - LM358L DC midpoint reads near **`1650 mV`** (half of 3.3 V).
   - MLX90614 prints realistic room/surface temperature (`°C`).
   - nRF24L01 passes SPI register check.

### Step B: Upload production firmware
1. Upload [firmware/aura_trace_esp32/aura_trace_esp32.ino](firmware/aura_trace_esp32/aura_trace_esp32.ino).
2. **Close the Arduino Serial Monitor** (only one program can hold the COM / `/dev/ttyUSB*` port at a time).

---

## 3. Accepted Serial Data Formats (Plug In Any Custom Board)

The backend parser ([backend/aura_backend/serial_reader.py](backend/aura_backend/serial_reader.py)) accepts **all three** formats automatically at `115200` baud (one reading per line, `\n`-terminated):

### Format 1: Full NDJSON (Recommended — used by `aura_trace_esp32.ino`)
Includes full 25-bin 2.4 GHz spectrum + per-sensor health flags:
```json
{"ts_ms":12450,"em_pp_mv":412.5,"em_dc_mv":1648.0,"rf_hits":27,"rf_active_ch":9,"rf_bins":[0,1,4,8,6,2,0,0,0,0,0,1,2,0,0,0,0,0,0,0,0,0,0,0,0],"temp_c":31.42,"amb_c":26.1,"sensors":{"ads1115":true,"nrf24l01":true,"mlx90614":true}}
```

### Format 2: Compact Key-Value (Simplest for Arduino / ESP32 prototypes)
```text
EM:142.5,RF:18,TEMP:31.45
```

### Format 3: Plain CSV
```text
em_pp_mv,rf_hits,temp_c
142.5,18,31.45
```

> Any external board (ESP32, Arduino Uno/Nano, STM32, Raspberry Pi Pico, or a Python script forwarding UART/MQTT) works immediately as long as it prints any of these three formats over USB Serial.

---

## 4. Connect Hardware to the Live Dashboard

1. Start AURA-TRACE (`http://127.0.0.1:8000`) and click **`Launch Console`**.
2. Open **`Acquisition`** in the left sidebar.
3. Switch Input Source to **`ESP32 Serial`**.
4. Click the **Refresh** button next to the port dropdown and select your port:
   - **Windows:** `COM3`, `COM4`, `COM5`, etc.
   - **macOS:** `/dev/cu.usbserial-*` or `/dev/cu.SLAB_USBtoUART`
   - **Linux:** `/dev/ttyUSB0` or `/dev/ttyACM0` (ensure your user is in the `dialout` group: `sudo usermod -aG dialout $USER`)
5. Keep Baud at **`115200`**.
6. Fill in **Target Metadata** (Case ID, Device Type, Device ID, Probe Distance Note).
7. Click **`Connect`**.

You will immediately see:
- Incoming lines in the **Raw Serial Console** at the bottom of `Acquisition`.
- Green/red dots + live numbers under **Sensor Health** (`ADS1115`, `nRF24L01`, `MLX90614`).
- Live 25-bin 2.4 GHz energy bars in the **RPD Spectrum** chart.
- Real-time KPIs, signed events (`ML-DSA-65`), and charts across **Forensics**, **PQ Ledger**, **Signal Analysis**, and **Reports**.

### Useful Serial Console Commands (sent from `Acquisition`)
| Command | Effect |
|---|---|
| `PING` | Checks link; firmware replies `PONG` |
| `STATUS` | Prints sensor init flags, rate, gain, and format |
| `REINIT` | Re-initializes I2C/SPI sensors without resetting ESP32 |
| `RATE 100` | Sets sampling period in ms (`100` = 10 Hz, `200` = 5 Hz) |
| `GAIN 1` | Sets ADS1115 PGA gain multiplier |
| `SPEC 1` / `SPEC 0` | Enables/disables 25-bin `rf_bins` array in NDJSON |
| `FORMAT json` / `FORMAT csv` | Switches output format |

---

## 5. Calibrate Baseline (Important for Accurate Detection)

1. Hold the EM loop and MLX90614 **1–2 cm** from the back of the **idle** target device.
2. In **`Acquisition → Sensor Health & Baseline Calibration`**, click **`Calibrate Baseline (10s)`**.
3. Wait 10 seconds without touching the phone.
4. Once locked, the green baseline bar shows `em_baseline_mv`, `em_std_mv`, `rf_baseline_hits`, and `temp_baseline_c`. All downstream event scoring and thermal slope deltas (`ΔT/Δt`) subtract this device-specific floor.

---

## 6. Record Real Hardware Data & Retrain `AuraFusionNet`

The shipped ONNX model (`data/models/aura_fusion_net.onnx`) was trained on a physics-informed reference dataset so the full pipeline works out of the box. For maximum real-world accuracy on your phones:

### Step 1: Collect labeled CSV windows
1. Connect your ESP32 in **`Acquisition`**.
2. Under **`Dataset Recorder (AuraFusionNet CSV)`**:
   - Enter a device name (e.g., `Phone_A`, `Phone_B`, `Phone_C` — use 2–3 different phones for cross-device generalization).
   - Pick the **Activity Label** (`0 = Idle`, `1 = Screen Wake`, `2 = Network Burst`, `3 = High Processing`).
   - Click **`Start Recording CSV`** and perform that activity for **3–5 minutes**, then **`Stop Recording`**.
3. Repeat for all 4 classes across multiple devices (~15–20 minutes total).
4. Click **`Download CSV`** (`custom_esp32_dataset.csv`).

### Step 2: Retrain & export ONNX
Either run locally:
```bash
cd backend
python -m aura_backend.ml.train_fusion_net --csv path/to/custom_esp32_dataset.csv
```
Or open either notebook in Google Colab / Jupyter:
- [backend/aura_backend/ml/AuraTrace_FusionNet.ipynb](backend/aura_backend/ml/AuraTrace_FusionNet.ipynb)
- [notebooks/AURA_TRACE_Raspberry_Pi_Optimized_Training.ipynb](notebooks/AURA_TRACE_Raspberry_Pi_Optimized_Training.ipynb) (optimized lightweight model for Raspberry Pi / edge CPU deployment)

### Step 3: Hot-swap the new model (no restart needed)
1. Open **`Settings → AI Inference (AuraFusionNet)`** in the dashboard.
2. Click **`Upload New ONNX Model`** and select your newly exported `aura_fusion_net.onnx`.
3. Inference switches immediately — check **Signal Analysis** for updated confusion matrix & CPU latency metrics.

---

## 7. Quick Hardware Troubleshooting

| Problem | Fix |
|---|---|
| No COM / `/dev/ttyUSB*` port listed | Confirm USB cable supports **data** (not charge-only). Install CP2102 or CH340 driver if needed. |
| "Access denied" / port busy | Close Arduino IDE Serial Monitor, PlatformIO, or PuTTY before clicking **Connect**. |
| `ADS1115` missing / red dot | Check `ADDR → GND` (`0x48`), `SDA → 21`, `SCL → 22`, and common `GND`. Add `4.7 kΩ` pull-ups if wires exceed 15 cm. |
| `nRF24L01` drops out during sweeps | Ensure it is powered from **3.3 V ONLY** and solder a **10 µF electrolytic capacitor** directly across its `VCC` & `GND` pins. |
| `EM` reading stuck flat at `0` or rail | Check LM358L bias divider (`2× 100 kΩ` from 3.3 V to GND) reads ~`1650 mV` at Pin 3 (`+`). |
| `MLX90614` reads ambient room temp | Hold sensor **1–2 cm** perpendicular to the phone's CPU hotspot (near upper rear camera area). |
| Raspberry Pi / Linux permission error | Run `sudo usermod -aG dialout $USER`, then log out and back in. |
