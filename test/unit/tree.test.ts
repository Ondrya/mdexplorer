import { describe, expect, it } from 'vitest';
import { buildFileTree, isMarkdownPath } from '../../src/repo/tree';

describe('buildFileTree', () => {
  it('sorts folders before files and numbers naturally', () => {
    const tree = buildFileTree([
      'README.md',
      'docs/sub/b.md',
      'docs/a.md',
      'docs/guide10.md',
      'docs/guide2.md',
      'api/README.md',
      'docs/a.md',
    ]);

    expect(tree.map((node) => `${node.type}:${node.path}`)).toEqual([
      'folder:api',
      'folder:docs',
      'file:README.md',
    ]);

    const docs = tree.find((node) => node.path === 'docs');
    expect(docs?.type).toBe('folder');
    if (docs?.type === 'folder') {
      expect(docs.children.map((node) => `${node.type}:${node.path}`)).toEqual([
        'folder:docs/sub',
        'file:docs/a.md',
        'file:docs/guide2.md',
        'file:docs/guide10.md',
      ]);
    }
  });

  it('handles empty input and ignores empty segments', () => {
    expect(buildFileTree([])).toEqual([]);
    expect(buildFileTree(['//a//b.md', ''])).toEqual([
      {
        type: 'folder',
        name: 'a',
        path: 'a',
        children: [{ type: 'file', name: 'b.md', path: 'a/b.md' }],
      },
    ]);
  });
});

describe('isMarkdownPath', () => {
  it('accepts md and markdown in any case', () => {
    expect(isMarkdownPath('README.md')).toBe(true);
    expect(isMarkdownPath('docs/Guide.MARKDOWN')).toBe(true);
    expect(isMarkdownPath('src/app.ts')).toBe(false);
    expect(isMarkdownPath('md')).toBe(false);
  });
});
