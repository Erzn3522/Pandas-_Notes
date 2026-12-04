/** Lightweight per-browser UI preferences (never project data). */
export interface Preferences {
  theme: 'light' | 'dark' | 'system';
  lastProjectId: string | null;
  panels: { left: boolean; right: boolean; minimap: boolean };
  leftTab: 'tree' | 'library' | 'interfaces';
  snapToGrid: boolean;
  /** Interface labels on connections: auto = when zoomed in or selected. */
  edgeLabels: 'auto' | 'always' | 'never';
  /** Show parallel connections between the same two components as one line. */
  bundleEdges: boolean;
  /** Port placement used by auto layout: keep / inputs left–outputs right / free. */
  portPlacement: 'keep' | 'standard' | 'free';
}

const KEY = 'hae.preferences';
export const DEFAULT_PREFERENCES: Preferences = {
  theme: 'system',
  lastProjectId: null,
  panels: { left: true, right: true, minimap: true },
  leftTab: 'tree',
  snapToGrid: true,
  edgeLabels: 'auto',
  bundleEdges: false,
  portPlacement: 'standard',
};

export function loadPreferences(): Preferences {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return { ...DEFAULT_PREFERENCES, ...raw, panels: { ...DEFAULT_PREFERENCES.panels, ...(raw.panels ?? {}) } };
  } catch {
    return { ...DEFAULT_PREFERENCES };
  }
}

export function savePreferences(p: Preferences): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    /* storage unavailable (private mode) — preferences are optional */
  }
}
