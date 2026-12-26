import { randomBytes } from 'node:crypto';
import { statSync } from 'node:fs';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import * as vscode from 'vscode';
import { PlantUmlClient } from '../diagrams/plantumlClient';
import { findAnchor } from '../markdown/anchors';
import { resolveAsset, resolveHref } from '../markdown/links';
import { renderMarkdown } from '../markdown/render';
import { RepoIndex } from '../repo/index';
import { isMarkdownPath } from '../repo/tree';
import type {
  ExtensionMessage,
  PagePayload,
  PersistedViewerState,
  PlantUmlResultMessage,
  TreeNode,
  WebviewMessage,
} from '../shared/protocol';
import { NavigationHistory } from './history';

export const VIEW_TYPE = 'mdexplorer.repoViewer';
const DEFAULT_PLANTUML_SERVER = 'https://www.plantuml.com/plantuml';
const PLANTUML_NOTICE_KEY = 'plantumlNoticeShown';

function nonce(): string {
  return randomBytes(24).toString('base64');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isWebviewMessage(value: unknown): value is WebviewMessage {
  return isRecord(value) && typeof value.type === 'string';
}

function normalizeScroll(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : 0;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function describeResolveFailure(href: string, reason: string, target?: string): string {
  switch (reason) {
    case 'outside-workspace':
      return 'Ссылка ведёт за пределы открытой папки.';
    case 'no-index':
      return `В папке «${target ?? ''}» нет README.md или index.md.`;
    case 'not-found':
      return `Файл не найден: ${target ?? href}`;
    case 'unsupported-scheme':
      return `Неподдерживаемая ссылка: ${href}`;
    case 'empty':
    case 'empty-path':
    case 'empty-anchor':
      return 'Пустая ссылка.';
    default:
      return `Не удалось открыть ссылку: ${href}`;
  }
}

function pickFolder(preferredUri?: vscode.Uri): vscode.Uri | undefined {
  if (preferredUri) {
    const folder = vscode.workspace.getWorkspaceFolder(preferredUri);
    if (folder) {
      return folder.uri;
    }
  }
  const activeUri = vscode.window.activeTextEditor?.document.uri;
  if (activeUri) {
    const folder = vscode.workspace.getWorkspaceFolder(activeUri);
    if (folder) {
      return folder.uri;
    }
  }
  return vscode.workspace.workspaceFolders?.[0]?.uri;
}

export class RepoViewerPanel {
  private static current: RepoViewerPanel | undefined;

  private readonly disposables: vscode.Disposable[] = [];
  private readonly history = new NavigationHistory();
  private readonly plantUml: PlantUmlClient;
  private readonly watcher: vscode.FileSystemWatcher;
  private readonly root: vscode.Uri;

  private files: TreeNode[] = [];
  private currentPage: PagePayload | null = null;
  private initialPath: string | undefined;
  private webviewReady = false;
  private disposed = false;
  private refreshTimer: NodeJS.Timeout | undefined;
  private changeTimer: NodeJS.Timeout | undefined;
  private stateTimer: NodeJS.Timeout | undefined;
  private navigationQueue: Promise<void> = Promise.resolve();

  private constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly extensionUri: vscode.Uri,
    private readonly panel: vscode.WebviewPanel,
    private readonly index: RepoIndex,
    private readonly restored?: PersistedViewerState,
  ) {
    this.root = index.root;

    this.plantUml = new PlantUmlClient(() =>
      vscode.workspace.getConfiguration('mdexplorer', this.root).get<string>('plantuml.serverUrl', DEFAULT_PLANTUML_SERVER),
    );

    this.configureWebview();

    this.panel.onDidDispose(() => this.dispose(), null, this.disposables);
    this.panel.webview.onDidReceiveMessage((message: unknown) => this.onMessage(message), null, this.disposables);

    this.watcher = vscode.workspace.createFileSystemWatcher('**/*.{md,markdown}');
    this.watcher.onDidCreate(() => this.scheduleFileRefresh(), null, this.disposables);
    this.watcher.onDidDelete(() => this.scheduleFileRefresh(), null, this.disposables);
    this.watcher.onDidChange((uri) => this.onWatchedChange(uri), null, this.disposables);
    this.disposables.push(this.watcher);

    this.disposables.push(
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (event.affectsConfiguration('mdexplorer.exclude', this.root)) {
          this.scheduleFileRefresh();
        }
      }),
    );
  }

  static createOrShow(context: vscode.ExtensionContext, extensionUri: vscode.Uri, preferredUri?: vscode.Uri): void {
    const root = pickFolder(preferredUri);
    if (!root) {
      void vscode.window.showWarningMessage('Repo Viewer: сначала откройте папку с репозиторием.');
      return;
    }

    const targetIndex = new RepoIndex(root);
    let preferredRelative: string | undefined;
    if (preferredUri) {
      preferredRelative = targetIndex.toRelative(preferredUri);
    } else {
      const activeDocument = vscode.window.activeTextEditor?.document;
      if (activeDocument) {
        preferredRelative = targetIndex.toRelative(activeDocument.uri);
      }
    }

    if (RepoViewerPanel.current) {
      const existing = RepoViewerPanel.current;
      existing.panel.reveal(existing.panel.viewColumn, false);
      if (preferredRelative && isMarkdownPath(preferredRelative) && existing.root.toString() === root.toString()) {
        existing.openFromCommand(preferredRelative);
      }
      return;
    }

    const panel = vscode.window.createWebviewPanel(
      VIEW_TYPE,
      'Repo Viewer',
      { viewColumn: vscode.ViewColumn.Active, preserveFocus: false },
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [extensionUri, root],
      },
    );
    const instance = new RepoViewerPanel(context, extensionUri, panel, targetIndex);
    instance.initialPath = preferredRelative && isMarkdownPath(preferredRelative) ? preferredRelative : undefined;
    RepoViewerPanel.current = instance;
  }

  static revive(
    context: vscode.ExtensionContext,
    extensionUri: vscode.Uri,
    panel: vscode.WebviewPanel,
    state: unknown,
  ): RepoViewerPanel | undefined {
    const parsed = state as Partial<PersistedViewerState> | undefined;
    const rootUri = typeof parsed?.rootUri === 'string' ? vscode.Uri.parse(parsed.rootUri) : pickFolder();
    if (!rootUri) {
      void vscode.window.showWarningMessage('Repo Viewer: не удалось восстановить вкладку — откройте папку с репозиторием.');
      panel.dispose();
      return undefined;
    }

    const index = new RepoIndex(rootUri);
    const restored: PersistedViewerState | undefined =
      parsed && parsed.version === 1 && Array.isArray(parsed.entries)
        ? {
            version: 1,
            rootUri: rootUri.toString(),
            entries: parsed.entries.map((entry) => ({ ...entry })),
            index: typeof parsed.index === 'number' ? parsed.index : -1,
          }
        : undefined;

    const instance = new RepoViewerPanel(context, extensionUri, panel, index, restored);
    RepoViewerPanel.current = instance;
    return instance;
  }

  private configureWebview(): void {
    this.panel.webview.options = {
      enableScripts: true,
      localResourceRoots: [this.extensionUri, this.root],
    };
    this.panel.webview.html = this.getHtml();
  }

  private getHtml(): string {
    const webview = this.panel.webview;
    const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview', 'main.js'));
    const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview', 'main.css'));
    const scriptNonce = nonce();
    const csp = [
      "default-src 'none'",
      `img-src ${webview.cspSource} https: data: blob:`,
      `style-src ${webview.cspSource} 'unsafe-inline'`,
      `font-src ${webview.cspSource}`,
      `script-src 'nonce-${scriptNonce}' ${webview.cspSource}`,
      "connect-src 'none'",
      "base-uri 'none'",
      "form-action 'none'",
    ].join('; ');

    return `<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="${csp}">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <link rel="stylesheet" href="${styleUri.toString()}">
  <title>Repo Viewer</title>
</head>
<body>
  <div id="app"></div>
  <script type="module" nonce="${scriptNonce}" src="${scriptUri.toString()}"></script>
</body>
</html>`;
  }

  private persistedState(): PersistedViewerState {
    const snapshot = this.history.snapshot();
    return {
      version: 1,
      rootUri: this.root.toString(),
      entries: snapshot.entries,
      index: snapshot.index,
    };
  }

  private postPersistedState(): void {
    this.post({ type: 'viewState', state: this.persistedState() });
  }

  private schedulePersistedState(): void {
    if (this.stateTimer) {
      clearTimeout(this.stateTimer);
    }
    this.stateTimer = setTimeout(() => {
      this.stateTimer = undefined;
      this.postPersistedState();
    }, 250);
  }

  private isSafeRelativePath(relativePath: string): boolean {
    if (relativePath.length === 0 || relativePath.includes('\\') || relativePath.includes('\0') || relativePath.startsWith('/')) {
      return false;
    }
    return relativePath.split('/').every((segment) => segment.length > 0 && segment !== '.' && segment !== '..');
  }

  private post(message: ExtensionMessage): void {
    if (this.disposed) {
      return;
    }
    void this.panel.webview.postMessage(message);
  }

  private notify(kind: 'error' | 'info', message: string): void {
    this.post({ type: 'notice', kind, message });
  }

  private enqueue(task: () => Promise<void>): void {
    this.navigationQueue = this.navigationQueue
      .then(task)
      .catch((error: unknown) => {
        console.error('[mdexplorer] navigation task failed', error);
        this.notify('error', `Внутренняя ошибка вьюера: ${errorMessage(error)}`);
      });
  }

  private async onMessage(raw: unknown): Promise<void> {
    if (this.disposed || !isWebviewMessage(raw)) {
      return;
    }

    switch (raw.type) {
      case 'ready':
        if (this.webviewReady) {
          return;
        }
        this.webviewReady = true;
        this.enqueue(() => this.initialize());
        return;
      case 'navigate':
        if (typeof raw.href === 'string') {
          const scrollTop = normalizeScroll(raw.scrollTop);
          this.enqueue(() => this.handleNavigate(raw.href, scrollTop));
        }
        return;
      case 'openFile':
        if (typeof raw.path === 'string') {
          const scrollTop = normalizeScroll(raw.scrollTop);
          this.enqueue(() => this.handleOpenFile(raw.path, scrollTop));
        }
        return;
      case 'back':
        this.enqueue(() => this.handleHistoryMove('back', normalizeScroll(raw.scrollTop)));
        return;
      case 'forward':
        this.enqueue(() => this.handleHistoryMove('forward', normalizeScroll(raw.scrollTop)));
        return;
      case 'scroll':
        this.history.updateScroll(normalizeScroll(raw.scrollTop));
        this.schedulePersistedState();
        return;
      case 'openSource':
        this.enqueue(() => this.handleOpenSource(typeof raw.path === 'string' ? raw.path : undefined));
        return;
      case 'refresh':
        this.enqueue(() => this.handleRefresh());
        return;
      case 'openSettings':
        void vscode.commands.executeCommand('workbench.action.openSettings', '@id:mdexplorer.plantuml.serverUrl');
        return;
      case 'plantUmlRender':
        if (typeof raw.requestId === 'number' && typeof raw.code === 'string') {
          void this.handlePlantUml(raw.requestId, raw.code);
        }
        return;
      default:
        return;
    }
  }

  private async initialize(): Promise<void> {
    const preferredPath = this.initialPath;
    this.initialPath = undefined;
    await this.scanFiles();

    if (this.restored) {
      this.history.restore({ entries: this.restored.entries, index: this.restored.index });
      const entry = this.history.current;
      let page: PagePayload | null = null;
      let missingAnchor: string | undefined;

      if (entry) {
        try {
          page = await this.createPage(entry.path, entry.anchor, entry.scrollTop);
          missingAnchor = this.applyAnchorCheck(page);
        } catch {
          page = null;
          while (this.history.length > 0 && !page) {
            this.history.restore({ entries: [], index: -1 });
          }
          this.notify('info', `Документ «${entry.path}» больше недоступен.`);
        }
      }

      this.currentPage = null;
      this.post({ type: 'init', rootName: this.index.rootName, files: this.files, page });
      if (page) {
        this.publishPage(page);
        if (missingAnchor) {
          this.notify('info', `Якорь не найден: #${missingAnchor}`);
        }
      } else {
        this.postPersistedState();
        await this.openInitialAfterRestoreFailure();
      }
      return;
    }

    const initial = this.index.pickInitialFile(this.files, preferredPath);
    this.post({ type: 'init', rootName: this.index.rootName, files: this.files, page: null });
    this.postPersistedState();
    if (initial) {
      await this.pushAndShow(initial, undefined, undefined);
    } else {
      this.notify('info', 'В открытой папке нет Markdown-документов.');
    }
  }

  private async openInitialAfterRestoreFailure(): Promise<void> {
    if (this.history.length > 0) {
      return;
    }
    const initial = this.index.pickInitialFile(this.files);
    if (initial) {
      await this.pushAndShow(initial, undefined, undefined);
    }
  }

  private async scanFiles(): Promise<void> {
    try {
      this.files = await this.index.scan();
    } catch (error) {
      this.files = [];
      this.notify('error', `Не удалось прочитать список документов: ${errorMessage(error)}`);
    }
  }

  private scheduleFileRefresh(): void {
    if (this.refreshTimer) {
      clearTimeout(this.refreshTimer);
    }
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = undefined;
      this.enqueue(async () => {
        await this.scanFiles();
        this.post({ type: 'files', files: this.files, rootName: this.index.rootName });
      });
    }, 300);
  }

  private onWatchedChange(uri: vscode.Uri): void {
    const relative = this.index.toRelative(uri);
    if (!relative || relative !== this.history.current?.path) {
      return;
    }
    if (this.changeTimer) {
      clearTimeout(this.changeTimer);
    }
    this.changeTimer = setTimeout(() => {
      this.changeTimer = undefined;
      this.enqueue(() => this.reloadCurrent());
    }, 200);
  }

  private openFromCommand(relativePath: string): void {
    this.enqueue(async () => {
      const current = this.history.current;
      await this.pushAndShow(relativePath, undefined, undefined, current?.path === relativePath);
    });
  }

  private async handleRefresh(): Promise<void> {
    await this.scanFiles();
    this.post({ type: 'files', files: this.files, rootName: this.index.rootName });
  }

  private async handleNavigate(href: string, scrollTop: number): Promise<void> {
    const current = this.history.current;
    if (!current) {
      this.notify('info', 'Сначала выберите документ в дереве слева.');
      return;
    }

    const resolved = await resolveHref(href, current.path, (relativePath) => this.probe(relativePath));
    switch (resolved.kind) {
      case 'anchor': {
        const anchor = findAnchor(this.currentPage?.outline ?? [], resolved.anchor);
        if (!anchor) {
          this.history.updateScroll(scrollTop);
          this.notify('info', `Якорь не найден: #${resolved.anchor}`);
          return;
        }
        this.history.updateScroll(scrollTop);
        this.history.push({ path: current.path, anchor });
        await this.showCurrentEntry();
        return;
      }
      case 'document':
        await this.pushAndShow(resolved.path, resolved.anchor, scrollTop, resolved.anchor === undefined && resolved.path === current.path);
        return;
      case 'file':
        this.history.updateScroll(scrollTop);
        await this.openFileInEditor(resolved.path, resolved.line, resolved.endLine);
        return;
      case 'external':
        this.history.updateScroll(scrollTop);
        try {
          const opened = await vscode.env.openExternal(vscode.Uri.parse(resolved.url));
          if (!opened) {
            this.notify('info', `Не удалось открыть ссылку: ${resolved.url}`);
          }
        } catch {
          this.notify('error', `Не удалось открыть ссылку: ${resolved.url}`);
        }
        return;
      case 'invalid':
        this.history.updateScroll(scrollTop);
        this.notify('error', describeResolveFailure(href, resolved.reason, resolved.path));
        return;
      default:
        return;
    }
  }

  private async handleOpenFile(relativePath: string, scrollTop: number): Promise<void> {
    if (!isMarkdownPath(relativePath) || !this.isSafeRelativePath(relativePath)) {
      return;
    }
    const current = this.history.current;
    if (current?.path === relativePath) {
      this.history.updateScroll(scrollTop);
      return;
    }
    await this.pushAndShow(relativePath, undefined, scrollTop);
  }

  private async handleHistoryMove(direction: 'back' | 'forward', scrollTop: number): Promise<void> {
    const entry =
      direction === 'back' ? this.history.goBack(scrollTop) : this.history.goForward(scrollTop);
    if (!entry) {
      return;
    }
    await this.showCurrentEntry();
  }

  private async reloadCurrent(): Promise<void> {
    if (!this.history.current) {
      return;
    }
    await this.showCurrentEntry();
  }

  private async showCurrentEntry(): Promise<void> {
    const entry = this.history.current;
    if (!entry) {
      return;
    }
    try {
      const page = await this.createPage(entry.path, entry.anchor, entry.scrollTop);
      const missingAnchor = this.applyAnchorCheck(page);
      this.publishPage(page);
      if (missingAnchor) {
        this.notify('info', `Якорь не найден: #${missingAnchor}`);
      }
    } catch (error) {
      this.notify('error', `Не удалось открыть документ «${entry.path}»: ${errorMessage(error)}`);
    }
  }

  private async pushAndShow(
    relativePath: string,
    anchor: string | undefined,
    previousScroll: number | undefined,
    skipIfCurrent = false,
  ): Promise<void> {
    const current = this.history.current;
    if (skipIfCurrent && current?.path === relativePath && anchor === undefined) {
      if (previousScroll !== undefined) {
        this.history.updateScroll(previousScroll);
      }
      return;
    }

    let page: PagePayload;
    try {
      page = await this.createPage(relativePath, anchor);
    } catch (error) {
      if (previousScroll !== undefined) {
        this.history.updateScroll(previousScroll);
      }
      this.notify('error', `Не удалось открыть документ «${relativePath}»: ${errorMessage(error)}`);
      return;
    }

    if (previousScroll !== undefined) {
      this.history.updateScroll(previousScroll);
    }
    const missingAnchor = this.applyAnchorCheck(page);
    this.history.push({ path: relativePath, anchor: page.anchor });
    this.publishPage(page);
    if (missingAnchor) {
      this.notify('info', `Якорь не найден: #${missingAnchor}`);
    }
  }

  private applyAnchorCheck(page: PagePayload): string | undefined {
    if (page.anchor === undefined) {
      return undefined;
    }
    const found = findAnchor(page.outline, page.anchor);
    if (found) {
      page.anchor = found;
      return undefined;
    }
    const missing = page.anchor;
    page.anchor = undefined;
    return missing;
  }

  private publishPage(page: PagePayload): void {
    page.canGoBack = this.history.canGoBack;
    page.canGoForward = this.history.canGoForward;
    this.currentPage = page;
    this.panel.title = `Repo Viewer — ${path.posix.basename(page.path)}`;
    this.post(page);
    this.postPersistedState();
  }

  private async createPage(
    relativePath: string,
    anchor?: string,
    scrollTop?: number,
  ): Promise<PagePayload> {
    if (!this.isSafeRelativePath(relativePath)) {
      throw new Error('Недопустимый путь к документу.');
    }
    const uri = this.index.uriFor(relativePath);
    const source = await fs.readFile(uri.fsPath, 'utf8');
    const rendered = renderMarkdown(source, {
      resolveImage: (src) => this.resolveImage(src, relativePath),
    });
    return {
      type: 'page',
      path: relativePath,
      title: rendered.title ?? path.posix.basename(relativePath),
      html: rendered.html,
      diagrams: rendered.diagrams,
      outline: rendered.outline,
      ...(anchor !== undefined ? { anchor } : {}),
      ...(scrollTop !== undefined ? { scrollTop } : {}),
      canGoBack: false,
      canGoForward: false,
    };
  }

  private async probe(relativePath: string): Promise<'file' | 'directory' | 'missing'> {
    const uri = this.index.uriFor(relativePath);
    try {
      const stat = await fs.stat(uri.fsPath);
      return stat.isDirectory() ? 'directory' : 'file';
    } catch {
      return 'missing';
    }
  }

  private resolveImage(src: string, currentPath: string): string | null {
    const asset = resolveAsset(src, currentPath);
    if (asset.kind === 'invalid') {
      return null;
    }
    if (asset.kind === 'external') {
      return asset.url;
    }
    const uri = this.index.uriFor(asset.path);
    try {
      if (!statSync(uri.fsPath).isFile()) {
        return null;
      }
    } catch {
      return null;
    }
    return this.panel.webview.asWebviewUri(uri).toString();
  }

  private async handleOpenSource(relativePath?: string): Promise<void> {
    const target = relativePath ?? this.history.current?.path;
    if (!target) {
      return;
    }
    await this.openFileInEditor(target);
  }

  private async openFileInEditor(relativePath: string, line?: number, endLine?: number): Promise<void> {
    if (!this.isSafeRelativePath(relativePath)) {
      this.notify('error', 'Недопустимый путь к файлу.');
      return;
    }
    try {
      const document = await vscode.workspace.openTextDocument(this.index.uriFor(relativePath));
      if (line !== undefined) {
        const startLine = Math.min(Math.max(line - 1, 0), Math.max(document.lineCount - 1, 0));
        const end = Math.min(Math.max((endLine ?? line) - 1, startLine), Math.max(document.lineCount - 1, 0));
        const selection = new vscode.Range(
          startLine,
          0,
          end,
          document.lineAt(end).range.end.character,
        );
        await vscode.window.showTextDocument(document, { preview: true, selection });
      } else {
        await vscode.window.showTextDocument(document, { preview: true });
      }
    } catch (error) {
      this.notify('error', `Не удалось открыть файл «${relativePath}»: ${errorMessage(error)}`);
    }
  }

  private maybeShowPlantUmlNotice(): void {
    const key = `${PLANTUML_NOTICE_KEY}:${this.root.toString()}`;
    if (this.context.workspaceState.get<boolean>(key, false)) {
      return;
    }
    const config = vscode.workspace.getConfiguration('mdexplorer', this.root);
    const inspected = config.inspect<string>('plantuml.serverUrl');
    const explicitlyConfigured =
      inspected?.workspaceValue !== undefined ||
      inspected?.workspaceFolderValue !== undefined ||
      inspected?.globalValue !== undefined;
    if (explicitlyConfigured) {
      return;
    }
    const value = config.get<string>('plantuml.serverUrl', DEFAULT_PLANTUML_SERVER).trim().replace(/\/+$/, '');
    if (value !== DEFAULT_PLANTUML_SERVER) {
      return;
    }

    void this.context.workspaceState.update(key, true);
    void vscode.window
      .showInformationMessage(
        'PlantUML: исходники диаграмм отправляются на публичный сервер plantuml.com. Укажите свой сервер в настройках, если это нежелательно.',
        'Настроить сервер',
      )
      .then((choice) => {
        if (choice) {
          void vscode.commands.executeCommand('workbench.action.openSettings', '@id:mdexplorer.plantuml.serverUrl');
        }
      });
  }

  private async handlePlantUml(requestId: number, code: string): Promise<void> {
    this.maybeShowPlantUmlNotice();
    try {
      const result = await this.plantUml.render(code);
      const message: PlantUmlResultMessage = {
        type: 'plantUmlResult',
        requestId,
        svg: result.svg,
        serverHost: result.serverHost,
      };
      this.post(message);
    } catch (error) {
      const message: PlantUmlResultMessage = {
        type: 'plantUmlResult',
        requestId,
        error: errorMessage(error),
      };
      this.post(message);
    }
  }

  private dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    if (this.refreshTimer) {
      clearTimeout(this.refreshTimer);
    }
    if (this.changeTimer) {
      clearTimeout(this.changeTimer);
    }
    if (this.stateTimer) {
      clearTimeout(this.stateTimer);
    }
    while (this.disposables.length > 0) {
      this.disposables.pop()?.dispose();
    }
    if (RepoViewerPanel.current === this) {
      RepoViewerPanel.current = undefined;
    }
  }
}
