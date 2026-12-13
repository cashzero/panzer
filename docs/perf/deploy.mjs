// One cold browser process, one page, production assets on localhost.
// Run after npm run build. Use the same external Playwright as bench.mjs.
import { once } from 'node:events';
import { createRequire } from 'node:module';
import express from 'express';

const { chromium } = createRequire(import.meta.url)('playwright');
const app = express();
app.get('/favicon.ico', (_, res) => res.sendStatus(204));
app.use(express.static(process.argv[2] ?? 'dist'));
const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
let browser;
try {
  browser = await chromium.launch({
    channel: 'msedge', headless: true,
    args: ['--enable-gpu', '--use-angle=d3d11', '--ignore-gpu-blocklist'],
  });
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1 });
  const crashed = new Promise((_, reject) => {
    page.once('crash', () => reject(new Error('Edge renderer crashed during deployment measurement')));
  });
  const result = await Promise.race([measure(page), crashed]);
  console.log(JSON.stringify(result));
} finally {
  await browser?.close();
  server.close();
}

async function measure(page) {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.locator('.map-grid-label').first().waitFor();
  const planningMs = await page.evaluate(() => {
    const t = window.deployment = {};
    document.addEventListener('click', () => { t.click = performance.now(); }, { capture: true, once: true });
    const observer = new MutationObserver(() => {
      const overlay = document.querySelector('.deploy-loading');
      if (overlay?.classList.contains('is-leaving')) t.ready ??= performance.now();
      if (t.ready && !overlay) {
        t.gone = performance.now();
        observer.disconnect();
      }
    });
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    return Math.round(performance.now());
  });
  await page.getByRole('button', { name: 'Deploy', exact: true }).click();
  await page.waitForFunction(() => window.deployment.gone, null, { timeout: 90000 });
  const result = await page.evaluate(() => {
    const { click, ready, gone } = window.deployment;
    const gl = document.querySelector('.battlefield-canvas canvas').getContext('webgl2');
    if (!gl || gl.isContextLost()) throw new Error('Battle WebGL context unavailable');
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return {
      renderer: ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL),
      readyMs: Math.round(ready - click),
      visibleMs: Math.round(gone - click),
    };
  });
  // Exercise input after the overlay has actually disappeared.
  await page.keyboard.press('m');
  await page.locator('[data-map-hud]').waitFor();
  await page.keyboard.press('m');
  await page.locator('[data-map-hud]').waitFor({ state: 'detached' });
  if (errors.length) throw new Error(errors.join('\n'));
  return { planningMs, ...result };
}
