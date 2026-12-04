import { defineConfig } from 'astro/config';

// Static build. The pages are exact copies of the original Elementor markup,
// rendered from content/*.json by src/lib/render.ts.
export default defineConfig({
  site: process.env.SITE_URL || 'https://kipseli.eu',
  output: 'static',
  trailingSlash: 'always',
  build: { format: 'file' },
});
