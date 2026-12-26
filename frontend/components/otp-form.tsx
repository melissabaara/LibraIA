"use client";

import { Loader2, ShieldCheck } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useRef, useState } from "react";

import { otpSchema } from "@/app/schemas/auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { authMessage } from "@/lib/auth-messages";
import { sanitizeNextPath } from "@/lib/jwt-claims";
import { markSessionFresh } from "@/lib/session-client";

const DIGITS = 6;
const RESEND_COOLDOWN_S = 60;

/**
 * Second step of the sign-in, only reached when the backend runs with
 * `OTP_ENABLED=True`. The temp token lives in an httpOnly cookie: this form only
 * ever sends the 6 digits.
 */
export function OtpForm() {
  const router = useRouter();
  const nextUrl = sanitizeNextPath(useSearchParams().get("next")) ?? "/chat";

  const [values, setValues] = useState<string[]>(Array(DIGITS).fill(""));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const inputs = useRef<(HTMLInputElement | null)[]>([]);

  const code = values.join("");

  function setDigit(index: number, raw: string) {
    if (!/^\d*$/.test(raw)) return;
    const next = [...values];
    next[index] = raw.slice(-1);
    setValues(next);
    setError(null);
    if (raw && index < DIGITS - 1) inputs.current[index + 1]?.focus();
  }

  function onPaste(event: React.ClipboardEvent) {
    const pasted = event.clipboardData.getData("text").replace(/\D/g, "").slice(0, DIGITS);
    if (!pasted) return;
    event.preventDefault();
    setValues(Array.from({ length: DIGITS }, (_, i) => pasted[i] ?? ""));
  }

  async function verify(event: React.FormEvent) {
    event.preventDefault();
    const parsed = otpSchema.safeParse({ code });
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? "Invalid code");

    setBusy(true);
    try {
      const res = await fetch("/api/auth/2fa/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        if (body?.code === "invalid_temp_token") setTimeout(() => router.push("/login"), 1500);
        return setError(res.status >= 500 ? "Server unavailable. Try again in a moment." : authMessage(body, "Invalid code."));
      }
      markSessionFresh(body?.expiresIn ?? 900);
      router.push(nextUrl);
      router.refresh();
    } catch {
      setError("Network error. Check your connection.");
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    if (cooldown > 0) return;
    const res = await fetch("/api/auth/2fa/send", { method: "POST" }).catch(() => null);
    if (!res?.ok) {
      const body = await res?.json().catch(() => null);
      return setError(authMessage(body, "Could not resend the code."));
    }
    setValues(Array(DIGITS).fill(""));
    inputs.current[0]?.focus();
    setCooldown(RESEND_COOLDOWN_S);
    const timer = setInterval(() => setCooldown((s) => (s <= 1 ? (clearInterval(timer), 0) : s - 1)), 1000);
  }

  return (
    <form onSubmit={verify} className="flex flex-col gap-6" noValidate>
      <div className="flex flex-col items-center gap-2 text-center">
        <div className="flex size-12 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-300">
          <ShieldCheck className="size-6" />
        </div>
        <h1 className="font-serif text-3xl font-bold tracking-tight">Two-step verification</h1>
        <p className="text-sm text-balance text-muted-foreground">
          A 6-digit code was sent to your e-mail address. In development, open Mailpit on{" "}
          <code>http://localhost:8025</code>.
        </p>
      </div>

      {error && (
        <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-center text-sm text-destructive">
          {error}
        </div>
      )}

      <div className="flex items-center justify-center gap-2" onPaste={onPaste}>
        {values.map((value, i) => (
          <Input
            key={i}
            ref={(el) => {
              inputs.current[i] = el;
            }}
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={1}
            value={value}
            onChange={(e) => setDigit(i, e.target.value)}
            onKeyDown={(e) => e.key === "Backspace" && !values[i] && i > 0 && inputs.current[i - 1]?.focus()}
            onFocus={(e) => e.target.select()}
            className="size-12 rounded-xl border-slate-200 bg-slate-50/70 text-center text-xl font-bold dark:border-slate-700 dark:bg-slate-950/40"
            aria-label={`Digit ${i + 1}`}
            disabled={busy}
          />
        ))}
      </div>

      <Button type="submit" disabled={code.length !== DIGITS || busy} className="h-11 rounded-xl shadow-sm shadow-indigo-600/20">
        {busy ? (
          <>
            <Loader2 className="size-4 animate-spin" /> Verifying...
          </>
        ) : (
          "Verify"
        )}
      </Button>

      <div className="flex flex-col items-center gap-2 text-sm">
        <Button type="button" variant="link" onClick={resend} disabled={cooldown > 0}>
          {cooldown > 0 ? `Resend in ${cooldown}s` : "Resend the code"}
        </Button>
        <button type="button" onClick={() => router.push("/login")} className="text-muted-foreground underline-offset-4 hover:underline">
          Back to sign-in
        </button>
      </div>
    </form>
  );
}
