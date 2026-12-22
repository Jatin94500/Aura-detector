# AURA-TRACE Sub-₹3,000 Hardware Handoff Guide

Share this folder (`firmware/`) with whoever is assembling and flashing the ESP32 sensor box.

## 1. Arduino IDE Setup

1. Install **esp32** board package (Espressif Systems) in Boards Manager. Select **ESP32 Dev Module**.
2. Install these 3 libraries via Library Manager:
   - `Adafruit ADS1X15`
   - `Adafruit MLX90614 Library`
   - `RF24` (by TMRh20)
3. *(Optional, only if adding a 0.96" SSD1306 I2C OLED later)*: install `Adafruit SSD1306` + `Adafruit GFX Library`, then change `#define ENABLE_OLED 0` to `1` in `aura_trace_esp32.ino`.

## 2. Exact Pinout (3.3 V ONLY — do NOT connect 5 V to nRF24L01)

### Shared I2C Bus (`100 kHz` SMBus)
| ESP32 Pin | ADS1115 (`0x48`) | MLX90614 (`0x5A`) | Optional OLED (`0x3C`) |
|---|---|---|---|
| `3V3` | `VDD` | `VIN` | `VCC` |
| `GND` | `GND` and `ADDR` | `GND` | `GND` |
| `GPIO 21` | `SDA` | `SDA` | `SDA` |
| `GPIO 22` | `SCL` | `SCL` | `SCL` |

### SPI Bus (`nRF24L01` / `nRF24L01+ PA/LNA`)
| nRF24L01 Pin | ESP32 Pin | Note |
|---|---|---|
| `VCC` | `3V3` | **3.3 V strictly**; solder `10 µF` electrolytic directly across VCC (+) and GND (−) |
| `GND` | `GND` | Common ground |
| `CE` | `GPIO 4` | Chip Enable |
| `CSN` | `GPIO 5` | Chip Select |
| `SCK` | `GPIO 18` | VSPI Clock |
| `MOSI` | `GPIO 23` | VSPI MOSI |
| `MISO` | `GPIO 19` | VSPI MISO |
| `IRQ` | Unconnected | Leave floating |

### Zero-Diode Near-Field EM Probe (`LM358L`, DIP-8, notch UP)
- `Pin 8 (VCC)` -> `3V3`, `Pin 4 (GND)` -> `GND`, `100 nF (104)` ceramic across Pin 8 & Pin 4.
- `1.65 V midpoint (MID)`: `100 kΩ` from `3V3` to `MID`, `100 kΩ` from `MID` to `GND`, `100 nF (104)` from `MID` to `GND`.
- Copper loop (`~2 cm` dia, `8–10` turns from ~1 m wire, `8–10 cm` tightly twisted leads): `Lead 1` -> `MID`, `Lead 2` -> `Pin 3 (+IN)`.
- `101×` AC gain: `100 kΩ` from `Pin 1 (OUT)` to `Pin 2 (-IN)`. `1 kΩ` from `Pin 2` to `(+) 10 µF (−)` to `GND`.
- Output: `1 kΩ` series protection resistor from `Pin 1 (OUT)` to `ADS1115 A0`. Leave Pins 5, 6, 7 open.

## 3. Bring-Up Order (Two Sketches)

1. Flash **`hardware_test/hardware_test.ino`** first. Open Serial Monitor at `115200` baud:
   - Confirm `0x48` (ADS1115) and `0x5A` (MLX90614) both show up.
   - Confirm `EM dc` sits near **`1650 mV` (`1500–1800 mV`)**. If it reads `0 mV` or `3300 mV`, re-check the two `100 kΩ` bias resistors and the `10 µF` capacitor polarity.
   - Confirm `nRF24L01 connected on SPI`.
   - Hold the copper loop `1–2 cm` behind an unlocked phone screen and confirm `EM pp` jumps sharply vs `10 cm` away.
2. Flash **`aura_trace_esp32/aura_trace_esp32.ino`**. Close Serial Monitor so the Python backend can open the COM port.
3. Plug the ESP32 into the laptop USB port, open **AURA-TRACE → Acquisition**, pick the COM port (`115200`), and click **Connect**.

## 4. Serial Protocol (for debugging)
- Output: NDJSON lines at ~5 Hz (`{"type":"frame","seq":1,"t":...,"em_pp":...,"em_rms":...,"em_dc":...,"rf_hits":...,"rf_ch":...,"rf_peak_ch":...,"rf_bins":[...25 bins...],"temp_c":...,"amb_c":...,"i2c":{"ads":true,"mlx":true,"oled":false},"nrf":true}`)
- Commands (newline terminated): `PING`, `STATUS`, `REINIT`, `RATE 200`, `SAMPLES 48`, `GAIN 1`, `SPEC 1`, `FORMAT json|csv`
