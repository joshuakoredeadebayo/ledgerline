import { ResetPasswordForm } from "@/components/auth/reset-password-form";

export default function ResetPasswordPage() {
  return (
    <div className="mx-auto mt-10 max-w-md rounded-2xl border border-ink-100 bg-white p-8 shadow-subtle">
      <h1 className="mb-1 text-xl font-semibold text-ink-900">Choose a new password</h1>
      <p className="mb-6 text-sm text-ink-500">You&apos;ll be signed out everywhere else once it&apos;s saved.</p>
      <ResetPasswordForm />
    </div>
  );
}
