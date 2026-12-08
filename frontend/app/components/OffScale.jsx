import { fmtMonth } from "@/app/lib/format";

/** Panel-title note for a capped chart (see lib/macroRange): the value that runs off the chart. */
export default function OffScale({ peak, format }) {
  if (!peak) return null;
  return (
    <span style={{ fontSize: 11, color: "var(--text-disabled)", textTransform: "none", letterSpacing: 0, fontWeight: 400 }}>
      Off scale: {peak.above ? "peak" : "low"} {format(peak.value)} ({fmtMonth(peak.date)})
    </span>
  );
}

/** Several items in a Panel's titleExtra, spaced. */
export function TitleExtras({ children }) {
  return <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>{children}</span>;
}
