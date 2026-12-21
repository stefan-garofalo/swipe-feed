// The feed API's services. Its operations (feed, requests, threads, rejections, agent, MCP, schedule, session) only use
// platform services (AppConfig, ConvexBackend, Auth, Background) and the publishing Layer's XTokens, so the feature
// adds none of its own.
import * as Layer from "effect/Layer";

export const layer = Layer.empty;
