"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/app/lib/api";
import { fmtPct } from "@/app/lib/format";
import { heatColor, heatCap as computeHeatCap } from "@/app/lib/heat";
import Page from "@/app/components/Page";
import PageHeader from "@/app/components/PageHeader";
import Panel from "@/app/components/Panel";
import Button from "@/app/components/Button";
import Tabs from "@/app/components/Tabs";
import Select from "@/app/components/Select";
import Chip from "@/app/components/Chip";
import InfoTip from "@/app/components/InfoTip";
import SeriesLegend from "@/app/components/SeriesLegend";
import DataTable from "@/app/components/DataTable";
import StateMessage from "@/app/components/StateMessage";

const TABS = [
  { key: "cross_asset", label: "Cross-Asset" },
  { key: "sectors", label: "Sectors" },
  { key: "baskets", label: "Baskets" },
  { key: "custom", label: "Custom" },
];

const FREQS = [
  { key: "weekly", label: "Weekly", counts: [8, 13, 26], unit: "W" },
  { key: "daily", label: "Daily", counts: [10, 20, 40], unit: "D" },
];

// Cross-Asset keeps fixed marker colours; the other sets take the chart palette in order
const CROSS_ASSET_COLORS = {
  bitcoin: "var(--chart-7)",
  ethereum: "var(--chart-1)",
  altcoins: "var(--chart-2)",
  nasdaq: "var(--chart-4)",
  sp500: "var(--chart-6)",
  russell: "var(--chart-8)",
  gold: "var(--text-primary)",
  brent: "var(--chart-9)",
  treasuries: "var(--text-secondary)",
};
const PALETTE = Array.from({ length: 11 }, (_, i) => `var(--chart-${i + 1})`);
// The S&P 500 reference row of the sector set is always neutral white
const colorsFor = (tab, assets) =>
  tab === "cross_asset"
    ? CROSS_ASSET_COLORS
    : Object.fromEntries(assets.map((a, i) => [a.key, a.key === "spy" ? "var(--text-primary)" : PALETTE[i % PALETTE.length]]));

const INFO = {
  cross_asset:
    "Bitcoin and Ethereum via their spot ETFs (IBIT, ETHA), so a Monday includes the weekend's move. " +
    "Altcoins: equal-weighted SOL, XRP, BNB, DOGE, ADA, compounded up to each trading day.",
  sectors: "The 11 Select Sector SPDR ETFs, with the S&P 500 (SPY) ranked alongside as a reference.",
  baskets: "Your Baskets, the system Baskets and High Beta Momentum, each by its NAV.",
  custom: "Your own tables: any tickers and Baskets, saved to your account.",
};
const INFO_COMMON =
  " Ranked best (1) to worst per period, close to close on US trading days (weeks: Friday close to Friday close); " +
  "the running day or week (live) shows its return so far. Select entries above the table to follow them across the periods.";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const fmtDay = (iso) => { const [, m, d] = iso.split("-"); return `${MONTHS[Number(m) - 1]} ${Number(d)}`; };

export default function PerformanceRankingsPage() {
  const [tab, setTab] = useState("cross_asset");
  const [freq, setFreq] = useState("weekly");
  const [count, setCount] = useState(8);
  const [tableId, setTableId] = useState(null);
  const [editing, setEditing] = useState(null); // null | { id?, name, items }
  const f = FREQS.find((x) => x.key === freq);

  const { data: tables } = useQuery({ queryKey: ["ranking-tables"], queryFn: () => api.get("/api/ranking-tables") });
  const currentTable = tables?.find((t) => t.id === tableId) ?? tables?.[0] ?? null;

  const source = tab === "custom" ? (currentTable ? `table:${currentTable.id}` : null) : tab;
  const query = source?.startsWith("table:") ? `table=${currentTable.id}` : `set=${source}`;
  const { data, isLoading, error } = useQuery({
    queryKey: ["rankings", source, freq, count],
    queryFn: () => api.get(`/api/markets/rankings?${query}&freq=${freq}&periods=${count}`),
    enabled: Boolean(source) && !editing,
    placeholderData: (prev) => (prev?.__source === source ? prev : undefined),
    select: (d) => ({ ...d, __source: source }),
    staleTime: 15 * 60 * 1000,
  });

  function pickFreq(key) {
    setFreq(key);
    setCount(FREQS.find((x) => x.key === key).counts[0]);
  }

  const controls = (
    <div style={{ display: "flex", gap: "var(--space-4)" }}>
      <div style={{ display: "flex", gap: 4 }}>
        {FREQS.map((x) => <Button key={x.key} variant="range-toggle" active={freq === x.key} onClick={() => pickFreq(x.key)}>{x.label}</Button>)}
      </div>
      <div style={{ display: "flex", gap: 4 }}>
        {f.counts.map((n) => <Button key={n} variant="range-toggle" active={count === n} onClick={() => setCount(n)}>{n}{f.unit}</Button>)}
      </div>
    </div>
  );

  return (
    <Page>
      <PageHeader title="Performance Rankings" />
      <Tabs tabs={TABS} active={tab} onChange={(k) => { setTab(k); setEditing(null); }} />

      {tab === "custom" && !editing && (
        <TableBar
          tables={tables}
          current={currentTable}
          onPick={setTableId}
          onNew={() => setEditing({ name: "", items: [] })}
          onEdit={() => setEditing({ id: currentTable.id, name: currentTable.name, items: currentTable.items })}
          onDeleted={() => setTableId(null)}
        />
      )}

      {editing ? (
        <TableEditor
          initial={editing}
          onCancel={() => setEditing(null)}
          onSaved={(t) => { setTableId(t.id); setEditing(null); }}
        />
      ) : source && (
        <>
          {error && <StateMessage kind="error">{error.message || "Could not load the rankings."}</StateMessage>}
          {!data && isLoading && <StateMessage kind="loading" />}
          {data && (
            <Panel
              title={`${tab === "custom" ? currentTable?.name : TABS.find((t) => t.key === tab).label} · ${f.label.toLowerCase()} returns, ranked`}
              titleExtra={<InfoTip text={INFO[tab] + INFO_COMMON} />}
              actions={controls}
            >
              <RankingGrid key={source} data={data} colors={colorsFor(tab, data.assets)} />
            </Panel>
          )}
        </>
      )}
    </Page>
  );
}

/** Rank × period heatmap with a legend to select entries (selected ones outlined, the rest dimmed). */
function RankingGrid({ data, colors }) {
  const [selected, setSelected] = useState(() => new Set());

  function toggle(key) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  }

  const labelOf = Object.fromEntries(data.assets.map((a) => [a.key, a.label]));
  const periods = data.periods ?? [];
  if (!periods.length) return <StateMessage>No price history for these entries.</StateMessage>;
  const ranks = Math.max(0, ...periods.map((p) => p.ranking.length));
  const cap = computeHeatCap(periods.flatMap((p) => p.ranking.map((c) => c.ret)), 0.9, 0.01);

  const rows = Array.from({ length: ranks }, (_, r) => ({
    rank: r + 1,
    ...Object.fromEntries(periods.map((p) => [p.start, p.ranking[r] ?? null])),
  }));

  const columns = [
    { key: "rank", label: "#", width: 36, color: () => "var(--text-disabled)" },
    ...periods.map((p) => ({
      key: p.start,
      align: "center",
      label: (
        <span style={{ display: "inline-flex", flexDirection: "column", alignItems: "center", gap: 1, textTransform: "none", letterSpacing: 0 }}>
          <span style={{ color: p.live ? "var(--caution)" : "var(--text-primary)" }}>{p.label}{p.live ? " · live" : ""}</span>
          <span style={{ fontWeight: 400, color: "var(--text-disabled)", whiteSpace: "nowrap" }}>{p.start === p.end ? fmtDay(p.start) : `${fmtDay(p.start)} – ${fmtDay(p.end)}`}</span>
        </span>
      ),
      render: (row) => <RankCell cell={row[p.start]} label={labelOf[row[p.start]?.key]} on={selected.has(row[p.start]?.key)} />,
      cellStyle: (_, row) => {
        const cell = row[p.start];
        if (!cell) return {};
        const on = selected.has(cell.key);
        return {
          background: heatColor(cell.ret, cap),
          boxShadow: on ? `inset 0 0 0 2px ${colors[cell.key]}` : undefined,
          opacity: selected.size && !on ? 0.3 : 1,
        };
      },
    })),
  ];

  return (
    <>
      <div style={{ display: "flex", alignItems: "baseline", gap: "var(--space-4)", marginBottom: "var(--space-3)" }}>
        <SeriesLegend
          items={data.assets.map((a) => ({ key: a.key, label: a.label, color: colors[a.key] }))}
          active={selected.size ? selected : undefined}
          onToggle={toggle}
        />
        {selected.size > 0 && (
          <button type="button" onClick={() => setSelected(new Set())} style={linkStyle}>Clear</button>
        )}
      </div>
      <DataTable dense stickyFirstColumn rowKey="rank" rows={rows} columns={columns} />
    </>
  );
}

function RankCell({ cell, label, on }) {
  if (!cell) return null;
  return (
    <span title={label} style={{ display: "inline-flex", flexDirection: "column", alignItems: "center", gap: 1, maxWidth: 130 }}>
      <span style={{ color: "var(--text-primary)", fontWeight: on ? 600 : 400, maxWidth: "100%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{label}</span>
      <span style={{ fontFamily: "var(--font-family-mono)", fontSize: 11.5, color: "var(--text-secondary)" }}>{fmtPct(cell.ret, 1)}</span>
    </span>
  );
}

// ── Custom tables ──────────────────────────────────────────────────────────────

function TableBar({ tables, current, onPick, onNew, onEdit, onDeleted }) {
  const queryClient = useQueryClient();
  const [error, setError] = useState(null);

  async function remove() {
    if (!window.confirm(`Delete the table "${current.name}"?`)) return;
    try {
      await api.delete(`/api/ranking-tables/${current.id}`);
      await queryClient.invalidateQueries({ queryKey: ["ranking-tables"] });
      onDeleted();
    } catch (e) {
      setError(e.message);
    }
  }

  if (!tables) return <StateMessage kind="loading" />;
  if (!tables.length) {
    return (
      <StateMessage>
        No tables yet. <Button variant="secondary" onClick={onNew} style={{ marginLeft: 8 }}>New table</Button>
      </StateMessage>
    );
  }
  return (
    <div style={{ display: "flex", alignItems: "center", gap: "var(--space-2)", marginBottom: "var(--space-4)" }}>
      <Select ariaLabel="Table" value={String(current.id)} onChange={(v) => onPick(Number(v))} options={tables.map((t) => ({ value: String(t.id), label: t.name }))} />
      <Button variant="secondary" onClick={onEdit}>Edit</Button>
      <Button variant="secondary" onClick={remove}>Delete</Button>
      <Button variant="secondary" onClick={onNew}>+ New table</Button>
      {error && <span style={{ fontSize: 12, color: "var(--negative)" }}>{error}</span>}
    </div>
  );
}

function TableEditor({ initial, onCancel, onSaved }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(initial.name);
  const [items, setItems] = useState(initial.items);
  const [ticker, setTicker] = useState("");
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const { data: baskets } = useQuery({ queryKey: ["baskets"], queryFn: () => api.get("/api/baskets") });

  function add(entry) {
    setItems((prev) => (prev.some((i) => i.type === entry.type && i.id === entry.id) ? prev : [...prev, entry]));
  }

  function addTicker() {
    const t = ticker.trim().toUpperCase();
    if (!t) return;
    add({ type: "stock", id: t, label: t });
    setTicker("");
  }

  function addBasket(value) {
    const b = (baskets ?? []).find((x) => String(x.id) === value);
    if (b) add(b.id === -1 ? { type: "hbm", id: "-1", label: b.name } : { type: "basket", id: String(b.id), label: b.name });
  }

  async function save() {
    setSaving(true); setError(null);
    try {
      const body = { name, items };
      const saved = initial.id ? await api.put(`/api/ranking-tables/${initial.id}`, body) : await api.post("/api/ranking-tables", body);
      await queryClient.invalidateQueries({ queryKey: ["ranking-tables"] });
      queryClient.removeQueries({ queryKey: ["rankings", `table:${saved.id}`] });
      onSaved(saved);
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Panel
      title={initial.id ? "Edit table" : "New table"}
      actions={
        <>
          <Button variant="secondary" onClick={onCancel}>Cancel</Button>
          <Button variant="primary" onClick={save} disabled={saving || !name.trim() || !items.length}>{saving ? "Saving…" : "Save"}</Button>
        </>
      }
    >
      <div style={{ display: "flex", gap: "var(--space-6)", alignItems: "flex-end", flexWrap: "wrap", marginBottom: "var(--space-4)" }}>
        <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <span style={labelStyle}>Name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Watchlist" style={inputStyle} />
        </label>
        <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <span style={labelStyle}>Add ticker</span>
          <input
            value={ticker}
            onChange={(e) => setTicker(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addTicker(); } }}
            placeholder="NBIS ↵"
            spellCheck={false}
            style={{ ...inputStyle, width: 180, textTransform: "uppercase", fontFamily: "var(--font-family-mono)" }}
          />
        </label>
        <Select label="Add Basket" value="" onChange={addBasket} width={220}>
          <option value="" disabled>Choose a Basket</option>
          {(baskets ?? []).map((b) => <option key={b.id} value={String(b.id)}>{b.name}</option>)}
        </Select>
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-2)", minHeight: 26 }}>
        {items.length === 0 && <span style={{ fontSize: 12, color: "var(--text-disabled)" }}>Add up to 20 tickers or Baskets.</span>}
        {items.map((it) => (
          <Chip key={`${it.type}-${it.id}`} onRemove={() => setItems((prev) => prev.filter((x) => x !== it))}>{it.label}</Chip>
        ))}
      </div>
      {error && <StateMessage kind="error" style={{ marginTop: "var(--space-3)", marginBottom: 0 }}>{error}</StateMessage>}
    </Panel>
  );
}

const linkStyle = { background: "none", border: "none", padding: 0, cursor: "pointer", fontSize: 12, color: "var(--text-secondary)" };
const labelStyle = { fontSize: 11, color: "var(--text-secondary)", textTransform: "uppercase", letterSpacing: "0.05em" };
const inputStyle = {
  background: "var(--bg-surface)", border: "1px solid var(--border)", borderRadius: "var(--radius-none)",
  color: "var(--text-primary)", fontSize: 13, padding: "6px 10px", width: 220,
};
