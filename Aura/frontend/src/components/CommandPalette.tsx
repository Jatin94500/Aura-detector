import * as React from 'react';
import { Dialog } from '@base-ui/react/dialog';
import { Command } from 'cmdk';
import {
  Activity,
  BarChart3,
  FileCheck2,
  ListOrdered,
  Play,
  Radio,
  Search,
  Settings,
  ShieldCheck,
  Square,
} from 'lucide-react';
import { useAuraStore } from '../store/useAuraStore';

export function CommandPalette() {
  const open = useAuraStore((s) => s.commandOpen);
  const setOpen = useAuraStore((s) => s.setCommandOpen);
  const setRoute = useAuraStore((s) => s.setRoute);
  const startSimulator = useAuraStore((s) => s.startSimulator);
  const stopAll = useAuraStore((s) => s.stopAll);
  const verifyActiveChain = useAuraStore((s) => s.verifyActiveChain);

  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen(!open);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, setOpen]);

  const run = (fn: () => void) => {
    setOpen(false);
    fn();
  };

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/25 backdrop-blur-[2px]" />
        <Dialog.Popup className="fixed left-1/2 top-[16vh] z-50 w-[min(520px,92vw)] -translate-x-1/2 overflow-hidden rounded-[18px] border border-[#ECEEF2] bg-white shadow-[0_24px_60px_rgba(17,24,39,0.16)] focus:outline-none">
          <Dialog.Title className="sr-only">Command palette</Dialog.Title>
          <Command className="flex flex-col">
            <div className="flex items-center gap-2.5 border-b border-[#EFEFF2] px-4 py-3">
              <Search className="h-4 w-4 text-[#6B7280]" strokeWidth={1.8} />
              <Command.Input
                autoFocus
                placeholder="Jump or run action…"
                className="w-full bg-transparent text-[13px] text-[#111827] placeholder:text-[#6B7280] focus:outline-none"
              />
              <kbd className="font-mono text-[11px] text-[#6B7280] border border-[#E5E7EB] bg-[#F5F6F8] px-1.5 py-0.5 rounded-md">
                Esc
              </kbd>
            </div>
            <Command.List className="max-h-[320px] overflow-y-auto p-2 text-[13px]">
              <Command.Empty className="py-6 text-center text-[12px] text-[#6B7280]">
                No matches.
              </Command.Empty>
              <Command.Group heading="Views" className="px-2 py-1 text-[11px] font-medium text-[#6B7280]">
                <Item icon={Activity} onSelect={() => run(() => setRoute('dashboard'))}>Forensics Dashboard</Item>
                <Item icon={Radio} onSelect={() => run(() => setRoute('acquisition'))}>Acquisition</Item>
                <Item icon={ListOrdered} onSelect={() => run(() => setRoute('events'))}>PQ Ledger</Item>
                <Item icon={BarChart3} onSelect={() => run(() => setRoute('analysis'))}>Signal Analysis</Item>
                <Item icon={FileCheck2} onSelect={() => run(() => setRoute('reports'))}>Reports</Item>
                <Item icon={Settings} onSelect={() => run(() => setRoute('settings'))}>Settings &amp; Hardware Guide</Item>
              </Command.Group>
              <Command.Separator className="my-1.5 h-px bg-[#EFEFF2]" />
              <Command.Group heading="Actions" className="px-2 py-1 text-[11px] font-medium text-[#6B7280]">
                <Item icon={Play} onSelect={() => run(() => startSimulator('mixed_forensic'))}>Start Capture</Item>
                <Item icon={Square} onSelect={() => run(() => stopAll())}>Stop Capture</Item>
                <Item
                  icon={ShieldCheck}
                  onSelect={() =>
                    run(() => {
                      setRoute('events');
                      verifyActiveChain();
                    })
                  }
                >
                  Verify ML-DSA-65 Chain
                </Item>
              </Command.Group>
            </Command.List>
          </Command>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Item({
  icon: Icon,
  onSelect,
  children,
}: {
  icon: React.ElementType;
  onSelect: () => void;
  children: React.ReactNode;
}) {
  return (
    <Command.Item
      onSelect={onSelect}
      className="flex cursor-pointer items-center gap-2.5 rounded-[10px] px-3 py-2 text-[#111827] aria-selected:bg-[#F9E79F] aria-selected:text-[#1F1A0A]"
    >
      <Icon className="h-3.5 w-3.5 text-[#6B7280]" strokeWidth={1.8} />
      <span>{children}</span>
    </Command.Item>
  );
}
