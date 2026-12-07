"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import AuthCard from "@/app/components/AuthCard";
import TextInput from "@/app/components/TextInput";
import GoogleButton, { GOOGLE_SIGN_IN } from "@/app/components/GoogleButton";
import { API, api } from "@/app/lib/api";
import { useAuthStore } from "@/app/store/authStore";

export default function RegisterPage() {
  const router = useRouter();
  const setAuth = useAuthStore((s) => s.setAuth);

  const [form, setForm] = useState({ email: "", full_name: "", password: "" });
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);

  // Both ways in (form, Google) end the same way: store the token and the user, go on.
  async function signIn(getToken) {
    setError(null);
    setLoading(true);
    try {
      const { access_token } = await getToken();
      const me = await fetch(`${API}/api/auth/me`, {
        headers: { Authorization: `Bearer ${access_token}` },
      }).then((r) => r.json());
      setAuth(access_token, me);
      router.push("/");
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  function handleSubmit(e) {
    e.preventDefault();
    signIn(() => api.post("/api/auth/register", form));
  }

  const handleGoogle = (credential) => signIn(() => api.post("/api/auth/google", { credential, remember_me: true }));

  return (
    <AuthCard
      title="Create account"
      subtitle="Start tracking your portfolio"
      onSubmit={handleSubmit}
      submitLabel="Create account"
      busyLabel="Creating account…"
      busy={loading}
      error={error}
      footer={{ text: "Already have an account?", linkLabel: "Sign in", href: "/login" }}
      alternative={GOOGLE_SIGN_IN ? <GoogleButton text="signup_with" onCredential={handleGoogle} /> : null}
    >
      <TextInput
        label="Full name" required autoComplete="name" width="100%" placeholder="John Doe"
        value={form.full_name} onChange={(full_name) => setForm({ ...form, full_name })}
      />
      <TextInput
        label="Email" type="email" required autoComplete="email" width="100%" placeholder="you@example.com"
        value={form.email} onChange={(email) => setForm({ ...form, email })}
      />
      <TextInput
        label="Password" type="password" required minLength={8} autoComplete="new-password" width="100%" placeholder="At least 8 characters"
        value={form.password} onChange={(password) => setForm({ ...form, password })}
      />
    </AuthCard>
  );
}
