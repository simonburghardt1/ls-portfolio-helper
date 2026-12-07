"use client";

import { useState } from "react";
import GoogleButton, { GOOGLE_SIGN_IN } from "./GoogleButton";
import { api } from "@/app/lib/api";
import { useAuthStore } from "@/app/store/authStore";

/**
 * Sidebar line under "Signed in as": links a Google account to the signed-in account, so it
 * can also sign in with Google when the Google address differs from the account's email.
 * Shows "Google connected" once linked; nothing while Google sign-in isn't configured.
 */
export default function GoogleConnect() {
  const token = useAuthStore((s) => s.token);
  const user = useAuthStore((s) => s.user);
  const setAuth = useAuthStore((s) => s.setAuth);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState(null);

  if (!GOOGLE_SIGN_IN || !token || !user) return null;
  if (user.google_linked) {
    return <div style={{ fontSize: 12, color: "var(--text-secondary)", marginTop: 4 }}>Google connected</div>;
  }

  async function link(credential) {
    setError(null);
    try {
      const me = await api.post("/api/auth/google/link", { credential });
      setAuth(token, me);
      setOpen(false);
    } catch (e) {
      setError(e.message);
    }
  }

  return (
    <div style={{ marginTop: 6 }}>
      {!open ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          style={{ background: "none", border: "none", padding: 0, cursor: "pointer", fontSize: 12, color: "var(--text-secondary)", textDecoration: "underline" }}
        >
          Connect Google account
        </button>
      ) : (
        <GoogleButton text="continue_with" onCredential={link} />
      )}
      {error && <div style={{ fontSize: 12, color: "var(--negative)", marginTop: 6 }}>{error}</div>}
    </div>
  );
}
