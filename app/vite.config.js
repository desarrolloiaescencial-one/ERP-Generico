import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import { defineConfig } from 'vitest/config'
import { MARCA } from './src/lib/marca.js'

export default defineConfig({
  plugins: [
    react(),
    // Nombre y descripción del negocio en index.html (salen de src/lib/marca.js).
    { name: 'marca-html', transformIndexHtml: (html) => html.replaceAll('%MARCA_NOMBRE%', MARCA.nombre).replaceAll('%MARCA_DESCRIPCION%', MARCA.descripcion).replaceAll('%MARCA_FONDO%', MARCA.fondo) },
    tailwindcss(),
    VitePWA({
      // 'prompt': la app avisa cuando hay versión nueva y la persona decide cuándo actualizar (no a mitad de una venta).
      registerType: 'prompt',
      includeAssets: ['favicon.svg', 'icons/apple-touch-icon.png'],
      manifest: {
        name: `${MARCA.nombre} · Notas de venta`,
        short_name: MARCA.nombre,
        description: MARCA.descripcion,
        lang: 'es',
        // La app instalada es la del equipo y vive en /admin; la raíz (/) es la tienda pública.
        id: '/admin/',
        start_url: '/admin/',
        scope: '/admin/',
        display: 'standalone',
        background_color: MARCA.fondo,
        theme_color: MARCA.color,
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // La app completa (código, estilos, fuentes, íconos) queda guardada: abre y vende sin internet.
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        // La librería de Excel pesa ~1 MB y solo se usa en cargas masivas: se guarda la primera vez que se usa.
        // El mapa de la tienda pública (MapLibre y su worker, ~1,5 MB) tampoco: el equipo no lo usa desde la app instalada.
        globIgnores: ['**/exceljs*.js', '**/MapaLibre*.{js,css}', '**/maplibre-gl*.js'],
        navigateFallback: '/index.html',
        cleanupOutdatedCaches: true,
        runtimeCaching: [
          {
            // Fotos del catálogo en Supabase Storage (bucket erp_productos): se guardan para verlas sin señal.
            urlPattern: ({ url }) => url.pathname.includes('/storage/v1/object/public/erp_productos/'),
            handler: 'CacheFirst',
            options: { cacheName: 'fotos-catalogo', expiration: { maxEntries: 500, maxAgeSeconds: 60 * 60 * 24 * 90 }, cacheableResponse: { statuses: [0, 200] } },
          },
          {
            urlPattern: ({ url }) => /exceljs.*\.js$/.test(url.pathname),
            handler: 'CacheFirst',
            options: { cacheName: 'carga-masiva', cacheableResponse: { statuses: [0, 200] } },
          },
        ],
      },
      devOptions: { enabled: false },
    }),
  ],
  test: {
    environment: 'node',
    // Las pruebas de Excel y de base en memoria cargan librerías pesadas: con varios archivos en paralelo 5 s no alcanza.
    testTimeout: 30_000,
    // Las pruebas nunca tocan el Supabase real aunque exista .env.local (las de servidor usan un Postgres en memoria).
    env: { VITE_SUPABASE_URL: '', VITE_SUPABASE_ANON_KEY: '' },
  },
})
