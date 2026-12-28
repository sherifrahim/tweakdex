/**
 * Bearer-token sign-in for the companion app. The app signs in with Supabase Auth (PKCE) and sends
 * `Authorization: Bearer <access token>` on API calls. When that header is present the server uses it
 * and ignores cookies, so a cross-site page cannot borrow a browser session through it.
 */

const JWT = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

/** The access token from an Authorization header, or null when there is none or it is malformed. */
export function bearerToken(headers: Headers): string | null {
  const value = headers.get("authorization");
  if (!value) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(value.trim());
  const token = match?.[1];
  if (!token || token.length > 8192 || !JWT.test(token)) return null;
  return token;
}
