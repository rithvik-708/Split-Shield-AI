/**
 * Deterministic regex defense-in-depth.
 *
 * These detectors run locally on every document regardless of model
 * availability. They are intentionally conservative about structure but
 * permissive about formatting (spaces, dashes, dots). They are NOT a
 * guarantee of complete detection — names and free-form addresses in
 * particular need the model or manual masking.
 */
import type { EntityCategory, RawSpan } from '../types/splitshield';

interface Detector {
  name: string;
  category: EntityCategory;
  /** Higher wins when two detectors claim the exact same span. */
  priority: number;
  pattern: RegExp;
  /** Optional extra validation on the matched string. */
  validate?: (match: string) => boolean;
  /** If the pattern captures a label, which group holds the value. */
  valueGroup?: number;
}

const digitsOnly = (s: string) => s.replace(/\D/g, '');

/** ISO 13616 mod-97 check so random uppercase strings are not flagged as IBANs. */
export function isValidIban(raw: string): boolean {
  const iban = raw.replace(/\s+/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return false;
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  let remainder = 0;
  for (const ch of rearranged) {
    const code = ch >= 'A' && ch <= 'Z' ? String(ch.charCodeAt(0) - 55) : ch;
    for (const d of code) remainder = (remainder * 10 + Number(d)) % 97;
  }
  return remainder === 1;
}

/** Verhoeff checksum used by Aadhaar numbers. */
export function isValidAadhaar(raw: string): boolean {
  const n = digitsOnly(raw);
  if (!/^[2-9]\d{11}$/.test(n)) return false;
  const d = [
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 2, 3, 4, 0, 6, 7, 8, 9, 5], [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
    [3, 4, 0, 1, 2, 8, 9, 5, 6, 7], [4, 0, 1, 2, 3, 9, 5, 6, 7, 8], [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
    [6, 5, 9, 8, 7, 1, 0, 4, 3, 2], [7, 6, 5, 9, 8, 2, 1, 0, 4, 3], [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
    [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
  ];
  const p = [
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 5, 7, 6, 2, 8, 3, 0, 9, 4], [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
    [8, 9, 1, 6, 0, 4, 3, 5, 2, 7], [9, 4, 5, 3, 1, 2, 6, 8, 7, 0], [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
    [2, 7, 9, 3, 8, 0, 6, 4, 1, 5], [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
  ];
  let c = 0;
  const rev = n.split('').reverse().map(Number);
  for (let i = 0; i < rev.length; i++) c = d[c]![p[i % 8]![rev[i]!]!]!;
  return c === 0;
}

export const DETECTORS: Detector[] = [
  {
    name: 'email',
    category: 'EMAIL',
    priority: 100,
    pattern: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,24}\b/g,
  },
  {
    name: 'iban',
    category: 'ACCOUNT_NO',
    priority: 95,
    pattern: /\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){2,7}(?:[ ]?[A-Z0-9]{1,4})?\b/g,
    validate: isValidIban,
  },
  {
    name: 'aadhaar',
    category: 'GOV_ID',
    priority: 90,
    pattern: /\b[2-9]\d{3}[ -]?\d{4}[ -]?\d{4}\b/g,
    validate: isValidAadhaar,
  },
  {
    name: 'pan',
    category: 'GOV_ID',
    priority: 90,
    pattern: /\b[A-Z]{3}[PCHABGJLFT][A-Z]\d{4}[A-Z]\b/g,
  },
  {
    name: 'us-ssn',
    category: 'GOV_ID',
    priority: 90,
    pattern: /\b(?!000|666|9\d\d)\d{3}-(?!00)\d{2}-(?!0000)\d{4}\b/g,
  },
  {
    name: 'passport-like',
    category: 'GOV_ID',
    priority: 70,
    // Labelled passport / licence / ID numbers, e.g. "Passport No: Z1234567".
    pattern:
      /\b(?:passport|driving\s+licen[cs]e|licen[cs]e|voter\s+id|national\s+id|id)\s*(?:no\.?|number|#)?\s*[:-]?\s*([A-Z]{1,3}[- ]?\d{6,12}[A-Z]?)\b/gi,
    valueGroup: 1,
  },
  {
    name: 'phone-intl',
    category: 'PHONE',
    priority: 80,
    pattern: /(?<![\w+])\+\d{1,3}[\s.-]?(?:\(\d{1,4}\)[\s.-]?)?\d{2,5}(?:[\s.-]?\d{2,5}){1,3}\b/g,
    validate: (m) => {
      const n = digitsOnly(m).length;
      return n >= 8 && n <= 15;
    },
  },
  {
    name: 'phone-in',
    category: 'PHONE',
    priority: 75,
    pattern: /(?<![\w+])(?:0)?[6-9]\d{4}[\s-]?\d{5}\b/g,
  },
  {
    name: 'phone-us',
    category: 'PHONE',
    priority: 74,
    pattern: /(?<![\w+])\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/g,
  },
  {
    name: 'labelled-account',
    category: 'ACCOUNT_NO',
    priority: 85,
    pattern:
      /\b(?:a\/c|acct|account|account\s+number|account\s+no|patient\s+account|policy|member\s+id|customer\s+id)\s*(?:no\.?|number|#)?\s*[:-]?\s*([A-Z0-9][A-Z0-9-]{5,24})\b/gi,
    valueGroup: 1,
    validate: (m) => /\d{4,}/.test(m.replace(/-/g, '')),
  },
  {
    name: 'long-digits',
    category: 'ACCOUNT_NO',
    priority: 40,
    pattern: /\b\d{9,18}\b/g,
  },
  {
    name: 'card',
    category: 'ACCOUNT_NO',
    priority: 60,
    pattern: /\b(?:\d{4}[ -]){3}\d{4}\b/g,
  },
];

export interface RegexHit extends RawSpan {
  detector: string;
  priority: number;
}

/** Run every detector and return raw hits (may overlap). */
export function runDetectors(text: string): RegexHit[] {
  const hits: RegexHit[] = [];
  for (const det of DETECTORS) {
    det.pattern.lastIndex = 0;
    for (const m of text.matchAll(det.pattern)) {
      const full = m[0];
      const value = det.valueGroup ? m[det.valueGroup] : full;
      if (!value || m.index === undefined) continue;
      const offset = det.valueGroup ? full.indexOf(value) : 0;
      const start = m.index + offset;
      const trimmed = value.trim();
      if (det.validate && !det.validate(trimmed)) continue;
      hits.push({
        start,
        end: start + trimmed.length,
        text: trimmed,
        category: det.category,
        source: 'regex',
        detector: det.name,
        priority: det.priority,
      });
    }
  }
  return hits;
}

/** Placeholder pattern used across the app. */
export const PLACEHOLDER_RE = /\{\{\s*(PERSON|PHONE|EMAIL|GOV_ID|ADDRESS|ACCOUNT_NO)_(\d+)\s*\}\}/g;
