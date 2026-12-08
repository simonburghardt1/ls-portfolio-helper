// Time range and axis cap shared by the macro pages with long histories (Jobless Claims,
// Employment, …): a range picker (1Y … All) and charts scaled to the history outside the
// Covid shock, with a "Full scale" toggle (see MacroRangeBar, OffScale).
import { extremeOutside, rangeOutside } from "./stats";

export const RANGES = [
  { label: "1Y", years: 1 },
  { label: "5Y", years: 5 },
  { label: "10Y", years: 10 },
  { label: "20Y", years: 20 },
  { label: "All", years: null },
];

/** First date (YYYY-MM-DD) of the range ending at `lastDate`; null for All. */
export function rangeStart(lastDate, label) {
  const years = RANGES.find((r) => r.label === label)?.years;
  if (!years || !lastDate) return null;
  const d = new Date(lastDate);
  d.setFullYear(d.getFullYear() - years);
  return d.toISOString().slice(0, 10);
}

/** The series from `from` on: every array aligned with `dates` is sliced, other fields kept. */
export function since(s, from) {
  if (!s) return null;
  const found = from ? s.dates.findIndex((d) => d >= from) : 0;
  const i = found < 0 ? s.dates.length : found;
  const n = s.dates.length;
  return Object.fromEntries(Object.entries(s).map(([k, v]) => [k, Array.isArray(v) && v.length === n ? v.slice(i) : v]));
}

/** The axis cap for one chart (null in full scale or when nothing is extreme) and the peak it cuts off. */
export function capped(dates, values, fullScale) {
  const range = fullScale ? null : rangeOutside(dates, values);
  return { range, peak: extremeOutside(dates, values, range) };
}
