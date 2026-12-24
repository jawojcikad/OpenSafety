import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'

const API_TARGET = process.env.VITE_API_TARGET ?? 'http://localhost:8787'

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'icon-192.png', 'icon-512.png'],
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,webmanifest,woff2}'],
        navigateFallback: 'index.html',
        cleanupOutdatedCaches: true,
        runtimeCaching: [
          {
            // API reads: serve from cache when the field device is offline.
            // Never cache live streams, auth, MFA, tokens, webhooks, or platform admin responses.
            urlPattern: ({ url, request }) =>
              request.method === 'GET' &&
              url.pathname.startsWith('/api/') &&
              !url.pathname.startsWith('/api/files/') &&
              !url.pathname.startsWith('/api/events') &&
              !url.pathname.startsWith('/api/auth/') &&
              !url.pathname.startsWith('/api/mfa/') &&
              !url.pathname.startsWith('/api/tokens') &&
              !url.pathname.startsWith('/api/sso/') &&
              !url.pathname.startsWith('/api/webhooks') &&
              !url.pathname.startsWith('/api/platform'),
            handler: 'NetworkFirst',
            options: {
              cacheName: 'opensafety-api',
              networkTimeoutSeconds: 3,
              cacheableResponse: { statuses: [0, 200] },
              expiration: { maxEntries: 300, maxAgeSeconds: 60 * 60 * 24 * 7 },
            },
          },
        ],
      },
      manifest: {
        name: 'OpenSafety — Safety Operations',
        short_name: 'OpenSafety',
        description: 'Field-first safety inspections, corrective actions and compliance reporting.',
        theme_color: '#0b1220',
        background_color: '#0b1220',
        display: 'standalone',
        orientation: 'portrait-primary',
        scope: '/',
        start_url: '/',
        categories: ['business', 'productivity', 'utilities'],
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
        shortcuts: [
          { name: 'New inspection', url: '/inspections/new' },
          { name: 'My actions', url: '/issues?assignee=me' },
        ],
      },
      devOptions: { enabled: false },
    }),
  ],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  server: {
    port: 5173,
    host: true,
    proxy: {
      '/api': { target: API_TARGET, changeOrigin: true, ws: false },
    },
  },
  preview: { port: 4173 },
  build: {
    target: 'es2022',
    cssMinify: 'lightningcss',
    reportCompressedSize: false,
    rollupOptions: {
      output: {
        manualChunks: {
          react: ['react', 'react-dom', 'react-router-dom'],
          query: ['@tanstack/react-query'],
          'locale-en': ['./src/lib/locales/en.ts'],
          'locale-pl': ['./src/lib/locales/pl.ts'],
          'locale-de': ['./src/lib/locales/de.ts'],
          'locale-es': ['./src/lib/locales/es.ts'],
          'locale-ar': ['./src/lib/locales/ar.ts'],
        },
      },
    },
  },
})
