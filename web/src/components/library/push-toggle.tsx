"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { publicEnv } from "@/lib/env";

type State = "loading" | "unsupported" | "not_configured" | "denied" | "off" | "on" | "busy";

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const padded = base64url.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (base64url.length % 4)) % 4);
  const raw = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

async function currentSubscription(): Promise<PushSubscription | null> {
  const reg = await navigator.serviceWorker.getRegistration("/");
  return (await reg?.pushManager.getSubscription()) ?? null;
}

/**
 * Turns web push on or off for this browser. On iPhone, Safari only offers push to a site added to the
 * Home Screen, so the control explains that instead of failing.
 */
export function PushToggle() {
  const [state, setState] = useState<State>("loading");
  const [message, setMessage] = useState<string | null>(null);
  const publicKey = publicEnv.NEXT_PUBLIC_VAPID_PUBLIC_KEY;

  useEffect(() => {
    let cancelled = false;
    async function check(): Promise<State> {
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return "unsupported";
      if (!publicKey) return "not_configured";
      if (Notification.permission === "denied") return "denied";
      return (await currentSubscription()) ? "on" : "off";
    }
    check()
      .then((next) => !cancelled && setState(next))
      .catch(() => !cancelled && setState("off"));
    return () => {
      cancelled = true;
    };
  }, [publicKey]);

  async function turnOn() {
    if (!publicKey) return;
    setState("busy");
    setMessage(null);
    try {
      if ((await Notification.requestPermission()) !== "granted") return setState("denied");
      await navigator.serviceWorker.register("/sw.js", { scope: "/" });
      const reg = await navigator.serviceWorker.ready;
      const subscription = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
      const response = await fetch("/api/v1/me/push-subscriptions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(subscription.toJSON()),
      });
      if (!response.ok) {
        await subscription.unsubscribe();
        setMessage("This browser's push service is not supported.");
        return setState("off");
      }
      setState("on");
    } catch {
      setMessage("Push could not be turned on in this browser.");
      setState("off");
    }
  }

  async function turnOff() {
    setState("busy");
    try {
      const subscription = await currentSubscription();
      if (subscription) {
        await fetch("/api/v1/me/push-subscriptions", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ endpoint: subscription.endpoint }),
        });
        await subscription.unsubscribe();
      }
      setState("off");
    } catch {
      setState("on");
    }
  }

  const note: Partial<Record<State, string>> = {
    unsupported:
      "This browser cannot receive push notifications. On iPhone, add Tweakdex to your Home Screen first (Share, then Add to Home Screen) and open it from there.",
    not_configured: "Push notifications are not set up on this site yet.",
    denied: "Notifications are blocked for this site in your browser settings.",
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-4">
        <div>
          <div className="text-sm font-medium">Push notifications on this device</div>
          <div className="text-xs text-subtle">A notification when an app in your library gets a new version.</div>
        </div>
        {state === "on" ? (
          <Button size="sm" variant="secondary" onClick={turnOff}>
            Turn off
          </Button>
        ) : state === "off" || state === "busy" ? (
          <Button size="sm" variant="secondary" onClick={turnOn} disabled={state === "busy"}>
            {state === "busy" ? "Working" : "Turn on"}
          </Button>
        ) : null}
      </div>
      {note[state] ? <p className="text-xs text-subtle">{note[state]}</p> : null}
      {message ? <p className="text-xs text-danger">{message}</p> : null}
    </div>
  );
}
