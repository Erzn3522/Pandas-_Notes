import {
  Boxes,
  CircleDot,
  Code2,
  Cpu,
  Database,
  Filter,
  Gauge,
  GitBranch,
  Globe,
  HelpCircle,
  Hexagon,
  Plug,
  Radar,
  Sigma,
  SquareDashed,
  StickyNote,
  type LucideIcon,
} from 'lucide-react';

/** Maps registry icon names (plain data) to Lucide components. Unknown names fall back gracefully. */
const ICONS: Record<string, LucideIcon> = {
  Boxes,
  CircleDot,
  Code2,
  Cpu,
  Database,
  Filter,
  Gauge,
  GitBranch,
  Globe,
  HelpCircle,
  Hexagon,
  Plug,
  Radar,
  Sigma,
  SquareDashed,
  StickyNote,
};

export function TypeIcon({ name, size = 14, className, style }: { name: string; size?: number; className?: string; style?: React.CSSProperties }) {
  const C = ICONS[name] ?? HelpCircle;
  return <C size={size} className={className} style={style} strokeWidth={1.8} aria-hidden />;
}

export const accentVar = (accent: string) => `var(--c-${accent}, var(--c-slate))`;
