import * as React from 'react';
import * as echarts from 'echarts/core';
import { BarChart, FunnelChart, GaugeChart, LineChart } from 'echarts/charts';
import {
  GridComponent,
  LegendComponent,
  TooltipComponent,
  type GridComponentOption,
  type LegendComponentOption,
  type TooltipComponentOption,
} from 'echarts/components';
import { CanvasRenderer, SVGRenderer } from 'echarts/renderers';
import type { BarSeriesOption, FunnelSeriesOption, GaugeSeriesOption, LineSeriesOption } from 'echarts/charts';
import type { ComposeOption } from 'echarts/core';

echarts.use([
  BarChart,
  FunnelChart,
  GaugeChart,
  LineChart,
  GridComponent,
  LegendComponent,
  TooltipComponent,
  CanvasRenderer,
  SVGRenderer,
]);

export type AuraChartOption = ComposeOption<
  | BarSeriesOption
  | FunnelSeriesOption
  | GaugeSeriesOption
  | LineSeriesOption
  | GridComponentOption
  | LegendComponentOption
  | TooltipComponentOption
>;

type EChartProps = {
  option: AuraChartOption;
  className?: string;
  renderer?: 'canvas' | 'svg';
  ariaLabel: string;
};

/** A compact Apache ECharts root using the EvilCharts ECharts rendering contract. */
export function EChart({ option, className, renderer = 'canvas', ariaLabel }: EChartProps) {
  const hostRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const chart = echarts.init(host, undefined, { renderer });
    const observer = new ResizeObserver(() => chart.resize());
    observer.observe(host);
    chart.setOption(option, { notMerge: true, lazyUpdate: true });

    return () => {
      observer.disconnect();
      chart.dispose();
    };
  }, [option, renderer]);

  return <div ref={hostRef} role="img" aria-label={ariaLabel} className={className} />;
}
