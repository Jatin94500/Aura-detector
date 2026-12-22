import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useAuraStore } from '../store/useAuraStore';

export function SpectrumChart({ height = 210 }: { height?: number }) {
  const latest = useAuraStore((s) => s.runtime?.last_frame);
  const bins = latest?.rf_bins ?? Array(25).fill(0);

  const data = bins.map((hits, idx) => ({
    mhz: `${2400 + idx * 5}`,
    range: `${2400 + idx * 5}–${2404 + idx * 5} MHz`,
    hits,
  }));

  return (
    <div style={{ width: '100%', height }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, left: -22, bottom: 0 }}>
          <CartesianGrid stroke="#E5E7EB" strokeDasharray="3 3" vertical={false} />
          <XAxis
            dataKey="mhz"
            tick={{ fill: '#6B7280', fontSize: 11, fontFamily: 'Google Sans, system-ui, sans-serif' }}
            tickLine={false}
            axisLine={{ stroke: '#E5E7EB' }}
            interval={4}
          />
          <YAxis
            allowDecimals={false}
            tick={{ fill: '#6B7280', fontSize: 11, fontFamily: 'Google Sans, system-ui, sans-serif' }}
            tickLine={false}
            axisLine={false}
          />
          <Tooltip
            cursor={{ fill: 'rgba(249, 231, 159, 0.35)' }}
            contentStyle={{
              backgroundColor: '#FFFFFF',
              border: '1px solid #E5E7EB',
              borderRadius: '10px',
              boxShadow: '0 8px 24px rgba(17, 24, 39, 0.08)',
              fontSize: '12px',
              color: '#111827',
            }}
            labelFormatter={(_v, items) => items?.[0]?.payload?.range ?? ''}
            formatter={(val) => [`${val} hits`, 'Energy']}
          />
          <Bar dataKey="hits" fill="#2E8BFF" radius={[4, 4, 0, 0]} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
