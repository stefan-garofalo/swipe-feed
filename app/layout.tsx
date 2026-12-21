import type { Metadata, Viewport } from "next";
import "./feed.css";

export const metadata: Metadata = {
  appleWebApp: { capable: true, statusBarStyle: "black-translucent", title: "Feed" },
  description: "Swipe through drafted posts for X.",
  manifest: "/manifest.webmanifest",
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

const RootLayout = ({ children }: { children: React.ReactNode }) => (
  <html lang="en">
    <head>
      {/* iOS home-screen app: Next emits mobile-web-app-capable; Safari still reads the apple- prefixed one. The
          status-bar style comes from metadata.appleWebApp (a second tag here would only duplicate it). */}
      <meta content="yes" name="apple-mobile-web-app-capable" />
    </head>
    <body>{children}</body>
  </html>
);

export default RootLayout;
