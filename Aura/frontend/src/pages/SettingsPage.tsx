import * as React from 'react';
import { motion } from 'motion/react';
import { Download, KeyRound, Plus, Trash2, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { useAuraStore } from '../store/useAuraStore';
import { api } from '../lib/api';
import { HardwareSchematic } from '../components/HardwareSchematic';
import { Button, Sheet, StatusBadge } from '../components/ui/primitives';
import { formatDateTime } from '../lib/format';

const PINOUT = [
  { subsystem: 'I2C Bus (100 kHz)', module: 'ADS1115 (0x48)', pins: 'VDD→3V3 · GND/ADDR→GND · SDA→21 · SCL→22' },
  { subsystem: 'I2C Bus (100 kHz)', module: 'MLX90614 (0x5A)', pins: 'VIN→3V3 · GND→GND · SDA→21 · SCL→22' },
  { subsystem: 'I2C Bus (optional)', module: 'SSD1306 OLED (0x3C)', pins: 'VCC→3V3 · GND→GND · SDA→21 · SCL→22' },
  { subsystem: 'VSPI (3.3V ONLY)', module: 'nRF24L01 (+10 µF cap)', pins: 'CE→4 · CSN→5 · SCK→18 · MOSI→23 · MISO→19' },
  { subsystem: 'Zero-Diode EM Front-End', module: 'LM358L (101× AC gain)', pins: 'Pin8→3V3 · Pin4→GND · 1.65V bias→Loop→Pin3 · Pin1→1kΩ→A0' },
];

export function SettingsPage() {
  const runtime = useAuraStore((s) => s.runtime);
  const sessions = useAuraStore((s) => s.sessions);
  const modelMetrics = useAuraStore((s) => s.modelMetrics);
  const refreshModelMetrics = useAuraStore((s) => s.refreshModelMetrics);
  const saveThresholds = useAuraStore((s) => s.saveThresholds);
  const createNewSession = useAuraStore((s) => s.createNewSession);
  const rotatePqcKeys = useAuraStore((s) => s.rotatePqcKeys);
  const clearSimSessions = useAuraStore((s) => s.clearSimSessions);
  const loadSession = useAuraStore((s) => s.loadSession);
  const refreshSessions = useAuraStore((s) => s.refreshSessions);

  const [newLabel, setNewLabel] = React.useState(runtime?.device_label ?? 'Target Android (ID: D-3108)');
  const [newNotes, setNewNotes] = React.useState('');
  const [minConf, setMinConf] = React.useState(runtime?.thresholds?.rf_min_confidence ?? 0.52);

  React.useEffect(() => {
    refreshSessions();
    refreshModelMetrics();
  }, [refreshSessions, refreshModelMetrics]);

  const handleOnnxUpload = async (file: File) => {
    try {
      const res = await api.uploadOnnxModel(file);
      toast.success(`Loaded ${file.name} (${res.active_mode})`);
      await refreshModelMetrics();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'ONNX upload failed');
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
      className="px-4 sm:px-6 lg:px-7 py-5 max-w-[1420px] w-full mx-auto space-y-5"
    >
      <div>
        <h1 className="text-[24px] font-semibold leading-tight tracking-[-0.02em] text-[#111827]">
          Settings
        </h1>
      </div>

      {/* AI Inference + PQC Keys */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Sheet className="p-5 space-y-3.5 text-[12px]">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-[14px] font-semibold text-[#111827]">AI Inference (AuraFusionNet)</h2>
              <p className="text-[12px] text-[#6B7280]">
                Hot-swap retrained <code className="font-mono text-[11px] text-[#374151]">.onnx</code> models without restarting FastAPI.
              </p>
            </div>
            <StatusBadge tone={runtime?.onnx_model_available ? 'ok' : 'neutral'}>
              {runtime?.onnx_model_available ? 'ONNX Loaded' : 'Missing'}
            </StatusBadge>
          </div>

          <dl className="space-y-2 border border-[#ECEEF2] bg-white rounded-[12px] p-3.5">
            <Row label="Active file" value="data/models/aura_fusion_net.onnx" mono />
            <Row label="Input window" value="30 samples (3.0 s @ 10 Hz)" mono />
            <Row label="Params / size" value={modelMetrics ? `${modelMetrics.param_count.toLocaleString()} · ${modelMetrics.onnx_size_kb} KB` : '—'} mono />
            <Row label="CPU latency" value={modelMetrics ? `${modelMetrics.avg_latency_ms.toFixed(3)} ms` : '—'} mono />
          </dl>

          <label className="block space-y-1">
            <div className="flex justify-between">
              <span className="font-medium text-[#4B5563]">Minimum Confidence Threshold</span>
              <span className="font-mono font-medium text-[#111827] tabular-nums">{minConf.toFixed(2)}</span>
            </div>
            <input
              type="range"
              min={0.4}
              max={0.95}
              step={0.02}
              value={minConf}
              onChange={(e) => setMinConf(Number(e.target.value))}
              className="w-full accent-[#F39C12]"
            />
          </label>

          <div className="flex flex-wrap gap-2">
            <Button
              variant="primary"
              onClick={() => saveThresholds({ ...runtime?.thresholds, rf_min_confidence: minConf })}
            >
              Save Threshold
            </Button>
            <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-[11px] border border-[#E5E7EB] bg-white px-3.5 font-medium text-[#111827] hover:bg-[#F5F6F8] shadow-[0_1px_2px_rgba(17,24,39,0.04)]">
              <Upload className="h-3.5 w-3.5" />
              <span>Upload New ONNX Model</span>
              <input
                type="file"
                accept=".onnx"
                className="sr-only"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handleOnnxUpload(file);
                }}
              />
            </label>
          </div>
        </Sheet>

        {/* PQC Keys */}
        <Sheet className="p-5 space-y-3.5 text-[12px]">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-[14px] font-semibold text-[#111827] flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-[#8A5A00]" />
                Post-Quantum Key Custody
              </h2>
              <p className="text-[12px] text-[#6B7280]">
                {runtime?.pqc.algorithm} ({runtime?.pqc.nist_standard}) · old public keys archived
              </p>
            </div>
            <StatusBadge tone={runtime?.pqc.production_grade ? 'ok' : 'warn'}>
              {runtime?.pqc.production_grade ? 'liboqs native' : 'dilithium-py'}
            </StatusBadge>
          </div>

          <dl className="space-y-2 border border-[#ECEEF2] bg-white rounded-[12px] p-3.5">
            <Row label="Key fingerprint" value={runtime?.pqc.key_fingerprint ?? '—'} mono />
            <Row label="Public key bytes" value={`${runtime?.pqc.public_key_bytes ?? 0} B`} mono />
            <Row label="SLH-DSA (FIPS 205)" value={runtime?.pqc.slh_dsa_available ? 'Available' : 'Unavailable (needs liboqs)'} mono />
          </dl>

          <p className="text-[11px] leading-relaxed text-[#6B7280]">{runtime?.pqc.security_note}</p>

          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => rotatePqcKeys()}>
              Generate New PQC Keypair
            </Button>
            <a
              href={api.publicKeyUrl()}
              className="inline-flex h-9 items-center gap-1.5 rounded-[11px] border border-[#E5E7EB] bg-white px-3.5 font-medium text-[#111827] hover:bg-[#F5F6F8] shadow-[0_1px_2px_rgba(17,24,39,0.04)]"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export Public Key (.pub)</span>
            </a>
          </div>
        </Sheet>
      </div>

      {/* Hardware Schematic + Pinout */}
      <Sheet className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[14px] font-semibold text-[#111827]">
              Zero-Diode Hardware Pinout Reference
            </h2>
            <p className="text-[12px] text-[#6B7280]">
              Defaults: 115200 baud · 10 Hz target polling · LM358L 101× AC gain.
            </p>
          </div>
          <a
            href={api.firmwareUrl('wiring')}
            className="inline-flex h-8.5 items-center gap-1.5 rounded-[10px] border border-[#E5E7EB] bg-white px-3 text-[12px] font-medium text-[#111827] hover:bg-[#F5F6F8] shadow-[0_1px_2px_rgba(17,24,39,0.04)]"
          >
            <Download className="h-3.5 w-3.5" />
            <span>WIRING.md</span>
          </a>
        </div>
        <HardwareSchematic />
        <div className="overflow-x-auto rounded-[12px] border border-[#ECEEF2] bg-white">
          <table className="w-full min-w-[600px] border-collapse text-left text-[12px]">
            <thead>
              <tr className="border-b border-[#ECEEF2] bg-[#F6F7F8] text-[11.5px] font-semibold text-[#6B7280]">
                <th className="py-2.5 px-4">Bus / Stage</th>
                <th className="py-2.5 px-4">Component</th>
                <th className="py-2.5 px-4">Pin Connections</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F2F5]">
              {PINOUT.map((row) => (
                <tr key={row.module} className="hover:bg-[#F6F7F8]">
                  <td className="py-2.5 px-4 text-[#4B5563]">{row.subsystem}</td>
                  <td className="py-2.5 px-4 font-medium text-[#111827]">{row.module}</td>
                  <td className="py-2.5 px-4 font-mono text-[11px] text-[#374151]">{row.pins}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Sheet>

      {/* Storage + New Session */}
      <Sheet className="overflow-hidden bg-white border-[#ECEEF2]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#ECEEF2] bg-[#F6F7F8] px-5 py-3.5">
          <div>
            <h2 className="text-[14px] font-semibold text-[#111827]">Stored Sessions &amp; Retention</h2>
            <p className="text-[11px] font-mono text-[#6B7280]">h:\Aura\data\aura_trace.sqlite3 + data\chains\*.jsonl</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              value={newLabel}
              onChange={(e) => setNewLabel(e.target.value)}
              placeholder="Device label"
              className="h-8 w-44 rounded-[9px] border border-[#E5E7EB] bg-white px-2.5 text-[12px] text-[#111827] focus:outline-none focus:border-[#F39C12]"
            />
            <Button
              size="sm"
              variant="primary"
              onClick={() => {
                createNewSession(newLabel, newNotes);
                setNewNotes('');
              }}
            >
              <Plus className="h-3.5 w-3.5" />
              <span>New Session</span>
            </Button>
            <Button
              size="sm"
              variant="subtleDanger"
              onClick={() => {
                if (window.confirm('Delete all test sessions and logs?')) {
                  clearSimSessions();
                }
              }}
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Clear Test Sessions</span>
            </Button>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[680px] border-collapse text-left text-[12px]">
            <thead>
              <tr className="border-b border-[#ECEEF2] bg-[#F9FAFB] text-[11.5px] font-semibold text-[#6B7280]">
                <th className="px-5 py-2.5">Session ID</th>
                <th className="px-4 py-2.5">Device</th>
                <th className="px-4 py-2.5">Source</th>
                <th className="px-4 py-2.5">Started</th>
                <th className="px-4 py-2.5 text-right">Frames</th>
                <th className="px-4 py-2.5 text-right">Events</th>
                <th className="px-5 py-2.5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F2F5]">
              {sessions.map((s) => {
                const active = s.session_id === runtime?.active_session?.session_id;
                return (
                  <tr key={s.session_id} className={active ? 'bg-[#FDF6D8]' : 'hover:bg-[#F6F7F8]'}>
                    <td className="px-5 py-2.5 font-mono text-[#111827]">{s.session_id}</td>
                    <td className="px-4 py-2.5 text-[#111827]">{s.device_label}</td>
                    <td className="px-4 py-2.5">
                      <StatusBadge tone={s.source === 'serial' ? 'ok' : s.source === 'simulator' ? 'em' : 'neutral'}>
                        {s.source === 'simulator' ? 'stream' : s.source}
                      </StatusBadge>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[11px] text-[#6B7280]">{formatDateTime(s.started_at_utc)}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-[#111827]">{s.frame_count}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-[#111827]">{s.event_count}</td>
                    <td className="px-5 py-2.5 text-right">
                      <Button size="sm" variant={active ? 'ghost' : 'secondary'} disabled={active} onClick={() => loadSession(s.session_id)}>
                        {active ? 'Active' : 'Inspect'}
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Sheet>
    </motion.div>
  );
}

function Row({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex justify-between gap-2">
      <dt className="text-[#6B7280]">{label}</dt>
      <dd className={`text-[#111827] font-medium ${mono ? 'font-mono text-[11px]' : ''}`}>{value}</dd>
    </div>
  );
}
