# MASTER PROJECT BUILD PROMPT — SPLITSHIELD

You are a principal software architect, senior full-stack engineer, AI infrastructure engineer, and award-winning product designer.

Your task is to build **SplitShield**, a production-quality, privacy-first hybrid AI document intelligence platform for the #BuildHybridAI 2026 hackathon.

You must build a working application, not merely a UI prototype.

You are responsible for architecture, implementation, Firebase integration, AI inference orchestration, privacy engineering, testing, deployment readiness, and documentation.

---

# 1. PRODUCT VISION

## SplitShield — Your Data. Your Device. Your Decision.

SplitShield is a client-first privacy firewall and hybrid AI document intelligence platform.

Its primary purpose is to allow users to analyze sensitive documents without unnecessarily exposing personally identifiable information (PII) to external AI services.

The platform uses a three-stage architecture:

1. **TOKENIZE:** Process documents locally using Gemini Nano 4. Detect sensitive information and replace it with reversible placeholders.
2. **ESCALATE:** When advanced reasoning or unsupported modalities are required, request explicit user consent and send only sanitized information to Cloud Gemini.
3. **REHYDRATE:** Restore the original identifiers locally when displaying the AI-generated response.

The fundamental architectural principle:

**Raw sensitive information must never leave the user's device during the cloud escalation workflow.**

The application must make this architecture visible and verifiable through its interface.

This is not another generic AI chatbot. It is a privacy-preserving AI execution environment.

# 2. TECHNOLOGY STACK

Use the following technologies:

### Frontend
- React 19
- TypeScript
- Vite
- Tailwind CSS v4
- Lucide React
- Framer Motion
- React Router

### AI Infrastructure
- Firebase AI Logic
- Firebase JavaScript SDK v13.0.0+
- Gemini Nano 4 for supported on-device inference
- Gemini Cloud models through Firebase AI Logic
- Structured JSON generation
- Google Search Grounding where supported

### Firebase Services
- Firebase Authentication
- Anonymous Authentication
- Firebase App Check
- Firebase Firestore
- Firestore Offline Persistence
- Firebase Remote Config
- Firebase Hosting

### Local Storage
- IndexedDB for the sensitive PII mapping vault
- Browser memory for transient sensitive information

### Development
- TypeScript strict mode
- ESLint
- Git
- Vitest
- Playwright

Do not introduce unnecessary backend infrastructure.

Keep the architecture client-first.

# 3. CORE SYSTEM ARCHITECTURE

Implement the following architecture.

## Stage A — Local Document Intelligence

Users should be able to:

- Paste raw text.
- Upload JPEG and PNG images.
- Upload synthetic sample documents.
- Analyze leases, invoices, legal notices, ID records, and handwritten notes.

Use Gemini Nano 4 through Firebase AI Logic.

Configure structured output with the following document categories:

LEASE
INVOICE
LEGAL_NOTICE
ID_RECORD
FIELD_NOTE

Extract the following sensitive entity categories:

PERSON
PHONE
EMAIL
GOV_ID
ADDRESS
ACCOUNT_NO

The model should return:

- Document category.
- Brief summary.
- Detected sensitive entities.
- Exact text of each entity.
- Entity category.

Use structured JSON output with Firebase Schema APIs.

Implement deterministic validation after model extraction.

Every extracted substring must be validated against the original document.

Add regex-based defense-in-depth for:
- Email addresses.
- International and Indian phone numbers.
- Government identifiers.
- Bank account numbers.
- IBAN-like identifiers.

Never rely exclusively on LLM extraction for PII protection.

## Stage B — Tokenization Engine

Create a dedicated tokenization engine.

Example:

Original document:

"John Smith signed a rental agreement with ABC Properties at Hyderabad. His phone number is 9876543210."

Tokenized document:

"{{PERSON_1}} signed a rental agreement with {{PERSON_2}} at {{ADDRESS_1}}. His phone number is {{PHONE_1}}."

Maintain a bidirectional mapping:

{
  "{{PERSON_1}}": "John Smith",
  "{{PERSON_2}}": "ABC Properties",
  "{{ADDRESS_1}}": "Hyderabad",
  "{{PHONE_1}}": "9876543210"
}

Requirements:

- Generate unique placeholder identifiers.
- Maintain stable mappings within a case.
- Prevent accidental replacement of overlapping identifiers.
- Support multiple occurrences of the same entity.
- Allow manual PII selection and masking.
- Allow users to edit or remove incorrect detections.
- Store mappings exclusively in IndexedDB.
- Never synchronize raw mappings to Firestore.
- Never include raw mappings in analytics or logs.

Implement a reliable rehydration engine that restores placeholders in AI-generated responses.

## Stage C — Consented Cloud Escalation

Some operations cannot be performed by the on-device model.

Examples:

- Multi-turn document Q&A.
- Multi-page PDF analysis.
- Audio memo analysis.
- Advanced legal clause analysis.
- Regulatory verification using Google Search Grounding.

When these operations are requested:

1. Intercept the operation.
2. Tokenize all relevant document context locally.
3. Generate the exact outbound sanitized payload.
4. Display the Cloud Payload Inspector.
5. Require explicit user approval.
6. Send only the sanitized payload.
7. Receive the cloud response.
8. Rehydrate placeholders locally.
9. Display the final response.

The user must always understand exactly what is being sent to the cloud.

No cloud request involving sensitive document context may bypass the consent interface.

## Stage D — Local Rehydration

Example cloud response:

"{{PERSON_1}} may be liable for the penalty under the applicable rental agreement."

Rehydrated response:

"John Smith may be liable for the penalty under the applicable rental agreement."

Provide two viewing modes:

- Rehydrated Response.
- Original Tokenized Response.

All rehydration must happen locally.

# 4. HYBRID INFERENCE ENGINE

This is the most important technical component.

Create:

src/lib/firebaseHybrid.ts

Implement a centralized hybrid inference router using Firebase AI Logic.

All four inference modes must be implemented and reachable through appropriate application workflows.

### ONLY_ON_DEVICE

Used for Air-Gap Privacy Lock.

Requirements:
- Never silently fall back to cloud.
- Reject cloud network escalation.
- Display model availability.
- Display download progress.
- Provide a clear setup message if Nano 4 is unavailable.

### PREFER_ON_DEVICE

Default document analysis mode.

Requirements:
- Prefer Gemini Nano 4.
- Allow documented cloud fallback.
- Use Remote Config for the fallback model.
- Record the actual inference source.

### PREFER_IN_CLOUD

Used for advanced clause analysis.

Requirements:
- Prefer Cloud Gemini.
- Gracefully fall back to local inference when supported.
- Clearly communicate execution mode.

### ONLY_IN_CLOUD

Used for consented advanced workloads.

Requirements:
- Cloud Gemini execution.
- Explicit consent.
- Sanitized payload only.
- Multi-turn conversation support.
- PDF and audio workflows where supported.
- Google Search Grounding where supported.

### Model Governance

Use Firebase Remote Config.

Initial configuration:

cloud_fallback_model = gemini-3.5-flash-lite

cloud_reasoning_model = gemini-3.8-flash

local_char_threshold = 12000

Never hardcode model names throughout the application.

Keep them centrally configurable.

Verify all model identifiers against the actual Firebase AI Logic documentation and available model support before implementation.

### Execution Telemetry

After every model invocation, capture:

- response.inferenceSource
- Execution latency.
- Inference mode.
- Model identifier.
- Success/failure status.
- Whether local execution was achieved.

Never fabricate ON_DEVICE or IN_CLOUD status.

The displayed telemetry must originate from actual SDK responses.

Important constraints:

- Never use countTokens() to estimate hybrid compatibility.
- Respect the documented on-device token and output limits.
- Use local chunking where appropriate.
- Initialize the on-device model only following an explicit user interaction.
- Pass supported images as inline JPEG/PNG data.
- Never pass remote image URLs to on-device inference.
- Validate actual SDK method signatures against installed TypeScript definitions.

# 5. APPLICATION DESIGN

Build a premium, sophisticated, dark-themed interface.

Design inspiration:

- Linear
- Vercel
- Raycast
- Apple Intelligence
- Modern security dashboards

Visual direction:

- Deep charcoal background.
- Subtle borders.
- Restrained emerald and cyan accents.
- Sophisticated typography.
- Minimal gradients.
- Carefully designed spacing.
- Smooth transitions.
- High-quality empty states.
- Responsive layouts.

Avoid:
- Generic AI chatbot layouts.
- Excessive gradients.
- Unnecessary glassmorphism.
- Oversized dashboard cards.
- Excessive animations.
- Decorative elements without functional purpose.

The application should feel like a professional privacy engineering workstation.

## Main Application Layout

Create a persistent application shell with:

1. Left navigation sidebar.
2. Top execution telemetry ribbon.
3. Main workspace.
4. Context-sensitive inspector panel.

Navigation:

- Overview
- Document Workspace
- Privacy Vault
- Escalation Workbench
- Execution History
- Settings

# 6. CRITICAL UI COMPONENTS

## A. Telemetry Ribbon

Create:

src/components/TelemetryRibbon.tsx

Display:

- Current inference source.
- ON_DEVICE / IN_CLOUD.
- Model availability.
- Model download progress.
- Last execution latency.
- Local inference count.
- Cloud inference count.
- Sensitive identifiers masked.
- Air-Gap Privacy Lock status.

Use visually distinct states for local and cloud execution.

Make the ribbon update from actual inference events.

## B. Redaction Canvas

Create:

src/components/RedactionCanvas.tsx

Build a split-pane document workspace.

Left panel:
- Original document.
- Highlighted PII.
- Entity category labels.
- Document summary.

Right panel:
- Tokenized document.
- Placeholder mappings.
- Redaction statistics.

Allow users to:
- Select text.
- Manually mask information.
- Change entity categories.
- Undo redactions.
- Inspect detected entities.
- Compare original and sanitized content.

## C. Cloud Payload Inspector

Create:

src/components/PayloadInspectorModal.tsx

This is a flagship feature.

Whenever a cloud operation is requested, show a consent modal.

Display:

LEFT:
Original local context with highlighted sensitive information.

RIGHT:
Exact sanitized payload that will be transmitted.

Include:
- Detected PII count.
- Masking statistics.
- Outbound payload size.
- Operation requested.
- Target model.
- Execution mode.

Actions:

- Cancel.
- Approve & Escalate.

The approval button must trigger the actual sanitized cloud operation.

## D. Escalation Workbench

Create:

src/components/EscalationWorkbench.tsx

Support:

- Multi-turn Q&A.
- PDF addendum analysis.
- Audio memo analysis.
- Legal clause analysis.
- Search Grounding.

Show conversation history and contextual references.

All sensitive context must pass through the tokenization and consent pipeline before cloud execution.

## E. Privacy Vault

Create:

src/components/PrivacyVault.tsx

Display locally stored mappings.

Show:

- Placeholder.
- Original entity.
- Entity type.
- Associated case.
- Storage status.

Provide:
- Reveal/hide controls.
- Delete individual mappings.
- Clear vault.
- Export sanitized document.

Never transmit this vault to Firebase.

# 7. SAMPLE DOCUMENTS

Build three complete synthetic sample packs.

### Sample 1: Rental Agreement

Include:
- Tenant name.
- Landlord name.
- Contact information.
- Rental address.
- Government identifier.
- Security deposit.
- Liability clauses.

### Sample 2: Medical Invoice

Include:
- Patient name.
- Contact information.
- Synthetic account number.
- Diagnostic details.
- Itemized charges.

Use entirely fictional information.

### Sample 3: Legal Notice

Include:
- Contractor and client details.
- Synthetic IBAN/account identifier.
- Contractual obligations.
- Breach clauses.
- Regulatory verification scenario.

These documents must be available through one-click demo buttons.

# 8. FIREBASE INTEGRATION

Implement actual Firebase services.

### Authentication
Use Anonymous Authentication to provide frictionless access.

### App Check
Implement production App Check with the appropriate provider.

Keep development debug token handling restricted to development environments.

Never commit actual debug tokens.

### Firestore
Persist:
- Sanitized document text.
- Sanitized summaries.
- Case metadata.
- Execution history.
- Sanitized cloud responses.

Never persist:
- Original PII.
- Raw documents containing sensitive identifiers.
- IndexedDB vault mappings.

### Remote Config
Manage:
- Fallback model.
- Reasoning model.
- Character thresholds.
- Feature flags.

### Offline Persistence
Implement Firestore offline persistence for sanitized case records.

Make the distinction between local sensitive storage and cloud-synchronized sanitized storage explicit.

# 9. PROJECT STRUCTURE

Use a clean, scalable architecture.

splitshield/
├── LICENSE
├── README.md
├── .env.example
├── .gitignore
├── package.json
├── firebase.json
├── firestore.rules
├── remoteconfig.template.json
├── vite.config.ts
├── extension/
│   ├── manifest.json
│   ├── background.ts
│   ├── sidepanel.html
│   └── sidepanel.tsx
└── src/
    ├── main.tsx
    ├── App.tsx
    ├── types/
    │   └── splitshield.ts
    ├── lib/
    │   ├── firebase.ts
    │   ├── firebaseHybrid.ts
    │   ├── vault.ts
    │   ├── tokenizer.ts
    │   ├── rehydrator.ts
    │   ├── pdfAndAudio.ts
    │   ├── telemetry.ts
    │   └── samplePacks.ts
    ├── hooks/
    │   ├── useHybridInference.ts
    │   ├── usePrivacyVault.ts
    │   └── useTelemetry.ts
    ├── components/
    │   ├── layout/
    │   ├── TelemetryRibbon.tsx
    │   ├── RedactionCanvas.tsx
    │   ├── PayloadInspectorModal.tsx
    │   ├── EscalationWorkbench.tsx
    │   ├── PrivacyVault.tsx
    │   └── CaseSidebar.tsx
    └── pages/
        ├── Dashboard.tsx
        ├── Workspace.tsx
        ├── Vault.tsx
        ├── History.tsx
        └── Settings.tsx

# 10. SECURITY AND PRIVACY REQUIREMENTS

Treat privacy as a core architectural requirement, not a UI feature.

Implement:

- Client-side PII detection.
- Deterministic tokenization.
- Local-only mapping storage.
- Explicit cloud consent.
- Sanitized Firestore persistence.
- Secure Firebase rules.
- Input validation.
- Error handling.
- Sensitive-data-safe logging.

Do not claim that SplitShield guarantees complete PII detection or absolute privacy.

Provide clear warnings that automated detection can miss sensitive information and allow manual review before escalation.

Ensure cancellation, failed requests, and retries do not accidentally transmit original documents.

# 11. TESTING

Write meaningful tests.

### Unit Tests
- PII detection.
- Token generation.
- Duplicate entity handling.
- Overlapping substring handling.
- Rehydration.
- Sanitized payload generation.
- Consent validation.

### Integration Tests
- Local inference workflow.
- Cloud escalation workflow.
- Telemetry updates.
- Firestore sanitized persistence.
- IndexedDB vault isolation.

### End-to-End Tests
- Upload a sample lease.
- Analyze and redact.
- Inspect the tokenized output.
- Request advanced analysis.
- Review the payload.
- Approve cloud escalation.
- Rehydrate the response.

Test unsupported-browser and unavailable-model scenarios.

Do not pretend that real on-device inference works if the browser does not support it.

# 12. CHROME EXTENSION

After the web application is stable, implement a Manifest V3 Chrome Extension.

Features:

- Context menu integration.
- Select webpage text.
- Tokenize selected text.
- Open SplitShield side panel.
- Reuse the shared hybrid inference engine.
- Save sanitized cases.

Do not compromise the core web application to complete this extension.

# 13. IMPLEMENTATION STRATEGY

Work in the following phases.

**PHASE 1 — Foundation**
- Inspect environment.
- Initialize project.
- Install dependencies.
- Configure TypeScript.
- Set up Firebase.
- Validate SDK compatibility.

**PHASE 2 — Core Privacy Engine**
- Build PII extraction.
- Implement deterministic tokenization.
- Implement IndexedDB vault.
- Build rehydration.
- Write unit tests.

**PHASE 3 — Hybrid AI**
- Implement all four inference modes.
- Integrate Gemini Nano 4.
- Integrate Cloud Gemini.
- Implement Remote Config.
- Capture real inferenceSource.
- Build telemetry.

**PHASE 4 — Application Interface**
- Build application shell.
- Build document workspace.
- Build Redaction Canvas.
- Build Privacy Vault.
- Build Payload Inspector.
- Build Escalation Workbench.

**PHASE 5 — Firebase Persistence**
- Anonymous authentication.
- App Check.
- Firestore.
- Offline persistence.
- Security rules.

**PHASE 6 — Advanced Workflows**
- PDF processing.
- Audio processing.
- Multi-turn Q&A.
- Search Grounding.
- Sanitized cloud escalation.

**PHASE 7 — Chrome Extension**
- Manifest V3.
- Side panel.
- Context menus.
- Shared inference engine.

**PHASE 8 — Testing and Deployment**
- Build verification.
- Security audit.
- End-to-end tests.
- Firebase Hosting.
- Documentation.
- Demo preparation.

# 14. EXECUTION RULES

Follow these rules throughout implementation.

1. Do not generate the entire application as one enormous component.
2. Do not use mock AI responses in production workflows.
3. Do not simulate hybrid inference telemetry.
4. Do not hardcode successful model availability.
5. Do not store raw PII in Firestore.
6. Do not bypass cloud consent.
7. Do not invent Firebase SDK methods.
8. Verify installed SDK typings and official documentation before integrating APIs.
9. Keep components modular and reusable.
10. Maintain strict TypeScript typing.
11. Run the build and tests after each major phase.
12. Fix errors instead of hiding them with TypeScript suppressions.
13. Never leave important buttons nonfunctional.
14. Use synthetic data in all demonstration workflows.
15. Document any feature that cannot be implemented because of platform or model limitations.

If a requested capability is unsupported by the installed SDK or browser, implement the safest truthful fallback and explain the limitation.

Do not silently substitute a cloud model for a requested ONLY_ON_DEVICE operation.

# 15. FINAL ACCEPTANCE CRITERIA

The project is complete only when:

- The web application builds successfully.
- The document workspace is fully functional.
- PII can be extracted and tokenized.
- Placeholder mappings remain local.
- Rehydration works.
- All four inference modes are implemented.
- Actual Firebase AI Logic calls execute.
- Actual inferenceSource telemetry is displayed.
- Cloud escalation requires consent.
- Only sanitized payloads are transmitted.
- Firestore stores sanitized records.
- Synthetic sample packs work.
- Error and unsupported-browser states are handled.
- Security and privacy tests pass.
- README contains complete setup instructions.
- Root LICENSE contains the full Apache-2.0 license.
- Deployment instructions are documented.

---

# YOUR FIRST ACTION

Do not immediately start generating components.

First:

1. Inspect the existing repository and its files.
2. Identify the current implementation state.
3. Read the Firebase Agent Skills and relevant SDK documentation.
4. Verify the available Firebase AI Logic APIs and model support.
5. Create an implementation plan with milestones.
6. Identify technical risks and dependencies.
7. Start implementing Phase 1.

Maintain a checklist of completed and pending tasks.

Work autonomously, make sensible engineering decisions, and continue through implementation rather than stopping after producing a plan.

Your objective is to deliver a complete, polished, technically credible hybrid AI privacy platform that judges can actually use and inspect.

**Build SplitShield. Make privacy measurable. Make hybrid execution visible.**