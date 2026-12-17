'use strict';
// Downloads Puppeteer's Chrome for local use. Skipped in Docker/CI where a system Chromium is provided.
const { spawnSync } = require('child_process');

if (process.env.PUPPETEER_SKIP_DOWNLOAD || process.env.PUPPETEER_EXECUTABLE_PATH || process.env.SKIP_CHROME_DOWNLOAD) {
  console.log('[postinstall] Using a system Chromium - skipping Chrome download.');
  process.exit(0);
}
const r = spawnSync('npx', ['--no-install', 'puppeteer', 'browsers', 'install', 'chrome'], { stdio: 'inherit', shell: true });
if (r.status !== 0) {
  console.warn('[postinstall] Chrome download failed. See README -> Troubleshooting (npx puppeteer browsers install chrome).');
}
process.exit(0); // never fail the install
