import Field from "./Field";

/**
 * Single-line text (or number) input with the same look as Select, optionally under a Field label.
 *
 * Props:
 *   label:     optional label above the input (see Field)
 *   value, onChange: controlled value; onChange gets the new string, not the event
 *   onEnter:   called on Enter (the key press doesn't submit a surrounding form)
 *   onBlur:    called with the current value when the input loses focus
 *   width:     px or any CSS width (default 220)
 *   mono:      monospace font, e.g. for tickers and numbers
 *   uppercase: shows the text in capitals (the value itself is unchanged)
 *   type, placeholder, autoFocus, step, min, max, ariaLabel, required, minLength,
 *   autoComplete: passed to the <input>
 *   style:     extra style for the input
 */
const INPUT_STYLE = {
  background: "var(--bg-surface)", border: "1px solid var(--border)", borderRadius: "var(--radius-none)",
  color: "var(--text-primary)", fontFamily: "var(--font-family-sans)", fontSize: 13,
  padding: "6px 10px", maxWidth: "100%", boxSizing: "border-box",
};

export default function TextInput({
  label, value, onChange, onEnter, onBlur, width = 220, mono = false, uppercase = false,
  type = "text", placeholder, autoFocus, step, min, max, ariaLabel, required, minLength, autoComplete, style,
}) {
  const input = (
    <input
      type={type}
      value={value ?? ""}
      onChange={(e) => onChange(e.target.value)}
      onBlur={onBlur ? (e) => onBlur(e.target.value) : undefined}
      onKeyDown={onEnter ? (e) => { if (e.key === "Enter") { e.preventDefault(); onEnter(e.target.value); } } : undefined}
      placeholder={placeholder}
      autoFocus={autoFocus}
      step={step} min={min} max={max}
      required={required} minLength={minLength} autoComplete={autoComplete}
      spellCheck={false}
      aria-label={label ? undefined : ariaLabel}
      style={{
        ...INPUT_STYLE,
        width,
        ...(mono ? { fontFamily: "var(--font-family-mono)" } : null),
        ...(uppercase ? { textTransform: "uppercase" } : null),
        ...style,
      }}
    />
  );
  return <Field label={label}>{input}</Field>;
}
