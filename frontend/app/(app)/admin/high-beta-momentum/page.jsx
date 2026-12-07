"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import Page from "@/app/components/Page";
import PageHeader from "@/app/components/PageHeader";
import Panel from "@/app/components/Panel";
import Button from "@/app/components/Button";
import StateMessage from "@/app/components/StateMessage";
import { api } from "@/app/lib/api";
import { fmtDate } from "@/app/lib/format";

const STATUS_KEY = ["hbm-status"];

export default function HighBetaMomentumAdminPage() {
  const queryClient = useQueryClient();
  const statusQ = useQuery({
    queryKey: STATUS_KEY,
    queryFn: () => api.get("/api/high-beta-momentum/status"),
    refetchInterval: (q) => (q.state.data?.running ? 5000 : false), // poll only while a build runs
  });
  const status = statusQ.data;
  const [busy, setBusy] = useState(null);       // "build" | "refresh" | null
  const [message, setMessage] = useState(null); // { ok, text }

  async function build() {
    setBusy("build");
    setMessage(null);
    try {
      await api.post("/api/high-beta-momentum/build");
      setMessage({ ok: true, text: "Build started." });
    } catch (e) {
      setMessage({ ok: false, text: e.status === 409 ? "A build is already running." : e.message });
    } finally {
      setBusy(null);
      queryClient.invalidateQueries({ queryKey: STATUS_KEY });
    }
  }

  async function refresh() {
    setBusy("refresh");
    setMessage(null);
    try {
      queryClient.setQueryData(STATUS_KEY, await api.post("/api/high-beta-momentum/refresh"));
      setMessage({ ok: true, text: "Refresh of the current month done." });
    } catch (e) {
      setMessage({ ok: false, text: e.message });
    } finally {
      setBusy(null);
    }
  }

  const running = !!status?.running;
  const rows = status ? [
    ["Status", running ? `Running · ${status.phase}` : (status.phase ?? "idle")],
    ["NAV rows", (status.row_count ?? 0).toLocaleString("en-US")],
    ["Range", `${fmtDate(status.earliest)} – ${fmtDate(status.latest)}`],
    ...(running ? [["Started", status.started_at ? new Date(status.started_at).toLocaleString("en-GB") : "—"]] : []),
  ] : [];

  return (
    <Page>
      <PageHeader
        title="High Beta Momentum — Build"
        subtitle="Full historical rebuild (screens the universe, downloads ~5+ years of prices for ~2000 candidates, computes every monthly rebalance). Takes 10-40 minutes."
      />

      <Panel
        title="Index"
        actions={
          <div style={{ display: "flex", gap: 6 }}>
            <Button size="sm" disabled={running || !!busy} onClick={refresh}>
              {busy === "refresh" ? "Refreshing…" : "Refresh current month"}
            </Button>
            <Button size="sm" variant="primary" disabled={running || !!busy} onClick={build}>
              {running ? "Building…" : "Build / rebuild (5Y)"}
            </Button>
          </div>
        }
      >
        {statusQ.isPending && <StateMessage kind="loading" />}
        {statusQ.isError && <StateMessage kind="error">{statusQ.error.message}</StateMessage>}
        {status && (
          <div style={{ display: "grid", gridTemplateColumns: "max-content 1fr", gap: "6px 24px", fontSize: 13 }}>
            {rows.map(([k, v]) => [
              <span key={`${k}-k`} style={{ color: "var(--text-secondary)" }}>{k}</span>,
              <span key={`${k}-v`} style={{ color: k === "Status" && running ? "var(--caution)" : "var(--text-primary)", fontFamily: "var(--font-family-mono)" }}>{v}</span>,
            ])}
          </div>
        )}
        {status?.error && <div style={{ marginTop: "var(--space-3)", fontSize: 13, color: "var(--negative)" }}>Last error: {status.error}</div>}
        {message && <div style={{ marginTop: "var(--space-3)", fontSize: 13, color: message.ok ? "var(--positive)" : "var(--negative)" }}>{message.text}</div>}
      </Panel>
    </Page>
  );
}
