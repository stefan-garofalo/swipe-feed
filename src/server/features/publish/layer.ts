// The publishing services: the X client (dry run or the connected account), the account's token store, and Blob.
// Their own requirements (AppConfig, ConvexBackend, Fetcher) come from the platform Layer.
import * as Layer from "effect/Layer";
import { BlobStore } from "../../integrations/blob/store";
import { XTokens } from "../x-account/tokens";
import { xApiLayer } from "../x-account/x-api";

export const layer = Layer.mergeAll(xApiLayer, BlobStore.layer).pipe(
  Layer.provideMerge(XTokens.layer),
);
