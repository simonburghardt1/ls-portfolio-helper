"use client";

import { useEffect, useRef } from "react";
import { createChart, HistogramSeries, LineStyle } from "lightweight-charts";
import { chartLocalization } from "@/app/lib/chartLocale";
import { chartTheme } from "@/app/lib/chartTheme";
import { resolveColor, withAlpha } from "@/app/lib/cssColor";

/**
 * Time-series bar chart — one bar per date, by default green above zero and red below.
 * Used for YoY / MoM % changes on the macro pages (Debt, GDP, CPI & PPI).
 *
 * Props:
 *   dates ("YYYY-MM-DD"[]), values ((number|null)[]), height (default 220)
 *   colorOf:     optional (value) => CSS colour/token, e.g. red above an inflation target
 *   target:      optional { value, label } — dashed reference line with a label
 *   formatValue: optional (value) => axis/label text, e.g. v => v.toFixed(1) + "%"
 * Pass colorOf / target / formatValue as stable references (module constants or memoized):
 * the chart rebuilds when they change.
 */
export default function SignBars({ dates, values, height = 220, colorOf, target, formatValue }) {
  const containerRef = useRef(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || !dates?.length) return;

    const chart = createChart(el, {
      ...chartTheme(),
      localization: chartLocalization(dates, formatValue ? { priceFormatter: formatValue } : {}),
      width: el.clientWidth,
      height,
    });

    const up = withAlpha("var(--positive)", 0.75), down = withAlpha("var(--negative)", 0.75);
    const barColor = (v) => (colorOf ? withAlpha(colorOf(v), 0.8) : v >= 0 ? up : down);
    const bars = chart.addSeries(HistogramSeries, { priceLineVisible: false, lastValueVisible: true, base: 0 });
    bars.setData(
      dates
        .map((d, i) => ({ time: d, value: values[i], color: barColor(values[i]) }))
        .filter((p) => p.value != null)
    );
    if (target) {
      bars.createPriceLine({
        price: target.value, title: target.label ?? "", color: resolveColor("var(--chart-text)"),
        lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: false,
      });
    }
    chart.timeScale().fitContent();

    const ro = new ResizeObserver(() => chart.applyOptions({ width: el.clientWidth }));
    ro.observe(el);
    return () => { ro.disconnect(); chart.remove(); };
  }, [dates, values, height, colorOf, target, formatValue]);

  return <div ref={containerRef} style={{ width: "100%", height }} />;
}
