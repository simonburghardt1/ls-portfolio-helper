"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import Page from "@/app/components/Page";
import PageHeader from "@/app/components/PageHeader";
import Panel from "@/app/components/Panel";
import KpiCard from "@/app/components/KpiCard";
import DataTable from "@/app/components/DataTable";
import InfoTip from "@/app/components/InfoTip";
import Button from "@/app/components/Button";
import Sparkline from "@/app/components/Sparkline";
import StateMessage from "@/app/components/StateMessage";
import QuadrantChart from "@/app/components/QuadrantChart";
import ShadedPriceChart from "@/app/components/ShadedPriceChart";
import { api } from "@/app/lib/api";
import { fmtDate, fmtMonth, fmtPct, fmtSigned } from "@/app/lib/format";

const REGIME_STATES = {
  goldilocks:  { label: "Goldilocks",  color: "var(--positive)" },
  reflation:   { label: "Reflation",   color: "var(--caution)" },
  stagflation: { label: "Stagflation", color: "var(--negative)" },
  slowdown:    { label: "Slowdown",    color: "var(--chart-1)" },
};
const PILLAR_STATES = {
  tailwind: { label: "Tailwind", color: "var(--positive)" },
  neutral:  { label: "Neutral",  color: "var(--caution)" },
  headwind: { label: "Headwind", color: "var(--negative)" },
};
const MARKET_STATES = {
  up:      { label: "Uptrend",   color: "var(--positive)" },
  ranging: { label: "Ranging",   color: "var(--caution)" },
  down:    { label: "Downtrend", color: "var(--negative)" },
};
const SIGNAL_COLORS = { 1: "var(--positive)", 0: "var(--caution)", "-1": "var(--negative)" };
const SIGNAL_LABELS = { 1: "Supportive", 0: "Neutral", "-1": "Headwind" };
const RANGES = [{ label: "10Y", years: 10 }, { label: "20Y", years: 20 }, { label: "All", years: null }];

const QUADRANT_INFO =
  "Growth momentum: ISM, 3-month average, minus the same 6 months earlier — Manufacturing and Services 50/50 "
  + "since March 1998, Manufacturing alone before. For Services, ISM's Business Activity Index stands in until its PMI started in 2008. "
  + "Inflation momentum: CPI YoY, 3-month average, minus the same 6 months earlier. "
  + "Rising growth with falling inflation is Goldilocks, both rising Reflation, falling growth with rising inflation Stagflation, both falling Slowdown. "
  + "The dots are the last 12 months.";
const STATS_INFO =
  "Average monthly S&P 500 return while each regime was in force, annualised. A month's data is only known once ISM and CPI are published "
  + "in the following month, so the regime of month m is applied to the S&P 500 return of month m+2 — no look-ahead.";
const PILLAR_INFO =
  "Each indicator is supportive, neutral or a headwind by a simple rule (the i next to it). "
  + "A pillar is the average of its indicators: a tailwind when most are supportive, a headwind when most are headwinds.";

function fmtValue(v, unit, dp) {
  if (v == null) return "—";
  if (unit === "%") return `${v.toFixed(dp)}%`;
  if (unit === "pp") return `${v.toFixed(dp)} pp`;
  if (unit === "k") return `${Math.round(v).toLocaleString("en-US")}k`;
  return v.toFixed(dp);
}
const fmtAsOf = (iso) => (iso?.endsWith("-01") ? fmtMonth(iso) : fmtDate(iso));

function rangeFrom(years) {
  if (!years) return null;
  const from = new Date();
  from.setFullYear(from.getFullYear() - years);
  return { from: from.toISOString().slice(0, 10), to: new Date().toISOString().slice(0, 10) };
}

export default function MacroDashboardPage() {
  const q = useQuery({ queryKey: ["macro-barometer"], queryFn: () => api.get("/api/macro/barometer") });
  const [range, setRange] = useState("20Y");
  const [logScale, setLogScale] = useState(true);
  const d = q.data;

  const visibleRange = useMemo(() => rangeFrom(RANGES.find((r) => r.label === range)?.years), [range]);
  const current = d?.quadrant.current;

  return (
    <Page>
      <PageHeader title="Macro Dashboard" subtitle="Where the US economy stands, and how the S&P 500 has done in each macro regime." />

      {q.isPending && <StateMessage kind="loading" />}
      {q.isError && <StateMessage kind="error">{q.error.message}</StateMessage>}

      {d && (
        <>
          <PillarStrip pillars={d.pillars} />

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(420px, 1fr))", gap: "var(--space-5)", alignItems: "start" }}>
            <Panel
              title="Macro regime"
              titleExtra={<InfoTip text={QUADRANT_INFO} />}
              actions={
                <span style={{ fontSize: 13, color: REGIME_STATES[current.regime].color, fontWeight: 600 }}>
                  {REGIME_STATES[current.regime].label} · {fmtMonth(current.month)}
                </span>
              }
            >
              <QuadrantChart trail={d.quadrant.trail} states={REGIME_STATES} />
            </Panel>

            <Panel flush title={`S&P 500 by regime, since ${d.stats_start.slice(0, 4)}`} titleExtra={<InfoTip text={STATS_INFO} />}>
              <DataTable
                inset
                rowKey="key"
                rows={d.regime_stats}
                isRowSelected={(r) => r.key === current.regime}
                columns={[
                  { key: "label", label: "Regime", color: (v, r) => REGIME_STATES[r.key].color },
                  { key: "annualized", label: "Annualised return", numeric: true, format: (v) => fmtPct(v, 1) },
                  { key: "up_share", label: "Up months", numeric: true, format: (v) => fmtPct(v, 0, { sign: false }) },
                  { key: "months", label: "Months", numeric: true },
                ]}
              />
            </Panel>
          </div>

          <Panel
            title="S&P 500 and the macro regime"
            titleExtra={<RegimeLegend />}
            actions={
              <div style={{ display: "flex", gap: 4 }}>
                {RANGES.map((r) => (
                  <Button key={r.label} variant="range-toggle" active={range === r.label} onClick={() => setRange(r.label)}>{r.label}</Button>
                ))}
                <Button variant="range-toggle" active={logScale} onClick={() => setLogScale((v) => !v)}>Log</Button>
              </div>
            }
          >
            <ShadedPriceChart
              dates={d.sp500.dates} values={d.sp500.closes} regimes={d.sp500.regimes} states={REGIME_STATES}
              label="S&P 500" logScale={logScale} visibleRange={visibleRange} alpha={0.2}
            />
          </Panel>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(520px, 1fr))", gap: "var(--space-5)" }}>
            {d.pillars.map((p) => <PillarDetails key={p.key} pillar={p} />)}
          </div>
        </>
      )}
    </Page>
  );
}

function PillarStrip({ pillars }) {
  const jump = (key) => document.getElementById(`pillar-${key}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: "var(--space-3)", marginBottom: "var(--space-5)" }}>
      {pillars.map((p) => {
        const market = p.key === "market" ? MARKET_STATES[p.indicators[0]?.regime] : null;
        const state = market ?? PILLAR_STATES[p.state];
        return (
          <KpiCard
            key={p.key}
            id={p.key}
            label={p.label}
            formatted={state.label}
            valueColor={state.color}
            caption={market ? "Market Regime, SPY" : `${p.supportive} of ${p.total} supportive`}
            onClick={jump}
          />
        );
      })}
    </div>
  );
}

function RegimeLegend() {
  return (
    <span style={{ display: "inline-flex", gap: "var(--space-3)", fontSize: 12, color: "var(--text-secondary)" }}>
      {Object.entries(REGIME_STATES).map(([k, s]) => (
        <span key={k} style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
          <span style={{ width: 10, height: 10, background: s.color, opacity: 0.6 }} />{s.label}
        </span>
      ))}
    </span>
  );
}

function PillarDetails({ pillar }) {
  const state = pillar.key === "market" ? MARKET_STATES[pillar.indicators[0]?.regime] : PILLAR_STATES[pillar.state];
  return (
    <div id={`pillar-${pillar.key}`} style={{ scrollMarginTop: 16 }}>
      <Panel
        flush
        title={pillar.label}
        titleExtra={<InfoTip text={PILLAR_INFO} />}
        actions={state && <span style={{ fontSize: 13, fontWeight: 600, color: state.color }}>{state.label}</span>}
      >
        <DataTable
          inset
          rowKey="key"
          rows={pillar.indicators}
          columns={[
            {
              key: "label", label: "Indicator", width: 190,
              render: (r) => (
                <span style={{ display: "inline-flex", alignItems: "center", gap: 6, whiteSpace: "normal", lineHeight: 1.3 }}>
                  {r.href ? <Link href={r.href} style={{ color: "var(--text-primary)" }}>{r.label}</Link> : <span style={{ color: "var(--text-primary)" }}>{r.label}</span>}
                  <InfoTip text={r.rule} />
                </span>
              ),
            },
            { key: "value", label: "Latest", numeric: true, format: (v, r) => fmtValue(v, r.unit, r.decimals) },
            { key: "as_of", label: "As of", numeric: true, format: (v) => fmtAsOf(v), color: () => "var(--text-secondary)" },
            {
              key: "change_3m", label: "vs 3M ago", numeric: true,
              format: (v, r) => (v == null ? "—" : fmtSigned(v, r.unit === "k" ? 0 : r.decimals, r.unit === "%" || r.unit === "pp" ? " pp" : r.unit === "k" ? "k" : "")),
            },
            {
              key: "signal", label: "Signal",
              render: (r) => (
                <span style={{ display: "inline-flex", alignItems: "center", gap: 6, color: SIGNAL_COLORS[r.signal] }}>
                  <span style={{ width: 8, height: 8, borderRadius: "50%", background: SIGNAL_COLORS[r.signal] }} />
                  {SIGNAL_LABELS[r.signal]}
                </span>
              ),
            },
            {
              key: "spark", label: "2Y", width: 92,
              render: (r) => (
                <div style={{ width: 80, height: 26 }}>
                  {r.spark.values.length > 1 && <Sparkline values={r.spark.values} color={SIGNAL_COLORS[r.signal]} />}
                </div>
              ),
            },
          ]}
        />
      </Panel>
    </div>
  );
}
