import { ColorType, CrosshairMode } from "lightweight-charts";
import { resolveColor } from "./cssColor";

/**
 * The look every lightweight-chart shares — transparent background, axis text, grid and border
 * colours from the tokens in globals.css (--chart-text, --chart-grid, --chart-border). Spread it
 * into createChart's options and add what the chart needs on top:
 *
 *   createChart(el, { ...chartTheme(), localization: chartLocalization(dates), width, height })
 *
 * Client-side only (resolves CSS variables on :root).
 */
export function chartTheme({ timeVisible = false } = {}) {
  const border = resolveColor("var(--chart-border)");
  const grid = resolveColor("var(--chart-grid)");
  return {
    layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: resolveColor("var(--chart-text)") },
    grid: { vertLines: { color: grid }, horzLines: { color: grid } },
    crosshair: { mode: CrosshairMode.Normal },
    rightPriceScale: { borderColor: border },
    leftPriceScale: { borderColor: border },
    // minBarSpacing: the default (0.5px) stops fitContent from showing long histories (decades of
    // weekly or daily data) — the oldest part was silently cut off
    timeScale: { borderColor: border, timeVisible, minBarSpacing: 0.01 },
  };
}
