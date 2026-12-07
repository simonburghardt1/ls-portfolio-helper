"use client";

import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import Page from "@/app/components/Page";
import PageHeader from "@/app/components/PageHeader";
import Panel from "@/app/components/Panel";
import Tabs from "@/app/components/Tabs";
import Button from "@/app/components/Button";
import DataTable from "@/app/components/DataTable";
import { api } from "@/app/lib/api";
import { fmtMonth } from "@/app/lib/format";

const KINDS = {
  manufacturing: {
    label: "Manufacturing",
    search: 'site:prnewswire.com "ism manufacturing pmi report"',
    example: "https://www.prnewswire.com/news-releases/manufacturing-pmi-at-52-4-february-2026-ism-manufacturing-pmi-report-302699883.html",
  },
  services: {
    label: "Services",
    search: 'site:prnewswire.com "ism services pmi report"',
    example: "https://www.prnewswire.com/news-releases/services-pmi-at-54-june-2026-ism-services-pmi-report-302817275.html",
  },
};

const TEXTAREA_STYLE = {
  width: "100%", height: 180, boxSizing: "border-box", resize: "vertical", padding: 10,
  background: "var(--bg-base)", border: "1px solid var(--border)", borderRadius: "var(--radius-none)",
  color: "var(--text-primary)", fontFamily: "var(--font-family-mono)", fontSize: 12,
};

// ?kind=services opens the Services tab (the ISM Services page links here that way).
// useSearchParams needs a Suspense boundary in the App Router.
export default function IsmImportPage() {
  return <Suspense><IsmImportTabs /></Suspense>;
}

function IsmImportTabs() {
  const initial = useSearchParams().get("kind");
  const [kind, setKind] = useState(KINDS[initial] ? initial : "manufacturing");
  return (
    <Page>
      <PageHeader title="ISM Data Import" subtitle="Load ISM reports from PRNewswire, the latest one or a list of URLs." />
      <Tabs
        tabs={Object.entries(KINDS).map(([key, k]) => ({ key, label: k.label }))}
        active={kind}
        onChange={setKind}
      />
      {/* keyed by kind: each tab starts with its own empty form and results */}
      <IsmImport key={kind} kind={kind} />
    </Page>
  );
}

function IsmImport({ kind }) {
  const cfg = KINDS[kind];
  const queryClient = useQueryClient();
  const [latest, setLatest] = useState(null);   // { ok, text }
  const [fetching, setFetching] = useState(false);
  const [text, setText] = useState("");
  const [importing, setImporting] = useState(false);
  const [results, setResults] = useState(null); // load-urls response or { error }

  const urls = text.split("\n").map((u) => u.trim()).filter((u) => u.startsWith("http"));
  const refreshIsmPages = () => queryClient.invalidateQueries({ queryKey: ["ism", kind] });

  async function fetchLatest() {
    setFetching(true);
    setLatest(null);
    try {
      const d = await api.post(`/api/ism/${kind}/fetch-latest`);
      setLatest(d.status === "ok"
        ? { ok: true, text: `${d.message} (${d.components_found} components)` }
        : { ok: false, text: d.message || "Unknown error." });
      if (d.status === "ok") refreshIsmPages();
    } catch (e) {
      setLatest({ ok: false, text: e.message });
    } finally {
      setFetching(false);
    }
  }

  async function importUrls() {
    setImporting(true);
    setResults(null);
    try {
      setResults(await api.post(`/api/ism/${kind}/load-urls`, { urls }));
      refreshIsmPages();
    } catch (e) {
      setResults({ error: e.message });
    } finally {
      setImporting(false);
    }
  }

  return (
    <>
      <Panel title="Latest report">
        <div style={{ display: "flex", alignItems: "center", gap: "var(--space-3)", flexWrap: "wrap" }}>
          <Button size="sm" variant="primary" disabled={fetching} onClick={fetchLatest}>
            {fetching ? "Fetching…" : "Fetch latest"}
          </Button>
          {latest && <span style={{ fontSize: 13, color: latest.ok ? "var(--positive)" : "var(--negative)" }}>{latest.text}</span>}
        </div>
      </Panel>

      <Panel title="Import from URLs">
        <div style={{ fontSize: 13, color: "var(--text-secondary)", marginBottom: "var(--space-2)" }}>
          PRNewswire URLs, one per line. Google search:{" "}
          <code style={{ fontFamily: "var(--font-family-mono)", color: "var(--text-primary)" }}>{cfg.search}</code>
        </div>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={`${cfg.example}\nhttps://www.prnewswire.com/news-releases/...`}
          spellCheck={false}
          style={TEXTAREA_STYLE}
        />
        <div style={{ display: "flex", alignItems: "center", gap: "var(--space-3)", marginTop: "var(--space-2)" }}>
          <Button size="sm" variant="primary" disabled={importing || !urls.length} onClick={importUrls}>
            {importing ? "Importing…" : "Import"}
          </Button>
          <span style={{ fontSize: 13, color: "var(--text-secondary)" }}>
            {urls.length} URL{urls.length === 1 ? "" : "s"} detected
          </span>
        </div>
      </Panel>

      {results?.error && <div style={{ color: "var(--negative)", marginBottom: "var(--space-4)" }}>{results.error}</div>}
      {results && !results.error && (
        <Panel
          flush
          title="Results"
          titleExtra={<span style={{ fontSize: 13, color: "var(--text-secondary)" }}>{results.saved} of {results.total} saved</span>}
        >
          <DataTable
            inset
            rowKey="url"
            rows={results.results ?? []}
            columns={[
              {
                key: "status", label: "", width: 30,
                render: (r) => <span style={{ color: r.status === "ok" ? "var(--positive)" : "var(--negative)", fontWeight: 700 }}>{r.status === "ok" ? "✓" : "✗"}</span>,
              },
              { key: "date", label: "Month", width: 100, format: (v) => (v ? fmtMonth(v) : "—") },
              {
                key: "url", label: "URL",
                render: (r) => <span style={{ fontFamily: "var(--font-family-mono)", fontSize: 11, color: "var(--text-secondary)", wordBreak: "break-all", whiteSpace: "normal" }}>{r.url}</span>,
              },
              {
                key: "details", label: "Details",
                render: (r) => r.status === "ok"
                  ? <span style={{ color: "var(--text-secondary)" }}>{Object.keys(r.components ?? {}).length} components</span>
                  : <span style={{ color: "var(--negative)", whiteSpace: "normal" }}>{r.reason}</span>,
              },
            ]}
          />
        </Panel>
      )}
    </>
  );
}
