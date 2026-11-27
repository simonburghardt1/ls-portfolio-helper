"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/app/lib/api";
import { fmtPct, signColor } from "@/app/lib/format";
import { heatColor, heatCap as computeHeatCap } from "@/app/lib/heat";
import { useElementWidth } from "@/app/lib/hooks";
import Page from "@/app/components/Page";
import PageHeader from "@/app/components/PageHeader";
import Panel from "@/app/components/Panel";
import KpiCard from "@/app/components/KpiCard";
import Button from "@/app/components/Button";
import Chip from "@/app/components/Chip";
import InfoTip from "@/app/components/InfoTip";
import Popover from "@/app/components/Popover";
import StateMessage from "@/app/components/StateMessage";
import DataTable from "@/app/components/DataTable";
import AssetSelector from "@/app/components/AssetSelector";

// ── Constants ──────────────────────────────────────────────────────────────────

const WEEKS = 52;
const DAYS = 366;
const FREQS = [{ key: "weekly", label: "Weekly" }, { key: "daily", label: "Daily" }];
const MAX_COMPARE = 6;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

// US presidential cycle: same year % 4 rule as backend/app/services/seasonality.py
const PHASE_OF = (year) => ({ 0: "election", 1: "post_election", 2: "midterm", 3: "pre_election" })[year % 4];
const CYCLES = [
  { key: "all", label: "All years" },
  { key: "pre_election", label: "Pre-Election" },
  { key: "election", label: "Election" },
  { key: "post_election", label: "Post-Election" },
  { key: "midterm", label: "Midterm" },
];

const AVG_COLOR = "#f59e0b";
const CURRENT_COLOR = "#60a5fa";
// Extra years — avoids the amber (average) and blue (current year) slots
const COMPARE_COLORS = ["#10b981", "#ec4899", "#a78bfa", "#06b6d4", "#84cc16", "#f97316"];

// ── Helpers ────────────────────────────────────────────────────────────────────

const pct = (v, dp = 1) => fmtPct(v, dp);
const pctColor = signColor;

const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

function quantile(xs, q) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const pos = (s.length - 1) * q;
  const lo = Math.floor(pos), hi = Math.ceil(pos);
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
}

// Week slot i covers day-of-year 7i+1 … 7i+7 (backend: dayofyear // 7); day slot i = day-of-year i+1
function slotDateLabel(i, year, daily) {
  const d = new Date(Date.UTC(year, 0, 1 + (daily ? i : i * 7 + 6)));
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
}

// Fractional slot position of each month start, for the chart's month grid
function monthStartSlots(year, daily) {
  return MONTHS.map((_, m) => {
    const doy = (Date.UTC(year, m, 1) - Date.UTC(year, 0, 1)) / 86400000;
    return daily ? doy - 0.5 : doy / 7 - 0.5;
  });
}

// Return within slot i from a cumulative path (slot 0: from the prior year-end, the path's base)
function slotReturn(values, i) {
  const c = values?.[i];
  if (c == null) return null;
  if (i === 0) return c;
  const prev = values[i - 1];
  return prev == null ? null : (1 + c) / (1 + prev) - 1;
}

// ── Page ───────────────────────────────────────────────────────────────────────

export default function SeasonalityPage() {
  const [asset, setAsset] = useState({ type: "stock", id: "SPX", label: "SPX" });
  const [cycle, setCycle] = useState("all");
  const [freq, setFreq] = useState("weekly");
  const [showAvg, setShowAvg] = useState(true);
  const [showCurrent, setShowCurrent] = useState(true);
  const [compare, setCompare] = useState([]);
  // Compared years from one asset mean nothing for another — reset during render
  const assetKey = `${asset.type}:${asset.id}`;
  const [prevAssetKey, setPrevAssetKey] = useState(assetKey);
  if (assetKey !== prevAssetKey) {
    setPrevAssetKey(assetKey);
    setCompare([]);
  }

  const { data: baskets } = useQuery({ queryKey: ["baskets"], queryFn: () => api.get("/api/baskets") });
  const { data, isLoading, isError } = useQuery({
    queryKey: ["seasonality", asset.type, asset.id, freq],
    queryFn: () => api.get(`/api/seasonality?asset_type=${asset.type}&asset_id=${encodeURIComponent(asset.id)}&freq=${freq}`),
    enabled: Boolean(asset.id),
    placeholderData: (prev) => prev,
  });

  const now = new Date();
  const thisYear = now.getFullYear();
  const thisMonth = now.getMonth();

  const daily = freq === "daily" && data?.years?.[0]?.day_cum_return != null;
  const model = useMemo(() => buildModel(data, cycle, thisYear, thisMonth, daily), [data, cycle, thisYear, thisMonth, daily]);

  function toggleCompare(year) {
    setCompare((prev) =>
      prev.includes(year) ? prev.filter((y) => y !== year) : prev.length >= MAX_COMPARE ? prev : [...prev, year]
    );
  }
  const compareColor = (year) => COMPARE_COLORS[compare.indexOf(year) % COMPARE_COLORS.length];

  const cycleLabel = CYCLES.find((c) => c.key === cycle)?.label;
  const currentPhase = PHASE_OF(thisYear);

  return (
    <Page>
      <PageHeader
        title={data?.name ? `${data.name} Seasonality` : "Seasonality"}
        badges={data?.ticker === "^GSPC" && (
          <InfoTip text="S&P 500 price index (^GSPC) from 1927, without dividends. Type SPY for the ETF (from 1993, total return). SPX, S&P 500, NDX, Nasdaq, DJIA, RUT and VIX are understood as their indices." />
        )}
        actions={<AssetSelector label="Asset" baskets={baskets ?? []} selection={asset} onChange={setAsset} />}
      />

      {/* Presidential-cycle filter — drives every section on the page */}
      <div style={{ display: "flex", gap: 4, flexWrap: "wrap", marginBottom: "var(--space-5)" }}>
        {CYCLES.map((c) => (
          <Button key={c.key} variant="range-toggle" active={cycle === c.key} onClick={() => setCycle(c.key)}>
            {c.label}
            {c.key === currentPhase && (
              <span title={`${thisYear} is a ${c.label} year`} style={{ marginLeft: 6, fontSize: 9, fontWeight: 700, letterSpacing: "0.05em", color: CURRENT_COLOR }}>
                NOW
              </span>
            )}
          </Button>
        ))}
      </div>

      {isLoading && <StateMessage kind="loading" />}
      {isError && <StateMessage kind="error">Could not load seasonality data.</StateMessage>}
      {data && !model && <StateMessage>Not enough price history for this asset.</StateMessage>}

      {model && (
        <>
          <KpiStrip model={model} thisYear={thisYear} thisMonth={thisMonth} />

          <Panel
            title="Seasonal path"
            titleExtra={
              <div style={{ display: "flex", alignItems: "center", gap: "var(--space-3)", flexWrap: "wrap", fontSize: 12, color: "var(--text-secondary)" }}>
                <LegendItem color={AVG_COLOR} on={showAvg} onToggle={() => setShowAvg((v) => !v)}>{cycleLabel} avg</LegendItem>
                {showAvg && <LegendItem band>Middle 50%</LegendItem>}
                {model.current && <LegendItem color={CURRENT_COLOR} on={showCurrent} onToggle={() => setShowCurrent((v) => !v)}>{thisYear}</LegendItem>}
                {compare.map((y) => (
                  <Chip key={y} color={compareColor(y)} onRemove={() => toggleCompare(y)}>{String(y)}</Chip>
                ))}
              </div>
            }
            actions={
              <>
                <div style={{ display: "flex", gap: 4 }}>
                  {FREQS.map((x) => <Button key={x.key} variant="range-toggle" active={freq === x.key} onClick={() => setFreq(x.key)}>{x.label}</Button>)}
                </div>
                <Popover align="right" width={300} padded trigger={(toggle) => <Button variant="range-toggle" onClick={toggle}>+ Year</Button>}>
                  <YearPicker years={model.allYearsDesc} cycle={cycle} selected={compare} colorOf={compareColor} onToggle={toggleCompare} />
                </Popover>
              </>
            }
          >
            <SeasonalChart model={model} compare={compare} colorOf={compareColor} thisYear={thisYear} showAvg={showAvg} showCurrent={showCurrent} />
          </Panel>

          <MonthlyProfile model={model} thisMonth={thisMonth} />

          <Heatmap
            model={model}
            thisYear={thisYear}
            thisMonth={thisMonth}
            compare={compare}
            colorOf={compareColor}
            onToggleYear={toggleCompare}
          />
        </>
      )}
    </Page>
  );
}

// ── Model: everything the sections need, derived once per (data, cycle) ───────

function buildModel(data, cycle, thisYear, thisMonth, daily) {
  const years = data?.years ?? [];
  if (!years.length) return null;
  const inCycle = (y) => cycle === "all" || PHASE_OF(y) === cycle;

  // "History" = complete calendar years (week 1 present) except the running one
  const complete = years.filter((y) => y.year !== thisYear && y.week_cum_return[0] != null);
  const cycleCounts = Object.fromEntries(
    CYCLES.map((c) => [c.key, complete.filter((y) => c.key === "all" || PHASE_OF(y.year) === c.key).length])
  );
  const histYears = complete.filter((y) => inCycle(y.year));
  if (!histYears.length && !years.some((y) => y.year === thisYear)) return null;

  // Chart path in the chosen granularity: cumulative avg/band plus the return within each slot
  const slots = daily ? DAYS : WEEKS;
  const valuesOf = (y) => (daily ? y.day_cum_return : y.week_cum_return) ?? [];
  const path = Array.from({ length: slots }, (_, i) => {
    const vals = histYears.map((y) => valuesOf(y)[i]).filter((v) => v != null);
    const rets = histYears.map((y) => slotReturn(valuesOf(y), i)).filter((v) => v != null);
    return {
      avg: mean(vals), p25: quantile(vals, 0.25), p75: quantile(vals, 0.75),
      retAvg: mean(rets), retP25: quantile(rets, 0.25), retP75: quantile(rets, 0.75),
    };
  });

  const current = years.find((y) => y.year === thisYear) ?? null;
  let nowWeek = -1;
  if (current) current.week_cum_return.forEach((v, i) => { if (v != null) nowWeek = i; });

  // Forward window from the current week (4 weeks, clipped at year end)
  let forward = null;
  if (nowWeek >= 0 && nowWeek < WEEKS - 1) {
    const to = Math.min(nowWeek + 4, WEEKS - 1);
    const rets = histYears
      .map((y) => {
        const a = y.week_cum_return[nowWeek], b = y.week_cum_return[to];
        return a == null || b == null ? null : (1 + b) / (1 + a) - 1;
      })
      .filter((v) => v != null);
    forward = { from: nowWeek, to, weeks: to - nowWeek, avg: mean(rets), up: rets.filter((r) => r > 0).length, n: rets.length };
  }

  // Monthly stats over the same history years
  const histSet = new Set(histYears.map((y) => y.year));
  const rows = data.monthly_returns.rows;
  const months = MONTHS.map((_, m) => {
    const vals = rows.filter((r) => histSet.has(r.year)).map((r) => r.months[m]).filter((v) => v != null);
    return { avg: mean(vals), median: quantile(vals, 0.5), up: vals.filter((v) => v > 0).length, n: vals.length };
  });
  const ranked = months.map((s, m) => ({ ...s, m })).filter((s) => s.avg != null).sort((a, b) => b.avg - a.avg);

  // Heatmap rows: the cycle's years incl. the running one, newest first
  // (complete years + the running one — an asset's partial first year would be a near-empty row)
  const completeSet = new Set(complete.map((y) => y.year));
  const heatRows = rows
    .filter((r) => inCycle(r.year) && (completeSet.has(r.year) || r.year === thisYear))
    .sort((a, b) => b.year - a.year);
  const heatCap = computeHeatCap(heatRows.flatMap((r) => r.months), 0.9, 0.02);

  let nowSlot = -1;
  if (current) valuesOf(current).forEach((v, i) => { if (v != null) nowSlot = i; });
  // KPIs stay weekly whatever the chart shows
  const seasonalAtNow = nowWeek >= 0 ? mean(histYears.map((y) => y.week_cum_return[nowWeek]).filter((v) => v != null)) : null;

  return {
    daily, slots, valuesOf, nowSlot, seasonalAtNow,
    histYears, cycleCounts, path, current, nowWeek, forward, months,
    best: ranked[0] ?? null, worst: ranked[ranked.length - 1] ?? null,
    heatRows, heatCap,
    allYearsDesc: years.filter((y) => y.year !== thisYear && y.week_cum_return.some((v) => v != null)).map((y) => y.year).sort((a, b) => b - a),
    yearsByNum: Object.fromEntries(years.map((y) => [y.year, y])),
  };
}

// ── KPI strip ──────────────────────────────────────────────────────────────────

function KpiStrip({ model, thisYear, thisMonth }) {
  const m = model.months[thisMonth];
  const f = model.forward;
  const cur = model.current && model.nowWeek >= 0 ? model.current.week_cum_return[model.nowWeek] : null;
  const seasonalAtNow = model.seasonalAtNow;
  const upOf = (s) => (s?.n ? `Up ${s.up} of ${s.n} years` : "No history");

  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "var(--space-3)", marginBottom: "var(--space-5)" }}>
      <KpiCard label={MONTHS_LONG[thisMonth]} formatted={pct(m.avg)} valueColor={pctColor(m.avg)} caption={upOf(m)} />
      <KpiCard label="Next 4 weeks" formatted={f ? pct(f.avg) : "—"} valueColor={pctColor(f?.avg)} caption={f ? upOf(f) : "Year end"} />
      <KpiCard label={`${thisYear} YTD`} formatted={pct(cur)} valueColor={pctColor(cur)} caption={`Seasonal avg ${pct(seasonalAtNow)}`} />
      <KpiCard
        label="Best / worst month"
        formatted={`${model.best ? MONTHS[model.best.m] : "—"} / ${model.worst ? MONTHS[model.worst.m] : "—"}`}
        caption={`${pct(model.best?.avg)} / ${pct(model.worst?.avg)}`}
      />
    </div>
  );
}

// ── Seasonal path chart (SVG) ──────────────────────────────────────────────────

function SeasonalChart({ model, compare, colorOf, thisYear, showAvg, showCurrent }) {
  const [wrapRef, width] = useElementWidth();
  const [hover, setHover] = useState(null);
  const H = 360, padL = 8, padR = 56, padT = 14, padB = 26;
  const innerW = Math.max(width - padL - padR, 10), innerH = H - padT - padB;

  const lines = [];
  compare.forEach((y) => {
    const yr = model.yearsByNum[y];
    if (yr) lines.push({ key: y, label: String(y), color: colorOf(y), width: 1.5, values: model.valuesOf(yr) });
  });
  if (model.current && showCurrent) lines.push({ key: "current", label: String(thisYear), color: CURRENT_COLOR, width: 2.5, values: model.valuesOf(model.current) });
  const SLOTS = model.slots;

  // y-domain over everything drawn, always including 0
  const all = [0];
  if (showAvg) model.path.forEach((p) => { [p.avg, p.p25, p.p75].forEach((v) => v != null && all.push(v)); });
  lines.forEach((l) => l.values.forEach((v) => v != null && all.push(v)));
  let lo = Math.min(...all), hi = Math.max(...all);
  const padY = (hi - lo) * 0.08 || 0.01;
  lo -= padY; hi += padY;

  const x = (i) => padL + (i / (SLOTS - 1)) * innerW;
  const y = (v) => padT + (1 - (v - lo) / (hi - lo)) * innerH;
  const ticks = niceTicks(lo, hi, 6);

  function pathFor(values) {
    let d = "", pen = false;
    values.forEach((v, i) => {
      if (v == null) { pen = false; return; }
      d += `${pen ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
      pen = true;
    });
    return d;
  }

  const bandPts = model.path.map((p, i) => (p.p25 == null ? null : { i, lo: p.p25, hi: p.p75 })).filter(Boolean);
  const band = bandPts.length
    ? `M${bandPts.map((p) => `${x(p.i).toFixed(1)},${y(p.hi).toFixed(1)}`).join("L")}L${[...bandPts].reverse().map((p) => `${x(p.i).toFixed(1)},${y(p.lo).toFixed(1)}`).join("L")}Z`
    : "";

  const monthX = monthStartSlots(thisYear, model.daily);

  function onMove(e) {
    const rect = e.currentTarget.getBoundingClientRect();
    const i = Math.round(((e.clientX - rect.left - padL) / innerW) * (SLOTS - 1));
    setHover(Math.max(0, Math.min(SLOTS - 1, i)));
  }

  const hp = hover != null ? model.path[hover] : null;

  return (
    <div ref={wrapRef} style={{ position: "relative", width: "100%" }}>
      {width > 0 && (
        <svg width={width} height={H} onMouseMove={onMove} onMouseLeave={() => setHover(null)} style={{ display: "block", cursor: "crosshair" }}>
          {/* y grid + labels */}
          {ticks.map((t) => (
            <g key={t}>
              <line x1={padL} x2={padL + innerW} y1={y(t)} y2={y(t)} stroke={t === 0 ? "rgba(156,163,175,0.55)" : "rgba(55,65,81,0.35)"} strokeDasharray={t === 0 ? "4 3" : undefined} />
              <text x={padL + innerW + 8} y={y(t) + 4} fontSize={11} fill="#9ca3af" fontFamily="var(--font-family-mono)">{pct(t, Math.abs(hi - lo) < 0.06 ? 1 : 0)}</text>
            </g>
          ))}
          {/* month grid + labels */}
          {monthX.map((w, m) => {
            const mx = x(Math.max(w, 0));
            const nextX = m < 11 ? x(monthX[m + 1]) : padL + innerW;
            return (
              <g key={m}>
                {m > 0 && <line x1={mx} x2={mx} y1={padT} y2={padT + innerH} stroke="rgba(55,65,81,0.35)" />}
                <text x={(mx + nextX) / 2} y={H - 8} fontSize={11} fill="#9ca3af" textAnchor="middle">{MONTHS[m]}</text>
              </g>
            );
          })}
          {/* interquartile band + average */}
          {showAvg && <path d={band} fill={AVG_COLOR} opacity={0.1} />}
          {showAvg && <path d={pathFor(model.path.map((p) => p.avg))} fill="none" stroke={AVG_COLOR} strokeWidth={model.daily ? 2 : 2.5} strokeLinejoin="round" />}
          {/* compared years + current year (drawn last = on top) */}
          {lines.map((l) => (
            <path key={l.key} d={pathFor(l.values)} fill="none" stroke={l.color} strokeWidth={l.width} strokeLinejoin="round" opacity={l.key === "current" ? 1 : 0.85} />
          ))}
          {/* today */}
          {showCurrent && model.nowSlot >= 0 && (
            <g>
              <line x1={x(model.nowSlot)} x2={x(model.nowSlot)} y1={padT} y2={padT + innerH} stroke={CURRENT_COLOR} strokeDasharray="3 3" opacity={0.6} />
              <circle cx={x(model.nowSlot)} cy={y(model.valuesOf(model.current)[model.nowSlot])} r={4} fill={CURRENT_COLOR} stroke="var(--bg-surface)" strokeWidth={2} />
              <text x={x(model.nowSlot) + 6} y={padT + 10} fontSize={10} fill={CURRENT_COLOR} fontWeight={600} letterSpacing="0.05em">TODAY</text>
            </g>
          )}
          {/* hover crosshair */}
          {hover != null && (
            <g pointerEvents="none">
              <line x1={x(hover)} x2={x(hover)} y1={padT} y2={padT + innerH} stroke="rgba(229,231,235,0.4)" />
              {showAvg && hp.avg != null && <circle cx={x(hover)} cy={y(hp.avg)} r={3.5} fill={AVG_COLOR} />}
              {lines.map((l) => l.values[hover] != null && <circle key={l.key} cx={x(hover)} cy={y(l.values[hover])} r={3.5} fill={l.color} />)}
            </g>
          )}
        </svg>
      )}
      {hover != null && hp && (
        <div
          style={{
            position: "absolute", top: padT + 4, pointerEvents: "none", zIndex: 5,
            ...(x(hover) > width * 0.6 ? { right: width - x(hover) + 12 } : { left: x(hover) + 12 }),
            background: "var(--bg-elevated)", border: "1px solid var(--border)", boxShadow: "0 8px 24px rgba(0,0,0,0.35)",
            padding: "8px 10px", fontSize: 12, minWidth: 170,
          }}
        >
          <div style={{ color: "var(--text-secondary)", marginBottom: 6 }}>
            {model.daily ? `${slotDateLabel(hover, thisYear, true)} · return that day` : `Week ${hover + 1} · ≈ ${slotDateLabel(hover, thisYear, false)} · return that week`}
          </div>
          {showAvg && (
            <>
              <TipRow color={AVG_COLOR} label="Average" value={hp.retAvg} dp={2} />
              <div style={{ display: "flex", justifyContent: "space-between", gap: 12, color: "var(--text-secondary)", fontSize: 11, margin: "2px 0 4px 14px" }}>
                <span>middle 50%</span>
                <span style={{ fontFamily: "var(--font-family-mono)" }}>{pct(hp.retP25, 2)} … {pct(hp.retP75, 2)}</span>
              </div>
            </>
          )}
          {[...lines].reverse().map((l) => <TipRow key={l.key} color={l.color} label={l.label} value={slotReturn(l.values, hover)} dp={2} />)}
        </div>
      )}
    </div>
  );
}

function TipRow({ color, label, value, dp = 1 }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, padding: "1px 0" }}>
      <span style={{ display: "flex", alignItems: "center", gap: 6, color: "var(--text-primary)" }}>
        <span style={{ width: 8, height: 8, borderRadius: "50%", background: color }} />
        {label}
      </span>
      <span style={{ fontFamily: "var(--font-family-mono)", color: pctColor(value) }}>{pct(value, dp)}</span>
    </div>
  );
}

function niceTicks(lo, hi, count) {
  const raw = (hi - lo) / count;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((s) => s * mag).find((s) => s >= raw) ?? raw;
  const out = [];
  for (let t = Math.ceil(lo / step) * step; t <= hi + 1e-12; t += step) out.push(Math.round(t / step) * step);
  return out;
}

// ── Compare-year picker ────────────────────────────────────────────────────────

function YearPicker({ years, cycle, selected, colorOf, onToggle }) {
  const full = selected.length >= MAX_COMPARE;
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(5, 1fr)", gap: 4 }}>
      {years.map((yr) => {
        const on = selected.includes(yr);
        const match = cycle === "all" || PHASE_OF(yr) === cycle;
        return (
          <button
            key={yr}
            type="button"
            onClick={() => onToggle(yr)}
            disabled={!on && full}
            title={!on && full ? `Up to ${MAX_COMPARE} years` : undefined}
            style={{
              padding: "5px 0", fontFamily: "var(--font-family-mono)", fontSize: 12, cursor: !on && full ? "not-allowed" : "pointer",
              background: on ? "var(--bg-surface)" : "transparent",
              border: `1px solid ${on ? colorOf(yr) : "var(--border)"}`,
              color: on || match ? "var(--text-primary)" : "var(--text-disabled)",
              opacity: !on && full ? 0.4 : 1,
            }}
          >
            {yr}
          </button>
        );
      })}
    </div>
  );
}

// ── Monthly average bars ───────────────────────────────────────────────────────

function MonthlyProfile({ model, thisMonth }) {
  // One scale for both directions, but only as much room below zero as the worst month needs
  const maxPos = Math.max(...model.months.map((s) => s.avg ?? 0), 0);
  const maxNeg = Math.max(...model.months.map((s) => -(s.avg ?? 0)), 0);
  const unit = 64 / Math.max(maxPos, maxNeg, 0.005); // px per 1.0 return
  const posH = Math.max(maxPos * unit, 8), negH = Math.max(maxNeg * unit, 8);
  return (
    <Panel title="Average month">
      <div style={{ display: "grid", gridTemplateColumns: "repeat(12, 1fr)", gap: 6 }}>
        {model.months.map((s, m) => {
          const now = m === thisMonth;
          const h = s.avg == null ? 0 : Math.abs(s.avg) * unit;
          const up = s.avg != null && s.avg >= 0;
          return (
            <div
              key={m}
              title={`${MONTHS_LONG[m]}: avg ${pct(s.avg, 2)}, up ${s.up} of ${s.n} years`}
              style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 6, padding: "6px 4px" }}
            >
              <span style={{ fontFamily: "var(--font-family-mono)", fontSize: 12, color: pctColor(s.avg) }}>{pct(s.avg)}</span>
              <div style={{ position: "relative", width: "100%", height: posH + negH + 1 }}>
                <div style={{ position: "absolute", left: 0, right: 0, top: posH, height: 1, background: "var(--border)" }} />
                <div style={{
                  position: "absolute", left: "25%", right: "25%",
                  top: up ? posH - h : posH + 1, height: h,
                  background: up ? "var(--positive)" : "var(--negative)", opacity: now ? 1 : 0.6,
                }} />
              </div>
              <span style={{ fontSize: 12, fontWeight: now ? 700 : 400, color: now ? "var(--text-primary)" : "var(--text-secondary)" }}>{MONTHS[m]}</span>
            </div>
          );
        })}
      </div>
    </Panel>
  );
}

// ── Monthly returns heatmap ────────────────────────────────────────────────────

function Heatmap({ model, thisYear, thisMonth, compare, colorOf, onToggleYear }) {
  const heat = (v) => ({ background: heatColor(v, model.heatCap) });
  const isPctUp = (row) => row.__kind === "up";

  const columns = [
    {
      key: "year", label: "Year",
      render: (r) => {
        if (r.__kind) return <span style={{ paddingLeft: 12, color: "var(--text-secondary)" }}>{r.label}</span>;
        const dot = r.year === thisYear ? CURRENT_COLOR : compare.includes(r.year) ? colorOf(r.year) : null;
        return (
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontFamily: "var(--font-family-mono)" }}>
            <span style={{ width: 6, height: 6, borderRadius: "50%", background: dot ?? "transparent" }} />
            {r.year}
          </span>
        );
      },
    },
    ...MONTHS.map((m, i) => ({
      key: `m${i}`, numeric: true,
      label: <span style={{ color: i === thisMonth ? "var(--text-primary)" : undefined }}>{m}</span>,
      value: (r) => r.months[i],
      format: (v, r) => (v == null ? "" : isPctUp(r) ? `${Math.round(v * 100)}%` : pct(v)),
      color: (v, r) => (isPctUp(r) ? "var(--text-secondary)" : "var(--text-primary)"),
      cellStyle: (v, r) => (isPctUp(r) ? {} : heat(v)),
    })),
    { key: "total", label: "Year", numeric: true, divider: true, format: (v) => (v == null ? "" : pct(v)), color: (v) => pctColor(v) },
  ];

  const footerRows = [
    { __kind: "avg", label: "Avg", months: model.months.map((s) => s.avg), total: null },
    { __kind: "up", label: "% Up", months: model.months.map((s) => (s.n ? s.up / s.n : null)), total: null },
  ];

  return (
    <Panel title="Monthly returns" titleExtra={<InfoTip text="Click a year to overlay it on the seasonal path." />} flush>
      <DataTable
        dense
        inset
        stickyHeader
        maxHeight={520}
        columns={columns}
        rows={model.heatRows}
        rowKey="year"
        footerRows={footerRows}
        onRowClick={(r) => onToggleYear(r.year)}
        isRowClickable={(r) => r.year !== thisYear && model.yearsByNum[r.year]?.week_cum_return.some((v) => v != null)}
      />
    </Panel>
  );
}

// ── Small pieces ───────────────────────────────────────────────────────────────

// onToggle makes it a show/hide button (dimmed when off, like SeriesLegend)
function LegendItem({ color, band, on = true, onToggle, children }) {
  const Tag = onToggle ? "button" : "span";
  return (
    <Tag
      type={onToggle ? "button" : undefined}
      onClick={onToggle}
      aria-pressed={onToggle ? on : undefined}
      title={onToggle ? (on ? "Hide line" : "Show line") : undefined}
      style={{
        display: "inline-flex", alignItems: "center", gap: 6, padding: 0, background: "transparent", border: "none",
        fontFamily: "var(--font-family-sans)", fontSize: 12, color: "var(--text-secondary)",
        cursor: onToggle ? "pointer" : "default", opacity: on ? 1 : 0.45,
      }}
    >
      {band
        ? <span style={{ width: 14, height: 10, background: AVG_COLOR, opacity: 0.18 }} />
        : <span style={{ width: 14, height: 2, background: on ? color : "var(--text-disabled)" }} />}
      {children}
    </Tag>
  );
}
