import { FileText, ImageUp, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { SAMPLE_PACKS } from '../lib/samplePacks';
import { fileToBase64, isSupportedImage, MAX_IMAGE_BYTES } from '../lib/pdfAndAudio';
import { useCases } from '../state/CaseContext';
import { Button, Panel } from './ui';

export function SampleButtons({ compact }: { compact?: boolean }) {
  const { createCase } = useCases();
  const nav = useNavigate();
  return (
    <div className={compact ? 'flex flex-wrap gap-2' : 'grid gap-2 sm:grid-cols-3'}>
      {SAMPLE_PACKS.map((p) => (
        <button
          key={p.id}
          onClick={() => {
            createCase({ title: p.title, rawText: p.text });
            nav('/workspace');
          }}
          className="group rounded-lg border border-ink-700 bg-ink-850 px-3 py-2.5 text-left transition-colors hover:border-ink-600 hover:bg-ink-800"
          data-testid={`sample-${p.id}`}
        >
          <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-ink-100">
            <Sparkles className="size-3.5 text-local" /> {p.title}
          </div>
          {!compact && <div className="mt-0.5 text-[11.5px] text-ink-400">{p.blurb}</div>}
        </button>
      ))}
    </div>
  );
}

export function DocumentIntake() {
  const { createCase } = useCases();
  const [text, setText] = useState('');
  const [title, setTitle] = useState('');
  const [err, setErr] = useState<string | null>(null);

  const onImage = async (f: File) => {
    setErr(null);
    if (!isSupportedImage(f)) return setErr('Only JPEG and PNG images are supported (on-device inline input).');
    if (f.size > MAX_IMAGE_BYTES) return setErr('Image exceeds 8 MB.');
    const base64 = await fileToBase64(f);
    createCase({ title: title || f.name, rawText: text, image: { mimeType: f.type, base64, name: f.name } });
  };

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">New case</h1>
        <p className="mt-1 text-[13px] text-ink-400">Paste a document or drop a JPEG/PNG. Everything you add stays in this tab&rsquo;s memory until you approve an escalation.</p>
      </div>
      <Panel title="One-click synthetic samples">
        <SampleButtons />
      </Panel>
      <Panel title="Paste text">
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Case title (optional)"
          className="mb-2 h-8.5 w-full rounded-md border border-ink-700 bg-ink-950 px-3 text-[13px] placeholder:text-ink-500 focus:border-local/50 focus:outline-none"
        />
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={10}
          placeholder="Paste a lease, invoice, legal notice, ID record or field note…"
          className="doc-text w-full resize-y rounded-md border border-ink-700 bg-ink-950 px-3 py-2 text-ink-100 placeholder:text-ink-500 focus:border-local/50 focus:outline-none"
          data-testid="intake-text"
        />
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          <Button variant="primary" disabled={!text.trim()} onClick={() => createCase({ title: title || text.trim().split('\n')[0]!.slice(0, 48), rawText: text })} data-testid="intake-create">
            <FileText className="size-4" /> Create case
          </Button>
          <label className="inline-flex h-8.5 cursor-pointer items-center gap-1.5 rounded-md border border-ink-700 bg-ink-800 px-3.5 text-[13px] hover:bg-ink-700">
            <ImageUp className="size-4" /> Upload JPEG / PNG
            <input
              type="file"
              accept="image/jpeg,image/png"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) void onImage(f);
              }}
            />
          </label>
          <span className="text-[11.5px] text-ink-500">Images are analyzed on-device only and never uploaded.</span>
        </div>
        {err && <p className="mt-2 text-[12.5px] text-danger">{err}</p>}
      </Panel>
    </div>
  );
}
