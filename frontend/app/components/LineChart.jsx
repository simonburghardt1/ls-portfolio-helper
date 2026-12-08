"use client";

import { useEffect, useRef } from "react";
import { createChart, createSeriesMarkers, HistogramSeries, LineSeries, PriceScaleMode } from "lightweight-charts";
import { resolveColor, withAlpha } from "@/app/lib/cssColor";
import { chartLocalization } from "@/app/lib/chartLocale";
import { chartTheme } from "@/app/lib/chartTheme";

/** autoscaleInfoProvider that keeps the series' own autoscale but never beyond range.min/max */
export const capAutoscale = (range) => (original) => {
  const r = original();
  if (!r?.priceRange) return r;
  return { ...r, priceRange: { minValue: Math.max(r.priceRange.minValue, range.min), maxValue: Math.min(r.priceRange.maxValue, range.max) } };
};

// Colours may be CSS vars ("var(--chart-1)"); the canvas needs them resolved
const resolveMarkers = (markers) => (markers ?? []).map((m) => (m.color ? { ...m, color: resolveColor(m.color) } : m));

/**
 * markers: optional array of lightweight-charts marker objects ({time, position, color,
 * shape, ...} — the library's own shape, passed straight through) applied to the first
 * series in `datasets`. Used by the Volatility page to highlight the weeks matching a
 * selected Distribution-of-Returns histogram bin; unused (and inert) for every other
 * caller of this shared component.
 *
 * datasets: [{ dates?, data, label, borderColor, borderWidth, lineStyle, priceScaleId,
 *              lastValueVisible, type?, scaleMargins? }]
 *   type: "histogram" draws bars instead of a line (e.g. open interest under positions)
 *   opacity: 0–1 for the series colour (bars usually want ~0.4)
 *   scaleMargins: { top, bottom } (0–1) for that series' price scale — with a separate
 *   priceScaleId this places bars in a band at the bottom, like a volume overlay
 * priceFormatter: (v) => string for the axis and value labels (e.g. compact "1.2M")
 * valueRange: optional { min, max } cap for the right axis (see robustRange in lib/stats) — values
 *   beyond it run off the chart instead of flattening everything else; zooming in still tightens
 */
export default function LineChart({ dates, datasets, visibleRange, referenceLine, logScale, markers, priceFormatter, valueRange, height = 380 }) {
  const containerRef = useRef(null);
  const chartRef = useRef(null);
  const markersApiRef = useRef(null);

  // Recreate chart when data changes
  useEffect(() => {
    if (!containerRef.current || !datasets?.length) return;
    if (!dates?.length && !datasets.some((d) => d.dates?.length)) return;

    const hasLeftAxis = datasets.some((d) => d.priceScaleId === "left");

    const theme = chartTheme({ timeVisible: true });
    const chart = createChart(containerRef.current, {
      ...theme,
      rightPriceScale: { ...theme.rightPriceScale, mode: logScale ? PriceScaleMode.Logarithmic : PriceScaleMode.Normal },
      leftPriceScale: { ...theme.leftPriceScale, visible: hasLeftAxis },
      localization: chartLocalization(dates ?? datasets[0]?.dates, priceFormatter ? { priceFormatter } : {}),
      width: containerRef.current.clientWidth,
      height,
    });

    chartRef.current = chart;
    markersApiRef.current = null;

    datasets.forEach((ds, i) => {
      const color = withAlpha(ds.borderColor ?? "var(--chart-1)", ds.opacity);
      const series = ds.type === "histogram"
        ? chart.addSeries(HistogramSeries, {
            color,
            priceLineVisible: false,
            lastValueVisible: ds.lastValueVisible ?? false,
            title:            ds.label            ?? "",
            priceScaleId:     ds.priceScaleId     ?? "right",
          })
        : chart.addSeries(LineSeries, {
            color,
            lineWidth:        ds.borderWidth      ?? 2,
            lineStyle:        ds.lineStyle        ?? 0,
            priceLineVisible: false,
            lastValueVisible: ds.lastValueVisible ?? true,
            title:            ds.label            ?? "",
            priceScaleId:     ds.priceScaleId     ?? "right",
          });
      if (valueRange && (ds.priceScaleId ?? "right") === "right") series.applyOptions({ autoscaleInfoProvider: capAutoscale(valueRange) });
      if (ds.scaleMargins) series.priceScale().applyOptions({ scaleMargins: ds.scaleMargins });

      const dsDates = ds.dates ?? dates;
      const data = dsDates
        .map((date, i) => ({ time: date, value: ds.data[i] }))
        .filter((p) => p.value != null && !isNaN(p.value))
        .sort((a, b) => (a.time < b.time ? -1 : 1));

      series.setData(data);

      if (i === 0) {
        markersApiRef.current = createSeriesMarkers(series, resolveMarkers(markers));
      }
    });

    // A capped axis is meant to fit the anchoring peaks snugly: little extra margin on top
    if (valueRange) chart.priceScale("right").applyOptions({ scaleMargins: { top: 0.04, bottom: 0.06 } });

    // Draw horizontal reference line (e.g. 50-threshold)
    if (referenceLine != null) {
      const allDates = datasets.flatMap((ds) =>
        (ds.dates ?? dates ?? []).filter(Boolean)
      );
      if (allDates.length >= 2) {
        const sorted = [...allDates].sort();
        const refSeries = chart.addSeries(LineSeries, {
          color: resolveColor("var(--chart-reference)"),
          lineWidth: 2,
          priceLineVisible: false,
          lastValueVisible: false,
          title: "",
          lineStyle: 1, // dashed
        });
        refSeries.setData([
          { time: sorted[0], value: referenceLine },
          { time: sorted[sorted.length - 1], value: referenceLine },
        ]);
      }
    }

    if (visibleRange) {
      chart.timeScale().setVisibleRange(visibleRange);
    } else {
      chart.timeScale().fitContent();
    }

    const handleResize = () => {
      if (containerRef.current) {
        chart.applyOptions({ width: containerRef.current.clientWidth });
      }
    };
    window.addEventListener("resize", handleResize);

    return () => {
      window.removeEventListener("resize", handleResize);
      chart.remove();
      chartRef.current = null;
    };
  // visibleRange and markers are left out on purpose: the two effects below update them
  // without recreating the chart.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dates, datasets, logScale, height, priceFormatter, referenceLine, valueRange]);

  // Update visible range without recreating the chart
  useEffect(() => {
    if (!chartRef.current) return;
    if (visibleRange) {
      chartRef.current.timeScale().setVisibleRange(visibleRange);
    } else {
      chartRef.current.timeScale().fitContent();
    }
  }, [visibleRange]);

  // Update markers without recreating the chart (e.g. clicking a different histogram bin)
  useEffect(() => {
    if (!markersApiRef.current) return;
    markersApiRef.current.setMarkers(resolveMarkers(markers));
  }, [markers]);

  return <div ref={containerRef} style={{ width: "100%", height }} />;
}
