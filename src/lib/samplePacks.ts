/**
 * Synthetic sample documents. Every name, number, address and identifier
 * below is fictional. Aadhaar / IBAN values are constructed to pass their
 * checksum so the regex layer can be demonstrated — they belong to no one.
 */
import type { DocumentCategory } from '../types/splitshield';

export interface SamplePack {
  id: string;
  title: string;
  category: DocumentCategory;
  blurb: string;
  text: string;
  suggestedQuestions: string[];
}

export const SAMPLE_PACKS: SamplePack[] = [
  {
    id: 'lease',
    title: 'Residential Lease — Hyderabad',
    category: 'LEASE',
    blurb: 'Tenant, landlord, Aadhaar, deposit and liability clauses.',
    text: `RESIDENTIAL LEASE AGREEMENT

This Lease Agreement is made on 2 November 2026 between:

LANDLORD: Meera Raghunathan, residing at 14-2-118 Banjara Gardens, Road No. 12, Hyderabad 500034.
Phone: +91 98490 12345   Email: meera.raghunathan@examplemail.test

TENANT: Arjun Vellanki, Aadhaar No. 2345 6789 0124, PAN ABCPV1234K.
Phone: 9876543210   Email: arjun.v@samplecorp.test

PREMISES: Flat 402, Lakeview Residency, Plot 77, Kondapur, Hyderabad 500084 ("the Premises").

1. TERM. The lease runs for eleven (11) months commencing 1 December 2026.
2. RENT. Monthly rent of INR 32,000 is payable by the 5th of each month to the Landlord's account no. 50100234567812 (HDFC Bank, Jubilee Hills branch).
3. SECURITY DEPOSIT. The Tenant shall pay a refundable security deposit of INR 1,92,000 (six months' rent). The deposit shall be returned within 30 days of vacating, less deductions for damage beyond normal wear and tear.
4. LATE PAYMENT. Rent unpaid after the 10th attracts a penalty of INR 500 per day, capped at 10% of monthly rent.
5. LIABILITY. The Tenant is liable for all damage to fixtures caused by negligence. The Landlord is liable for structural repairs and seepage. Neither party is liable for force majeure events.
6. TERMINATION. Either party may terminate with two months' written notice. Early termination by the Tenant within the lock-in period of six months forfeits one month's deposit.
7. SUBLETTING. The Tenant shall not sublet without the Landlord's written consent.

Signed: Meera Raghunathan (Landlord)        Signed: Arjun Vellanki (Tenant)
Witness: Kavya Iyer, +91 90000 11223`,
    suggestedQuestions: [
      'Is the security deposit amount reasonable, and when must it be refunded?',
      'If Arjun Vellanki leaves after 4 months, what does he lose?',
      'Which party is liable for water seepage damage?',
    ],
  },
  {
    id: 'invoice',
    title: 'Medical Invoice — Diagnostic Centre',
    category: 'INVOICE',
    blurb: 'Patient details, account number, diagnostics, itemised charges.',
    text: `SUNRISE DIAGNOSTICS & CLINIC — TAX INVOICE
Invoice No: SDC/2026/11/0457        Date: 18 November 2026

PATIENT: Rohan Desai
DOB: 14 March 1988
Address: 23 Palm Grove Lane, Indiranagar, Bengaluru 560038
Phone: +91 99887 66554    Email: rohan.desai@patientmail.test
Patient Account No: PA-7781203349
Insurance Policy No: HLTH-55012988

REFERRING PHYSICIAN: Dr. Sana Kulkarni

DIAGNOSTIC SUMMARY
Complaint: recurring fatigue and mild chest discomfort.
Findings: Lipid profile shows elevated LDL (168 mg/dL). ECG within normal limits. Vitamin D deficiency (14 ng/mL).

ITEMISED CHARGES
1. Consultation — Dr. Sana Kulkarni ............ INR   800
2. Lipid profile (fasting) ..................... INR 1,200
3. 12-lead ECG ................................. INR   650
4. Vitamin D (25-OH) ........................... INR 1,450
5. Treadmill stress test ....................... INR 2,800
   Sub-total ................................... INR 6,900
   GST (exempt healthcare services) ............ INR     0
   TOTAL DUE ................................... INR 6,900

Payment: card ending 4417, authorisation 88213. Balance payable within 15 days.
Queries: billing@sunrise-diagnostics.test`,
    suggestedQuestions: [
      'Are any of these charges unusual for a routine cardiac work-up?',
      'Summarise the findings for Rohan Desai in plain language.',
      'What follow-up tests would typically be recommended?',
    ],
  },
  {
    id: 'legal',
    title: 'Legal Notice — Contract Breach',
    category: 'LEGAL_NOTICE',
    blurb: 'Contractor and client, IBAN, obligations, breach and regulation.',
    text: `LEGAL NOTICE UNDER SECTION 80 — BREACH OF CONTRACT

From: Advocate Nikhil Bose, on behalf of
      Lena Fischer, freelance software contractor, Kastanienallee 12, 10435 Berlin, Germany
      Email: lena.fischer@contractor.test   Phone: +49 30 1234 5678

To:   Mr. Vikram Shetty, Director, Shetty Retail Solutions Pvt Ltd,
      5th Floor, Orbit Tower, MG Road, Pune 411001
      Phone: +91 91234 56789

Subject: Non-payment of invoices under Software Services Agreement dated 10 March 2026

1. Under the Agreement, my client delivered the inventory-management module on 30 June 2026, which your company accepted in writing on 4 July 2026.
2. Clause 7.2 obliges payment within 30 days of acceptance. Invoices totalling EUR 18,400 remain unpaid as of the date of this notice.
3. Clause 11 (Breach) provides that non-payment exceeding 60 days constitutes a material breach entitling the Contractor to terminate, withhold source code escrow release, and claim interest at 1.5% per month.
4. Payment must be made to IBAN DE89 3704 0044 0532 0130 00 (BIC COBADEFFXXX), account holder Lena Fischer.
5. My client further notes that cross-border payments for services may be subject to the Foreign Exchange Management Act, 1999, and the Micro, Small and Medium Enterprises Development Act, 2006 (delayed payment provisions) — compliance with which is your responsibility.

You are hereby called upon to remit EUR 18,400 plus accrued interest within 15 days of receipt of this notice, failing which my client will initiate arbitration under Clause 14 at the Mumbai Centre for International Arbitration, without further reference to you.

Advocate Nikhil Bose
Enrolment No. MAH/4471/2015`,
    suggestedQuestions: [
      'Is the 1.5% monthly interest claim enforceable under Indian law?',
      'Does the MSMED Act apply when the supplier is a foreign freelancer?',
      'What are Vikram Shetty’s options in response to this notice?',
    ],
  },
];

export function getSamplePack(id: string): SamplePack | undefined {
  return SAMPLE_PACKS.find((p) => p.id === id);
}
