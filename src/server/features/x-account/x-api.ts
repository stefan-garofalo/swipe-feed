// The X client the publisher posts with: the dry-run client under X_DRY_RUN (no tokens needed), otherwise the v2
// client with the connected account's token, fetched (and refreshed) only when a call actually goes out.
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { dryRunClient, makeXClient, XApi } from "../../integrations/x/client";
import { AppConfig } from "../../platform/config/app-config";
import { XTokens } from "./tokens";

export const xApiLayer = Layer.effect(
  XApi,
  Effect.gen(function* () {
    const settings = yield* AppConfig;
    if (settings.dryRun) {
      return dryRunClient;
    }
    const tokens = yield* XTokens;
    return yield* makeXClient({
      baseUrl: Option.getOrUndefined(settings.xApiBase),
      token: tokens.accessToken,
    });
  }),
);
