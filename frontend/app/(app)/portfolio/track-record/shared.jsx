"use client";

import { useState } from "react";
import { API, authFetch } from "@/app/lib/api";
import SideTag from "@/app/components/SideTag";
import CellInput from "@/app/components/CellInput";

// Re-exported so the tab components keep importing them from "./shared"
export { SideTag, CellInput };
export { fmtUsd, fmtEur, fmtCompact, fmtPctPoints, fmtDate } from "@/app/lib/format";

// ── Query keys ─────────────────────────────────────────────────────────────────
// Everything under one prefix, so an import / clear-all invalidates the whole track record.
export const TR = {
  all: ["track-record"],
  positions: ["track-record", "positions"],
  cash: ["track-record", "cash"],
  trades: ["track-record", "trades"],
  tradeStats: ["track-record", "trade-stats"],
  equity: ["track-record", "equity"],
  equityStats: ["track-record", "equity", "stats"],
  equityPerf: ["track-record", "equity", "performance"],
  spy: ["track-record", "spy"],
};


// ── Formatting ─────────────────────────────────────────────────────────────────

export function fmtPrice(v) {
  if (v == null || v === "" || Number.isNaN(Number(v))) return "—";
  const n = Number(v);
  return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: n < 10 ? 4 : 2 });
}

export function tradingDays(start, end) {
  let n = 0;
  const d = new Date(start), e = new Date(end);
  while (d < e) { const w = d.getDay(); if (w && w < 6) n++; d.setDate(d.getDate() + 1); }
  return n;
}

// ── Small pieces ───────────────────────────────────────────────────────────────

export const MONO = { fontFamily: "var(--font-family-mono)" };

function IconButton({ children, onClick, title, tone = "default" }) {
  const color = tone === "danger" ? "var(--negative)" : tone === "ok" ? "var(--positive)" : "var(--text-secondary)";
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      onClick={(e) => { e.stopPropagation(); onClick(); }}
      style={{ background: "transparent", border: "1px solid var(--border)", color, cursor: "pointer", fontSize: 12, lineHeight: 1, padding: "4px 7px" }}
    >
      {children}
    </button>
  );
}

/** Edit-mode action cell: save / cancel / delete */
export function EditActions({ onSave, onCancel, onDelete, saving }) {
  return (
    <span style={{ display: "inline-flex", gap: 4 }} onClick={(e) => e.stopPropagation()}>
      <IconButton title="Save (Enter)" tone="ok" onClick={onSave}>{saving ? "…" : "✓"}</IconButton>
      <IconButton title="Discard changes (Esc)" onClick={onCancel}>✕</IconButton>
      <IconButton title="Delete" tone="danger" onClick={onDelete}>Delete</IconButton>
    </span>
  );
}

// ── Row editing ────────────────────────────────────────────────────────────────

/**
 * One row at a time is editable. start(row) opens it (saving a pending edit of another row
 * first), set(field, value) edits the draft, save() persists via saveFn(draft), cancel()
 * discards. keyDown handles Enter / Esc on the table wrapper.
 */
export function useRowEditor(saveFn) {
  const [draft, setDraft] = useState(null);
  const [original, setOriginal] = useState(null);
  const [saving, setSaving] = useState(false);

  const dirty = draft && original && JSON.stringify(draft) !== JSON.stringify(original);

  async function save() {
    if (!draft) return;
    if (dirty) {
      setSaving(true);
      try { await saveFn(draft); } finally { setSaving(false); }
    }
    setDraft(null); setOriginal(null);
  }

  async function start(row) {
    if (draft?.id === row.id) return;
    if (dirty) await saveFn(draft);
    setDraft({ ...row }); setOriginal({ ...row });
  }

  function cancel() { setDraft(null); setOriginal(null); }
  function set(field, value) { setDraft((d) => ({ ...d, [field]: value })); }
  function keyDown(e) {
    if (!draft) return;
    if (e.key === "Enter") { e.preventDefault(); save(); }
    if (e.key === "Escape") cancel();
  }

  return { draft, editingId: draft?.id ?? null, saving, start, save, cancel, set, setDraft, keyDown };
}

/** Company name (and current price) for a ticker — used after the ticker is edited. */
export async function lookupTicker(ticker) {
  if (!ticker || ticker === "NEW") return null;
  try {
    const res = await authFetch(`${API}/api/track-record/ticker-info/${encodeURIComponent(ticker)}`);
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}
