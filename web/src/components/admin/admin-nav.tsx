"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { UserRole } from "@/types/database";
import { cn } from "@/lib/utils";
import { route } from "./ui";

const items: { href: string; label: string; admin?: boolean; countKey?: string }[] = [
  { href: "/admin", label: "Overview" },
  { href: "/admin/submissions", label: "Submissions", countKey: "submissions" },
  { href: "/admin/reports", label: "Reports", countKey: "reports" },
  { href: "/admin/apps", label: "Apps" },
  { href: "/admin/repositories", label: "Repositories", countKey: "repositories_pending" },
  { href: "/admin/packages", label: "Packages", countKey: "artifacts_flagged" },
  { href: "/admin/jobs", label: "Jobs", countKey: "jobs_failed" },
  { href: "/admin/categories", label: "Categories" },
  { href: "/admin/users", label: "People", admin: true },
  { href: "/admin/audit", label: "Audit log", admin: true },
];

export function AdminNav({ role, counts }: { role: UserRole; counts: Record<string, number> }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Staff" className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
      <ul className="flex min-w-max gap-1 border-b pb-px">
        {items
          .filter((item) => !item.admin || role === "admin")
          .map((item) => {
            const active = item.href === "/admin" ? pathname === "/admin" : pathname.startsWith(item.href);
            const count = item.countKey ? (counts[item.countKey] ?? 0) : 0;
            return (
              <li key={item.href}>
                <Link
                  href={route(item.href)}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "-mb-px flex h-10 items-center gap-1.5 border-b-2 px-3 text-sm transition-colors",
                    active ? "border-accent text-foreground" : "border-transparent text-muted hover:text-foreground",
                  )}
                >
                  {item.label}
                  {count > 0 ? (
                    <span className="rounded-full bg-accent/15 px-1.5 text-[11px] font-semibold tabular-nums text-accent">{count}</span>
                  ) : null}
                </Link>
              </li>
            );
          })}
      </ul>
    </nav>
  );
}
