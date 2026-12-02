import { useEffect, useRef, type ReactNode } from 'react';
import { cx } from '@/components/ui';

export interface MenuItem {
  label: string;
  onSelect?: () => void;
  shortcut?: string;
  danger?: boolean;
  disabled?: boolean;
  icon?: ReactNode;
  children?: MenuItem[];
  separator?: boolean;
}

/** Lightweight positioned context menu with one level of submenus. */
export function ContextMenu({ x, y, items, onClose }: { x: number; y: number; items: MenuItem[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('mousedown', close, true);
    window.addEventListener('keydown', key, true);
    window.addEventListener('blur', onClose);
    return () => {
      window.removeEventListener('mousedown', close, true);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('blur', onClose);
    };
  }, [onClose]);
  // Keep inside viewport.
  const left = Math.min(x, window.innerWidth - 230);
  const top = Math.min(y, window.innerHeight - Math.min(items.length * 28 + 12, 420));
  return (
    <div ref={ref} role="menu" className="fixed z-50 min-w-[210px] rounded-md border border-border bg-panel p-1 shadow-xl" style={{ left, top }} onContextMenu={(e) => e.preventDefault()}>
      <MenuList items={items} onClose={onClose} />
    </div>
  );
}

function MenuList({ items, onClose }: { items: MenuItem[]; onClose: () => void }) {
  return (
    <>
      {items.map((item, i) =>
        item.separator ? (
          <div key={`sep-${i}`} className="my-1 h-px bg-border" />
        ) : item.children ? (
          <div key={item.label} className="group relative">
            <div className="flex h-7 cursor-default items-center gap-2 rounded px-2 text-[12.5px] text-text hover:bg-hover">
              <span className="w-4 text-muted">{item.icon}</span>
              <span className="flex-1">{item.label}</span>
              <span className="text-faint">›</span>
            </div>
            <div className="invisible absolute left-full top-0 z-10 ml-0.5 max-h-[60vh] min-w-[200px] overflow-auto rounded-md border border-border bg-panel p-1 shadow-xl group-hover:visible">
              <MenuList items={item.children} onClose={onClose} />
            </div>
          </div>
        ) : (
          <button
            key={item.label}
            type="button"
            role="menuitem"
            disabled={item.disabled}
            className={cx(
              'flex h-7 w-full items-center gap-2 rounded px-2 text-left text-[12.5px] hover:bg-hover disabled:opacity-40 disabled:hover:bg-transparent',
              item.danger ? 'text-danger' : 'text-text',
            )}
            onClick={() => {
              onClose();
              item.onSelect?.();
            }}
          >
            <span className="w-4 text-muted">{item.icon}</span>
            <span className="flex-1">{item.label}</span>
            {item.shortcut && <span className="text-[11px] text-faint">{item.shortcut}</span>}
          </button>
        ),
      )}
    </>
  );
}
