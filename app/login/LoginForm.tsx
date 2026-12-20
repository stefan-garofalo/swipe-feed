'use client';
import { useState } from 'react';

export default function LoginForm() {
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true); setErr('');
    const passcode = String(new FormData(e.currentTarget).get('passcode') || '');
    try {
      const r = await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ passcode }) });
      if (r.ok) { location.replace('/'); return; }
      setErr((await r.json().catch(() => ({}))).error || 'Sign in failed');
    } catch { setErr('No connection, try again'); }
    setBusy(false);
  }
  return (
    <main className="login">
      <form onSubmit={submit}>
        <h1>Feed</h1>
        <p>Enter your passcode.</p>
        <input name="passcode" type="password" autoComplete="current-password" autoFocus required aria-label="Passcode" />
        <button className="primary" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        <div className="err" role="alert">{err}</div>
      </form>
    </main>
  );
}
