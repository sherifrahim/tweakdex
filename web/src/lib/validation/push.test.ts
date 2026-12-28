import { describe, expect, it } from "vitest";
import { pushSubscriptionSchema } from "./push";

const keys = { p256dh: "B".repeat(87), auth: "a".repeat(22) };

describe("push subscriptions", () => {
  it("accepts the major push services", () => {
    for (const endpoint of [
      "https://fcm.googleapis.com/fcm/send/abc",
      "https://web.push.apple.com/QGx",
      "https://updates.push.services.mozilla.com/wpush/v2/x",
      "https://wns2-db5p.notify.windows.com/w/?token=x",
    ]) {
      expect(pushSubscriptionSchema.safeParse({ endpoint, expirationTime: null, keys }).success).toBe(true);
    }
  });
  it("refuses any other host, plain HTTP and odd keys", () => {
    for (const endpoint of ["https://evil.example/x", "http://fcm.googleapis.com/x", "https://fcm.googleapis.com.evil.example/x"]) {
      expect(pushSubscriptionSchema.safeParse({ endpoint, keys }).success).toBe(false);
    }
    expect(pushSubscriptionSchema.safeParse({ endpoint: "https://web.push.apple.com/x", keys: { ...keys, auth: "x" } }).success).toBe(false);
  });
});
