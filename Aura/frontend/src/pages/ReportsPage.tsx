import * as React from 'react';
import { motion } from 'motion/react';
import {
  CheckCircle2,
  Download,
  FileArchive,
  Printer,
  ShieldAlert,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';
import { useAuraStore } from '../store/useAuraStore';
import { api } from '../lib/api';
import { formatDateTime, shortHash } from '../lib/format';
import { Button, Sheet } from '../components/ui/primitives';
import type { ChainVerificationReport, SealResult } from '../lib/types';

const REPORT_SECTIONS = [
  'Executive Summary',
  'Pinned Event Timeline',
  'Signal Summary Statistics',
  'Hardware Calibration Snapshot',
  'PQ Cryptographic Proof Appendix',
] as const;

export function ReportsPage() {
  const runtime = useAuraStore((s) => s.runtime);
  const blocks = useAuraStore((s) => s.blocks);
  const pinnedSeqs = useAuraStore((s) => s.pinnedSeqs);
  const lastVerify = useAuraStore((s) => s.lastVerify);
  const verifyActiveChain = useAuraStore((s) => s.verifyActiveChain);

  const [investigator, setInvestigator] = React.useState('Lead Forensic Analyst');
  const [agencyId, setAgencyId] = React.useState('SBIC-2026-LAB');
  const [caseRef, setCaseRef] = React.useState('CASE-2026-041');
  const [summaryNotes, setSummaryNotes] = React.useState('');
  const [included, setIncluded] = React.useState<string[]>([...REPORT_SECTIONS]);
  const [sealAlg, setSealAlg] = React.useState<'ML-DSA-65' | 'SLH-DSA'>('ML-DSA-65');
  const [seal, setSeal] = React.useState<SealResult | null>(null);
  const [sealing, setSealing] = React.useState(false);
  const [extReport, setExtReport] = React.useState<ChainVerificationReport | null>(null);

  const sid = runtime?.active_session?.session_id;
  const displayBlocks =
    pinnedSeqs.length > 0 ? blocks.filter((b) => pinnedSeqs.includes(b.seq)) : blocks;

  const toggleSection = (sec: string) => {
    setIncluded((prev) =>
      prev.includes(sec) ? prev.filter((x) => x !== sec) : [...prev, sec],
    );
  };

  const handleSeal = async () => {
    if (!sid) return;
    setSealing(true);
    try {
      const res = await api.sealReport(
        sid,
        {
          investigator,
          agency_id: agencyId,
          case_ref: caseRef,
          device_label: runtime?.device_label ?? '',
          summary_notes: summaryNotes,
        },
        pinnedSeqs,
        included,
        sealAlg,
      );
      setSeal(res);
      toast.success(`Report sealed with ${res.algorithm} (${res.key_fingerprint})`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Sealing failed');
    } finally {
      setSealing(false);
    }
  };

  const handleVerifyUpload = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const bundleBlocks = parsed.blocks;
      const pkB64 = parsed.pqc?.public_key_b64;
      if (!Array.isArray(bundleBlocks)) {
        throw new Error('JSON file does not contain a blocks array');
      }
      const report = await api.verifyBundle(bundleBlocks, pkB64);
      setExtReport(report);
      if (report.intact) toast.success(`Bundle intact (${report.verified_blocks}/${report.total_blocks})`);
      else toast.error(`Tamper detected at block #${report.first_invalid_seq}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not verify bundle file');
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
      className="px-4 sm:px-6 lg:px-7 py-5 max-w-[1420px] w-full mx-auto space-y-5"
    >
      <div className="flex flex-wrap items-end justify-between gap-3 no-print">
        <div>
          <h1 className="text-[24px] font-semibold leading-tight tracking-[-0.02em] text-[#111827]">
            Reports
          </h1>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" disabled={blocks.length === 0} onClick={() => verifyActiveChain()}>
            <ShieldCheck className="h-3.5 w-3.5" />
            <span>Audit Chain</span>
          </Button>
          {sid && (
            <a
              href={api.exportZipUrl(sid)}
              className="inline-flex h-9 items-center gap-1.5 rounded-[11px] border border-[#E5E7EB] bg-white px-3.5 text-[12px] font-medium text-[#111827] hover:bg-[#F5F6F8] shadow-[0_1px_2px_rgba(17,24,39,0.04)]"
            >
              <FileArchive className="h-3.5 w-3.5" />
              <span>Export Bundle (.zip)</span>
            </a>
          )}
          <Button variant="secondary" onClick={() => window.print()}>
            <Printer className="h-3.5 w-3.5" />
            <span>Export PDF</span>
          </Button>
        </div>
      </div>

      {/* Case Details + Cryptographic Seal */}
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_380px] gap-4 no-print">
        <Sheet className="p-5 space-y-4 text-[12px]">
          <h2 className="text-[14px] font-semibold text-[#111827]">Case Details &amp; Sections</h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="space-y-1">
              <span className="font-medium text-[#4B5563]">Investigator Name</span>
              <input value={investigator} onChange={(e) => setInvestigator(e.target.value)} className="h-9 w-full rounded-[10px] border border-[#E5E7EB] bg-white px-2.5 text-[#111827] focus:outline-none focus:border-[#F39C12]" />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-[#4B5563]">Agency / Lab ID</span>
              <input value={agencyId} onChange={(e) => setAgencyId(e.target.value)} className="h-9 w-full rounded-[10px] border border-[#E5E7EB] bg-white px-2.5 font-mono text-[#111827] focus:outline-none focus:border-[#F39C12]" />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-[#4B5563]">Case Reference</span>
              <input value={caseRef} onChange={(e) => setCaseRef(e.target.value)} className="h-9 w-full rounded-[10px] border border-[#E5E7EB] bg-white px-2.5 font-mono text-[#111827] focus:outline-none focus:border-[#F39C12]" />
            </label>
          </div>
          <label className="block space-y-1">
            <span className="font-medium text-[#4B5563]">Summary Notes</span>
            <textarea
              rows={2}
              value={summaryNotes}
              onChange={(e) => setSummaryNotes(e.target.value)}
              placeholder="Device locked and encrypted; passive near-field acquisition performed."
              className="w-full rounded-[10px] border border-[#E5E7EB] bg-white p-2.5 text-[12px] text-[#111827] placeholder:text-[#6B7280] focus:outline-none focus:border-[#F39C12]"
            />
          </label>
          <div className="flex flex-wrap gap-3 pt-1">
            {REPORT_SECTIONS.map((sec) => (
              <label key={sec} className="inline-flex items-center gap-1.5 text-[#4B5563]">
                <input
                  type="checkbox"
                  checked={included.includes(sec)}
                  onChange={() => toggleSection(sec)}
                  className="h-3.5 w-3.5 accent-[#F39C12]"
                />
                <span>{sec}</span>
              </label>
            ))}
          </div>
        </Sheet>

        <Sheet className="p-5 space-y-3.5 text-[12px]">
          <h2 className="text-[14px] font-semibold text-[#111827]">Cryptographic Seal</h2>
          <label className="block space-y-1">
            <span className="font-medium text-[#4B5563]">Sealing Algorithm</span>
            <select
              value={sealAlg}
              onChange={(e) => setSealAlg(e.target.value as 'ML-DSA-65' | 'SLH-DSA')}
              className="h-9 w-full rounded-[10px] border border-[#E5E7EB] bg-white px-2.5 font-mono text-[#111827] focus:outline-none focus:border-[#F39C12]"
            >
              <option value="ML-DSA-65">ML-DSA-65 (NIST FIPS 204 — active)</option>
              <option value="SLH-DSA" disabled={!runtime?.pqc.slh_dsa_available}>
                SLH-DSA / SPHINCS+ (FIPS 205{runtime?.pqc.slh_dsa_available ? '' : ' — requires liboqs'})
              </option>
            </select>
          </label>

          <Button variant="primary" className="w-full" disabled={!sid || sealing} onClick={handleSeal}>
            <ShieldCheck className="h-3.5 w-3.5" />
            <span>{sealing ? 'Signing Digest…' : 'Generate & Seal Report'}</span>
          </Button>

          {seal && (
            <div className="rounded-[10px] border border-[#BDE87E] bg-[#D6F7A3] p-3 space-y-1 font-mono text-[11px] text-[#2E6B00]">
              <div className="font-semibold">SEALED · {seal.algorithm}</div>
              <div>SHA-256: {shortHash(seal.digest_sha256, 12, 8)}</div>
              <div>Key: {seal.key_fingerprint} · {seal.pinned_seqs.length} pinned</div>
            </div>
          )}

          {sid && (
            <a
              href={api.exportJsonUrl(sid)}
              className="inline-flex w-full h-9 items-center justify-center gap-1.5 rounded-[11px] border border-[#E5E7EB] bg-white text-[12px] font-medium text-[#111827] hover:bg-[#F5F6F8] shadow-[0_1px_2px_rgba(17,24,39,0.04)]"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Download Signed JSON Bundle</span>
            </a>
          )}
        </Sheet>
      </div>

      {/* Live Printable Preview */}
      <Sheet className="print-sheet p-5 space-y-4 bg-white border-[#ECEEF2]">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#ECEEF2] pb-4">
          <div className="space-y-1">
            <div className="font-mono text-[11px] font-medium text-[#8A5A00]">
              AURA-TRACE FORENSIC DOSSIER · {caseRef}
            </div>
            <h2 className="text-[18px] font-semibold text-[#111827]">
              {runtime?.device_label ?? 'Target Device'} — {sid ?? '—'}
            </h2>
            <p className="text-[12px] text-[#4B5563]">
              Investigator: {investigator} ({agencyId}) · Source:{' '}
              <strong className="text-[#111827]">
                {runtime?.source === 'serial'
                  ? `ESP32 USB Serial (${runtime.serial_port})`
                  : runtime?.source === 'simulator'
                    ? 'Local Stream'
                    : 'Stored Session'}
              </strong>
            </p>
          </div>
          <div className="text-right font-mono text-[11px] text-[#6B7280] space-y-0.5">
            <div className="text-[#111827] font-semibold">{runtime?.pqc.algorithm} ({runtime?.pqc.nist_standard})</div>
            <div>Key ID: {runtime?.pqc.key_fingerprint ?? '—'}</div>
            <div>Showing {displayBlocks.length} of {blocks.length} blocks{pinnedSeqs.length > 0 ? ' (pinned)' : ''}</div>
          </div>
        </div>

        {summaryNotes && <p className="text-[12px] text-[#4B5563] leading-relaxed">{summaryNotes}</p>}

        {lastVerify && (
          <div className={`flex items-center gap-2 rounded-[10px] border px-3 py-2 text-[12px] font-medium ${lastVerify.intact ? 'border-[#BDE87E] bg-[#D6F7A3] text-[#2E6B00]' : 'border-[#F8BCCB] bg-[#FFDCE5] text-[#B42348]'}`}>
            {lastVerify.intact ? <CheckCircle2 className="h-4 w-4 text-[#2E6B00]" /> : <ShieldAlert className="h-4 w-4 text-[#B42348]" />}
            <span>
              {lastVerify.intact
                ? `Verified ${lastVerify.verified_blocks}/${lastVerify.total_blocks} blocks at ${formatDateTime(lastVerify.checked_at_utc)}`
                : `Broken at block #${lastVerify.first_invalid_seq}: ${lastVerify.first_invalid_reason}`}
            </span>
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full min-w-[680px] border-collapse text-left text-[12px]">
            <thead>
              <tr className="border-b border-[#ECEEF2] bg-[#F6F7F8] text-[11.5px] font-semibold text-[#6B7280]">
                <th className="py-2.5 px-3">Seq</th>
                <th className="py-2.5 px-3">Timestamp (UTC)</th>
                <th className="py-2.5 px-3">Event</th>
                <th className="py-2.5 px-3 text-right">Conf.</th>
                <th className="py-2.5 px-3">Prev Hash</th>
                <th className="py-2.5 px-3">Entry Hash</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F2F5]">
              {displayBlocks.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-[#6B7280]">No events included.</td>
                </tr>
              ) : (
                displayBlocks.map((b) => (
                  <tr key={b.seq} className="hover:bg-[#F6F7F8]">
                    <td className="py-2.5 px-3 font-mono text-[#6B7280]">#{b.seq}</td>
                    <td className="py-2.5 px-3 font-mono text-[11px] text-[#374151]">{b.payload.ts_utc}</td>
                    <td className="py-2.5 px-3 font-medium text-[#111827]">{b.payload.label}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#111827]">{(b.payload.confidence * 100).toFixed(1)}%</td>
                    <td className="py-2.5 px-3 font-mono text-[11px] text-[#6B7280]">{shortHash(b.prev_hash, 6, 4)}</td>
                    <td className="py-2.5 px-3 font-mono text-[11px] text-[#111827]">{shortHash(b.entry_hash, 6, 4)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Sheet>

      {/* External Report Verifier Drop Zone */}
      <Sheet className="p-5 space-y-3 no-print">
        <div>
          <h2 className="text-[14px] font-semibold text-[#111827]">External Report Verifier</h2>
          <p className="text-[12px] text-[#6B7280]">
            Upload any exported AURA-TRACE <code className="font-mono text-[11px] text-[#374151]">.json</code> evidence bundle to verify every SHA-256 link and ML-DSA-65 signature independently.
          </p>
        </div>

        <label className="flex flex-col items-center justify-center rounded-[12px] border border-dashed border-[#D1D5DB] bg-white px-4 py-6 text-center cursor-pointer hover:border-[#F39C12] hover:bg-[#FDF6D8] transition-colors">
          <Upload className="h-5 w-5 text-[#8A5A00]" />
          <span className="mt-2 text-[12px] font-medium text-[#111827]">
            Upload &amp; Verify Bundle (.json)
          </span>
          <input
            type="file"
            accept=".json,application/json"
            className="sr-only"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) handleVerifyUpload(file);
            }}
          />
        </label>

        {extReport && (
          <div className={`rounded-[10px] border px-4 py-3 text-[12px] ${extReport.intact ? 'border-[#BDE87E] bg-[#D6F7A3] text-[#2E6B00]' : 'border-[#F8BCCB] bg-[#FFDCE5] text-[#B42348]'}`}>
            <div className="font-semibold">
              {extReport.intact
                ? `VERIFIED — ${extReport.verified_blocks}/${extReport.total_blocks} blocks intact`
                : `TAMPER DETECTED — First broken block #${extReport.first_invalid_seq}`}
            </div>
            <div className="font-mono text-[11px] mt-0.5">
              Key fingerprint: {extReport.key_fingerprint} {extReport.first_invalid_reason ? `· ${extReport.first_invalid_reason}` : ''}
            </div>
          </div>
        )}
      </Sheet>
    </motion.div>
  );
}
