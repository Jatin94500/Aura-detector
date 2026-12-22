import { clsx, type ClassValue } from 'clsx';

export { clsx };
export function cn(...inputs: ClassValue[]) {
  return clsx(inputs);
}

export function shortHash(hash: string, start = 10, end = 6): string {
  if (!hash || hash.length <= start + end + 2) return hash;
  return `${hash.slice(0, start)}…${hash.slice(-end)}`;
}

export function formatTimeHms(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString('en-GB', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-GB', {
    hour12: false,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function eventColor(label: string): string {
  switch (label) {
    case 'Screen Wake':
      return '#2E8BFF';
    case 'Network Burst':
      return '#8CE600';
    case 'High Processing':
      return '#B26BFF';
    case 'Investigator Bookmark':
      return '#FF4D9A';
    default:
      return '#9CA3AF';
  }
}

export function eventToneBg(label: string): string {
  switch (label) {
    case 'Screen Wake':
      return 'bg-[#FDF6D8] text-[#6B4D07] border-[#F4DC7F]';
    case 'Network Burst':
      return 'bg-[#D6F7A3] text-[#2E6B00] border-[#BDE87E]';
    case 'High Processing':
      return 'bg-[#F0E4FF] text-[#6D28D9] border-[#DEC4FF]';
    case 'Investigator Bookmark':
      return 'bg-[#FFDCE5] text-[#B42348] border-[#F8BCCB]';
    default:
      return 'bg-[#EBECEF] text-[#4B5563] border-[#E2E5EB]';
  }
}

export function rfChannelToMhz(ch: number): number {
  return 2400 + ch;
}
