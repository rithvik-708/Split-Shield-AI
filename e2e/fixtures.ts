/**
 * Test-only network and browser stubs. NOTHING here ships in the app.
 * - All Google/Firebase endpoints are intercepted; Gemini responses are canned.
 * - Every outbound Gemini request body is captured so tests can assert that no
 *   raw PII ever left the page.
 */
import type { Page, Route } from '@playwright/test';

export const RAW_PII = [
  'Arjun Vellanki',
  'Meera Raghunathan',
  '2345 6789 0124',
  '9876543210',
  'ABCPV1234K',
  'arjun.v@samplecorp.test',
  'meera.raghunathan@examplemail.test',
  '50100234567812',
  '+91 98490 12345',
];

export interface Captured {
  url: string;
  body: string;
}

export async function stubFirebase(page: Page): Promise<Captured[]> {
  const gemini: Captured[] = [];

  await page.route(/identitytoolkit\.googleapis\.com\/.*accounts:signUp/, (r) =>
    r.fulfill({ json: { kind: 'identitytoolkit#SignupNewUserResponse', idToken: 'e2e.id.token', refreshToken: 'e2e-refresh', expiresIn: '3600', localId: 'e2e-user' } }),
  );
  await page.route(/identitytoolkit\.googleapis\.com\/.*accounts:lookup/, (r) => r.fulfill({ json: { users: [{ localId: 'e2e-user', providerUserInfo: [] }] } }));
  await page.route(/securetoken\.googleapis\.com/, (r) => r.fulfill({ json: { id_token: 'e2e.id.token', refresh_token: 'e2e-refresh', expires_in: '3600', user_id: 'e2e-user' } }));
  await page.route(/firebaseinstallations\.googleapis\.com|firebaseremoteconfig\.googleapis\.com|firestore\.googleapis\.com/, (r) => r.abort());

  await page.route(/generateContent/, async (route: Route) => {
    const body = route.request().postData() ?? '';
    gemini.push({ url: route.request().url(), body });
    const isExtraction = body.includes('responseSchema');
    let text: string;
    if (isExtraction) {
      text = JSON.stringify({
        documentType: 'LEASE',
        briefSummary: 'Residential lease between Meera Raghunathan (landlord) and Arjun Vellanki (tenant) with a six-month deposit.',
        entities: [
          { category: 'PERSON', exactText: 'Meera Raghunathan' },
          { category: 'PERSON', exactText: 'Arjun Vellanki' },
          { category: 'PERSON', exactText: 'Kavya Iyer' },
          { category: 'ADDRESS', exactText: 'Flat 402, Lakeview Residency, Plot 77, Kondapur, Hyderabad 500084' },
          { category: 'PERSON', exactText: 'Hallucinated Person' },
        ],
      });
    } else {
      const ph = body.match(/\{\{PERSON_\d+\}\}/g) ?? ['{{PERSON_1}}'];
      const lastUser = body.slice(body.lastIndexOf('"role":"user"'));
      text = lastUser.includes('disputes')
        ? 'Contact the Rent Authority at disputes@rent-authority.test or call +91 40 2345 6789.'
        : `${ph[ph.length - 1]} would forfeit one month's deposit if leaving within the six-month lock-in.`;
    }
    await route.fulfill({
      json: { candidates: [{ content: { role: 'model', parts: [{ text }] }, finishReason: 'STOP', index: 0 }] },
    });
  });
  return gemini;
}

/** Install a fake Chrome LanguageModel (Prompt API) before page scripts run. */
export async function stubLanguageModel(page: Page, availability: 'available' | 'downloadable' | 'unavailable') {
  await page.addInitScript((a) => {
    const reply = JSON.stringify({
      documentType: 'LEASE',
      briefSummary: 'Lease between landlord and tenant.',
      entities: [
        { category: 'PERSON', exactText: 'Meera Raghunathan' },
        { category: 'PERSON', exactText: 'Arjun Vellanki' },
      ],
    });
    (window as unknown as Record<string, unknown>).__lmPrompts = 0;
    (window as unknown as Record<string, unknown>).LanguageModel = {
      availability: async () => a,
      create: async () => ({
        prompt: async (msgs: { content: { type: string }[] }[]) => {
          (window as unknown as Record<string, number>).__lmPrompts++;
          const hasImage = Array.isArray(msgs) && msgs.some((m) => Array.isArray(m.content) && m.content.some((c) => c.type === 'image'));
          if (hasImage) {
            return JSON.stringify({
              transcript: 'FIELD NOTE 14 Nov: Met Asha Rao at the site office. Call back on 9123456780.',
              documentType: 'FIELD_NOTE',
              briefSummary: 'Asha Rao asked for a call back.',
              entities: [{ category: 'PERSON', exactText: 'Asha Rao' }],
            });
          }
          return reply;
        },
        promptStreaming: () => new ReadableStream(),
        destroy() {},
      }),
    };
  }, availability);
}

/** Simulate a browser without the Prompt API (Playwright's Chromium ships a real one). */
export async function removeLanguageModel(page: Page) {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'LanguageModel', { value: undefined, configurable: true, writable: true });
  });
}
