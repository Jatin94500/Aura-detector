/*
 * AURA-TRACE Hardware Bring-Up Diagnostic Sketch
 * Flash this FIRST before aura_trace_esp32.ino to verify:
 *   1. I2C bus addresses: ADS1115 (0x48), MLX90614 (0x5A), optional OLED (0x3C)
 *   2. LM358L zero-diode midpoint bias (should sit near 1650 mV +/- 150 mV on ADS1115 A0)
 *   3. MLX90614 object & ambient temperature readout (no NaN)
 *   4. nRF24L01 SPI connectivity (3.3V ONLY + 10 uF capacitor across VCC/GND)
 *
 * Open Serial Monitor at 115200 baud.
 */

#include <Wire.h>
#include <SPI.h>
#include <Adafruit_ADS1X15.h>
#include <Adafruit_MLX90614.h>
#include <RF24.h>

#define I2C_SDA_PIN   21
#define I2C_SCL_PIN   22
#define NRF_CE_PIN    4
#define NRF_CSN_PIN   5
#define NRF_SCK_PIN   18
#define NRF_MISO_PIN  19
#define NRF_MOSI_PIN  23

Adafruit_ADS1115 ads;
Adafruit_MLX90614 mlx = Adafruit_MLX90614();
RF24 radio(NRF_CE_PIN, NRF_CSN_PIN);

static bool adsReady = false;
static bool mlxReady = false;
static bool nrfReady = false;

void scanI2C() {
  Serial.println(F("\n[1/4] Scanning I2C bus (GPIO 21 SDA, GPIO 22 SCL @ 100 kHz)..."));
  uint8_t found = 0;
  for (uint8_t addr = 1; addr < 127; addr++) {
    Wire.beginTransmission(addr);
    if (Wire.endTransmission() == 0) {
      Serial.print(F("  Found device at 0x"));
      if (addr < 16) Serial.print('0');
      Serial.print(addr, HEX);
      if (addr == 0x48) Serial.print(F("  -> ADS1115 (OK)"));
      else if (addr == 0x5A) Serial.print(F("  -> MLX90614 (OK)"));
      else if (addr == 0x3C) Serial.print(F("  -> SSD1306 OLED (optional, OK)"));
      Serial.println();
      found++;
    }
  }
  if (found == 0) {
    Serial.println(F("  FAIL: No I2C devices detected. Check 3V3, GND, SDA(21), SCL(22)."));
  }
}

void setup() {
  Serial.begin(115200);
  delay(800);
  Serial.println(F("\n========================================"));
  Serial.println(F(" AURA-TRACE Hardware Bring-Up Check"));
  Serial.println(F("========================================"));

  Wire.begin(I2C_SDA_PIN, I2C_SCL_PIN);
  Wire.setClock(100000);
  scanI2C();

  Serial.println(F("\n[2/4] Initializing ADS1115 (0x48)..."));
  if (ads.begin(0x48, &Wire)) {
    ads.setGain(GAIN_ONE);
    ads.setDataRate(RATE_ADS1115_860SPS);
    adsReady = true;
    Serial.println(F("  PASS: ADS1115 ready."));
  } else {
    Serial.println(F("  FAIL: ADS1115 missing. Confirm ADDR is tied to GND."));
  }

  Serial.println(F("\n[3/4] Initializing MLX90614 (0x5A)..."));
  if (mlx.begin(0x5A, &Wire)) {
    mlxReady = true;
    Serial.println(F("  PASS: MLX90614 ready."));
  } else {
    Serial.println(F("  FAIL: MLX90614 missing. Confirm VIN->3V3, GND->GND."));
  }

  Serial.println(F("\n[4/4] Checking nRF24L01 over SPI (strictly 3.3V)..."));
  SPI.begin(NRF_SCK_PIN, NRF_MISO_PIN, NRF_MOSI_PIN, NRF_CSN_PIN);
  if (radio.begin(&SPI) && radio.isChipConnected()) {
    radio.setAutoAck(false);
    radio.setDataRate(RF24_2MBPS);
    nrfReady = true;
    Serial.println(F("  PASS: nRF24L01 connected on SPI."));
  } else {
    Serial.println(F("  FAIL: nRF24L01 not responding. Check CE(4), CSN(5), SCK(18), MOSI(23), MISO(19), 3V3 + 10uF cap."));
  }

  Serial.println(F("\n--- Live Sanity Stream (every 1 s) ---"));
  Serial.println(F("Move your copper loop 1-2 cm behind an unlocked phone screen."));
}

void loop() {
  if (adsReady) {
    int32_t mn = 32767, mx = -32768;
    double sum = 0;
    const int N = 48;
    for (int i = 0; i < N; i++) {
      int16_t r = ads.readADC_SingleEnded(0);
      if (r < mn) mn = r;
      if (r > mx) mx = r;
      sum += r;
    }
    float dcMv = (sum / N) * 0.125f;
    float ppMv = (mx - mn) * 0.125f;
    Serial.print(F("EM dc="));
    Serial.print(dcMv, 0);
    Serial.print(F("mV"));
    if (dcMv < 1300 || dcMv > 2000) Serial.print(F(" [CHECK 1.65V BIAS]"));
    Serial.print(F(" pp="));
    Serial.print(ppMv, 1);
    Serial.print(F("mV | "));
  } else {
    Serial.print(F("EM=OFF | "));
  }

  if (nrfReady) {
    uint16_t hits = 0;
    for (uint8_t ch = 0; ch < 125; ch++) {
      radio.setChannel(ch);
      radio.startListening();
      delayMicroseconds(130);
      if (radio.testRPD()) hits++;
      radio.stopListening();
    }
    Serial.print(F("RF hits="));
    Serial.print(hits);
    Serial.print(F(" | "));
  } else {
    Serial.print(F("RF=OFF | "));
  }

  if (mlxReady) {
    Serial.print(F("IR obj="));
    Serial.print(mlx.readObjectTempC(), 2);
    Serial.print(F("C amb="));
    Serial.print(mlx.readAmbientTempC(), 2);
    Serial.println(F("C"));
  } else {
    Serial.println(F("IR=OFF"));
  }

  delay(1000);
}
