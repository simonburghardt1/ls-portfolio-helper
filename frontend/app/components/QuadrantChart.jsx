import { fmtMonth } from "@/app/lib/format";

/**
 * Growth × inflation momentum map: four tinted quadrants and the last months as a trail, the
 * latest month as a labelled dot. SVG, scales with its container.
 *
 * Props:
 *   trail:  [{ month, growth, inflation, regime }] oldest first (the last entry is "now")
 *   states: { reflation, goldilocks, stagflation, slowdown: { label, color } }
 */
const W = 520, H = 340, PAD = 28;

// Quadrant layout: growth on x (right = rising), inflation on y (up = rising)
const QUADRANTS = [
  { key: "stagflation", x: 0, y: 0, anchor: "start" },
  { key: "reflation",   x: 1, y: 0, anchor: "end" },
  { key: "slowdown",    x: 0, y: 1, anchor: "start" },
  { key: "goldilocks",  x: 1, y: 1, anchor: "end" },
];

export default function QuadrantChart({ trail, states }) {
  if (!trail?.length) return null;
  // Symmetric axes around 0, wide enough for every point in the trail (and never tiny)
  const gMax = Math.max(1.5, ...trail.map((p) => Math.abs(p.growth))) * 1.15;
  const iMax = Math.max(0.5, ...trail.map((p) => Math.abs(p.inflation))) * 1.15;
  const x = (g) => PAD + ((g + gMax) / (2 * gMax)) * (W - 2 * PAD);
  const y = (i) => PAD + ((iMax - i) / (2 * iMax)) * (H - 2 * PAD);
  const cx = x(0), cy = y(0);
  const now = trail[trail.length - 1];
  const path = trail.map((p, k) => `${k ? "L" : "M"}${x(p.growth).toFixed(1)},${y(p.inflation).toFixed(1)}`).join(" ");

  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={`Macro regime: ${states[now.regime]?.label}, ${fmtMonth(now.month)}`}>
      {QUADRANTS.map((q) => {
        const left = q.x ? cx : PAD, top = q.y ? cy : PAD;
        const width = q.x ? W - PAD - cx : cx - PAD, height = q.y ? H - PAD - cy : cy - PAD;
        const active = q.key === now.regime;
        return (
          <g key={q.key}>
            <rect x={left} y={top} width={width} height={height} style={{ fill: states[q.key].color }} opacity={active ? 0.16 : 0.06} />
            <text
              x={q.anchor === "start" ? left + 10 : left + width - 10} y={q.y ? top + height - 10 : top + 20}
              textAnchor={q.anchor} fontSize={13} fontWeight={active ? 700 : 500}
              style={{ fill: active ? states[q.key].color : "var(--text-secondary)" }}
            >
              {states[q.key].label}
            </text>
          </g>
        );
      })}
      {/* axes */}
      <line x1={PAD} x2={W - PAD} y1={cy} y2={cy} style={{ stroke: "var(--border)" }} />
      <line x1={cx} x2={cx} y1={PAD} y2={H - PAD} style={{ stroke: "var(--border)" }} />
      <text x={W - PAD} y={H - 8} textAnchor="end" fontSize={11} style={{ fill: "var(--text-secondary)" }}>Growth rising →</text>
      <text x={PAD} y={16} fontSize={11} style={{ fill: "var(--text-secondary)" }}>↑ Inflation rising</text>
      {/* trail, older months fainter */}
      <path d={path} fill="none" style={{ stroke: "var(--text-secondary)" }} strokeWidth={1.2} opacity={0.6} />
      {trail.slice(0, -1).map((p, k) => (
        <circle key={p.month} cx={x(p.growth)} cy={y(p.inflation)} r={3}
          style={{ fill: "var(--text-secondary)" }} opacity={0.25 + (0.6 * k) / trail.length}>
          <title>{`${fmtMonth(p.month)}: ${states[p.regime]?.label}`}</title>
        </circle>
      ))}
      <circle cx={x(now.growth)} cy={y(now.inflation)} r={7} style={{ fill: states[now.regime].color, stroke: "var(--bg-surface)" }} strokeWidth={2} />
      <text x={x(now.growth)} y={y(now.inflation) - 12} textAnchor="middle" fontSize={12} fontWeight={600} style={{ fill: "var(--text-primary)" }}>
        {fmtMonth(now.month)}
      </text>
    </svg>
  );
}
