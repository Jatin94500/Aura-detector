/*
 * AURA-TRACE ESP32 Multi-Modal Sensor Node Firmware
 * Hardware target (sub-INR-3,000 build):
 *   - ESP32-DevKitC-32E (3.3V logic, USB Serial @ 115200 baud)
 *   - Zero-diode Copper Loop -> LM358L (101x AC amp, 1.65V bias) -> ADS1115 A0 (I2C 0x48)
 *   - MLX90614 non-contact IR thermal sensor (I2C 0x5A, 100 kHz SMBus)
 *   - nRF24L01 / nRF24L01+ PA+LNA 2.4 GHz transceiver (SPI: CE=4, CSN=5, SCK=18, MOSI=23, MISO=19)
 *   - Optional SSD1306 0.96" I2C OLED (0x3C) — set ENABLE_OLED to 1 when wired
 *
 * Required Arduino libraries:
 *   - Adafruit ADS1X15
 *   - Adafruit MLX90614 Library
 *   - RF24 (by TMRh20)
 *   - (Optional if ENABLE_OLED=1): Adafruit SSD1306, Adafruit GFX Library
 *
 * Output protocol: one NDJSON line per frame at ~5 Hz over USB Serial (115200 baud).
 * Commands from host (newline-terminated):
 *   PING                -> {"type":"pong","fw":"1.0.0","t":...}
 *   STATUS              -> {"type":"status", ...sensor health & config...}
 *   RATE <ms>           -> set frame interval (100..2000 ms, default 200 ms)
 *   SPEC <0|1>          -> toggle 25-bin 2.4 GHz spectrum array in telemetry
 *   SAMPLES <n>         -> set ADS1115 burst count (16..128, default 48)
 *   GAIN <1|2|4|8>      -> set ADS1115 PGA gain (default 1 = +/-4.096V)
 *   FORMAT <json|csv>   -> switch between NDJSON (default) and simple CSV
 */

#include <Wire.h>
#include <SPI.h>
#include <Adafruit_ADS1X15.h>
#include <Adafruit_MLX90614.h>
#include <RF24.h>
#include <math.h>

#define FW_VERSION      "1.0.0"
#define SERIAL_BAUD     115200

// Pinout
#define I2C_SDA_PIN     21
#define I2C_SCL_PIN     22
#define NRF_CE_PIN      4
#define NRF_CSN_PIN     5
#define NRF_SCK_PIN     18
#define NRF_MISO_PIN    19
#define NRF_MOSI_PIN    23

// Optional 0.96" I2C OLED (0x3C). Leave 0 until wired.
#define ENABLE_OLED     0
#if ENABLE_OLED
  #include <Adafruit_GFX.h>
  #include <Adafruit_SSD1306.h>
  Adafruit_SSD1306 display(128, 64, &Wire, -1);
#endif

// Sensors
Adafruit_ADS1115 ads;
Adafruit_MLX90614 mlx = Adafruit_MLX90614();
RF24 radio(NRF_CE_PIN, NRF_CSN_PIN);

// Sensor health
static bool g_adsOk  = false;
static bool g_mlxOk  = false;
static bool g_nrfOk  = false;
static bool g_oledOk = false;

// Runtime config
static uint32_t g_frameIntervalMs = 200;   // ~5 Hz target
static uint16_t g_emSamples       = 48;    // 48 @ 860 SPS ~56 ms
static uint8_t  g_adsGainIdx      = 1;     // 1 => GAIN_ONE (+/-4.096V)
static float    g_adsMvPerBit     = 0.125f;
static bool     g_emitSpectrum    = true;
static bool     g_jsonFormat      = true;
static const uint8_t RF_SWEEP_PASSES = 2;  // 2 passes across 125 channels ~33 ms
static const uint8_t RF_NUM_CH       = 125;
static const uint8_t RF_NUM_BINS     = 25; // 5 MHz per bin (2400-2525 MHz)

static uint32_t g_lastFrameMs = 0;
static uint32_t g_seq         = 0;
static String   g_cmdBuf      = "";

static bool i2cProbe(uint8_t addr) {
  Wire.beginTransmission(addr);
  return (Wire.endTransmission() == 0);
}

static void applyAdsGain(uint8_t idx) {
  switch (idx) {
    case 2:
      ads.setGain(GAIN_TWO);     // +/-2.048V
      g_adsMvPerBit = 0.0625f;
      g_adsGainIdx  = 2;
      break;
    case 4:
      ads.setGain(GAIN_FOUR);    // +/-1.024V
      g_adsMvPerBit = 0.03125f;
      g_adsGainIdx  = 4;
      break;
    case 8:
      ads.setGain(GAIN_EIGHT);   // +/-0.512V
      g_adsMvPerBit = 0.015625f;
      g_adsGainIdx  = 8;
      break;
    default:
      ads.setGain(GAIN_ONE);     // +/-4.096V (safe for full 0-3.3V LM358L swing)
      g_adsMvPerBit = 0.125f;
      g_adsGainIdx  = 1;
      break;
  }
}

static void initSensors() {
  // MLX90614 SMBus requires <=100 kHz for reliable ACKs
  Wire.begin(I2C_SDA_PIN, I2C_SCL_PIN);
  Wire.setClock(100000);
  delay(20);

  // ADS1115 (0x48 with ADDR -> GND)
  if (i2cProbe(0x48) && ads.begin(0x48, &Wire)) {
    applyAdsGain(g_adsGainIdx);
    ads.setDataRate(RATE_ADS1115_860SPS);
    g_adsOk = true;
  } else {
    g_adsOk = false;
  }

  // MLX90614 (0x5A)
  if (i2cProbe(0x5A) && mlx.begin(0x5A, &Wire)) {
    g_mlxOk = true;
  } else {
    g_mlxOk = false;
  }

  // Optional OLED (0x3C)
#if ENABLE_OLED
  if (i2cProbe(0x3C) && display.begin(SSD1306_SWITCHCAPVCC, 0x3C)) {
    g_oledOk = true;
    display.clearDisplay();
    display.setTextSize(1);
    display.setTextColor(SSD1306_WHITE);
    display.setCursor(0, 0);
    display.println(F("AURA-TRACE v" FW_VERSION));
    display.println(F("Sensors ready"));
    display.display();
  }
#else
  g_oledOk = i2cProbe(0x3C);
#endif

  // nRF24L01 on VSPI (strictly 3.3V + 10uF decoupling cap)
  SPI.begin(NRF_SCK_PIN, NRF_MISO_PIN, NRF_MOSI_PIN, NRF_CSN_PIN);
  if (radio.begin(&SPI)) {
    g_nrfOk = radio.isChipConnected();
    if (g_nrfOk) {
      radio.setAutoAck(false);
      radio.setDataRate(RF24_2MBPS);
      radio.setPALevel(RF24_PA_MIN);
      radio.stopListening();
      radio.disableCRC();
    }
  } else {
    g_nrfOk = false;
  }
}

static void emitStatus() {
  Serial.print(F("{\"type\":\"status\",\"fw\":\""));
  Serial.print(FW_VERSION);
  Serial.print(F("\",\"t\":"));
  Serial.print(millis());
  Serial.print(F(",\"rate_ms\":"));
  Serial.print(g_frameIntervalMs);
  Serial.print(F(",\"samples\":"));
  Serial.print(g_emSamples);
  Serial.print(F(",\"gain\":"));
  Serial.print(g_adsGainIdx);
  Serial.print(F(",\"spec\":"));
  Serial.print(g_emitSpectrum ? F("true") : F("false"));
  Serial.print(F(",\"fmt\":\""));
  Serial.print(g_jsonFormat ? F("json") : F("csv"));
  Serial.print(F("\",\"i2c\":{\"ads\":"));
  Serial.print(g_adsOk ? F("true") : F("false"));
  Serial.print(F(",\"mlx\":"));
  Serial.print(g_mlxOk ? F("true") : F("false"));
  Serial.print(F(",\"oled\":"));
  Serial.print(g_oledOk ? F("true") : F("false"));
  Serial.print(F("},\"nrf\":"));
  Serial.print(g_nrfOk ? F("true") : F("false"));
  Serial.println(F("}"));
}

static void handleCommand(String line) {
  line.trim();
  if (line.length() == 0) return;

  String upper = line;
  upper.toUpperCase();

  if (upper == "PING") {
    Serial.print(F("{\"type\":\"pong\",\"fw\":\""));
    Serial.print(FW_VERSION);
    Serial.print(F("\",\"t\":"));
    Serial.print(millis());
    Serial.println(F("}"));
  } else if (upper == "STATUS") {
    emitStatus();
  } else if (upper == "REINIT") {
    initSensors();
    emitStatus();
  } else if (upper.startsWith("RATE ")) {
    long v = upper.substring(5).toInt();
    if (v >= 100 && v <= 2000) g_frameIntervalMs = (uint32_t)v;
    emitStatus();
  } else if (upper.startsWith("SAMPLES ")) {
    long v = upper.substring(8).toInt();
    if (v >= 16 && v <= 128) g_emSamples = (uint16_t)v;
    emitStatus();
  } else if (upper.startsWith("GAIN ")) {
    long v = upper.substring(5).toInt();
    if (g_adsOk) applyAdsGain((uint8_t)v);
    emitStatus();
  } else if (upper.startsWith("SPEC ")) {
    long v = upper.substring(5).toInt();
    g_emitSpectrum = (v != 0);
    emitStatus();
  } else if (upper.startsWith("FORMAT ")) {
    String fmt = upper.substring(7);
    fmt.trim();
    if (fmt == "CSV") g_jsonFormat = false;
    else if (fmt == "JSON") g_jsonFormat = true;
    emitStatus();
  } else {
    Serial.print(F("{\"type\":\"error\",\"msg\":\"unknown_cmd\",\"cmd\":\""));
    Serial.print(line);
    Serial.println(F("\"}"));
  }
}

static void readEmChannel(float &emPpMv, float &emRmsMv, float &emDcMv) {
  if (!g_adsOk) {
    emPpMv = 0.0f;
    emRmsMv = 0.0f;
    emDcMv = 0.0f;
    return;
  }

  // Note: ads.readADC_SingleEnded(0) blocks ~1.2 ms at 860 SPS.
  int32_t minRaw = 32767;
  int32_t maxRaw = -32768;
  double sum = 0.0;
  double sumSq = 0.0;

  for (uint16_t i = 0; i < g_emSamples; i++) {
    int16_t raw = ads.readADC_SingleEnded(0);
    if (raw < minRaw) minRaw = raw;
    if (raw > maxRaw) maxRaw = raw;
    sum += (double)raw;
    sumSq += (double)raw * (double)raw;
  }

  double mean = sum / (double)g_emSamples;
  double var = (sumSq / (double)g_emSamples) - (mean * mean);
  if (var < 0.0) var = 0.0;

  emPpMv  = (float)(maxRaw - minRaw) * g_adsMvPerBit;
  emRmsMv = (float)sqrt(var) * g_adsMvPerBit;
  emDcMv  = (float)mean * g_adsMvPerBit;
}

static void sweepRfChannel(uint16_t &totalHits, uint8_t &activeCh, int16_t &peakCh, uint8_t bins[RF_NUM_BINS]) {
  totalHits = 0;
  activeCh  = 0;
  peakCh    = -1;
  for (uint8_t b = 0; b < RF_NUM_BINS; b++) bins[b] = 0;

  if (!g_nrfOk) return;

  uint8_t chHits[RF_NUM_CH];
  memset(chHits, 0, sizeof(chHits));

  for (uint8_t p = 0; p < RF_SWEEP_PASSES; p++) {
    for (uint8_t ch = 0; ch < RF_NUM_CH; ch++) {
      radio.setChannel(ch);
      radio.startListening();
      delayMicroseconds(130); // nRF24L01 RX settling + RPD latch
      if (radio.testRPD()) {
        chHits[ch]++;
      }
      radio.stopListening();
    }
  }

  uint8_t bestHits = 0;
  for (uint8_t ch = 0; ch < RF_NUM_CH; ch++) {
    if (chHits[ch] > 0) {
      totalHits += chHits[ch];
      activeCh++;
      bins[ch / 5] += chHits[ch]; // 5 channels (5 MHz) per bin
      if (chHits[ch] > bestHits) {
        bestHits = chHits[ch];
        peakCh = (int16_t)ch;
      }
    }
  }
}

static void readThermalChannel(float &objC, float &ambC, bool &valid) {
  valid = false;
  objC = 0.0f;
  ambC = 0.0f;
  if (!g_mlxOk) return;

  float tObj = mlx.readObjectTempC();
  float tAmb = mlx.readAmbientTempC();
  if (!isnan(tObj) && !isnan(tAmb) && tObj > -40.0f && tObj < 150.0f && tAmb > -40.0f && tAmb < 100.0f) {
    objC = tObj;
    ambC = tAmb;
    valid = true;
  }
}

#if ENABLE_OLED
static void updateOled(float emPpMv, uint16_t rfHits, float tempC, bool tempValid) {
  if (!g_oledOk) return;
  display.clearDisplay();
  display.setTextSize(1);
  display.setCursor(0, 0);
  display.println(F("AURA-TRACE LIVE"));
  display.drawFastHLine(0, 10, 128, SSD1306_WHITE);
  display.setCursor(0, 16);
  display.print(F("EM p-p : "));
  display.print(emPpMv, 1);
  display.println(F(" mV"));
  display.setCursor(0, 28);
  display.print(F("RF hits: "));
  display.println(rfHits);
  display.setCursor(0, 40);
  display.print(F("IR temp: "));
  if (tempValid) {
    display.print(tempC, 2);
    display.println(F(" C"));
  } else {
    display.println(F("N/A"));
  }
  display.setCursor(0, 54);
  display.print(F("ADS:"));
  display.print(g_adsOk ? F("OK") : F("--"));
  display.print(F(" NRF:"));
  display.print(g_nrfOk ? F("OK") : F("--"));
  display.display();
}
#endif

void setup() {
  Serial.begin(SERIAL_BAUD);
  while (!Serial && millis() < 1500) {
    delay(10);
  }
  initSensors();
  emitStatus();
}

void loop() {
  // Handle incoming host commands without blocking sampling
  while (Serial.available() > 0) {
    char c = (char)Serial.read();
    if (c == '\n' || c == '\r') {
      if (g_cmdBuf.length() > 0) {
        handleCommand(g_cmdBuf);
        g_cmdBuf = "";
      }
    } else if (g_cmdBuf.length() < 64) {
      g_cmdBuf += c;
    }
  }

  uint32_t now = millis();
  if ((uint32_t)(now - g_lastFrameMs) < g_frameIntervalMs) {
    return;
  }
  g_lastFrameMs = now;
  g_seq++;

  float emPpMv = 0.0f, emRmsMv = 0.0f, emDcMv = 0.0f;
  uint16_t rfHits = 0;
  uint8_t rfActiveCh = 0;
  int16_t rfPeakCh = -1;
  uint8_t rfBins[RF_NUM_BINS];
  float tempObjC = 0.0f, tempAmbC = 0.0f;
  bool tempValid = false;

  readEmChannel(emPpMv, emRmsMv, emDcMv);
  sweepRfChannel(rfHits, rfActiveCh, rfPeakCh, rfBins);
  readThermalChannel(tempObjC, tempAmbC, tempValid);

#if ENABLE_OLED
  updateOled(emPpMv, rfHits, tempObjC, tempValid);
#endif

  if (!g_jsonFormat) {
    // Legacy CSV fallback: timestamp_ms,em_pp_mv,rf_hits,temp_c
    Serial.print(now);
    Serial.print(',');
    Serial.print(emPpMv, 2);
    Serial.print(',');
    Serial.print(rfHits);
    Serial.print(',');
    Serial.println(tempValid ? String(tempObjC, 2) : "0.00");
    return;
  }

  Serial.print(F("{\"type\":\"frame\",\"seq\":"));
  Serial.print(g_seq);
  Serial.print(F(",\"t\":"));
  Serial.print(now);
  Serial.print(F(",\"em_pp\":"));
  Serial.print(emPpMv, 2);
  Serial.print(F(",\"em_rms\":"));
  Serial.print(emRmsMv, 2);
  Serial.print(F(",\"em_dc\":"));
  Serial.print(emDcMv, 1);
  Serial.print(F(",\"rf_hits\":"));
  Serial.print(rfHits);
  Serial.print(F(",\"rf_ch\":"));
  Serial.print(rfActiveCh);
  Serial.print(F(",\"rf_peak_ch\":"));
  Serial.print(rfPeakCh);
  if (g_emitSpectrum) {
    Serial.print(F(",\"rf_bins\":["));
    for (uint8_t b = 0; b < RF_NUM_BINS; b++) {
      if (b > 0) Serial.print(',');
      Serial.print(rfBins[b]);
    }
    Serial.print(']');
  }
  Serial.print(F(",\"temp_c\":"));
  if (tempValid) Serial.print(tempObjC, 2);
  else Serial.print(F("null"));
  Serial.print(F(",\"amb_c\":"));
  if (tempValid) Serial.print(tempAmbC, 2);
  else Serial.print(F("null"));
  Serial.print(F(",\"i2c\":{\"ads\":"));
  Serial.print(g_adsOk ? F("true") : F("false"));
  Serial.print(F(",\"mlx\":"));
  Serial.print(g_mlxOk ? F("true") : F("false"));
  Serial.print(F(",\"oled\":"));
  Serial.print(g_oledOk ? F("true") : F("false"));
  Serial.print(F("},\"nrf\":"));
  Serial.print(g_nrfOk ? F("true") : F("false"));
  Serial.println(F("}"));
}
