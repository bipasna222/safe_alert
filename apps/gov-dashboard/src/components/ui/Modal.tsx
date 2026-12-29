import { X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { ApiError } from '../../api/client';
import { Button, Field, Textarea } from './index';

export function Modal({ open, title, onClose, children, wide }: { open: boolean; title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const titleId = useId();
  const ref = useRef<HTMLDivElement>(null);
  // Callers often pass an inline onClose; keep it in a ref so a re-render (e.g. typing in a field
  // inside the dialog) does not re-run this effect and pull focus away from the field.
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close.current();
    document.addEventListener('keydown', onKey);
    ref.current?.focus();
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[2000] flex items-end justify-center bg-navy-950/60 p-0 sm:items-center sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} className={`max-h-[92vh] w-full overflow-y-auto rounded-t-xl bg-white shadow-xl sm:rounded-xl ${wide ? 'sm:max-w-3xl' : 'sm:max-w-lg'}`}>
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3">
          <h2 id={titleId} className="text-base font-semibold text-navy-900">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded p-1 text-slate-500 hover:bg-slate-100"><X className="size-5" /></button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description?: ReactNode;
  children?: ReactNode;
  confirmLabel: string;
  tone?: 'primary' | 'danger';
  /** Ask for a written reason (recorded in the audit log / shown to the reporter, per action). */
  reason?: { label: string; minLength: number; hint?: string; placeholder?: string };
  /** An explicit acknowledgement the user must tick before confirming. */
  acknowledge?: string | undefined;
  /** Extra condition from fields placed in `children` (e.g. a form inside the dialog). */
  canConfirm?: boolean;
  onConfirm: (reason: string) => Promise<unknown>;
  onClose: () => void;
}

/**
 * Every sensitive action — verify, reject, approve, lift, issue, cancel, reveal — goes through
 * this dialog. It cannot be confirmed until its requirements are met, shows the server's
 * refusal inline (the dialog stays open so nothing is lost), and blocks double submission.
 */
export function ConfirmDialog({ open, title, description, children, confirmLabel, tone = 'primary', reason, acknowledge, canConfirm = true, onConfirm, onClose }: ConfirmDialogProps) {
  const [text, setText] = useState('');
  const [ack, setAck] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    if (open) {
      setText('');
      setAck(false);
      setError(null);
      setPending(false);
    }
  }, [open]);

  const ready = canConfirm && (!reason || text.trim().length >= reason.minLength) && (!acknowledge || ack);
  const submit = async () => {
    setPending(true);
    setError(null);
    try {
      await onConfirm(text.trim());
      onClose();
    } catch (e) {
      setError(e);
    } finally {
      setPending(false);
    }
  };
  const api = error instanceof ApiError ? error : null;
  return (
    <Modal open={open} title={title} onClose={pending ? () => undefined : onClose}>
      <div className="space-y-4">
        {description && <div className="text-sm text-slate-700">{description}</div>}
        {children}
        {reason && (
          <Field label={reason.label} htmlFor="confirm-reason" hint={reason.hint ?? `At least ${reason.minLength} characters.`}>
            <Textarea id="confirm-reason" value={text} onChange={(e) => setText(e.target.value)} placeholder={reason.placeholder} autoFocus />
          </Field>
        )}
        {acknowledge && (
          <label className="flex items-start gap-2 text-sm text-slate-800">
            <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} className="mt-0.5 size-4" />
            <span>{acknowledge}</span>
          </label>
        )}
        {error != null && (
          <div role="alert" className="rounded-md bg-crimson-50 p-3 text-sm text-crimson-700">
            <p className="font-medium">{api?.message ?? 'The action failed. Please try again.'}</p>
            {api?.issues.map((i) => <p key={i}>{i}</p>)}
          </div>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose} disabled={pending}>Cancel</Button>
          <Button variant={tone === 'danger' ? 'danger' : 'primary'} disabled={!ready} loading={pending} onClick={() => void submit()}>{confirmLabel}</Button>
        </div>
      </div>
    </Modal>
  );
}
