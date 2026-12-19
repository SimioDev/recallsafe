import { fileURLToPath } from 'node:url';
import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';

export default defineConfig({
  site: 'https://simiodev.github.io',
  base: '/recallsafe',
  trailingSlash: 'always',
  compressHTML: true,
  devToolbar: { enabled: false },
  build: { inlineStylesheets: 'always' },
  i18n: { locales: ['en', 'es', 'fr'], defaultLocale: 'en', routing: { prefixDefaultLocale: false } },
  integrations: [sitemap({ i18n: { defaultLocale: 'en', locales: { en: 'en-US', es: 'es-ES', fr: 'fr-FR' } } })],
  vite: {
    resolve: {
      alias: { 'node:fs': fileURLToPath(new URL('./src/stubs/fs.ts', import.meta.url)) },
    },
    server: { fs: { allow: ['..'] } },
  },
});
