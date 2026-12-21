// The X account row and Web Push toggle in the Activity sheet, and the header's Connect X pill.
import { attempt } from "./app";
import type { App } from "./app";
import { $, $button, errorText, iosStandalone } from "./dom";
import type { XState } from "./types";

const whoText = (x: XState) => {
  if (x.connected) {
    return x.canUploadMedia
      ? `Connected as @${x.username}`
      : `Connected as @${x.username} · no media upload: tap Reconnect X`;
  }
  if (x.needsReconnect) {
    return `@${x.username ?? "?"} needs reconnecting`;
  }
  if (!x.configured) {
    return "Not set up: add X_CLIENT_ID and X_CLIENT_SECRET";
  }
  return x.dryRun ? "Not connected (dry run: not needed yet)" : "Not connected";
};

const buttonText = (x: XState, needMedia: boolean) => {
  if (needMedia || (!x.connected && x.needsReconnect)) {
    return "Reconnect";
  }
  return x.connected ? "Disconnect" : "Connect";
};

/** The header pill appears only when posting needs it; the Activity sheet always shows the account. */
export const showX = (app: App, x: XState) => {
  app.x = x;
  const needMedia = x.connected && !x.canUploadMedia;
  const need = (!x.connected && (!x.dryRun || Boolean(x.needsReconnect))) || needMedia;
  const pill = $("#bX");
  pill.hidden = !need;
  pill.classList.toggle("need", need);
  pill.textContent = x.needsReconnect || needMedia ? "Reconnect X" : "Connect X";
  const who = $("#xWho");
  who.textContent = whoText(x);
  who.classList.toggle("bad", (!x.connected && !x.dryRun) || needMedia);
  const button = $button("#xBtn");
  button.textContent = buttonText(x, needMedia);
  button.classList.toggle("on", !x.connected || needMedia);
  button.disabled = !x.configured && !x.connected;
};

const isIOS = () =>
  /iPad|iPhone|iPod/u.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const isStandalone = () => matchMedia("(display-mode: standalone)").matches || iosStandalone();

const urlB64ToUint8 = (b64: string) => {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replaceAll("-", "+").replaceAll("_", "/"));
  return Uint8Array.from(raw, (char) => char.codePointAt(0) ?? 0);
};

/** This device's push subscription endpoint, or null when it has none (or no service worker). */
const endpoint = async () => {
  try {
    const registration = await navigator.serviceWorker.ready;
    const subscription = await registration.pushManager.getSubscription();
    return subscription?.endpoint ?? null;
  } catch {
    return null;
  }
};

const registerWorker = async () => {
  try {
    await navigator.serviceWorker.register("/sw.js", { scope: "/" });
  } catch {
    // no service worker: the feed works without one, only push stays off
  }
};

interface PushView {
  configured: boolean;
  hint?: string;
  subscribed: boolean;
}

export const initAccount = (app: App) => {
  let pushOn = false;
  let pushBusy = false;
  let pushConfigured = false;
  const who = $("#pushWho");
  const button = $button("#pushBtn");

  const off = (text: string) => {
    who.textContent = text;
    who.classList.add("hint");
    button.textContent = "Off";
    button.classList.remove("on");
    button.disabled = true;
  };

  const showPush = ({ configured, hint, subscribed }: PushView) => {
    pushConfigured = configured;
    pushOn = subscribed;
    who.classList.remove("bad", "hint");
    if (!configured) {
      off("Not set up: add VAPID keys in Vercel");
      return;
    }
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
      off("This browser does not support Web Push");
      return;
    }
    if (isIOS() && !isStandalone()) {
      off("On iPhone: Share → Add to Home Screen, then open the app and turn this on");
      return;
    }
    who.textContent =
      hint ??
      (subscribed
        ? "On: notified when new or revised drafts land"
        : "Off: tap to enable on this device");
    who.classList.toggle("hint", Boolean(hint));
    button.textContent = subscribed ? "On" : "Off";
    button.classList.toggle("on", subscribed);
    button.disabled = pushBusy;
  };

  const refreshPush = async () => {
    try {
      const current = await endpoint();
      const query = current ? `?endpoint=${encodeURIComponent(current)}` : "";
      const status = await app.api<{ configured: boolean; subscribed: boolean }>(
        `/api/push/status${query}`,
      );
      showPush({ configured: status.configured, subscribed: status.subscribed });
    } catch {
      showPush({ configured: false, hint: "Could not check push status", subscribed: false });
    }
  };

  const enable = async () => {
    const permission = await Notification.requestPermission();
    if (permission !== "granted") {
      showPush({
        configured: true,
        hint: "Permission denied: allow notifications in browser settings",
        subscribed: false,
      });
      return;
    }
    const { publicKey } = await app.api<{ publicKey: string }>("/api/push/vapid");
    const registration = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
    await navigator.serviceWorker.ready;
    const subscription =
      (await registration.pushManager.getSubscription()) ??
      (await registration.pushManager.subscribe({
        applicationServerKey: urlB64ToUint8(publicKey),
        userVisibleOnly: true,
      }));
    const json = subscription.toJSON();
    await app.api("/api/push/subscribe", {
      endpoint: json.endpoint,
      keys: json.keys,
      userAgent: navigator.userAgent,
    });
    showPush({ configured: true, subscribed: true });
    app.toast("Push notifications on");
  };

  const disable = async () => {
    const registration = await navigator.serviceWorker.ready;
    const subscription = await registration.pushManager.getSubscription();
    if (subscription) {
      await app.api("/api/push/unsubscribe", { endpoint: subscription.endpoint }).catch(() => null);
      await subscription.unsubscribe().catch(() => false);
    }
    showPush({ configured: true, subscribed: false });
    app.toast("Push notifications off");
  };

  app.listen(button, "click", () => {
    if (pushBusy || !pushConfigured || (isIOS() && !isStandalone()) || !("PushManager" in window)) {
      return;
    }
    pushBusy = true;
    button.disabled = true;
    const task = pushOn ? disable : enable;
    const run = async () => {
      try {
        await task();
      } catch (error) {
        app.toast(errorText(error));
        await refreshPush();
      } finally {
        pushBusy = false;
        button.disabled = false;
      }
    };
    void run();
  });

  const connect = () => {
    if (app.x && !app.x.configured) {
      app.toast("Set X_CLIENT_ID and X_CLIENT_SECRET in Vercel first", null, 5000);
      return;
    }
    location.href = "/api/x/connect";
  };
  app.listen($("#bX"), "click", connect);
  app.listen($("#xBtn"), "click", () => {
    const { x } = app;
    if (!x?.connected || !x.canUploadMedia) {
      connect();
      return;
    }
    // oxlint-disable-next-line no-alert -- a native confirm is the right weight for an irreversible disconnect
    if (!confirm(`Disconnect @${x.username}? Scheduled posts wait until you connect again.`)) {
      return;
    }
    void attempt(app, async () => {
      const result = await app.api<{ x: XState }>("/api/x/disconnect", {});
      showX(app, result.x);
      app.toast("X disconnected");
    });
  });

  if ("serviceWorker" in navigator) {
    void registerWorker();
  }
  void refreshPush();

  // Back from X: say how it went, then clean the address bar.
  const query = new URLSearchParams(location.search);
  const how = query.get("x");
  if (how) {
    history.replaceState(null, "", location.pathname);
    app.timers.push(
      window.setTimeout(() => {
        if (how === "connected") {
          app.toast(`Connected as @${query.get("as") ?? ""}`, null, 4000);
        } else {
          app.toast(query.get("reason") ?? "Connecting X failed", null, 7000);
        }
      }, 600),
    );
  }
};
