// The owner's accounts as the phone shows them: the X connection (live from the feed, plus whether the server has X
// keys and runs in dry-run mode) and Web Push on this device.
export interface XState {
  readonly canUploadMedia: boolean;
  readonly configured: boolean;
  readonly connected: boolean;
  readonly dryRun: boolean;
  readonly needsReconnect: string | null;
  readonly username: string | null;
}

export interface XSummary {
  /** The account row's action: connect, reconnect (a lost token or no media scope) or disconnect. */
  readonly action: "connect" | "disconnect" | "reconnect";
  /** The action can't run: the server has no X keys and nothing is connected. */
  readonly blocked: boolean;
  /** The top bar shows a Connect/Reconnect X button: posting needs it. */
  readonly needsAttention: boolean;
  /** The account row's line is a warning. */
  readonly warn: boolean;
  readonly who: string;
}

const whoText = (x: XState) => {
  if (x.connected) {
    return x.canUploadMedia
      ? `Connected as @${x.username ?? "?"}`
      : `Connected as @${x.username ?? "?"} · no media upload: tap Reconnect X`;
  }
  if (x.needsReconnect !== null) {
    return `@${x.username ?? "?"} needs reconnecting`;
  }
  if (!x.configured) {
    return "Not set up: add X_CLIENT_ID and X_CLIENT_SECRET";
  }
  return x.dryRun ? "Not connected (dry run: not needed yet)" : "Not connected";
};

export const xSummary = (x: XState): XSummary => {
  const needMedia = x.connected && !x.canUploadMedia;
  const lost = !x.connected && x.needsReconnect !== null;
  let action: XSummary["action"] = x.connected ? "disconnect" : "connect";
  if (needMedia || lost) {
    action = "reconnect";
  }
  return {
    action,
    blocked: !x.configured && !x.connected,
    needsAttention: (!x.connected && (!x.dryRun || x.needsReconnect !== null)) || needMedia,
    warn: (!x.connected && !x.dryRun) || needMedia,
    who: whoText(x),
  };
};

/** Web Push on this device. */
export type PushState =
  | { readonly kind: "checking" }
  | { readonly kind: "off"; readonly hint: string | null }
  | { readonly kind: "on" }
  | { readonly kind: "unavailable"; readonly reason: string };

export const pushLine = (push: PushState) => {
  switch (push.kind) {
    case "checking": {
      return "Checking…";
    }
    case "on": {
      return "On: notified when new or revised drafts land";
    }
    case "off": {
      return push.hint ?? "Off: tap to enable on this device";
    }
    case "unavailable": {
      return push.reason;
    }
    default: {
      return "";
    }
  }
};
