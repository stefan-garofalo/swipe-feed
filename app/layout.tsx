import type { Metadata, Viewport } from 'next';
import './feed.css';

export const metadata: Metadata = {
  title: 'Feed',
  description: 'Swipe through drafted posts for X.',
  manifest: '/manifest.webmanifest',
  robots: { index: false, follow: false },
  appleWebApp: { capable: true, title: 'Feed', statusBarStyle: 'black-translucent' },
};

export const viewport: Viewport = {
  width: 'device-width', initialScale: 1, viewportFit: 'cover', interactiveWidget: 'resizes-content', themeColor: '#0a0a0a',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        {/* iOS home-screen app: Next emits mobile-web-app-capable; Safari still reads the apple- prefixed one.
            The status-bar style comes from metadata.appleWebApp above (a second tag here only duplicated it). */}
        <meta name="apple-mobile-web-app-capable" content="yes" />
      </head>
      <body>{children}</body>
    </html>
  );
}
