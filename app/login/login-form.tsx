"use client";
import { useState } from "react";
import { field, parseJson } from "@/lib/json";
import type { Json } from "@/lib/json";

const LoginForm = () => {
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusy(true);
    setErr("");
    const passcode = String(new FormData(e.currentTarget).get("passcode") || "");
    try {
      const r = await fetch("/api/auth/login", {
        body: JSON.stringify({ passcode }),
        headers: { "content-type": "application/json" },
        method: "POST",
      });
      if (r.ok) {
        location.replace("/");
        return;
      }
      const reply: Json = await r
        .text()
        .then(parseJson)
        .catch(() => ({}));
      setErr(String(field(reply, "error") || "Sign in failed"));
    } catch {
      setErr("No connection, try again");
    }
    setBusy(false);
  };
  return (
    <main className="login">
      <form onSubmit={submit}>
        <h1>Feed</h1>
        <p>Enter your passcode.</p>
        <input
          name="passcode"
          type="password"
          autoComplete="current-password"
          autoFocus
          required
          aria-label="Passcode"
        />
        <button className="primary" disabled={busy} type="submit">
          {busy ? "Signing in…" : "Sign in"}
        </button>
        <div className="err" role="alert">
          {err}
        </div>
      </form>
    </main>
  );
};

export default LoginForm;
