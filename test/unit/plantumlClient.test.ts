import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import {
  PlantUmlClient,
  PlantUmlError,
  normalizeServerUrl,
  type PlantUmlClientOptions,
} from '../../src/diagrams/plantumlClient';

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>';

interface CapturedRequest {
  method: string | undefined;
  url: string | undefined;
  headers: http.IncomingHttpHeaders;
  body: string;
}

interface TestServer {
  baseUrl: string;
  requests: CapturedRequest[];
  close: () => Promise<void>;
}

const servers: TestServer[] = [];

async function startServer(
  handler: (request: CapturedRequest, response: http.ServerResponse) => void,
): Promise<TestServer> {
  const requests: CapturedRequest[] = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const captured: CapturedRequest = {
        method: req.method,
        url: req.url,
        headers: req.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      };
      requests.push(captured);
      handler(captured, res);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const testServer: TestServer = {
    baseUrl: `http://127.0.0.1:${port}/plantuml`,
    requests,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
  servers.push(testServer);
  return testServer;
}

function makeClient(baseUrl: string, options: PlantUmlClientOptions = {}): PlantUmlClient {
  return new PlantUmlClient(() => baseUrl, options);
}

function svgResponse(res: http.ServerResponse): void {
  res.writeHead(200, { 'Content-Type': 'image/svg+xml; charset=utf-8' });
  res.end(SVG);
}

async function expectPlantUmlError(promise: Promise<unknown>, code: string, message?: RegExp): Promise<void> {
  try {
    await promise;
    expect.unreachable('expected PlantUmlError');
  } catch (error) {
    expect(error).toBeInstanceOf(PlantUmlError);
    expect((error as PlantUmlError).code).toBe(code);
    if (message) {
      expect((error as PlantUmlError).message).toMatch(message);
    }
  }
}

afterEach(async () => {
  while (servers.length > 0) {
    await servers.pop()?.close();
  }
});

describe('normalizeServerUrl', () => {
  it('normalizes valid HTTPS and loopback HTTP URLs', () => {
    expect(normalizeServerUrl('https://www.plantuml.com/plantuml/')).toBe('https://www.plantuml.com/plantuml');
    expect(normalizeServerUrl(' https://plantuml.example.com ')).toBe('https://plantuml.example.com');
    expect(normalizeServerUrl('http://localhost:8080/plantuml/')).toBe('http://localhost:8080/plantuml');
    expect(normalizeServerUrl('http://127.0.0.1:8080')).toBe('http://127.0.0.1:8080');
  });

  it('rejects disabled, insecure and malformed URLs', async () => {
    await expectPlantUmlError(Promise.resolve().then(() => normalizeServerUrl('')), 'disabled');
    await expectPlantUmlError(Promise.resolve().then(() => normalizeServerUrl('ftp://example.com')), 'insecure-server');
    await expectPlantUmlError(Promise.resolve().then(() => normalizeServerUrl('http://plantuml.example.com')), 'insecure-server');
    await expectPlantUmlError(Promise.resolve().then(() => normalizeServerUrl('https://user:pass@example.com')), 'invalid-server');
    await expectPlantUmlError(Promise.resolve().then(() => normalizeServerUrl('https://example.com/?x=1')), 'invalid-server');
    await expectPlantUmlError(Promise.resolve().then(() => normalizeServerUrl('not a url')), 'invalid-server');
  });
});

describe('PlantUmlClient', () => {
  it('POSTs the wrapped diagram to <server>/svg and caches successful results', async () => {
    const server = await startServer((_request, response) => svgResponse(response));
    const client = makeClient(server.baseUrl);

    const first = await client.render('Alice -> Bob: hello');
    const second = await client.render('Alice -> Bob: hello');

    expect(first).toEqual({ svg: SVG, serverHost: `127.0.0.1:${new URL(server.baseUrl).port}` });
    expect(second).toEqual(first);
    expect(server.requests).toHaveLength(1);

    const request = server.requests[0];
    expect(request.method).toBe('POST');
    expect(request.url).toBe('/plantuml/svg');
    expect(request.headers['content-type']).toBe('text/plain; charset=utf-8');
    expect(request.body).toBe('@startuml\nAlice -> Bob: hello\n@enduml');
    expect(request.body).not.toContain('include');
  });

  it('does not double-wrap documents that already have @startuml', async () => {
    const server = await startServer((_request, response) => svgResponse(response));
    const client = makeClient(server.baseUrl);

    await client.render('@startuml\nA -> B\n@enduml');

    expect(server.requests[0].body).toBe('@startuml\nA -> B\n@enduml');
  });

  it('rejects unsafe preprocessor directives before any request', async () => {
    const server = await startServer((_request, response) => svgResponse(response));
    const client = makeClient(server.baseUrl);

    await expectPlantUmlError(client.render('!include /etc/passwd\nA -> B'), 'source', /!include/);
    await expectPlantUmlError(client.render('!$x = %getenv("HOME")'), 'source', /%getenv/);
    expect(server.requests).toHaveLength(0);
  });

  it('reports disabled server without throwing synchronously', async () => {
    const client = makeClient('');
    await expectPlantUmlError(client.render('A -> B'), 'disabled');
  });

  it('surfaces HTTP errors with a short text detail and does not cache failures', async () => {
    let calls = 0;
    const server = await startServer((_request, response) => {
      calls += 1;
      response.writeHead(500, { 'Content-Type': 'text/plain' });
      response.end('syntax error near line 2');
    });
    const client = makeClient(server.baseUrl);

    await expectPlantUmlError(client.render('A -> B'), 'http', /HTTP 500.*syntax error near line 2/);
    await expectPlantUmlError(client.render('A -> B'), 'http', /HTTP 500/);
    expect(calls).toBe(2);
  });

  it('maps 429 to a rate-limit error', async () => {
    const server = await startServer((_request, response) => {
      response.writeHead(429, { 'Retry-After': '10' });
      response.end('slow down');
    });
    const client = makeClient(server.baseUrl);
    await expectPlantUmlError(client.render('A -> B'), 'rate-limit', /429/);
  });

  it('follows a same-origin 302, rewriting the public /uml/ viewer redirect to /svg/', async () => {
    const server = await startServer((request, response) => {
      if (request.method === 'POST') {
        response.writeHead(302, { Location: '/plantuml/uml/encoded-diagram' });
        response.end();
        return;
      }
      if (request.method === 'GET' && request.url === '/plantuml/svg/encoded-diagram') {
        svgResponse(response);
        return;
      }
      response.writeHead(404);
      response.end();
    });
    const client = makeClient(server.baseUrl);

    await expect(client.render('A -> B')).resolves.toEqual({
      svg: SVG,
      serverHost: `127.0.0.1:${new URL(server.baseUrl).port}`,
    });

    expect(server.requests).toHaveLength(2);
    expect(server.requests[0]).toMatchObject({ method: 'POST', url: '/plantuml/svg' });
    expect(server.requests[0].body).toContain('A -> B');
    expect(server.requests[1]).toMatchObject({ method: 'GET', url: '/plantuml/svg/encoded-diagram', body: '' });
    expect(server.requests[1].headers.accept).toBe('image/svg+xml');
  });

  it('rejects redirects to another origin and does not resend the source there', async () => {
    const server = await startServer((_request, response) => {
      response.writeHead(302, { Location: 'https://evil.example.com/svg' });
      response.end();
    });
    const client = makeClient(server.baseUrl);
    await expectPlantUmlError(client.render('A -> B'), 'redirect', /другой адрес/);
    expect(server.requests).toHaveLength(1);
  });

  it('rejects 307/308 redirects instead of resending the POST body', async () => {
    const server = await startServer((_request, response) => {
      response.writeHead(307, { Location: '/plantuml/svg-2' });
      response.end();
    });
    const client = makeClient(server.baseUrl);
    await expectPlantUmlError(client.render('A -> B'), 'redirect');
    expect(server.requests).toHaveLength(1);
  });

  it('stops after too many same-origin redirects', async () => {
    const server = await startServer((request, response) => {
      const path = request.url ?? '';
      const next = path.endsWith('/1') ? '/plantuml/2' : path.endsWith('/2') ? '/plantuml/3' : path.endsWith('/3') ? '/plantuml/4' : '/plantuml/1';
      response.writeHead(302, { Location: next });
      response.end();
    });
    const client = makeClient(server.baseUrl);
    await expectPlantUmlError(client.render('A -> B'), 'redirect', /редиректов/);
    expect(server.requests.length).toBeLessThanOrEqual(4);
  });

  it('validates the response content type and SVG shape', async () => {
    const wrongType = await startServer((_request, response) => {
      response.writeHead(200, { 'Content-Type': 'text/html' });
      response.end('<html></html>');
    });
    await expectPlantUmlError(makeClient(wrongType.baseUrl).render('A -> B'), 'content-type');

    const notSvg = await startServer((_request, response) => {
      response.writeHead(200, { 'Content-Type': 'image/svg+xml' });
      response.end('not really svg');
    });
    await expectPlantUmlError(makeClient(notSvg.baseUrl).render('A -> B'), 'invalid-svg');
  });

  it('times out a hanging server', async () => {
    const server = await startServer(() => {
      // Intentionally never respond.
    });
    const client = makeClient(server.baseUrl, { timeoutMs: 60 });
    await expectPlantUmlError(client.render('A -> B'), 'timeout', /не ответил/);
  });

  it('rejects oversized responses', async () => {
    const server = await startServer((_request, response) => {
      response.writeHead(200, { 'Content-Type': 'image/svg+xml' });
      response.end(`<svg>${'x'.repeat(2000)}</svg>`);
    });
    const client = makeClient(server.baseUrl, { maxResponseBytes: 100 });
    await expectPlantUmlError(client.render('A -> B'), 'too-large');
  });

  it('limits concurrent requests', async () => {
    let active = 0;
    let peak = 0;
    const server = await startServer((_request, response) => {
      active += 1;
      peak = Math.max(peak, active);
      setTimeout(() => {
        active -= 1;
        svgResponse(response);
      }, 30);
    });
    const client = makeClient(server.baseUrl, { concurrency: 2 });

    await Promise.all(['A -> B 1', 'A -> B 2', 'A -> B 3', 'A -> B 4'].map((code) => client.render(code)));

    expect(peak).toBe(2);
    expect(server.requests).toHaveLength(4);
  });

  it('does not reuse a cached result after the server URL changes', async () => {
    const first = await startServer((_request, response) => svgResponse(response));
    const second = await startServer((_request, response) => {
      response.writeHead(200, { 'Content-Type': 'image/svg+xml' });
      response.end(`<svg><text>second</text></svg>`);
    });
    let current = first.baseUrl;
    const client = new PlantUmlClient(() => current);

    await client.render('A -> B');
    current = second.baseUrl;
    const result = await client.render('A -> B');

    expect(first.requests).toHaveLength(1);
    expect(second.requests).toHaveLength(1);
    expect(result.svg).toContain('second');
    expect(result.serverHost).not.toBe(`127.0.0.1:${new URL(first.baseUrl).port}`);
  });
});
