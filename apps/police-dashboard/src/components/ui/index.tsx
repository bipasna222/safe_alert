import { AlertTriangle, Inbox, Loader2 } from 'lucide-react';
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react';
import { ApiError } from '../../api/client';

const cx = (...parts: (string | false | undefined)[]) => parts.filter(Boolean).join(' ');

export function Button({ variant = 'secondary', size = 'md', loading, className, children, disabled, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'danger' | 'ghost'; size?: 'sm' | 'md'; loading?: boolean }) {
  const styles = {
    primary: 'bg-navy-800 text-white hover:bg-navy-700 disabled:bg-slate-300',
    secondary: 'bg-white text-slate-800 border border-slate-300 hover:bg-slate-50 disabled:text-slate-400',
    danger: 'bg-crimson-600 text-white hover:bg-crimson-700 disabled:bg-slate-300',
    ghost: 'text-slate-700 hover:bg-slate-100 disabled:text-slate-400',
  }[variant];
  return (
    <button type="button" disabled={disabled || loading} className={cx('inline-flex items-center justify-center gap-2 rounded-md font-medium transition-colors disabled:cursor-not-allowed', size === 'sm' ? 'px-2.5 py-1.5 text-sm' : 'px-4 py-2 text-sm', styles, className)} {...rest}>
      {loading && <Loader2 className="size-4 animate-spin" aria-hidden />}
      {children}
    </button>
  );
}

const TONES: Record<string, string> = {
  neutral: 'bg-slate-100 text-slate-700',
  info: 'bg-sky-100 text-sky-800',
  success: 'bg-emerald-100 text-emerald-800',
  warning: 'bg-amber-100 text-amber-900',
  danger: 'bg-crimson-50 text-crimson-700 ring-1 ring-crimson-600/20',
};
export function Badge({ tone = 'neutral', children }: { tone?: keyof typeof TONES; children: ReactNode }) {
  return <span className={cx('inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap', TONES[tone])}>{children}</span>;
}

export const statusTone = (status: string): keyof typeof TONES =>
  ({ new: 'info', reopened: 'info', under_verification: 'warning', triaged: 'success', assigned: 'info', acknowledged: 'info', en_route: 'warning', on_scene: 'warning',
     resolved: 'success', closed: 'neutral', rejected: 'danger', escalated: 'danger',
     critical: 'danger', high: 'warning', medium: 'info', low: 'neutral',
     on_duty: 'success', off_duty: 'neutral', on_leave: 'neutral', active: 'success', disabled: 'danger', suspended: 'danger',
     declined: 'danger', reassigned: 'neutral', cancelled: 'neutral', completed: 'success' })[status] ?? 'neutral';

export function Card({ title, actions, children, className }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cx('rounded-lg border border-slate-200 bg-white shadow-sm', className)}>
      {(title || actions) && (
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3">
          <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
          {actions}
        </header>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className="text-xl font-semibold text-navy-900 sm:text-2xl">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-slate-600">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export const Spinner = ({ label = 'Loading…' }: { label?: string }) => (
  <div role="status" className="flex items-center justify-center gap-2 p-8 text-sm text-slate-500">
    <Loader2 className="size-5 animate-spin" aria-hidden /> {label}
  </div>
);

export const EmptyState = ({ title, hint }: { title: string; hint?: string }) => (
  <div className="flex flex-col items-center gap-2 p-10 text-center text-slate-500">
    <Inbox className="size-8" aria-hidden />
    <p className="font-medium text-slate-700">{title}</p>
    {hint && <p className="max-w-md text-sm">{hint}</p>}
  </div>
);

/** A readable explanation of any failure, with the server's request id for support. */
export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const api = error instanceof ApiError ? error : null;
  return (
    <div role="alert" className="flex flex-col items-center gap-2 rounded-lg border border-crimson-600/20 bg-crimson-50 p-6 text-center text-crimson-700">
      <AlertTriangle className="size-6" aria-hidden />
      <p className="font-medium">{api?.message ?? 'Something went wrong.'}</p>
      {api?.issues.map((issue) => <p key={issue} className="text-sm">{issue}</p>)}
      {api?.requestId && <p className="text-xs text-slate-500">Reference: {api.requestId}</p>}
      {onRetry && <Button size="sm" onClick={onRetry}>Try again</Button>}
    </div>
  );
}

export function Field({ label, hint, error, children, htmlFor }: { label: string; hint?: string; error?: string | undefined; children: ReactNode; htmlFor?: string }) {
  return (
    <div className="space-y-1">
      <label htmlFor={htmlFor} className="block text-sm font-medium text-slate-700">{label}</label>
      {children}
      {hint && !error && <p className="text-xs text-slate-500">{hint}</p>}
      {error && <p role="alert" className="text-xs text-crimson-700">{error}</p>}
    </div>
  );
}
const control = 'block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm shadow-sm placeholder:text-slate-400 focus:border-navy-700 disabled:bg-slate-100';
export const Input = (props: InputHTMLAttributes<HTMLInputElement>) => <input {...props} className={cx(control, props.className)} />;
export const Select = (props: SelectHTMLAttributes<HTMLSelectElement>) => <select {...props} className={cx(control, props.className)} />;
export const Textarea = (props: TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea rows={3} {...props} className={cx(control, props.className)} />;

export function KeyValue({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-[10rem_1fr]">
      {items.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-slate-500">{k}</dt>
          <dd className="min-w-0 break-words text-slate-900">{v}</dd>
        </div>
      ))}
    </dl>
  );
}
