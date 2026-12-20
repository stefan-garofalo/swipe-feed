import type { NextConfig } from 'next';

const config: NextConfig = {
  poweredByHeader: false,
  // postgres.js opens raw TCP sockets: keep it out of the bundle and load it from node_modules at runtime.
  serverExternalPackages: ['postgres'],
  async headers() {
    return [{
      source: '/:path*',
      headers: [
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: 'same-origin' },
        { key: 'X-Frame-Options', value: 'DENY' },
      ],
    }];
  },
};

export default config;
