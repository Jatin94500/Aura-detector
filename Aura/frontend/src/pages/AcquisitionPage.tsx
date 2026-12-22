import * as React from 'react';
import { motion } from 'motion/react';
import {
  ChevronDown,
  ChevronUp,
  CircleDot,
  Download,
  Play,
  RefreshCw,
  Send,
  Square,
  Target,
  Trash2,
  Usb,
  Zap,
} from 'lucide-react';
import { useAuraStore } from '../store/useAuraStore';
import { api } from '../lib/api';
import { SpectrumChart } from '../components/SpectrumChart';
import { Button, Sheet, StatusBadge } from '../components/ui/primitives';

export function AcquisitionPage() {
  const runtime = useAuraStore((s) => s.runtime);
  const ports = useAuraStore((s) => s.ports);
  const rawLines = useAuraStore((s) => s.rawLines);
  const clearRawLines = useAuraStore((s) => s.clearRawLines);
  const refreshPorts = useAuraStore((s) => s.refreshPorts);
  const connectSerial = useAuraStore((s) => s.connectSerial);
  const disconnectSerial = useAuraStore((s) => s.disconnectSerial);
  const sendSerialCommand = useAuraStore((s) => s.sendSerialCommand);
  const startSimulator = useAuraStore((s) => s.startSimulator);
  const stopAll = useAuraStore((s) => s.stopAll);
  const startCalibration = useAuraStore((s) => s.startCalibration);
  const finishCalibration = useAuraStore((s) => s.finishCalibration);
  const startRecording = useAuraStore((s) => s.startRecording);
  const stopRecording = useAuraStore((s) => s.stopRecording);
  const injectEvent = useAuraStore((s) => s.injectEvent);

  const [inputMode, setInputMode] = React.useState<'hardware' | 'simulator'>(
    runtime?.serial_connected ? 'hardware' : 'simulator',
  );
  const [selectedPort, setSelectedPort] = React.useState('');
  const [baud, setBaud] = React.useState(115200);
  const [caseId, setCaseId] = React.useState('CASE-2026-041');
  const [deviceType, setDeviceType] = React.useState('Android');
  const [deviceId, setDeviceId] = React.useState('D-3108');
  const [probeNote, setProbeNote] = React.useState('1.5 cm rear center');
  const [scenario, setScenario] = React.useState<'mixed_forensic' | 'idle_baseline' | 'burst_stress'>(
    'mixed_forensic',
  );
  const [recDevice, setRecDevice] = React.useState('Phone_A');
  const [recLabel, setRecLabel] = React.useState(0);
  const [consoleOpen, setConsoleOpen] = React.useState(true);
  const [cmd, setCmd] = React.useState('PING');
  const [calCountdown, setCalCountdown] = React.useState<number | null>(null);

  React.useEffect(() => {
    refreshPorts();
  }, [refreshPorts]);

  React.useEffect(() => {
    if (!selectedPort && ports.length > 0) setSelectedPort(ports[0].device);
  }, [ports, selectedPort]);

  const serialConnected = runtime?.serial_connected ?? false;
  const simRunning = runtime?.simulator_running ?? false;
  const recording = runtime?.recording ?? false;
  const latest = runtime?.last_frame ?? null;

  const targetSummary = `${deviceType} (ID: ${deviceId}) · ${caseId}`;

  const run10sCalibration = async () => {
    await startCalibration();
    setCalCountdown(10);
    let left = 10;
    const timer = window.setInterval(async () => {
      left -= 1;
      if (left <= 0) {
        window.clearInterval(timer);
        setCalCountdown(null);
        await finishCalibration();
      } else {
        setCalCountdown(left);
      }
    }, 1000);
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
          Acquisition
        </h1>
      </div>

      {/* Input source + Target metadata */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Sheet className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[14px] font-semibold text-[#111827]">Input Source</h2>
            <div className="inline-flex rounded-full border border-[#E5E7EB] bg-[#EBECEF] p-0.5 text-[12px]">
              <button
                type="button"
                onClick={() => setInputMode('hardware')}
                className={`rounded-full px-3 py-1 font-medium transition-all ${
                  inputMode === 'hardware'
                    ? 'bg-[#F9E79F] text-[#1F1A0A] shadow-xs'
                    : 'text-[#6B7280] hover:text-[#111827]'
                }`}
              >
                ESP32 Serial
              </button>
              <button
                type="button"
                onClick={() => setInputMode('simulator')}
                className={`rounded-full px-3 py-1 font-medium transition-all ${
                  inputMode === 'simulator'
                    ? 'bg-[#F9E79F] text-[#1F1A0A] shadow-xs'
                    : 'text-[#6B7280] hover:text-[#111827]'
                }`}
              >
                Local Stream
              </button>
            </div>
          </div>

          {inputMode === 'hardware' ? (
            <div className="space-y-3.5 text-[12px]">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="sm:col-span-2 space-y-1">
                  <span className="font-medium text-[#4B5563]">COM / Serial Port</span>
                  <div className="flex gap-2">
                    <select
                      value={selectedPort}
                      onChange={(e) => setSelectedPort(e.target.value)}
                      className="h-9 w-full rounded-[10px] border border-[#E5E7EB] bg-white px-2.5 font-mono text-[12px] text-[#111827] focus:outline-none focus:border-[#F39C12]"
                    >
                      {ports.length === 0 && <option value="">No serial ports detected</option>}
                      {ports.map((p) => (
                        <option key={p.device} value={p.device}>
                          {p.device} — {p.description}
                        </option>
                      ))}
                    </select>
                    <Button variant="secondary" onClick={() => refreshPorts()} aria-label="Refresh Ports">
                      <RefreshCw className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </label>

                <label className="space-y-1">
                  <span className="font-medium text-[#4B5563]">Baud</span>
                  <select
                    value={baud}
                    onChange={(e) => setBaud(Number(e.target.value))}
                    className="h-9 w-full rounded-[10px] border border-[#E5E7EB] bg-white px-2.5 font-mono text-[12px] text-[#111827] focus:outline-none focus:border-[#F39C12]"
                  >
                    <option value={115200}>115200</option>
                    <option value={230400}>230400</option>
                    <option value={9600}>9600</option>
                  </select>
                </label>
              </div>

              <div className="flex flex-wrap gap-2">
                {serialConnected ? (
                  <Button variant="subtleDanger" onClick={() => disconnectSerial()}>
                    <Square className="h-3.5 w-3.5" />
                    <span>Disconnect</span>
                  </Button>
                ) : (
                  <Button
                    variant="primary"
                    disabled={!selectedPort}
                    onClick={() => connectSerial(selectedPort, baud, targetSummary)}
                  >
                    <Usb className="h-3.5 w-3.5" />
                    <span>Connect</span>
                  </Button>
                )}
                <a
                  href={api.firmwareUrl('main')}
                  className="inline-flex h-9 items-center gap-1.5 rounded-[11px] border border-[#E5E7EB] bg-white px-3.5 text-[12px] font-medium text-[#111827] hover:bg-[#F5F6F8] shadow-[0_1px_2px_rgba(17,24,39,0.04)]"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Main Firmware</span>
                </a>
                <a
                  href={api.firmwareUrl('test')}
                  className="inline-flex h-9 items-center gap-1.5 rounded-[11px] border border-[#E5E7EB] bg-white px-3.5 text-[12px] font-medium text-[#111827] hover:bg-[#F5F6F8] shadow-[0_1px_2px_rgba(17,24,39,0.04)]"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Test Sketch</span>
                </a>
              </div>
              <p className="text-[11px] text-[#6B7280]">
                Accepts <code className="font-mono text-[#374151]">EM:142,RF:18,TEMP:31.45</code>, 5-field 125-channel CSV (<code className="font-mono text-[#374151]">aura_trace.py</code>), legacy CSV, or 10 Hz NDJSON.
              </p>
            </div>
          ) : (
            <div className="space-y-3.5 text-[12px]">
              <div className="flex flex-wrap gap-2">
                <select
                  value={scenario}
                  onChange={(e) => setScenario(e.target.value as typeof scenario)}
                  className="h-9 flex-1 min-w-[180px] rounded-[10px] border border-[#E5E7EB] bg-white px-2.5 text-[12px] text-[#111827] focus:outline-none focus:border-[#F39C12]"
                >
                  <option value="mixed_forensic">Mixed cycle</option>
                  <option value="idle_baseline">Idle baseline</option>
                  <option value="burst_stress">Burst stress</option>
                </select>
                {simRunning ? (
                  <Button variant="secondary" onClick={() => stopAll()}>
                    <Square className="h-3.5 w-3.5" />
                    <span>Stop</span>
                  </Button>
                ) : (
                  <Button variant="primary" onClick={() => startSimulator(scenario)}>
                    <Play className="h-3.5 w-3.5" />
                    <span>Start Stream</span>
                  </Button>
                )}
              </div>

              <div className="space-y-2 border-t border-[#E5E7EB] pt-3">
                <div className="flex items-center gap-1.5 font-medium text-[#4B5563]">
                  <Zap className="h-3.5 w-3.5 text-[#8A5A00]" />
                  <span>Event Triggers</span>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={!simRunning}
                    onClick={() => injectEvent('Screen Wake', 4.0)}
                  >
                    Trigger Screen Wake
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={!simRunning}
                    onClick={() => injectEvent('Network Burst', 5.0)}
                  >
                    Trigger Network Burst
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={!simRunning}
                    onClick={() => injectEvent('High Processing', 8.0)}
                  >
                    Trigger High Processing
                  </Button>
                </div>
              </div>
            </div>
          )}
        </Sheet>

        {/* Target Metadata */}
        <Sheet className="p-5 space-y-3.5 text-[12px]">
          <h2 className="text-[14px] font-semibold text-[#111827]">Target Metadata</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="font-medium text-[#4B5563]">Case ID</span>
              <input
                type="text"
                value={caseId}
                onChange={(e) => setCaseId(e.target.value)}
                className="h-9 w-full rounded-[10px] border border-[#E5E7EB] bg-white px-2.5 font-mono text-[#111827] focus:outline-none focus:border-[#F39C12]"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-[#4B5563]">Device Type</span>
              <select
                value={deviceType}
                onChange={(e) => setDeviceType(e.target.value)}
                className="h-9 w-full rounded-[10px] border border-[#E5E7EB] bg-white px-2.5 text-[#111827] focus:outline-none focus:border-[#F39C12]"
              >
                <option>Android</option>
                <option>iOS</option>
                <option>Laptop</option>
                <option>IoT Device</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="font-medium text-[#4B5563]">Device ID</span>
              <input
                type="text"
                value={deviceId}
                onChange={(e) => setDeviceId(e.target.value)}
                className="h-9 w-full rounded-[10px] border border-[#E5E7EB] bg-white px-2.5 font-mono text-[#111827] focus:outline-none focus:border-[#F39C12]"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-[#4B5563]">Probe Distance Note</span>
              <input
                type="text"
                value={probeNote}
                onChange={(e) => setProbeNote(e.target.value)}
                className="h-9 w-full rounded-[10px] border border-[#E5E7EB] bg-white px-2.5 text-[#111827] focus:outline-none focus:border-[#F39C12]"
              />
            </label>
          </div>
        </Sheet>
      </div>

      {/* Sensor health + Calibration + Dataset Recorder */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Sheet className="p-5 space-y-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-[14px] font-semibold text-[#111827] flex items-center gap-2">
                <Target className="h-4 w-4 text-[#8A5A00]" />
                Sensor Health &amp; Baseline Calibration
              </h2>
              <p className="text-[12px] text-[#6B7280]">
                Sample 10 seconds of idle background noise near the locked target.
              </p>
            </div>
            <Button
              size="sm"
              variant="secondary"
              disabled={(!serialConnected && !simRunning) || calCountdown !== null}
              onClick={run10sCalibration}
            >
              {calCountdown !== null ? `Sampling (${calCountdown}s)…` : 'Calibrate Baseline (10s)'}
            </Button>
          </div>

          <div className="rounded-[12px] border border-[#ECEEF2] bg-white px-4 divide-y divide-[#F1F2F5] text-[12px]">
            <HealthRow
              name="ADS1115 (LM358L EM)"
              ok={latest ? latest.sensors.ads1115 : null}
              reading={latest ? `${latest.em_pp_mv.toFixed(1)} mV (bias ${latest.em_dc_mv.toFixed(0)} mV)` : '—'}
            />
            <HealthRow
              name="nRF24L01 (2.4 GHz RF)"
              ok={latest ? latest.sensors.nrf24l01 : null}
              reading={latest ? `${latest.rf_hits} hits (${latest.rf_active_ch} ch)` : '—'}
            />
            <HealthRow
              name="MLX90614 (IR Thermal)"
              ok={latest ? latest.sensors.mlx90614 : null}
              reading={latest?.temp_c != null ? `${latest.temp_c.toFixed(2)} °C (amb ${latest.amb_c?.toFixed(1) ?? '—'} °C)` : '—'}
            />
          </div>

          {runtime?.calibration_result && (
            <div className="rounded-[10px] border border-[#BDE87E] bg-[#D6F7A3] px-3 py-2 font-mono text-[11px] font-medium text-[#2E6B00] tabular-nums">
              Locked baseline: EM {runtime.calibration_result.em_baseline_mv.toFixed(1)} mV (±
              {runtime.calibration_result.em_std_mv.toFixed(1)}) · RF{' '}
              {runtime.calibration_result.rf_baseline_hits.toFixed(1)} hits · IR{' '}
              {runtime.calibration_result.temp_baseline_c.toFixed(2)} °C
            </div>
          )}
        </Sheet>

        {/* Dataset Recorder Card */}
        <Sheet className="p-5 space-y-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-[14px] font-semibold text-[#111827]">
                Dataset Recorder (AuraFusionNet CSV)
              </h2>
              <p className="text-[12px] text-[#6B7280]">
                Saves 30-step (3.0 s) overlapping windows directly to <code className="font-mono text-[11px] text-[#374151]">custom_esp32_dataset.csv</code>.
              </p>
            </div>
            <StatusBadge tone={recording ? 'bad' : 'neutral'} dot>
              {recording ? `Recording (${runtime?.record_windows_saved ?? 0} win)` : `${runtime?.record_windows_saved ?? 0} saved`}
            </StatusBadge>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[12px]">
            <label className="space-y-1">
              <span className="font-medium text-[#4B5563]">Device Name</span>
              <input
                type="text"
                value={recDevice}
                onChange={(e) => setRecDevice(e.target.value)}
                placeholder="Phone_A"
                className="h-9 w-full rounded-[10px] border border-[#E5E7EB] bg-white px-2.5 font-mono text-[#111827] focus:outline-none focus:border-[#F39C12]"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-[#4B5563]">Activity Label</span>
              <select
                value={recLabel}
                onChange={(e) => setRecLabel(Number(e.target.value))}
                className="h-9 w-full rounded-[10px] border border-[#E5E7EB] bg-white px-2.5 text-[#111827] focus:outline-none focus:border-[#F39C12]"
              >
                <option value={0}>0 — Idle / Standby</option>
                <option value={1}>1 — Screen Wake</option>
                <option value={2}>2 — Network Burst</option>
                <option value={3}>3 — High Processing</option>
              </select>
            </label>
          </div>

          <div className="flex flex-wrap gap-2">
            {recording ? (
              <Button variant="danger" onClick={() => stopRecording()}>
                <Square className="h-3.5 w-3.5" />
                <span>Stop Recording</span>
              </Button>
            ) : (
              <Button
                variant="primary"
                disabled={!serialConnected && !simRunning}
                onClick={() => startRecording(recDevice, recLabel)}
              >
                <CircleDot className="h-3.5 w-3.5" />
                <span>Start Recording CSV</span>
              </Button>
            )}
            <a
              href={api.datasetExportUrl()}
              className="inline-flex h-9 items-center gap-1.5 rounded-[11px] border border-[#E5E7EB] bg-white px-3.5 text-[12px] font-medium text-[#111827] hover:bg-[#F5F6F8] shadow-[0_1px_2px_rgba(17,24,39,0.04)]"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Download CSV</span>
            </a>
          </div>
        </Sheet>
      </div>

      {/* Live 2.4 GHz spectrum */}
      <Sheet className="p-5 space-y-3">
        <div>
          <h2 className="text-[14px] font-semibold text-[#111827]">Live 2.4 GHz RPD Spectrum (nRF24L01)</h2>
          <p className="text-[12px] text-[#6B7280]">25 bins × 5 MHz across 2400–2525 MHz</p>
        </div>
        <div className="rounded-[12px] border border-[#ECEEF2] bg-white p-3">
          <SpectrumChart height={210} />
        </div>
      </Sheet>

      {/* Collapsible Raw Serial Console */}
      <Sheet className="overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3 bg-[#F6F7F8] border-b border-[#ECEEF2]">
          <button
            type="button"
            onClick={() => setConsoleOpen(!consoleOpen)}
            className="flex items-center gap-2 text-[13px] font-semibold text-[#111827]"
          >
            {consoleOpen ? <ChevronUp className="h-4 w-4 text-[#6B7280]" /> : <ChevronDown className="h-4 w-4 text-[#6B7280]" />}
            <span>Raw Serial Console</span>
            <span className="font-mono text-[11px] font-normal text-[#6B7280]">
              ({rawLines.length} lines)
            </span>
          </button>
          <Button size="sm" variant="ghost" onClick={() => clearRawLines()}>
            <Trash2 className="h-3.5 w-3.5" />
            <span>Clear Console</span>
          </Button>
        </div>

        {consoleOpen && (
          <div className="p-4 space-y-3 bg-white">
            <pre className="min-h-[140px] max-h-[220px] overflow-y-auto whitespace-pre-wrap break-all rounded-[12px] border border-[#ECEEF2] bg-[#F5F6F8] p-3.5 font-mono text-[11px] leading-relaxed text-[#374151]">
              {rawLines.length === 0
                ? 'Waiting for telemetry lines (NDJSON, 125-ch CSV, legacy CSV, or EM:142,RF:18,TEMP:31.45)…'
                : rawLines.slice(-40).join('\n')}
            </pre>
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (cmd.trim()) sendSerialCommand(cmd.trim());
              }}
            >
              <input
                type="text"
                value={cmd}
                onChange={(e) => setCmd(e.target.value)}
                placeholder="PING, STATUS, RATE 100, GAIN 1, FORMAT json|csv"
                className="h-9 flex-1 rounded-[10px] border border-[#E5E7EB] bg-white px-3 font-mono text-[12px] text-[#111827] focus:outline-none focus:border-[#F39C12]"
              />
              <Button type="submit" variant="secondary" disabled={!serialConnected}>
                <Send className="h-3.5 w-3.5" />
                <span>Send</span>
              </Button>
            </form>
          </div>
        )}
      </Sheet>
    </motion.div>
  );
}

function HealthRow({
  name,
  ok,
  reading,
}: {
  name: string;
  ok: boolean | null;
  reading: string;
}) {
  return (
    <div className="flex items-center justify-between gap-3 py-2.5">
      <div className="flex items-center gap-2 min-w-0">
        <span
          className={`h-2 w-2 rounded-full shrink-0 ${
            ok === true ? 'bg-[#4D9900]' : ok === false ? 'bg-[#E11D48]' : 'bg-[#D1D5DB]'
          }`}
        />
        <span className="font-medium text-[#111827] truncate">{name}</span>
      </div>
      <span className="font-mono text-[11px] text-[#4B5563] tabular-nums">{reading}</span>
    </div>
  );
}
