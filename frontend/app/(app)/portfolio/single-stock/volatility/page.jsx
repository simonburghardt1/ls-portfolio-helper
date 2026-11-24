"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/app/lib/api";
import { fmtPct } from "@/app/lib/format";
import Page from "@/app/components/Page";
import PageHeader from "@/app/components/PageHeader";
import Panel from "@/app/components/Panel";
import Tabs from "@/app/components/Tabs";
import InfoTip from "@/app/components/InfoTip";
import LineChart from "@/app/components/LineChart";
import { StatSection, StatRow } from "@/app/components/DistributionStats";
import ReturnDistribution, { PERIODS, FREQS, FreqPeriodControls } from "@/app/components/ReturnDistribution";
import AssetSelector from "@/app/components/AssetSelector";
import StateMessage from "@/app/components/StateMessage";

const TABS = [
  { key: "distribution", label: "Return Distribution" },
  { key: "atr", label: "Average True Range" },
];

const STOP_MULTIPLES = [1, 1.5, 2, 3];

const atrAxis = (v) => `${v.toFixed(1)}%`;
const fmtPrice = (v) => (v == null ? "—" : v.toFixed(2));
const ordinal = (n) => `${n}${["th", "st", "nd", "rd"][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10 < 4 ? n % 10 : 0] ?? "th"}`;

export default function VolatilityPage() {
  const [asset, setAsset] = useState({ type: "stock", id: "AAPL", label: "AAPL" });
  const [tab, setTab] = useState("distribution");
  const [period, setPeriod] = useState("1y");
  const [freq, setFreq] = useState("daily");
  const f = FREQS.find((x) => x.key === freq);

  const { data: baskets } = useQuery({ queryKey: ["baskets"], queryFn: () => api.get("/api/baskets") });
  const ready = Boolean(asset.id);
  const q = `asset_type=${asset.type}&asset_id=${encodeURIComponent(asset.id)}&freq=${freq}`;

  const dist = useQuery({
    queryKey: ["volatility-distribution", asset.type, asset.id, period, freq],
    queryFn: () => api.get(`/api/volatility/distribution?${q}&window=${period}`),
    enabled: ready && tab === "distribution",
    placeholderData: (prev) => prev,
  });

  const atr = useQuery({
    queryKey: ["volatility-atr", asset.type, asset.id, freq],
    queryFn: () => api.get(`/api/volatility/atr?${q}`),
    enabled: ready && tab === "atr",
    placeholderData: (prev) => prev,
  });

  const controls = <FreqPeriodControls freq={freq} onFreq={setFreq} period={period} onPeriod={setPeriod} />;

  return (
    <Page>
      <PageHeader
        title={`${asset.label && asset.label !== "—" ? `${asset.label} ` : ""}Realized Vol`}
        actions={<AssetSelector label="Asset" baskets={baskets ?? []} selection={asset} onChange={setAsset} />}
      />
      <Tabs tabs={TABS} active={tab} onChange={setTab} />

      {tab === "distribution" && (
        <DistributionTab key={`${asset.type}:${asset.id}:${period}:${freq}`} query={dist} f={f} period={period} asset={asset} controls={controls} />
      )}
      {tab === "atr" && <AtrTab query={atr} f={f} period={period} asset={asset} controls={controls} />}
    </Page>
  );
}

/** Histogram + statistics and the price chart marking the periods of a clicked bin. */
function DistributionTab({ query, f, period, asset, controls }) {
  const { data, isLoading, isError } = query;
  if (isError) return <StateMessage kind="error">Could not load the return distribution.</StateMessage>;
  if (isLoading || !data) return <StateMessage kind="loading" />;
  return (
    <ReturnDistribution
      data={data}
      freqLabel={f.label}
      unit={f.unit}
      periodLabel={PERIODS.find((p) => p.key === period).label}
      controls={controls}
      priceLabel={asset.label}
    />
  );
}

/** ATR % over time (price above it for single tickers), where today sits in its range, stop distances. */
function AtrTab({ query, f, period, asset, controls }) {
  const { data, isLoading, isError } = query;

  const view = useMemo(() => {
    if (!data?.dates?.length) return null;
    const sel = PERIODS.find((p) => p.key === period);
    let start = 0;
    if (sel?.days) {
      const from = new Date(data.dates.at(-1));
      from.setDate(from.getDate() - sel.days);
      start = Math.max(0, data.dates.findIndex((d) => d >= from.toISOString().slice(0, 10)));
    }
    const dates = data.dates.slice(start);
    const atr = data.values.slice(start);
    const closes = data.closes?.slice(start) ?? null;

    const valid = atr.filter((v) => v != null);
    const sorted = [...valid].sort((a, b) => a - b);
    const current = data.values.at(-1);
    const lastClose = closes?.filter((v) => v != null).at(-1) ?? null;
    const minIdx = atr.indexOf(sorted[0]), maxIdx = atr.indexOf(sorted.at(-1));
    return {
      dates, atr, closes, current, lastClose,
      median: sorted.length ? sorted[Math.floor((sorted.length - 1) / 2)] : null,
      rank: current != null && sorted.length ? Math.round((sorted.filter((v) => v <= current).length / sorted.length) * 100) : null,
      min: { value: sorted[0], date: dates[minIdx] },
      max: { value: sorted.at(-1), date: dates[maxIdx] },
    };
  }, [data, period]);

  const charts = useMemo(() => {
    if (!view) return null;
    return {
      atr: [{
        dates: view.dates, data: view.atr.map((v) => (v == null ? null : v * 100)),
        label: `ATR ${f.atr} %`, borderColor: "var(--chart-3)", borderWidth: 1.5,
      }],
      price: view.closes && [{ dates: view.dates, data: view.closes, label: asset.label, borderColor: "var(--chart-1)", borderWidth: 1.5 }],
    };
  }, [view, f.atr, asset.label]);

  if (isError) return <StateMessage kind="error">Could not load ATR data.</StateMessage>;
  if (isLoading || !data) return <StateMessage kind="loading" />;
  if (!view) return <StateMessage>Not enough OHLC history to compute ATR for this asset.</StateMessage>;

  const pct = (v) => (v == null ? "—" : fmtPct(v, 2, { sign: false }));
  const atrPrice = view.current != null && view.lastClose != null ? view.current * view.lastClose : null;

  return (
    <Panel
      title={`Average true range ${f.atr}, % of price`}
      titleExtra={<InfoTip text={`Mean of the last 14 ${f.unit}ly true ranges (high–low, including gaps from the previous close), divided by the close. Baskets use the weighted ATR % of their holdings.`} />}
      actions={controls}
    >
      <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) 300px", gap: "var(--space-6)" }}>
        <div style={{ minWidth: 0 }}>
          <LineChart
            dates={view.dates}
            datasets={charts.atr}
            referenceLine={view.median != null ? view.median * 100 : undefined}
            priceFormatter={atrAxis}
            height={charts.price ? 240 : 380}
          />
          {charts.price && (
            <div style={{ marginTop: "var(--space-4)" }}>
              <LineChart dates={view.dates} datasets={charts.price} height={240} />
            </div>
          )}
        </div>
        <div style={{ fontSize: 12.5, fontVariantNumeric: "tabular-nums" }}>
          <StatSection title={`ATR ${f.atr}`}>
            <StatRow label="Latest" value={pct(view.current)} />
            {atrPrice != null && <StatRow label="In price" value={fmtPrice(atrPrice)} />}
            <StatRow label="Percentile in period" value={view.rank == null ? "—" : ordinal(view.rank)} />
            <StatRow label="Median (dashed)" value={pct(view.median)} />
            <StatRow label="Low" value={`${pct(view.min.value)} · ${view.min.date ?? ""}`} />
            <StatRow label="High" value={`${pct(view.max.value)} · ${view.max.date ?? ""}`} />
          </StatSection>
          {atrPrice != null && (
            <StatSection title="Stop distance" extra={`below ${fmtPrice(view.lastClose)}`}>
              {STOP_MULTIPLES.map((m) => (
                <StatRow
                  key={m}
                  label={`${m}× ATR`}
                  value={`${fmtPrice(view.lastClose - m * atrPrice)} · ${fmtPct(-m * view.current, 1)}`}
                />
              ))}
            </StatSection>
          )}
        </div>
      </div>
    </Panel>
  );
}
