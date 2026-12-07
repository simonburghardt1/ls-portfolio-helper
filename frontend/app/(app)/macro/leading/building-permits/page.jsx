"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import LineChart from "@/app/components/LineChart";
import Page from "@/app/components/Page";
import PageHeader from "@/app/components/PageHeader";
import Panel from "@/app/components/Panel";
import Button from "@/app/components/Button";
import StateMessage from "@/app/components/StateMessage";
import SeriesLegend from "@/app/components/SeriesLegend";
import { toggleKeepOne } from "@/app/components/SeriesCards";
import { api } from "@/app/lib/api";
import { MACRO_RANGES, rangeFrom, latestLegend } from "@/app/lib/macro";


export default function BuildingPermitsPage() {
  const [range, setRange]     = useState("20Y");
  const [active, setActive]   = useState(null); // null = all series shown

  const q = useQuery({ queryKey: ["building-permits"], queryFn: () => api.get("/api/building-permits/series") });
  const series = q.data?.series ?? {};
  const loading = q.isPending;
  const error = q.error?.message ?? null;

  const keys = Object.keys(series);
  const shown = active ?? new Set(keys);
  const datasets = keys.filter((k) => shown.has(k)).map((k) => ({
    dates: series[k].dates, data: series[k].values, borderColor: series[k].color, borderWidth: 2, label: series[k].label,
  }));

  return (
    <Page>
      <PageHeader
        title="US Building Permits"
        subtitle="US Census Bureau. Thousands of units, seasonally adjusted annual rate."
      />

      {loading && <StateMessage kind="loading" />}
      {error && <StateMessage kind="error">{error}</StateMessage>}
      {!loading && !error && keys.length === 0 && <StateMessage>No data available.</StateMessage>}

      {keys.length > 0 && (
        <Panel
          titleExtra={<SeriesLegend {...latestLegend(keys.map((k) => [k, series[k]]), { dp: 0, unit: "K" })} active={shown} onToggle={(k) => setActive(toggleKeepOne(shown, k))} />}
          actions={MACRO_RANGES.map((r) => (
            <Button key={r.label} variant="range-toggle" active={range === r.label} onClick={() => setRange(r.label)}>{r.label}</Button>
          ))}
        >
          <LineChart dates={null} datasets={datasets} visibleRange={rangeFrom(MACRO_RANGES.find((r) => r.label === range)?.years)} />
        </Panel>
      )}
    </Page>
  );
}
