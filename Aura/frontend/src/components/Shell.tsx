import * as React from 'react';
import { Dialog } from '@base-ui/react/dialog';
import {
  Activity,
  BarChart3,
  ChevronRight,
  FileCheck2,
  Headphones,
  Home,
  LayoutDashboard,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Play,
  Plus,
  Radio,
  Search,
  Settings,
  Shield,
  Square,
  Wifi,
  X,
} from 'lucide-react';
import { useAuraStore } from '../store/useAuraStore';
import { cn } from '../lib/format';
import type { NavRoute } from '../lib/types';
import { Button, StatusBadge } from './ui/primitives';

const ROUTE_META: Record<NavRoute, { label: string; group: string }> = {
  home: { label: 'Home', group: 'Workspace' },
  dashboard: { label: 'Forensics', group: 'Forensic Lab' },
  acquisition: { label: 'Acquisition', group: 'Forensic Lab' },
  analysis: { label: 'Signal Analysis', group: 'Forensic Lab' },
  events: { label: 'PQ Ledger', group: 'Forensic Lab' },
  reports: { label: 'Reports', group: 'Forensic Lab' },
  settings: { label: 'Settings', group: 'System' },
};

const NAV_ITEMS: Array<{ id: NavRoute; label: string; icon: React.ElementType }> = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'acquisition', label: 'Acquisition', icon: Radio },
  { id: 'dashboard', label: 'Forensics', icon: LayoutDashboard },
  { id: 'analysis', label: 'Signal Analysis', icon: BarChart3 },
  { id: 'events', label: 'PQ Ledger', icon: Shield },
  { id: 'reports', label: 'Reports', icon: FileCheck2 },
];

function SidebarInner({
  collapsed,
  onToggleCollapse,
  onNavigate,
}: {
  collapsed: boolean;
  onToggleCollapse?: () => void;
  onNavigate?: () => void;
}) {
  const route = useAuraStore((s) => s.route);
  const setRoute = useAuraStore((s) => s.setRoute);
  const blocks = useAuraStore((s) => s.blocks);
  const setCommandOpen = useAuraStore((s) => s.setCommandOpen);

  const go = (target: NavRoute) => {
    setRoute(target);
    onNavigate?.();
  };

  return (
    <div className="flex h-full flex-col bg-[#F5F6F8] text-[#111827] select-none">
      {/* Top 3-tab segmented pill bar matching owner's dashboard */}
      {!collapsed && (
        <div className="grid grid-cols-[1.3fr_1fr_1fr] bg-[#EBECEF] rounded-full p-[3px] gap-[2px] mb-3.5 shrink-0">
          <button
            type="button"
            onClick={() => go('dashboard')}
            className={cn(
              'inline-flex items-center justify-center gap-1.5 rounded-full py-1.5 px-2 text-[12px] font-medium transition-all',
              route === 'dashboard' || route === 'home'
                ? 'bg-white text-[#111827] shadow-[0_1px_3px_rgba(17,24,39,0.08)]'
                : 'text-[#6B7280] hover:text-[#111827]',
            )}
          >
            <Home className="h-3.5 w-3.5" strokeWidth={1.8} />
            <span>Home</span>
          </button>
          <button
            type="button"
            onClick={() => go('acquisition')}
            title="Acquisition / Wireless"
            aria-label="Acquisition"
            className={cn(
              'inline-flex items-center justify-center rounded-full py-1.5 text-[#6B7280] transition-all',
              route === 'acquisition'
                ? 'bg-white text-[#111827] shadow-[0_1px_3px_rgba(17,24,39,0.08)]'
                : 'hover:text-[#111827]',
            )}
          >
            <Wifi className="h-3.5 w-3.5" strokeWidth={1.8} />
          </button>
          <button
            type="button"
            onClick={() => go('events')}
            title="PQ Ledger / Security"
            aria-label="PQ Ledger"
            className={cn(
              'inline-flex items-center justify-center rounded-full py-1.5 text-[#6B7280] transition-all',
              route === 'events' || route === 'reports'
                ? 'bg-white text-[#111827] shadow-[0_1px_3px_rgba(17,24,39,0.08)]'
                : 'hover:text-[#111827]',
            )}
          >
            <Shield className="h-3.5 w-3.5" strokeWidth={1.8} />
          </button>
        </div>
      )}

      {/* Workspace identity row */}
      <div className={cn('flex items-center justify-between gap-2 pb-3 px-1 shrink-0', collapsed && 'justify-center')}>
        <button
          type="button"
          onClick={() => go('home')}
          className="flex items-center gap-2.5 min-w-0 text-left"
          title="Back to Home"
        >
          <img
            src="/aura-logo.png"
            alt="AURA-TRACE"
            className="h-7 w-7 shrink-0 rounded-full object-contain"
          />
          {!collapsed && (
            <span className="truncate text-[13.5px] font-semibold tracking-[0.02em] text-[#111827]">
              AURA-TRACE
            </span>
          )}
        </button>
        {onToggleCollapse && !collapsed && (
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label="Collapse sidebar"
            className="grid h-7 w-7 shrink-0 place-items-center rounded-[8px] text-[#6B7280] hover:bg-[#E5E7EB] hover:text-[#111827]"
          >
            <PanelLeftClose className="h-4 w-4" strokeWidth={1.7} />
          </button>
        )}
      </div>

      {collapsed && onToggleCollapse && (
        <button
          type="button"
          onClick={onToggleCollapse}
          aria-label="Expand sidebar"
          className="mx-auto mb-3 grid h-8 w-8 place-items-center rounded-[9px] text-[#6B7280] hover:bg-[#E5E7EB] hover:text-[#111827]"
        >
          <PanelLeftOpen className="h-4 w-4" strokeWidth={1.7} />
        </button>
      )}

      {/* Quick Search pill */}
      <button
        type="button"
        onClick={() => setCommandOpen(true)}
        className={cn(
          'flex items-center w-full rounded-[10px] bg-[#EBECEF] text-[#6B7280] hover:bg-[#E2E4E9] hover:text-[#111827] transition-colors mb-3.5 shrink-0',
          collapsed ? 'justify-center h-9 w-9 mx-auto' : 'justify-between px-2.5 py-2 text-[12.5px]',
        )}
        title="Quick Search (Ctrl+K)"
      >
        <span className="flex items-center gap-2">
          <Search className="h-3.5 w-3.5" strokeWidth={1.8} />
          {!collapsed && <span>Quick Search</span>}
        </span>
        {!collapsed && (
          <kbd className="rounded-[5px] bg-[#DEDFE4] px-1.5 py-0.5 text-[10.5px] font-semibold text-[#6B7280]">
            ⌘K
          </kbd>
        )}
      </button>

      {/* Primary nav list */}
      <nav aria-label="Primary navigation" className="flex flex-col gap-[3px]">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = route === item.id;
          const showBadge = (item.id === 'home' || item.id === 'events') && blocks.length > 0;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => go(item.id)}
              title={item.label}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'flex w-full items-center rounded-[10px] text-[13px] font-medium transition-all',
                collapsed ? 'justify-center p-2.5' : 'justify-between px-2.5 py-2',
                active
                  ? 'aura-blue-btn text-[#1F1A0A] font-semibold'
                  : 'text-[#4B5563] hover:bg-[#ECEEF2] hover:text-[#111827]',
              )}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Icon className="h-[17px] w-[17px] shrink-0" strokeWidth={1.75} />
                {!collapsed && <span className="truncate">{item.label}</span>}
              </span>
              {!collapsed && showBadge && (
                <span
                  className={cn(
                    'rounded-full px-1.5 py-0.5 text-[11px] font-semibold tabular-nums',
                    active ? 'bg-[#1F1A0A]/10 text-[#1F1A0A]' : 'bg-[#E5E7EB] text-[#4B5563]',
                  )}
                >
                  {blocks.length}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="flex-1 min-h-[20px]" />

      {/* Bottom utilities — Settings pinned at bottom */}
      <div className="flex flex-col gap-[3px] pt-2 pb-1">
        <button
          type="button"
          onClick={() => go('settings')}
          title="Hardware Guide"
          className={cn(
            'flex w-full items-center rounded-[10px] text-[13px] font-medium text-[#4B5563] hover:bg-[#ECEEF2] hover:text-[#111827] transition-colors',
            collapsed ? 'justify-center p-2.5' : 'gap-2.5 px-2.5 py-2',
          )}
        >
          <Headphones className="h-[17px] w-[17px] shrink-0" strokeWidth={1.75} />
          {!collapsed && <span>Hardware Guide</span>}
        </button>

        <button
          type="button"
          onClick={() => go('settings')}
          title="Settings"
          aria-current={route === 'settings' ? 'page' : undefined}
          className={cn(
            'flex w-full items-center rounded-[10px] text-[13px] font-medium transition-all',
            collapsed ? 'justify-center p-2.5' : 'gap-2.5 px-2.5 py-2',
            route === 'settings'
              ? 'aura-blue-btn text-[#1F1A0A] font-semibold'
              : 'text-[#4B5563] hover:bg-[#ECEEF2] hover:text-[#111827]',
          )}
        >
          <Settings className="h-[17px] w-[17px] shrink-0" strokeWidth={1.75} />
          {!collapsed && <span>Settings</span>}
        </button>
      </div>
    </div>
  );
}

export function Shell({ children }: { children: React.ReactNode }) {
  const [collapsed, setCollapsed] = React.useState(false);
  const [mobileOpen, setMobileOpen] = React.useState(false);
  const route = useAuraStore((s) => s.route);
  const setRoute = useAuraStore((s) => s.setRoute);
  const runtime = useAuraStore((s) => s.runtime);
  const startSimulator = useAuraStore((s) => s.startSimulator);
  const stopAll = useAuraStore((s) => s.stopAll);

  const source = runtime?.source ?? 'idle';
  const isRunning = source === 'serial' || source === 'simulator';
  const meta = ROUTE_META[route] ?? ROUTE_META.dashboard;

  return (
    <div className="flex min-h-screen w-full bg-[#FFFFFF] text-[#111827]">
      {/* Desktop floating rounded sidebar */}
      <aside
        className={cn(
          'hidden lg:flex lg:flex-col shrink-0 sticky top-3 h-[calc(100vh-24px)] m-3 mr-0 rounded-[20px] bg-[#F5F6F8] border border-[#ECEEF2] p-3 transition-[width] duration-200 overflow-y-auto overflow-x-hidden',
          collapsed ? 'w-[72px]' : 'w-[244px]',
        )}
      >
        <SidebarInner collapsed={collapsed} onToggleCollapse={() => setCollapsed((c) => !c)} />
      </aside>

      {/* Main white workspace */}
      <div className="flex-1 min-w-0 flex flex-col bg-[#FFFFFF]">
        {/* Crisp light top breadcrumb + live controls bar */}
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-3 bg-[#FFFFFF]/92 backdrop-blur-md border-b border-[#F1F2F5] px-4 lg:px-7 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <Dialog.Root open={mobileOpen} onOpenChange={setMobileOpen}>
              <Dialog.Trigger
                aria-label="Open navigation menu"
                className="inline-flex h-8 w-8 items-center justify-center rounded-[9px] border border-[#E5E7EB] bg-[#FFFFFF] text-[#111827] lg:hidden hover:bg-[#F5F6F8]"
              >
                <Menu className="h-4 w-4" strokeWidth={1.7} />
              </Dialog.Trigger>
              <Dialog.Portal>
                <Dialog.Backdrop className="fixed inset-0 z-40 bg-black/25 backdrop-blur-[1px]" />
                <Dialog.Popup className="fixed inset-y-2 left-2 z-50 w-[264px] rounded-[20px] border border-[#ECEEF2] bg-[#F5F6F8] p-3 shadow-[0_12px_32px_rgba(17,24,39,0.14)] focus:outline-none">
                  <button
                    type="button"
                    aria-label="Close navigation menu"
                    onClick={() => setMobileOpen(false)}
                    className="sr-only"
                  >
                    <X className="h-4 w-4" />
                  </button>
                  <SidebarInner collapsed={false} onNavigate={() => setMobileOpen(false)} />
                </Dialog.Popup>
              </Dialog.Portal>
            </Dialog.Root>

            {/* Breadcrumb matching owner's dashboard */}
            <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-[12.5px] text-[#6B7280] min-w-0">
              <button
                type="button"
                onClick={() => setRoute('dashboard')}
                className="hidden sm:inline-flex items-center gap-1.5 hover:text-[#111827] transition-colors"
              >
                <img
                  src="/aura-logo.png"
                  alt=""
                  className="h-[18px] w-[18px] rounded-full object-contain"
                />
                <span className="font-semibold tracking-[0.02em] text-[#374151]">AURA-TRACE</span>
              </button>
              <ChevronRight className="hidden sm:block h-3.5 w-3.5 text-[#9CA3AF]" />
              <span className="hidden md:inline-flex items-center gap-1.5">
                <span className="grid h-[18px] w-[18px] place-items-center rounded-full bg-[#9CA3AF] text-[10px] font-bold text-white">
                  F
                </span>
                <span>{meta.group}</span>
              </span>
              <ChevronRight className="hidden md:block h-3.5 w-3.5 text-[#9CA3AF]" />
              <span className="inline-flex items-center gap-1.5 font-semibold text-[#111827] truncate">
                <Activity className="h-3.5 w-3.5 text-[#6B7280] shrink-0" />
                <span className="truncate">{meta.label}</span>
              </span>
            </nav>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {source === 'serial' && (
              <StatusBadge tone="ok" dot className="hidden sm:inline-flex">
                {runtime?.serial_port}
              </StatusBadge>
            )}
            {source === 'simulator' && (
              <StatusBadge tone="em" dot className="hidden sm:inline-flex">
                Live
              </StatusBadge>
            )}
            {source === 'idle' && (
              <StatusBadge tone="neutral" dot className="hidden sm:inline-flex">
                Standby
              </StatusBadge>
            )}

            {isRunning ? (
              <Button variant="secondary" size="sm" onClick={() => stopAll()}>
                <Square className="h-3 w-3" strokeWidth={2} />
                <span>Stop</span>
              </Button>
            ) : (
              <Button variant="secondary" size="sm" onClick={() => startSimulator('mixed_forensic')}>
                <Play className="h-3 w-3" strokeWidth={2} />
                <span className="hidden sm:inline">Start Stream</span>
                <span className="sm:hidden">Start</span>
              </Button>
            )}

            <Button variant="primary" size="sm" onClick={() => setRoute('acquisition')}>
              <Plus className="h-3.5 w-3.5" strokeWidth={2.2} />
              <span className="hidden sm:inline">New session</span>
            </Button>
          </div>
        </header>

        <main className="flex-1 w-full bg-[#FFFFFF]">
          {children}
        </main>
      </div>
    </div>
  );
}
