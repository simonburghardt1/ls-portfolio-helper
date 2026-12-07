"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/app/lib/api";
import { fmtPct, signColor } from "@/app/lib/format";
import { heatColor, heatCap } from "@/app/lib/heat";
import { useElementWidth } from "@/app/lib/hooks";
import Panel from "@/app/components/Panel";
import Button from "@/app/components/Button";
import Select from "@/app/components/Select";
import InfoTip from "@/app/components/InfoTip";
import DataTable from "@/app/components/DataTable";
import LineChart from "@/app/components/LineChart";
import RankingGrid, { PeriodHead } from "@/app/components/RankingGrid";
import StateMessage from "@/app/components/StateMessage";
import { useContextMenu } from "@/app/components/ContextMenu";

// ── Constants ──────────────────────────────────────────────────────────────────

const N = 18; // industries per report; ranks run 1 (best) to 18
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const fmtMonth = (iso) => { const [y, m] = iso.split("-"); return `${MONTHS[Number(m) - 1]} ${y}`; };

const COMPONENTS = [{ key: "pmi", label: "PMI" }, { key: "new_orders", label: "New Orders" }];
const HORIZONS = [{ key: 1, label: "1M" }, { key: 3, label: "3M" }];
const VIEWS = [{ key: "market", label: "Market" }, { key: "ism", label: "ISM" }, { key: "gap", label: "Gap" }];
const COUNTS = [12, 24];

const SELECTED = "var(--chart-1)";
const ISM_COLOR = "var(--chart-3)";

// Short names for the map and the grid; tables and tooltips use the full ISM name
const SHORT = {
  "Apparel, Leather & Allied Products": "Apparel",
  "Chemical Products": "Chemicals",
  "Computer & Electronic Products": "Computers",
  "Electrical Equipment, Appliances & Components": "Electrical Eq.",
  "Fabricated Metal Products": "Fabr. Metals",
  "Food, Beverage & Tobacco Products": "Food & Bev.",
  "Furniture & Related Products": "Furniture",
  "Miscellaneous Manufacturing": "Misc. Mfg",
  "Nonmetallic Mineral Products": "Minerals",
  "Paper Products": "Paper",
  "Petroleum & Coal Products": "Petroleum",
  "Plastics & Rubber Products": "Plastics",
  "Printing & Related Support Activities": "Printing",
  "Textile Mills": "Textiles",
  "Transportation Equipment": "Transport Eq.",
  "Wood Products": "Wood",
  "Accommodation & Food Services": "Hotels & Food",
  "Agriculture, Forestry, Fishing & Hunting": "Agriculture",
  "Arts, Entertainment & Recreation": "Entertainment",
  "Educational Services": "Education",
  "Finance & Insurance": "Finance",
  "Health Care & Social Assistance": "Health Care",
  "Management of Companies & Support Services": "Support Svcs",
  "Professional, Scientific & Technical Services": "Professional",
  "Public Administration": "Public Admin.",
  "Real Estate, Rental & Leasing": "Real Estate",
  "Retail Trade": "Retail",
  "Transportation & Warehousing": "Transportation",
  "Wholesale Trade": "Wholesale",
};
const shortName = (industry) => SHORT[industry] ?? industry;

const MAP_INFO =
  "Each industry's place among the 18, from 1 (best). ISM: growing industries first, then those in neither list (no change, all sharing one rank), " +
  "then contracting ones (#1 in that list is contracting the most). Market: the return of the industry's proxy Basket up to the end of the same month. The report for a month comes out early in the next one. " +
  "Gap = ISM rank minus market rank: positive means the market ranks the industry higher than the ISM does. It shows where the two disagree and is not a buy or sell signal. " +
  "Returns are equal-weighted and rebalanced monthly, so they differ from the Basket's own page (buy and hold). " +
  "\"Partial\" and \"weak\" mark industries with few listed companies. Right-click an industry to open its proxy Basket.";

const GRID_INFO =
  "Market: industries ranked by their proxy Basket's return. ISM: ranked by the report; industries in neither list are tied and shown alphabetically. " +
  "Gap: orange means the market ranks the industry higher, blue means the ISM does. Click an industry to follow it and see its history. " +
  "Right-click an industry to open its proxy Basket.";

const HEADLINE_INFO =
  "The average 3-month return of all proxies at the end of a month, next to that month's PMI, which is published a few days later. " +
  "Correlation is with the change from the previous month's PMI. The error (RMSE, in PMI points, lower is better) is out of sample: each month is estimated " +
  "from earlier months only, using last month's PMI plus the 3-month return of the proxies or SPY. \"No change\" simply repeats last month's PMI. " +
  "The proxies contain companies that are still listed today, which flatters their past returns. By industry, a test on 2016–2026 found no reliable lead of the market over the ISM ranks.";

// ── View ───────────────────────────────────────────────────────────────────────

export default function IsmMarketView({ kind }) {
  const [component, setComponent] = useState("pmi");
  const [horizon, setHorizon] = useState(3);
  const [month, setMonth] = useState(null);
  const [industry, setIndustry] = useState(null);
  const { openMenu, menu } = useContextMenu();

  const { data, error } = useQuery({
    queryKey: ["ism-market", kind, component],
    queryFn: () => api.get(`/api/ism/market?kind=${kind}&component=${component}`),
    placeholderData: (prev) => (prev?.kind === kind ? prev : undefined),
    staleTime: 15 * 60 * 1000,
  });

  if (error) return <StateMessage kind="error">{error.message || "Could not load the comparison."}</StateMessage>;
  if (!data) return <StateMessage kind="loading" />;

  const reported = data.months.filter((m) => m.has_ism);
  if (!reported.length) return <StateMessage>No ISM industry rankings yet.</StateMessage>;
  if (!data.industries.some((i) => i.has_returns)) return <StateMessage>The proxy Baskets have no stored returns yet.</StateMessage>;

  const current = reported.find((m) => m.month === month) ?? reported.at(-1);
  const toggle = (key) => setIndustry((prev) => (prev === key ? null : key));

  // Right-click on an industry anywhere on the tab: open its proxy Basket in a new tab
  const basketOf = Object.fromEntries(data.industries.map((i) => [i.industry, i.basket_id]));
  const onIndustryMenu = (name, event) => {
    const id = basketOf[name];
    openMenu(event, {
      title: name,
      items: [id != null
        ? { label: "Open Basket ↗", href: `/portfolio/markets/baskets/${id}`, newTab: true }
        : { label: "No proxy Basket", disabled: true }],
    });
  };

  return (
    <>
      <div style={{ display: "flex", gap: "var(--space-4)", flexWrap: "wrap", marginBottom: "var(--space-4)" }}>
        <Toggle options={COMPONENTS} value={component} onChange={setComponent} />
        <Toggle options={HORIZONS} value={horizon} onChange={setHorizon} />
      </div>

      <Panel
        title="ISM vs market"
        titleExtra={<InfoTip text={MAP_INFO} />}
        actions={
          <Select
            ariaLabel="Month"
            width={150}
            value={current.month}
            onChange={setMonth}
            options={[...reported].reverse().map((m) => ({ value: m.month, label: fmtMonth(m.month) }))}
          />
        }
      >
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(460px, 100%), 1fr))", gap: "var(--space-6)" }}>
          <RankMap month={current} horizon={horizon} industry={industry} onSelect={toggle} onMenu={onIndustryMenu} />
          <MonthTable month={current} horizon={horizon} industries={data.industries} industry={industry} onSelect={toggle} onMenu={onIndustryMenu} />
        </div>
      </Panel>

      <MonthlyRankings data={data} horizon={horizon} industry={industry} onSelect={toggle} onMenu={onIndustryMenu} />
      <Headline headline={data.headline} />
      {menu}
    </>
  );
}

function Toggle({ options, value, onChange }) {
  return (
    <div style={{ display: "flex", gap: 4 }}>
      {options.map((o) => (
        <Button key={o.key} variant="range-toggle" active={value === o.key} onClick={() => onChange(o.key)}>{o.label}</Button>
      ))}
    </div>
  );
}

function ismText(row) {
  if (row.ism_dir == null) return "—";
  if (!row.ism_dir) return "No change";
  return `${row.ism_dir > 0 ? "Growing" : "Contracting"} #${row.ism_pos[0]} of ${row.ism_pos[1]}`;
}

const ismColor = (row) => (row.ism_dir > 0 ? "var(--positive)" : row.ism_dir < 0 ? "var(--negative)" : "var(--text-secondary)");
const fmtRank = (v) => (v == null ? "—" : Number.isInteger(v) ? String(v) : v.toFixed(1));
const fmtGap = (v) => (v == null ? "—" : `${v > 0 ? "+" : ""}${fmtRank(v)}`);

// ── One month: map and table ───────────────────────────────────────────────────

/** ISM rank across, market rank up, best in the top right; the diagonal is agreement. */
function RankMap({ month, horizon, industry, onSelect, onMenu }) {
  const [wrapRef, width] = useElementWidth();
  const [hover, setHover] = useState(null);
  const H = 440, padL = 40, padR = 14, padT = 30, padB = 46;
  const innerW = Math.max(width - padL - padR, 10), innerH = H - padT - padB;
  const x = (rank) => padL + 10 + ((N - rank) / (N - 1)) * (innerW - 20);
  const y = (rank) => padT + 10 + ((rank - 1) / (N - 1)) * (innerH - 20);

  const points = Object.entries(month.rows)
    .map(([key, r]) => ({ key, r, ism: r.ism_rank, mkt: r[`rank${horizon}`], gap: r[`gap${horizon}`] }))
    .filter((p) => p.ism != null && p.mkt != null);

  // Label only the selected industry, the hovered one and the three widest gaps each way
  const byGap = [...points].sort((a, b) => b.gap - a.gap);
  const labelled = new Set([
    ...byGap.slice(0, 3).filter((p) => p.gap > 0),
    ...byGap.slice(-3).filter((p) => p.gap < 0),
  ].map((p) => p.key));
  if (industry) labelled.add(industry);
  if (hover) labelled.add(hover);

  const hovered = points.find((p) => p.key === hover);
  const midX = (x(1) + x(N)) / 2, midY = (y(1) + y(N)) / 2;
  const ticks = [1, 5, 10, 15, 18];
  const axis = { fontSize: 11, fill: "var(--text-disabled)", fontFamily: "var(--font-family-mono)" };
  const corner = { fontSize: 11, fill: "var(--text-secondary)" };

  return (
    <div ref={wrapRef} style={{ position: "relative", minWidth: 0 }}>
      {width > 0 && (
        <svg width={width} height={H} role="group" aria-label="ISM rank against market rank" style={{ display: "block" }}>
          <rect x={padL} y={padT} width={innerW} height={innerH} fill="none" stroke="var(--border)" />
          <line x1={midX} x2={midX} y1={padT} y2={padT + innerH} stroke="var(--border)" />
          <line x1={padL} x2={padL + innerW} y1={midY} y2={midY} stroke="var(--border)" />
          <line x1={x(N)} y1={y(N)} x2={x(1)} y2={y(1)} stroke="var(--text-disabled)" strokeDasharray="4 4" opacity={0.6} />

          {/* Corner names sit outside the plot, so they never cover a dot */}
          <text {...corner} x={padL} y={padT - 10}>Market stronger</text>
          <text {...corner} x={padL + innerW} y={padT - 10} textAnchor="end">Both strong</text>
          <text {...corner} x={padL} y={H - 6}>Both weak</text>
          <text {...corner} x={padL + innerW} y={H - 6} textAnchor="end">ISM stronger</text>

          {ticks.map((t) => (
            <g key={t}>
              <text {...axis} x={x(t)} y={padT + innerH + 15} textAnchor="middle">{t}</text>
              <text {...axis} x={padL - 8} y={y(t) + 4} textAnchor="end">{t}</text>
            </g>
          ))}
          <text {...corner} x={padL + innerW / 2} y={H - 6} textAnchor="middle">ISM rank</text>
          <text {...corner} transform={`translate(11 ${padT + innerH / 2}) rotate(-90)`} textAnchor="middle">Market rank</text>

          {points.map((p) => {
            const on = p.key === industry;
            const cx = x(p.ism), cy = y(p.mkt);
            const left = cx > padL + innerW * 0.68;
            return (
              <g
                key={p.key}
                role="button"
                tabIndex={0}
                aria-pressed={on}
                aria-label={`${p.key}: ISM rank ${fmtRank(p.ism)}, market rank ${fmtRank(p.mkt)}`}
                onClick={() => onSelect(p.key)}
                onContextMenu={(e) => onMenu(p.key, e)}
                onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onSelect(p.key); } }}
                onMouseEnter={() => setHover(p.key)}
                onMouseLeave={() => setHover(null)}
                onFocus={() => setHover(p.key)}
                onBlur={() => setHover(null)}
                style={{ cursor: "pointer" }}
                opacity={industry && !on && p.key !== hover ? 0.4 : 1}
              >
                <circle cx={cx} cy={cy} r={10} fill="transparent" />
                <circle cx={cx} cy={cy} r={on ? 6 : 4.5} fill={on ? SELECTED : "var(--text-secondary)"} stroke="var(--bg-surface)" strokeWidth={1.5} />
                {labelled.has(p.key) && (
                  <text x={cx + (left ? -10 : 10)} y={cy + 4} textAnchor={left ? "end" : "start"} fontSize={11.5} fontWeight={on ? 600 : 400} fill="var(--text-primary)">
                    {shortName(p.key)}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      )}
      {hovered && (
        <div
          style={{
            position: "absolute", pointerEvents: "none", zIndex: 5, fontSize: 12, padding: "8px 10px", width: 230,
            ...(y(hovered.mkt) > H / 2 ? { bottom: H - y(hovered.mkt) + 14 } : { top: y(hovered.mkt) + 14 }),
            left: Math.max(0, Math.min(x(hovered.ism) - 115, width - 230)),
            background: "var(--bg-elevated)", border: "1px solid var(--border)", boxShadow: "0 8px 24px rgba(0,0,0,0.35)",
          }}
        >
          <div style={{ color: "var(--text-primary)", marginBottom: 4 }}>{hovered.key}</div>
          <TipRow label="ISM" value={`${ismText(hovered.r)} · #${fmtRank(hovered.ism)}`} />
          <TipRow label={`Market ${horizon}M`} value={`${fmtPct(hovered.r[`ret${horizon}`], 1)} · #${fmtRank(hovered.mkt)}`} />
          <TipRow label="Gap" value={fmtGap(hovered.gap)} />
        </div>
      )}
    </div>
  );
}

function TipRow({ label, value }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", gap: 12, padding: "1px 0", color: "var(--text-secondary)" }}>
      <span>{label}</span>
      <span style={{ fontFamily: "var(--font-family-mono)", color: "var(--text-primary)", whiteSpace: "nowrap" }}>{value}</span>
    </div>
  );
}

function MonthTable({ month, horizon, industries, industry, onSelect, onMenu }) {
  const rows = industries.map((i) => ({ ...i, ...month.rows[i.industry] }));
  const n = month[`n${horizon}`];
  return (
    <div style={{ minWidth: 0 }}>
      <DataTable
        dense
        rowKey="industry"
        rows={rows}
        defaultSort={{ key: `gap${horizon}`, dir: "desc" }}
        key={horizon}
        onRowClick={(r) => onSelect(r.industry)}
        onRowContextMenu={(r, e) => onMenu(r.industry, e)}
        isRowSelected={(r) => r.industry === industry}
        columns={[
          {
            key: "industry", label: "Industry", sortable: true,
            render: (r) => (
              <span title={r.industry} style={{ display: "flex", gap: 6, alignItems: "baseline", maxWidth: 200 }}>
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.industry}</span>
                {r.fit !== "good" && <span style={{ fontSize: 10.5, color: "var(--text-disabled)", flexShrink: 0 }}>{r.fit}</span>}
              </span>
            ),
          },
          { key: "ism_rank", label: "ISM", sortable: true, render: (r) => <span style={{ color: ismColor(r), whiteSpace: "nowrap" }}>{ismText(r)}</span> },
          { key: `ret${horizon}`, label: `Market ${horizon}M`, numeric: true, sortable: true, format: (v) => fmtPct(v, 1), color: signColor },
          { key: `gap${horizon}`, label: "Gap", numeric: true, sortable: true, format: fmtGap },
        ]}
      />
      {n < N && (
        <div style={{ marginTop: "var(--space-2)", fontSize: 12, color: "var(--text-secondary)" }}>
          {n} of {N} proxies have a return for this month.
        </div>
      )}
    </div>
  );
}

// ── Monthly rankings ───────────────────────────────────────────────────────────

function MonthlyRankings({ data, horizon, industry, onSelect, onMenu }) {
  const [view, setView] = useState("market");
  const [count, setCount] = useState(12);
  const ret = `ret${horizon}`, rank = `rank${horizon}`, gap = `gap${horizon}`;

  // Market also has the running month; ISM and Gap only published ones
  const months = data.months
    .filter((m) => (view === "market" ? m[`n${horizon}`] > 0 : m.has_ism))
    .slice(-count);

  const names = data.industries.map((i) => i.industry);
  const labelOf = Object.fromEntries(names.map((n) => [n, shortName(n)]));
  const titleOf = Object.fromEntries(names.map((n) => [n, n]));
  const colors = Object.fromEntries(names.map((n) => [n, SELECTED]));
  const selected = new Set(industry ? [industry] : []);

  const cap = heatCap(months.flatMap((m) => names.map((n) => m.rows[n][ret])), 0.9, 0.01);
  const head = (m) => {
    const [mon, year] = fmtMonth(m.month).split(" ");
    return { title: mon, subtitle: year, live: view === "market" && m.live };
  };

  return (
    <Panel
      title={`Monthly rankings${view === "ism" ? "" : ` · ${horizon}M return`}`}
      titleExtra={<InfoTip text={GRID_INFO} />}
      actions={
        <div style={{ display: "flex", gap: "var(--space-4)", flexWrap: "wrap" }}>
          <Toggle options={VIEWS} value={view} onChange={setView} />
          <Toggle options={COUNTS.map((c) => ({ key: c, label: `${c}M` }))} value={count} onChange={setCount} />
        </div>
      }
    >
      {view === "gap" ? (
        <DataTable
          dense
          stickyFirstColumn
          rowKey="name"
          rows={names.map((name) => ({ name }))}
          onRowClick={(r) => onSelect(r.name)}
          onRowContextMenu={(r, e) => onMenu(r.name, e)}
          isRowSelected={(r) => r.name === industry}
          columns={[
            { key: "name", label: "Industry", render: (r) => <span title={r.name} style={{ whiteSpace: "nowrap" }}>{shortName(r.name)}</span> },
            ...months.map((m) => ({
              key: m.month,
              align: "center",
              numeric: true,
              label: <PeriodHead {...head(m)} />,
              value: (r) => m.rows[r.name][gap],
              format: fmtGap,
              cellStyle: (v, r) => ({
                background: heatColor(v, N - 1, "diverging"),
                opacity: industry && r.name !== industry ? 0.3 : 1,
              }),
            })),
          ]}
        />
      ) : (
        <RankingGrid
          labelOf={labelOf}
          titleOf={titleOf}
          colors={colors}
          selected={selected}
          onSelect={onSelect}
          onCellContextMenu={onMenu}
          cellWidth={96}
          periods={months.map((m) => {
            const key = view === "market" ? rank : "ism_rank";
            const order = names
              .filter((n) => m.rows[n][key] != null)
              .sort((a, b) => m.rows[a][key] - m.rows[b][key] || a.localeCompare(b));
            return {
              key: m.month,
              ...head(m),
              cells: order.map((n) => {
                const r = m.rows[n];
                if (view === "market") return { key: n, text: fmtPct(r[ret], 1), background: heatColor(r[ret], cap) };
                return {
                  key: n,
                  text: !r.ism_dir ? (r.ism_tied ? "tied" : "no change") : `${r.ism_dir > 0 ? "grow" : "contr."} #${r.ism_pos[0]}`,
                  background: heatColor(r.ism_dir ? r.ism_dir * (1 - (r.ism_pos[0] - 1) / r.ism_pos[1]) : 0, 1.5),
                };
              }),
            };
          })}
        />
      )}

      {industry && <RankHistory data={data} industry={industry} horizon={horizon} />}
    </Panel>
  );
}

/** ISM and market rank of one industry by month, 1 at the top. A missing month breaks the line. */
function RankHistory({ data, industry, horizon }) {
  const [wrapRef, width] = useElementWidth();
  const [hover, setHover] = useState(null);

  // Every calendar month from the first to the last, so skipped reports leave a real gap
  const points = useMemo(() => {
    const byMonth = Object.fromEntries(data.months.filter((m) => !m.live).map((m) => [m.month, m.rows[industry]]));
    const keys = Object.keys(byMonth).sort();
    if (!keys.length) return [];
    const index = (iso) => Number(iso.slice(0, 4)) * 12 + Number(iso.slice(5, 7)) - 1;
    const first = index(keys[0]);
    return Array.from({ length: index(keys.at(-1)) - first + 1 }, (_, i) => {
      const k = first + i;
      const month = `${Math.floor(k / 12)}-${String((k % 12) + 1).padStart(2, "0")}-01`;
      const r = byMonth[month];
      return { month, r, ism: r?.ism_rank ?? null, mkt: r?.[`rank${horizon}`] ?? null };
    });
  }, [data, industry, horizon]);

  if (points.length < 2) return null;
  const H = 190, padL = 28, padR = 12, padT = 10, padB = 22;
  const innerW = Math.max(width - padL - padR, 10), innerH = H - padT - padB;
  const x = (i) => padL + (i / (points.length - 1)) * innerW;
  const y = (rank) => padT + ((rank - 1) / (N - 1)) * innerH;

  function path(key) {
    let d = "", pen = false;
    points.forEach((p, i) => {
      if (p[key] == null) { pen = false; return; }
      d += `${pen ? "L" : "M"}${x(i).toFixed(1)},${y(p[key]).toFixed(1)}`;
      pen = true;
    });
    return d;
  }

  function onMove(e) {
    const left = e.currentTarget.getBoundingClientRect().left;
    const i = Math.round(((e.clientX - left - padL) / innerW) * (points.length - 1));
    setHover(Math.max(0, Math.min(points.length - 1, i)));
  }

  const p = hover != null ? points[hover] : null;
  const text = { fontSize: 11, fill: "var(--text-disabled)", fontFamily: "var(--font-family-mono)" };

  return (
    <div style={{ marginTop: "var(--space-5)", paddingTop: "var(--space-4)", borderTop: "1px solid var(--border)" }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 20px", marginBottom: "var(--space-2)", fontSize: 12, color: "var(--text-secondary)" }}>
        <span style={{ color: "var(--text-primary)", fontWeight: 600 }}>{industry}</span>
        <Legend color={ISM_COLOR}>ISM rank{p ? ` ${fmtRank(p.ism)}` : ""}</Legend>
        <Legend color={SELECTED}>Market rank ({horizon}M){p ? ` ${fmtRank(p.mkt)}` : ""}</Legend>
        {p && <span style={{ fontFamily: "var(--font-family-mono)" }}>{fmtMonth(p.month)}</span>}
      </div>
      <div ref={wrapRef}>
        {width > 0 && (
          <svg width={width} height={H} onMouseMove={onMove} onMouseLeave={() => setHover(null)} style={{ display: "block", cursor: "crosshair" }}>
            {[1, 9, 18].map((t) => (
              <g key={t}>
                <line x1={padL} x2={padL + innerW} y1={y(t)} y2={y(t)} stroke="var(--border)" />
                <text {...text} x={padL - 6} y={y(t) + 4} textAnchor="end">{t}</text>
              </g>
            ))}
            {points.map((pt, i) => pt.month.endsWith("-01-01") && (
              <text key={pt.month} {...text} x={x(i)} y={H - 6} textAnchor="middle">{pt.month.slice(0, 4)}</text>
            ))}
            <path d={path("mkt")} fill="none" stroke={SELECTED} strokeWidth={1.5} strokeLinejoin="round" opacity={0.85} />
            <path d={path("ism")} fill="none" stroke={ISM_COLOR} strokeWidth={2} strokeLinejoin="round" />
            {p && (
              <g pointerEvents="none">
                <line x1={x(hover)} x2={x(hover)} y1={padT} y2={padT + innerH} stroke="var(--text-disabled)" />
                {p.mkt != null && <circle cx={x(hover)} cy={y(p.mkt)} r={3.5} fill={SELECTED} />}
                {p.ism != null && <circle cx={x(hover)} cy={y(p.ism)} r={3.5} fill={ISM_COLOR} />}
              </g>
            )}
          </svg>
        )}
      </div>
    </div>
  );
}

function Legend({ color, children }) {
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
      <span style={{ width: 12, height: 2, background: color }} />
      {children}
    </span>
  );
}

// ── Headline PMI ───────────────────────────────────────────────────────────────

const pctAxis = (v) => `${v.toFixed(1)}%`;
const pmiAxis = (v) => v.toFixed(1);

function Headline({ headline }) {
  // Same months on both charts: from the first to the last one where both values exist
  const charts = useMemo(() => {
    const both = headline.dates.map((_, i) => headline.pmi[i] != null && headline.proxies[i] != null);
    const from = both.indexOf(true), to = both.lastIndexOf(true) + 1;
    if (from < 0) return null;
    const dates = headline.dates.slice(from, to);
    return {
      dates,
      pmi: [{ dates, data: headline.pmi.slice(from, to), label: "PMI", borderColor: ISM_COLOR, borderWidth: 2 }],
      proxies: [{
        dates, data: headline.proxies.slice(from, to).map((v) => (v == null ? null : v * 100)),
        label: "Proxies 3M", borderColor: SELECTED, borderWidth: 2,
      }],
    };
  }, [headline]);

  if (!charts) return null;
  const rows = headline.track.flatMap((t) => t.rows.map((r) => ({ ...r, id: `${t.label}:${r.model}`, sample: t.label, tested: t.tested })));

  return (
    <Panel title="Headline PMI and average proxy return" titleExtra={<InfoTip text={HEADLINE_INFO} />}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(380px, 100%), 1fr))", gap: "var(--space-6)" }}>
        <div style={{ minWidth: 0 }}>
          <LineChart dates={charts.dates} datasets={charts.pmi} referenceLine={50} priceFormatter={pmiAxis} height={190} />
          <div style={{ marginTop: "var(--space-3)" }}>
            <LineChart dates={charts.dates} datasets={charts.proxies} referenceLine={0} priceFormatter={pctAxis} height={190} />
          </div>
        </div>
        {rows.length > 0 && (
          <div style={{ minWidth: 0 }}>
            <DataTable
              rowKey="id"
              rows={rows}
              groupBy={(r) => r.sample}
              groupHeader={(sample, group) => `${sample} · ${group[0].tested} months tested`}
              columns={[
                { key: "model", label: "Based on" },
                { key: "corr", label: "Correlation", title: "With the change in the PMI from the previous month", numeric: true, format: (v) => (v == null ? "—" : v.toFixed(2)) },
                { key: "rmse", label: "Error (RMSE)", title: "Out of sample, in PMI points; lower is better", numeric: true, format: (v) => v.toFixed(2) },
              ]}
            />
          </div>
        )}
      </div>
    </Panel>
  );
}
