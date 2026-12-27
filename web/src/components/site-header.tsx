import Link from "next/link";
import { Bell, Library, LogIn, Shield } from "lucide-react";
import { site } from "@/config/site";

export function SiteHeader({ signedIn, isStaff = false, unread = 0 }: { signedIn: boolean; isStaff?: boolean; unread?: number }) {
  return (
    <header className="sticky top-0 z-40 border-b bg-background/75 backdrop-blur-xl supports-[backdrop-filter]:bg-background/60">
      <div className="safe-x mx-auto flex h-14 max-w-6xl items-center gap-6">
        <Link href="/" className="flex items-center gap-2 font-display text-[17px] font-semibold tracking-tight">
          <span aria-hidden className="grid size-7 place-items-center rounded-[9px] bg-accent text-accent-foreground">
            <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2.4">
              <path d="M5 12l4 4 10-10" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </span>
          {site.shortName}
        </Link>
        <nav className="hidden items-center gap-5 text-sm text-muted sm:flex">
          <Link href="/apps" className="hover:text-foreground">
            Catalogue
          </Link>
          <Link href="/categories" className="hover:text-foreground">
            Categories
          </Link>
          <Link href="/repositories" className="hover:text-foreground">
            Repositories
          </Link>
          <Link href="/about" className="hover:text-foreground">
            How we verify
          </Link>
          {signedIn ? (
            <Link href="/submit" className="hover:text-foreground">
              Submit
            </Link>
          ) : null}
        </nav>
        <div className="ml-auto flex items-center gap-2">
          {isStaff ? (
            <Link href="/admin" className="inline-flex size-9 items-center justify-center rounded-full border text-muted hover:bg-surface-raised hover:text-foreground" aria-label="Staff area">
              <Shield className="size-4" aria-hidden />
            </Link>
          ) : null}
          {signedIn ? (
            <Link
              href="/notifications"
              className="relative inline-flex size-9 items-center justify-center rounded-full border text-muted hover:bg-surface-raised hover:text-foreground"
              aria-label={unread > 0 ? `Notifications, ${unread} unread` : "Notifications"}
            >
              <Bell className="size-4" aria-hidden />
              {unread > 0 ? (
                <span className="absolute -top-1 -right-1 min-w-4 rounded-full bg-accent px-1 text-center text-[10px] leading-4 font-semibold text-accent-foreground tabular-nums">
                  {unread > 99 ? "99+" : unread}
                </span>
              ) : null}
            </Link>
          ) : null}
          {signedIn ? (
            <Link href="/library" className="inline-flex h-9 items-center gap-2 rounded-full border px-3 text-sm hover:bg-surface-raised">
              <Library className="size-4" aria-hidden /> Library
            </Link>
          ) : (
            <Link href="/sign-in" className="inline-flex h-9 items-center gap-2 rounded-full bg-accent px-4 text-sm font-medium text-accent-foreground hover:bg-accent-strong">
              <LogIn className="size-4" aria-hidden /> Sign in
            </Link>
          )}
        </div>
      </div>
    </header>
  );
}

export function MobileTabBar() {
  const item = "flex flex-1 flex-col items-center gap-0.5 py-2 text-[11px] text-muted active:text-foreground";
  return (
    <nav aria-label="Primary" className="safe-bottom fixed inset-x-0 bottom-0 z-40 border-t bg-background/80 backdrop-blur-xl sm:hidden">
      <div className="flex">
        <Link href="/" className={item}>
          <svg aria-hidden viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" /></svg>
          Today
        </Link>
        <Link href="/apps" className={item}>
          <svg aria-hidden viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="1.8"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
          Search
        </Link>
        <Link href="/categories" className={item}>
          <svg aria-hidden viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="1.8"><rect x="3" y="3" width="7" height="7" rx="2" /><rect x="14" y="3" width="7" height="7" rx="2" /><rect x="3" y="14" width="7" height="7" rx="2" /><rect x="14" y="14" width="7" height="7" rx="2" /></svg>
          Browse
        </Link>
        <Link href="/library" className={item}>
          <svg aria-hidden viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M4 4h4v16H4zM10 4h4v16h-4zM16 5l4 1-3 14-4-1z" /></svg>
          Library
        </Link>
      </div>
    </nav>
  );
}
