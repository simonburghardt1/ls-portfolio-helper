"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import AuthCard from "@/app/components/AuthCard";
import TextInput from "@/app/components/TextInput";
import { API, api } from "@/app/lib/api";
import { useAuthStore } from "@/app/store/authStore";

export default function RegisterPage() {
  const router = useRouter();
  const setAuth = useAuthStore((s) => s.setAuth);

  const [form, setForm] = useState({ email: "", full_name: "", password: "" });
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const { access_token } = await api.post("/api/auth/register", form);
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
