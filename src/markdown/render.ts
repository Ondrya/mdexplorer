import GithubSlugger from 'github-slugger';
import hljs from 'highlight.js/lib/common';
import MarkdownIt from 'markdown-it';
import taskLists from 'markdown-it-task-lists';
import type { DiagramDescriptor, DiagramEngine, OutlineItem } from '../shared/protocol';

export interface RenderOptions {
  /** Returns a URL the webview may load, or null when the image should be shown as broken. */
  resolveImage: (src: string) => string | null;
}

export interface RenderedDocument {
  html: string;
  outline: OutlineItem[];
  diagrams: DiagramDescriptor[];
  title?: string;
}

interface StructuralToken {
  type: string;
  tag: string;
  content: string;
  info: string;
  children: StructuralToken[] | null;
  attrGet(name: string): string | null;
  attrSet(name: string, value: string): void;
}

interface FrontMatter {
  body: string;
  title?: string;
}

const PLANTUML_LANGS = new Set(['plantuml', 'puml', 'uml']);
const DIAGRAM_TITLE: Record<DiagramEngine, string> = {
  mermaid: 'Mermaid',
  plantuml: 'PlantUML',
};

function stripFrontMatter(source: string): FrontMatter {
  const normalized = source.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const match = /^---\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(normalized);
  if (!match) {
    return { body: normalized };
  }

  let title: string | undefined;
  for (const line of match[1].split('\n')) {
    const titleMatch = /^title:\s*(.+?)\s*$/.exec(line);
    if (titleMatch) {
      title = titleMatch[1].replace(/^(['"])(.*)\1$/, '$2').trim();
      break;
    }
  }

  return title ? { body: normalized.slice(match[0].length), title } : { body: normalized.slice(match[0].length) };
}

function inlineText(token: StructuralToken | undefined): string {
  if (!token) {
    return '';
  }
  if (!token.children || token.children.length === 0) {
    return token.content;
  }

  const parts: string[] = [];
  for (const child of token.children) {
    if (child.type === 'text' || child.type === 'code_inline') {
      parts.push(child.content);
    } else if (child.type === 'softbreak' || child.type === 'hardbreak') {
      parts.push(' ');
    } else if (child.type === 'image') {
      parts.push(inlineText(child));
    }
  }
  return parts.join('');
}

function detectDiagram(lang: string, code: string): DiagramEngine | undefined {
  if (lang === 'mermaid') {
    return 'mermaid';
  }
  if (PLANTUML_LANGS.has(lang)) {
    return 'plantuml';
  }
  if (lang === '' && /^@startuml\b/i.test(code.trimStart())) {
    return 'plantuml';
  }
  return undefined;
}

function highlightCode(code: string, lang: string, escapeHtml: (value: string) => string): string {
  if (lang && hljs.getLanguage(lang)) {
    try {
      return hljs.highlight(code, { language: lang, ignoreIllegals: true }).value;
    } catch {
      // Fall through to escaped plain text.
    }
  }
  return escapeHtml(code);
}

/**
 * Renders Markdown to HTML without raw HTML. Diagram fences become empty slots; their source
 * is returned separately in `diagrams` and is never embedded in the markup.
 */
export function renderMarkdown(source: string, options: RenderOptions): RenderedDocument {
  const frontMatter = stripFrontMatter(source);
  const slugger = new GithubSlugger();
  const outline: OutlineItem[] = [];
  const diagrams: DiagramDescriptor[] = [];
  let firstHeadingText: string | undefined;

  const md = new MarkdownIt({
    html: false,
    linkify: true,
    breaks: false,
    typographer: false,
  });

  md.use(taskLists, { enabled: false, label: false });

  md.renderer.rules.fence = (tokens, idx) => {
    const token = tokens[idx] as unknown as StructuralToken;
    const info = token.info.trim();
    const lang = (info.split(/\s+/)[0] ?? '').toLowerCase();
    const code = token.content.replace(/\r\n/g, '\n').replace(/^\n+/, '').trimEnd();

    const engine = code.length > 0 ? detectDiagram(lang, code) : undefined;
    if (engine) {
      const diagram: DiagramDescriptor = {
        id: `d${diagrams.length}`,
        engine,
        code: engine === 'mermaid' ? code.trim() : code,
      };
      diagrams.push(diagram);
      return `<div class="diagram-slot" data-diagram-id="${diagram.id}" data-engine="${engine}" aria-label="${DIAGRAM_TITLE[engine]}"></div>\n`;
    }

    const highlighted = highlightCode(token.content, lang, md.utils.escapeHtml);
    const languageClass = lang ? ` language-${md.utils.escapeHtml(lang)}` : '';
    return `<pre class="code-block"><code class="hljs${languageClass}">${highlighted}</code></pre>\n`;
  };

  md.renderer.rules.heading_open = (tokens, idx) => {
    const token = tokens[idx] as unknown as StructuralToken;
    const inline = tokens[idx + 1] as unknown as StructuralToken | undefined;
    const text = inlineText(inline).replace(/\s+/g, ' ').trim() || 'section';
    const id = slugger.slug(text);
    token.attrSet('id', id);
    const level = Number.parseInt(token.tag.slice(1), 10) || 2;
    outline.push({ id, text, level });
    if (level === 1 && firstHeadingText === undefined) {
      firstHeadingText = text;
    }
    return `<${token.tag} id="${md.utils.escapeHtml(id)}">`;
  };

  md.renderer.rules.image = (tokens, idx) => {
    const token = tokens[idx] as unknown as StructuralToken;
    const alt = inlineText(token) || token.content || '';
    const src = token.attrGet('src') ?? '';
    const title = token.attrGet('title');
    const resolved = options.resolveImage(src);
    if (resolved === null) {
      const label = md.utils.escapeHtml(alt || src);
      return `<span class="broken-image" role="img" aria-label="Изображение недоступно: ${label}">Изображение недоступно: ${label}</span>`;
    }

    const titleAttr = title ? ` title="${md.utils.escapeHtml(title)}"` : '';
    return `<img src="${md.utils.escapeHtml(resolved)}" alt="${md.utils.escapeHtml(alt)}"${titleAttr} loading="lazy">`;
  };

  const html = md.render(frontMatter.body);
  return {
    html,
    outline,
    diagrams,
    title: frontMatter.title ?? firstHeadingText,
  };
}
