"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import Page from "@/app/components/Page";
import PageHeader from "@/app/components/PageHeader";
import Tabs from "@/app/components/Tabs";
import Button from "@/app/components/Button";
import LivePortfolioTab from "./LivePortfolioTab";
import RealizedPnlTab from "./RealizedPnlTab";
import EquityCurveTab from "./EquityCurveTab";
import IbkrImport from "./IbkrImport";
import { TR } from "./shared";

const TABS = [
  { key: "live", label: "Live Portfolio" },
  { key: "realized", label: "Realized PnL" },
  { key: "equity", label: "Equity Curve" },
];

export default function TrackRecordPage() {
  const [tab, setTab] = useState("live");
  const [importOpen, setImportOpen] = useState(false);
  const queryClient = useQueryClient();
  // An import / clear-all changes every tab's data
  const onImported = () => queryClient.invalidateQueries({ queryKey: TR.all });

  return (
    <Page>
      <PageHeader
        title="Trading Track Record"
        subtitle="Live positions, realized trades and the equity curve."
        actions={!importOpen && <Button variant="secondary" onClick={() => setImportOpen(true)}>Import IBKR CSV</Button>}
      />

      {importOpen && <IbkrImport onImported={onImported} onClose={() => setImportOpen(false)} />}

      <Tabs tabs={TABS} active={tab} onChange={setTab} />

      {tab === "live" && <LivePortfolioTab />}
      {tab === "realized" && <RealizedPnlTab />}
      {tab === "equity" && <EquityCurveTab />}
    </Page>
  );
}
