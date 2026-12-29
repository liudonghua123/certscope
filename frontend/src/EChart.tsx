import { useEffect, useRef } from 'react';
import * as echarts from 'echarts';

type Props = {
  option: any;
  height?: number | string;
  onClick?: (params: any) => void;
  className?: string;
  ariaLabel?: string;
};

export default function EChart({ option, height = 320, onClick, className, ariaLabel }: Props) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);
  const clickRef = useRef<Props['onClick']>(onClick);
  clickRef.current = onClick;

  useEffect(() => {
    if (!hostRef.current) return;
    const chart = echarts.init(hostRef.current, undefined, { renderer: 'canvas' });
    chartRef.current = chart;
    chart.on('click', (params: any) => {
      clickRef.current?.(params);
    });
    const ro = new ResizeObserver(() => {
      chart.resize();
    });
    ro.observe(hostRef.current);
    return () => {
      ro.disconnect();
      chart.dispose();
      chartRef.current = null;
    };
  }, []);

  useEffect(() => {
    chartRef.current?.setOption(option, true);
  }, [option]);

  return (
    <div
      ref={hostRef}
      className={className}
      role="img"
      aria-label={ariaLabel}
      style={{ width: '100%', height: typeof height === 'number' ? `${height}px` : height }}
    />
  );
}
