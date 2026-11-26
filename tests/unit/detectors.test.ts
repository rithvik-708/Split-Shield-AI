import { describe, expect, it } from 'vitest';
import { isValidAadhaar, isValidIban, runDetectors } from '../../src/lib/detectors';

const cats = (t: string) => runDetectors(t).map((h) => `${h.category}:${h.text}`);

describe('regex defense-in-depth', () => {
  it('detects emails', () => {
    expect(cats('mail arjun.v@samplecorp.test now')).toContain('EMAIL:arjun.v@samplecorp.test');
  });
  it('detects Indian 10-digit and international phones', () => {
    expect(cats('call 9876543210')).toContain('PHONE:9876543210');
    expect(cats('call +91 98490 12345 today')).toContain('PHONE:+91 98490 12345');
    expect(cats('Berlin +49 30 1234 5678')).toContain('PHONE:+49 30 1234 5678');
  });
  it('validates Aadhaar with Verhoeff and rejects bad checksums', () => {
    expect(isValidAadhaar('2345 6789 0124')).toBe(true);
    expect(isValidAadhaar('2345 6789 0125')).toBe(false);
    expect(cats('Aadhaar 2345 6789 0124')).toContain('GOV_ID:2345 6789 0124');
  });
  it('detects PAN and SSN', () => {
    expect(cats('PAN ABCPV1234K')).toContain('GOV_ID:ABCPV1234K');
    expect(cats('SSN 123-45-6789')).toContain('GOV_ID:123-45-6789');
  });
  it('validates IBAN with mod-97', () => {
    expect(isValidIban('DE89 3704 0044 0532 0130 00')).toBe(true);
    expect(isValidIban('DE00 3704 0044 0532 0130 00')).toBe(false);
    expect(cats('IBAN DE89 3704 0044 0532 0130 00 (BIC')).toContain('ACCOUNT_NO:DE89 3704 0044 0532 0130 00');
  });
  it('detects labelled and bare bank account numbers', () => {
    expect(cats('account no. 50100234567812 (HDFC')).toContain('ACCOUNT_NO:50100234567812');
    expect(cats('Patient Account No: PA-7781203349')).toContain('ACCOUNT_NO:PA-7781203349');
  });
  it('does not flag ordinary amounts and dates', () => {
    expect(runDetectors('INR 32,000 on 2 November 2026, clause 7.2, 30 days')).toEqual([]);
  });
});
