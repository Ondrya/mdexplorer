import { describe, expect, it } from 'vitest';
import { resolveAsset, resolveHref, type Probe, type ProbeResult } from '../../src/markdown/links';

function makeProbe(entries: Record<string, ProbeResult>): Probe & { calls: string[] } {
  const map = new Map(Object.entries(entries));
  const calls: string[] = [];
  const probe = (async (relPath: string) => {
    calls.push(relPath);
    return map.get(relPath) ?? 'missing';
  }) as Probe & { calls: string[] };
  probe.calls = calls;
  return probe;
}

describe('resolveHref', () => {
  it('resolves same-document anchors and decodes them', async () => {
    const probe = makeProbe({});
    await expect(resolveHref('#Setup', 'guides/index.md', probe)).resolves.toEqual({ kind: 'anchor', anchor: 'Setup' });
    await expect(resolveHref('#%D0%9F%D1%80%D0%B8%D0%B2%D0%B5%D1%82', 'guides/index.md', probe)).resolves.toEqual({
      kind: 'anchor',
      anchor: 'Привет',
    });
    expect(probe.calls).toEqual([]);
  });

  it('resolves relative Markdown links with anchor and strips query strings', async () => {
    const probe = makeProbe({ 'docs/guide.md': 'file', 'README.md': 'file' });
    await expect(resolveHref('./guide.md?raw=1#intro', 'docs/index.md', probe)).resolves.toEqual({
      kind: 'document',
      path: 'docs/guide.md',
      anchor: 'intro',
    });
    await expect(resolveHref('../README.md', 'docs/guide.md', probe)).resolves.toEqual({
      kind: 'document',
      path: 'README.md',
    });
  });

  it('handles percent-encoding, spaces, Cyrillic, backslashes and root-relative links', async () => {
    const probe = makeProbe({
      'docs/My Doc.md': 'file',
      'docs/файл.md': 'file',
      'docs/sub/page.md': 'file',
      'docs/a#b.md': 'file',
    });
    await expect(resolveHref('My%20Doc.md', 'docs/index.md', probe)).resolves.toEqual({
      kind: 'document',
      path: 'docs/My Doc.md',
    });
    await expect(resolveHref('%D1%84%D0%B0%D0%B9%D0%BB.md', 'docs/index.md', probe)).resolves.toEqual({
      kind: 'document',
      path: 'docs/файл.md',
    });
    await expect(resolveHref('sub\\page.md', 'docs/index.md', probe)).resolves.toEqual({
      kind: 'document',
      path: 'docs/sub/page.md',
    });
    await expect(resolveHref('/docs/guide.md', 'docs/index.md', makeProbe({ 'docs/guide.md': 'file' }))).resolves.toEqual({
      kind: 'document',
      path: 'docs/guide.md',
    });
    await expect(resolveHref('a%23b.md', 'docs/index.md', probe)).resolves.toEqual({
      kind: 'document',
      path: 'docs/a#b.md',
    });
  });

  it('resolves extensionless links and directories to Markdown documents', async () => {
    const probe = makeProbe({
      'docs/guide.md': 'file',
      'docs/sub/index.md': 'file',
      'docs/other/README.md': 'file',
      'docs/README.md': 'file',
    });
    await expect(resolveHref('guide', 'docs/index.md', probe)).resolves.toEqual({
      kind: 'document',
      path: 'docs/guide.md',
    });
    await expect(resolveHref('sub', 'docs/index.md', probe)).resolves.toEqual({
      kind: 'document',
      path: 'docs/sub/index.md',
    });
    await expect(resolveHref('other/', 'docs/index.md', probe)).resolves.toEqual({
      kind: 'document',
      path: 'docs/other/README.md',
    });
    await expect(resolveHref('./', 'docs/index.md', probe)).resolves.toEqual({
      kind: 'document',
      path: 'docs/README.md',
    });
  });

  it('reports directories without an index document', async () => {
    const probe = makeProbe({ 'docs/empty': 'directory' });
    await expect(resolveHref('empty/', 'docs/index.md', probe)).resolves.toEqual({
      kind: 'invalid',
      reason: 'no-index',
      path: 'docs/empty',
    });
  });

  it('rejects traversal attempts, including percent-encoded ones', async () => {
    const probe = makeProbe({ '../../secret.md': 'file', '..%2F..%2Fsecret.md': 'file' });
    for (const href of [
      '../../secret.md',
      '..%2F..%2Fsecret.md',
      '%2e%2e/%2e%2e/secret.md',
      '..%5C..%5Csecret.md',
      '../../../etc/passwd',
    ]) {
      const resolved = await resolveHref(href, 'docs/index.md', probe);
      expect(resolved, href).toMatchObject({ kind: 'invalid', reason: 'outside-workspace' });
    }
    expect(probe.calls).toEqual([]);
  });

  it('opens non-Markdown files with optional line fragments', async () => {
    const probe = makeProbe({ 'src/app.ts': 'file', 'docs/data.json': 'file' });
    await expect(resolveHref('../src/app.ts#L10-L12', 'docs/index.md', probe)).resolves.toEqual({
      kind: 'file',
      path: 'src/app.ts',
      line: 10,
      endLine: 12,
    });
    await expect(resolveHref('../src/app.ts#L7', 'docs/index.md', probe)).resolves.toEqual({
      kind: 'file',
      path: 'src/app.ts',
      line: 7,
    });
    await expect(resolveHref('data.json#section', 'docs/index.md', probe)).resolves.toEqual({
      kind: 'file',
      path: 'docs/data.json',
    });
  });

  it('returns external URLs untouched and rejects unsafe schemes', async () => {
    const probe = makeProbe({});
    await expect(resolveHref('https://example.com/docs?q=1#x', 'index.md', probe)).resolves.toEqual({
      kind: 'external',
      url: 'https://example.com/docs?q=1#x',
    });
    await expect(resolveHref('mailto:docs@example.com', 'index.md', probe)).resolves.toEqual({
      kind: 'external',
      url: 'mailto:docs@example.com',
    });
    await expect(resolveHref('//example.com/path', 'index.md', probe)).resolves.toEqual({
      kind: 'external',
      url: 'https://example.com/path',
    });
    for (const href of ['javascript:alert(1)', 'file:///etc/passwd', 'vscode:extension/foo']) {
      await expect(resolveHref(href, 'index.md', probe), href).resolves.toMatchObject({
        kind: 'invalid',
        reason: 'unsupported-scheme',
      });
    }
  });

  it('reports missing targets and empty links', async () => {
    const probe = makeProbe({});
    await expect(resolveHref('missing.md', 'index.md', probe)).resolves.toEqual({
      kind: 'invalid',
      reason: 'not-found',
      path: 'missing.md',
    });
    await expect(resolveHref('missing.pdf', 'index.md', probe)).resolves.toEqual({
      kind: 'invalid',
      reason: 'not-found',
      path: 'missing.pdf',
    });
    await expect(resolveHref('', 'index.md', probe)).resolves.toMatchObject({ kind: 'invalid', reason: 'empty' });
    await expect(resolveHref('#', 'index.md', probe)).resolves.toMatchObject({ kind: 'invalid', reason: 'empty-anchor' });
    await expect(resolveHref('?raw=1', 'index.md', probe)).resolves.toMatchObject({ kind: 'invalid', reason: 'empty-path' });
  });
});

describe('resolveAsset', () => {
  it('accepts local assets and external HTTPS images', () => {
    expect(resolveAsset('img/My%20Pic.png', 'docs/index.md')).toEqual({ kind: 'local', path: 'docs/img/My Pic.png' });
    expect(resolveAsset('/assets/logo.svg', 'docs/index.md')).toEqual({ kind: 'local', path: 'assets/logo.svg' });
    expect(resolveAsset('https://cdn.example.com/a.png', 'docs/index.md')).toEqual({
      kind: 'external',
      url: 'https://cdn.example.com/a.png',
    });
    expect(resolveAsset('//cdn.example.com/a.png', 'docs/index.md')).toEqual({
      kind: 'external',
      url: 'https://cdn.example.com/a.png',
    });
    expect(resolveAsset('data:image/png;base64,AAAA', 'docs/index.md')).toEqual({
      kind: 'external',
      url: 'data:image/png;base64,AAAA',
    });
  });

  it('rejects insecure or unsupported image sources and traversal', () => {
    expect(resolveAsset('http://cdn.example.com/a.png', 'docs/index.md')).toMatchObject({
      kind: 'invalid',
      reason: 'insecure-external-image',
    });
    expect(resolveAsset('data:image/svg+xml;base64,AAAA', 'docs/index.md')).toMatchObject({
      kind: 'invalid',
      reason: 'unsupported-data-url',
    });
    expect(resolveAsset('../../secret.png', 'docs/index.md')).toMatchObject({
      kind: 'invalid',
      reason: 'outside-workspace',
    });
    expect(resolveAsset('javascript:alert(1)', 'docs/index.md')).toMatchObject({
      kind: 'invalid',
      reason: 'unsupported-scheme',
    });
  });

  it('strips query strings and fragments from local asset paths', () => {
    expect(resolveAsset('img/pic.png?ver=2#top', 'docs/index.md')).toEqual({ kind: 'local', path: 'docs/img/pic.png' });
  });
});
