"use client";

import Button from "@/app/components/Button";
import InfoTip from "@/app/components/InfoTip";
import { RANGES } from "@/app/lib/macroRange";

const FULL_SCALE_INFO =
  "By default each chart is scaled to the history outside the Covid shock (Mar 2020 – Dec 2021), " +
  "so earlier peaks like 1982 and 2009 set the scale and the 2020 extremes run off the chart; " +
  "the cut-off value is noted in the chart title. Full scale shows everything.";

/** Range buttons (1Y … All) and the Full scale toggle, right-aligned above a page's charts. */
export default function MacroRangeBar({ range, onRange, fullScale, onFullScale }) {
  return (
    <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 4, marginBottom: "var(--space-4)" }}>
      {RANGES.map((r) => (
        <Button key={r.label} variant="range-toggle" active={range === r.label} onClick={() => onRange(r.label)}>{r.label}</Button>
      ))}
      <Button variant="range-toggle" active={fullScale} onClick={() => onFullScale(!fullScale)} style={{ marginLeft: "var(--space-3)" }}>Full scale</Button>
      <InfoTip text={FULL_SCALE_INFO} />
    </div>
  );
}
