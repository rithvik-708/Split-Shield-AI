# SplitShield

**Your data. Your device. Your decision.**

SplitShield is a client-first privacy firewall and hybrid AI document workbench built on **Firebase AI Logic**. It analyzes leases, invoices, legal notices, ID records and field notes **on-device with Gemini Nano**, swaps every sensitive identifier for a reversible placeholder, sends only those placeholders to **Cloud Gemini** after you approve the exact payload, and **rehydrates** the answer locally.

```
 CLIENT DEVICE (raw PII stays here)                         CLOUD (sanitized only)
 ┌──────────────────────────────────────────────────┐
 │ 1 TOKENIZE   Gemini Nano structured JSON/enum     │
 │              + regex defense-in-depth             │
 │              + verbatim validation                │
 │   "Arjun Vellanki" → {{PERSON_2}}  (IndexedDB)    │
 │                                                   │   approved bytes only
 │ 2 ESCALATE   Cloud Payload Inspector ─── consent ─┼──────────────────────▶ Cloud Gemini
 │              SHA-256-bound single-use receipt     │                         (Q&A, PDF, audio,
 │              + fail-closed egress guard           │ ◀─────────────────────  Search grounding)
 │ 3 REHYDRATE  {{PERSON_2}} → "Arjun Vellanki"      │   tokenized answer
 │              on screen only                       │
 └──────────────────────────────────────────────────┘
       Telemetry ribbon: response.inferenceSource (on_device / in_cloud), latency, counts
```

> SplitShield reduces exposure; it does **not** guarantee complete PII detection. Automated detection can miss names, free-form addresses or unusual identifiers. Always review the right-hand pane of the Payload Inspector — it is exactly what leaves your device.

---

## Table of contents

1. [What it does](#what-it-does)
2. [Inference mode matrix](#inference-mode-matrix)
3. [Privacy architecture](#privacy-architecture)
4. [Setup](#setup)
5. [Running, testing, building](#running-testing-building)
6. [Deployment (Firebase Hosting)](#deployment-firebase-hosting)
7. [Chrome extension](#chrome-extension)
8. [Project structure](#project-structure)
9. [Known limitations & truthful fallbacks](#known-limitations--truthful-fallbacks)
10. [License](#license)

---

## What it does

| Surface | Purpose |
|---|---|
| **Overview** | Tokenize → Escalate → Rehydrate pipeline with live counts, the inference-mode matrix and proof-of-execution stats. |
| **Document Workspace** | Paste text, upload JPEG/PNG, or load one of three synthetic sample packs. The **Redaction Canvas** shows the original (memory only) beside the sanitized document; select text to mask it, click a highlight to change its category or unmask it, undo any edit. |
| **Cloud Payload Inspector** | Modal consent gate. Left: local context with PII highlighted. Right: the exact outbound payload (turns or raw request JSON), PII counts per category, byte size, target model, execution mode, digest. Approve is disabled until you acknowledge, and disabled entirely if the egress guard finds a leak. |
| **Escalation Workbench** | Multi-turn Q&A, clause risk analysis (`PREFER_IN_CLOUD`), Google Search grounding (with required sources and search suggestions), PDF addenda (text extracted locally) and audio memos (transcribed locally). Toggle **Rehydrated** / **Tokenized** on every answer. |
| **Privacy Vault** | Every placeholder ↔ original mapping in IndexedDB: reveal/hide, delete, clear, export the sanitized document. Never synced. |
| **Execution History** | Every model invocation with its SDK-reported `inferenceSource`, mode, model, latency and status; plus synced sanitized cases you can **rehydrate locally** from the vault. |
| **Settings** | Air-Gap Privacy Lock, on-device model status and download, Remote Config values, Firebase/App Check/auth status, and a clear statement of what stays local vs. what syncs. |

### Synthetic sample packs

All names, numbers and addresses are fictional. The Aadhaar and IBAN values are constructed to pass their checksums so the regex layer can be demonstrated.

- **Residential Lease — Hyderabad**: landlord, tenant, Aadhaar, PAN, phones, emails, bank account, deposit, liability clauses.
- **Medical Invoice — Diagnostic Centre**: patient details, account and policy numbers, diagnostics, itemised charges.
- **Legal Notice — Contract Breach**: contractor and client, IBAN, obligations, breach clause, MSMED/FEMA regulatory scenario (try Search grounding).

---

## Inference mode matrix

All four Firebase AI Logic `InferenceMode`s are implemented in [`src/lib/firebaseHybrid.ts`](src/lib/firebaseHybrid.ts) and reachable from the UI.

| Mode | Where | Model (Remote Config) | Guarantee enforced by SplitShield |
|---|---|---|---|
| `ONLY_ON_DEVICE` | Air-Gap analysis (also pauses Firestore sync), image triage, extension | Gemini Nano (Chrome) | **Preflight guard.** In `@firebase/ai` 3.1.0, if `window.LanguageModel` is absent the SDK creates no Chrome adapter and routes *every* call to the cloud — even in `ONLY_ON_DEVICE`. SplitShield checks availability itself and refuses unless it is `available`, and discards any result whose `inferenceSource` is not `on_device`. |
| `PREFER_ON_DEVICE` | Default document analysis | Nano → `cloud_fallback_model` | Input is **pre-masked** (regex + manual masks). If preflight says Nano is not `available`, a cloud fallback is expected, so the Payload Inspector requires consent first. |
| `PREFER_IN_CLOUD` | Clause risk analysis | `cloud_reasoning_model` → Nano | Sanitized + consented input; if the cloud fails, the SDK may fall back on-device with the same sanitized contents. |
| `ONLY_IN_CLOUD` | Multi-turn Q&A, PDF, audio, Search grounding | `cloud_reasoning_model` | Full sanitized history, consent receipt bound to the payload's SHA-256 digest, fail-closed egress guard. |

Defaults (verified against the Firebase AI Logic model list, November 2026): `cloud_fallback_model = gemini-3.5-flash-lite`, `cloud_reasoning_model = gemini-3.8-flash`, `local_char_threshold = 12000`. Model names are defined in exactly one place ([`src/lib/modelConfig.ts`](src/lib/modelConfig.ts)) as Remote Config defaults.

**Telemetry is never simulated.** Each event records `response.inferenceSource` exactly as the SDK returned it (`null` when no response exists). The one exception is local audio transcription, which calls Chrome's Prompt API directly (no SDK response); it is labelled `LOCAL · Prompt API` with `engine: 'chrome-prompt-api'` rather than faking an SDK value.

Platform constraints respected: `countTokens()` is never used (the docs warn on-device and cloud tokenizers differ); long documents are chunked at `local_char_threshold` characters for on-device runs (Web on-device limit: 9,216 tokens); `initializeDeviceModel()` is only called from a click; images are passed as inline JPEG/PNG only; top-level `generationConfig` is not used in hybrid mode (cloud config goes in `inCloudParams`, on-device JSON schema goes in `onDeviceParams.promptOptions.responseConstraint`); `systemInstruction` is not forwarded on-device, so the on-device system prompt is passed via `initialPrompts`.

---

## Privacy architecture

**Gate by payload, not by mode.** Raw text and images may only reach an `ONLY_ON_DEVICE` model. Everything else gets tokenized text plus a consent receipt.

| Data | Where it lives | Leaves the device? |
|---|---|---|
| Raw document text and images | React state (browser memory) | Never. Gone on reload. |
| Placeholder ↔ original mappings | IndexedDB (`splitshield-vault`) | Never. [`vault.ts`](src/lib/vault.ts) imports no Firebase module (a test asserts this). |
| Telemetry events | `sessionStorage` | Never. No document text is recorded. |
| Sanitized text, summaries, case metadata, sanitized responses, history | Firestore `users/{uid}/cases/...` (offline persistent cache) | Yes, sanitized only. |

Defenses:

1. **Verbatim validation**: every model-extracted entity must occur exactly in the source text, or it is rejected (and counted in the UI).
2. **Regex defense-in-depth**: emails, Indian and international phones, Aadhaar (Verhoeff checksum), PAN, SSN, labelled passport/licence IDs, IBAN (mod-97), labelled and bare bank/account numbers, card numbers.
3. **Deterministic tokenizer**: longest-span overlap resolution (manual > model > regex on ties), word-boundary matching, stable per-case placeholders, reuse of existing vault mappings, dismissals honoured across all sources.
4. **Typed questions, PDFs, transcripts, titles and summaries are tokenized too**: known originals are matched case-insensitively, and capitalised parts of known person names ("Arjun" for "Arjun Vellanki") map to the same placeholder. Terms that appear only outside the main document can be added via **Always mask in requests** in the Workbench.
5. **Consent receipts** are minted only by the Payload Inspector's Approve handler, bound to the payload's SHA-256 digest, single-use, and expire after 5 minutes. Cancel, edits, appended history and retries all require a fresh approval.
6. **Fail-closed egress guard** ([`egressGuard.ts`](src/lib/egressGuard.ts)) recomputes the digest, checks the receipt, scans the serialized payload for any vault original (word-boundary aware, skipping values you explicitly marked *not sensitive*) and re-runs every regex detector. Any hit blocks the request before the SDK is called.
7. **Sanitized persistence**: every Firestore write passes through a builder that runs the same leak scan and throws on a hit. [`firestore.rules`](firestore.rules) restricts users to their own subtree and rejects documents with `rawText`, `mappings`, `original`, `vault` or `image` fields.
8. **Sensitive-data-safe logging**: ESLint forbids `console.log`; warning sites log error *names* only.

---

## Setup

### Prerequisites

- Node.js 20+ (developed on Node 24) and npm.
- A Firebase project (free Spark plan is enough for the Gemini Developer API).
- For on-device inference: **Chrome 139+ on desktop**, with `chrome://flags/#prompt-api-for-gemini-nano-multimodal-input` set to **Enabled**, then restart Chrome. In DevTools, `await LanguageModel.availability()` should return `available`, `downloadable` or `downloading`.

### 1. Install

```bash
npm install
```

### 2. Create and configure the Firebase project

1. In the [Firebase console](https://console.firebase.google.com/) create a project and add a **Web app**.
2. **AI Logic**: open *AI Logic*, choose the **Gemini Developer API** provider and enable it.
3. **Authentication**: enable the **Anonymous** sign-in provider.
4. **Firestore**: create a database (production mode).
5. **Remote Config**: either publish the template (see Deployment) or create the parameters from [`remoteconfig.template.json`](remoteconfig.template.json). The app falls back to the in-code defaults if Remote Config is unreachable.
6. **App Check**: register the web app with **reCAPTCHA Enterprise**, copy the site key, and add your hosting domain (and `localhost` for testing) to the key's allowed domains. Once it is working, **enforce** App Check for *Firebase AI Logic* and *Cloud Firestore*.

### 3. Environment variables

```bash
cp .env.example .env.local
```

Fill in the values from *Project settings → Your apps → Web app*:

| Variable | Notes |
|---|---|
| `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_APP_ID` | Public web config identifiers. |
| `VITE_RECAPTCHA_ENTERPRISE_SITE_KEY` | Enables App Check with `ReCaptchaEnterpriseProvider`. |
| `VITE_APPCHECK_DEBUG` | `true` only for local development. The SDK then prints a debug token in the browser console; register it under *App Check → Manage debug tokens*. The flag is ignored in production builds. **Never commit the token value.** |

Without these variables the app still runs in a clearly labelled *not configured* state: regex detection, tokenization, the vault, the canvas and rehydration all work, while AI calls and sync are disabled.

---

## Running, testing, building

```bash
npm run dev            # Vite dev server on http://localhost:5173
npm run lint           # ESLint (no-console enforced)
npm run typecheck      # tsc -b, strict mode
npm test               # Vitest: unit + integration (65 tests)
npm run test:e2e       # Playwright vs. dev server (run `npx playwright install chromium` once)
npm run test:e2e:prod  # same suite against the minified production build (vite build + preview)
npm run build          # production web build → dist/
npm run build:extension  # MV3 extension → dist-extension/
```

**Test coverage**

- *Unit*: PII detectors and checksums, token generation, duplicates, overlapping substrings, word boundaries, hallucination rejection, placeholder stability, rehydration round-trips, sanitized payload generation, consent receipts (missing, reused, mismatched, tampered, leaking), IndexedDB vault isolation.
- *Integration*: the hybrid router with the SDK boundary mocked. Tests cover: `ONLY_ON_DEVICE` makes **zero** model calls without `LanguageModel`; refusal while downloadable; routing-violation discard; `PREFER_ON_DEVICE` requiring consent when Nano is unavailable; exact multi-turn payload plus grounding tool; single-use receipts; the Air-Gap lock; and the sanitized Firestore boundary and rules.
- *End-to-end (Playwright, real browser, real Firebase JS SDK)*: load the sample lease → regex masking → analyze → Payload Inspector → approve → validated entities → dismiss and undo → escalate a question containing a real name → cancel (nothing sent) → retry and approve → rehydrated vs. tokenized answer → vault. Every captured Gemini request body is asserted to contain no raw identifiers. Also covered: an unsupported browser under Air-Gap (zero network calls), on-device execution through the real SDK's Chrome adapter (stubbed `LanguageModel`, `inferenceSource: on_device`, zero network), a downloadable model (refusal instead of fallback), dismiss-then-escalate, a two-turn conversation whose first answer cites an email (must not block the next turn), Air-Gap pausing Firestore sync, a real PDF through the pdf.js worker (body contains the extracted text, never `%PDF` bytes or raw identifiers), an image case whose on-device transcript is validated and tokenized, and an extension smoke test (unpacked MV3 load, service worker registers, side panel masks a selection; requires `npm run build:extension` first). The E2E suite intercepts all Google endpoints and uses the obviously fake values in [`.env.e2e`](.env.e2e). It therefore checks SplitShield's behaviour, not Google's live services.

---

## Deployment (Firebase Hosting)

```bash
npm install -g firebase-tools
firebase login
firebase use --add                 # select your project
npm run build
firebase deploy --only hosting,firestore:rules,remoteconfig
```

[`firebase.json`](firebase.json) serves `dist/` as an SPA with security headers and long-lived caching for hashed assets. After the first deploy:

1. Add the Hosting domain (`<project>.web.app`) to the reCAPTCHA Enterprise key's allowed domains.
2. In App Check, **enforce** for AI Logic and Firestore.
3. Open the hosted URL in Chrome 139+ with the flag enabled to show true on-device execution. Without the flag, judges get the consented cloud fallback automatically.

Model governance: on 1 December 2026, Gemini Developer API requests to `gemini-2.5-*` begin auto-routing to newer models. SplitShield does not use 2.5 models, and every model string can be changed in Remote Config without redeploying.

---

## Chrome extension

```bash
npm run build:extension
```

Then open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and select `dist-extension/`.

- Right-click selected text → **Tokenize selection with SplitShield**. The side panel opens with the selection already regex-masked.
- **Detect names on-device** reuses the shared `analyzeOnDeviceOnly` router (`ONLY_ON_DEVICE`, same preflight guard).
- **Save sanitized case** writes through the same leak-checked Firestore builder.
- By design, the extension never sends document text to the cloud. Consented escalation lives in the web app, where the Payload Inspector is.
- The extension has its own IndexedDB vault, separate from the web app's origin.
- reCAPTCHA-based App Check cannot run on `chrome-extension://` pages, so the extension reports App Check as `unsupported-in-extension`. If you enforce App Check for Firestore, extension saves will be rejected; use a custom App Check provider if you need both.

---

## Project structure

```
├── LICENSE                     Apache-2.0 (full text)
├── firebase.json               Hosting, Firestore rules, Remote Config
├── firestore.rules             owner-only, raw-field-rejecting rules
├── remoteconfig.template.json  model governance + feature flags
├── extension/                  MV3: manifest, service worker, side panel
├── e2e/                        Playwright specs + test-only network/LanguageModel stubs
├── tests/                      Vitest unit + integration
└── src/
    ├── types/splitshield.ts    domain types (Raw* vs Sanitized*)
    ├── lib/
    │   ├── firebase.ts         App, App Check, anon Auth, Firestore cache, Remote Config, AI
    │   ├── firebaseHybrid.ts   hybrid inference router (all 4 modes) + telemetry capture
    │   ├── modelConfig.ts      the only place model IDs are defined
    │   ├── detectors.ts        regex defense-in-depth (+ Verhoeff, mod-97)
    │   ├── tokenizer.ts        validation, overlap resolution, stable placeholders
    │   ├── rehydrator.ts       local placeholder restoration
    │   ├── egressGuard.ts      digest-bound consent receipts + leak scan
    │   ├── vault.ts            IndexedDB mapping vault (no Firebase imports)
    │   ├── persistence.ts      sanitized Firestore records (leak-checked)
    │   ├── pdfAndAudio.ts      local PDF text extraction, file helpers
    │   ├── telemetry.ts        execution telemetry store
    │   └── samplePacks.ts      synthetic documents
    ├── state/                  CaseContext (memory-only raw text), ConsentContext
    ├── hooks/                  useHybridInference, usePrivacyVault, useTelemetry, useModelConfig
    ├── components/             TelemetryRibbon, RedactionCanvas, PayloadInspectorModal,
    │                           EscalationWorkbench, PrivacyVault, CaseSidebar, layout/
    └── pages/                  Dashboard, Workspace, Escalate, Vault, History, Settings
```

---

## Known limitations & truthful fallbacks

- **Detection is not perfect.** Names and free-form addresses rely on Gemini Nano (or the cloud fallback) and on manual masking. Regex covers structured identifiers only.
- **Cloud fallback for analysis exposes names.** When Nano is unavailable, the `PREFER_ON_DEVICE` fallback payload already masks structured identifiers, but names and addresses are still visible until the model detects them. The Inspector says so explicitly. Mask them manually first, or use Air-Gap mode.
- **Residual race in `PREFER_ON_DEVICE`.** If preflight reports `available` but the SDK's own check then fails, the SDK may fall back to cloud without a modal. The input is pre-masked either way, and any such run is recorded with `inferenceSource: in_cloud` in the ribbon and history.
- **Images are on-device only.** An image cannot be tokenized before upload, so if Nano's image input is unavailable, image analysis is refused rather than uploaded. When it runs, Nano returns a verbatim transcript that becomes the case text, so entities are validated and tokenized like any document.
- **Audio** is processed only if Chrome's Prompt API reports audio input as available, for local transcription. The Firebase hybrid adapter only converts text and JPEG/PNG on-device. Otherwise you can paste a transcript (tokenized locally before review); raw audio is never uploaded.
- **PDFs** are never uploaded. pdf.js extracts the text layer locally, and scanned pages without a text layer are skipped and reported.
- **Multi-turn chat, PDFs, audio and Search grounding are cloud-only** in Firebase AI Logic on the web. That is why they always go through consent.
- **Search grounding** may send your sanitized question to Google Search as a query. Results display the required sources and Google Search suggestions (rendered in a shadow root).
- **Not legal, medical or financial advice.**
- **Live verification**: this repository's automated tests intercept Google endpoints. Run against your own Firebase project to verify live Gemini and App Check behaviour.

---

## License

[Apache License 2.0](LICENSE).
