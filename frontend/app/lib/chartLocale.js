import { fmtDate, fmtMonth } from "./format";

// lightweight-charts follows the browser language by default ("Mär", "Okt", "16 Jul '26").
// Every chart uses English axis labels and the app's date style in the crosshair label instead:
// "07.11.2026" for daily/weekly data, "Nov 2026" for monthly or lower-frequency data.

function toIso(t) {
  if (typeof t === "string") return t;
  if (typeof t === "number") return new Date(t * 1000).toISOString().slice(0, 10);
  return `${t.year}-${String(t.month).padStart(2, "0")}-${String(t.day).padStart(2, "0")}`;
}

/** True when every date falls on the 1st of a month (monthly, quarterly or annual data). */
export function isMonthly(dates) {
  return dates?.length > 1 && dates.every((d) => typeof d === "string" && d.endsWith("-01"));
}

/** `localization` options for createChart. Pass the chart's dates to pick the month or day style. */
export function chartLocalization(dates, extra = {}) {
  const fmt = isMonthly(dates) ? fmtMonth : fmtDate;
  return { locale: "en-US", timeFormatter: (t) => fmt(toIso(t)), ...extra };
}
