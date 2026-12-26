import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PlantUmlClient, PlantUmlError } from '../../src/diagrams/plantumlClient';
import { generate } from './generate.mjs';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const data = await generate();
const port = Number(process.env.HARNESS_PORT ?? 4173);
const plantUmlServer = process.env.PLANTUML_SERVER ?? 'https://www.plantuml.com/plantuml';
const plantUml = new PlantUmlClient(() => plantUmlServer, { timeoutMs: 20_000 });

const THEME_CSS = `
html, body { height: 100%; margin: 0; overflow: hidden; }
body { background: var(--vscode-editor-background); color: var(--vscode-editor-foreground); font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); }
body.vscode-dark {
  --vscode-font-family: "Segoe UI", -apple-system, BlinkMacSystemFont, sans-serif;
  --vscode-font-size: 13px;
  --vscode-editor-font-family: Consolas, "Cascadia Mono", monospace;
  --vscode-editor-background: #1e1e1e; --vscode-editor-foreground: #d4d4d4;
  --vscode-sideBar-background: #252526; --vscode-sideBar-foreground: #cccccc;
  --vscode-sideBarTitle-foreground: #bbbbbb; --vscode-sideBarSectionHeader-foreground: #bbbbbb;
  --vscode-panel-border: #3c3c3c; --vscode-textLink-foreground: #3794ff; --vscode-textLink-activeForeground: #4daafc;
  --vscode-list-hoverBackground: #2a2d2e; --vscode-list-activeSelectionBackground: #04395e; --vscode-list-activeSelectionForeground: #ffffff;
  --vscode-badge-background: #4d4d4d; --vscode-badge-foreground: #ffffff; --vscode-descriptionForeground: #9d9d9d;
  --vscode-toolbar-hoverBackground: rgba(90, 93, 94, 0.31);
  --vscode-input-background: #3c3c3c; --vscode-input-foreground: #cccccc; --vscode-input-border: #3c3c3c; --vscode-input-placeholderForeground: #a6a6a6;
  --vscode-focusBorder: #007fd4; --vscode-button-background: #0e639c; --vscode-button-foreground: #ffffff; --vscode-button-hoverBackground: #1177bb;
  --vscode-button-secondaryBackground: #3a3d41; --vscode-button-secondaryForeground: #ffffff; --vscode-button-secondaryHoverBackground: #45494e;
  --vscode-textCodeBlock-background: #0a0a0a; --vscode-textPreformat-background: #2d2d2d; --vscode-textPreformat-foreground: #d4d4d4;
  --vscode-textBlockQuote-background: #2d2d2d; --vscode-textBlockQuote-border: #007acc;
  --vscode-editorWidget-background: #252526; --vscode-editorGroupHeader-tabsBackground: #252526;
  --vscode-notifications-background: #252526; --vscode-notifications-foreground: #cccccc; --vscode-notifications-border: #454545;
  --vscode-errorForeground: #f48771; --vscode-inputValidation-errorBackground: rgba(190, 17, 0, 0.1); --vscode-inputValidation-errorBorder: #be1100;
  --vscode-charts-blue: #3794ff; --vscode-debugTokenExpression-string: #ce9178; --vscode-debugTokenExpression-number: #b5cea8;
  --vscode-debugTokenExpression-name: #dcdcaa; --vscode-debugTokenExpression-boolean: #4ec9b0;
  --vscode-tree-indentGuidesStroke: #404040; --vscode-gitDecoration-deletedResourceForeground: #f14c4c; --vscode-foreground: #cccccc;
}
body.vscode-light {
  --vscode-font-family: "Segoe UI", -apple-system, BlinkMacSystemFont, sans-serif;
  --vscode-font-size: 13px; --vscode-editor-font-family: Consolas, "Cascadia Mono", monospace;
  --vscode-editor-background: #ffffff; --vscode-editor-foreground: #333333; --vscode-foreground: #616161;
  --vscode-sideBar-background: #f3f3f3; --vscode-sideBar-foreground: #3b3b3b; --vscode-sideBarTitle-foreground: #3b3b3b; --vscode-sideBarSectionHeader-foreground: #3b3b3b;
  --vscode-panel-border: #e0e0e0; --vscode-textLink-foreground: #005fb8; --vscode-textLink-activeForeground: #0066bf;
  --vscode-list-hoverBackground: #e8e8e8; --vscode-list-activeSelectionBackground: #cce4f7; --vscode-list-activeSelectionForeground: #000000;
  --vscode-badge-background: #c4c4c4; --vscode-badge-foreground: #333333; --vscode-descriptionForeground: #717171;
  --vscode-toolbar-hoverBackground: rgba(184, 184, 184, 0.31);
  --vscode-input-background: #ffffff; --vscode-input-foreground: #333333; --vscode-input-border: #cecece; --vscode-input-placeholderForeground: #767676;
  --vscode-focusBorder: #0090f1; --vscode-button-background: #005fb8; --vscode-button-foreground: #ffffff; --vscode-button-hoverBackground: #0258a8;
  --vscode-button-secondaryBackground: #e5e5e5; --vscode-button-secondaryForeground: #3b3b3b; --vscode-button-secondaryHoverBackground: #cccccc;
  --vscode-textCodeBlock-background: #f6f8fa; --vscode-textPreformat-background: #f3f3f3; --vscode-textPreformat-foreground: #333333;
  --vscode-textBlockQuote-background: #f8f8f8; --vscode-textBlockQuote-border: #e5e5e5;
  --vscode-editorWidget-background: #f8f8f8; --vscode-editorGroupHeader-tabsBackground: #f8f8f8;
  --vscode-notifications-background: #ffffff; --vscode-notifications-foreground: #333333; --vscode-notifications-border: #e0e0e0;
  --vscode-errorForeground: #a1260d; --vscode-inputValidation-errorBackground: rgba(190, 17, 0, 0.05); --vscode-inputValidation-errorBorder: #be1100;
  --vscode-charts-blue: #005fb8; --vscode-debugTokenExpression-string: #a31515; --vscode-debugTokenExpression-number: #098658;
  --vscode-debugTokenExpression-name: #795e26; --vscode-debugTokenExpression-boolean: #267f99;
  --vscode-tree-indentGuidesStroke: #e0e0e0; --vscode-gitDecoration-deletedResourceForeground: #ad0707;
}
`;

const HARNESS_SCRIPT = String.raw`
(async function () {
  const dataPromise = fetch('/data.json').then((response) => response.json());
  let state = null;
  let handleMessage = null;
  window.__sent = [];
  window.__hostLog = [];

  window.acquireVsCodeApi = () => ({
    postMessage(message) { if (handleMessage) { handleMessage(message); } },
    getState() { return state; },
    setState(next) { state = next; window.__state = next; },
  });

  function clone(value) { return JSON.parse(JSON.stringify(value)); }
  function basename(filePath) { return filePath.split('/').pop(); }

  async function run() {
    const data = await dataPromise;
    let history = [];
    let index = -1;
    let current = null;
    let currentOutline = [];

    function post(message) {
      window.postMessage(message, '*');
    }
    function notice(kind, message) {
      window.__hostLog.push(kind + ': ' + message);
      post({ type: 'notice', kind, message });
    }
    function currentEntry() { return index >= 0 ? history[index] : undefined; }
    function viewState() {
      post({ type: 'viewState', state: { version: 1, rootUri: 'demo', entries: clone(history), index } });
    }
    function publishPage(page, anchor, scrollTop) {
      current = page;
      currentOutline = page.outline;
      const payload = clone(page);
      payload.anchor = anchor;
      if (scrollTop !== undefined) { payload.scrollTop = scrollTop; }
      payload.canGoBack = index > 0;
      payload.canGoForward = index < history.length - 1;
      post(payload);
      viewState();
    }
    function findAnchor(anchor) {
      if (!anchor) { return undefined; }
      let decoded = anchor;
      try { decoded = decodeURIComponent(anchor); } catch (e) {}
      const lower = decoded.toLowerCase();
      const match = currentOutline.find((item) => item.id === decoded) || currentOutline.find((item) => item.id.toLowerCase() === lower);
      return match ? match.id : undefined;
    }
    function ensurePage(path) {
      if (!data.pages[path]) { notice('error', 'Не удалось открыть документ «' + path + '»: файл не найден.'); return null; }
      return data.pages[path];
    }
    function pushAndShow(path, anchor, previousScroll) {
      const page = ensurePage(path);
      if (!page) { if (previousScroll !== undefined && currentEntry()) { currentEntry().scrollTop = previousScroll; } return; }
      if (previousScroll !== undefined && currentEntry()) { currentEntry().scrollTop = previousScroll; }
      let effective = undefined;
      if (anchor !== undefined) {
        const savedOutline = currentOutline;
        currentOutline = page.outline;
        effective = findAnchor(anchor);
        currentOutline = savedOutline;
        if (!effective) { notice('info', 'Якорь не найден: #' + anchor); }
      }
      history = history.slice(0, index + 1);
      history.push({ path, anchor: effective });
      index = history.length - 1;
      publishPage(page, effective, undefined);
    }
    function showEntry(entry) {
      const page = ensurePage(entry.path);
      if (!page) { return; }
      let anchor = entry.anchor;
      if (anchor !== undefined) {
        const saved = currentOutline;
        currentOutline = page.outline;
        const found = findAnchor(anchor);
        currentOutline = saved;
        anchor = found;
      }
      publishPage(page, anchor, entry.scrollTop);
    }
    function goBack(scrollTop) {
      if (index <= 0) { return; }
      if (currentEntry()) { currentEntry().scrollTop = scrollTop; }
      index -= 1;
      showEntry(history[index]);
    }
    function goForward(scrollTop) {
      if (index < 0 || index >= history.length - 1) { return; }
      if (currentEntry()) { currentEntry().scrollTop = scrollTop; }
      index += 1;
      showEntry(history[index]);
    }

    window.__host = {
      back() { goBack(0); },
      forward() { goForward(0); },
      getHistory() { return { history: clone(history), index, current: current && current.path }; },
    };

    async function onMessage(message) {
      window.__sent.push(clone(message));
      if (!message || typeof message !== 'object') { return; }
      switch (message.type) {
        case 'ready':
          post({ type: 'init', rootName: data.rootName, files: data.files, page: null });
          viewState();
          pushAndShow('README.md', undefined, undefined);
          break;
        case 'openFile':
          if (current && current.path === message.path) { if (currentEntry()) { currentEntry().scrollTop = message.scrollTop; } break; }
          pushAndShow(message.path, undefined, message.scrollTop);
          break;
        case 'navigate': {
          const entry = currentEntry();
          if (!entry) { break; }
          const resolved = data.links[entry.path] && data.links[entry.path][message.href];
          const anchorFromHash = message.href.startsWith('#') ? message.href.slice(1) : null;
          if (anchorFromHash !== null) {
            let decoded = anchorFromHash;
            try { decoded = decodeURIComponent(anchorFromHash); } catch (e) {}
            const anchor = findAnchor(anchorFromHash) || findAnchor(decoded);
            if (!anchor) { if (currentEntry()) { currentEntry().scrollTop = message.scrollTop; } notice('info', 'Якорь не найден: #' + decoded); break; }
            if (currentEntry()) { currentEntry().scrollTop = message.scrollTop; }
            history = history.slice(0, index + 1);
            history.push({ path: entry.path, anchor });
            index = history.length - 1;
            showEntry(history[index]);
            break;
          }
          if (!resolved) { notice('info', 'Ссылка обработана хостом: ' + message.href); break; }
          if (resolved.kind === 'document') {
            pushAndShow(resolved.path, resolved.anchor, message.scrollTop);
          } else if (resolved.kind === 'anchor') {
            const anchor = findAnchor(resolved.anchor);
            if (!anchor) { notice('info', 'Якорь не найден: #' + resolved.anchor); break; }
            if (currentEntry()) { currentEntry().scrollTop = message.scrollTop; }
            history = history.slice(0, index + 1);
            history.push({ path: entry.path, anchor });
            index = history.length - 1;
            showEntry(history[index]);
          } else if (resolved.kind === 'external') {
            if (currentEntry()) { currentEntry().scrollTop = message.scrollTop; }
            notice('info', 'Внешняя ссылка: ' + resolved.url + ' (в VS Code откроется в браузере)');
          } else if (resolved.kind === 'file') {
            if (currentEntry()) { currentEntry().scrollTop = message.scrollTop; }
            notice('info', 'Файл откроется в VS Code: ' + resolved.path + (resolved.line ? ':' + resolved.line : ''));
          } else {
            if (currentEntry()) { currentEntry().scrollTop = message.scrollTop; }
            notice('error', 'Не удалось открыть ссылку: ' + (resolved.path || message.href));
          }
          break;
        }
        case 'back': goBack(message.scrollTop); break;
        case 'forward': goForward(message.scrollTop); break;
        case 'scroll': if (currentEntry()) { currentEntry().scrollTop = message.scrollTop; } break;
        case 'openSource': notice('info', 'Исходник: ' + (message.path || (current && current.path))); break;
        case 'refresh': post({ type: 'files', rootName: data.rootName, files: data.files }); break;
        case 'openSettings': notice('info', 'Настройки PlantUML'); break;
        case 'plantUmlRender': {
          try {
            const response = await fetch('/api/plantuml', { method: 'POST', body: message.code });
            const payload = await response.json();
            if (!response.ok) { post({ type: 'plantUmlResult', requestId: message.requestId, error: payload.error || ('HTTP ' + response.status) }); break; }
            post({ type: 'plantUmlResult', requestId: message.requestId, svg: payload.svg, serverHost: payload.serverHost });
          } catch (error) {
            post({ type: 'plantUmlResult', requestId: message.requestId, error: String(error) });
          }
          break;
        }
        default: break;
      }
    }

    handleMessage = onMessage;
  }

  await run();
  const module = document.createElement('script');
  module.type = 'module';
  module.src = '/webview/main.js';
  document.body.append(module);
})();
`;

function harnessHtml() {
  return `<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Repo Viewer harness</title>
  <link rel="stylesheet" href="/webview/main.css">
  <style>${THEME_CSS}</style>
</head>
<body class="vscode-dark">
  <div id="app"></div>
  <script>${HARNESS_SCRIPT}</script>
</body>
</html>`;
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};

function sendFile(res, filePath) {
  fs.readFile(filePath, (error, content) => {
    if (error) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] ?? 'application/octet-stream' });
    res.end(content);
  });
}

function safeJoin(base, relative) {
  const target = path.resolve(base, '.' + relative);
  return target.startsWith(path.resolve(base) + path.sep) ? target : null;
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? '/', `http://127.0.0.1:${port}`);
  if (url.pathname === '/' || url.pathname === '/harness.html') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(harnessHtml());
    return;
  }
  if (url.pathname === '/data.json') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(data));
    return;
  }
  if (url.pathname === '/api/plantuml' && req.method === 'POST') {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      plantUml
        .render(Buffer.concat(chunks).toString('utf8'))
        .then((result) => {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify(result));
        })
        .catch((error) => {
          const message = error instanceof PlantUmlError ? error.message : String(error);
          res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: message }));
        });
    });
    return;
  }
  if (url.pathname.startsWith('/webview/')) {
    const target = safeJoin(path.join(rootDir, 'dist', 'webview'), decodeURIComponent(url.pathname.slice('/webview'.length)));
    if (target) {
      sendFile(res, target);
      return;
    }
  }
  if (url.pathname.startsWith('/demo/')) {
    const target = safeJoin(path.join(rootDir, 'examples', 'demo'), decodeURIComponent(url.pathname.slice('/demo'.length)));
    if (target) {
      sendFile(res, target);
      return;
    }
  }
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Not found');
});

server.listen(port, '127.0.0.1', () => {
  console.log(`[harness] http://127.0.0.1:${port} (PlantUML server: ${plantUmlServer})`);
});
