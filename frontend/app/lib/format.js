// Shared number, currency and date formatting + sign colouring. Use these instead of per-page
// helpers so every page renders numbers the same way.

const isBlank = (v) => v == null || Number.isNaN(v);

/** 0.0123 → "+1.23%". Null/NaN → "—". Never renders "-0.00%". */
export function fmtPct(v, dp = 2, { sign = true } = {}) {
  if (isBlank(v)) return "—";
  const s = (v * 100).toFixed(dp);
  if (Number(s) === 0) return `${(0).toFixed(dp)}%`;
  return `${sign && v > 0 ? "+" : ""}${s}%`;
}

/** Plain number with fixed decimals, "—" for null. */
export function fmtNum(v, dp = 2) {
  if (isBlank(v)) return "—";
  return Number(v).toFixed(dp);
}

/** Number with an explicit "+" when positive and an optional unit: 1.23 → "+1.23", (1.2, 1, " pp") → "+1.2 pp".
 *  Zero (after rounding) has no sign. Null/NaN → "—". */
export function fmtSigned(v, dp = 2, unit = "") {
  if (isBlank(v)) return "—";
  const s = Number(v).toFixed(dp);
  if (Number(s) === 0) return `${(0).toFixed(dp)}${unit}`;
  return `${v > 0 ? "+" : ""}${s}${unit}`;
}

/** Percent value that is already ×100 (2.29 → "+2.29%"). */
export function fmtPctPoints(v, dp = 2, { sign = true } = {}) {
  if (!sign) return isBlank(v) ? "—" : `${Number(v).toFixed(dp)}%`;
  return fmtSigned(v, dp, "%");
}

function money(v, symbol, { sign = false, dp = 0 } = {}) {
  if (isBlank(v)) return "—";
  const s = sign && v > 0 ? "+" : v < 0 ? "−" : "";
  return `${s}${symbol}${Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp })}`;
}

/** 1234.5 → "$1,235"; { sign: true } adds "+", negatives use "−". */
export const fmtUsd = (v, opts) => money(v, "$", opts);

/** 1234.5 → "€1,235"; { sign: true } adds "+", negatives use "−". */
export const fmtEur = (v, opts) => money(v, "€", opts);

/** 12345 → "$12.3K", 1234567 → "$1.23M" */
export function fmtCompact(v, currency = "$", { sign = false } = {}) {
  if (isBlank(v)) return "—";
  const a = Math.abs(v);
  const s = sign && v > 0 ? "+" : v < 0 ? "−" : "";
  const body = a >= 1e6 ? `${(a / 1e6).toFixed(2)}M` : a >= 1e3 ? `${(a / 1e3).toFixed(1)}K` : a.toFixed(0);
  return `${s}${currency}${body}`;
}

/** CSS colour for a signed value: positive / negative token, secondary text for null or 0. */
export function signColor(v) {
  if (isBlank(v) || v === 0) return "var(--text-secondary)";
  return v > 0 ? "var(--positive)" : "var(--negative)";
}

// ── Dates (ISO "YYYY-MM-DD" / "YYYY-MM" strings) ──────────────────────────────
// One style app-wide: a month is "Oct 2026", an exact day "07.11.2026". Narrow column headers
// stack the month over the year instead of abbreviating it. Week ranges ("Nov 3 – Nov 7") use fmtDay.

export const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "2026-09-01" or "2026-09" → "Sep 2026". Empty → "". */
export function fmtMonth(iso) {
  if (!iso) return "";
  const [y, m] = iso.split("-");
  return `${MONTHS[Number(m) - 1]} ${y}`;
}

/** "2026-11-07" → "07.11.2026". Empty → "—". */
export function fmtDate(iso) {
  if (!iso) return "—";
  const [y, m, d] = String(iso).slice(0, 10).split("-");
  return `${d}.${m}.${y}`;
}

/** A month ("2026-10") as "Oct 2026", a day ("2026-10-07") as "07.10.2026". */
export function fmtPeriod(iso) {
  if (!iso) return "";
  return /^\d{4}-\d{2}$/.test(iso) ? fmtMonth(iso) : fmtDate(iso);
}

/** "2026-09-07" → "Sep 7". */
export function fmtDay(iso) {
  const [, m, d] = iso.split("-");
  return `${MONTHS[Number(m) - 1]} ${Number(d)}`;
}
