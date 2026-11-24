"use client";

import { useEffect } from "react";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { useQueryClient } from "@tanstack/react-query";
import { useAuthStore } from "@/app/store/authStore";
import { prefetchStockPages } from "@/app/lib/singleStockQueries";

const stock = (t) => ({ type: "stock", id: t, label: t });

// asset: the instrument all Single Stock pages show (a ticker or a basket)
// lastStock: the last ticker of it — Regime covers stocks only and keeps this while a basket is picked
// benchmark: Beta's benchmark; corrB: Correlation's second asset
const DEFAULTS = { asset: stock("AAPL"), lastStock: stock("AAPL"), benchmark: stock("SPY"), corrB: stock("SPY") };

const useStore = create(
  persist(
    (set) => ({
      byUser: {},
      update: (userKey, next) => set((s) => ({ byUser: { ...s.byUser, [userKey]: next } })),
    }),
    { name: "stock-selection" },
  ),
);

const selectionOf = (userKey) => ({ ...DEFAULTS, ...useStore.getState().byUser[userKey] });

/**
 * The Single Stock selection of the signed-in user, remembered in this browser. Every change
 * (and the first mount) preloads the default view of all Single Stock pages.
 */
export function useStockSelection() {
  const userKey = useAuthStore((s) => String(s.user?.id ?? s.user?.email ?? "anon"));
  const entry = useStore((s) => s.byUser[userKey]);
  const queryClient = useQueryClient();
  const sel = { ...DEFAULTS, ...entry };

  useEffect(() => {
    prefetchStockPages(queryClient, selectionOf(userKey));
  }, [queryClient, userKey]);

  function change(patch) {
    const next = { ...selectionOf(userKey), ...patch };
    if (patch.asset?.type === "stock" && patch.asset.id) next.lastStock = patch.asset;
    useStore.getState().update(userKey, next);
    prefetchStockPages(queryClient, next);
  }

  return {
    ...sel,
    setAsset: (asset) => change({ asset }),
    setBenchmark: (benchmark) => change({ benchmark }),
    setCorrB: (corrB) => change({ corrB }),
  };
}
