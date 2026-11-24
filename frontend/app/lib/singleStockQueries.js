// Main queries of the Single Stock Analysis pages, shared so a page and the preload use the
// exact same keys: picking a ticker on one page warms the other pages' default views.
import { api } from "@/app/lib/api";

const STALE = 30 * 60 * 1000;
const enc = encodeURIComponent;

export const regimeQuery = (ticker) => ({
  queryKey: ["stock-regime", ticker],
  queryFn: () => api.get(`/api/stocks/${enc(ticker)}/regime`),
  staleTime: STALE,
  retry: false,
});

export const distributionQuery = (asset, period, freq) => ({
  queryKey: ["volatility-distribution", asset.type, asset.id, period, freq],
  queryFn: () => api.get(`/api/volatility/distribution?asset_type=${asset.type}&asset_id=${enc(asset.id)}&freq=${freq}&window=${period}`),
  staleTime: STALE,
});

export const atrQuery = (asset, freq) => ({
  queryKey: ["volatility-atr", asset.type, asset.id, freq],
  queryFn: () => api.get(`/api/volatility/atr?asset_type=${asset.type}&asset_id=${enc(asset.id)}&freq=${freq}`),
  staleTime: STALE,
});

export const correlationQuery = (a, b) => ({
  queryKey: ["correlation", a.type, a.id, b.type, b.id],
  queryFn: () => api.get(`/api/correlation?type_a=${a.type}&id_a=${enc(a.id)}&type_b=${b.type}&id_b=${enc(b.id)}`),
  staleTime: STALE,
});

export const betaQuery = (asset, bench) => ({
  queryKey: ["beta", asset.type, asset.id, bench.type, bench.id],
  queryFn: () => api.get(`/api/beta?asset_type=${asset.type}&asset_id=${enc(asset.id)}&benchmark_type=${bench.type}&benchmark_id=${enc(bench.id)}`),
  staleTime: STALE,
});

// Default view of each page (Realized Vol opens on daily / Max)
export const DEFAULT_PERIOD = "max";
export const DEFAULT_FREQ = "daily";

/** Loads every page's default view for this selection in the background (cached ones are skipped). */
export function prefetchStockPages(queryClient, { asset, lastStock, benchmark, corrB }) {
  const run = (q) => queryClient.prefetchQuery(q).catch(() => {});
  if (lastStock?.id) run(regimeQuery(lastStock.id));
  if (!asset?.id) return;
  run(distributionQuery(asset, DEFAULT_PERIOD, DEFAULT_FREQ));
  run(atrQuery(asset, DEFAULT_FREQ));
  if (corrB?.id) run(correlationQuery(asset, corrB));
  if (benchmark?.id) run(betaQuery(asset, benchmark));
}
