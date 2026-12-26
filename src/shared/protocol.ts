export type DiagramEngine = 'mermaid' | 'plantuml';

export interface DiagramDescriptor {
  id: string;
  engine: DiagramEngine;
  code: string;
}

export interface OutlineItem {
  id: string;
  text: string;
  level: number;
}

export interface FileNode {
  type: 'file';
  name: string;
  path: string;
}

export interface FolderNode {
  type: 'folder';
  name: string;
  path: string;
  children: TreeNode[];
}

export type TreeNode = FolderNode | FileNode;

export interface PagePayload {
  type: 'page';
  path: string;
  title: string;
  html: string;
  diagrams: DiagramDescriptor[];
  outline: OutlineItem[];
  anchor?: string;
  scrollTop?: number;
  canGoBack: boolean;
  canGoForward: boolean;
}

export interface ViewerInitMessage {
  type: 'init';
  rootName: string;
  files: TreeNode[];
  page: PagePayload | null;
}

export interface FilesMessage {
  type: 'files';
  files: TreeNode[];
  rootName: string;
}

export interface PlantUmlResultMessage {
  type: 'plantUmlResult';
  requestId: number;
  svg?: string;
  serverHost?: string;
  error?: string;
}

export interface NoticeMessage {
  type: 'notice';
  kind: 'error' | 'info';
  message: string;
}

export interface ViewStateMessage {
  type: 'viewState';
  state: PersistedViewerState;
}

export type ExtensionMessage =
  | ViewerInitMessage
  | FilesMessage
  | PagePayload
  | PlantUmlResultMessage
  | NoticeMessage
  | ViewStateMessage;

export type WebviewMessage =
  | { type: 'ready' }
  | { type: 'navigate'; href: string; scrollTop: number }
  | { type: 'openFile'; path: string; scrollTop: number }
  | { type: 'back'; scrollTop: number }
  | { type: 'forward'; scrollTop: number }
  | { type: 'scroll'; scrollTop: number }
  | { type: 'openSource'; path?: string }
  | { type: 'refresh' }
  | { type: 'plantUmlRender'; requestId: number; code: string }
  | { type: 'openSettings' };

export interface PersistedViewerState {
  version: 1;
  rootUri: string;
  entries: Array<{ path: string; anchor?: string; scrollTop?: number }>;
  index: number;
}
