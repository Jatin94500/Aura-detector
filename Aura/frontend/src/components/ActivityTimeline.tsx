import * as React from 'react';
import { Tabs } from '@base-ui/react/tabs';
import { Liveline } from 'liveline';
import { Pause, Play } from 'lucide-react';
import { useAuraStore } from '../store/useAuraStore';
import { cn } from '../lib/format';

type ChannelView = 'all' | 'em' | 'rf' | 'thermal';

export function ActivityTimeline() {
  const frames = useAuraStore((s) => s.frames);
  const paused = useAuraStore((s) => s.timelinePaused);
  const setPaused = useAuraStore((s) => s.setTimelinePaused);
  const runtime = useAuraStore((s) => s.runtime);

  const [channel, setChannel] = React.useState<ChannelView>('all');

  const points = React.useMemo(() => {
    const emRaw = frames.map((f) => ({ time: f.ts_ms / 1000, value: f.em_pp_mv }));
    const rfRaw = frames.map((f) => ({ time: f.ts_ms / 1000, value: f.rf_hits }));
    const thRaw = frames
      .filter((f) => f.temp_c !== null)
      .map((f) => ({ time: f.ts_ms / 1000, value: f.temp_c as number }));

    const emNorm = frames.map((f) => ({
      time: f.ts_ms / 1000,
      value: Math.max(0, Math.min(100, (f.em_pp_mv / 1400) * 100)),
    }));
    const rfNorm = frames.map((f) => ({
      time: f.ts_ms / 1000,
      value: Math.max(0, Math.min(100, (f.rf_hits / 90) * 100)),
    }));
    const thNorm = frames.map((f) => ({
      time: f.ts_ms / 1000,
      value: Math.max(0, Math.min(100, (((f.temp_c ?? 29.5) - 28.5) / 5) * 100)),
    }));

    return { emRaw, rfRaw, thRaw, emNorm, rfNorm, thNorm };
  }, [frames]);

  const latest = frames[frames.length - 1];
  const latestEm = latest?.em_pp_mv ?? 0;
  const latestRf = latest?.rf_hits ?? 0;
  const latestTh = latest?.temp_c ?? 0;
  const latestEmN = points.emNorm[points.emNorm.length - 1]?.value ?? 0;
  const latestRfN = points.rfNorm[points.rfNorm.length - 1]?.value ?? 0;
  const latestThN = points.thNorm[points.thNorm.length - 1]?.value ?? 0;
  const isRunning = runtime?.source === 'serial' || runtime?.source === 'simulator';

  return (
    <Tabs.Root value={channel} onValueChange={(v) => setChannel(v as ChannelView)} className="flex flex-col h-full">
      <div className="flex items-center justify-between gap-3 border-b border-[#EFEFF2] px-5 py-3.5">
        <h2 className="text-[16px] font-semibold tracking-[-0.015em] text-[#111827]">
          Timeline
        </h2>

        <div className="flex items-center gap-2">
          <Tabs.List className="inline-flex rounded-[10px] border border-[#ECEEF2] bg-[#EBECEF] p-0.5 text-[11.5px]">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'em', label: 'EM' },
                { id: 'rf', label: 'RF' },
                { id: 'thermal', label: 'IR' },
              ] as const
            ).map((t) => (
              <Tabs.Tab
                key={t.id}
                value={t.id}
                className={cn(
                  'rounded-[8px] px-2.5 py-0.5 font-medium transition-colors',
                  channel === t.id
                    ? 'bg-white text-[#111827] shadow-xs'
                    : 'text-[#6B7280] hover:text-[#111827]',
                )}
              >
                {t.label}
              </Tabs.Tab>
            ))}
          </Tabs.List>

          <button
            type="button"
            aria-label={paused ? 'Resume' : 'Pause'}
            onClick={() => setPaused(!paused)}
            className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-[#E5E7EB] bg-white text-[#6B7280] hover:text-[#111827] hover:bg-[#F5F6F8]"
          >
            {paused ? <Play className="h-3 w-3" /> : <Pause className="h-3 w-3" />}
          </button>
        </div>
      </div>

      <div className="relative h-[310px] sm:h-[340px] w-full">
        {frames.length === 0 ? (
          <div className="flex h-full items-center justify-center text-[13px] text-[#6B7280]">
            {isRunning ? 'Listening for frames…' : 'Press Start to observe live signals.'}
          </div>
        ) : channel === 'all' ? (
          <Liveline
            data={points.emNorm}
            value={latestEmN}
            series={[
              { id: 'em', label: 'EM', data: points.emNorm, value: latestEmN, color: '#2E8BFF' },
              { id: 'rf', label: 'RF', data: points.rfNorm, value: latestRfN, color: '#8CE600' },
              { id: 'th', label: 'IR', data: points.thNorm, value: latestThN, color: '#B26BFF' },
            ]}
            theme="light"
            window={45}
            paused={paused}
            grid={true}
            fill={false}
            badge={false}
            scrub={true}
            padding={{ top: 20, right: 64, bottom: 34, left: 16 }}
            formatValue={(v) => `${v.toFixed(0)}`}
            color="#2E8BFF"
            exaggerate={false}
          />
        ) : channel === 'em' ? (
          <Liveline
            data={points.emRaw}
            value={latestEm}
            theme="light"
            window={45}
            paused={paused}
            grid={true}
            fill={true}
            showValue={true}
            scrub={true}
            padding={{ top: 20, right: 64, bottom: 34, left: 16 }}
            formatValue={(v) => `${v.toFixed(1)} mV`}
            color="#2E8BFF"
            exaggerate={false}
          />
        ) : channel === 'rf' ? (
          <Liveline
            data={points.rfRaw}
            value={latestRf}
            theme="light"
            window={45}
            paused={paused}
            grid={true}
            fill={true}
            showValue={true}
            scrub={true}
            padding={{ top: 20, right: 64, bottom: 34, left: 16 }}
            formatValue={(v) => `${v.toFixed(0)} hits`}
            color="#8CE600"
            exaggerate={false}
          />
        ) : (
          <Liveline
            data={points.thRaw}
            value={latestTh}
            theme="light"
            window={45}
            paused={paused}
            grid={true}
            fill={false}
            showValue={true}
            scrub={true}
            padding={{ top: 20, right: 64, bottom: 34, left: 16 }}
            formatValue={(v) => `${v.toFixed(2)} °C`}
            color="#B26BFF"
            exaggerate={false}
          />
        )}
      </div>
    </Tabs.Root>
  );
}
