"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@/app/lib/api";
import { betaQuery } from "@/app/lib/singleStockQueries";
import { useStockSelection } from "@/app/store/stockSelectionStore";
import { fmtNum } from "@/app/lib/format";
import Page from "@/app/components/Page";
import PageHeader from "@/app/components/PageHeader";
import AssetSelector from "@/app/components/AssetSelector";
import RollingWindows from "@/app/components/RollingWindows";
import StateMessage from "@/app/components/StateMessage";

export default function BetaPage() {
  const { asset, benchmark, setAsset, setBenchmark } = useStockSelection();

  const { data: baskets } = useQuery({ queryKey: ["baskets", "options"], queryFn: () => api.get("/api/baskets/options") });

  const { data: beta, isLoading, isError } = useQuery({
    ...betaQuery(asset, benchmark),
    enabled: Boolean(asset.id && benchmark.id),
  });

  const hasData = beta && Object.values(beta.windows).some((w) => w.dates.length > 0);

  return (
    <Page>
      <PageHeader
        title="Beta"
        subtitle="Rolling beta of an asset against a benchmark."
        actions={
          <>
            <AssetSelector label="Asset" baskets={baskets ?? []} selection={asset} onChange={setAsset} />
            <AssetSelector label="Benchmark" baskets={baskets ?? []} selection={benchmark} onChange={setBenchmark} />
          </>
        }
      />

      {isLoading && <StateMessage kind="loading" />}
      {isError && <StateMessage kind="error">Could not load beta data.</StateMessage>}
      {beta && !hasData && <StateMessage>Not enough overlapping price history for these two assets.</StateMessage>}

      {hasData && (
        <RollingWindows
          key={`${asset.id}:${benchmark.id}`}
          title={`Rolling beta, ${asset.label} vs ${benchmark.label}`}
          current={beta.current}
          series={(k) => ({ dates: beta.windows[k].dates, data: beta.windows[k].values })}
          format={(v) => fmtNum(v)}
          referenceLine={1}
          defaultActive={["3m", "1y"]}
        />
      )}
    </Page>
  );
}
