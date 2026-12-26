import path from 'node:path';

const posix = path.posix;

export type ProbeResult = 'file' | 'directory' | 'missing';
export type Probe = (relPath: string) => Promise<ProbeResult>;

export type ResolvedLink =
  | { kind: 'anchor'; anchor: string }
  | { kind: 'document'; path: string; anchor?: string }
  | { kind: 'file'; path: string; line?: number; endLine?: number }
  | { kind: 'external'; url: string }
  | { kind: 'invalid'; reason: string; path?: string };

export type ResolvedAsset =
  | { kind: 'local'; path: string }
  | { kind: 'external'; url: string }
  | { kind: 'invalid'; reason: string };

const SCHEME_RE = /^([a-zA-Z][a-zA-Z0-9+.-]*):/;
const LINE_ANCHOR_RE = /^L(\d+)(?:-L?(\d+))?$/i;

export function isMarkdownFile(filePath: string): boolean {
  return /\.(md|markdown)$/i.test(filePath);
}

export function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function fail(reason: string, filePath?: string): ResolvedLink {
  return filePath === undefined ? { kind: 'invalid', reason } : { kind: 'invalid', reason, path: filePath };
}

/**
 * Decodes and normalizes a link path relative to the source document. Returns a
 * workspace-relative POSIX path, an empty string for the workspace root, or null when the
 * path escapes the workspace or cannot be decoded safely.
 */
export function resolveRelativePath(rawPath: string, currentPath: string): string | null {
  let raw = rawPath.trim();
  if (raw === '') {
    return '';
  }

  raw = safeDecode(raw).replace(/\\/g, '/');
  if (raw.includes('\0')) {
    return null;
  }

  const rootRelative = raw.startsWith('/');
  raw = raw.replace(/^\/+/, '');
  while (raw.startsWith('./')) {
    raw = raw.slice(2);
  }

  const baseDir = rootRelative ? '' : posix.dirname(currentPath);
  const combined = baseDir && baseDir !== '.' ? `${baseDir}/${raw}` : raw;
  let normalized = posix.normalize(combined);
  normalized = normalized.replace(/^\.\//, '').replace(/\/+$/, '');
  if (normalized === '.') {
    normalized = '';
  }

  if (normalized === '..' || normalized.startsWith('../') || normalized.startsWith('/')) {
    return null;
  }
  return normalized;
}

function parseFragment(fragmentRaw: string | undefined): string | undefined {
  if (!fragmentRaw) {
    return undefined;
  }
  const decoded = safeDecode(fragmentRaw).trim();
  return decoded.length > 0 ? decoded : undefined;
}

function classifyFile(target: string, anchor: string | undefined): ResolvedLink {
  if (isMarkdownFile(target)) {
    return anchor === undefined ? { kind: 'document', path: target } : { kind: 'document', path: target, anchor };
  }

  const lineMatch = anchor ? LINE_ANCHOR_RE.exec(anchor) : null;
  if (!lineMatch) {
    return { kind: 'file', path: target };
  }

  const line = Math.max(1, Number.parseInt(lineMatch[1], 10));
  const endLine = lineMatch[2] ? Math.max(line, Number.parseInt(lineMatch[2], 10)) : undefined;
  return endLine === undefined
    ? { kind: 'file', path: target, line }
    : { kind: 'file', path: target, line, endLine };
}

function directoryDocCandidates(dir: string): string[] {
  const prefix = dir ? `${dir}/` : '';
  return [`${prefix}README.md`, `${prefix}readme.md`, `${prefix}README.markdown`, `${prefix}index.md`, `${prefix}index.markdown`];
}

function extensionlessCandidates(target: string): string[] {
  return [`${target}.md`, `${target}.markdown`];
}

async function findMarkdownCandidate(
  candidates: string[],
  anchor: string | undefined,
  probe: Probe,
): Promise<ResolvedLink | undefined> {
  for (const candidate of candidates) {
    if ((await probe(candidate)) === 'file') {
      return anchor === undefined ? { kind: 'document', path: candidate } : { kind: 'document', path: candidate, anchor };
    }
  }
  return undefined;
}

/**
 * Resolves an href from a rendered Markdown document. The probe is responsible for all
 * filesystem access, which keeps this function pure and easy to test.
 */
export async function resolveHref(href: string, currentPath: string, probe: Probe): Promise<ResolvedLink> {
  const trimmed = href.trim();
  if (trimmed === '') {
    return fail('empty');
  }

  if (trimmed.startsWith('#')) {
    const anchor = parseFragment(trimmed.slice(1));
    return anchor === undefined ? fail('empty-anchor') : { kind: 'anchor', anchor };
  }

  if (trimmed.startsWith('//')) {
    return { kind: 'external', url: `https:${trimmed}` };
  }

  const schemeMatch = SCHEME_RE.exec(trimmed);
  if (schemeMatch) {
    const scheme = schemeMatch[1].toLowerCase();
    if (scheme === 'http' || scheme === 'https' || scheme === 'mailto') {
      return { kind: 'external', url: trimmed };
    }
    return fail('unsupported-scheme');
  }

  const hashIndex = trimmed.indexOf('#');
  const beforeHash = hashIndex >= 0 ? trimmed.slice(0, hashIndex) : trimmed;
  const fragmentRaw = hashIndex >= 0 ? trimmed.slice(hashIndex + 1) : undefined;
  const queryIndex = beforeHash.indexOf('?');
  const rawPath = queryIndex >= 0 ? beforeHash.slice(0, queryIndex) : beforeHash;
  const anchor = parseFragment(fragmentRaw);

  if (rawPath.trim() === '') {
    return fail('empty-path');
  }

  const trailingSlash = /[\\/]$/.test(rawPath.trim());
  const target = resolveRelativePath(rawPath, currentPath);
  if (target === null) {
    return fail('outside-workspace');
  }

  if (target !== '' && trailingSlash) {
    if ((await probe(target)) === 'directory') {
      const found = await findMarkdownCandidate(directoryDocCandidates(target), anchor, probe);
      return found ?? fail('no-index', target);
    }
  }

  if (target !== '' && !trailingSlash) {
    const kind = await probe(target);
    if (kind === 'file') {
      return classifyFile(target, anchor);
    }
    if (kind === 'directory') {
      const found = await findMarkdownCandidate(directoryDocCandidates(target), anchor, probe);
      return found ?? fail('no-index', target);
    }

    const ext = posix.extname(target).toLowerCase();
    if (ext !== '') {
      return fail('not-found', target);
    }

    const direct = await findMarkdownCandidate(extensionlessCandidates(target), anchor, probe);
    if (direct) {
      return direct;
    }
    const indexed = await findMarkdownCandidate(directoryDocCandidates(target), anchor, probe);
    return indexed ?? fail('not-found', target);
  }

  const found = await findMarkdownCandidate(directoryDocCandidates(target), anchor, probe);
  return found ?? fail('not-found', target);
}

/**
 * Resolves an image src. Only local workspace files, HTTPS images and raster data URLs are
 * accepted; everything else becomes a visible broken-image placeholder in the renderer.
 */
export function resolveAsset(src: string, currentPath: string): ResolvedAsset {
  const trimmed = src.trim();
  if (trimmed === '') {
    return { kind: 'invalid', reason: 'empty' };
  }

  if (trimmed.startsWith('//')) {
    return { kind: 'external', url: `https:${trimmed}` };
  }

  const schemeMatch = SCHEME_RE.exec(trimmed);
  if (schemeMatch) {
    const scheme = schemeMatch[1].toLowerCase();
    if (scheme === 'https') {
      return { kind: 'external', url: trimmed };
    }
    if (scheme === 'http') {
      return { kind: 'invalid', reason: 'insecure-external-image' };
    }
    if (scheme === 'data') {
      return /^data:image\/(png|gif|jpe?g|webp|avif);/i.test(trimmed)
        ? { kind: 'external', url: trimmed }
        : { kind: 'invalid', reason: 'unsupported-data-url' };
    }
    return { kind: 'invalid', reason: 'unsupported-scheme' };
  }

  const hashIndex = trimmed.indexOf('#');
  const beforeHash = hashIndex >= 0 ? trimmed.slice(0, hashIndex) : trimmed;
  const queryIndex = beforeHash.indexOf('?');
  const rawPath = queryIndex >= 0 ? beforeHash.slice(0, queryIndex) : beforeHash;
  if (rawPath.trim() === '') {
    return { kind: 'invalid', reason: 'empty' };
  }

  const target = resolveRelativePath(rawPath, currentPath);
  if (target === null) {
    return { kind: 'invalid', reason: 'outside-workspace' };
  }
  if (target === '') {
    return { kind: 'invalid', reason: 'empty' };
  }
  return { kind: 'local', path: target };
}
