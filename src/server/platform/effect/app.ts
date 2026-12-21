// The process production root: the one place that picks every concrete Layer the Next.js server runs with. Feature
// Layers keep their own requirements; this file supplies them (configuration, Convex, outgoing HTTP).
import * as Layer from "effect/Layer";
import { Auth } from "../../features/auth/service";
import { layer as feedLayer } from "../../features/feed/layer";
import { layer as publishLayer } from "../../features/publish/layer";
import { ConvexBackend } from "../../integrations/convex/backend";
import { Fetcher } from "../../integrations/http/fetcher";
import { AppConfig } from "../config/app-config";

/** The shared capabilities every feature may require. */
export const platformLayer = Layer.mergeAll(ConvexBackend.layer, Auth.layer, Fetcher.layer).pipe(
  Layer.provideMerge(AppConfig.layer),
);

/** Every service the routes run with, except Background, which the Effect edge binds to next/server `after()`. */
export const appLayer = Layer.mergeAll(feedLayer, publishLayer).pipe(
  Layer.provideMerge(platformLayer),
);
