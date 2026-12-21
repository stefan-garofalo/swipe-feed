import type { NextConfig } from "next";

const config: NextConfig = {
  // AGENTS.md is authored from the Harness Intelligence prompt specs; `next dev` must not append its own block to it.
  agentRules: false,
  headers: () =>
    Promise.resolve([
      {
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "same-origin" },
          { key: "X-Frame-Options", value: "DENY" },
        ],
        source: "/:path*",
      },
    ]),
  poweredByHeader: false,
};

export default config;
