import type {
  DiagramDescriptor,
  DiagramEngine,
  PagePayload,
  PlantUmlResultMessage,
} from '../shared/protocol';
import { renderMermaid, type MermaidTheme } from './mermaidRenderer';
import type { VsCodeApi } from './vscodeApi';

type Mode = 'code' | 'image';
type Status = 'idle' | 'rendering' | 'ready' | 'error';

export interface ZoomRequest {
  src: string;
  alt: string;
  engine: DiagramEngine;
}

interface PlantUmlResponse {
  svg: string;
  serverHost: string;
}

interface CardContext {
  mode: Mode;
  theme: () => MermaidTheme;
  requestPlantUml: (code: string) => Promise<PlantUmlResponse>;
  openZoom: (request: ZoomRequest) => void;
  rememberMode: (mode: Mode) => void;
}

const ENGINE_LABEL: Record<DiagramEngine, string> = {
  mermaid: 'Mermaid',
  plantuml: 'PlantUML',
};

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) {
    node.className = className;
  }
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

function fnv1a(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.append(area);
      area.select();
      const copied = document.execCommand('copy');
      area.remove();
      return copied;
    } catch {
      return false;
    }
  }
}

function makeCodeBlock(code: string): HTMLPreElement {
  const pre = element('pre', 'diagram-code');
  const codeElement = element('code');
  codeElement.textContent = code;
  pre.append(codeElement);
  return pre;
}

class DiagramCard {
  readonly root: HTMLElement;
  private readonly body: HTMLElement;
  private readonly codeButton: HTMLButtonElement;
  private readonly imageButton: HTMLButtonElement;
  private readonly serverBadge: HTMLElement;

  private mode: Mode;
  private status: Status = 'idle';
  private visible = false;
  private disposed = false;
  private generation = 0;
  private blobUrl: string | undefined;
  private errorText = '';

  constructor(
    private readonly descriptor: DiagramDescriptor,
    private readonly context: CardContext,
  ) {
    this.mode = context.mode;
    this.root = element('section', 'diagram-card');
    this.root.dataset.engine = descriptor.engine;
    this.root.dataset.diagramId = descriptor.id;
    this.root.setAttribute('aria-label', `Диаграмма ${ENGINE_LABEL[descriptor.engine]}`);

    const header = element('div', 'diagram-card-header');
    const badge = element('span', 'diagram-badge', ENGINE_LABEL[descriptor.engine]);
    this.serverBadge = element('span', 'diagram-server');
    this.serverBadge.hidden = true;

    const spacer = element('span', 'diagram-spacer');
    const toggle = element('div', 'diagram-toggle');
    toggle.setAttribute('role', 'group');
    toggle.setAttribute('aria-label', 'Режим отображения диаграммы');

    this.codeButton = element('button', 'diagram-toggle-button', 'Код');
    this.codeButton.type = 'button';
    this.imageButton = element('button', 'diagram-toggle-button', 'Диаграмма');
    this.imageButton.type = 'button';
    this.codeButton.addEventListener('click', () => this.switchMode('code'));
    this.imageButton.addEventListener('click', () => this.switchMode('image'));
    toggle.append(this.codeButton, this.imageButton);

    header.append(badge, this.serverBadge, spacer, toggle);
    this.body = element('div', 'diagram-body');
    this.root.append(header, this.body);
    this.updateToggle();
    this.renderIdle();
  }

  attach(observer: IntersectionObserver | undefined): void {
    if (observer) {
      observer.observe(this.root);
    } else {
      this.onVisible();
    }
  }

  onVisible(): void {
    this.visible = true;
    if (this.mode === 'image' && this.status === 'idle') {
      this.startRender();
    }
  }

  onThemeChange(): void {
    if (this.disposed || this.descriptor.engine !== 'mermaid') {
      return;
    }
    if (this.status !== 'ready' && this.status !== 'rendering') {
      if (this.status === 'idle' && this.visible && this.mode === 'image') {
        this.startRender();
      }
      return;
    }

    this.generation += 1;
    this.status = 'idle';
    this.revokeBlob();
    if (this.mode === 'image') {
      if (this.visible) {
        this.startRender();
      } else {
        this.renderIdle();
      }
    }
  }

  dispose(): void {
    this.disposed = true;
    this.generation += 1;
    this.revokeBlob();
  }

  private switchMode(mode: Mode): void {
    if (this.mode === mode) {
      return;
    }
    this.mode = mode;
    this.context.rememberMode(mode);
    this.updateToggle();

    if (mode === 'code') {
      this.renderCode();
      return;
    }

    if (this.status === 'ready') {
      this.renderImage();
    } else if (this.status === 'rendering') {
      this.renderLoading();
    } else if (this.status === 'error') {
      this.renderError();
    } else if (this.visible) {
      this.startRender();
    } else {
      this.renderIdle();
    }
  }

  private updateToggle(): void {
    const codeSelected = this.mode === 'code';
    this.codeButton.setAttribute('aria-pressed', String(codeSelected));
    this.imageButton.setAttribute('aria-pressed', String(!codeSelected));
    this.codeButton.classList.toggle('is-active', codeSelected);
    this.imageButton.classList.toggle('is-active', !codeSelected);
  }

  private startRender(): void {
    if (this.disposed || this.status === 'rendering') {
      return;
    }

    this.generation += 1;
    const generation = this.generation;
    this.status = 'rendering';
    this.errorText = '';
    if (this.mode === 'image') {
      this.renderLoading();
    }

    const succeed = (svg: string, serverHost?: string): void => {
      if (this.disposed || generation !== this.generation) {
        return;
      }
      this.setReady(svg, serverHost);
    };
    const fail = (error: unknown): void => {
      if (this.disposed || generation !== this.generation) {
        return;
      }
      this.status = 'error';
      this.errorText = error instanceof Error && error.message ? error.message : String(error);
      if (this.mode === 'image') {
        this.renderError();
      }
    };

    if (this.descriptor.engine === 'mermaid') {
      renderMermaid(this.descriptor.code, this.context.theme()).then(succeed, fail);
    } else {
      this.context.requestPlantUml(this.descriptor.code).then(
        (response) => succeed(response.svg, response.serverHost),
        fail,
      );
    }
  }

  private setReady(svg: string, serverHost?: string): void {
    this.revokeBlob();
    this.blobUrl = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
    this.status = 'ready';
    if (serverHost) {
      this.serverBadge.textContent = serverHost;
      this.serverBadge.title = `Диаграмма отрендерена сервером ${serverHost}`;
      this.serverBadge.hidden = false;
    }
    if (this.mode === 'image') {
      this.renderImage();
    } else {
      this.renderCode();
    }
  }

  private revokeBlob(): void {
    if (this.blobUrl) {
      URL.revokeObjectURL(this.blobUrl);
      this.blobUrl = undefined;
    }
  }

  private renderIdle(): void {
    const placeholder = element('div', 'diagram-placeholder');
    placeholder.append(element('span', 'diagram-placeholder-icon', '▧'));
    placeholder.append(element('span', undefined, 'Диаграмма отрисуется при прокрутке'));
    this.body.replaceChildren(placeholder);
  }

  private renderLoading(): void {
    const placeholder = element('div', 'diagram-placeholder');

    const spinner = element('span', 'diagram-spinner');
    spinner.setAttribute('aria-hidden', 'true');
    placeholder.append(spinner);
    placeholder.append(
      element(
        'span',
        undefined,
        this.descriptor.engine === 'plantuml' ? 'Рендерим через сервер PlantUML…' : 'Рендерим Mermaid…',
      ),
    );
    this.body.replaceChildren(placeholder);
  }

  private renderCode(): void {
    const wrap = element('div', 'diagram-code-wrap');
    const bar = element('div', 'diagram-code-bar');
    bar.append(element('span', 'diagram-code-label', 'Исходник'));

    const copyButton = element('button', 'diagram-copy-button', 'Копировать');
    copyButton.type = 'button';
    copyButton.addEventListener('click', () => {
      void copyText(this.descriptor.code).then((copied) => {
        copyButton.textContent = copied ? 'Скопировано' : 'Не удалось скопировать';
        window.setTimeout(() => {
          copyButton.textContent = 'Копировать';
        }, 1600);
      });
    });
    bar.append(copyButton);
    wrap.append(bar, makeCodeBlock(this.descriptor.code));
    this.body.replaceChildren(wrap);
  }

  private renderImage(): void {
    if (!this.blobUrl) {
      this.renderIdle();
      return;
    }

    const button = element('button', 'diagram-image-button');
    button.type = 'button';
    button.title = 'Открыть диаграмму крупнее';
    button.setAttribute('aria-label', `Увеличить диаграмму ${ENGINE_LABEL[this.descriptor.engine]}`);

    const image = element('img', 'diagram-image');
    image.src = this.blobUrl;
    image.alt = `Диаграмма ${ENGINE_LABEL[this.descriptor.engine]}`;
    image.draggable = false;
    button.append(image);

    const url = this.blobUrl;
    button.addEventListener('click', () => {
      this.context.openZoom({
        src: url,
        alt: `Диаграмма ${ENGINE_LABEL[this.descriptor.engine]}`,
        engine: this.descriptor.engine,
      });
    });

    this.body.replaceChildren(button);
  }

  private renderError(): void {
    const panel = element('div', 'diagram-error');
    panel.setAttribute('role', 'alert');

    const title = element('div', 'diagram-error-title', 'Не удалось показать диаграмму');
    const message = element('div', 'diagram-error-message', this.errorText);
    const actions = element('div', 'diagram-error-actions');

    const retry = element('button', 'diagram-retry-button', 'Повторить');
    retry.type = 'button';
    retry.addEventListener('click', () => {
      this.status = 'idle';
      this.startRender();
    });

    const openCode = element('button', 'diagram-secondary-button', 'Открыть исходник');
    openCode.type = 'button';
    openCode.addEventListener('click', () => this.switchMode('code'));
    actions.append(retry, openCode);

    const details = element('details', 'diagram-error-source');
    details.open = true;
    const summary = element('summary', undefined, 'Исходник диаграммы');
    details.append(summary, makeCodeBlock(this.descriptor.code));

    panel.append(title, message, actions, details);
    this.body.replaceChildren(panel);
  }
}

export class DiagramManager {
  private readonly modes = new Map<string, Mode>();
  private readonly pending = new Map<
    number,
    { resolve: (message: PlantUmlResultMessage) => void; reject: (error: Error) => void }
  >();
  private cards: DiagramCard[] = [];
  private observer: IntersectionObserver | undefined;
  private nextRequestId = 1;

  constructor(
    private readonly api: VsCodeApi,
    private readonly scrollRoot: HTMLElement,
    private readonly getTheme: () => MermaidTheme,
    private readonly openZoom: (request: ZoomRequest) => void,
  ) {}

  hydrate(container: HTMLElement, page: PagePayload): void {
    this.disposePage();

    const descriptors = new Map(page.diagrams.map((descriptor) => [descriptor.id, descriptor]));
    const slots = Array.from(container.querySelectorAll<HTMLElement>('.diagram-slot'));

    if (typeof IntersectionObserver !== 'undefined') {
      this.observer = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (!entry.isIntersecting) {
              continue;
            }
            const card = this.cards.find((candidate) => candidate.root === entry.target);
            this.observer?.unobserve(entry.target);
            card?.onVisible();
          }
        },
        { root: this.scrollRoot, rootMargin: '400px 0px', threshold: 0.01 },
      );
    }

    for (const slot of slots) {
      const descriptor = descriptors.get(slot.dataset.diagramId ?? '');
      if (!descriptor) {
        slot.remove();
        continue;
      }
      const modeKey = `${page.path}#${descriptor.id}:${fnv1a(descriptor.code)}`;
      const card = new DiagramCard(descriptor, {
        mode: this.modes.get(modeKey) ?? 'image',
        theme: this.getTheme,
        requestPlantUml: (code) => this.requestPlantUml(code),
        openZoom: this.openZoom,
        rememberMode: (mode) => this.modes.set(modeKey, mode),
      });
      this.cards.push(card);
      slot.replaceWith(card.root);
      card.attach(this.observer);
    }
  }

  disposePage(): void {
    this.observer?.disconnect();
    this.observer = undefined;
    for (const card of this.cards) {
      card.dispose();
    }
    this.cards = [];
  }

  onThemeChange(): void {
    for (const card of this.cards) {
      card.onThemeChange();
    }
  }

  resolvePlantUml(message: PlantUmlResultMessage): void {
    const entry = this.pending.get(message.requestId);
    if (!entry) {
      return;
    }
    this.pending.delete(message.requestId);
    entry.resolve(message);
  }

  private requestPlantUml(code: string): Promise<PlantUmlResponse> {
    const requestId = this.nextRequestId;
    this.nextRequestId += 1;

    return new Promise<PlantUmlResponse>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        if (this.pending.delete(requestId)) {
          reject(new Error('Сервер PlantUML не ответил вовремя. Попробуйте повторить.'));
        }
      }, 25_000);

      this.pending.set(requestId, {
        resolve: (message) => {
          window.clearTimeout(timer);
          if (message.error !== undefined) {
            reject(new Error(message.error));
          } else if (message.svg !== undefined) {
            resolve({ svg: message.svg, serverHost: message.serverHost ?? '' });
          } else {
            reject(new Error('Сервер PlantUML вернул пустой ответ.'));
          }
        },
        reject: (error) => {
          window.clearTimeout(timer);
          reject(error);
        },
      });
      this.api.postMessage({ type: 'plantUmlRender', requestId, code });
    });
  }
}
