"use client";

import { useActionState } from "react";
import { updatePassword } from "@/lib/actions/auth";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

export function ResetPasswordForm() {
  const [state, formAction, pending] = useActionState(updatePassword, null);

  return (
    <form action={formAction} className="flex flex-col gap-4">
      <Input name="password" type="password" label="New password" error={state?.fieldErrors?.password} autoComplete="new-password" required minLength={10} />
      <Input name="confirm" type="password" label="Type it again" error={state?.fieldErrors?.confirm} autoComplete="new-password" required minLength={10} />
      <p className="text-xs text-ink-500">At least 10 characters. Avoid common passwords and anything with your email in it.</p>
      {state?.error && (
        <p role="alert" className="text-sm text-status-exception">
          {state.error}
        </p>
      )}
      <Button type="submit" loading={pending} className="w-full">
        Save new password
      </Button>
    </form>
  );
}
