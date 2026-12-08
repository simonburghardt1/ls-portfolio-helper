"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import LineChart from "@/app/components/LineChart";
import SignBars from "@/app/components/SignBars";
import Page from "@/app/components/Page";
import PageHeader from "@/app/components/PageHeader";
import Panel from "@/app/components/Panel";
import KpiCard from "@/app/components/KpiCard";
import Button from "@/app/components/Button";
import InfoTip from "@/app/components/InfoTip";
import StateMessage from "@/app/components/StateMessage";
import { api } from "@/app/lib/api";
import { fmtDate, fmtMonth, fmtPctPoints } from "@/app/lib/format";
import { extremeOutside, rangeOutside } from "@/app/lib/stats";

const RANGES = [
  { label: "1Y", years: 1 },
  { label: "5Y", years: 5 },
  { label: "10Y", years: 10 },
  { label: "20Y", years: 20 },
  { label: "All", years: null },
];

/** 181000 → "181K", 1730000 → "1.73M" */
function fmtClaims(v) {
  if (v == null) return "—";
  return Math.abs(v) >= 1e6 ? `${(v / 1e6).toFixed(2)}M` : `${Math.round(v / 1e3)}K`;
}
/** A week-on-week change: 2500 → "2.5K", 44000 → "44K" */
const fmtChange = (v) => `${Number((v / 1e3).toFixed(1))}K`;

// Module constants: SignBars rebuilds when these change
const risingIsBad = (v) => (v > 0 ? "var(--negative)" : "var(--positive)");
const pctAxis = (v) => `${v.toFixed(0)}%`;
const YOY_INFO = "Change vs. the same week a year earlier. Red = more claims than a year ago.";

/** The arrays of a series from `from` (YYYY-MM-DD) on; all of it when from is null. */
function since(s, from) {
  if (!s) return null;
  const start = from ? s.dates.findIndex((d) => d >= from) : 0;
  const i = start < 0 ? s.dates.length : start;
  return { dates: s.dates.slice(i), values: s.values.slice(i), yoy: s.yoy.slice(i) };
}

/** Latest week vs. the week before. Rising claims are red. */
function ClaimsKpi({ label, latest }) {
  if (!latest?.date) return <KpiCard label={label} formatted="—" />;
  return (
    <KpiCard
      label={label}
      formatted={fmtClaims(latest.value)}
      change={latest.change}
      formatChange={fmtChange}
      good_direction="down"
      changeLabel={`vs. ${fmtClaims(latest.prev)} the week before`}
      footer={<div style={{ fontSize: 11, color: "var(--text-disabled)", marginTop: 6 }}>Week ending {fmtDate(latest.date)}</div>}
    />
  );
}

/** Panel-title note for a capped chart: where the cut-off peak was. */
function OffScale({ peak, format }) {
  if (!peak) return null;
  return (
    <span style={{ fontSize: 11, color: "var(--text-disabled)", textTransform: "none", letterSpacing: 0 }}>
      Off scale: {peak.value > 0 ? "peak" : "low"} {format(peak.value)} ({fmtMonth(peak.date)})
    </span>
  );
}

const titleExtra = (...nodes) => <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>{nodes}</span>;

/** The axis cap for a chart (null in full scale or when nothing is extreme) and the peak it cuts off. */
function capped(dates, values, full) {
  const range = full ? null : rangeOutside(dates, values);
  return { range, peak: extremeOutside(dates, values, range) };
}

export default function JoblessClaimsPage() {
  const [range, setRange] = useState("5Y");
  // Off: each chart's axis is capped so the 2020 spike runs off the top instead of flattening the rest
  const [fullScale, setFullScale] = useState(false);
  const q = useQuery({ queryKey: ["jobless-claims"], queryFn: () => api.get("/api/jobless-claims/series") });
  const series = q.data?.series;

  const view = useMemo(() => {
    if (!series?.ICSA) return null;
    const years = RANGES.find((r) => r.label === range)?.years;
    let from = null;
    if (years) {
      const d = new Date(series.ICSA.dates.at(-1));
      d.setFullYear(d.getFullYear() - years);
      from = d.toISOString().slice(0, 10);
    }
    const initial = since(series.ICSA, from), avg = since(series.IC4WSA, from), continuing = since(series.CCSA, from);
    return {
      initial, avg, continuing,
      // the weekly line is the most extreme of the two initial-claims lines
      initialCap: capped(initial.dates, initial.values, fullScale),
      continuingCap: capped(continuing.dates, continuing.values, fullScale),
      avgYoyCap: capped(avg.dates, avg.yoy, fullScale),
      continuingYoyCap: capped(continuing.dates, continuing.yoy, fullScale),
    };
  }, [series, range, fullScale]);

  const avgLatest = series?.IC4WSA?.latest;
  const fmtYoy = (v) => fmtPctPoints(v, 0);

  return (
    <Page>
      <PageHeader title="Jobless Claims" subtitle="Weekly unemployment insurance claims. DOL via FRED." />

      {q.isPending && <StateMessage kind="loading" />}
      {q.isError && <StateMessage kind="error">{q.error.message}</StateMessage>}

      {series && view && (
        <>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "var(--space-3)", marginBottom: "var(--space-5)" }}>
            <ClaimsKpi label="Initial claims" latest={series.ICSA?.latest} />
            <ClaimsKpi label="Initial claims, 4-week avg." latest={avgLatest} />
            <ClaimsKpi label="Continuing claims" latest={series.CCSA?.latest} />
            <KpiCard
              label="4-week avg. vs. 52-week low"
              formatted={fmtPctPoints(avgLatest?.vs_low_pct, 1)}
              caption={`Low ${fmtClaims(avgLatest?.low_52w)}`}
            />
          </div>

          <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 4, marginBottom: "var(--space-4)" }}>
            {RANGES.map((r) => (
              <Button key={r.label} variant="range-toggle" active={range === r.label} onClick={() => setRange(r.label)}>{r.label}</Button>
            ))}
            <Button variant="range-toggle" active={fullScale} onClick={() => setFullScale((v) => !v)} style={{ marginLeft: "var(--space-3)" }}>Full scale</Button>
            <InfoTip text="By default each chart is scaled to the history outside the Covid shock (Mar 2020 – Dec 2021), so earlier peaks like 1982 and 2009 set the scale and the 2020 spike runs off the top; the cut-off peak is noted in the chart title. Full scale shows everything." />
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(460px, 1fr))", gap: "0 var(--space-4)" }}>
            <Panel title="Initial claims" titleExtra={titleExtra(<OffScale key="o" peak={view.initialCap.peak} format={fmtClaims} />)} style={{ minWidth: 0 }}>
              <LineChart
                dates={view.initial.dates}
                priceFormatter={fmtClaims}
                valueRange={view.initialCap.range}
                height={300}
                datasets={[
                  { dates: view.initial.dates, data: view.initial.values, borderColor: "var(--chart-1)", opacity: 0.4, borderWidth: 1, label: "Weekly", lastValueVisible: false },
                  { dates: view.avg.dates, data: view.avg.values, borderColor: "var(--chart-1)", borderWidth: 2, label: "4-week avg.", lastValueVisible: true },
                ]}
              />
            </Panel>
            <Panel
              title="Continuing claims"
              titleExtra={titleExtra(
                <InfoTip key="i" text="People still receiving benefits. Reported one week after initial claims." />,
                <OffScale key="o" peak={view.continuingCap.peak} format={fmtClaims} />,
              )}
              style={{ minWidth: 0 }}
            >
              <LineChart
                dates={view.continuing.dates}
                priceFormatter={fmtClaims}
                valueRange={view.continuingCap.range}
                height={300}
                datasets={[{ dates: view.continuing.dates, data: view.continuing.values, borderColor: "var(--chart-3)", borderWidth: 2, label: "Continuing", lastValueVisible: true }]}
              />
            </Panel>
            <Panel title="Initial claims (4-week avg.), YoY %" titleExtra={titleExtra(<InfoTip key="i" text={YOY_INFO} />, <OffScale key="o" peak={view.avgYoyCap.peak} format={fmtYoy} />)} style={{ minWidth: 0 }}>
              <SignBars dates={view.avg.dates} values={view.avg.yoy} height={240} colorOf={risingIsBad} formatValue={pctAxis} valueRange={view.avgYoyCap.range} />
            </Panel>
            <Panel title="Continuing claims, YoY %" titleExtra={titleExtra(<InfoTip key="i" text={YOY_INFO} />, <OffScale key="o" peak={view.continuingYoyCap.peak} format={fmtYoy} />)} style={{ minWidth: 0 }}>
              <SignBars dates={view.continuing.dates} values={view.continuing.yoy} height={240} colorOf={risingIsBad} formatValue={pctAxis} valueRange={view.continuingYoyCap.range} />
            </Panel>
          </div>
        </>
      )}
    </Page>
  );
}
