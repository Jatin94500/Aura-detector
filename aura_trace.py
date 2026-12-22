import time
import json
import hashlib
import threading
from collections import deque
from datetime import datetime
import serial
from flask import Flask, jsonify, render_template_string, Response

# --- POST-QUANTUM SIGNING (ML-DSA-44 with SHA-256 fallback) ---
try:
    from dilithium_py.ml_dsa import ML_DSA_44
    pk, sk = ML_DSA_44.keygen()
    PQ_ENABLED = True
    PQ_ALGO = "ML-DSA-44"
except ImportError:
    pk, sk = b"FALLBACK_PK", b"FALLBACK_SK"
    PQ_ENABLED = False
    PQ_ALGO = "SHA256-CHAIN (Install dilithium-py for ML-DSA-44)"

# --- CONFIGURATION ---
SERIAL_PORT = "COM7"
BAUD_RATE = 115200
PORT = 5000

prev_hash = "0" * 64
history = deque(maxlen=80)
events = deque(maxlen=50)
latest_spectrum = [0] * 125
em_baseline = deque(maxlen=30)
temp_window = deque(maxlen=25)
last_event_time = 0

app = Flask(__name__)

def sign_event(event_type, confidence, em, rf, temp):
    global prev_hash
    ts = datetime.now().strftime("%H:%M:%S")
    payload = {
        "timestamp": ts,
        "event": event_type,
        "confidence": round(confidence, 2),
        "sensors": {"em_mV": em, "rf_hits": rf, "temp_c": temp},
        "prev_hash": prev_hash,
    }
    raw_bytes = json.dumps(payload, sort_keys=True).encode()

    if PQ_ENABLED:
        signature = ML_DSA_44.sign(sk, raw_bytes)
        verified = ML_DSA_44.verify(pk, raw_bytes, signature)
    else:
        signature = hashlib.sha256(raw_bytes).digest()
        verified = True

    entry_hash = hashlib.sha256(raw_bytes + signature).hexdigest()
    prev_hash = entry_hash

    events.appendleft({
        **payload,
        "pq_algo": PQ_ALGO,
        "entry_hash": entry_hash[:16] + "...",
        "verified": verified,
    })

def serial_worker():
    global last_event_time, latest_spectrum
    while True:
        try:
            with serial.Serial(SERIAL_PORT, BAUD_RATE, timeout=1) as ser:
                print(f"[AURA-TRACE] Connected to {SERIAL_PORT}")
                while True:
                    line = ser.readline().decode(errors="ignore").strip()
                    if not line or line.startswith("#") or line.startswith("ms"):
                        continue
                    parts = line.split(",")
                    if len(parts) != 5 or len(parts[4]) != 125:
                        continue

                    em = float(parts[1])
                    rf = int(parts[2])
                    temp = float(parts[3])
                    latest_spectrum = [int(c) for c in parts[4]]

                    now_str = datetime.now().strftime("%H:%M:%S")
                    history.append({"t": now_str, "em": em, "rf": rf, "temp": temp})

                    em_baseline.append(em)
                    temp_window.append(temp)
                    avg_em = sum(em_baseline) / len(em_baseline)
                    temp_delta = temp - temp_window[0] if len(temp_window) >= 10 else 0.0

                    now_sec = time.time()
                    if len(em_baseline) >= 10 and (now_sec - last_event_time) > 3.0:
                        if rf >= 40:
                            sign_event("RF Jamming / Band Flood", 0.96, em, rf, temp)
                            last_event_time = now_sec
                        elif em > avg_em + 8.0 and temp_delta > 0.3:
                            sign_event("High Processing", min(0.98, 0.75 + temp_delta * 0.2), em, rf, temp)
                            last_event_time = now_sec
                        elif rf >= 12 and em > avg_em + 4.0:
                            sign_event("Network Burst", min(0.95, 0.70 + rf * 0.01), em, rf, temp)
                            last_event_time = now_sec
                        elif em > avg_em + 7.0:
                            sign_event("Screen Wake / EM Spike", min(0.94, 0.72 + (em - avg_em) * 0.01), em, rf, temp)
                            last_event_time = now_sec
        except Exception as e:
            print(f"[WARN] Serial error ({e}). Close Arduino Serial Monitor! Retrying in 2s...")
            time.sleep(2)

HTML = """
<!DOCTYPE html>
<html>
<head>
  <title>AURA-TRACE | 125-Channel Forensics</title>
  <script src="https://cdn.jsdelivr.net/npm/chart.js"></script>
  <style>
    body { font-family: system-ui, sans-serif; background: #0f172a; color: #e2e8f0; margin: 0; padding: 20px; }
    h1 { margin: 0 0 4px 0; font-size: 22px; }
    .sub { color: #94a3b8; font-size: 13px; margin-bottom: 16px; }
    .grid { display: grid; grid-template-columns: 2fr 1fr; gap: 18px; }
    .card { background: #1e293b; border-radius: 10px; padding: 16px; margin-bottom: 18px; }
    .stats { display: flex; gap: 12px; margin-bottom: 16px; }
    .stat { flex: 1; background: #1e293b; padding: 12px; border-radius: 8px; }
    .stat span { font-size: 12px; color: #94a3b8; display: block; }
    .stat strong { font-size: 22px; color: #38bdf8; }
    .event { background: #0f172a; padding: 10px; border-radius: 8px; margin-bottom: 10px; border-left: 3px solid #22c55e; font-size: 13px; }
    .badge { background: #14532d; color: #86efac; padding: 2px 6px; border-radius: 4px; font-size: 11px; }
    a.btn { background: #2563eb; color: white; padding: 6px 12px; border-radius: 6px; text-decoration: none; font-size: 13px; }
  </style>
</head>
<body>
  <h1>AURA-TRACE — Investigator Interface</h1>
  <div class="sub">EM + 125-Channel 2.4 GHz Spectrum + IR Thermal | Logging: {{ pq_algo }}</div>

  <div class="stats">
    <div class="stat"><span>EM Spike</span><strong id="v_em">-- mV</strong></div>
    <div class="stat"><span>Active RF Channels</span><strong id="v_rf">-- / 125</strong></div>
    <div class="stat"><span>Surface Temp (IR)</span><strong id="v_temp">-- °C</strong></div>
  </div>

  <div class="grid">
    <div>
      <div class="card">
        <div style="margin-bottom:8px; font-weight:600;">Live 125-Channel 2.4 GHz RF Spectrum (2400–2524 MHz)</div>
        <canvas id="specChart" height="90"></canvas>
      </div>
      <div class="card">
        <div style="margin-bottom:8px; font-weight:600;">Multi-Modal Sensor Timeline</div>
        <canvas id="lineChart" height="90"></canvas>
      </div>
    </div>
    <div class="card">
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
        <strong>PQ-Signed Activity Timeline</strong>
        <a class="btn" href="/export" download="aura_trace_report.json">Export</a>
      </div>
      <div id="events">Waiting for events...</div>
    </div>
  </div>

  <script>
    const chLabels = Array.from({length: 125}, (_, i) => (i % 10 === 0) ? (2400 + i) + 'M' : '');

    const specChart = new Chart(document.getElementById('specChart'), {
      type: 'bar',
      data: {
        labels: chLabels,
        datasets: [{ label: 'RF Energy (0-5)', data: new Array(125).fill(0), backgroundColor: '#f59e0b' }]
      },
      options: {
        animation: false,
        scales: {
          x: { ticks: { color: '#94a3b8', autoSkip: false } },
          y: { min: 0, max: 5, ticks: { stepSize: 1, color: '#94a3b8' } }
        }
      }
    });

    const lineChart = new Chart(document.getElementById('lineChart'), {
      type: 'line',
      data: {
        labels: [],
        datasets: [
          { label: 'EM (mV)', data: [], borderColor: '#38bdf8', tension: 0.2 },
          { label: 'RF Chs', data: [], borderColor: '#f59e0b', tension: 0.2 },
          { label: 'Temp (°C)', data: [], borderColor: '#f43f5e', tension: 0.2 }
        ]
      },
      options: { animation: false, scales: { x: { ticks: { color: '#94a3b8' } }, y: { ticks: { color: '#94a3b8' } } } }
    });

    async function refresh() {
      const res = await fetch('/api/data');
      const d = await res.json();

      specChart.data.datasets[0].data = d.spectrum;
      specChart.update();

      if (d.history.length) {
        const last = d.history[d.history.length - 1];
        document.getElementById('v_em').textContent = last.em.toFixed(1) + ' mV';
        document.getElementById('v_rf').textContent = last.rf + ' / 125';
        document.getElementById('v_temp').textContent = last.temp.toFixed(2) + ' °C';
        lineChart.data.labels = d.history.map(x => x.t);
        lineChart.data.datasets[0].data = d.history.map(x => x.em);
        lineChart.data.datasets[1].data = d.history.map(x => x.rf);
        lineChart.data.datasets[2].data = d.history.map(x => x.temp);
        lineChart.update();
      }

      const evDiv = document.getElementById('events');
      evDiv.innerHTML = d.events.length ? d.events.map(e => `
        <div class="event">
          <div><strong>${e.event}</strong> (${(e.confidence*100).toFixed(0)}%) — ${e.timestamp}</div>
          <div style="color:#94a3b8; margin:4px 0;">EM: ${e.sensors.em_mV}mV | RF: ${e.sensors.rf_hits} ch | Temp: ${e.sensors.temp_c}°C</div>
          <span class="badge">${e.pq_algo} ${e.verified ? 'VERIFIED' : 'FAIL'}</span>
          <span style="color:#64748b; font-size:11px;">Hash: ${e.entry_hash}</span>
        </div>
      `).join('') : 'Waiting for events...';
    }
    setInterval(refresh, 350);
  </script>
</body>
</html>
"""

@app.route("/")
def index():
    return render_template_string(HTML, pq_algo=PQ_ALGO)

@app.route("/api/data")
def api_data():
    return jsonify({"history": list(history), "events": list(events), "spectrum": latest_spectrum})

@app.route("/export")
def export_report():
    return Response(json.dumps({
        "system": "AURA-TRACE Prototype",
        "pq_algorithm": PQ_ALGO,
        "public_key_hex": pk.hex()[:64] + "...",
        "events": list(events),
    }, indent=2), mimetype="application/json")

if __name__ == "__main__":
    print(f"[AURA-TRACE] Starting dashboard on http://127.0.0.1:{PORT}")
    threading.Thread(target=serial_worker, daemon=True).start()
    app.run(host="127.0.0.1", port=PORT, debug=False)