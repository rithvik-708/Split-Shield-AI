import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { RAW_PII, removeLanguageModel, stubFirebase, stubLanguageModel } from './fixtures';

test.describe('SplitShield end-to-end', () => {
  test('lease: analyze → redact → inspect → consent → escalate → rehydrate', async ({ page }) => {
    await removeLanguageModel(page);
    const gemini = await stubFirebase(page);
    await page.goto('/');
    await expect(page.getByTestId('ribbon-availability')).toHaveText('Not in browser');

    // Upload the sample lease
    await page.getByTestId('sample-lease').click();
    await expect(page.getByTestId('case-title')).toContainText('Residential Lease');

    // Regex defense-in-depth masks identifiers before any model runs
    const sanitized = page.getByTestId('canvas-sanitized');
    await expect(sanitized).toContainText('{{GOV_ID_1}}');
    await expect(sanitized).toContainText('{{PHONE_1}}');
    await expect(sanitized).not.toContainText('2345 6789 0124');

    // Analyze: Nano unavailable → PREFER_ON_DEVICE needs consent for cloud fallback
    await page.getByTestId('analyze').click();
    const inspector = page.getByTestId('payload-inspector');
    await expect(inspector).toBeVisible();
    await expect(inspector).toContainText('prefer_on_device');
    const outbound = page.getByTestId('pi-outbound');
    await expect(outbound).not.toContainText('2345 6789 0124');
    await expect(outbound).not.toContainText('9876543210');
    await expect(page.getByTestId('pi-approve')).toBeDisabled();
    await page.getByTestId('pi-ack').check();
    await page.getByTestId('pi-approve').click();

    await expect(page.getByTestId('analysis-status')).toContainText('IN_CLOUD');
    await expect(page.getByTestId('analysis-status')).toContainText('1 rejected');
    await expect(sanitized).toContainText('{{PERSON_');
    await expect(sanitized).not.toContainText('Arjun Vellanki');
    await expect(page.getByTestId('ribbon-source')).toHaveText('IN_CLOUD');
    await expect(page.getByTestId('ribbon-cloud')).toHaveText('1');

    // Manual masking + undo
    await page.getByTestId('canvas-original').getByText('Arjun Vellanki').first().click();
    await page.getByTestId('dismiss-span').click();
    await expect(sanitized).toContainText('Arjun Vellanki');
    await page.getByTestId('undo').click();
    await expect(sanitized).not.toContainText('Arjun Vellanki');

    // Escalate: the typed real name is masked before egress
    await page.getByTestId('goto-escalate').click();
    await page.getByTestId('composer').fill('If Arjun Vellanki leaves after 4 months, what does he lose?');
    await page.getByTestId('send').click();
    await expect(inspector).toBeVisible();
    await expect(outbound).not.toContainText('Arjun Vellanki');
    await expect(outbound).toContainText('{{PERSON_');
    await expect(page.getByTestId('pi-local')).toContainText('Arjun Vellanki');

    // Cancel first: nothing is sent
    const before = gemini.length;
    await page.getByTestId('pi-cancel').click();
    await expect(page.getByTestId('workbench-status')).toContainText('nothing was sent');
    expect(gemini.length).toBe(before);

    // Retry requires a fresh approval
    await page.getByTestId('send').click();
    await page.getByTestId('pi-ack').check();
    await page.getByTestId('pi-approve').click();
    const answer = page.getByTestId('model-turn').last();
    await expect(answer).toContainText('Arjun Vellanki would forfeit');
    await page.getByTestId('view-tokenized').click();
    await expect(answer).toContainText('{{PERSON_');
    await expect(answer).not.toContainText('Arjun Vellanki');

    // The core guarantee: no captured Gemini request contained raw identifiers
    expect(gemini.length).toBe(2);
    for (const req of gemini) {
      for (const pii of ['2345 6789 0124', '9876543210', 'ABCPV1234K', 'arjun.v@samplecorp.test', '50100234567812', '+91 98490 12345']) {
        expect(req.body, `request leaked ${pii}`).not.toContain(pii);
      }
    }
    // The escalation (second request) leaks no names either
    for (const pii of RAW_PII) expect(gemini[1]!.body).not.toContain(pii);

    // Vault shows the mappings locally
    await page.getByRole('link', { name: 'Privacy Vault' }).click();
    await expect(page.getByTestId('vault-table')).toContainText('{{GOV_ID_1}}');

    // Sanitized PDF export is generated locally and carries no raw identifiers
    await page.getByLabel('Filter by case').selectOption({ index: 1 });
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-pdf').click()]);
    expect(download.suggestedFilename()).toMatch(/\.sanitized\.pdf$/);
    const pdf = (await readFile((await download.path())!)).toString('latin1');
    expect(pdf.startsWith('%PDF-')).toBe(true);
    expect(pdf).toContain('{{GOV_ID_1}}');
    for (const pii of ['2345 6789 0124', '9876543210', 'ABCPV1234K', ...RAW_PII]) expect(pdf, `pdf leaked ${pii}`).not.toContain(pii);
  });

  test('Air-Gap on an unsupported browser refuses and makes zero network model calls', async ({ page }) => {
    await removeLanguageModel(page);
    const gemini = await stubFirebase(page);
    await page.goto('/');
    await page.getByTestId('airgap-toggle').click();
    await expect(page.getByTestId('airgap-toggle')).toContainText('ON');
    await page.getByTestId('sample-invoice').click();
    await page.getByTestId('analyze').click();
    await expect(page.getByTestId('analysis-status')).toContainText('Chrome 139+');
    await expect(page.getByTestId('payload-inspector')).toHaveCount(0);
    expect(gemini).toHaveLength(0);

    // Cloud escalation is disabled under the lock
    await page.getByTestId('goto-escalate').click();
    await expect(page.getByTestId('send')).toBeDisabled();
  });

  test('Air-Gap with on-device model available runs ON_DEVICE through the Firebase SDK, no network', async ({ page }) => {
    await stubLanguageModel(page, 'available');
    const gemini = await stubFirebase(page);
    await page.goto('/');
    await expect(page.getByTestId('ribbon-availability')).toHaveText('Ready');
    await page.getByTestId('airgap-toggle').click();
    await page.getByTestId('sample-lease').click();
    await page.getByTestId('analyze').click();
    await expect(page.getByTestId('analysis-status')).toContainText('ON_DEVICE');
    await expect(page.getByTestId('ribbon-source')).toHaveText('ON_DEVICE');
    await expect(page.getByTestId('ribbon-local')).toHaveText('1');
    expect(gemini).toHaveLength(0);
    expect(await page.evaluate(() => (window as unknown as { __lmPrompts: number }).__lmPrompts)).toBeGreaterThan(0);
  });

  test('model downloadable: Air-Gap refuses rather than falling back', async ({ page }) => {
    await stubLanguageModel(page, 'downloadable');
    const gemini = await stubFirebase(page);
    await page.goto('/');
    await page.getByTestId('airgap-toggle').click();
    await page.getByTestId('sample-legal').click();
    await page.getByTestId('analyze').click();
    await expect(page.getByTestId('analysis-status')).toContainText('downloadable');
    expect(gemini).toHaveLength(0);
  });
});

// 1x1 transparent PNG
const PNG_1PX = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

test.describe('Additional workflows', () => {
  test('dismissing an entity does not block a later escalation', async ({ page }) => {
    await removeLanguageModel(page);
    const gemini = await stubFirebase(page);
    await page.goto('/');
    await page.getByTestId('sample-lease').click();
    await page.getByTestId('analyze').click();
    await page.getByTestId('pi-ack').check();
    await page.getByTestId('pi-approve').click();
    await expect(page.getByTestId('analysis-status')).toContainText('IN_CLOUD');
    // Unmask the witness (decided not sensitive)
    await page.getByTestId('canvas-original').getByText('Kavya Iyer').click();
    await page.getByTestId('dismiss-span').click();
    await page.getByTestId('goto-escalate').click();
    await page.getByTestId('composer').fill('Who witnessed the lease?');
    await page.getByTestId('send').click();
    await expect(page.getByTestId('pi-outbound')).toContainText('Kavya Iyer');
    await page.getByTestId('pi-ack').check();
    await expect(page.getByTestId('pi-approve')).toBeEnabled();
    await page.getByTestId('pi-approve').click();
    await expect(page.getByTestId('model-turn')).toHaveCount(1);
    expect(gemini).toHaveLength(2);
  });

  test('PDF addendum: text extracted locally, tokenized, PDF bytes never sent', async ({ page, context }) => {
    await removeLanguageModel(page);
    const gemini = await stubFirebase(page);
    const maker = await context.newPage();
    await maker.setContent('<h1>Addendum 1</h1><p>Tenant Arjun Vellanki may keep a pet. Contact 9876543210 or arjun.v@samplecorp.test.</p>');
    const pdf = await maker.pdf();
    await maker.close();

    await page.goto('/');
    await page.getByTestId('sample-lease').click();
    await page.getByTestId('analyze').click();
    await page.getByTestId('pi-ack').check();
    await page.getByTestId('pi-approve').click();
    await expect(page.getByTestId('analysis-status')).toContainText('IN_CLOUD');

    await page.getByTestId('goto-escalate').click();
    await page.getByTestId('tool-pdf').click();
    await page.getByTestId('file-pdf').setInputFiles({ name: 'addendum.pdf', mimeType: 'application/pdf', buffer: pdf });
    await expect(page.getByText(/chars extracted locally/)).toBeVisible({ timeout: 15000 });
    await page.getByTestId('send').click();
    const out = page.getByTestId('pi-outbound');
    await expect(out).toContainText('PDF addendum');
    await expect(out).not.toContainText('Arjun Vellanki');
    await expect(out).not.toContainText('9876543210');
    await page.getByTestId('pi-ack').check();
    await page.getByTestId('pi-approve').click();
    await expect(page.getByTestId('model-turn')).toHaveCount(1);
    const body = gemini.at(-1)!.body;
    expect(body).toContain('may keep a pet');
    expect(body).not.toContain('%PDF');
    expect(body).not.toContain('application/pdf');
    for (const pii of ['Arjun Vellanki', '9876543210', 'arjun.v@samplecorp.test']) expect(body).not.toContain(pii);
  });

  test('image case: on-device transcript is validated and tokenized; no network model call', async ({ page }) => {
    await stubLanguageModel(page, 'available');
    const gemini = await stubFirebase(page);
    await page.goto('/workspace');
    await page.locator('input[type=file][accept="image/jpeg,image/png"]').setInputFiles({ name: 'note.png', mimeType: 'image/png', buffer: PNG_1PX });
    await page.getByTestId('analyze').click();
    await expect(page.getByTestId('analysis-status')).toContainText('ON_DEVICE');
    const sanitized = page.getByTestId('canvas-sanitized');
    await expect(sanitized).toContainText('{{PERSON_1}}');
    await expect(sanitized).toContainText('{{PHONE_1}}');
    await expect(sanitized).not.toContainText('Asha Rao');
    expect(gemini).toHaveLength(0);
  });
});

test.describe('Multi-turn and sync', () => {
  test('a model answer citing an email does not block the next turn', async ({ page }) => {
    await removeLanguageModel(page);
    const gemini = await stubFirebase(page);
    await page.goto('/');
    await page.getByTestId('sample-lease').click();
    await page.getByTestId('goto-escalate').click();
    await page.getByTestId('composer').fill('Who handles disputes for this lease?');
    await page.getByTestId('send').click();
    await page.getByTestId('pi-ack').check();
    await page.getByTestId('pi-approve').click();
    await expect(page.getByTestId('model-turn').first()).toContainText('disputes@rent-authority.test');

    await page.getByTestId('composer').fill('If Arjun leaves after 4 months, what does he lose?');
    await page.getByTestId('send').click();
    const out = page.getByTestId('pi-outbound');
    await expect(out).toContainText('disputes@rent-authority.test'); // replayed history
    await page.getByTestId('pi-ack').check();
    await expect(page.getByTestId('pi-approve')).toBeEnabled();
    await page.getByTestId('pi-approve').click();
    await expect(page.getByTestId('model-turn')).toHaveCount(2);
    expect(gemini).toHaveLength(2);
    expect(gemini[1]!.body).toContain('disputes@rent-authority.test');
  });

  test('Air-Gap pauses Firestore sync', async ({ page }) => {
    await stubLanguageModel(page, 'available');
    await stubFirebase(page);
    const writes: string[] = [];
    page.on('request', (r) => {
      if (/firestore\.googleapis\.com/.test(r.url())) writes.push(r.url());
    });
    await page.goto('/');
    await page.getByTestId('airgap-toggle').click();
    await page.getByTestId('sample-lease').click();
    await page.getByTestId('analyze').click();
    await expect(page.getByTestId('analysis-status')).toContainText('ON_DEVICE');
    await page.waitForTimeout(1500);
    expect(writes).toHaveLength(0);
  });
});
