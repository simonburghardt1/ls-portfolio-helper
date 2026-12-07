"use client";

import DataTable from "@/app/components/DataTable";

/**
 * Rank × period grid: each column is a period, each row a rank, each cell the entry ranked
 * there. Selected entries are outlined in their colour and the rest dimmed, so they can be
 * followed across the periods. Used by Performance Rankings and the ISM vs Market tab.
 *
 * Props:
 *   periods:  [{ key, title, subtitle?, live?, cells: [{ key, text, background? } | null] }],
 *             cells in rank order
 *   labelOf:  { entry key → label }; titleOf: optional longer labels for the tooltip
 *   colors:   { entry key → outline colour }
 *   selected: Set of selected entry keys
 *   onSelect: optional (entry key) => void — makes the cells clickable
 *   onCellContextMenu: optional (entry key, event) => void — right-click on a cell
 *   cellWidth: max width of a cell's label in px (default 130)
 */
export default function RankingGrid({ periods, labelOf, titleOf = labelOf, colors, selected, onSelect, onCellContextMenu, cellWidth = 130 }) {
  const ranks = Math.max(0, ...periods.map((p) => p.cells.length));
  const rows = Array.from({ length: ranks }, (_, r) => ({
    rank: r + 1,
    ...Object.fromEntries(periods.map((p) => [p.key, p.cells[r] ?? null])),
  }));

  const columns = [
    { key: "rank", label: "#", width: 36, color: () => "var(--text-disabled)" },
    ...periods.map((p) => ({
      key: p.key,
      align: "center",
      label: <PeriodHead title={p.title} subtitle={p.subtitle} live={p.live} />,
      render: (row) => (
        <RankCell
          cell={row[p.key]}
          label={labelOf[row[p.key]?.key]}
          title={titleOf[row[p.key]?.key]}
          on={selected.has(row[p.key]?.key)}
          onSelect={onSelect}
          onContextMenu={onCellContextMenu}
          width={cellWidth}
        />
      ),
      cellStyle: (_, row) => {
        const cell = row[p.key];
        if (!cell) return {};
        const on = selected.has(cell.key);
        return {
          background: cell.background,
          boxShadow: on ? `inset 0 0 0 2px ${colors[cell.key]}` : undefined,
          opacity: selected.size && !on ? 0.3 : 1,
        };
      },
    })),
  ];

  return <DataTable dense stickyFirstColumn rowKey="rank" rows={rows} columns={columns} />;
}

/** Column header: period label (marked when live) over an optional date line. */
export function PeriodHead({ title, subtitle, live }) {
  return (
    <span style={{ display: "inline-flex", flexDirection: "column", alignItems: "center", gap: 1, textTransform: "none", letterSpacing: 0 }}>
      <span style={{ color: live ? "var(--caution)" : "var(--text-primary)", whiteSpace: "nowrap" }}>{title}{live ? " · live" : ""}</span>
      {subtitle && <span style={{ fontWeight: 400, color: "var(--text-disabled)", whiteSpace: "nowrap" }}>{subtitle}</span>}
    </span>
  );
}

function RankCell({ cell, label, title, on, onSelect, onContextMenu, width }) {
  if (!cell) return null;
  const Tag = onSelect ? "button" : "span";
  return (
    <Tag
      title={title}
      onContextMenu={onContextMenu ? (e) => onContextMenu(cell.key, e) : undefined}
      {...(onSelect ? { type: "button", onClick: () => onSelect(cell.key), "aria-pressed": on } : {})}
      style={{
        display: "inline-flex", flexDirection: "column", alignItems: "center", gap: 1, maxWidth: width,
        ...(onSelect ? { background: "none", border: "none", padding: 0, font: "inherit", cursor: "pointer" } : null),
      }}
    >
      <span style={{ color: "var(--text-primary)", fontWeight: on ? 600 : 400, maxWidth: "100%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{label}</span>
      <span style={{ fontFamily: "var(--font-family-mono)", fontSize: 11.5, color: "var(--text-secondary)", whiteSpace: "nowrap" }}>{cell.text}</span>
    </Tag>
  );
}
