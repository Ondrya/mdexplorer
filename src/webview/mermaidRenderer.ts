export type MermaidTheme = 'default' | 'dark';

type MermaidApi = (typeof import('mermaid'))['default'];

let loader: Promise<MermaidApi> | null = null;
let queue: Promise<void> = Promise.resolve();
let counter = 0;

function loadMermaid(): Promise<MermaidApi> {
  if (!loader) {
    loader = import('mermaid').then((module) => module.default);
  }
  return loader;
}

/**
 * Mermaid keeps global render state, so renders are serialized. The module is loaded lazily
 * and only uses strict security mode without HTML labels or interactive bindings.
 */
export function renderMermaid(code: string, theme: MermaidTheme): Promise<string> {
  const run = async (): Promise<string> => {
    const mermaid = await loadMermaid();
    const fontFamily = getComputedStyle(document.body).fontFamily || 'sans-serif';
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      suppressErrorRendering: true,
      theme,
      fontFamily,
      secure: ['securityLevel', 'startOnLoad', 'maxTextSize', 'suppressErrorRendering'],
      flowchart: { useMaxWidth: true },
      sequence: { useMaxWidth: true },
    });
    counter += 1;
    const id = `mdexplorer-mmd-${Date.now()}-${counter}`;
    try {
      const result = await mermaid.render(id, code);
      return result.svg;
    } catch (error) {
      document.querySelectorAll(`[id^="d${id}"]`).forEach((element) => element.remove());
      throw error;
    }
  };

  const result = queue.then(run, run);
  queue = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}
