"use client";

import { useEffect, useRef, useState } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import Link from "next/link";
import LineChart from "@/app/components/LineChart";
import Page from "@/app/components/Page";
import PageHeader from "@/app/components/PageHeader";
import Panel from "@/app/components/Panel";
import Tabs from "@/app/components/Tabs";
import Button from "@/app/components/Button";
import Select from "@/app/components/Select";
import Chip from "@/app/components/Chip";
import InfoTip from "@/app/components/InfoTip";
import DataTable from "@/app/components/DataTable";
import StateMessage from "@/app/components/StateMessage";
import SeriesLegend from "@/app/components/SeriesLegend";
import { toggleKeepOne } from "@/app/components/SeriesCards";
import { api } from "@/app/lib/api";
import { heatColor } from "@/app/lib/heat";
import { useWheelScrollsSideways } from "@/app/lib/useWheelScrollsSideways";
import { latestLegend } from "@/app/lib/macro";
import IsmMarketView from "./IsmMarketView";
import IsmGdpView from "./IsmGdpView";
import { MONTHS, fmtMonth } from "@/app/lib/format";

/**
 * ISM Manufacturing and ISM Services share this page; `config` holds what differs:
 *   kind          "manufacturing" | "services" (API path segment)
 *   title, subtitle
 *   colors        { component → line colour }
 *   defaultActive components shown in the time-series chart at first
 *   invertedCol   component where a reading below 50 is the bullish one (heatmap colours it mirrored)
 *   invertedNote  legend note for that column
 *   name          "ISM" / "ISM Services" (empty-state copy)
 *   adminHref     admin import page
 */


const RANGES = [
  { label: "2Y",  years: 2 },
  { label: "5Y",  years: 5 },
  { label: "10Y", years: 10 },
  { label: "All", years: null },
];


function rangeFrom(years) {
  if (!years) return null;
  const from = new Date();
  from.setFullYear(from.getFullYear() - years);
  return { from: from.toISOString().slice(0, 10), to: new Date().toISOString().slice(0, 10) };
}

const EMPTY_RANKINGS = { dates: [], industries: [], scores: {} };

/** Query options for one component's industry rankings; a failed request counts as no data. */
function rankingsQuery(kind, component, enabled) {
  return {
    queryKey: ["ism", kind, "rankings", component],
    queryFn: () => api.get(`/api/ism/${kind}/rankings?component=${component}`).catch(() => EMPTY_RANKINGS),
    enabled,
  };
}

export default function IsmDashboard({ config }) {
  const { kind } = config;
  const base = `/api/ism/${kind}`;

  const [active, setActive]   = useState(() => new Set(config.defaultActive));
  const [range, setRange]     = useState("5Y");
  const [tab, setTab]         = useState("chart");

  const seriesQ = useQuery({ queryKey: ["ism", kind, "series"], queryFn: () => api.get(`${base}/series`) });
  const series  = seriesQ.data?.series ?? null;
  const labels  = seriesQ.data?.labels ?? {};
  const loading = seriesQ.isPending;
  const error   = seriesQ.error?.message ?? null;

  const components = series ? Object.keys(series) : Object.keys(config.colors);

  // Rankings: component → API response, loaded on the first visit of the tab. A component whose
  // rankings fail shows as empty rather than failing the tab.
  const rankingQs = useQueries({
    queries: components.map((col) => rankingsQuery(kind, col, tab === "rankings")),
  });
  const allRankings = rankingQs.every((q) => q.isSuccess)
    ? Object.fromEntries(components.map((col, i) => [col, rankingQs[i].data]))
    : null;

  if (loading) return <Page><StateMessage kind="loading" /></Page>;
  if (error)   return <Page><StateMessage kind="error">{error}</StateMessage></Page>;

  const hasData = series && Object.values(series).some((s) => s.dates.length > 0);
  const seriesOf = (col) => ({ ...series[col], label: labels[col] ?? col, color: config.colors[col] });

  const datasets = components
    .filter((col) => active.has(col) && series[col]?.dates?.length)
    .map((col) => ({
      dates: series[col].dates, data: series[col].values, borderColor: config.colors[col],
      borderWidth: col === "pmi" ? 2.5 : 1.5, label: labels[col] ?? col,
    }));

  return (
    <Page>
      <PageHeader title={config.title} subtitle={config.subtitle} />

      {!hasData ? (
        <StateMessage>
          No {config.name} data imported yet. Load historical reports under{" "}
          <Link href={config.adminHref} style={{ color: "var(--text-primary)" }}>Admin → {config.name} Data Import</Link>.
        </StateMessage>
      ) : (
        <>
          <Tabs
            tabs={[
              { key: "chart",    label: "Time Series" },
              { key: "heatmap",  label: "Heatmap" },
              { key: "rankings", label: "Sector Rankings" },
              { key: "comments", label: "Industry Comments" },
              { key: "report",   label: "Full Report" },
              { key: "market",   label: "ISM vs Market" },
              { key: "gdp",      label: "ISM vs GDP" },
            ]}
            active={tab}
            onChange={setTab}
          />

          {tab === "chart" && (
            <Panel
              titleExtra={
                <SeriesLegend
                  {...latestLegend(components.filter((c) => series[c]?.dates?.length).map((c) => [c, seriesOf(c)]), { dp: 1 })}
                  active={active}
                  onToggle={(k) => setActive((p) => toggleKeepOne(p, k))}
                />
              }
              actions={RANGES.map((r) => (
                <Button key={r.label} variant="range-toggle" active={range === r.label} onClick={() => setRange(r.label)}>{r.label}</Button>
              ))}
            >
              <LineChart dates={null} datasets={datasets} visibleRange={rangeFrom(RANGES.find((r) => r.label === range)?.years)} referenceLine={50} />
            </Panel>
          )}

          {tab === "heatmap" && <HeatmapView series={series} labels={labels} components={components} config={config} />}

          {tab === "rankings" && (
            allRankings === null
              ? <StateMessage kind="loading" />
              : <RankingsView allRankings={allRankings} labels={labels} components={components} />
          )}

          {tab === "market" && <IsmMarketView kind={kind} />}

          {tab === "gdp" && <IsmGdpView kind={kind} />}

          {tab === "comments" && <IndustryCommentsView base={base} kind={kind} />}

          {tab === "report" && <FullReportView base={base} kind={kind} />}
        </>
      )}
    </Page>
  );
}

// ── Heatmap (months = rows, components = columns) ──────────────────────────────

// Same heat scale as every other heatmap in the app (lib/heat.js): green above the 50 line,
// red below, stronger the further from it; full colour 10 points away.
const PMI_HEAT_CAP = 10;

function HeatmapView({ series, labels, components, config }) {
  const months = [...new Set(Object.values(series).flatMap((s) => s.dates))].sort((a, b) => (a > b ? -1 : 1));
  const lookup = Object.fromEntries(
    Object.entries(series).map(([col, s]) => [col, Object.fromEntries(s.dates.map((d, i) => [d, s.values[i]]))]),
  );
  const rows = months.map((month) => ({ month, ...Object.fromEntries(components.map((c) => [c, lookup[c]?.[month] ?? null])) }));
  const info =
    "Each cell is a component's reading for the month: green above 50 (expanding), red below (contracting), "
    + `stronger the further from 50.${config.invertedCol ? ` ${config.invertedNote}.` : ""}`;

  return (
    <Panel flush title="Components by month" titleExtra={<InfoTip text={info} />}>
      <DataTable
        dense
        stickyHeader
        stickyFirstColumn
        maxHeight={720}
        rowKey="month"
        rows={rows}
        columns={[
          { key: "month", label: "Month", width: 84, format: (v) => fmtMonth(v), color: () => "var(--text-secondary)" },
          ...components.map((col) => ({
            key: col,
            label: <span style={{ whiteSpace: "normal", display: "block", lineHeight: 1.25 }}>{labels[col] ?? col}</span>,
            numeric: true,
            width: 84,
            format: (v) => (v == null ? "" : v.toFixed(1)),
            cellStyle: (v) => {
              if (v == null) return {};
              const distance = col === config.invertedCol ? 50 - v : v - 50;
              return { background: heatColor(distance, PMI_HEAT_CAP) };
            },
          })),
        ]}
      />
    </Panel>
  );
}

// ── Sector Rankings (one heatmap per component: industries × months) ───────────

const RANKINGS_INFO =
  "Score = an industry's rank in that month's growth list (positive, green) or contraction list (negative, red); "
  + "the further up the list, the stronger the colour. Industries not mentioned = 0. "
  + "Click an industry to outline it in every table; click a month to sort that table by it.";
const RANK_HEAT_CAP = 10;
// Outline colours for highlighted industries — no green/red/lime, which would vanish on the heat cells
const HIGHLIGHT_COLORS = ["--chart-1", "--chart-6", "--chart-3", "--chart-8", "--chart-4", "--chart-7", "--chart-10", "--chart-11"]
  .map((t) => `var(${t})`);

const monthHead = (d) => (
  <span style={{ display: "flex", flexDirection: "column", alignItems: "center", lineHeight: "12px" }}>
    <span>{MONTHS[Number(d.slice(5, 7)) - 1]}</span>
    <span style={{ color: "var(--text-disabled)" }}>{d.slice(0, 4)}</span>
  </span>
);

/** Month columns of a rankings table: score text on the shared heat scale. */
function monthColumns(dates, { sortable = false, outlineOf } = {}) {
  return dates.map((d, j) => ({
    key: d,
    align: "center",
    width: 38,
    label: monthHead(d),
    title: fmtMonth(d),
    sortable,
    format: (v) => String(v ?? 0),
    color: (v) => (v ? "var(--text-primary)" : "var(--text-disabled)"),
    cellStyle: (v, row) => ({
      background: heatColor(v ?? 0, RANK_HEAT_CAP),
      fontSize: 11,
      ...(outlineOf ? outlineOf(row, j === dates.length - 1) : null),
    }),
  }));
}

function RankingsView({ allRankings, labels, components }) {
  const [sortLatest, setSortLatest] = useState(false);
  const [highlighted, setHighlighted] = useState([]);   // industries, in the order they were picked
  const [industry, setIndustry] = useState("");         // "" = all industries

  const shown = components.filter((col) => allRankings[col]?.dates?.length > 0);
  const allIndustries = [...new Set(shown.flatMap((col) => allRankings[col].industries))].sort();
  if (!shown.length) return <StateMessage>No rankings data yet. Re-import the ISM reports to fill the sector rankings.</StateMessage>;

  const colorOf = (ind) => {
    const i = highlighted.indexOf(ind);
    return i < 0 ? null : HIGHLIGHT_COLORS[i % HIGHLIGHT_COLORS.length];
  };
  const toggle = (ind) => setHighlighted((h) => (h.includes(ind) ? h.filter((x) => x !== ind) : [...h, ind]));

  return (
    <>
      <div style={{ display: "flex", alignItems: "flex-end", gap: "var(--space-3)", flexWrap: "wrap", marginBottom: "var(--space-4)" }}>
        <Select
          label="Industry" value={industry} onChange={setIndustry} width={300}
          options={[{ value: "", label: "All industries" }, ...allIndustries.map((i) => ({ value: i, label: i }))]}
        />
        {!industry && (
          <Button variant="range-toggle" active={sortLatest} onClick={() => setSortLatest((v) => !v)}>Sort by latest month</Button>
        )}
        {!industry && highlighted.map((ind) => (
          <Chip key={ind} color={colorOf(ind)} onRemove={() => toggle(ind)}>{ind}</Chip>
        ))}
        {!industry && highlighted.length > 1 && (
          <button type="button" onClick={() => setHighlighted([])}
            style={{ background: "none", border: "none", padding: 0, cursor: "pointer", fontSize: 12, color: "var(--text-secondary)", textDecoration: "underline" }}>
            Clear
          </button>
        )}
      </div>

      {industry
        ? <IndustryRankings industry={industry} allRankings={allRankings} labels={labels} components={shown} />
        : shown.map((col, i) => (
          <Panel key={col} flush title={labels[col] ?? col} titleExtra={i === 0 && <InfoTip text={RANKINGS_INFO} />}>
            <ComponentRankHeatmap data={allRankings[col]} sortLatest={sortLatest} colorOf={colorOf} onToggle={toggle} />
          </Panel>
        ))}
    </>
  );
}

/** A horizontally scrolling table that opens at its right (newest) end, and whose months the
 *  mouse wheel moves through while the pointer is over it (useWheelScrollsSideways). */
function useScrollToNewest(deps) {
  const boxRef = useRef(null);
  useEffect(() => {
    const scroller = boxRef.current?.firstElementChild;
    if (scroller) scroller.scrollLeft = scroller.scrollWidth;
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  useWheelScrollsSideways(() => boxRef.current?.firstElementChild ?? null, deps);
  return boxRef;
}

function ComponentRankHeatmap({ data, sortLatest, colorOf, onToggle }) {
  const { dates, industries, scores } = data;
  const boxRef = useScrollToNewest([dates]);
  if (!industries.length) return <StateMessage>No industry data for this component.</StateMessage>;

  const latest = (ind) => scores[ind]?.[dates.length - 1] ?? 0;
  const order = sortLatest
    ? [...industries].sort((a, b) => latest(b) - latest(a) || a.localeCompare(b))
    : industries;
  const rows = order.map((ind) => ({ industry: ind, ...Object.fromEntries(dates.map((d, j) => [d, scores[ind]?.[j] ?? 0])) }));

  // Outline of a highlighted row: top and bottom on every cell, the ends closed on the first/last cell
  const outlineOf = (row, isLast) => {
    const c = colorOf(row.industry);
    if (!c) return null;
    return { boxShadow: `inset 0 2px 0 ${c}, inset 0 -2px 0 ${c}${isLast ? `, inset -2px 0 0 ${c}` : ""}` };
  };

  return (
    <div ref={boxRef}>
      <DataTable
        dense
        stickyFirstColumn
        rowKey="industry"
        rows={rows}
        onRowClick={(r) => onToggle(r.industry)}
        isRowSelected={(r) => !!colorOf(r.industry)}
        columns={[
          {
            key: "industry", label: "Industry", width: 220,
            cellStyle: (_, r) => {
              const c = colorOf(r.industry);
              return c ? { boxShadow: `inset 0 2px 0 ${c}, inset 0 -2px 0 ${c}, inset 2px 0 0 ${c}` } : {};
            },
            render: (r) => (
              <span title={r.industry} style={{
                display: "block", maxWidth: 210, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
                color: colorOf(r.industry) ?? "var(--text-secondary)", fontWeight: colorOf(r.industry) ? 600 : 400,
              }}>
                {r.industry}
              </span>
            ),
          },
          ...monthColumns(dates, { sortable: true, outlineOf }),
        ]}
      />
    </div>
  );
}

/** One industry across all components: one row per component, one column per month. */
function IndustryRankings({ industry, allRankings, labels, components }) {
  const months = [...new Set(components.flatMap((col) => allRankings[col].dates))].sort();
  const boxRef = useScrollToNewest([industry, months.length]);
  const rows = components.map((col) => {
    const { dates, scores } = allRankings[col];
    const byMonth = Object.fromEntries(dates.map((d, j) => [d, scores[industry]?.[j] ?? 0]));
    return { component: col, ...Object.fromEntries(months.map((m) => [m, byMonth[m] ?? null])) };
  });

  return (
    <Panel flush title={industry} titleExtra={<InfoTip text={RANKINGS_INFO} />}>
      <div ref={boxRef}>
        <DataTable
          dense
          stickyFirstColumn
          rowKey="component"
          rows={rows}
          columns={[
            { key: "component", label: "Component", width: 200, format: (v) => labels[v] ?? v, color: () => "var(--text-secondary)" },
            ...monthColumns(months),
          ]}
        />
      </div>
    </Panel>
  );
}

// ── Industry Comments Tab ──────────────────────────────────────────────────────

function IndustryCommentsView({ base, kind }) {
  const [picked, setIndustry] = useState(null);

  // Industry list from the PMI rankings (same cache entry as the Rankings tab)
  const pmiQ = useQuery(rankingsQuery(kind, "pmi", true));
  const industries = pmiQ.data ? [...(pmiQ.data.industries || [])].sort() : null;
  const industry = picked ?? industries?.[0] ?? null;

  const historyQ = useQuery({
    queryKey: ["ism", kind, "industry-history", industry],
    queryFn: () => api.get(`${base}/industry-history?industry=${encodeURIComponent(industry)}&component=pmi`).catch(() => ({ rows: [] })),
    enabled: Boolean(industry),
  });
  const history = { rows: historyQ.data?.rows ?? [] };

  if (industries === null) return <StateMessage kind="loading" />;
  if (industries.length === 0) return <StateMessage>No rankings data yet. Fetch the latest ISM report on the admin page first.</StateMessage>;

  const loadingRows = historyQ.isPending;

  return (
    <Panel
      flush
      actions={<Select ariaLabel="Industry" width={320} value={industry} onChange={setIndustry} options={industries.map((i) => ({ value: i, label: i }))} />}
      title="Respondent comments"
    >
      {loadingRows ? <StateMessage kind="loading" /> : (
        <DataTable
          inset
          rows={history.rows}
          rowKey="date"
          empty="No data for this industry."
          columns={[
            { key: "date", label: "Month", width: 90, format: fmtMonth, color: () => "var(--text-secondary)" },
            {
              key: "score", label: "PMI rank", width: 170,
              render: (r) => r.score > 0 ? <span style={{ color: "var(--positive)" }}>Growing · {r.score}/{r.total_growing}</span>
                : r.score < 0 ? <span style={{ color: "var(--negative)" }}>Contracting · {Math.abs(r.score)}/{r.total_contracting}</span>
                : <span style={{ color: "var(--text-disabled)" }}>—</span>,
            },
            {
              key: "comment", label: "Comment",
              render: (r) => (
                <div style={{ whiteSpace: "normal", lineHeight: 1.5, color: r.comment ? "var(--text-primary)" : "var(--text-disabled)" }}>
                  {r.comment ? `"${r.comment}"` : "—"}
                </div>
              ),
            },
          ]}
        />
      )}
    </Panel>
  );
}

// ── Full Report Tab ────────────────────────────────────────────────────────────

function FullReportView({ base, kind }) {
  const [picked, setSelected] = useState(null);

  const datesQ = useQuery({ queryKey: ["ism", kind, "reports"], queryFn: () => api.get(`${base}/reports`) });
  const dates = datesQ.data ? datesQ.data.dates || [] : null;
  const selected = picked ?? dates?.[0] ?? null; // newest first
  const error = datesQ.error?.message ?? null;

  const reportQ = useQuery({
    queryKey: ["ism", kind, "report", selected],
    queryFn: () => api.get(`${base}/reports/${selected}`),
    enabled: Boolean(selected),
  });

  if (error) return <StateMessage kind="error">{error}</StateMessage>;
  if (dates === null) return <StateMessage kind="loading" />;
  if (dates.length === 0) return <StateMessage>No full reports stored yet. Import ISM reports on the admin page first.</StateMessage>;

  // { date, html, source_url } or { date, error }; null while loading
  const current = reportQ.isPending ? null
    : reportQ.error ? { date: selected, error: reportQ.error.message }
    : { ...reportQ.data, date: selected };

  return (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 20, flexWrap: "wrap" }}>
        <Select ariaLabel="Report month" value={selected} onChange={setSelected} options={dates.map((d) => ({ value: d, label: fmtMonth(d) }))} />
        {current?.source_url && (
          <a href={current.source_url} target="_blank" rel="noopener noreferrer" style={{ fontSize: 12, color: "var(--text-secondary)" }}>
            Open on PRNewswire ↗
          </a>
        )}
      </div>

      {!current && <StateMessage kind="loading" />}
      {current?.error && <StateMessage kind="error">Could not load the report: {current.error}</StateMessage>}

      {current?.html && (
        <>
          <style>{`
            .ism-full-report { max-width: 920px; overflow-x: auto; font-size: 14px; line-height: 1.6; color: var(--text-primary); }
            .ism-full-report p { margin: 0 0 12px; }
            .ism-full-report ul, .ism-full-report ol { margin: 0 0 12px; padding-left: 22px; }
            .ism-full-report table { border-collapse: collapse; margin: 8px 0 20px; font-size: 12px; width: 100%; }
            .ism-full-report td, .ism-full-report th { border: 1px solid var(--border); padding: 4px 8px; vertical-align: top; }
            .ism-full-report tr:first-child td { color: var(--text-secondary); }
          `}</style>
          {/* report.html is whitelist-sanitized server-side (ism_scraper._extract_report_html) */}
          <div className="ism-full-report" dangerouslySetInnerHTML={{ __html: current.html }} />
        </>
      )}
    </>
  );
}
