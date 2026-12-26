import './styles.css';
import type {
  ExtensionMessage,
  FilesMessage,
  OutlineItem,
  PagePayload,
  TreeNode,
  ViewerInitMessage,
} from '../shared/protocol';
import { DiagramManager, type ZoomRequest } from './diagram';
import type { MermaidTheme } from './mermaidRenderer';
import { getVsCodeApi } from './vscodeApi';

const ICONS = {
  menu: '<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M2.5 4h11M2.5 8h11M2.5 12h11" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
  refresh:
    '<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M13 8a5 5 0 1 1-1.46-3.54M13 2.75v2.9h-2.9" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  back: '<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M10 3.5 5.5 8l4.5 4.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  forward:
    '<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};

const APP_HTML = `
<div class="viewer" id="viewer">
  <aside class="sidebar" id="sidebar" aria-label="Навигация по репозиторию">
    <div class="sidebar-top">
      <div class="root-label" title="Открытая папка">
        <span class="root-mark" aria-hidden="true">M↓</span>
        <span class="root-name" id="root-name">Репозиторий</span>
      </div>
      <button class="icon-button" id="refresh-button" type="button" title="Обновить список документов" aria-label="Обновить список документов">${ICONS.refresh}</button>
    </div>
    <div class="filter-box">
      <input id="file-filter" type="search" placeholder="Фильтр документов" aria-label="Фильтр документов" autocomplete="off" spellcheck="false">
    </div>
    <nav class="file-tree" id="file-tree" aria-label="Документы репозитория"></nav>
    <section class="outline" id="outline-section" aria-label="На этой странице">
      <div class="outline-title">На этой странице</div>
      <nav class="outline-list" id="outline-list" aria-label="Заголовки документа"></nav>
    </section>
  </aside>

  <main class="main">
    <header class="toolbar">
      <button class="icon-button" id="sidebar-toggle" type="button" title="Скрыть или показать панель навигации" aria-label="Скрыть или показать панель навигации" aria-expanded="true">${ICONS.menu}</button>
      <div class="nav-buttons" role="group" aria-label="История переходов">
        <button class="icon-button" id="back-button" type="button" title="Назад (Alt+←)" aria-label="Назад" disabled>${ICONS.back}</button>
        <button class="icon-button" id="forward-button" type="button" title="Вперёд (Alt+→)" aria-label="Вперёд" disabled>${ICONS.forward}</button>
      </div>
      <div class="doc-meta">
        <span class="doc-title" id="doc-title">Repo Viewer</span>
        <span class="doc-path" id="doc-path"></span>
      </div>
      <button class="text-button" id="open-source-button" type="button" title="Открыть Markdown в редакторе" disabled>Исходник</button>
    </header>

    <div class="content-scroll" id="content-scroll" tabindex="-1">
      <article class="markdown-body" id="content" hidden></article>
      <div class="empty-state" id="empty-state">
        <div class="empty-mark" aria-hidden="true">M↓</div>
        <h1 id="empty-title">Выберите документ</h1>
        <p id="empty-text">Слева — дерево Markdown-документов репозитория.</p>
      </div>
    </div>
  </main>

  <div class="toast" id="toast" role="status" aria-live="polite" hidden></div>

  <div class="zoom-overlay" id="zoom-overlay" hidden>
    <div class="zoom-toolbar">
      <span class="zoom-title" id="zoom-title">Диаграмма</span>
      <span class="zoom-hint">Ctrl + колесо — масштаб, Esc — закрыть</span>
      <div class="zoom-controls">
        <button class="zoom-button" id="zoom-out" type="button" aria-label="Уменьшить">−</button>
        <span class="zoom-level" id="zoom-level">100%</span>
        <button class="zoom-button" id="zoom-in" type="button" aria-label="Увеличить">+</button>
        <button class="zoom-button zoom-fit" id="zoom-fit" type="button">По ширине</button>
        <button class="zoom-button zoom-close" id="zoom-close" type="button">Закрыть</button>
      </div>
    </div>
    <div class="zoom-stage" id="zoom-stage">
      <img class="zoom-image" id="zoom-image" alt="">
    </div>
  </div>
</div>`;

const app = document.getElementById('app');
if (!app) {
  throw new Error('Repo Viewer: missing #app root');
}
app.innerHTML = APP_HTML;

function byId<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) {
    throw new Error(`Repo Viewer: missing #${id}`);
  }
  return node as T;
}

const api = getVsCodeApi();
const viewer = byId<HTMLDivElement>('viewer');
const sidebarToggle = byId<HTMLButtonElement>('sidebar-toggle');
const refreshButton = byId<HTMLButtonElement>('refresh-button');
const filterInput = byId<HTMLInputElement>('file-filter');
const fileTree = byId<HTMLElement>('file-tree');
const outlineSection = byId<HTMLElement>('outline-section');
const outlineList = byId<HTMLElement>('outline-list');
const backButton = byId<HTMLButtonElement>('back-button');
const forwardButton = byId<HTMLButtonElement>('forward-button');
const docTitle = byId<HTMLElement>('doc-title');
const docPath = byId<HTMLElement>('doc-path');
const openSourceButton = byId<HTMLButtonElement>('open-source-button');
const contentScroll = byId<HTMLDivElement>('content-scroll');
const content = byId<HTMLElement>('content');
const emptyState = byId<HTMLElement>('empty-state');
const emptyTitle = byId<HTMLElement>('empty-title');
const emptyText = byId<HTMLElement>('empty-text');
const rootNameElement = byId<HTMLElement>('root-name');
const toast = byId<HTMLElement>('toast');

const zoomOverlay = byId<HTMLDivElement>('zoom-overlay');
const zoomTitle = byId<HTMLElement>('zoom-title');
const zoomStage = byId<HTMLDivElement>('zoom-stage');
const zoomImage = byId<HTMLImageElement>('zoom-image');
const zoomLevel = byId<HTMLElement>('zoom-level');
const zoomInButton = byId<HTMLButtonElement>('zoom-in');
const zoomOutButton = byId<HTMLButtonElement>('zoom-out');
const zoomFitButton = byId<HTMLButtonElement>('zoom-fit');
const zoomCloseButton = byId<HTMLButtonElement>('zoom-close');

let files: TreeNode[] = [];
let currentPage: PagePayload | null = null;
let activeFilter = '';
let toastTimer: number | undefined;
let scrollTimer: number | undefined;
let suppressScroll = false;
let scrollFrame = 0;

const collapsedFolders = new Set<string>();

function currentTheme(): MermaidTheme {
  const classes = document.body.classList;
  if (classes.contains('vscode-dark')) {
    return 'dark';
  }
  if (classes.contains('vscode-high-contrast') && !classes.contains('vscode-high-contrast-light')) {
    return 'dark';
  }
  return 'default';
}

// ---------------------------------------------------------------------------
// Zoom overlay
// ---------------------------------------------------------------------------

let zoomReturnFocus: HTMLElement | null = null;
let zoomScale = 1;
let zoomNaturalWidth = 1;

function updateZoomLevel(): void {
  zoomLevel.textContent = `${Math.round(zoomScale * 100)}%`;
}

function setZoom(scale: number): void {
  zoomScale = Math.min(6, Math.max(0.1, scale));
  const width = Math.max(1, Math.round(zoomNaturalWidth * zoomScale));
  zoomImage.style.width = `${width}px`;
  updateZoomLevel();
}

function fitZoom(): void {
  const available = Math.max(160, zoomStage.clientWidth - 32);
  setZoom(Math.min(1, available / Math.max(1, zoomNaturalWidth)));
  zoomStage.scrollTop = 0;
  zoomStage.scrollLeft = 0;
}

function openZoom(request: ZoomRequest): void {
  closeZoom(false);
  zoomReturnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  zoomOverlay.dataset.engine = request.engine;
  zoomTitle.textContent = request.alt;
  zoomImage.alt = request.alt;
  zoomImage.style.width = '';
  zoomNaturalWidth = 1;
  zoomScale = 1;
  updateZoomLevel();
  zoomOverlay.hidden = false;
  document.body.classList.add('zoom-open');

  const onLoaded = (): void => {
    zoomNaturalWidth = zoomImage.naturalWidth || 1200;
    fitZoom();
  };
  zoomImage.onload = onLoaded;
  zoomImage.src = request.src;
  if (zoomImage.complete && zoomImage.naturalWidth > 0) {
    onLoaded();
  }
  zoomCloseButton.focus();
}

function closeZoom(restoreFocus = true): void {
  if (zoomOverlay.hidden) {
    return;
  }
  zoomOverlay.hidden = true;
  zoomImage.onload = null;
  zoomImage.removeAttribute('src');
  document.body.classList.remove('zoom-open');
  if (restoreFocus && zoomReturnFocus?.isConnected) {
    zoomReturnFocus.focus();
  }
  zoomReturnFocus = null;
}

zoomInButton.addEventListener('click', () => setZoom(zoomScale * 1.25));
zoomOutButton.addEventListener('click', () => setZoom(zoomScale / 1.25));
zoomFitButton.addEventListener('click', () => fitZoom());
zoomCloseButton.addEventListener('click', () => closeZoom());
zoomOverlay.addEventListener('click', (event) => {
  if (event.target === zoomOverlay) {
    closeZoom();
  }
});
zoomStage.addEventListener(
  'wheel',
  (event) => {
    if (!event.ctrlKey) {
      return;
    }
    event.preventDefault();
    setZoom(zoomScale * (event.deltaY < 0 ? 1.12 : 0.89));
  },
  { passive: false },
);

const diagramManager = new DiagramManager(api, contentScroll, currentTheme, openZoom);

// ---------------------------------------------------------------------------
// Toast
// ---------------------------------------------------------------------------

function showToast(kind: 'error' | 'info', message: string): void {
  if (toastTimer) {
    window.clearTimeout(toastTimer);
  }
  toast.textContent = message;
  toast.dataset.kind = kind;
  toast.hidden = false;
  toastTimer = window.setTimeout(() => {
    toast.hidden = true;
    toastTimer = undefined;
  }, 6500);
}

// ---------------------------------------------------------------------------
// File tree and outline
// ---------------------------------------------------------------------------

function filterTree(nodes: TreeNode[], query: string): TreeNode[] {
  const result: TreeNode[] = [];
  for (const node of nodes) {
    if (node.type === 'file') {
      if (node.path.toLowerCase().includes(query)) {
        result.push(node);
      }
      continue;
    }
    const children = filterTree(node.children, query);
    if (children.length > 0) {
      result.push({ ...node, children });
    }
  }
  return result;
}

function renderTree(): void {
  fileTree.replaceChildren();
  const query = activeFilter.toLowerCase();
  const visibleNodes = query ? filterTree(files, query) : files;

  if (visibleNodes.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'tree-empty';
    empty.textContent = files.length === 0 ? 'Markdown-документы не найдены' : 'Ничего не найдено';
    fileTree.append(empty);
    return;
  }

  const renderNodes = (nodes: TreeNode[], container: HTMLElement): void => {
    for (const node of nodes) {
      if (node.type === 'file') {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'tree-file';
        button.dataset.path = node.path;
        button.title = node.path;
        button.classList.toggle('is-active', currentPage?.path === node.path);
        if (currentPage?.path === node.path) {
          button.setAttribute('aria-current', 'page');
        }

        const mark = document.createElement('span');
        mark.className = 'file-mark';
        mark.setAttribute('aria-hidden', 'true');
        mark.textContent = 'MD';
        const label = document.createElement('span');
        label.className = 'tree-label';
        label.textContent = node.name;
        button.append(mark, label);
        button.addEventListener('click', () => {
          if (currentPage?.path === node.path) {
            return;
          }
          api.postMessage({ type: 'openFile', path: node.path, scrollTop: contentScroll.scrollTop });
        });
        container.append(button);
        continue;
      }

      const details = document.createElement('details');
      details.className = 'tree-folder';
      details.open = Boolean(query) || !collapsedFolders.has(node.path);
      details.dataset.path = node.path;

      const summary = document.createElement('summary');
      summary.className = 'tree-folder-summary';
      summary.title = node.path;
      const label = document.createElement('span');
      label.className = 'tree-label';
      label.textContent = node.name;
      summary.append(label);

      details.addEventListener('toggle', () => {
        if (details.open) {
          collapsedFolders.delete(node.path);
        } else {
          collapsedFolders.add(node.path);
        }
      });

      const children = document.createElement('div');
      children.className = 'tree-folder-children';
      renderNodes(node.children, children);
      details.append(summary, children);
      container.append(details);
    }
  };

  renderNodes(visibleNodes, fileTree);

  const active = fileTree.querySelector<HTMLElement>('.tree-file.is-active');
  if (active) {
    active.scrollIntoView({ block: 'nearest' });
  }
}

function renderOutline(page: PagePayload | null): void {
  outlineList.replaceChildren();
  const items: OutlineItem[] = page?.outline ?? [];
  if (items.length === 0) {
    outlineSection.hidden = true;
    return;
  }

  outlineSection.hidden = false;
  for (const item of items) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `outline-link outline-level-${Math.min(Math.max(item.level, 1), 4)}`;
    button.dataset.target = item.id;
    button.title = item.text;
    button.textContent = item.text;
    button.addEventListener('click', () => {
      api.postMessage({
        type: 'navigate',
        href: `#${encodeURIComponent(item.id)}`,
        scrollTop: contentScroll.scrollTop,
      });
    });
    outlineList.append(button);
  }
}

function contentHeadings(): HTMLElement[] {
  return Array.from(content.querySelectorAll<HTMLElement>('[id]'));
}

function findHeading(anchor: string): HTMLElement | undefined {
  const headings = contentHeadings();
  const exact = headings.find((heading) => heading.id === anchor);
  if (exact) {
    return exact;
  }
  let decoded = anchor;
  try {
    decoded = decodeURIComponent(anchor);
  } catch {
    // Keep the raw anchor when it is not valid percent-encoding.
  }
  const lower = decoded.toLowerCase();
  return headings.find((heading) => heading.id.toLowerCase() === lower);
}

function scrollToHeading(anchor: string, quiet = false): boolean {
  const heading = findHeading(anchor);
  if (!heading) {
    if (!quiet) {
      showToast('info', `Якорь не найден: #${anchor}`);
    }
    return false;
  }
  const top =
    contentScroll.scrollTop + heading.getBoundingClientRect().top - contentScroll.getBoundingClientRect().top - 16;
  contentScroll.scrollTo({ top: Math.max(0, top), behavior: 'auto' });
  return true;
}

function updateActiveOutline(): void {
  const links = Array.from(outlineList.querySelectorAll<HTMLButtonElement>('.outline-link'));
  if (links.length === 0) {
    return;
  }
  const topEdge = contentScroll.getBoundingClientRect().top + 96;
  let activeTarget = links[0].dataset.target ?? '';
  for (const link of links) {
    const heading = findHeading(link.dataset.target ?? '');
    if (!heading) {
      continue;
    }
    if (heading.getBoundingClientRect().top <= topEdge) {
      activeTarget = link.dataset.target ?? activeTarget;
    } else {
      break;
    }
  }
  for (const link of links) {
    const active = link.dataset.target === activeTarget;
    link.classList.toggle('is-active', active);
    if (active) {
      link.setAttribute('aria-current', 'location');
    } else {
      link.removeAttribute('aria-current');
    }
  }
}

function updateScrollMessage(): void {
  if (scrollTimer) {
    window.clearTimeout(scrollTimer);
  }
  scrollTimer = window.setTimeout(() => {
    scrollTimer = undefined;
    if (!suppressScroll) {
      api.postMessage({ type: 'scroll', scrollTop: contentScroll.scrollTop });
    }
  }, 140);
}

// ---------------------------------------------------------------------------
// Page rendering
// ---------------------------------------------------------------------------

function showEmptyState(): void {
  currentPage = null;
  diagramManager.disposePage();
  closeZoom(false);
  content.innerHTML = '';
  content.hidden = true;
  emptyState.hidden = false;
  docTitle.textContent = 'Repo Viewer';
  docPath.textContent = '';
  docPath.removeAttribute('title');
  backButton.disabled = true;
  forwardButton.disabled = true;
  openSourceButton.disabled = true;
  renderOutline(null);
  renderTree();

  if (files.length === 0) {
    emptyTitle.textContent = 'Нет Markdown-документов';
    emptyText.textContent = 'В открытой папке не найдено файлов .md или .markdown. Добавьте документ или обновите список.';
  } else {
    emptyTitle.textContent = 'Выберите документ';
    emptyText.textContent = 'Слева — дерево Markdown-документов репозитория.';
  }
}

function renderPage(page: PagePayload): void {
  closeZoom(false);
  currentPage = page;
  suppressScroll = true;

  content.innerHTML = page.html;
  content.hidden = false;
  emptyState.hidden = true;

  docTitle.textContent = page.title || page.path;
  docPath.textContent = page.path;
  docPath.title = page.path;
  backButton.disabled = !page.canGoBack;
  forwardButton.disabled = !page.canGoForward;
  openSourceButton.disabled = false;
  document.title = page.title ? `${page.title} — Repo Viewer` : 'Repo Viewer';

  renderOutline(page);
  renderTree();
  diagramManager.hydrate(content, page);

  window.requestAnimationFrame(() => {
    if (page.scrollTop !== undefined) {
      contentScroll.scrollTop = page.scrollTop;
    } else if (page.anchor) {
      scrollToHeading(page.anchor, true);
    } else {
      contentScroll.scrollTop = 0;
    }
    window.requestAnimationFrame(() => {
      if (page.scrollTop !== undefined) {
        contentScroll.scrollTop = page.scrollTop;
      }
      suppressScroll = false;
      updateActiveOutline();
    });
  });
}

function handleInit(message: ViewerInitMessage): void {
  rootNameElement.textContent = message.rootName || 'Репозиторий';
  rootNameElement.title = message.rootName;
  files = message.files;
  if (message.page) {
    renderPage(message.page);
  } else {
    showEmptyState();
  }
}

function handleFiles(message: FilesMessage): void {
  rootNameElement.textContent = message.rootName || 'Репозиторий';
  rootNameElement.title = message.rootName;
  files = message.files;
  renderTree();
  if (!currentPage) {
    showEmptyState();
  }
}

window.addEventListener('message', (event: MessageEvent<ExtensionMessage>) => {
  const message = event.data;
  if (!message || typeof message !== 'object') {
    return;
  }
  switch (message.type) {
    case 'init':
      handleInit(message);
      break;
    case 'files':
      handleFiles(message);
      break;
    case 'page':
      renderPage(message);
      break;
    case 'viewState':
      api.setState(message.state);
      break;
    case 'plantUmlResult':
      diagramManager.resolvePlantUml(message);
      break;
    case 'notice':
      showToast(message.kind, message.message);
      break;
    default:
      break;
  }
});

// ---------------------------------------------------------------------------
// Controls
// ---------------------------------------------------------------------------

function navigateBack(): void {
  if (backButton.disabled) {
    return;
  }
  api.postMessage({ type: 'back', scrollTop: contentScroll.scrollTop });
}

function navigateForward(): void {
  if (forwardButton.disabled) {
    return;
  }
  api.postMessage({ type: 'forward', scrollTop: contentScroll.scrollTop });
}

content.addEventListener('click', (event) => {
  const target = event.target instanceof Element ? event.target.closest('a[href]') : null;
  if (!target || !content.contains(target)) {
    return;
  }
  const href = target.getAttribute('href');
  if (href === null) {
    return;
  }
  event.preventDefault();
  api.postMessage({ type: 'navigate', href, scrollTop: contentScroll.scrollTop });
});

content.addEventListener('auxclick', (event) => {
  const target = event.target instanceof Element ? event.target.closest('a[href]') : null;
  if (target && content.contains(target)) {
    event.preventDefault();
  }
});

backButton.addEventListener('click', navigateBack);
forwardButton.addEventListener('click', navigateForward);
openSourceButton.addEventListener('click', () => {
  if (currentPage) {
    api.postMessage({ type: 'openSource', path: currentPage.path });
  }
});
refreshButton.addEventListener('click', () => api.postMessage({ type: 'refresh' }));

filterInput.addEventListener('input', () => {
  activeFilter = filterInput.value.trim();
  renderTree();
});

sidebarToggle.addEventListener('click', () => {
  const collapsed = viewer.classList.toggle('sidebar-collapsed');
  sidebarToggle.setAttribute('aria-expanded', String(!collapsed));
  try {
    window.localStorage.setItem('mdexplorer.sidebar-collapsed', collapsed ? '1' : '0');
  } catch {
    // Layout preference is optional.
  }
});

try {
  if (window.localStorage.getItem('mdexplorer.sidebar-collapsed') === '1') {
    viewer.classList.add('sidebar-collapsed');
    sidebarToggle.setAttribute('aria-expanded', 'false');
  }
} catch {
  // Ignore storage access errors in sandboxed webviews.
}

contentScroll.addEventListener(
  'scroll',
  () => {
    updateScrollMessage();
    if (!scrollFrame) {
      scrollFrame = window.requestAnimationFrame(() => {
        scrollFrame = 0;
        updateActiveOutline();
      });
    }
  },
  { passive: true },
);

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !zoomOverlay.hidden) {
    event.preventDefault();
    closeZoom();
    return;
  }
  if (!zoomOverlay.hidden) {
    return;
  }
  if (event.altKey && event.key === 'ArrowLeft') {
    event.preventDefault();
    navigateBack();
  } else if (event.altKey && event.key === 'ArrowRight') {
    event.preventDefault();
    navigateForward();
  }
});

let lastTheme = currentTheme();
new MutationObserver(() => {
  const nextTheme = currentTheme();
  if (nextTheme !== lastTheme) {
    lastTheme = nextTheme;
    diagramManager.onThemeChange();
  }
}).observe(document.body, { attributes: true, attributeFilter: ['class'] });

api.postMessage({ type: 'ready' });
