"use client";

import { useEffect, useRef, useState } from "react";
import { createChart, ColorType, CrosshairMode, LineSeries, PriceScaleMode } from "lightweight-charts";
import { RegimePrimitive, buildRegimeBlocks } from "./RegimeChart";
import { resolveColor, withAlpha } from "@/app/lib/cssColor";
import { chartLocalization } from "@/app/lib/chartLocale";
import { fmtDate } from "@/app/lib/format";

/**
 * One price line with its background shaded by a state per date (e.g. the macro regime) —
 * the main pane of RegimeChart without the score panes.
 *
 * Props:
 *   dates, values:  aligned arrays ("YYYY-MM-DD", number|null)
 *   regimes:        aligned array of state keys (or null) that drive the shading
 *   states:         { key: { label, color } } — color is any CSS colour/token; shading uses it at `alpha`
 *   label:          the price line's name (tooltip, axis label)
 *   logScale, visibleRange ({from,to} or null = fit), height (default 380), alpha (default 0.28)
 *
 * Memoize the arrays you pass in; the chart rebuilds when they change.
 */
export default function ShadedPriceChart({ dates, values, regimes, states, label, logScale = false, visibleRange = null, height = 380, alpha = 0.28 }) {
  const boxRef = useRef(null);
  const chartRef = useRef(null);
  const [tip, setTip] = useState(null);

  useEffect(() => {
    if (!boxRef.current || !dates?.length) return;
    const chart = createChart(boxRef.current, {
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: resolveColor("var(--text-secondary)") },
      localization: chartLocalization(dates),
      grid: { vertLines: { color: resolveColor("var(--chart-grid)") }, horzLines: { color: resolveColor("var(--chart-grid)") } },
      crosshair: { mode: CrosshairMode.Normal },
      rightPriceScale: { borderColor: resolveColor("var(--border)"), mode: logScale ? PriceScaleMode.Logarithmic : PriceScaleMode.Normal },
      timeScale: { borderColor: resolveColor("var(--border)") },
      width: boxRef.current.clientWidth,
      height,
    });
    chartRef.current = chart;
    const line = chart.addSeries(LineSeries, {
      color: resolveColor("var(--text-primary)"), lineWidth: 2, priceLineVisible: false, lastValueVisible: true, title: label,
    });
    line.setData(dates.map((d, i) => ({ time: d, value: values[i] })).filter((p) => p.value != null));
    const shading = Object.fromEntries(Object.entries(states).map(([k, s]) => [k, withAlpha(s.color, alpha)]));
    line.attachPrimitive(new RegimePrimitive(buildRegimeBlocks(dates, regimes), shading));

    const index = new Map(dates.map((d, i) => [d, i]));
    chart.subscribeCrosshairMove((param) => {
      if (!param.time || !param.point) { setTip(null); return; }
      const i = index.get(param.time);
      const width = boxRef.current?.clientWidth ?? 600;
      setTip({
        left: Math.min(param.point.x + 16, width - 160), top: Math.max(param.point.y - 10, 8),
        date: param.time, value: param.seriesData.get(line)?.value, regime: i == null ? null : regimes[i],
      });
    });

    const resize = () => boxRef.current && chart.applyOptions({ width: boxRef.current.clientWidth });
    window.addEventListener("resize", resize);
    return () => { window.removeEventListener("resize", resize); chart.remove(); chartRef.current = null; };
  }, [dates, values, regimes, states, label, logScale, height, alpha]);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    if (visibleRange) chart.timeScale().setVisibleRange(visibleRange);
    else chart.timeScale().fitContent();
  }, [visibleRange, dates, logScale]);

  const state = tip?.regime ? states[tip.regime] : null;
  return (
    <div style={{ position: "relative" }}>
      <div ref={boxRef} style={{ width: "100%", height }} />
      {tip && (
        <div style={{
          position: "absolute", pointerEvents: "none", zIndex: 10, minWidth: 140,
          left: tip.left, top: tip.top,
          background: "var(--bg-elevated)", border: "1px solid var(--border)", padding: "8px 12px", fontSize: 12,
        }}>
          <div style={{ color: "var(--text-secondary)", marginBottom: 4 }}>{fmtDate(tip.date)}</div>
          {tip.value != null && <div style={{ color: "var(--text-primary)" }}>{label} <strong>{tip.value.toLocaleString("en-US", { maximumFractionDigits: 0 })}</strong></div>}
          {state && <div style={{ color: state.color, marginTop: 2 }}>{state.label}</div>}
        </div>
      )}
    </div>
  );
}
