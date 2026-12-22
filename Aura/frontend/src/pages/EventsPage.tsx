import * as React from 'react';
import { motion } from 'motion/react';
import {
  AlertTriangle,
  Download,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { toast } from 'sonner';
import { useAuraStore } from '../store/useAuraStore';
import { api } from '../lib/api';
import { cn, eventToneBg, formatTimeHms, shortHash } from '../lib/format';
import { Button, Sheet, StatusBadge } from '../components/ui/primitives';
import type { ChainVerificationReport } from '../lib/types';

const LABEL_FILTERS = [
  'All',
  'Screen Wake',
  'Network Burst',
  'High Processing',
  'Investigator Bookmark',
] as const;

export function EventsPage() {
  const blocks = useAuraStore((s) => s.blocks);
  const lastVerify = useAuraStore((s) => s.lastVerify);
  const verifyActiveChain = useAuraStore((s) => s.verifyActiveChain);
  const setSelectedBlock = useAuraStore((s) => s.setSelectedBlock);
  const runtime = useAuraStore((s) => s.runtime);

  const [labelFilter, setLabelFilter] = React.useState<string>('All');
  const [query, setQuery] = React.useState('');
  const [minConf, setMinConf] = React.useState(0);
  const [tamperReport, setTamperReport] = React.useState<ChainVerificationReport | null>(null);

  const activeAudit = tamperReport ?? lastVerify;

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    return [...blocks].reverse().filter((b) => {
      if (labelFilter !== 'All' && b.payload.label !== labelFilter) return false;
      if (b.payload.confidence * 100 < minConf) return false;
      if (!q) return true;
      return (
        b.payload.event_id.toLowerCase().includes(q) ||
        b.payload.label.toLowerCase().includes(q) ||
        b.payload.notes.toLowerCase().includes(q) ||
        b.entry_hash.toLowerCase().includes(q)
      );
    });
  }, [blocks, labelFilter, query, minConf]);

  const sid = runtime?.active_session?.session_id;
  const rootHash = blocks.length > 0 ? blocks[blocks.length - 1].entry_hash : 'Genesis';

  const runTamperDemo = async () => {
    if (blocks.length === 0) return;
    const copy = structuredClone(blocks);
    copy[0].payload.em_pp_mv = Number((copy[0].payload.em_pp_mv + 42.0).toFixed(2));
    try {
      const report = await api.verifyBundle(copy);
      setTamperReport(report);
      toast.error(`Tamper detected at block #${report.first_invalid_seq} (simulated copy)`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Tamper simulation failed');
    }
  };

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
            PQ Ledger
          </h1>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button
            variant="primary"
            disabled={blocks.length === 0}
            onClick={() => {
              setTamperReport(null);
              verifyActiveChain();
            }}
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            <span>Verify Entire Chain</span>
          </Button>
          {tamperReport ? (
            <Button variant="secondary" onClick={() => setTamperReport(null)}>
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Reset Tamper Test</span>
            </Button>
          ) : (
            <Button variant="subtleDanger" disabled={blocks.length === 0} onClick={runTamperDemo}>
              <AlertTriangle className="h-3.5 w-3.5" />
              <span>Simulate Tamper Test</span>
            </Button>
          )}
          {sid && (
            <a
              href={api.exportJsonlUrl(sid)}
              className="inline-flex h-9 items-center gap-1.5 rounded-[11px] border border-[#E5E7EB] bg-white px-3.5 text-[12px] font-medium text-[#111827] hover:bg-[#F5F6F8] shadow-[0_1px_2px_rgba(17,24,39,0.04)]"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Raw Ledger (.jsonl)</span>
            </a>
          )}
        </div>
      </div>

      {/* Chain Integrity Banner */}
      <Sheet
        className={cn(
          'px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-[12px]',
          tamperReport
            ? 'border-[#F8BCCB] bg-[#FFDCE5] text-[#B42348]'
            : activeAudit?.intact
              ? 'border-[#BDE87E] bg-[#D6F7A3] text-[#2E6B00]'
              : 'bg-[#F6F7F8] text-[#111827]',
        )}
      >
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-2 font-semibold">
            {tamperReport ? (
              <ShieldAlert className="h-4 w-4 text-[#B42348]" />
            ) : (
              <ShieldCheck className={cn('h-4 w-4', activeAudit?.intact ? 'text-[#2E6B00]' : 'text-[#8A5A00]')} />
            )}
            <span>
              {tamperReport
                ? `TAMPER DETECTED — Broken at block #${tamperReport.first_invalid_seq} (${tamperReport.first_invalid_reason})`
                : activeAudit?.intact
                  ? `Chain intact (${activeAudit.verified_blocks}/${activeAudit.total_blocks} verified)`
                  : `${blocks.length} signed blocks awaiting audit`}
            </span>
          </div>
          <span className="font-mono text-[11px] opacity-85">
            Alg: {runtime?.pqc.algorithm ?? 'ML-DSA-65'}
          </span>
          <span className="font-mono text-[11px] opacity-85">
            Tip hash: {shortHash(rootHash, 10, 6)}
          </span>
        </div>
      </Sheet>

      {/* Search & filter bar */}
      <Sheet className="p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {LABEL_FILTERS.map((lbl) => (
            <button
              key={lbl}
              type="button"
              onClick={() => setLabelFilter(lbl)}
              className={cn(
                'rounded-full border px-3 py-1 text-[12px] font-medium transition-all',
                labelFilter === lbl
                  ? 'border-[#E5C95A] bg-[#F9E79F] text-[#1F1A0A]'
                  : 'border-[#E5E7EB] bg-white text-[#4B5563] hover:text-[#111827] hover:bg-[#F5F6F8]',
              )}
            >
              {lbl === 'Investigator Bookmark' ? 'Bookmarks' : lbl}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-[12px] text-[#4B5563]">
            <span>Min conf</span>
            <input
              type="range"
              min={0}
              max={95}
              step={5}
              value={minConf}
              onChange={(e) => setMinConf(Number(e.target.value))}
              className="w-24 accent-[#F39C12]"
            />
            <span className="font-mono text-[11px] font-medium text-[#111827] w-8 text-right tabular-nums">{minConf}%</span>
          </label>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#9CA3AF]" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search ID, hash, notes…"
              className="h-8.5 w-52 rounded-[10px] border border-[#E5E7EB] bg-white pl-8 pr-2.5 text-[12px] text-[#111827] placeholder:text-[#6B7280] focus:outline-none focus:border-[#F39C12]"
            />
          </div>
        </div>
      </Sheet>

      {/* Ledger table */}
      <Sheet className="overflow-hidden bg-white border-[#ECEEF2]">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-left border-collapse">
            <thead>
              <tr className="border-b border-[#ECEEF2] bg-[#F6F7F8] text-[11.5px] font-semibold text-[#6B7280]">
                <th className="px-4 py-3">Seq</th>
                <th className="px-4 py-3">Timestamp</th>
                <th className="px-4 py-3">Event Type</th>
                <th className="px-4 py-3 text-right">Conf.</th>
                <th className="px-4 py-3 text-right">Peak EM</th>
                <th className="px-4 py-3 text-right">Peak RF</th>
                <th className="px-4 py-3 text-right">Temp Δ/s</th>
                <th className="px-4 py-3">Hash</th>
                <th className="px-4 py-3 text-right">PQ Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F2F5] text-[12px]">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-12 text-center text-[#6B7280]">
                    No signed events match the current filter.
                  </td>
                </tr>
              ) : (
                filtered.map((b) => {
                  const v = activeAudit?.results.find((r) => r.seq === b.seq);
                  return (
                    <tr
                      key={b.seq}
                      onClick={() => setSelectedBlock(b)}
                      className={cn(
                        'cursor-pointer transition-colors hover:bg-[#F6F7F8]',
                        v && !v.valid && 'bg-[#FFDCE5]/40',
                      )}
                    >
                      <td className="px-4 py-2.5 font-mono tabular-nums text-[#6B7280]">#{b.seq}</td>
                      <td className="px-4 py-2.5 font-mono tabular-nums text-[#111827]">
                        {formatTimeHms(b.payload.ts_utc)}
                      </td>
                      <td className="px-4 py-2.5">
                        <span
                          className={`inline-flex items-center border px-2.5 py-0.5 text-[11px] font-medium rounded-full ${eventToneBg(b.payload.label)}`}
                        >
                          {b.payload.label}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-[#111827]">
                        {(b.payload.confidence * 100).toFixed(0)}%
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-[#111827]">
                        {b.payload.em_pp_mv.toFixed(0)} mV
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-[#111827]">
                        {b.payload.rf_hits}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-[#4B5563]">
                        {b.payload.thermal_slope_c_s >= 0 ? '+' : ''}
                        {b.payload.thermal_slope_c_s.toFixed(3)}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[11px] text-[#6B7280]">
                        {shortHash(b.entry_hash, 8, 5)}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        {v ? (
                          <StatusBadge tone={v.valid ? 'ok' : 'bad'}>
                            {v.valid ? 'Verified' : 'Broken'}
                          </StatusBadge>
                        ) : (
                          <StatusBadge tone="neutral">Signed</StatusBadge>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </Sheet>
    </motion.div>
  );
}
