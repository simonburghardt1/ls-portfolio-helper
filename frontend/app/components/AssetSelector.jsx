"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/app/lib/api";
import { BasketOptions, splitBaskets } from "@/app/lib/baskets";
import Button from "@/app/components/Button";

// Shared across pages that need to pick any asset (stock/commodity/ETF ticker, or a
// Basket — real ones plus the synthetic HBM entry from services.basket.list_baskets).
// Page-local in spirit for now — the architecture spine flags the *final* Universal
// Asset Selector as still needing its own UX design pass (no dropdown/combobox
// precedent existed in this app's design system before this). Extracted into a shared
// component once a second page (Beta) needed the identical selector, rather than a
// second copy-paste — not itself the "final", redesigned component that pass would produce.

const SELECT_STYLE = {
  background: "var(--bg-surface)", border: "1px solid var(--border)", borderRadius: "var(--radius-none)",
  color: "var(--text-primary)", fontSize: 13, padding: "6px 10px", cursor: "pointer", width: 220,
};

// A typed ticker is applied on Enter or when the field loses focus, not on every keystroke
// (so "N", "NB", "NBI" don't each trigger a load). Below the field it names what that ticker
// actually loads (e.g. GOLD → "Gold.com, Inc." — a stock, not the metal).

const KIND = { EQUITY: "Stock", ETF: "ETF", FUTURE: "Future", CRYPTOCURRENCY: "Crypto", INDEX: "Index", MUTUALFUND: "Fund", CURRENCY: "FX" };
export default function AssetSelector({ label, baskets, selection, onChange }) {
  const [mode, setMode] = useState(selection.type === "stock" ? "ticker" : "basket");
  const [tickerText, setTickerText] = useState(selection.type === "stock" ? selection.id : "");

  // Follow a selection changed from outside (e.g. a remembered ticker)
  const selKey = `${selection.type}:${selection.id}`;
  const [prevSelKey, setPrevSelKey] = useState(selKey);
  if (selKey !== prevSelKey) {
    setPrevSelKey(selKey);
    setMode(selection.type === "stock" ? "ticker" : "basket");
    if (selection.type === "stock") setTickerText(selection.id);
  }

  function commitTicker() {
    const t = tickerText.trim().toUpperCase();
    if (!t) { if (selection.type === "stock") setTickerText(selection.id); return; }
    setTickerText(t);
    if (selection.type !== "stock" || t !== selection.id) onChange({ type: "stock", id: t, label: t });
  }

  function handleModeChange(newMode) {
    setMode(newMode);
    if (newMode === "ticker") {
      const t = tickerText.trim().toUpperCase();
      if (t) onChange({ type: "stock", id: t, label: t });
    } else if (baskets[0]) {
      // Start on a normal Basket, not on one of the ISM proxies
      const { mine, system } = splitBaskets(baskets);
      const b = mine[0] ?? system[0] ?? baskets[0];
      onChange({ type: b.id === -1 ? "hbm" : "basket", id: b.id, label: b.name });
    }
  }

  function handleBasketChange(e) {
    const [type, id] = e.target.value.split(":");
    const b = baskets.find((x) => String(x.id) === id);
    onChange({ type, id, label: b?.name ?? id });
  }

  const basketValue = selection.type !== "stock" ? `${selection.type}:${selection.id}` : "";

  const ticker = selection.type === "stock" ? selection.id : null;
  const { data: info, isFetching } = useQuery({
    queryKey: ["ticker-describe", ticker],
    queryFn: () => api.get(`/api/tickers/describe?t=${encodeURIComponent(ticker)}`),
    enabled: Boolean(ticker) && mode === "ticker",
    staleTime: Infinity,
    retry: false,
  });

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <label style={{ fontSize: 11, color: "var(--text-secondary)", textTransform: "uppercase", letterSpacing: "0.05em" }}>
        {label}
      </label>
      <div style={{ display: "flex", gap: 4 }}>
        <Button variant="range-toggle" active={mode === "ticker"} onClick={() => handleModeChange("ticker")}>Ticker</Button>
        <Button variant="range-toggle" active={mode === "basket"} onClick={() => handleModeChange("basket")}>Basket</Button>
      </div>
      {mode === "ticker" ? (
        <input
          type="text"
          value={tickerText}
          onChange={(e) => setTickerText(e.target.value)}
          onBlur={commitTicker}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commitTicker(); } }}
          spellCheck={false}
          placeholder="e.g. AAPL"
          style={{ ...SELECT_STYLE, cursor: "text" }}
        />
      ) : (
        <select value={basketValue} onChange={handleBasketChange} style={SELECT_STYLE}>
          <BasketOptions baskets={baskets} valueOf={(b) => `${b.id === -1 ? "hbm" : "basket"}:${b.id}`} />
        </select>
      )}
      {mode === "ticker" && ticker && <TickerName info={info} loading={isFetching && !info} />}
    </div>
  );
}

function TickerName({ info, loading }) {
  const style = { width: 220, fontSize: 11, lineHeight: "14px", minHeight: 14, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" };
  if (loading) return <span style={{ ...style, color: "var(--text-disabled)" }}>Looking up…</span>;
  if (!info) return <span style={style} />;
  if (!info.name) return <span style={{ ...style, color: "var(--negative)" }}>Not found on Yahoo Finance</span>;
  const kind = KIND[info.type] ?? info.type;
  const text = [info.name, kind, info.symbol !== info.ticker ? info.symbol : null].filter(Boolean).join(" · ");
  return <span title={text} style={{ ...style, color: "var(--text-secondary)" }}>{text}</span>;
}
