import * as React from 'react';
import { motion } from 'motion/react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Download, RotateCcw, ZoomIn, ZoomOut } from 'lucide-react';
import { useAuraStore } from '../store/useAuraStore';
import { api } from '../lib/api';
import { eventColor, formatTimeHms } from '../lib/format';
import { Button, Sheet, StatusBadge } from '../components/ui/primitives';
import type { FusionMode } from '../lib/types';

const TOOLTIP_STYLE = {
  background: '#FFFFFF',
  color: '#111827',
  border: '1px solid #E5E7EB',
  borderRadius: '10px',
  boxShadow: '0 8px 24px rgba(17, 24, 39, 0.08)',
  fontSize: '12px',
};

export function AnalysisPage() {
  const frames = useAuraStore((s) => s.frames);
  const blocks = useAuraStore((s) => s.blocks);
  const sessions = useAuraStore((s) => s.sessions);
  const runtime = useAuraStore((s) => s.runtime);
  const modelMetrics = useAuraStore((s) => s.modelMetrics);
  const refreshModelMetrics = useAuraStore((s) => s.refreshModelMetrics);
  const saveThresholds = useAuraStore((s) => s.saveThresholds);
  const loadSession = useAuraStore((s) => s.loadSession);

  const [zoomCount, setZoomCount] = React.useState(180);
  const [showBands, setShowBands] = React.useState(true);
  const [showBaseline, setShowBaseline] = React.useState(true);
  const [showEmLine, setShowEmLine] = React.useState(true);
  const [showRfLine, setShowRfLine] = React.useState(true);
  const [showTempLine, setShowTempLine] = React.useState(true);
  const [mode, setMode] = React.useState<FusionMode>(runtime?.fusion_mode ?? 'onnx_fusion');
  const [draft, setDraft] = React.useState<Record<string, number>>(runtime?.thresholds ?? {});

  React.useEffect(() => {
    refreshModelMetrics();
  }, [refreshModelMetrics]);

  React.useEffect(() => {
    if (runtime?.thresholds) setDraft(runtime.thresholds);
    if (runtime?.fusion_mode) setMode(runtime.fusion_mode);
  }, [runtime?.thresholds, runtime?.fusion_mode]);

  const series = React.useMemo(() => {
    const slice = frames.slice(-zoomCount);
    return slice.map((f, idx) => ({
      idx,
      t: formatTimeHms(f.ts_utc),
      em: Number(f.em_pp_mv.toFixed(1)),
      rf: f.rf_hits,
      temp: f.temp_c ?? 29.5,
      slope: Number((f.thermal_slope_c_s * 5).toFixed(3)),
      state: f.active_state,
      emBase: Number(f.em_baseline_mv.toFixed(1)),
      rfBase: Number(f.rf_baseline_hits.toFixed(1)),
    }));
  }, [frames, zoomCount]);

  // Event overlay contiguous spans
  const bands = React.useMemo(() => {
    if (!showBands) return [];
    const out: Array<{ start: string; end: string; state: string }> = [];
    for (let i = 0; i < series.length; i++) {
      const st = series[i].state;
      if (st === 'Idle / Standby') continue;
      const last = out[out.length - 1];
      if (last && last.state === st) last.end = series[i].t;
      else out.push({ start: series[i].t, end: series[i].t, state: st });
    }
    return out;
  }, [series, showBands]);

  const latest = frames[frames.length - 1] ?? runtime?.last_frame ?? null;
  const attn = latest?.attention ?? { em: 0.34, rf: 0.33, thermal: 0.33 };

  // 125-channel 2.4 GHz spectrum (2400-2524 MHz, energy 0-5) matching aura_trace.py.
  // Uses exact rf_spectrum_125 when available; otherwise derives smoothly from 25 rf_bins.
  const spectrum125 = React.useMemo(() => {
    const raw125 = latest?.rf_spectrum_125;
    const hasRaw125 = Array.isArray(raw125) && raw125.length === 125 && raw125.some((v) => v > 0);
    if (hasRaw125) {
      return raw125.map((energy, i) => ({
        ch: i,
        mhz: 2400 + i,
        label: i % 10 === 0 ? `${2400 + i}M` : '',
        energy: Math.max(0, Math.min(5, energy)),
      }));
    }
    const bins = latest?.rf_bins ?? [];
    return Array.from({ length: 125 }, (_, i) => {
      const b = Math.floor(i / 5);
      const binVal = bins[b] ?? 0;
      const offset = Math.abs((i % 5) - 2);
      const scaled = binVal > 0 ? Math.max(0, Math.min(5, Math.round(binVal / 2.4 - offset * 0.5))) : 0;
      return {
        ch: i,
        mhz: 2400 + i,
        label: i % 10 === 0 ? `${2400 + i}M` : '',
        energy: scaled,
      };
    });
  }, [latest]);

  const activeChannels125 = React.useMemo(
    () => spectrum125.filter((d) => d.energy > 0).length,
    [spectrum125],
  );
  const peakChannel125 = React.useMemo(() => {
    let bestIdx = -1;
    let bestVal = 0;
    for (const d of spectrum125) {
      if (d.energy > bestVal) {
        bestVal = d.energy;
        bestIdx = d.ch;
      }
    }
    return bestIdx >= 0 ? 2400 + bestIdx : null;
  }, [spectrum125]);

  const activeCount = frames.filter((f) => f.active_state !== 'Idle / Standby').length;
  const activePct = frames.length > 0 ? Math.round((activeCount / frames.length) * 100) : 0;
  const peakTemp = frames.reduce((m, f) => Math.max(m, f.temp_c ?? 0), 0);
  const peakRf = frames.reduce((m, f) => Math.max(m, f.rf_hits), 0);
  const emBaseAvg = latest?.em_baseline_mv ?? 120;
  const rfBaseAvg = latest?.rf_baseline_hits ?? 2;

  const sid = runtime?.active_session?.session_id;
  const maxCm = modelMetrics
    ? Math.max(1, ...modelMetrics.confusion_matrix.flat())
    : 1;

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
      className="px-4 sm:px-6 lg:px-7 py-5 max-w-[1420px] w-full mx-auto space-y-5"
    >
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[24px] font-semibold leading-tight tracking-[-0.02em] text-[#111827]">
            Signal Analysis
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Compare session"
            value={sid ?? ''}
            onChange={(e) => e.target.value && loadSession(e.target.value)}
            className="h-9 rounded-[10px] border border-[#E5E7EB] bg-white px-2.5 text-[12px] font-mono text-[#111827] focus:outline-none focus:border-[#F39C12]"
          >
            {sessions.map((s) => (
              <option key={s.session_id} value={s.session_id}>
                {s.session_id} ({s.event_count} ev)
              </option>
            ))}
          </select>
          {sid && (
            <a
              href={api.exportCsvUrl(sid, 'frames')}
              className="inline-flex h-9 items-center gap-1.5 rounded-[11px] border border-[#E5E7EB] bg-white px-3.5 text-[12px] font-medium text-[#111827] hover:bg-[#F5F6F8] shadow-[0_1px_2px_rgba(17,24,39,0.04)]"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export Frames CSV</span>
            </a>
          )}
        </div>
      </div>

      {/* Summary metrics row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <Stat label="Active vs. Idle" value={`${activePct}% active`} sub={`${frames.length} frames`} />
        <Stat label="Logged Events" value={`${blocks.length}`} sub="Signed ML-DSA-65" />
        <Stat label="Peak Surface Temp" value={peakTemp > 0 ? `${peakTemp.toFixed(2)} °C` : '—'} sub="MLX90614 max" />
        <Stat label="Strongest RF Burst" value={`${peakRf} hits`} sub="nRF24L01 max/sweep" />
      </div>

      {/* aura_trace.py Live Graphs: EM, Temperature & 125-Channel 2.4 GHz Spectrum */}
      <Sheet className="p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-[14px] font-semibold text-[#111827]">
              AURA-TRACE Live Spectrum &amp; Multi-Modal Timeline
            </h2>
            <p className="text-[12px] text-[#6B7280]">
              EM (mV), Surface Temp (°C), and 125-channel 2.4 GHz RF spectrum (2400–2524 MHz) integrated from <code className="font-mono text-[11px] text-[#374151]">aura_trace.py</code>.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[12px]">
            <div className="rounded-[10px] border border-[#E5E7EB] bg-[#F8FAFC] px-3 py-1.5 font-mono tabular-nums">
              <span className="text-[#6B7280] mr-1.5 font-sans">EM Spike</span>
              <strong className="text-[#0284C7]">{latest ? `${latest.em_pp_mv.toFixed(1)} mV` : '-- mV'}</strong>
            </div>
            <div className="rounded-[10px] border border-[#E5E7EB] bg-[#F8FAFC] px-3 py-1.5 font-mono tabular-nums">
              <span className="text-[#6B7280] mr-1.5 font-sans">Active RF</span>
              <strong className="text-[#D97706]">
                {latest ? `${latest.rf_active_ch || activeChannels125} / 125` : '-- / 125'}
              </strong>
              {peakChannel125 !== null && (
                <span className="ml-1.5 text-[10.5px] text-[#6B7280]">pk {peakChannel125}M</span>
              )}
            </div>
            <div className="rounded-[10px] border border-[#E5E7EB] bg-[#F8FAFC] px-3 py-1.5 font-mono tabular-nums">
              <span className="text-[#6B7280] mr-1.5 font-sans">Surface Temp</span>
              <strong className="text-[#E11D48]">
                {latest?.temp_c != null ? `${latest.temp_c.toFixed(2)} °C` : '-- °C'}
              </strong>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {/* 125-Channel 2.4 GHz RF Spectrum */}
          <div className="rounded-[14px] border border-[#ECEEF2] bg-white p-4 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] font-semibold text-[#111827]">
                Live 125-Channel 2.4 GHz RF Spectrum (2400–2524 MHz)
              </span>
              <span className="font-mono text-[11px] text-[#6B7280]">Energy 0–5</span>
            </div>
            <div className="h-[220px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={spectrum125} margin={{ top: 8, right: 8, left: -24, bottom: 2 }} barCategoryGap={0}>
                  <CartesianGrid stroke="#E5E7EB" strokeDasharray="3 3" vertical={false} />
                  <XAxis
                    dataKey="label"
                    interval={0}
                    tick={{ fill: '#6B7280', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' }}
                    tickLine={false}
                    axisLine={{ stroke: '#E5E7EB' }}
                  />
                  <YAxis
                    domain={[0, 5]}
                    ticks={[0, 1, 2, 3, 4, 5]}
                    allowDecimals={false}
                    tick={{ fill: '#6B7280', fontSize: 11, fontFamily: 'Google Sans, system-ui, sans-serif' }}
                    tickLine={false}
                    axisLine={false}
                  />
                  <Tooltip
                    cursor={{ fill: 'rgba(245, 158, 11, 0.14)' }}
                    contentStyle={TOOLTIP_STYLE}
                    labelFormatter={(_v, items) => {
                      const p = items?.[0]?.payload;
                      return p ? `Channel ${p.ch} (${p.mhz} MHz)` : '';
                    }}
                    formatter={(val) => [`${val} / 5`, 'RF Energy']}
                  />
                  <Bar dataKey="energy" fill="#F59E0B" isAnimationActive={false} radius={[1, 1, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Combined Multi-Modal Sensor Timeline (EM, RF Chs, Temp) */}
          <div className="rounded-[14px] border border-[#ECEEF2] bg-white p-4 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[12px] font-semibold text-[#111827]">
                Multi-Modal Sensor Timeline (EM, RF &amp; Temp)
              </span>
              <div className="flex items-center gap-1.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setShowEmLine((v) => !v)}
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-medium transition-opacity ${
                    showEmLine ? 'border-[#BAE6FD] bg-[#F0F9FF] text-[#0284C7]' : 'border-[#E5E7EB] text-[#9CA3AF] opacity-60'
                  }`}
                >
                  <span className="h-2 w-2 rounded-full bg-[#38BDF8]" />
                  EM (mV)
                </button>
                <button
                  type="button"
                  onClick={() => setShowRfLine((v) => !v)}
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-medium transition-opacity ${
                    showRfLine ? 'border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]' : 'border-[#E5E7EB] text-[#9CA3AF] opacity-60'
                  }`}
                >
                  <span className="h-2 w-2 rounded-full bg-[#F59E0B]" />
                  RF Chs
                </button>
                <button
                  type="button"
                  onClick={() => setShowTempLine((v) => !v)}
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-medium transition-opacity ${
                    showTempLine ? 'border-[#FECDD3] bg-[#FFF1F2] text-[#E11D48]' : 'border-[#E5E7EB] text-[#9CA3AF] opacity-60'
                  }`}
                >
                  <span className="h-2 w-2 rounded-full bg-[#F43F5E]" />
                  Temp (°C)
                </button>
              </div>
            </div>
            <div className="h-[220px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={series.slice(-80)} margin={{ top: 8, right: 6, left: -12, bottom: 2 }}>
                  <CartesianGrid stroke="#E5E7EB" strokeDasharray="3 3" vertical={false} />
                  <XAxis
                    dataKey="t"
                    tick={{ fill: '#6B7280', fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' }}
                    tickLine={false}
                    axisLine={{ stroke: '#E5E7EB' }}
                    minTickGap={34}
                  />
                  <YAxis
                    yAxisId="em"
                    tick={{ fill: '#0284C7', fontSize: 10.5 }}
                    axisLine={false}
                    tickLine={false}
                    width={46}
                    hide={!showEmLine}
                  />
                  <YAxis
                    yAxisId="rf"
                    orientation="right"
                    domain={[0, 125]}
                    hide
                  />
                  <YAxis
                    yAxisId="temp"
                    orientation="right"
                    domain={['auto', 'auto']}
                    tick={{ fill: '#E11D48', fontSize: 10.5 }}
                    axisLine={false}
                    tickLine={false}
                    width={42}
                    hide={!showTempLine}
                  />
                  <Tooltip
                    contentStyle={TOOLTIP_STYLE}
                    formatter={(val, name) => {
                      if (name === 'EM (mV)') return [`${val} mV`, name];
                      if (name === 'Temp (°C)') return [`${Number(val).toFixed(2)} °C`, name];
                      return [`${val} ch`, name];
                    }}
                  />
                  {showEmLine && (
                    <Line
                      yAxisId="em"
                      type="monotone"
                      dataKey="em"
                      name="EM (mV)"
                      stroke="#38BDF8"
                      strokeWidth={2}
                      dot={false}
                      isAnimationActive={false}
                    />
                  )}
                  {showRfLine && (
                    <Line
                      yAxisId="rf"
                      type="monotone"
                      dataKey="rf"
                      name="RF Chs"
                      stroke="#F59E0B"
                      strokeWidth={2}
                      dot={false}
                      isAnimationActive={false}
                    />
                  )}
                  {showTempLine && (
                    <Line
                      yAxisId="temp"
                      type="monotone"
                      dataKey="temp"
                      name="Temp (°C)"
                      stroke="#F43F5E"
                      strokeWidth={2}
                      dot={false}
                      isAnimationActive={false}
                    />
                  )}
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      </Sheet>

      {/* Synchronized 3-track signal viewer */}
      <Sheet className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-[14px] font-semibold text-[#111827]">
              Synchronized 3-Track Signal Viewer
            </h2>
            <p className="text-[12px] text-[#6B7280]">
              Shared crosshair and zoom across EM, 2.4 GHz RF, and IR Thermal channels.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant={showBands ? 'primary' : 'secondary'} onClick={() => setShowBands(!showBands)}>
              Overlay Event Bands
            </Button>
            <Button size="sm" variant={showBaseline ? 'primary' : 'secondary'} onClick={() => setShowBaseline(!showBaseline)}>
              Baseline Line
            </Button>
            <Button size="sm" variant="secondary" aria-label="Zoom In" onClick={() => setZoomCount((z) => Math.max(40, z - 40))}>
              <ZoomIn className="h-3.5 w-3.5" />
            </Button>
            <Button size="sm" variant="secondary" aria-label="Zoom Out" onClick={() => setZoomCount((z) => Math.min(400, z + 60))}>
              <ZoomOut className="h-3.5 w-3.5" />
            </Button>
            <Button size="sm" variant="ghost" aria-label="Reset Zoom" onClick={() => setZoomCount(180)}>
              <RotateCcw className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>

        <div className="space-y-3 rounded-[14px] border border-[#ECEEF2] bg-white p-4">
          <Track label="Track 1 — EM Near-Field (mV p-p)">
            <ResponsiveContainer width="100%" height={135}>
              <LineChart data={series} syncId="aura-sync" margin={{ top: 6, right: 24, left: -12, bottom: 0 }}>
                <CartesianGrid stroke="#E5E7EB" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="t" hide />
                <YAxis tick={{ fill: '#6B7280', fontSize: 11, fontFamily: 'Google Sans, system-ui, sans-serif' }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={TOOLTIP_STYLE} />
                {bands.map((b, i) => (
                  <ReferenceArea key={i} x1={b.start} x2={b.end} fill={eventColor(b.state)} fillOpacity={0.1} />
                ))}
                {showBaseline && <ReferenceLine y={emBaseAvg} stroke="#2E8BFF" strokeDasharray="4 4" strokeOpacity={0.65} />}
                <Line type="monotone" dataKey="em" name="EM (mV)" stroke="#2E8BFF" strokeWidth={2} dot={false} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </Track>

          <Track label="Track 2 — RF 2.4 GHz (RPD hits / sweep)">
            <ResponsiveContainer width="100%" height={125}>
              <BarChart data={series} syncId="aura-sync" margin={{ top: 6, right: 24, left: -12, bottom: 0 }}>
                <CartesianGrid stroke="#E5E7EB" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="t" hide />
                <YAxis tick={{ fill: '#6B7280', fontSize: 11, fontFamily: 'Google Sans, system-ui, sans-serif' }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={TOOLTIP_STYLE} />
                {showBaseline && <ReferenceLine y={rfBaseAvg} stroke="#8CE600" strokeDasharray="4 4" strokeOpacity={0.85} />}
                <Bar dataKey="rf" name="RF hits" fill="#8CE600" radius={[3, 3, 0, 0]} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </Track>

          <Track label="Track 3 — IR Surface Temp (°C)">
            <ResponsiveContainer width="100%" height={135}>
              <LineChart data={series} syncId="aura-sync" margin={{ top: 6, right: 24, left: -12, bottom: 0 }}>
                <CartesianGrid stroke="#E5E7EB" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="t" tick={{ fill: '#6B7280', fontSize: 11, fontFamily: 'Google Sans, system-ui, sans-serif' }} axisLine={{ stroke: '#E5E7EB' }} tickLine={false} minTickGap={40} />
                <YAxis domain={['auto', 'auto']} tick={{ fill: '#6B7280', fontSize: 11, fontFamily: 'Google Sans, system-ui, sans-serif' }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={TOOLTIP_STYLE} />
                {bands.map((b, i) => (
                  <ReferenceArea key={i} x1={b.start} x2={b.end} fill={eventColor(b.state)} fillOpacity={0.1} />
                ))}
                <Line type="monotone" dataKey="temp" name="Temp (°C)" stroke="#B26BFF" strokeWidth={2} dot={false} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </Track>
        </div>
      </Sheet>

      {/* Explainability (Live Attention) + Model Evaluation / Confusion Matrix */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Sheet className="p-5 space-y-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-[14px] font-semibold text-[#111827]">
                Model Explainability — Attention Weights
              </h2>
              <p className="text-[12px] text-[#6B7280]">
                Dynamic modality gating learned by AuraFusionNet on the active 3.0 s window.
              </p>
            </div>
            <StatusBadge tone={runtime?.onnx_model_available ? 'ok' : 'neutral'}>
              {runtime?.onnx_model_available ? 'ONNX Active' : 'Rules Fallback'}
            </StatusBadge>
          </div>

          <div className="h-[175px] w-full rounded-[12px] border border-[#ECEEF2] bg-white p-2">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                layout="vertical"
                data={[
                  { name: 'EM (1D-CNN)', pct: Math.round(attn.em * 100) },
                  { name: 'RF (1D-CNN)', pct: Math.round(attn.rf * 100) },
                  { name: 'IR (BiLSTM)', pct: Math.round(attn.thermal * 100) },
                ]}
                margin={{ top: 4, right: 20, left: 24, bottom: 4 }}
              >
                <CartesianGrid stroke="#E5E7EB" strokeDasharray="3 3" horizontal={false} />
                <XAxis type="number" domain={[0, 100]} unit="%" tick={{ fill: '#6B7280', fontSize: 11, fontFamily: 'Google Sans, system-ui, sans-serif' }} />
                <YAxis type="category" dataKey="name" tick={{ fill: '#111827', fontSize: 12, fontWeight: 500 }} width={92} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={TOOLTIP_STYLE} formatter={(v) => [`${v}%`, 'Gate weight']} />
                <Bar dataKey="pct" radius={[0, 6, 6, 0]} isAnimationActive={false}>
                  <Cell fill="#2E8BFF" />
                  <Cell fill="#8CE600" />
                  <Cell fill="#B26BFF" />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="border-t border-[#E5E7EB] pt-3 flex flex-wrap items-center justify-between gap-2 text-[12px]">
            <div className="flex gap-1.5">
              {(
                [
                  { id: 'onnx_fusion', label: 'AuraFusionNet', ok: !!runtime?.onnx_model_available },
                  { id: 'hybrid_rules', label: 'Rules', ok: true },
                  { id: 'random_forest', label: 'RF', ok: !!runtime?.rf_model_available },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  disabled={!m.ok}
                  onClick={() => {
                    setMode(m.id);
                    saveThresholds(draft, m.id);
                  }}
                  className={`rounded-full border px-3 py-1 text-[11.5px] font-medium transition-all disabled:opacity-40 ${
                    mode === m.id
                      ? 'border-[#E5C95A] bg-[#F9E79F] text-[#1F1A0A]'
                      : 'border-[#E5E7EB] bg-white text-[#4B5563] hover:text-[#111827]'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
            <span className="font-mono text-[11px] text-[#6B7280]">
              CPU latency: {latest?.inference_ms != null ? `${latest.inference_ms.toFixed(2)} ms` : modelMetrics ? `${modelMetrics.avg_latency_ms.toFixed(2)} ms` : '—'}
            </span>
          </div>
        </Sheet>

        {/* Cross-Device Confusion Matrix & Provenance */}
        <Sheet className="p-5 space-y-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-[14px] font-semibold text-[#111827]">
                Cross-Device Evaluation (Unseen Test Phone)
              </h2>
              <p className="text-[12px] text-[#6B7280]">
                {modelMetrics
                  ? `Held-out ${modelMetrics.test_devices.join(', ')} · ${(modelMetrics.test_accuracy * 100).toFixed(2)}% accuracy · ${modelMetrics.param_count.toLocaleString()} params`
                  : 'Run train_fusion_net.py to generate aura_fusion_net.onnx and metrics.'}
              </p>
            </div>
            {modelMetrics && (
              <StatusBadge tone={modelMetrics.provenance === 'custom_hardware_csv' ? 'ok' : 'neutral'}>
                {modelMetrics.provenance === 'custom_hardware_csv' ? 'Hardware CSV' : 'Reference Set'}
              </StatusBadge>
            )}
          </div>

          {modelMetrics ? (
            <>
              <div className="overflow-x-auto rounded-[12px] border border-[#ECEEF2] bg-white p-3">
                <table className="w-full border-collapse text-center text-[11.5px] font-mono">
                  <thead>
                    <tr className="text-[#6B7280]">
                      <th className="py-1.5 pr-2 text-left font-sans font-medium">Actual \ Pred</th>
                      {modelMetrics.classes.map((c) => (
                        <th key={c} className="px-2 py-1.5 font-sans font-medium">
                          {c.split(' ')[0]}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {modelMetrics.confusion_matrix.map((row, r) => (
                      <tr key={r}>
                        <td className="py-1.5 pr-2 text-left font-sans font-medium text-[#111827] whitespace-nowrap">
                          {modelMetrics.classes[r]}
                        </td>
                        {row.map((val, c) => {
                          const alpha = val / maxCm;
                          return (
                            <td
                              key={c}
                              className="border-2 border-white rounded px-2 py-2 font-semibold tabular-nums"
                              style={{
                                backgroundColor: val > 0 ? `rgba(244, 208, 63, ${Math.max(0.12, alpha * 0.9)})` : '#F5F6F8',
                                color: alpha > 0.5 ? '#1F1A0A' : '#111827',
                              }}
                            >
                              {val}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex flex-wrap justify-between gap-2 border-t border-[#E5E7EB] pt-3 font-mono text-[11px] text-[#6B7280]">
                <span>ONNX: {modelMetrics.onnx_size_kb} KB</span>
                <span>Avg CPU: {modelMetrics.avg_latency_ms.toFixed(3)} ms/win</span>
                <span>{modelMetrics.window_len} steps @ {modelMetrics.fs_hz} Hz</span>
              </div>
            </>
          ) : (
            <div className="flex h-[180px] items-center justify-center rounded-[12px] border border-dashed border-[#D1D5DB] bg-white text-[12px] text-[#6B7280]">
              Model training in progress or not yet loaded.
            </div>
          )}
        </Sheet>
      </div>
    </motion.div>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <Sheet className="p-4">
      <div className="text-[12px] font-medium text-[#6B7280]">{label}</div>
      <div className="mt-1.5 text-[22px] font-semibold tracking-[-0.02em] tabular-nums text-[#111827]">{value}</div>
      <div className="mt-0.5 font-mono text-[11px] text-[#6B7280]">{sub}</div>
    </Sheet>
  );
}

function Track({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <div className="text-[11.5px] font-semibold text-[#4B5563]">{label}</div>
      {children}
    </div>
  );
}
