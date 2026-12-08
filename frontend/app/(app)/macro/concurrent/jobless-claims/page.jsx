"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import LineChart from "@/app/components/LineChart";
import SignBars from "@/app/components/SignBars";
import Page from "@/app/components/Page";
import PageHeader from "@/app/components/PageHeader";
import Panel from "@/app/components/Panel";
import KpiCard from "@/app/components/KpiCard";
import InfoTip from "@/app/components/InfoTip";
import StateMessage from "@/app/components/StateMessage";
import MacroRangeBar from "@/app/components/MacroRangeBar";
import OffScale, { TitleExtras } from "@/app/components/OffScale";
import { api } from "@/app/lib/api";
import { fmtDate, fmtPctPoints } from "@/app/lib/format";
import { capped, rangeStart, since } from "@/app/lib/macroRange";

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

export default function JoblessClaimsPage() {
  const [range, setRange] = useState("5Y");
  // Off: each chart's axis is capped so the 2020 spike runs off the top instead of flattening the rest
  const [fullScale, setFullScale] = useState(false);
  const q = useQuery({ queryKey: ["jobless-claims"], queryFn: () => api.get("/api/jobless-claims/series") });
  const series = q.data?.series;

  const view = useMemo(() => {
    if (!series?.ICSA) return null;
    const from = rangeStart(series.ICSA.dates.at(-1), range);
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

          <MacroRangeBar range={range} onRange={setRange} fullScale={fullScale} onFullScale={setFullScale} />

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(460px, 1fr))", gap: "0 var(--space-4)" }}>
            <Panel title="Initial claims" titleExtra={<OffScale peak={view.initialCap.peak} format={fmtClaims} />} style={{ minWidth: 0 }}>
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
              titleExtra={
                <TitleExtras>
                  <InfoTip text="People still receiving benefits. Reported one week after initial claims." />
                  <OffScale peak={view.continuingCap.peak} format={fmtClaims} />
                </TitleExtras>
              }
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
            <Panel title="Initial claims (4-week avg.), YoY %" titleExtra={<TitleExtras><InfoTip text={YOY_INFO} /><OffScale peak={view.avgYoyCap.peak} format={fmtYoy} /></TitleExtras>} style={{ minWidth: 0 }}>
              <SignBars dates={view.avg.dates} values={view.avg.yoy} height={240} colorOf={risingIsBad} formatValue={pctAxis} valueRange={view.avgYoyCap.range} />
            </Panel>
            <Panel title="Continuing claims, YoY %" titleExtra={<TitleExtras><InfoTip text={YOY_INFO} /><OffScale peak={view.continuingYoyCap.peak} format={fmtYoy} /></TitleExtras>} style={{ minWidth: 0 }}>
              <SignBars dates={view.continuing.dates} values={view.continuing.yoy} height={240} colorOf={risingIsBad} formatValue={pctAxis} valueRange={view.continuingYoyCap.range} />
            </Panel>
          </div>
        </>
      )}
    </Page>
  );
}
