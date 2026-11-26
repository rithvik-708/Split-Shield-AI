/**
 * Deterministic tokenization engine.
 *
 * Pipeline:
 *  1. validateCandidates — every model/manual entity must exist verbatim in the
 *     source text; hallucinated substrings are rejected.
 *  2. locate all occurrences (word-boundary aware) + regex defense-in-depth.
 *  3. resolveOverlaps — longest span wins, then manual > model > regex.
 *  4. assignPlaceholders — stable per case: the same original always maps to
 *     the same placeholder, and existing vault mappings are reused.
 *  5. build the sanitized string.
 */
import { ENTITY_CATEGORIES, type EntityCandidate, type EntityCategory, type Placeholder, type RawSpan, type TokenizationResult, type VaultMapping } from '../types/splitshield';
import { runDetectors } from './detectors';

const SOURCE_RANK: Record<RawSpan['source'], number> = { manual: 3, model: 2, regex: 1 };

export const MIN_ENTITY_LENGTH = 2;

export function emptyStats(): Record<EntityCategory, number> {
  return Object.fromEntries(ENTITY_CATEGORIES.map((c) => [c, 0])) as Record<EntityCategory, number>;
}

/** Normalisation key so "John  Smith" and "john smith" share one placeholder. */
export function normaliseKey(text: string): string {
  return text.replace(/\s+/g, ' ').trim().toLowerCase();
}

export function makePlaceholder(category: EntityCategory, index: number): Placeholder {
  return `{{${category}_${index}}}` as Placeholder;
}

export function parsePlaceholder(p: string): { category: EntityCategory; index: number } | null {
  const m = /^\{\{(PERSON|PHONE|EMAIL|GOV_ID|ADDRESS|ACCOUNT_NO)_(\d+)\}\}$/.exec(p);
  if (!m) return null;
  return { category: m[1] as EntityCategory, index: Number(m[2]) };
}

const isWordChar = (ch: string | undefined) => !!ch && /[\p{L}\p{N}_]/u.test(ch);

/** Find every occurrence of `needle` in `text` respecting word boundaries at alphanumeric edges. */
export function findOccurrences(text: string, needle: string, caseInsensitive = false): { start: number; end: number }[] {
  if (needle.length < MIN_ENTITY_LENGTH) return [];
  const hay = caseInsensitive ? text.toLowerCase() : text;
  const ndl = caseInsensitive ? needle.toLowerCase() : needle;
  const out: { start: number; end: number }[] = [];
  let from = 0;
  while (from <= hay.length - ndl.length) {
    const i = hay.indexOf(ndl, from);
    if (i === -1) break;
    const end = i + ndl.length;
    const leftOk = !(isWordChar(needle[0]) && isWordChar(text[i - 1]));
    const rightOk = !(isWordChar(needle[needle.length - 1]) && isWordChar(text[end]));
    if (leftOk && rightOk) out.push({ start: i, end });
    from = i + 1;
  }
  return out;
}

export interface ValidationReport {
  accepted: EntityCandidate[];
  /** Candidates whose text does not occur verbatim in the document (likely hallucinated). */
  rejected: EntityCandidate[];
}

/** Deterministically validate model/manual output against the original document. */
export function validateCandidates(text: string, candidates: EntityCandidate[]): ValidationReport {
  const accepted: EntityCandidate[] = [];
  const rejected: EntityCandidate[] = [];
  const seen = new Set<string>();
  for (const c of candidates) {
    if (!c || typeof c.text !== 'string' || !ENTITY_CATEGORIES.includes(c.category)) {
      rejected.push(c);
      continue;
    }
    const t = c.text.trim();
    const key = `${c.category}|${t}`;
    if (t.length < MIN_ENTITY_LENGTH || findOccurrences(text, t).length === 0) {
      rejected.push(c);
      continue;
    }
    if (seen.has(key)) continue;
    seen.add(key);
    accepted.push({ ...c, text: t });
  }
  return { accepted, rejected };
}

/** Greedy overlap resolution: longest first, then by source rank, then earliest. */
export function resolveOverlaps(spans: (RawSpan & { priority?: number })[]): RawSpan[] {
  const sorted = [...spans].sort(
    (a, b) =>
      b.end - b.start - (a.end - a.start) ||
      SOURCE_RANK[b.source] - SOURCE_RANK[a.source] ||
      (b.priority ?? 0) - (a.priority ?? 0) ||
      a.start - b.start,
  );
  const chosen: RawSpan[] = [];
  for (const s of sorted) {
    if (chosen.some((c) => s.start < c.end && c.start < s.end)) continue;
    chosen.push({ start: s.start, end: s.end, text: s.text, category: s.category, source: s.source });
  }
  return chosen.sort((a, b) => a.start - b.start);
}

export interface TokenizeOptions {
  caseId: string;
  /** Validated (or to-be-validated) entities from the model and manual masking. */
  candidates: EntityCandidate[];
  /** Existing vault mappings for this case — reused for placeholder stability. */
  existing?: VaultMapping[];
  /** Exact strings the user dismissed; never masked by any source. */
  dismissed?: string[];
  /** Disable regex defense-in-depth (tests only). */
  regex?: boolean;
  now?: number;
  /** Extra strings that should resolve to an existing mapping (e.g. a first name). */
  aliases?: { text: string; mapping: VaultMapping }[];
}

/** Words that are never treated as a person's name part on their own. */
const NAME_PART_STOPWORDS = new Set(
  ['the', 'and', 'of', 'mr', 'mrs', 'ms', 'dr', 'advocate', 'director', 'pvt', 'ltd', 'limited', 'inc', 'llc', 'llp', 'corp', 'company', 'group', 'properties', 'solutions', 'services', 'bank', 'clinic', 'centre', 'center', 'diagnostics', 'retail'],
);

/**
 * Capitalised parts of PERSON originals ("Arjun Vellanki" → "Arjun", "Vellanki"),
 * so a first name typed alone is masked with the same placeholder.
 */
export function personNameAliases(mappings: VaultMapping[]): { text: string; mapping: VaultMapping }[] {
  const out: { text: string; mapping: VaultMapping }[] = [];
  const seen = new Set<string>();
  for (const m of mappings) {
    if (m.category !== 'PERSON') continue;
    const parts = m.original.split(/\s+/);
    if (parts.length < 2) continue;
    for (const p of parts) {
      const w = p.replace(/[.,]$/, '');
      if (!/^\p{Lu}[\p{L}'-]{2,}$/u.test(w) || NAME_PART_STOPWORDS.has(w.toLowerCase())) continue;
      const key = w.toLowerCase();
      if (seen.has(key)) continue; // ambiguous across people: first mapping wins
      seen.add(key);
      out.push({ text: w, mapping: m });
    }
  }
  return out;
}

export function collectSpans(text: string, opts: Pick<TokenizeOptions, 'candidates' | 'dismissed' | 'regex'>): RawSpan[] {
  const dismissed = new Set((opts.dismissed ?? []).map(normaliseKey));
  const { accepted } = validateCandidates(text, opts.candidates);
  const spans: (RawSpan & { priority?: number })[] = [];
  for (const c of accepted) {
    if (dismissed.has(normaliseKey(c.text))) continue;
    for (const o of findOccurrences(text, c.text)) spans.push({ ...o, text: c.text, category: c.category, source: c.source });
  }
  if (opts.regex !== false) {
    for (const h of runDetectors(text)) {
      if (dismissed.has(normaliseKey(h.text))) continue;
      spans.push(h);
    }
  }
  return resolveOverlaps(spans);
}

/** Core tokenization. Pure and deterministic for a given input. */
export function tokenize(text: string, opts: TokenizeOptions): TokenizationResult {
  const now = opts.now ?? Date.now();
  const spans = collectSpans(text, opts);
  const existing = opts.existing ?? [];

  const byKey = new Map<string, VaultMapping>();
  const counters = new Map<EntityCategory, number>();
  for (const m of existing) {
    byKey.set(`${m.category}|${normaliseKey(m.original)}`, m);
    const parsed = parsePlaceholder(m.placeholder);
    if (parsed) counters.set(parsed.category, Math.max(counters.get(parsed.category) ?? 0, parsed.index));
  }
  for (const a of opts.aliases ?? []) {
    const k = `${a.mapping.category}|${normaliseKey(a.text)}`;
    if (!byKey.has(k)) byKey.set(k, a.mapping);
  }

  const used = new Map<string, VaultMapping>();
  const stats = emptyStats();
  const placeholderSpans: TokenizationResult['placeholderSpans'] = [];
  let out = '';
  let cursor = 0;

  for (const s of spans) {
    const key = `${s.category}|${normaliseKey(s.text)}`;
    let mapping = byKey.get(key);
    if (!mapping) {
      const next = (counters.get(s.category) ?? 0) + 1;
      counters.set(s.category, next);
      const placeholder = makePlaceholder(s.category, next);
      mapping = {
        id: `${opts.caseId}:${placeholder}`,
        caseId: opts.caseId,
        placeholder,
        original: s.text,
        category: s.category,
        source: s.source,
        createdAt: now,
      };
      byKey.set(key, mapping);
    }
    used.set(mapping.id, mapping);
    out += text.slice(cursor, s.start);
    placeholderSpans.push({ start: out.length, end: out.length + mapping.placeholder.length, placeholder: mapping.placeholder, category: s.category });
    out += mapping.placeholder;
    cursor = s.end;
    stats[s.category] += 1;
  }
  out += text.slice(cursor);

  return { sanitizedText: out, spans, mappings: [...used.values()], stats, placeholderSpans };
}

/**
 * Tokenize free text typed by the user (e.g. a follow-up question) against the
 * case's existing vault, plus regex defense-in-depth. Users routinely type real
 * names into questions; this ensures they are masked before egress.
 */
export function tokenizeFreeText(text: string, caseId: string, existing: VaultMapping[], dismissed: string[] = []): TokenizationResult {
  const known: EntityCandidate[] = [];
  const dismissedKeys = new Set(dismissed.map(normaliseKey));
  for (const m of existing) {
    if (dismissedKeys.has(normaliseKey(m.original))) continue;
    // Case-insensitive match of known originals inside the typed text.
    for (const o of findOccurrences(text, m.original, true)) {
      known.push({ text: text.slice(o.start, o.end), category: m.category, source: 'manual' });
    }
  }
  const aliases = personNameAliases(existing.filter((m) => !dismissedKeys.has(normaliseKey(m.original))));
  for (const a of aliases) {
    // Case-sensitive for name parts: "Rose" the person, not "rose" the verb.
    if (findOccurrences(text, a.text).length) known.push({ text: a.text, category: 'PERSON', source: 'manual' });
  }
  return tokenize(text, { caseId, candidates: known, existing, dismissed, aliases });
}
