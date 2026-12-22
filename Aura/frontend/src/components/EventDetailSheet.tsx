import { Dialog } from '@base-ui/react/dialog';
import { Check, Copy, Pin, ShieldAlert, ShieldCheck, X } from 'lucide-react';
import * as React from 'react';
import { toast } from 'sonner';
import { useAuraStore } from '../store/useAuraStore';
import { api } from '../lib/api';
import { eventToneBg, formatDateTime } from '../lib/format';
import { Button, StatusBadge } from './ui/primitives';
import type { SingleVerifyResult } from '../lib/types';

export function EventDetailSheet() {
  const block = useAuraStore((s) => s.selectedBlock);
  const blocks = useAuraStore((s) => s.blocks);
  const setSelectedBlock = useAuraStore((s) => s.setSelectedBlock);
  const lastVerify = useAuraStore((s) => s.lastVerify);
  const pinnedSeqs = useAuraStore((s) => s.pinnedSeqs);
  const togglePinnedSeq = useAuraStore((s) => s.togglePinnedSeq);

  const [copied, setCopied] = React.useState<string | null>(null);
  const [singleCheck, setSingleCheck] = React.useState<SingleVerifyResult | null>(null);
  const [checking, setChecking] = React.useState(false);

  React.useEffect(() => {
    setSingleCheck(null);
  }, [block?.seq]);

  const verifyEntry = block ? lastVerify?.results.find((r) => r.seq === block.seq) : undefined;
  const isPinned = block ? pinnedSeqs.includes(block.seq) : false;

  const copyText = async (label: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(label);
      toast.success(`Copied ${label}`);
      window.setTimeout(() => setCopied(null), 1500);
    } catch {
      toast.error('Clipboard unavailable');
    }
  };

  const runSingleVerify = async () => {
    if (!block) return;
    setChecking(true);
    try {
      const idx = blocks.findIndex((b) => b.seq === block.seq);
      const expectedPrev = idx > 0 ? blocks[idx - 1].entry_hash : '0'.repeat(64);
      const res = await api.verifySingleBlock(block, expectedPrev);
      setSingleCheck(res);
      if (res.valid) toast.success(`Verified in ${res.latency_ms.toFixed(2)} ms`);
      else toast.error(res.reason || 'Verification failed');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Verification failed');
    } finally {
      setChecking(false);
    }
  };

  return (
    <Dialog.Root open={block !== null} onOpenChange={(open) => !open && setSelectedBlock(null)}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-black/25 backdrop-blur-[2px]" />
        <Dialog.Popup className="fixed inset-y-3 right-3 z-50 flex w-[min(500px,calc(100vw-24px))] flex-col rounded-[20px] border border-[#ECEEF2] bg-white text-[#111827] shadow-[0_24px_60px_rgba(17,24,39,0.16)] focus:outline-none overflow-hidden">
          {block && (
            <>
              <div className="flex items-start justify-between border-b border-[#EFEFF2] px-5 py-4 gap-3">
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <Dialog.Title className="text-[19px] font-semibold tracking-[-0.02em] text-[#111827]">
                      Block #{block.seq}
                    </Dialog.Title>
                    <span className={`inline-flex items-center border px-2.5 py-0.5 text-[11px] font-medium rounded-full ${eventToneBg(block.payload.label)}`}>
                      {block.payload.label}
                    </span>
                  </div>
                  <p className="font-mono text-[11px] text-[#6B7280]">
                    {block.payload.event_id} · {formatDateTime(block.payload.ts_utc)}
                  </p>
                </div>
                <Dialog.Close aria-label="Close" className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[#E5E7EB] bg-white text-[#6B7280] hover:bg-[#F5F6F8] hover:text-[#111827]">
                  <X className="h-4 w-4" />
                </Dialog.Close>
              </div>

              <div className="flex-1 overflow-y-auto px-5 py-5 space-y-5 text-[12.5px]">
                <div className="flex flex-wrap items-center gap-2">
                  <Button variant="primary" size="sm" onClick={runSingleVerify} disabled={checking}>
                    <ShieldCheck className="h-3.5 w-3.5" />
                    <span>{checking ? 'Verifying…' : 'Verify'}</span>
                  </Button>
                  <Button variant="secondary" size="sm" onClick={() => togglePinnedSeq(block.seq)}>
                    <Pin className="h-3.5 w-3.5" />
                    <span>{isPinned ? 'Pinned' : 'Pin'}</span>
                  </Button>
                  {singleCheck && (
                    <StatusBadge tone={singleCheck.valid ? 'ok' : 'bad'} dot>
                      {singleCheck.valid ? `${singleCheck.latency_ms.toFixed(2)} ms` : 'Invalid'}
                    </StatusBadge>
                  )}
                  {!singleCheck && verifyEntry && (
                    <StatusBadge tone={verifyEntry.valid ? 'ok' : 'bad'} dot>
                      {verifyEntry.valid ? 'Verified' : 'Invalid'}
                    </StatusBadge>
                  )}
                </div>

                <dl className="grid grid-cols-2 gap-3 rounded-[14px] border border-[#EFEFF2] bg-[#F6F7F8] p-3.5">
                  <Field label="Confidence" value={`${(block.payload.confidence * 100).toFixed(1)}%`} />
                  <Field label="EM" value={`${block.payload.em_pp_mv.toFixed(1)} mV`} />
                  <Field label="RF" value={`${block.payload.rf_hits} hits`} />
                  <Field label="Thermal" value={block.payload.temp_c !== null ? `${block.payload.temp_c.toFixed(2)} °C` : '—'} />
                  <Field label="Classifier" value={block.payload.classifier} />
                  <Field label="Source" value={block.payload.source} />
                </dl>

                <div className="space-y-2.5 rounded-[14px] border border-[#EFEFF2] bg-[#F6F7F8] p-3.5">
                  <BarRow label="EM (1D-CNN)" share={block.payload.contributions.em} color="#2E8BFF" />
                  <BarRow label="RF (1D-CNN)" share={block.payload.contributions.rf} color="#8CE600" />
                  <BarRow label="IR (BiLSTM)" share={block.payload.contributions.thermal} color="#B26BFF" />
                </div>

                <div className="space-y-2.5">
                  <div className="flex items-center justify-between text-[11.5px] font-medium text-[#6B7280]">
                    <span>{block.algorithm} Proof</span>
                    {singleCheck && !singleCheck.valid && <ShieldAlert className="h-4 w-4 text-[#B42348]" />}
                  </div>
                  <HashField label="Previous hash" value={block.prev_hash} copied={copied === 'prev'} onCopy={() => copyText('prev', block.prev_hash)} />
                  <HashField label="Entry hash" value={block.entry_hash} copied={copied === 'hash'} onCopy={() => copyText('hash', block.entry_hash)} />
                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] text-[#6B7280]">Signature ({Math.floor((block.signature_b64.length * 3) / 4)} B)</span>
                      <button type="button" onClick={() => copyText('sig', block.signature_b64)} className="inline-flex items-center gap-1 text-[11px] font-medium text-[#6B7280] hover:text-[#B45309]">
                        {copied === 'sig' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                        Copy
                      </button>
                    </div>
                    <pre className="max-h-24 overflow-y-auto break-all whitespace-pre-wrap rounded-[10px] border border-[#ECEEF2] bg-[#F5F6F8] p-2.5 font-mono text-[10.5px] text-[#374151]">
                      {block.signature_b64}
                    </pre>
                  </div>
                </div>
              </div>
            </>
          )}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-[11px] text-[#6B7280]">{label}</dt>
      <dd className="mt-0.5 font-mono text-[12px] font-medium text-[#111827] tabular-nums">{value}</dd>
    </div>
  );
}

function BarRow({ label, share, color }: { label: string; share: number; color: string }) {
  const pct = Math.max(0, Math.min(100, Math.round(share * 100)));
  return (
    <div className="space-y-1">
      <div className="flex justify-between text-[11.5px]">
        <span className="text-[#4B5563]">{label}</span>
        <span className="font-mono font-medium tabular-nums text-[#111827]">{pct}%</span>
      </div>
      <div className="h-1.5 w-full rounded-full bg-[#EBECEF]">
        <div className="h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: color }} />
      </div>
    </div>
  );
}

function HashField({ label, value, copied, onCopy }: { label: string; value: string; copied: boolean; onCopy: () => void }) {
  return (
    <div className="space-y-1">
      <div className="flex justify-between text-[11px] text-[#6B7280]">
        <span>{label}</span>
        <button type="button" onClick={onCopy} className="inline-flex items-center gap-1 font-medium text-[#6B7280] hover:text-[#B45309]">
          {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
          Copy
        </button>
      </div>
      <div className="break-all rounded-[10px] border border-[#ECEEF2] bg-[#F5F6F8] px-2.5 py-1.5 font-mono text-[11px] text-[#111827]">
        {value}
      </div>
    </div>
  );
}
