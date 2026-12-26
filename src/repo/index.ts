import path from 'node:path';
import * as vscode from 'vscode';
import type { TreeNode } from '../shared/protocol';
import { buildFileTree, isMarkdownPath } from './tree';

const DEFAULT_EXCLUDES = [
  '**/node_modules/**',
  '**/.git/**',
  '**/dist/**',
  '**/out/**',
  '**/build/**',
  '**/coverage/**',
  '**/vendor/**',
  '**/.next/**',
  '**/.venv/**',
  '**/venv/**',
];

const MAX_MARKDOWN_FILES = 5000;

/** Index of Markdown documents in a single workspace folder. */
export class RepoIndex {
  readonly root: vscode.Uri;

  constructor(root: vscode.Uri) {
    this.root = root;
  }

  get rootName(): string {
    return path.basename(this.root.fsPath) || this.root.fsPath;
  }

  toRelative(uri: vscode.Uri): string | undefined {
    const relative = path.relative(this.root.fsPath, uri.fsPath);
    if (relative === '' || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
      return undefined;
    }
    return relative.split(path.sep).join('/');
  }

  uriFor(relativePath: string): vscode.Uri {
    return vscode.Uri.joinPath(this.root, ...relativePath.split('/').filter(Boolean));
  }

  async scan(): Promise<TreeNode[]> {
    const config = vscode.workspace.getConfiguration('mdexplorer', this.root);
    const extraExcludes = config.get<string[]>('exclude', []).filter((pattern) => pattern.trim().length > 0);
    const exclude = [...DEFAULT_EXCLUDES, ...extraExcludes].join(',');
    const uris = await vscode.workspace.findFiles(
      new vscode.RelativePattern(this.root, '**/*.{md,markdown}'),
      exclude,
      MAX_MARKDOWN_FILES,
    );

    const files: string[] = [];
    for (const uri of uris) {
      const relative = this.toRelative(uri);
      if (relative && isMarkdownPath(relative)) {
        files.push(relative);
      }
    }
    return buildFileTree(files);
  }

  /** Returns the first Markdown document to show when the viewer opens without a target. */
  pickInitialFile(tree: TreeNode[], preferredPath?: string): string | undefined {
    if (preferredPath && isMarkdownPath(preferredPath)) {
      return preferredPath;
    }
    const flat: string[] = [];
    const collect = (nodes: TreeNode[]): void => {
      for (const node of nodes) {
        if (node.type === 'file') {
          flat.push(node.path);
        } else {
          collect(node.children);
        }
      }
    };
    collect(tree);

    const rootReadme = flat.find((file) => /^readme\.(md|markdown)$/i.test(file));
    if (rootReadme) {
      return rootReadme;
    }
    const anyReadme = flat.find((file) => /(^|\/)readme\.(md|markdown)$/i.test(file));
    return anyReadme ?? flat[0];
  }
}
