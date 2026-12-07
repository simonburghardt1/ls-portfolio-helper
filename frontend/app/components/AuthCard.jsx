import Link from "next/link";
import Button from "./Button";

/**
 * The frame of the sign-in and register pages: the app's name, a title with its one-line
 * subtitle, the form in a panel, an error line, the submit button and a link to the other page.
 *
 * Props:
 *   title, subtitle
 *   onSubmit:    form submit handler (gets the event)
 *   submitLabel, busyLabel, busy: the submit button and its in-progress text
 *   error:       message shown above the button, or null
 *   footer:      { text, linkLabel, href } — e.g. "No account?" → Create one
 *   alternative: optional node under the submit button, after an "or" divider
 *                (the Google button)
 *   children:    the fields
 */
export default function AuthCard({ title, subtitle, onSubmit, submitLabel, busyLabel, busy, error, footer, alternative, children }) {
  return (
    <main style={{ minHeight: "100vh", background: "var(--bg-base)", display: "flex", alignItems: "center", justifyContent: "center", padding: "0 var(--space-4)" }}>
      <div style={{ width: "100%", maxWidth: 380 }}>
        <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: "0.12em", textTransform: "uppercase", color: "var(--text-secondary)", marginBottom: "var(--space-4)" }}>
          PM Workbench
        </div>
        <h1 style={{ fontSize: 28, fontWeight: 700, color: "var(--text-primary)", margin: "0 0 6px" }}>{title}</h1>
        <p style={{ fontSize: 14, color: "var(--text-secondary)", margin: "0 0 var(--space-5)" }}>{subtitle}</p>

        <form
          onSubmit={onSubmit}
          style={{
            display: "flex", flexDirection: "column", gap: "var(--space-4)",
            background: "var(--bg-surface)", border: "1px solid var(--border)", borderRadius: "var(--radius-none)",
            padding: "var(--space-5)",
          }}
        >
          {children}
          {error && <div role="alert" style={{ fontSize: 13, color: "var(--negative)" }}>{error}</div>}
          <Button type="submit" variant="primary" disabled={busy} style={{ width: "100%" }}>
            {busy ? busyLabel : submitLabel}
          </Button>
          {alternative && <Alternative>{alternative}</Alternative>}
        </form>

        <p style={{ fontSize: 13, color: "var(--text-secondary)", marginTop: "var(--space-4)" }}>
          {footer.text}{" "}
          <Link href={footer.href} style={{ color: "var(--text-primary)" }}>{footer.linkLabel}</Link>
        </p>
      </div>
    </main>
  );
}

/** "or" divider above another way to sign in. */
function Alternative({ children }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-4)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "var(--space-3)", fontSize: 12, color: "var(--text-secondary)" }}>
        <span style={{ flex: 1, height: 1, background: "var(--border)" }} />
        or
        <span style={{ flex: 1, height: 1, background: "var(--border)" }} />
      </div>
      {children}
    </div>
  );
}
