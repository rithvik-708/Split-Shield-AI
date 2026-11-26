/**
 * Local file processing for the Escalation Workbench.
 *
 * PDF: text is extracted IN THE BROWSER with pdf.js, then tokenized; only the
 * sanitized text is ever sent to the cloud — never the PDF bytes (which would
 * carry raw PII the tokenizer cannot see).
 *
 * Audio: see firebaseHybrid.transcribeAudioLocally — local transcription only;
 * raw audio is never uploaded.
 */
export const MAX_PDF_BYTES = 15 * 1024 * 1024;
export const MAX_AUDIO_BYTES = 20 * 1024 * 1024;
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

export interface PdfExtraction {
  text: string;
  pages: number;
  /** Pages that produced no text (likely scanned images). */
  emptyPages: number[];
}

export async function extractPdfText(file: File): Promise<PdfExtraction> {
  if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
    throw new Error('Not a PDF file.');
  }
  if (file.size > MAX_PDF_BYTES) throw new Error('PDF exceeds 15 MB limit.');
  const pdfjs = await import('pdfjs-dist');
  const workerUrl = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const loadingTask = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  const doc = await loadingTask.promise;
  const pages: string[] = [];
  const emptyPages: number[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    const text = content.items
      .map((it) => ('str' in it ? it.str + (it.hasEOL ? '\n' : ' ') : ''))
      .join('')
      .replace(/[ \t]+\n/g, '\n')
      .trim();
    if (!text) emptyPages.push(i);
    pages.push(`--- Page ${i} ---\n${text}`);
  }
  const pageCount = doc.numPages;
  await loadingTask.destroy();
  return { text: pages.join('\n\n'), pages: pageCount, emptyPages };
}

export async function fileToBase64(file: Blob): Promise<string> {
  const buf = new Uint8Array(await file.arrayBuffer());
  let bin = '';
  const step = 0x8000;
  for (let i = 0; i < buf.length; i += step) bin += String.fromCharCode(...buf.subarray(i, i + step));
  return btoa(bin);
}

export function isSupportedImage(file: File): file is File & { type: 'image/jpeg' | 'image/png' } {
  return file.type === 'image/jpeg' || file.type === 'image/png';
}
