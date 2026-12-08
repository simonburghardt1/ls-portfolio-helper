"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import LineChart from "@/app/components/LineChart";
import Panel from "@/app/components/Panel";
import Button from "@/app/components/Button";
import InfoTip from "@/app/components/InfoTip";
import DataTable from "@/app/components/DataTable";
import SeriesLegend from "@/app/components/SeriesLegend";
import StateMessage from "@/app/components/StateMessage";
import { api } from "@/app/lib/api";
import { fmtMonth } from "@/app/lib/format";
import { rangeFrom } from "@/app/lib/macro";

const PMI_COLOR = "var(--chart-1)";
const GDP_COLOR = "var(--chart-2)";
const RANGES = [{ label: "20Y", years: 20 }, { label: "All", years: null }];
const SHIFT_MONTHS = 3;
const fmtQuarter = (iso) => `Q${Math.floor((Number(iso.slice(5, 7)) - 1) / 3) + 1} ${iso.slice(0, 4)}`;
const NAMES = { manufacturing: "ISM Manufacturing PMI", services: "ISM Services PMI" };

/**
 * ISM vs GDP: the PMI (quarterly average) against real GDP YoY of the following quarter — GDP is
 * moved back 3 months so the lines line up where the ISM leads — and the correlation by lag.
 */
export default function IsmGdpView({ kind }) {
  const name = NAMES[kind];
  const q = useQuery({ queryKey: ["ism", kind, "gdp"], queryFn: () => api.get(`/api/ism/${kind}/gdp`) });
  const [range, setRange] = useState("All");
  const d = q.data;

  const datasets = useMemo(() => d && [
    { dates: d.dates, data: d.pmi, borderColor: PMI_COLOR, borderWidth: 2, label: `${name} (quarter avg)` },
    { dates: d.dates, data: d.gdp_next, borderColor: GDP_COLOR, borderWidth: 2, label: "Real GDP YoY, 3 months later", priceScaleId: "left" },
  ], [d, name]);
  const visibleRange = useMemo(() => rangeFrom(RANGES.find((r) => r.label === range)?.years), [range]);

  if (q.isPending) return <StateMessage kind="loading" />;
  if (q.isError) return <StateMessage kind="error">{q.error.message}</StateMessage>;

  const fallbackNote = d.pmi_from > d.since
    ? ` Before ${fmtMonth(d.pmi_from)} the line is ISM's Business Activity Index, its services headline until the PMI was introduced.`
    : "";
  const info =
    `${name} as a quarterly average (right axis, 50 = expansion line) against real GDP growth year over year (left axis). `
    + `GDP is shown ${SHIFT_MONTHS} months earlier than it happened, so where the ISM leads the economy the two lines line up. `
    + `The table shows how closely the ISM moves with GDP growth at different lags.${fallbackNote}`;

  return (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) 260px", gap: "var(--space-5)", alignItems: "start" }}>
      <Panel
        title="ISM vs GDP"
        titleExtra={
          <>
            <InfoTip text={info} />
            <SeriesLegend items={[
              { key: "pmi", label: `${name} (quarter avg)`, color: PMI_COLOR },
              { key: "gdp", label: `Real GDP YoY, ${SHIFT_MONTHS} months later`, color: GDP_COLOR },
            ]} />
          </>
        }
        actions={
          <div style={{ display: "flex", gap: 4 }}>
            {RANGES.map((r) => (
              <Button key={r.label} variant="range-toggle" active={range === r.label} onClick={() => setRange(r.label)}>{r.label}</Button>
            ))}
          </div>
        }
      >
        <LineChart dates={null} datasets={datasets} visibleRange={visibleRange} referenceLine={50} />
      </Panel>

      <Panel flush title="Correlation with GDP">
        <DataTable
          inset
          rowKey="months"
          rows={d.correlations}
          isRowSelected={(r) => r.months === SHIFT_MONTHS}
          columns={[
            { key: "months", label: "GDP later by", format: (v) => (v ? `${v} months` : "same quarter") },
            { key: "corr", label: "Correlation", numeric: true, format: (v) => (v == null ? "—" : v.toFixed(2)) },
          ]}
        />
        <div style={{ fontSize: 12, color: "var(--text-secondary)", padding: "var(--space-3) var(--space-4)" }}>
          Since {fmtMonth(d.since)} · GDP through {fmtQuarter(d.gdp_last_quarter)}
        </div>
      </Panel>
    </div>
  );
}
