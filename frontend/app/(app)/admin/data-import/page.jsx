"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import Page from "@/app/components/Page";
import PageHeader from "@/app/components/PageHeader";
import Panel from "@/app/components/Panel";
import Select from "@/app/components/Select";
import Button from "@/app/components/Button";
import InfoTip from "@/app/components/InfoTip";
import { api } from "@/app/lib/api";
import { fmtMonth } from "@/app/lib/format";

const SERIES_GROUPS = [
  {
    group: "Consumer Confidence",
    items: [
      { id: "UMCSENT",   label: "Consumer Sentiment", note: "Extends the FRED history (back to 1952)." },
      { id: "UMICH_ICC", label: "Current Conditions" },
      { id: "UMICH_ICE", label: "Consumer Expectations" },
    ],
  },
  {
    group: "ISM Manufacturing",
    items: [
      { id: "pmi",                   label: "PMI" },
      { id: "new_orders",            label: "New Orders" },
      { id: "production",            label: "Production" },
      { id: "employment",            label: "Employment" },
      { id: "supplier_deliveries",   label: "Supplier Deliveries" },
      { id: "inventories",           label: "Inventories" },
      { id: "customers_inventories", label: "Customers' Inventories" },
      { id: "prices",                label: "Prices" },
      { id: "backlog_of_orders",     label: "Backlog of Orders" },
      { id: "new_export_orders",     label: "New Export Orders" },
      { id: "imports",               label: "Imports" },
    ],
  },
  {
    group: "ISM Services",
    items: [
      { id: "svc_pmi",                 label: "PMI" },
      { id: "svc_business_activity",   label: "Business Activity/Production" },
      { id: "svc_new_orders",          label: "New Orders" },
      { id: "svc_employment",          label: "Employment" },
      { id: "svc_supplier_deliveries", label: "Supplier Deliveries" },
      { id: "svc_inventories",         label: "Inventories" },
      { id: "svc_prices",              label: "Prices" },
      { id: "svc_backlog_of_orders",   label: "Backlog of Orders" },
      { id: "svc_new_export_orders",   label: "New Export Orders" },
      { id: "svc_imports",             label: "Imports" },
      { id: "svc_inventory_sentiment", label: "Inventory Sentiment" },
    ],
  },
];
const ALL_ITEMS = SERIES_GROUPS.flatMap((g) => g.items.map((i) => ({ ...i, group: g.group })));
const CACHE_SERIES = ["UMCSENT", "UMICH_ICC", "UMICH_ICE"]; // stored in the FRED cache, so it can be cleared

const FORMAT_INFO =
  "One month per line, date and value separated by a comma, semicolon or tab: "
  + "“Jan 26;57.9”, “2026-01-01,57.9”, “01/2026;57.9”, “Jan 2026,57.9”. German month names work too. "
  + "A full investing.com CSV can be pasted as is: headers and extra columns (Open, High, Low, Change %) are ignored.";

const TEXTAREA_STYLE = {
  width: "100%", height: 240, boxSizing: "border-box", resize: "vertical", padding: 10,
  background: "var(--bg-base)", border: "1px solid var(--border)", borderRadius: "var(--radius-none)",
  color: "var(--text-primary)", fontFamily: "var(--font-family-mono)", fontSize: 12,
};

export default function DataImportPage() {
  const queryClient = useQueryClient();
  const [seriesId, setSeriesId] = useState("UMCSENT");
  const [csvText, setCsvText] = useState("");
  const [busy, setBusy] = useState(null);     // "import" | "clear" | null
  const [result, setResult] = useState(null); // { ok, text }

  const selected = ALL_ITEMS.find((i) => i.id === seriesId);
  const lines = csvText.split("\n").filter((l) => l.trim() && !l.trim().startsWith("#")).length;

  function pick(id) {
    setSeriesId(id);
    setResult(null);
  }

  async function run(kind, call) {
    setBusy(kind);
    setResult(null);
    try {
      setResult({ ok: true, text: await call() });
      queryClient.invalidateQueries(); // the imported series shows up on its page right away
    } catch (e) {
      setResult({ ok: false, text: e.message });
    } finally {
      setBusy(null);
    }
  }

  const importData = () => run("import", async () => {
    const d = await api.post("/api/import", { series_id: seriesId, csv_text: csvText });
    return `Imported ${d.saved} rows of ${d.label}: ${fmtMonth(d.earliest)} – ${fmtMonth(d.latest)}`;
  });
  const clearCache = () => run("clear", async () => {
    const d = await api.post("/api/import/clear-cache", { series_id: seriesId });
    return d.deleted ? `Cache cleared for ${seriesId}; it is fetched from FRED again on the next page load.` : `No cache entry for ${seriesId}.`;
  });

  return (
    <Page>
      <PageHeader title="Data Import" subtitle="Paste historical time-series data for any indicator. One row per month." />

      <Panel>
        <div style={{ display: "flex", alignItems: "flex-end", gap: "var(--space-3)", marginBottom: "var(--space-3)", flexWrap: "wrap" }}>
          <Select label="Series" value={seriesId} onChange={pick} width={300}>
            {SERIES_GROUPS.map((g) => (
              <optgroup key={g.group} label={g.group}>
                {g.items.map((i) => <option key={i.id} value={i.id}>{i.label}</option>)}
              </optgroup>
            ))}
          </Select>
          {selected?.note && <span style={{ fontSize: 12, color: "var(--text-secondary)", paddingBottom: 7 }}>{selected.note}</span>}
        </div>

        <div style={{ fontSize: 12, color: "var(--text-secondary)", marginBottom: "var(--space-2)" }}>
          Data <InfoTip text={FORMAT_INFO} />
        </div>
        <textarea
          value={csvText}
          onChange={(e) => setCsvText(e.target.value)}
          placeholder={"Jan 26;57.9\nFeb 26;56.6\n…\n\nor\n\nDate,Price\n2026-01-01,57.9"}
          spellCheck={false}
          style={TEXTAREA_STYLE}
        />

        <div style={{ display: "flex", alignItems: "center", gap: "var(--space-3)", marginTop: "var(--space-2)", flexWrap: "wrap" }}>
          <Button size="sm" variant="primary" disabled={!!busy || !lines} onClick={importData}>
            {busy === "import" ? "Importing…" : `Import ${selected?.group} · ${selected?.label}`}
          </Button>
          {CACHE_SERIES.includes(seriesId) && (
            <Button size="sm" disabled={!!busy} onClick={clearCache}>
              {busy === "clear" ? "Clearing…" : "Clear cache (re-fetch from FRED)"}
            </Button>
          )}
          <span style={{ fontSize: 13, color: "var(--text-secondary)" }}>{lines} line{lines === 1 ? "" : "s"}</span>
        </div>

        {result && (
          <div style={{ marginTop: "var(--space-3)", fontSize: 13, color: result.ok ? "var(--positive)" : "var(--negative)" }}>
            {result.text}
          </div>
        )}
      </Panel>
    </Page>
  );
}
