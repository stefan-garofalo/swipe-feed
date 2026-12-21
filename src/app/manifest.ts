import type { MetadataRoute } from "next";

/** Served at /manifest.webmanifest — needed for iOS Safari Add to Home Screen + Web Push. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    background_color: "#0a0a0a",
    description: "Swipe through drafted posts for X.",
    display: "standalone",
    icons: [
      { purpose: "any", sizes: "512x512", src: "/icon", type: "image/png" },
      { purpose: "any", sizes: "192x192", src: "/icon", type: "image/png" },
      { sizes: "180x180", src: "/apple-icon", type: "image/png" },
    ],
    id: "/",
    name: "Swipe Feed",
    orientation: "portrait",
    scope: "/",
    short_name: "Feed",
    start_url: "/",
    theme_color: "#0a0a0a",
  };
}
