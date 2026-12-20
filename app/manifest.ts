import type { MetadataRoute } from 'next';

/** Served at /manifest.webmanifest — needed for iOS Safari Add to Home Screen + Web Push. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'Swipe Feed',
    short_name: 'Feed',
    description: 'Swipe through drafted posts for X.',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#0a0a0a',
    theme_color: '#0a0a0a',
    icons: [
      { src: '/icon', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icon', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/apple-icon', sizes: '180x180', type: 'image/png' },
    ],
  };
}
