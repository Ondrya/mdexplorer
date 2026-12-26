import type { TreeNode } from '../shared/protocol';

export function isMarkdownPath(filePath: string): boolean {
  return /\.(md|markdown)$/i.test(filePath);
}

export function splitSegments(relPath: string): string[] {
  return relPath.split('/').filter((segment) => segment.length > 0);
}

function compareNames(a: TreeNode, b: TreeNode): number {
  if (a.type !== b.type) {
    return a.type === 'folder' ? -1 : 1;
  }
  return a.name.localeCompare(b.name, 'ru', { numeric: true, sensitivity: 'base' });
}

export function sortTree(nodes: TreeNode[]): TreeNode[] {
  nodes.sort(compareNames);
  for (const node of nodes) {
    if (node.type === 'folder') {
      sortTree(node.children);
    }
  }
  return nodes;
}

/** Builds a deterministic folder/file tree from workspace-relative POSIX paths. */
export function buildFileTree(paths: string[]): TreeNode[] {
  const root: TreeNode[] = [];

  for (const rawPath of paths) {
    const segments = splitSegments(rawPath.replace(/\\/g, '/'));
    if (segments.length === 0) {
      continue;
    }

    let level = root;
    let prefix = '';
    segments.forEach((segment, index) => {
      prefix = prefix ? `${prefix}/${segment}` : segment;
      const isFile = index === segments.length - 1;
      if (isFile) {
        if (!level.some((node) => node.type === 'file' && node.path === prefix)) {
          level.push({ type: 'file', name: segment, path: prefix });
        }
        return;
      }

      let folder = level.find((node): node is Extract<TreeNode, { type: 'folder' }> => node.type === 'folder' && node.path === prefix);
      if (!folder) {
        folder = { type: 'folder', name: segment, path: prefix, children: [] };
        level.push(folder);
      }
      level = folder.children;
    });
  }

  return sortTree(root);
}
