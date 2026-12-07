"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import AuthCard from "@/app/components/AuthCard";
import TextInput from "@/app/components/TextInput";
import GoogleButton, { GOOGLE_SIGN_IN } from "@/app/components/GoogleButton";
import { API, api } from "@/app/lib/api";
import { useAuthStore } from "@/app/store/authStore";

export default function LoginPage() {
  const router = useRouter();
  const setAuth = useAuthStore((s) => s.setAuth);

  const [form, setForm] = useState({ email: "", password: "", remember_me: true });
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const [next, setNext] = useState("/");

  // Plain window.location (not next/navigation's useSearchParams) so this page
  // doesn't need a Suspense boundary just to read one query flag. Read it in an
  // effect, not a lazy useState initializer — computing it during the initial
  // render diverges from the server-rendered (window-less) markup and trips a
  // hydration mismatch.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("expired")) {
      setError("Your session has expired. Please sign in again.");
    }
    // Return to the page that sent us here — internal paths only (no open redirect)
    const n = params.get("next");
    if (n && n.startsWith("/") && !n.startsWith("//")) setNext(n);
  }, []);

  // Both ways in (password, Google) end the same way: store the token and the user, go on.
  async function signIn(getToken) {
    setError(null);
    setLoading(true);
    try {
      const { access_token } = await getToken();
      const me = await fetch(`${API}/api/auth/me`, {
        headers: { Authorization: `Bearer ${access_token}` },
      }).then((r) => r.json());
      setAuth(access_token, me);
      router.push(next);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  function handleSubmit(e) {
    e.preventDefault();
    signIn(() => api.post("/api/auth/login", form));
  }

  const handleGoogle = (credential) =>
    signIn(() => api.post("/api/auth/google", { credential, remember_me: form.remember_me }));

  return (
    <AuthCard
      title="Welcome back"
      subtitle="Sign in to your account"
      onSubmit={handleSubmit}
      submitLabel="Sign in"
      busyLabel="Signing in…"
      busy={loading}
      error={error}
      footer={{ text: "No account?", linkLabel: "Create one", href: "/register" }}
      alternative={GOOGLE_SIGN_IN ? <GoogleButton text="signin_with" onCredential={handleGoogle} /> : null}
    >
      <TextInput
        label="Email" type="email" required autoComplete="email" width="100%" placeholder="you@example.com"
        value={form.email} onChange={(email) => setForm({ ...form, email })}
      />
      <TextInput
        label="Password" type="password" required autoComplete="current-password" width="100%"
        value={form.password} onChange={(password) => setForm({ ...form, password })}
      />
      {/* Ticked: the backend issues a 30-day token instead of a 24-hour one */}
      <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, color: "var(--text-secondary)", cursor: "pointer" }}>
        <input
          type="checkbox"
          checked={form.remember_me}
          onChange={(e) => setForm({ ...form, remember_me: e.target.checked })}
          style={{ margin: 0, cursor: "pointer", accentColor: "var(--text-primary)" }}
        />
        Remember me
      </label>
    </AuthCard>
  );
}
