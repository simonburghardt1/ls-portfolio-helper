"use client";

import { useMemo, useState } from "react";
import { fmtDate, fmtPct, signColor } from "@/app/lib/format";
import Panel from "@/app/components/Panel";
import InfoTip from "@/app/components/InfoTip";
import LineChart from "@/app/components/LineChart";
import DataTable from "@/app/components/DataTable";
import DistributionHistogram from "@/app/components/DistributionHistogram";
import DistributionStats from "@/app/components/DistributionStats";
import StateMessage from "@/app/components/StateMessage";
import Button from "@/app/components/Button";

// Shared by the return-distribution pages (windows match the backend's WINDOW_WEEKS/WINDOW_DAYS)
export const PERIODS = [
  { key: "1y", label: "1Y", days: 365 },
  { key: "3y", label: "3Y", days: 1095 },
  { key: "5y", label: "5Y", days: 1825 },
  { key: "max", label: "Max", days: null },
];

export const FREQS = [
  { key: "daily", label: "Daily", unit: "day", atr: "14D" },
  { key: "weekly", label: "Weekly", unit: "week", atr: "14W" },
];

/** Daily/Weekly and period toggles, for a panel's actions. */
export function FreqPeriodControls({ freq, onFreq, period, onPeriod }) {
  return (
    <div style={{ display: "flex", gap: "var(--space-4)" }}>
      <div style={{ display: "flex", gap: 4 }}>
        {FREQS.map((x) => (
          <Button key={x.key} variant="range-toggle" active={freq === x.key} onClick={() => onFreq(x.key)}>{x.label}</Button>
        ))}
      </div>
      <div style={{ display: "flex", gap: 4 }}>
        {PERIODS.map((p) => (
          <Button key={p.key} variant="range-toggle" active={period === p.key} onClick={() => onPeriod(p.key)}>{p.label}</Button>
        ))}
      </div>
    </div>
  );
}

const fmtR = (v) => fmtPct(v, 2);

/**
 * Return histogram + statistics, the price chart marking the periods of a clicked bin and,
 * optionally, the returns as a table (filtered to the clicked bin). Fed by the shape of
 * /api/volatility/distribution ({ prices, returns }).
 *
 * Props:
 *   data:        { prices: {dates, values}, returns: {dates, values} }
 *   freqLabel:   "Daily" / "Weekly"; unit: "day" / "week"
 *   periodLabel: "1Y", …
 *   controls:    node for the histogram panel's actions (frequency + period buttons)
 *   priceLabel:  series label for the price chart
 *   priceTitle:  price panel title (default "Price")
 *   showTable:   add the returns table
 *
 * Remount it (key) when the asset, period or frequency changes — the bin selection resets.
 */
export default function ReturnDistribution({ data, freqLabel, unit, periodLabel, controls, priceLabel, priceTitle = "Price", showTable = false }) {
  const [selectedBin, setSelectedBin] = useState(null);
  const markers = useMemo(
    () => (selectedBin?.dates ?? []).map((d) => ({ time: d, position: "inBar", color: "var(--caution)", shape: "circle" })),
    [selectedBin],
  );

  const values = data.returns?.values ?? [];
  const dates = data.returns?.dates;
  const latest = values.at(-1);

  const tableRows = showTable ? returnRows(data, selectedBin) : [];

  const markedLabel = selectedBin && (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 12, color: "var(--caution)" }}>
      {selectedBin.count} {unit}{selectedBin.count === 1 ? "" : "s"} marked
      <button
        type="button"
        onClick={() => setSelectedBin(null)}
        style={{ background: "none", border: "none", padding: 0, cursor: "pointer", fontSize: 12, color: "var(--text-secondary)" }}
      >
        Clear
      </button>
    </span>
  );

  return (
    <>
      <Panel
        title={`${freqLabel} returns, ${periodLabel}`}
        titleExtra={<InfoTip text={`Click a bar to mark its ${unit}s in the price chart${showTable ? " and filter the table" : ""} below.`} />}
        actions={controls}
      >
        {values.length < 3 ? (
          <StateMessage>Not enough return history for this timeframe.</StateMessage>
        ) : (
          <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) 300px", gap: "var(--space-6)" }}>
            <DistributionHistogram
              values={values}
              dates={dates}
              format={(v) => `${(v * 100).toFixed(0)}%`}
              marker={latest != null ? { value: latest, label: `Latest ${fmtPct(latest, 1)}` } : undefined}
              selected={selectedBin}
              onSelect={setSelectedBin}
              height={380}
            />
            <DistributionStats values={values} dates={dates} format={fmtR} periodLabel={unit} />
          </div>
        )}
      </Panel>

      {data.prices?.dates?.length > 0 && (
        <Panel title={priceTitle} titleExtra={markedLabel}>
          <LineChart
            dates={data.prices.dates}
            datasets={[{ dates: data.prices.dates, data: data.prices.values, borderColor: "var(--chart-1)", borderWidth: 1.5, label: priceLabel }]}
            markers={markers}
            height={300}
          />
        </Panel>
      )}

      {showTable && tableRows.length > 0 && (
        <Panel title={`${freqLabel} returns`} titleExtra={markedLabel} flush>
          <DataTable
            inset
            stickyHeader
            maxHeight={440}
            rowKey="date"
            rows={tableRows}
            columns={[
              { key: "date", label: unit === "week" ? "Week ending" : "Date", format: fmtDate },
              { key: "value", label: "Value", numeric: true, format: (v) => (v == null ? "—" : v.toFixed(2)) },
              { key: "ret", label: "Return", numeric: true, format: fmtR, color: signColor },
              { key: "cum", label: `Cumulative, ${periodLabel}`, numeric: true, format: fmtR, color: signColor },
            ]}
          />
        </Panel>
      )}
    </>
  );
}

/** The returns newest first with the value and the cumulative return since the window start;
 *  only a selected bin's periods when one is selected. */
function returnRows(data, selectedBin) {
  const dates = data.returns?.dates ?? [];
  const rets = data.returns?.values ?? [];
  const pDates = data.prices?.dates ?? [];
  const pValues = data.prices?.values ?? [];
  const valueAt = new Map(pDates.map((d, i) => [d, pValues[i]]));
  // Value before the first return of the window (the price series starts at that return's date)
  const base = pValues[0] != null && rets[0] != null ? pValues[0] / (1 + rets[0]) : null;
  const marked = selectedBin ? new Set(selectedBin.dates) : null;
  const rows = [];
  for (let i = dates.length - 1; i >= 0; i--) {
    if (marked && !marked.has(dates[i])) continue;
    const v = valueAt.get(dates[i]);
    rows.push({ date: dates[i], value: v, ret: rets[i], cum: v != null && base ? v / base - 1 : null });
  }
  return rows;
}
