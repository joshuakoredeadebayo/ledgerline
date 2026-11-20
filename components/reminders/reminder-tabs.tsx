"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

const TABS = [
  { href: "/reminders", label: "Due and overdue", exact: true },
  { href: "/reminders/budgets", label: "Budgets", exact: false },
  { href: "/reminders/settings", label: "What I'm reminded about", exact: false },
];

/** The tabs under the Reminders title. */
export function ReminderTabs() {
  const pathname = usePathname();
  return (
    <nav aria-label="Reminders sections" className="flex gap-1 border-b border-ink-100">
      {TABS.map((t) => {
        const active = t.exact ? pathname === t.href : pathname.startsWith(t.href);
        return (
          <Link
            key={t.href}
            href={t.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "-mb-px border-b-2 px-4 py-2.5 text-sm font-medium transition-colors",
              active ? "border-accent-500 text-accent-700" : "border-transparent text-ink-500 hover:text-ink-900"
            )}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}
