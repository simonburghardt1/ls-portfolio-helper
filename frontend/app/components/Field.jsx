/**
 * A small uppercase label above a form control — the one label-over-control look used by
 * Select, TextInput, AssetSelector and PortfolioPicker, so they line up in a PageHeader's
 * `actions` slot or a form row.
 *
 * Props:
 *   label:    the label (string or node); without one, the children are returned as they are
 *   children: the control
 *   style:    extra style for the wrapping <label>
 *   as:       wrapping element, "label" (default) or "div" when the control isn't a single input
 */
export const FIELD_LABEL_STYLE = {
  fontSize: 11, color: "var(--text-secondary)", textTransform: "uppercase", letterSpacing: "0.05em",
};

export default function Field({ label, children, style, as: Tag = "label" }) {
  if (label == null) return children;
  return (
    <Tag style={{ display: "flex", flexDirection: "column", gap: 6, ...style }}>
      <span style={FIELD_LABEL_STYLE}>{label}</span>
      {children}
    </Tag>
  );
}
