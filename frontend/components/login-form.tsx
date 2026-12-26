"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Eye, EyeOff, Loader2 } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import type z from "zod";

import { loginSchema } from "@/app/schemas/auth";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PRODUCT } from "@/config/product";
import { UPSTREAM_UNAVAILABLE_MESSAGE, authMessage } from "@/lib/auth-messages";
import { sanitizeNextPath } from "@/lib/jwt-claims";
import { markSessionFresh } from "@/lib/session-client";
import { cn } from "@/lib/utils";

type ApiErrorBody = { error?: string; code?: string };

function LoginFormInner({ className, ...props }: React.ComponentProps<"form">) {
  const [showPassword, setShowPassword] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const router = useRouter();
  // `sanitizeNextPath` blocks open redirects (?next=//evil.com).
  const nextUrl = sanitizeNextPath(useSearchParams().get("next")) ?? "/chat";

  const form = useForm<z.infer<typeof loginSchema>>({
    resolver: zodResolver(loginSchema),
    defaultValues: { user: "", password: "" },
  });

  async function onSubmit(data: z.infer<typeof loginSchema>) {
    setServerError(null);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier: data.user, password: data.password }),
      });

      // OTP enabled on the backend (OTP_ENABLED=True): Django answered 202.
      // The temp token stays in an httpOnly cookie: nothing to do in JS.
      if (res.status === 202) {
        router.push(`/2fa?next=${encodeURIComponent(nextUrl)}`);
        return;
      }

      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as ApiErrorBody | null;
        if (res.status === 429) setServerError("Too many attempts. Try again in a minute.");
        // A server outage must NEVER be displayed as "invalid credentials".
        else if (res.status >= 500) setServerError(authMessage(body, UPSTREAM_UNAVAILABLE_MESSAGE));
        else setServerError(authMessage(body, "Wrong username or password."));
        return;
      }

      // Remember when the access token expires (a duration, nothing sensitive)
      // so the session is renewed BEFORE the first 401.
      const ok = (await res.json().catch(() => null)) as { expiresIn?: number } | null;
      markSessionFresh(ok?.expiresIn ?? 900);
      router.push(nextUrl);
      router.refresh();
    } catch {
      setServerError("Network error. Is the backend running?");
    }
  }

  return (
    <form onSubmit={form.handleSubmit(onSubmit)} className={cn("flex flex-col gap-6", className)} noValidate {...props}>
      <FieldGroup>
        <div className="flex flex-col items-center gap-1.5 text-center">
          <h1 className="font-serif text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-50">Welcome back</h1>
          <p className="text-sm text-balance text-slate-500 dark:text-slate-400">
            Sign in to {PRODUCT.name} to continue your reading journey.
          </p>
        </div>

        {serverError && (
          <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {serverError}
          </div>
        )}

        <Controller
          name="user"
          control={form.control}
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor="user">Username or e-mail</FieldLabel>
              <Input
                id="user"
                type="text"
                placeholder="admin"
                autoComplete="username"
                autoFocus
                aria-invalid={fieldState.invalid}
                className="h-10 rounded-xl border-slate-200 bg-slate-50/70 focus-visible:bg-white dark:border-slate-700 dark:bg-slate-950/40"
                {...field}
              />
              {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
            </Field>
          )}
        />

        <Controller
          name="password"
          control={form.control}
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor="password">Password</FieldLabel>
              <div className="relative">
                <Input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  aria-invalid={fieldState.invalid}
                  className="h-10 rounded-xl border-slate-200 bg-slate-50/70 pr-10 focus-visible:bg-white dark:border-slate-700 dark:bg-slate-950/40"
                  placeholder="••••••••"
                  {...field}
                />
                <button
                  type="button"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                </button>
              </div>
              {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
            </Field>
          )}
        />

        <Field>
          <Button type="submit" disabled={form.formState.isSubmitting} className="h-10 rounded-xl shadow-sm shadow-indigo-600/20">
            {form.formState.isSubmitting ? (
              <>
                <Loader2 className="size-4 animate-spin" /> Signing in...
              </>
            ) : (
              "Sign in"
            )}
          </Button>
        </Field>

        <Field>
          <FieldDescription className="text-center">
            Demo accounts after <code>seed_demo_users</code>: <code>admin</code> / <code>Student12345</code>
          </FieldDescription>
        </Field>
      </FieldGroup>
    </form>
  );
}

export function LoginForm(props: React.ComponentProps<"form">) {
  // useSearchParams needs a Suspense boundary in the App Router.
  return (
    <Suspense fallback={<div className="h-96 animate-pulse rounded-xl bg-muted/50" />}>
      <LoginFormInner {...props} />
    </Suspense>
  );
}
