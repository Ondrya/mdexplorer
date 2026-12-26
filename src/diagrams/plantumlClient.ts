import { createHash } from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import { PlantUmlSourceError, toPlantUmlDocument, validatePlantUmlSource } from './guard';
import { encodePlantUml, isPublicPlantUmlHost } from './plantumlEncoding';

export interface PlantUmlResult {
  svg: string;
  serverHost: string;
}

export type PlantUmlErrorCode =
  | 'disabled'
  | 'invalid-server'
  | 'insecure-server'
  | 'source'
  | 'http'
  | 'rate-limit'
  | 'redirect'
  | 'content-type'
  | 'invalid-svg'
  | 'too-large'
  | 'timeout'
  | 'network';

export class PlantUmlError extends Error {
  constructor(
    public readonly code: PlantUmlErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'PlantUmlError';
  }
}

export interface PlantUmlClientOptions {
  timeoutMs?: number;
  maxResponseBytes?: number;
  maxCacheEntries?: number;
  concurrency?: number;
}

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_RESPONSE_BYTES = 5 * 1024 * 1024;
const DEFAULT_MAX_CACHE_ENTRIES = 50;
const DEFAULT_CONCURRENCY = 2;

function isLoopbackHost(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1' || hostname === '[::1]';
}

/** Validates and normalizes the configured PlantUML server base URL. */
export function normalizeServerUrl(rawValue: string): string {
  const trimmed = rawValue.trim();
  if (trimmed === '') {
    throw new PlantUmlError('disabled', 'Рендер PlantUML отключён. Укажите сервер в настройке mdexplorer.plantuml.serverUrl.');
  }

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new PlantUmlError('invalid-server', `Некорректный адрес сервера PlantUML: ${trimmed}`);
  }

  if (url.username || url.password) {
    throw new PlantUmlError('invalid-server', 'Адрес сервера PlantUML не должен содержать логин или пароль.');
  }
  if (url.search || url.hash) {
    throw new PlantUmlError('invalid-server', 'Адрес сервера PlantUML не должен содержать query-параметры или якорь.');
  }
  if (url.protocol === 'http:') {
    if (!isLoopbackHost(url.hostname.toLowerCase())) {
      throw new PlantUmlError('insecure-server', 'PlantUML-сервер должен использовать HTTPS. HTTP разрешён только для localhost.');
    }
  } else if (url.protocol !== 'https:') {
    throw new PlantUmlError('insecure-server', 'PlantUML-сервер должен использовать HTTPS.');
  }

  const pathname = url.pathname.replace(/\/+$/, '');
  return `${url.origin}${pathname === '/' ? '' : pathname}`;
}

function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function truncateDetail(text: string): string {
  const compact = text.replace(/\s+/g, ' ').trim();
  return compact.length > 200 ? `${compact.slice(0, 200)}…` : compact;
}

const MAX_REDIRECTS = 3;

/**
 * Sends a PlantUML request and returns SVG. A document is POSTed as the raw request body;
 * without one the endpoint is fetched with GET (the public plantuml.com endpoint uses an
 * encoded GET path). Same-origin 301/302/303 redirects are followed with GET up to three
 * times. Cross-origin redirects are never followed, so the source cannot be forwarded to a
 * third-party host.
 */
function requestForSvg(
  endpoint: string,
  document: string | undefined,
  timeoutMs: number,
  maxResponseBytes: number,
  redirectsLeft = MAX_REDIRECTS,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = new URL(endpoint);
    const transport = url.protocol === 'https:' ? https : http;
    const isPost = document !== undefined;
    const body = isPost ? Buffer.from(document, 'utf8') : undefined;
    const headers: http.OutgoingHttpHeaders = {
      Accept: 'image/svg+xml',
      'User-Agent': 'mdexplorer',
    };
    if (body) {
      headers['Content-Type'] = 'text/plain; charset=utf-8';
      headers['Content-Length'] = String(body.length);
    }
    let settled = false;

    const finishError = (error: PlantUmlError): void => {
      if (settled) {
        return;
      }
      settled = true;
      reject(error);
    };
    const finishOk = (svg: string): void => {
      if (settled) {
        return;
      }
      settled = true;
      resolve(svg);
    };

    const request = transport.request(
      url,
      {
        method: isPost ? 'POST' : 'GET',
        agent: false,
        headers,
      },
      (response) => {
        const status = response.statusCode ?? 0;
        if (status >= 300 && status < 400) {
          response.resume();
          if (status !== 301 && status !== 302 && status !== 303) {
            finishError(new PlantUmlError('redirect', 'Сервер PlantUML вернул неподдерживаемый редирект. Укажите конечный адрес сервера в настройках.'));
            return;
          }
          const location = response.headers.location;
          if (!location || Array.isArray(location)) {
            finishError(new PlantUmlError('redirect', 'Сервер PlantUML вернул редирект без адреса.'));
            return;
          }
          let target: URL;
          try {
            target = new URL(location, url);
          } catch {
            finishError(new PlantUmlError('redirect', 'Сервер PlantUML вернул некорректный адрес редиректа.'));
            return;
          }
          if (target.origin !== url.origin || target.username || target.password) {
            finishError(
              new PlantUmlError('redirect', 'Сервер PlantUML перенаправил запрос на другой адрес. Укажите конечный адрес сервера в настройках.')
            );
            return;
          }
          if (redirectsLeft <= 0) {
            finishError(new PlantUmlError('redirect', 'Сервер PlantUML вернул слишком много редиректов.'));
            return;
          }
          if (isPost && target.pathname.includes('/uml/')) {
            // The public server redirects POST /svg to the HTML diagram viewer at /uml/<encoded>;
            // the same encoded diagram is available as SVG at /svg/<encoded>.
            target.pathname = target.pathname.replace('/uml/', '/svg/');
          }
          requestForSvg(target.toString(), undefined, timeoutMs, maxResponseBytes, redirectsLeft - 1).then(finishOk, finishError);
          return;
        }

        const contentType = String(response.headers['content-type'] ?? '').toLowerCase();
        const chunks: Buffer[] = [];
        let size = 0;

        response.on('data', (chunk: Buffer) => {
          if (settled) {
            return;
          }
          size += chunk.length;
          if (size > maxResponseBytes) {
            response.destroy();
            finishError(new PlantUmlError('too-large', 'Ответ сервера PlantUML превысил допустимый размер (5 МБ).'));
            return;
          }
          chunks.push(chunk);
        });

        response.on('end', () => {
          if (settled) {
            return;
          }
          const payload = Buffer.concat(chunks);
          if (status < 200 || status >= 300) {
            if (status === 429) {
              finishError(new PlantUmlError('rate-limit', 'Сервер PlantUML ограничил частоту запросов (HTTP 429). Попробуйте позже.'));
              return;
            }
            const rawDetail = payload.toString('utf8');
            const detail = contentType.startsWith('text/') && !rawDetail.includes('<') ? truncateDetail(rawDetail) : '';
            finishError(
              new PlantUmlError('http', `Сервер PlantUML вернул HTTP ${status}.${detail ? ` ${detail}` : ''} Проверьте синтаксис диаграммы.`),
            );
            return;
          }

          if (!contentType.startsWith('image/svg+xml')) {
            finishError(new PlantUmlError('content-type', `Сервер PlantUML вернул неожиданный тип ответа: ${contentType || 'без Content-Type'}.`));
            return;
          }

          const svg = payload.toString('utf8');
          if (!/<svg[\s>]/i.test(svg)) {
            finishError(new PlantUmlError('invalid-svg', 'Сервер PlantUML вернул ответ, который не является SVG.'));
            return;
          }
          finishOk(svg);
        });

        response.on('error', () => {
          finishError(new PlantUmlError('network', 'Не удалось дочитать ответ сервера PlantUML.'));
        });
      },
    );

    request.setTimeout(timeoutMs, () => {
      request.destroy(new PlantUmlError('timeout', `Сервер PlantUML не ответил за ${Math.round(timeoutMs / 1000)} с.`));
    });

    request.on('error', (error: Error) => {
      if (error instanceof PlantUmlError) {
        finishError(error);
      } else {
        finishError(new PlantUmlError('network', `Не удалось подключиться к серверу PlantUML: ${error.message}`));
      }
    });

    request.end(body);
  });
}

/**
 * Renders PlantUML through a configured HTTP(S) server. Successful results are cached by
 * server URL and document text; failures are never cached so the retry button can work.
 */
export class PlantUmlClient {
  private readonly timeoutMs: number;
  private readonly maxResponseBytes: number;
  private readonly maxCacheEntries: number;
  private readonly concurrency: number;
  private readonly cache = new Map<string, PlantUmlResult>();
  private readonly pending: Array<() => void> = [];
  private active = 0;

  constructor(
    private readonly getServerUrl: () => string,
    options: PlantUmlClientOptions = {},
  ) {
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.maxResponseBytes = options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
    this.maxCacheEntries = options.maxCacheEntries ?? DEFAULT_MAX_CACHE_ENTRIES;
    this.concurrency = options.concurrency ?? DEFAULT_CONCURRENCY;
  }

  async render(code: string): Promise<PlantUmlResult> {
    const serverUrl = normalizeServerUrl(this.getServerUrl());
    try {
      validatePlantUmlSource(code);
    } catch (error) {
      if (error instanceof PlantUmlSourceError) {
        throw new PlantUmlError('source', error.message);
      }
      throw error;
    }

    const document = toPlantUmlDocument(code);
    const cacheKey = `${serverUrl}\0${sha256(document)}`;
    const cached = this.cache.get(cacheKey);
    if (cached) {
      this.cache.delete(cacheKey);
      this.cache.set(cacheKey, cached);
      return cached;
    }

    return this.schedule(async () => {
      const existing = this.cache.get(cacheKey);
      if (existing) {
        return existing;
      }
      const server = new URL(serverUrl);
      const svg = isPublicPlantUmlHost(server.hostname)
        ? await requestForSvg(`${serverUrl}/svg/${encodePlantUml(document)}`, undefined, this.timeoutMs, this.maxResponseBytes)
        : await requestForSvg(`${serverUrl}/svg`, document, this.timeoutMs, this.maxResponseBytes);
      const result: PlantUmlResult = { svg, serverHost: server.host };
      this.remember(cacheKey, result);
      return result;
    });
  }

  private remember(key: string, result: PlantUmlResult): void {
    this.cache.set(key, result);
    while (this.cache.size > this.maxCacheEntries) {
      const oldest = this.cache.keys().next().value;
      if (oldest === undefined) {
        break;
      }
      this.cache.delete(oldest);
    }
  }

  private schedule<T>(task: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const run = (): void => {
        this.active += 1;
        task()
          .then(resolve, reject)
          .finally(() => {
            this.active -= 1;
            this.pump();
          });
      };
      this.pending.push(run);
      this.pump();
    });
  }

  private pump(): void {
    while (this.active < this.concurrency && this.pending.length > 0) {
      const next = this.pending.shift();
      next?.();
    }
  }
}
