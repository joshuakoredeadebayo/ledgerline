"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

const TABS = [
  { href: "/inventory", label: "Items", match: (p: string) => p === "/inventory" || p.startsWith("/inventory/items") },
  { href: "/inventory/movements", label: "Movements", match: (p: string) => p.startsWith("/inventory/movements") },
  { href: "/inventory/valuation", label: "Stock value", match: (p: string) => p.startsWith("/inventory/valuation") },
  { href: "/inventory/post", label: "Post to books", match: (p: string) => p.startsWith("/inventory/post") },
  { href: "/inventory/import", label: "Import", match: (p: string) => p.startsWith("/inventory/import") },
  { href: "/inventory/settings", label: "Settings", match: (p: string) => p.startsWith("/inventory/settings") },
];

/** The tabs under the Inventory title. */
export function InventoryTabs() {
  const pathname = usePathname();
  return (
    <nav aria-label="Inventory sections" className="flex gap-1 overflow-x-auto border-b border-ink-100 print:hidden">
      {TABS.map((t) => {
        const active = t.match(pathname);
        return (
          <Link
            key={t.href}
            href={t.href}
            aria-current={active ? "page" : undefined}
            className={cn("-mb-px whitespace-nowrap border-b-2 px-4 py-2.5 text-sm font-medium transition-colors", active ? "border-accent-500 text-accent-700" : "border-transparent text-ink-500 hover:text-ink-900")}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}
