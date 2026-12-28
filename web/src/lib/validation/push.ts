import { z } from "zod";

/** The same push services the database accepts (push_subscriptions.endpoint check). */
export const PUSH_ENDPOINT =
  /^https:\/\/(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)\/\S+$/;

/** PushSubscription.toJSON() from the browser. */
export const pushSubscriptionSchema = z
  .object({
    endpoint: z.string().max(1024).regex(PUSH_ENDPOINT, "Unsupported push service"),
    expirationTime: z.number().nullable().optional(),
    keys: z
      .object({
        p256dh: z.string().regex(/^[A-Za-z0-9_-]{80,100}$/),
        auth: z.string().regex(/^[A-Za-z0-9_-]{16,32}$/),
      })
      .strict(),
  })
  .strict();

export const pushUnsubscribeSchema = z.object({ endpoint: z.string().max(1024) }).strict();
