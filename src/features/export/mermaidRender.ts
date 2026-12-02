/**
 * Lazy Mermaid integration (Mermaid is large; it is only loaded when a preview, document
 * view or validation is needed). Rendering is serialized because Mermaid uses global state.
 */
type MermaidApi = typeof import('mermaid').default;

let mermaidPromise: Promise<MermaidApi> | null = null;
let currentTheme = '';
let queue: Promise<unknown> = Promise.resolve();
let counter = 0;

async function getMermaid(theme: 'default' | 'dark' | 'neutral'): Promise<MermaidApi> {
  mermaidPromise ??= import('mermaid').then((m) => m.default);
  const m = await mermaidPromise;
  if (currentTheme !== theme) {
    m.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      theme,
      fontFamily: 'ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif',
      flowchart: { htmlLabels: true, curve: 'basis', padding: 10, nodeSpacing: 36, rankSpacing: 56, useMaxWidth: true },
    });
    currentTheme = theme;
  }
  return m;
}

function serialized<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => undefined);
  return run;
}

export function renderMermaid(code: string, theme: 'default' | 'dark' | 'neutral' = 'default'): Promise<{ svg: string } | { error: string }> {
  return serialized(async () => {
    try {
      const m = await getMermaid(theme);
      const { svg } = await m.render(`hae-mmd-${++counter}`, code);
      return { svg };
    } catch (e) {
      // Mermaid may leave an error element in the DOM.
      document.querySelectorAll(`[id^="dhae-mmd-"]`).forEach((el) => el.remove());
      return { error: (e as Error).message ?? String(e) };
    }
  });
}

/** Returns null when the Mermaid source parses, else the parser error. */
export function validateMermaid(code: string): Promise<string | null> {
  return serialized(async () => {
    try {
      const m = await getMermaid((currentTheme as 'default') || 'default');
      await m.parse(code);
      return null;
    } catch (e) {
      return (e as Error).message ?? String(e);
    }
  });
}

export function isDarkTheme(): boolean {
  return document.documentElement.classList.contains('dark');
}
