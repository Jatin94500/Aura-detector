import * as React from 'react';
import { useAuraStore } from '../store/useAuraStore';

/**
 * The dashboard document was supplied by the project owner. It remains isolated
 * so its complete design system and canvas interactions cannot leak into the app.
 * The bridge below replaces its example KPI values with live backend telemetry.
 */
export function DashboardPage() {
  const frameRef = React.useRef<HTMLIFrameElement>(null);
  const runtime = useAuraStore((s) => s.runtime);
  const frames = useAuraStore((s) => s.frames);
  const blocks = useAuraStore((s) => s.blocks);
  const setRoute = useAuraStore((s) => s.setRoute);
  const latest = frames.at(-1) ?? runtime?.last_frame ?? null;

  const syncDashboard = React.useCallback(() => {
    const doc = frameRef.current?.contentDocument;
    if (!doc) return;
    const set = (id: string, text: string) => { const node = doc.getElementById(id); if (node) node.textContent = text; };
    set('kpiEmVal', latest ? `${latest.em_pp_mv.toFixed(1)} mV` : '—');
    set('kpiFramesVal', String(runtime?.active_session?.frame_count ?? frames.length));
    set('kpiSignedVal', String(blocks.length));
    set('kpiNoiseVal', latest ? `${Math.abs(latest.em_z).toFixed(2)} z` : '—');
    set('navHomeBadge', String(blocks.length));
  }, [blocks.length, frames.length, latest, runtime]);

  React.useEffect(() => { syncDashboard(); }, [syncDashboard]);

  const attachBridge = () => {
    syncDashboard();
    const win = frameRef.current?.contentWindow;
    const doc = frameRef.current?.contentDocument;
    if (!doc || !win) return;
    if (doc.documentElement.dataset.auraBridged === '1') return;
    doc.documentElement.dataset.auraBridged = '1';

    const bindRoute = (selector: string, route: Parameters<typeof setRoute>[0]) => {
      doc.querySelector(selector)?.addEventListener(
        'click',
        (event) => {
          event.preventDefault();
          event.stopPropagation();
          setRoute(route);
        },
        true,
      );
    };

    // Sidebar navigation items
    bindRoute('[data-nav="Home"]', 'home');
    bindRoute('[data-nav="Acquisition"]', 'acquisition');
    bindRoute('[data-nav="Timeline"]', 'analysis');
    bindRoute('[data-nav="Signal Analysis"]', 'analysis');
    bindRoute('[data-nav="PQ Ledger"]', 'events');
    bindRoute('[data-nav="Reports"]', 'reports');
    bindRoute('[data-nav="Hardware Guide"]', 'settings');
    bindRoute('[data-nav="Settings"]', 'settings');

    // Top 3-tab segmented control
    bindRoute('#modeSegBar [data-mode="Home"]', 'home');
    bindRoute('#modeSegBar [data-mode="Signals"]', 'acquisition');
    bindRoute('#modeSegBar [data-mode="Lab"]', 'events');

    // Primary action button
    bindRoute('#btnNewSession', 'acquisition');

    // Unified Quick Search (⌘K) palette
    doc.getElementById('btnQuickSearch')?.addEventListener(
      'click',
      (event) => {
        event.preventDefault();
        event.stopPropagation();
        useAuraStore.getState().setCommandOpen(true);
      },
      true,
    );

    win.addEventListener(
      'keydown',
      (event) => {
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
          event.preventDefault();
          event.stopPropagation();
          useAuraStore.getState().setCommandOpen(true);
        }
      },
      true,
    );
  };

  return <iframe ref={frameRef} onLoad={attachBridge} title="AURA-TRACE Forensics Dashboard" src="/aura_trace_forensics_dashboard.html" className="block h-screen w-full border-0 bg-white" />;
}
