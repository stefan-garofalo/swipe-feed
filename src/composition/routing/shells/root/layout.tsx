// The root shell: a dark, edge-to-edge document for an installed phone app. The page draws under the status bar and
// the home indicator (viewport-fit=cover; the app pads its own bars with the safe-area insets), the keyboard resizes
// the layout on Android, and the iOS status bar is translucent over the app's own top bar.
import type { Metadata, Viewport } from "next";
import { Geist } from "next/font/google";
import type { ReactNode } from "react";
import { AppProviders } from "@/composition/providers";
import { cn } from "@/ui/utils";

const geist = Geist({ subsets: ["latin"], variable: "--font-sans" });

export const metadata: Metadata = {
  appleWebApp: { capable: true, statusBarStyle: "black-translucent", title: "Feed" },
  description: "Swipe through drafted posts for X.",
  manifest: "/manifest.webmanifest",
  // iOS home-screen app: Next emits mobile-web-app-capable for appleWebApp.capable; Safari still reads the apple-
  // prefixed one. The status-bar style comes from appleWebApp (a second tag would only duplicate it).
  other: { "apple-mobile-web-app-capable": "yes" },
  robots: { follow: false, index: false },
  title: "Feed",
};

export const viewport: Viewport = {
  colorScheme: "dark",
  initialScale: 1,
  interactiveWidget: "resizes-content",
  themeColor: "#0a0a0a",
  viewportFit: "cover",
  width: "device-width",
};

export const RootLayout = ({ children }: { readonly children: ReactNode }) => (
  <html className={cn("dark font-sans", geist.variable)} lang="en">
    <body>
      <AppProviders>{children}</AppProviders>
    </body>
  </html>
);
