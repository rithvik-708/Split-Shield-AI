import { chromium, expect, test } from '@playwright/test';
import { resolve } from 'node:path';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';

// Smoke test: the built MV3 extension loads, its service worker registers,
// and the side panel page renders and masks a pending selection.
test('extension loads and side panel tokenizes a selection', async () => {
  const ext = resolve('dist-extension');
  test.skip(!existsSync(resolve(ext, 'manifest.json')), 'Run `npm run build:extension` first');
  const ctx = await chromium.launchPersistentContext(mkdtempSync(resolve(tmpdir(), 'ss-ext-')), {
    channel: 'chromium',
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
  });
  try {
    let [sw] = ctx.serviceWorkers();
    if (!sw) sw = await ctx.waitForEvent('serviceworker', { timeout: 15000 });
    const id = new URL(sw.url()).host;
    expect(sw.url()).toContain('background.js');
    const page = await ctx.newPage();
    await page.goto(`chrome-extension://${id}/sidepanel.html`);
    await page.evaluate(() =>
      chrome.storage.session.set({ pendingSelection: { text: 'Call Asha at 9876543210 or asha@x.test', sourceTitle: 'Test page', at: Date.now() } }),
    );
    await expect(page.getByText('{{PHONE_1}}')).toBeVisible();
    await expect(page.getByText('{{EMAIL_1}}')).toBeVisible();
    await expect(page.getByText('2 masked')).toBeVisible();
  } finally {
    await ctx.close();
  }
});
