/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    svelte(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icons/icon.svg'],
      manifest: {
        name: 'Vélo Paysage',
        short_name: 'Vélo',
        description: 'Des paysages qui défilent au rythme du pédalage',
        lang: 'fr',
        display: 'fullscreen',
        orientation: 'landscape',
        background_color: '#10161c',
        theme_color: '#10161c',
        icons: [
          { src: 'icons/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any maskable' }
        ]
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,json}'],
        // La bibliothèque de cols est chargée à la demande, puis gardée pour le hors-ligne (spec 0.4, § 2).
        globIgnores: ['bibliotheque/**', 'parcours/**'], // parcours livrés : copiés sur l'appareil au premier lancement (spec 0.7, § 6)
        runtimeCaching: [
          {
            urlPattern: ({ url }) => url.pathname.startsWith('/bibliotheque/'),
            handler: 'StaleWhileRevalidate',
            options: { cacheName: 'bibliotheque', expiration: { maxEntries: 400 } }
          }
        ],
        // Les images et scripts Google ne sont jamais mis en cache (conditions Google).
        navigateFallbackDenylist: [/^\/api/]
      }
    })
  ],
  test: {
    include: ['tests/**/*.test.ts']
  }
});
