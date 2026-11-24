"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/app/lib/api";
import Page from "@/app/components/Page";
import PageHeader from "@/app/components/PageHeader";
import PortfolioPicker from "@/app/components/PortfolioPicker";
import StateMessage from "@/app/components/StateMessage";
import ReturnDistribution, { PERIODS, FREQS, FreqPeriodControls } from "@/app/components/ReturnDistribution";

export default function PortfolioDistributionPage() {
  const [picked, setPicked] = useState(null);
  const [period, setPeriod] = useState("1y");
  const [freq, setFreq] = useState("daily");
  const f = FREQS.find((x) => x.key === freq);

  const { data: portfolios, isLoading: listLoading } = useQuery({ queryKey: ["portfolios"], queryFn: () => api.get("/api/portfolios") });
  // Default to the first (most recently updated) portfolio until the user picks one
  const id = picked ?? portfolios?.[0]?.id ?? null;
  const name = portfolios?.find((p) => p.id === id)?.name;

  const { data, isLoading, error } = useQuery({
    queryKey: ["portfolio-distribution", id, period, freq],
    queryFn: () => api.get(`/api/portfolios/${id}/distribution?window=${period}&freq=${freq}`),
    enabled: id != null,
    placeholderData: (prev) => prev,
    retry: false,
  });

  return (
    <Page>
      <PageHeader
        title={name ? `${name} Return Distribution` : "Return Distribution"}
        actions={portfolios?.length > 0 && <PortfolioPicker value={id} onChange={(v) => setPicked(v)} />}
      />

      {!listLoading && portfolios?.length === 0 ? (
        <StateMessage>
          No portfolios yet. <Link href="/portfolio/new" style={{ color: "var(--text-primary)" }}>Create one</Link> to see its return distribution.
        </StateMessage>
      ) : error ? (
        <StateMessage kind="error">{error.message || "Could not load the return distribution."}</StateMessage>
      ) : isLoading || !data ? (
        <StateMessage kind="loading" />
      ) : (
        <ReturnDistribution
          key={`${id}:${period}:${freq}`}
          data={data}
          freqLabel={f.label}
          unit={f.unit}
          periodLabel={PERIODS.find((p) => p.key === period).label}
          controls={<FreqPeriodControls freq={freq} onFreq={setFreq} period={period} onPeriod={setPeriod} />}
          priceLabel={name}
          priceTitle="Portfolio value"
          showTable
        />
      )}
    </Page>
  );
}
