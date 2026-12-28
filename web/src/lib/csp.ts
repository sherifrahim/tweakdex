export type CspOptions = {
  nonce: string;
  supabaseUrl?: string | undefined;
  mediaOrigin?: string | undefined;
  /** Package storage endpoint (S3_ENDPOINT_URL): the browser PUTs uploads straight to it. */
  storageEndpoint?: string | undefined;
  dev: boolean;
};

/** Builds the Content-Security-Policy header value for one request. */
export function buildCsp({ nonce, supabaseUrl, mediaOrigin, storageEndpoint, dev }: CspOptions): string {
  const connect = ["'self'"];
  const img = ["'self'", "data:", "blob:"];
  if (supabaseUrl) {
    const origin = new URL(supabaseUrl).origin;
    connect.push(origin, origin.replace(/^https:/, "wss:"));
    img.push(origin);
  }
  if (mediaOrigin) img.push(new URL(mediaOrigin).origin);
  if (storageEndpoint) {
    try {
      connect.push(new URL(storageEndpoint).origin);
    } catch {
      // A malformed endpoint is reported by the storage config; the policy just leaves it out.
    }
  }

  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    "script-src": ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'", ...(dev ? ["'unsafe-eval'"] : [])],
    "style-src": ["'self'", "'unsafe-inline'"],
    "img-src": img,
    "font-src": ["'self'"],
    // The push service worker (/sw.js). Without this, worker-src falls back to script-src, where
    // 'strict-dynamic' makes browsers ignore 'self'.
    "worker-src": ["'self'"],
    "manifest-src": ["'self'"],
    "connect-src": dev ? [...connect, "ws:"] : connect,
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
    "frame-ancestors": ["'none'"],
  };
  const parts = Object.entries(directives).map(([key, values]) => `${key} ${values.join(" ")}`);
  if (!dev) parts.push("upgrade-insecure-requests");
  return parts.join("; ");
}
