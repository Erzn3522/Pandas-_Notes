import { forwardRef, useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight, X } from 'lucide-react';
import { marked } from 'marked';
import DOMPurify from 'dompurify';

/** Small, dependency-free UI primitives in a compact desktop-tool style. */

export function cx(...xs: Array<string | false | null | undefined>): string {
  return xs.filter(Boolean).join(' ');
}

type BtnVariant = 'default' | 'primary' | 'ghost' | 'danger';
export const Button = forwardRef<HTMLButtonElement, React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: BtnVariant; size?: 'sm' | 'md' }>(
  function Button({ variant = 'default', size = 'md', className, ...rest }, ref) {
    return (
      <button
        ref={ref}
        type="button"
        {...rest}
        className={cx(
          'inline-flex select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-md border font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45',
          size === 'sm' ? 'h-6 px-2 text-[11.5px]' : 'h-7 px-2.5 text-[12.5px]',
          variant === 'primary' && 'border-transparent bg-accent text-accent-text hover:brightness-110',
          variant === 'default' && 'border-border bg-panel text-text hover:bg-hover',
          variant === 'ghost' && 'border-transparent bg-transparent text-text hover:bg-hover',
          variant === 'danger' && 'border-transparent bg-danger-soft text-danger hover:brightness-95',
          className,
        )}
      />
    );
  },
);

export function IconButton({
  label,
  active,
  className,
  children,
  shortcut,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string; active?: boolean; shortcut?: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={shortcut ? `${label} (${shortcut})` : label}
      aria-pressed={active}
      {...rest}
      className={cx(
        'inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted transition-colors hover:bg-hover hover:text-text disabled:pointer-events-none disabled:opacity-35',
        active && 'bg-accent-soft text-accent hover:bg-accent-soft hover:text-accent',
        className,
      )}
    >
      {children}
    </button>
  );
}

/** Apply w-full unless the caller sets its own width (avoids conflicting width utilities). */
const widthCls = (className?: string) => (/(^|\s)(w-|min-w-0 flex-1)/.test(className ?? '') ? '' : 'w-full');
const fieldCls =
  'rounded-md border border-border bg-panel px-2 text-[12.5px] text-text placeholder:text-faint focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20 disabled:opacity-60';

/** Text input that commits on blur/Enter (one undo step per edit, not per keystroke). */
export function TextInput({
  value,
  onCommit,
  placeholder,
  mono,
  className,
  autoFocus,
  ariaLabel,
  disabled,
}: {
  value: string;
  onCommit: (v: string) => void;
  placeholder?: string;
  mono?: boolean;
  className?: string;
  autoFocus?: boolean;
  ariaLabel?: string;
  disabled?: boolean;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    if (draft !== value) onCommit(draft);
  };
  return (
    <input
      aria-label={ariaLabel}
      className={cx(fieldCls, widthCls(className), 'h-7', mono && 'font-mono text-[12px]', className)}
      value={draft}
      placeholder={placeholder}
      autoFocus={autoFocus}
      disabled={disabled}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') {
          setDraft(value);
          (e.target as HTMLInputElement).blur();
        }
        e.stopPropagation();
      }}
    />
  );
}

export function TextArea({ value, onCommit, placeholder, rows = 3, mono, ariaLabel }: { value: string; onCommit: (v: string) => void; placeholder?: string; rows?: number; mono?: boolean; ariaLabel?: string }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <textarea
      aria-label={ariaLabel}
      className={cx(fieldCls, 'w-full resize-y py-1.5 leading-snug', mono && 'font-mono text-[12px]')}
      rows={rows}
      value={draft}
      placeholder={placeholder}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => draft !== value && onCommit(draft)}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          setDraft(value);
          (e.target as HTMLTextAreaElement).blur();
        }
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) (e.target as HTMLTextAreaElement).blur();
        e.stopPropagation();
      }}
    />
  );
}

export function Select<T extends string>({
  value,
  onChange,
  options,
  className,
  ariaLabel,
}: {
  value: T;
  onChange: (v: T) => void;
  options: Array<{ value: T; label: string } | T>;
  className?: string;
  ariaLabel?: string;
}) {
  return (
    <select aria-label={ariaLabel} className={cx(fieldCls, widthCls(className), 'h-7 pr-6', className)} value={value} onChange={(e) => onChange(e.target.value as T)} onKeyDown={(e) => e.stopPropagation()}>
      {options.map((o) => {
        const opt = typeof o === 'string' ? { value: o, label: o } : o;
        return (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        );
      })}
    </select>
  );
}

export function Checkbox({ checked, onChange, label, title }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode; title?: string }) {
  return (
    <label className="flex cursor-pointer select-none items-center gap-2 text-[12.5px]" title={title}>
      <input type="checkbox" className="h-3.5 w-3.5 accent-[var(--accent)]" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-[11px] font-medium text-muted" title={hint}>
        {label}
      </span>
      {children}
    </div>
  );
}

/** Editable string list with add/remove (tags, technologies, responsibilities…). */
export function ListEditor({ values, onChange, placeholder, mono }: { values: string[]; onChange: (v: string[]) => void; placeholder?: string; mono?: boolean }) {
  const [draft, setDraft] = useState('');
  const add = () => {
    const v = draft.trim();
    if (!v) return;
    onChange([...values, v]);
    setDraft('');
  };
  return (
    <div className="flex flex-col gap-1">
      {values.map((v, i) => (
        <div key={`${i}-${v}`} className="group flex items-center gap-1">
          <TextInput value={v} mono={mono} onCommit={(nv) => onChange(nv.trim() ? values.map((x, j) => (j === i ? nv.trim() : x)) : values.filter((_, j) => j !== i))} />
          <IconButton label="Remove" className="h-6 w-6 opacity-0 group-hover:opacity-100" onClick={() => onChange(values.filter((_, j) => j !== i))}>
            <X size={13} />
          </IconButton>
        </div>
      ))}
      <input
        className={cx(fieldCls, 'h-7 w-full border-dashed', mono && 'font-mono text-[12px]')}
        placeholder={placeholder ?? 'Add…'}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={add}
        onKeyDown={(e) => {
          if (e.key === 'Enter') add();
          e.stopPropagation();
        }}
      />
    </div>
  );
}

export function Section({ title, children, defaultOpen = true, actions, count }: { title: string; children: ReactNode; defaultOpen?: boolean; actions?: ReactNode; count?: number }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="border-b border-border">
      <div className="flex h-8 items-center gap-1 px-3">
        <button type="button" className="flex flex-1 items-center gap-1 text-left text-[11px] font-semibold uppercase tracking-wide text-muted hover:text-text" onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          {title}
          {count !== undefined && <span className="ml-1 rounded bg-panel-2 px-1 font-normal normal-case tracking-normal text-faint">{count}</span>}
        </button>
        {actions}
      </div>
      {open && <div className="flex flex-col gap-2.5 px-3 pb-3">{children}</div>}
    </section>
  );
}

export function Badge({ children, tone = 'neutral', className, title }: { children: ReactNode; tone?: 'neutral' | 'accent' | 'warn' | 'danger' | 'ok'; className?: string; title?: string }) {
  return (
    <span
      title={title}
      className={cx(
        'inline-flex h-[18px] items-center gap-1 rounded px-1.5 text-[10.5px] font-medium',
        tone === 'neutral' && 'bg-panel-2 text-muted',
        tone === 'accent' && 'bg-accent-soft text-accent',
        tone === 'warn' && 'bg-warn-soft text-warn',
        tone === 'danger' && 'bg-danger-soft text-danger',
        tone === 'ok' && 'bg-panel-2 text-ok',
        className,
      )}
    >
      {children}
    </span>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="rounded border border-border bg-panel-2 px-1 font-mono text-[10.5px] text-muted">{children}</kbd>;
}

export function Dialog({
  open,
  onClose,
  title,
  children,
  width = 640,
  footer,
  bodyClassName,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children: ReactNode;
  width?: number;
  footer?: ReactNode;
  bodyClassName?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      prev?.focus?.();
    };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/30 p-4 pt-[8vh] backdrop-blur-[1px]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={ref}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        className="flex max-h-[84vh] w-full flex-col overflow-hidden rounded-lg border border-border bg-panel shadow-2xl outline-none"
        style={{ maxWidth: width }}
        onKeyDown={(e) => e.stopPropagation()}
      >
        <div className="flex h-10 shrink-0 items-center justify-between border-b border-border px-4">
          <h2 className="text-[13px] font-semibold">{title}</h2>
          <IconButton label="Close" onClick={onClose}>
            <X size={15} />
          </IconButton>
        </div>
        <div className={cx('min-h-0 flex-1 overflow-auto', bodyClassName ?? 'p-4')}>{children}</div>
        {footer && <div className="flex shrink-0 items-center justify-end gap-2 border-t border-border px-4 py-2.5">{footer}</div>}
      </div>
    </div>
  );
}

export function Tabs<T extends string>({ value, onChange, tabs, className }: { value: T; onChange: (v: T) => void; tabs: Array<{ id: T; label: ReactNode }>; className?: string }) {
  return (
    <div role="tablist" className={cx('flex items-center gap-0.5', className)}>
      {tabs.map((t) => (
        <button
          key={t.id}
          role="tab"
          type="button"
          aria-selected={value === t.id}
          onClick={() => onChange(t.id)}
          className={cx('h-7 rounded-md px-2.5 text-[12px] font-medium transition-colors', value === t.id ? 'bg-accent-soft text-accent' : 'text-muted hover:bg-hover hover:text-text')}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-1 px-4 py-8 text-center">
      <div className="text-[12.5px] font-medium text-muted">{title}</div>
      {children && <div className="text-[12px] text-faint">{children}</div>}
    </div>
  );
}

export function Markdown({ text, className }: { text: string; className?: string }) {
  const html = DOMPurify.sanitize(marked.parse(text, { async: false, gfm: true, breaks: false }) as string);
  return <div className={cx('md', className)} dangerouslySetInnerHTML={{ __html: html }} />;
}

export function MarkdownInline({ text }: { text: string }) {
  const html = DOMPurify.sanitize(marked.parseInline(text, { async: false, gfm: true }) as string);
  return <span className="md" dangerouslySetInnerHTML={{ __html: html }} />;
}
