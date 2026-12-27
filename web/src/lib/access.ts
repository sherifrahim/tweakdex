/**
 * Private-site wall. Only people whose email is in ALLOWED_EMAILS (server-only, comma-separated,
 * case-insensitive) can see any page or API route. An empty or missing list lets nobody in.
 * Pure functions, so the proxy, server code and tests share one definition.
 */

/** Set by proxy.ts on every request it handles (after deleting any client-supplied value). */
export const WALL_PATH_HEADER = "x-tweakdex-path";

/** Paths anyone may open: the sign-in flow and the denied page. Everything else is walled. */
const PUBLIC_PATHS = ["/sign-in", "/auth/callback", "/auth/sign-out", "/access-denied"] as const;

export function isPublicPath(pathname: string): boolean {
  const path = pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
  return (PUBLIC_PATHS as readonly string[]).includes(path);
}

export function parseAllowedEmails(raw: string | undefined | null): ReadonlySet<string> {
  const emails = new Set<string>();
  for (const part of (raw ?? "").split(",")) {
    const email = part.trim().toLowerCase();
    if (email.includes("@")) emails.add(email);
  }
  return emails;
}

export function allowedEmailsFromEnv(env: Record<string, string | undefined> = process.env): ReadonlySet<string> {
  return parseAllowedEmails(env.ALLOWED_EMAILS);
}

/** Fails closed: no email, or an empty allowlist, is never allowed. */
export function isEmailAllowed(email: string | null | undefined, allowed: ReadonlySet<string>): boolean {
  if (!email || allowed.size === 0) return false;
  return allowed.has(email.trim().toLowerCase());
}

export type WallDecision = "pass" | "sign_in" | "deny";

export function decideWall(input: {
  pathname: string;
  user: { email?: string | null } | null;
  allowed: ReadonlySet<string>;
}): WallDecision {
  if (isPublicPath(input.pathname)) return "pass";
  if (!input.user) return "sign_in";
  return isEmailAllowed(input.user.email, input.allowed) ? "pass" : "deny";
}

export function isApiPath(pathname: string): boolean {
  return pathname === "/api" || pathname.startsWith("/api/");
}
