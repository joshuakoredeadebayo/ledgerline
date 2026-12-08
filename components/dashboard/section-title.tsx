import { cn } from "@/lib/utils";

const TONES = {
  blue: "bg-accent-50 text-accent-600",
  navy: "bg-navy-900 text-white",
  amber: "bg-status-pendingBg text-status-pending",
  green: "bg-status-matchedBg text-status-matched",
  red: "bg-status-exceptionBg text-status-exception",
} as const;

/** A card heading with a small coloured icon tile, so each section is recognisable at a glance. */
export function SectionTitle({ icon, children, tone = "blue", className }: { icon: React.ReactNode; children: React.ReactNode; tone?: keyof typeof TONES; className?: string }) {
  return (
    <div className={cn("flex items-center gap-2.5", className)}>
      <span className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-lg", TONES[tone])}>{icon}</span>
      <h2 className="text-[0.9375rem] font-semibold text-ink-900">{children}</h2>
    </div>
  );
}
