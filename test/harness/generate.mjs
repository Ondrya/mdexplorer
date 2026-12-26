import fs from 'node:fs';
import path from 'node:path';
import { resolveAsset, resolveHref } from '../../src/markdown/links';
import { renderMarkdown } from '../../src/markdown/render';
import { buildFileTree } from '../../src/repo/tree';

const demoDir = path.resolve('examples/demo');

const markdownFiles = ['README.md', 'docs/guide.md', 'docs/architecture/README.md', 'docs/architecture/system.md'];
const fileSet = new Set([...markdownFiles, 'src/sample.ts', 'assets/logo.svg']);
const dirSet = new Set(['docs', 'docs/architecture', 'src', 'assets']);

async function probe(relPath) {
  if (fileSet.has(relPath)) {
    return 'file';
  }
  if (dirSet.has(relPath)) {
    return 'directory';
  }
  return 'missing';
}

function decodeEntities(value) {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

export async function generate() {
  const pages = {};
  const links = {};

  for (const relPath of markdownFiles) {
    const source = fs.readFileSync(path.join(demoDir, relPath), 'utf8');
    const rendered = renderMarkdown(source, {
      resolveImage(src) {
        const asset = resolveAsset(src, relPath);
        if (asset.kind === 'local') {
          return `/demo/${asset.path.split('/').map(encodeURIComponent).join('/')}`;
        }
        return asset.kind === 'external' ? asset.url : null;
      },
    });
    pages[relPath] = {
      type: 'page',
      path: relPath,
      title: rendered.title ?? path.posix.basename(relPath),
      html: rendered.html,
      diagrams: rendered.diagrams,
      outline: rendered.outline,
      canGoBack: false,
      canGoForward: false,
    };
    links[relPath] = {};
    for (const match of rendered.html.matchAll(/href="([^"]+)"/g)) {
      const href = decodeEntities(match[1]);
      links[relPath][href] = await resolveHref(href, relPath, probe);
    }
  }

  const data = {
    rootName: 'examples/demo',
    files: buildFileTree(markdownFiles),
    pages,
    links,
  };
  fs.mkdirSync('artifacts/harness', { recursive: true });
  fs.writeFileSync('artifacts/harness/data.json', JSON.stringify(data, null, 2));
  return data;
}

const data = await generate();
console.log(`[harness] generated ${Object.keys(data.pages).length} demo pages`);
