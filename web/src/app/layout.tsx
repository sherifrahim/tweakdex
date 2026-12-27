import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { MobileTabBar, SiteHeader } from "@/components/site-header";
import { site } from "@/config/site";
import { isPublicPath, WALL_PATH_HEADER } from "@/lib/access";
import { getCurrentUser, getViewerRole, roleAtLeast } from "@/lib/auth";
import { unreadNotificationCount } from "@/lib/library/queries";
import { publicEnv } from "@/lib/env";
import "./globals.css";

// Every page reads the session and needs the per-request CSP nonce, so nothing is prerendered.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  metadataBase: new URL(publicEnv.NEXT_PUBLIC_SITE_URL),
  title: { default: site.name, template: `%s · ${site.name}` },
  description: site.description,
  appleWebApp: { capable: true, title: site.shortName, statusBarStyle: "black-translucent" },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#16171f" },
    { media: "(prefers-color-scheme: light)", color: "#fbfbfd" },
  ],
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const { supabase, user } = await getCurrentUser();
  // Server-side half of the private-site wall. getCurrentUser already treats accounts outside
  // ALLOWED_EMAILS as signed out. The path comes from proxy.ts; without it, fail closed.
  const path = (await headers()).get(WALL_PATH_HEADER);
  const locked = !user && (path === null || !isPublicPath(path));
  if (locked && path !== null) {
    redirect((path === "/" ? "/sign-in" : `/sign-in?next=${encodeURIComponent(path)}`) as never);
  }
  const [role, unread] =
    user && supabase ? await Promise.all([getViewerRole(), unreadNotificationCount(supabase, user.id)]) : [null, 0];
  return (
    <html lang="en">
      <body className="glow">
        <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-full focus:bg-accent focus:px-4 focus:py-2 focus:text-accent-foreground">
          Skip to content
        </a>
        <SiteHeader signedIn={Boolean(user)} isStaff={roleAtLeast(role, "moderator")} unread={unread} />
        <main id="main" className="safe-x mx-auto max-w-6xl pt-6 pb-28 sm:pb-16">
          {locked ? <p className="pt-8 text-center text-sm text-muted">This site is private.</p> : children}
        </main>
        <footer className="safe-x mx-auto hidden max-w-6xl border-t py-8 text-sm text-subtle sm:block">
          <p>
            {site.name} lists packages only with verified redistribution rights. Rights holders can request removal at{" "}
            <a className="underline hover:text-foreground" href={`mailto:${site.takedownEmail}`}>
              {site.takedownEmail}
            </a>
            .
          </p>
        </footer>
        <MobileTabBar />
      </body>
    </html>
  );
}
