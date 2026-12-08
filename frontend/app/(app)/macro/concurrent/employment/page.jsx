"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import LineChart from "@/app/components/LineChart";
import SignBars from "@/app/components/SignBars";
import Page from "@/app/components/Page";
import PageHeader from "@/app/components/PageHeader";
import Panel from "@/app/components/Panel";
import Tabs from "@/app/components/Tabs";
import KpiCard from "@/app/components/KpiCard";
import DataTable from "@/app/components/DataTable";
import InfoTip from "@/app/components/InfoTip";
import StateMessage from "@/app/components/StateMessage";
import MacroRangeBar from "@/app/components/MacroRangeBar";
import OffScale, { TitleExtras } from "@/app/components/OffScale";
import { api } from "@/app/lib/api";
import { fmtMonth, fmtPctPoints, signColor } from "@/app/lib/format";
import { heatCap, heatColor } from "@/app/lib/heat";
import { capped, rangeStart, since } from "@/app/lib/macroRange";

// ── Formatting (payroll numbers come in thousands of jobs) ────────────────────

/** 607 → "607K", 159209 → "159.2M" */
function fmtJobs(v) {
  if (v == null) return "—";
  return Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(1)}M` : `${Math.round(v)}K`;
}
/** A change in jobs, signed: 144 → "+144K", -20471 → "−20.5M" */
function fmtJobsChange(v) {
  if (v == null) return "—";
  const r = Math.abs(v) >= 1000 ? v : Math.round(v); // no "−0K"
  return `${r > 0 ? "+" : r < 0 ? "−" : ""}${fmtJobs(Math.abs(r))}`;
}
const fmtRate = (v) => (v == null ? "—" : `${v.toFixed(1)}%`);
const fmtPp = (v) => `${v.toFixed(1)}pp`;

// Module constants: the charts rebuild when these change
const jobsAxis = (v) => fmtJobsChange(v);
const rateAxis = (v) => `${v.toFixed(1)}%`;
const SAHM_TRIGGER = 0.5;

const UNRATE_INFO = "October 2025 was never collected (US government shutdown), so the household survey (unemployment, participation, Sahm rule) has no value for that month.";
const SAHM_INFO = "Sahm rule: the 3-month average unemployment rate minus its low of the previous 12 months. At 0.50 or above it has signalled the start of every US recession since 1970.";

/** The latest value of a series with its date and the value one month before. */
function latestOf(s) {
  if (!s) return {};
  for (let i = s.dates.length - 1; i >= 0; i--) {
    if (s.values[i] != null) return { date: s.dates[i], value: s.values[i], mom: s.mom[i], yoy: s.yoy[i], prevMom: s.mom[i - 1], prevYoy: s.yoy[i - 1], prev: s.values[i - 1] };
  }
  return {};
}

const asOf = (date) => <div style={{ fontSize: 11, color: "var(--text-disabled)", marginTop: 6 }}>{fmtMonth(date)}</div>;

// ── Overview ───────────────────────────────────────────────────────────────────

function Kpis({ headline }) {
  const nfp = latestOf(headline.PAYEMS);
  const u = latestOf(headline.UNRATE);
  const sahm = latestOf(headline.SAHMREALTIME);
  const ahe = latestOf(headline.CES0500000003);
  const part = latestOf(headline.CIVPART);
  const moms = headline.PAYEMS?.mom.filter((v) => v != null).slice(-3) ?? [];
  const avg3 = moms.length ? moms.reduce((a, b) => a + b, 0) / moms.length : null;

  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: "var(--space-3)", marginBottom: "var(--space-5)" }}>
      <KpiCard
        label="Nonfarm payrolls"
        formatted={fmtJobsChange(nfp.mom)}
        valueColor={signColor(nfp.mom)}
        caption={`vs. ${fmtJobsChange(nfp.prevMom)} the month before`}
        footer={asOf(nfp.date)}
      />
      <KpiCard
        label="3-month avg. payrolls"
        formatted={fmtJobsChange(avg3)}
        valueColor={signColor(avg3)}
        caption="Last 3 months"
        footer={asOf(nfp.date)}
      />
      <KpiCard
        label="Unemployment rate"
        formatted={fmtRate(u.value)}
        change={u.mom}
        formatChange={fmtPp}
        good_direction="down"
        changeLabel={`vs. ${fmtRate(u.prev)} the month before`}
        footer={asOf(u.date)}
      />
      <KpiCard
        label="Sahm rule"
        formatted={sahm.value == null ? "—" : sahm.value.toFixed(2)}
        valueColor={sahm.value >= SAHM_TRIGGER ? "var(--negative)" : undefined}
        caption={`Recession signal at ${SAHM_TRIGGER.toFixed(2)}`}
        footer={asOf(sahm.date)}
      />
      <KpiCard
        label="Avg. hourly earnings, YoY"
        formatted={fmtRate(ahe.yoy)}
        caption={`vs. ${fmtRate(ahe.prevYoy)} the month before`}
        footer={asOf(ahe.date)}
      />
      <KpiCard
        label="Participation rate"
        formatted={fmtRate(part.value)}
        change={part.mom}
        formatChange={fmtPp}
        good_direction="up"
        changeLabel={`vs. ${fmtRate(part.prev)} the month before`}
        footer={asOf(part.date)}
      />
    </div>
  );
}

function OverviewTab({ headline, from, fullScale }) {
  const v = useMemo(() => {
    const nfp = since(headline.PAYEMS, from), u = since(headline.UNRATE, from), sahm = since(headline.SAHMREALTIME, from);
    const ahe = since(headline.CES0500000003, from), part = since(headline.CIVPART, from);
    return {
      nfp, u, sahm, ahe, part,
      nfpCap: capped(nfp.dates, nfp.mom, fullScale),
      uCap: capped(u.dates, u.values, fullScale),
      sahmCap: capped(sahm.dates, sahm.values, fullScale),
      aheCap: capped(ahe.dates, ahe.yoy, fullScale),
      partCap: capped(part.dates, part.values, fullScale),
    };
  }, [headline, from, fullScale]);

  const line = (s, values, color, label) => [{ dates: s.dates, data: values, borderColor: color, borderWidth: 2, label, lastValueVisible: true }];

  return (
    <>
      <Panel title="Nonfarm payrolls, monthly change" titleExtra={<OffScale peak={v.nfpCap.peak} format={fmtJobsChange} />}>
        <SignBars dates={v.nfp.dates} values={v.nfp.mom} height={260} formatValue={jobsAxis} valueRange={v.nfpCap.range} />
      </Panel>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(460px, 1fr))", gap: "0 var(--space-4)" }}>
        <Panel title="Unemployment rate" titleExtra={<TitleExtras><InfoTip text={UNRATE_INFO} /><OffScale peak={v.uCap.peak} format={fmtRate} /></TitleExtras>} style={{ minWidth: 0 }}>
          <LineChart dates={v.u.dates} datasets={line(v.u, v.u.values, "var(--chart-1)", "Unemployment")} priceFormatter={rateAxis} valueRange={v.uCap.range} height={260} />
        </Panel>
        <Panel title="Sahm rule" titleExtra={<TitleExtras><InfoTip text={SAHM_INFO} /><OffScale peak={v.sahmCap.peak} format={(x) => x.toFixed(2)} /></TitleExtras>} style={{ minWidth: 0 }}>
          <LineChart dates={v.sahm.dates} datasets={line(v.sahm, v.sahm.values, "var(--chart-10)", "Sahm")} referenceLine={SAHM_TRIGGER} valueRange={v.sahmCap.range} height={260} />
        </Panel>
        <Panel title="Average hourly earnings, YoY %" titleExtra={<OffScale peak={v.aheCap.peak} format={fmtRate} />} style={{ minWidth: 0 }}>
          <LineChart dates={v.ahe.dates} datasets={line(v.ahe, v.ahe.yoy, "var(--chart-3)", "YoY")} priceFormatter={rateAxis} valueRange={v.aheCap.range} height={260} />
        </Panel>
        <Panel title="Participation rate" titleExtra={<OffScale peak={v.partCap.peak} format={fmtRate} />} style={{ minWidth: 0 }}>
          <LineChart dates={v.part.dates} datasets={line(v.part, v.part.values, "var(--chart-2)", "Participation")} priceFormatter={rateAxis} valueRange={v.partCap.range} height={260} />
        </Panel>
      </div>
    </>
  );
}

// ── Sectors ────────────────────────────────────────────────────────────────────

const MONTHS_SHOWN = 6;

function SectorsTab({ sectors, from, fullScale }) {
  const [selectedId, setSelectedId] = useState("PAYEMS");

  // Tree order as sent; depth from the parent chain
  const rows = useMemo(() => {
    const byId = Object.fromEntries(sectors.map((s) => [s.id, s]));
    const depth = (s) => (s.parent ? 1 + depth(byId[s.parent]) : 0);
    return sectors.map((s) => {
      const moms = s.mom.slice(-3).filter((x) => x != null);
      return {
        ...s, depth: depth(s),
        level: s.values.at(-1),
        avg3: moms.length ? moms.reduce((a, b) => a + b, 0) / moms.length : null,
        yoyLatest: s.yoy.at(-1),
      };
    });
  }, [sectors]);

  const months = (sectors[0]?.dates ?? []).slice(-MONTHS_SHOWN);
  // Heat by % change, so a small sector's move counts as much as a big one's
  const cap = heatCap(sectors.flatMap((s) => s.mom_pct.slice(-MONTHS_SHOWN)), 0.9, 0.05);

  const columns = [
    {
      key: "label", label: "Sector",
      render: (r) => (
        <span style={{ paddingLeft: r.depth * 18, fontWeight: r.depth <= 1 ? 600 : 400, color: r.depth <= 1 ? "var(--text-primary)" : "var(--text-secondary)" }}>{r.label}</span>
      ),
    },
    { key: "level", label: "Employed", numeric: true, format: fmtJobs, color: () => "var(--text-secondary)" },
    ...months.map((m, i) => {
      const at = i - MONTHS_SHOWN;
      return {
        key: `m${i}`, label: fmtMonth(m), numeric: true,
        value: (r) => r.mom.at(at),
        format: fmtJobsChange,
        cellStyle: (_, r) => ({ background: heatColor(r.mom_pct.at(at), cap) }),
      };
    }),
    { key: "avg3", label: "3-mo avg.", numeric: true, format: fmtJobsChange, color: signColor },
    { key: "yoyLatest", label: "YoY", numeric: true, format: (x) => fmtPctPoints(x, 1), color: signColor },
  ];

  const sel = sectors.find((s) => s.id === selectedId) ?? sectors[0];
  const v = useMemo(() => {
    const s = since(sel, from);
    return { s, momCap: capped(s.dates, s.mom, fullScale), levelCap: capped(s.dates, s.values, fullScale) };
  }, [sel, from, fullScale]);

  return (
    <>
      <Panel flush title="Payroll change by sector" titleExtra={<InfoTip text="Monthly change in payroll jobs. Shading by the change in % of the sector's size, so small sectors stand out as much as big ones. Click a row for its charts." />}>
        <DataTable
          dense
          inset
          rowKey="id"
          rows={rows}
          columns={columns}
          onRowClick={(r) => setSelectedId(r.id)}
          isRowSelected={(r) => r.id === sel?.id}
        />
      </Panel>

      {sel && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(460px, 1fr))", gap: "0 var(--space-4)" }}>
          <Panel title={`${sel.label}, monthly change`} titleExtra={<OffScale peak={v.momCap.peak} format={fmtJobsChange} />} style={{ minWidth: 0 }}>
            <SignBars dates={v.s.dates} values={v.s.mom} height={260} formatValue={jobsAxis} valueRange={v.momCap.range} />
          </Panel>
          <Panel title={`${sel.label}, jobs`} titleExtra={<OffScale peak={v.levelCap.peak} format={fmtJobs} />} style={{ minWidth: 0 }}>
            <LineChart
              dates={v.s.dates}
              datasets={[{ dates: v.s.dates, data: v.s.values, borderColor: "var(--chart-1)", borderWidth: 2, label: "Jobs", lastValueVisible: true }]}
              priceFormatter={fmtJobs}
              valueRange={v.levelCap.range}
              height={260}
            />
          </Panel>
        </div>
      )}
    </>
  );
}

// ── Page ───────────────────────────────────────────────────────────────────────

export default function EmploymentPage() {
  const [tab, setTab] = useState("overview");
  const [range, setRange] = useState("5Y");
  const [fullScale, setFullScale] = useState(false);
  const q = useQuery({ queryKey: ["employment"], queryFn: () => api.get("/api/employment/series") });
  const headline = q.data?.headline;
  const sectors = q.data?.sectors;
  const from = rangeStart(headline?.PAYEMS?.dates.at(-1), range);

  return (
    <Page>
      <PageHeader title="Employment Report" subtitle="Monthly payrolls, unemployment and wages. BLS via FRED." />

      {q.isPending && <StateMessage kind="loading" />}
      {q.isError && <StateMessage kind="error">{q.error.message}</StateMessage>}

      {headline && sectors && (
        <>
          <Kpis headline={headline} />
          <Tabs tabs={[{ key: "overview", label: "Overview" }, { key: "sectors", label: "Sectors" }]} active={tab} onChange={setTab} />
          <MacroRangeBar range={range} onRange={setRange} fullScale={fullScale} onFullScale={setFullScale} />
          {tab === "overview" && <OverviewTab headline={headline} from={from} fullScale={fullScale} />}
          {tab === "sectors" && <SectorsTab sectors={sectors} from={from} fullScale={fullScale} />}
        </>
      )}
    </Page>
  );
}
