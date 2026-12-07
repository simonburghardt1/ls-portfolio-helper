"use client";

import { useState } from "react";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import Page from "@/app/components/Page";
import PageHeader from "@/app/components/PageHeader";
import Panel from "@/app/components/Panel";
import DataTable from "@/app/components/DataTable";
import Button from "@/app/components/Button";
import InfoTip from "@/app/components/InfoTip";
import TextInput from "@/app/components/TextInput";
import { api } from "@/app/lib/api";
import { fmtDate, fmtNum, fmtPctPoints, signColor } from "@/app/lib/format";

// One row per data source. `kind` says how its status response is shaped:
//   series – { id: { label, count, latest_date | latest, fetched_at } } (several series)
//   flat   – { count, latest_date, earliest_date?, latest_value?, fetched_at? }
//   cot    – { contract: { label, latest_date } }
//   cpi    – { count, total_series, latest_date, fetched_at }
const SOURCES = [
  {
    key: "consumer-confidence", label: "Consumer Confidence", kind: "series",
    info: "FRED (UMCSENT history) plus the UoM website scrape for the latest UMCSENT, ICC and ICE. FRED often lags 1–2 months; the scrape fills the gap.",
    status: "/api/consumer-confidence/status", refresh: "/api/consumer-confidence/refresh",
  },
  {
    key: "building-permits", label: "US Building Permits", kind: "series",
    info: "PERMIT, HOUST and COMPUTSA from FRED.",
    status: "/api/building-permits/status", refresh: "/api/building-permits/refresh",
  },
  {
    key: "nfib", label: "NFIB Optimism", kind: "flat",
    info: "NFIB Small Business Optimism Index and its 10 components from the NFIB API.",
    status: "/api/nfib/status", refresh: "/api/nfib/refresh",
  },
  {
    key: "market-regime", label: "Market Regime", kind: "flat",
    info: "Daily regime model from SPY, RSP, ^VIX, HYG and LQD (yfinance). Refreshes daily at 22:00 UTC. Full reseed re-downloads everything from 1998.",
    status: "/api/market/regime/status", refresh: "/api/market/regime/refresh",
    seed: { path: "/api/market/regime/seed", label: "Full reseed" },
  },
  {
    key: "basket-regime", label: "Basket Regime", kind: "flat",
    info: "Regime score of every Basket, stored once a day for the Basket list. Refreshes daily at 22:20 UTC, after Market Regime and Commodity Prices.",
    status: "/api/baskets/regime/status", refresh: "/api/baskets/regime/refresh",
  },
  {
    key: "cot", label: "COT Data", kind: "cot",
    info: "CFTC Commitments of Traders (Socrata API, Disaggregated and TFF reports). Weekly, published each Friday. Seed all loads the full history.",
    status: "/api/cot/status", refresh: "/api/cot/refresh",
    seed: { path: "/api/cot/seed", label: "Seed all" },
  },
  {
    key: "cpi-ppi", label: "CPI & PPI", kind: "cpi",
    info: "21 FRED series: CPI, Core CPI, PCE, Core PCE, PPI and 16 CPI subcategories. Cached for 32 days; fetch after a new monthly release.",
    status: "/api/cpi-ppi/status", refresh: "/api/cpi-ppi/refresh",
  },
];

const minOf = (xs) => xs.filter(Boolean).sort()[0] ?? null;
const maxOf = (xs) => xs.filter(Boolean).sort().at(-1) ?? null;

/** A source's status response → { rows, through, fetched, detail } for its table row. */
function summarize(src, st) {
  if (!st) return { rows: null, through: null, fetched: null, detail: null };
  if (src.kind === "series") {
    const series = Object.values(st);
    const dateOf = (s) => s.latest_date ?? s.latest;
    return {
      rows: series.reduce((n, s) => n + (s.count ?? 0), 0),
      through: minOf(series.map(dateOf)),            // the stalest series is the one to refresh
      fetched: minOf(series.map((s) => s.fetched_at)),
      detail: series.map((s) => `${s.label} ${fmtDate(dateOf(s))}`).join(" · "),
    };
  }
  if (src.kind === "cot") {
    const contracts = Object.values(st);
    const latest = maxOf(contracts.map((c) => c.latest_date));
    const behind = contracts.filter((c) => c.latest_date !== latest).map((c) => c.label);
    return {
      rows: `${contracts.length} contracts`,
      through: latest,
      fetched: null,
      detail: behind.length ? `Behind: ${behind.join(", ")}` : `All ${contracts.length} on the latest report`,
    };
  }
  if (src.kind === "cpi") {
    return { rows: `${st.count} / ${st.total_series} series`, through: st.latest_date, fetched: st.fetched_at, detail: null };
  }
  const parts = [];
  if (st.earliest_date) parts.push(`since ${fmtDate(st.earliest_date)}`);
  if (st.latest_value != null) parts.push(`latest value ${fmtNum(st.latest_value, 1)}`);
  return { rows: st.count, through: st.latest_date, fetched: st.fetched_at ?? null, detail: parts.join(" · ") || null };
}

function fmtAgo(iso) {
  if (!iso) return "—";
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export default function IndicatorsAdminPage() {
  const queryClient = useQueryClient();
  const statusQs = useQueries({
    queries: SOURCES.map((src) => ({ queryKey: ["admin-status", src.key], queryFn: () => api.get(src.status) })),
  });
  const [running, setRunning] = useState({}); // source key → label of the running action
  const [results, setResults] = useState({}); // source key → { ok, text }

  async function run(src, path, label) {
    setRunning((r) => ({ ...r, [src.key]: label }));
    setResults((r) => ({ ...r, [src.key]: null }));
    try {
      const res = await api.post(path);
      const warnings = [res?.fred_warning, res?.scrape_warning].filter(Boolean);
      setResults((r) => ({ ...r, [src.key]: { ok: true, text: warnings.length ? `Done · ${warnings.join(" · ")}` : "Done" } }));
      await queryClient.invalidateQueries({ queryKey: ["admin-status", src.key] });
    } catch (e) {
      setResults((r) => ({ ...r, [src.key]: { ok: false, text: e.message } }));
    } finally {
      setRunning((r) => ({ ...r, [src.key]: null }));
    }
  }

  const rows = SOURCES.map((src, i) => ({ src, q: statusQs[i], ...summarize(src, statusQs[i].data) }));

  return (
    <Page>
      <PageHeader title="Indicator Data Refresh" subtitle="Manually trigger a data fetch for each economic indicator." />

      <Panel flush>
        <DataTable
          inset
          rowKey={(r) => r.src.key}
          rows={rows}
          columns={[
            {
              key: "source", label: "Source",
              render: (r) => {
                const result = results[r.src.key];
                return (
                  <div style={{ whiteSpace: "normal", lineHeight: 1.5 }}>
                    <span style={{ color: "var(--text-primary)", fontWeight: 600 }}>{r.src.label}</span>{" "}
                    <InfoTip text={r.src.info} />
                    {r.q.isError && <div style={{ fontSize: 12, color: "var(--negative)" }}>Status unavailable: {r.q.error.message}</div>}
                    {r.detail && <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>{r.detail}</div>}
                    {result && <div style={{ fontSize: 12, color: result.ok ? "var(--positive)" : "var(--negative)" }}>{result.text}</div>}
                  </div>
                );
              },
            },
            { key: "rows", label: "Rows", numeric: true, width: 150, format: (v) => (v == null ? "—" : typeof v === "number" ? v.toLocaleString("en-US") : v) },
            { key: "through", label: "Data through", numeric: true, width: 120, format: (v) => fmtDate(v) },
            { key: "fetched", label: "Last fetched", numeric: true, width: 110, format: (v) => fmtAgo(v) },
            {
              key: "actions", label: "", align: "right", width: 230,
              render: (r) => {
                const busy = running[r.src.key];
                return (
                  <div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
                    {r.src.seed && (
                      <Button size="sm" disabled={!!busy} onClick={() => run(r.src, r.src.seed.path, r.src.seed.label)}>
                        {busy === r.src.seed.label ? "Running…" : r.src.seed.label}
                      </Button>
                    )}
                    <Button size="sm" variant="primary" disabled={!!busy} onClick={() => run(r.src, r.src.refresh, "Fetch")}>
                      {busy === "Fetch" ? "Fetching…" : "Fetch"}
                    </Button>
                  </div>
                );
              },
            },
          ]}
        />
      </Panel>

      <RegimeWeightCompare />
    </Page>
  );
}

// ── Market Regime: compare two weightings of the composite ──────────────────────

const COMPONENTS = [
  { key: "bmsb", label: "BMSB" },
  { key: "breadth", label: "Breadth" },
  { key: "vix", label: "VIX" },
  { key: "credit", label: "Credit" },
];
const DEFAULT_WEIGHTS = {
  a: { bmsb: "0.30", breadth: "0.28", vix: "0.17", credit: "0.25" },
  b: { bmsb: "0.35", breadth: "0.30", vix: "0.20", credit: "0.15" },
};
const REGIMES = [
  { key: "up", label: "Up", color: "var(--positive)" },
  { key: "ranging", label: "Ranging", color: "var(--caution)" },
  { key: "down", label: "Down", color: "var(--negative)" },
];
const COMPARE_INFO =
  "In-sample only: a higher average return in the up regime can be data snooping rather than real predictive power. "
  + "Prefer weightings with fewer transitions and an economic reason behind them. Weights that don't add up to 1 are normalized.";

function RegimeWeightCompare() {
  const [weights, setWeights] = useState(DEFAULT_WEIGHTS);
  const [result, setResult] = useState(null);
  const [comparing, setComparing] = useState(false);

  const setW = (cfg, key, v) => setWeights((w) => ({ ...w, [cfg]: { ...w[cfg], [key]: v } }));
  const sum = (cfg) => Object.values(weights[cfg]).reduce((s, v) => s + (parseFloat(v) || 0), 0);
  const toNum = (obj) => Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, parseFloat(v) || 0]));

  async function compare() {
    setComparing(true);
    setResult(null);
    try {
      setResult(await api.post("/api/market/regime/compare", { config_a: toNum(weights.a), config_b: toNum(weights.b) }));
    } catch (e) {
      setResult({ error: e.message });
    } finally {
      setComparing(false);
    }
  }

  const pctRet = (v) => fmtPctPoints(v, 3);

  return (
    <Panel title="Market Regime weight comparison" titleExtra={<InfoTip text={COMPARE_INFO} />}>
      <div style={{ display: "flex", gap: "var(--space-6)", flexWrap: "wrap", alignItems: "flex-end" }}>
        {["a", "b"].map((cfg) => (
          <div key={cfg} style={{ display: "flex", gap: "var(--space-2)", alignItems: "flex-end" }}>
            <span style={{ fontWeight: 600, color: "var(--text-primary)", paddingBottom: 6 }}>{cfg.toUpperCase()}</span>
            {COMPONENTS.map(({ key, label }) => (
              <TextInput
                key={key} label={label} type="number" step="0.01" min="0" max="1" width={76} mono
                value={weights[cfg][key]} onChange={(v) => setW(cfg, key, v)}
              />
            ))}
            <span style={{ fontSize: 12, paddingBottom: 7, color: Math.abs(sum(cfg) - 1) < 0.001 ? "var(--text-secondary)" : "var(--caution)" }}>
              Σ {sum(cfg).toFixed(2)}
            </span>
          </div>
        ))}
        <Button size="sm" variant="primary" disabled={comparing} onClick={compare}>{comparing ? "Comparing…" : "Compare"}</Button>
      </div>

      {result?.error && <div style={{ marginTop: "var(--space-3)", color: "var(--negative)" }}>{result.error}</div>}
      {result && !result.error && (
        <div style={{ marginTop: "var(--space-4)" }}>
          <div style={{ fontSize: 12, color: "var(--text-secondary)", marginBottom: "var(--space-2)" }}>
            {result.row_count.toLocaleString("en-US")} trading days · {fmtDate(result.date_range?.[0])} – {fmtDate(result.date_range?.[1])}
          </div>
          <DataTable
            autoWidth
            rowKey="key"
            rows={REGIMES.map((r) => ({
              ...r,
              timeA: result.config_a.pct_time[r.key], retA: result.config_a.avg_daily_return_pct[r.key],
              timeB: result.config_b.pct_time[r.key], retB: result.config_b.avg_daily_return_pct[r.key],
            }))}
            footerRows={[{ key: "transitions", label: "Transitions", timeA: result.config_a.transitions, timeB: result.config_b.transitions }]}
            columns={[
              { key: "label", label: "Regime", color: (v, r) => r.color },
              { key: "timeA", label: "Time A", numeric: true, format: (v, r) => (r.key === "transitions" ? String(v) : `${v}%`) },
              { key: "retA", label: "Avg daily return A", numeric: true, format: (v) => (v == null ? "" : pctRet(v)), color: signColor },
              { key: "timeB", label: "Time B", numeric: true, divider: true, format: (v, r) => (r.key === "transitions" ? String(v) : `${v}%`) },
              { key: "retB", label: "Avg daily return B", numeric: true, format: (v) => (v == null ? "" : pctRet(v)), color: signColor },
            ]}
          />
        </div>
      )}
    </Panel>
  );
}
