declare const process: { env: Record<string, string | undefined> }

// Only the deployment router reads this origin. Browser requests stay same-origin.
const backend = process.env.BACKEND_URL?.trim().replace(/\/$/, '')
if (!backend || !/^https:\/\/[a-z0-9.-]+(:[0-9]+)?$/i.test(backend) || new URL(backend).origin !== backend) {
  throw new Error('Set BACKEND_URL to the HTTPS origin of the backend service in Vercel.')
}
if (process.env.VITE_API_BASE?.trim()) {
  throw new Error('Leave VITE_API_BASE empty to use the same-origin API routes.')
}

export const config = {
  framework: 'vite',
  installCommand: 'npm ci',
  buildCommand: 'npm run build',
  outputDirectory: 'dist',
  rewrites: [
    { source: '/api/:path*', destination: backend + '/api/:path*' },
    { source: '/s/([A-Za-z0-9_-]{22})', destination: '/index.html' },
  ],
  headers: [
    {
      source: '/(.*)',
      headers: [
        { key: 'Referrer-Policy', value: 'no-referrer' },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        {
          key: 'Content-Security-Policy',
          value: "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'; style-src 'self' 'unsafe-inline'; frame-src https://drive.google.com; connect-src 'self' https://www.googleapis.com https://*.googleusercontent.com; img-src 'self' data: blob:",
        },
      ],
    },
    {
      source: '/api/:path*',
      headers: [{ key: 'Cache-Control', value: 'private, no-store' }],
    },
  ],
}
