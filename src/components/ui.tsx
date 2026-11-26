/** Small shared UI primitives. */
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import type { EntityCategory, InferenceSourceValue } from '../types/splitshield';

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(' ');
}

type Variant = 'primary' | 'secondary' | 'ghost' | 'cloud' | 'danger';

export function Button({ variant = 'secondary', size = 'md', className, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md' }) {
  const base = 'inline-flex items-center justify-center gap-1.5 rounded-md font-medium transition-colors disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-local/50';
  const sizes = { sm: 'h-7 px-2.5 text-xs', md: 'h-8.5 px-3.5 text-[13px]' };
  const variants: Record<Variant, string> = {
    primary: 'bg-local text-ink-950 hover:bg-local/90',
    cloud: 'bg-cloud text-ink-950 hover:bg-cloud/90',
    secondary: 'bg-ink-800 text-ink-100 border border-ink-700 hover:bg-ink-700',
    ghost: 'text-ink-300 hover:text-ink-100 hover:bg-ink-800',
    danger: 'bg-danger/10 text-danger border border-danger/30 hover:bg-danger/20',
  };
  return (
    <button className={cx(base, sizes[size], variants[variant], className)} {...rest}>
      {children}
    </button>
  );
}

export function Panel({ title, actions, children, className, bodyClass }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; bodyClass?: string }) {
  return (
    <section className={cx('rounded-lg border border-ink-800 bg-ink-900', className)}>
      {(title || actions) && (
        <header className="flex items-center justify-between gap-2 border-b border-ink-800 px-3.5 py-2.5">
          <h3 className="text-[12px] font-semibold uppercase tracking-wider text-ink-300">{title}</h3>
          <div className="flex items-center gap-1.5">{actions}</div>
        </header>
      )}
      <div className={cx('p-3.5', bodyClass)}>{children}</div>
    </section>
  );
}

export function Badge({ children, tone = 'neutral', className }: { children: ReactNode; tone?: 'neutral' | 'local' | 'cloud' | 'warn' | 'danger'; className?: string }) {
  const tones = {
    neutral: 'bg-ink-800 text-ink-300 border-ink-700',
    local: 'bg-local-dim/60 text-local border-local/25',
    cloud: 'bg-cloud-dim/60 text-cloud border-cloud/25',
    warn: 'bg-warn/10 text-warn border-warn/25',
    danger: 'bg-danger/10 text-danger border-danger/25',
  };
  return <span className={cx('inline-flex items-center gap-1 whitespace-nowrap rounded border px-1.5 py-0.5 font-mono text-[10.5px] leading-none', tones[tone], className)}>{children}</span>;
}

export function SourceBadge({ source, engine }: { source: InferenceSourceValue | null; engine?: 'firebase-ai' | 'chrome-prompt-api' }) {
  if (source === 'on_device') return <Badge tone="local">ON_DEVICE</Badge>;
  if (source === 'in_cloud') return <Badge tone="cloud">IN_CLOUD</Badge>;
  if (engine === 'chrome-prompt-api') return <Badge tone="local">LOCAL · Prompt API</Badge>;
  return <Badge>—</Badge>;
}

export function EntityChip({ category, children }: { category: EntityCategory; children?: ReactNode }) {
  return (
    <span className={cx(`ent-${category}`, 'inline-flex items-center gap-1 font-mono text-[10.5px] ent-text')}>
      <span className="ent-dot inline-block size-1.5 rounded-full" />
      {children ?? category}
    </span>
  );
}

export function Stat({ label, value, tone }: { label: string; value: ReactNode; tone?: 'local' | 'cloud' | 'warn' }) {
  const color = tone === 'local' ? 'text-local' : tone === 'cloud' ? 'text-cloud' : tone === 'warn' ? 'text-warn' : 'text-ink-100';
  return (
    <div className="min-w-0">
      <div className="text-[10.5px] uppercase tracking-wider text-ink-400">{label}</div>
      <div className={cx('mt-0.5 font-mono text-lg tabular-nums', color)}>{value}</div>
    </div>
  );
}

export function EmptyState({ icon, title, body, children }: { icon: ReactNode; title: string; body: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
      <div className="mb-3 grid size-10 place-items-center rounded-lg border border-ink-700 bg-ink-850 text-ink-300">{icon}</div>
      <h3 className="text-sm font-semibold text-ink-100">{title}</h3>
      <p className="mt-1 max-w-sm text-[13px] text-ink-400">{body}</p>
      {children && <div className="mt-4 flex flex-wrap justify-center gap-2">{children}</div>}
    </div>
  );
}

export function formatBytes(n: number) {
  if (n < 1024) return `${n} B`;
  return `${(n / 1024).toFixed(1)} KB`;
}

export function formatMs(ms: number | null | undefined) {
  if (ms == null) return '—';
  return ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${ms} ms`;
}
