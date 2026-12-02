"use client";

import { useActionState } from "react";
import Link from "next/link";
import { requestPasswordReset } from "@/lib/actions/auth";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

export function ForgotPasswordForm({ expired }: { expired: boolean }) {
  const [state, formAction, pending] = useActionState(requestPasswordReset, null);

  return (
    <>
      <h1 className="mb-1 text-xl font-semibold text-ink-900">Reset your password</h1>
      <p className="mb-6 text-sm text-ink-500">Enter your email and we&apos;ll send you a link to choose a new password.</p>

      {expired && !state && (
        <p role="alert" className="mb-4 rounded-lg bg-status-pendingBg px-3 py-2.5 text-sm text-ink-800">
          That link has expired or was already used. Request a new one below.
        </p>
      )}

      <form action={formAction} className="flex flex-col gap-4">
        <Input name="email" type="email" label="Email" placeholder="you@company.com" error={state?.fieldErrors?.email} autoComplete="email" required />
        {state?.error && (
          <p role="alert" className="text-sm text-status-exception">
            {state.error}
          </p>
        )}
        {state?.success && (
          <p role="status" className="rounded-lg bg-status-matchedBg px-3 py-2.5 text-sm text-ink-800">
            {state.success}
          </p>
        )}
        <Button type="submit" loading={pending} className="mt-1 w-full">
          Send reset link
        </Button>
      </form>

      <p className="mt-6 text-center text-sm text-ink-500">
        <Link href="/login" className="font-medium text-accent-600 hover:text-accent-700">
          Back to sign in
        </Link>
      </p>
    </>
  );
}
