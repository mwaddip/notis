// `MESH_INTERFACE → The IP certificate` → "No wait on the certificate
// authority holds anything else up." Every ACME request is made
// once, under `ACME_REQUEST_TIMEOUT_MS`; a 429 or 5xx answer refuses
// the attempt with the server's detail and `Retry-After`; a request
// the server never answers rejects at the timeout. acme-client's
// badNonce retry (`src/http.js:302`) still reads a 400.
//
// The cases run the real `acme-client` against a stub ACME server on
// `127.0.0.1:0` — no network and no mock.

import 'reflect-metadata';
import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';

import { acmeSource, AcmeRefusedError } from '../../src/mesh/acme.js';

type NewOrderAnswer = (res: ServerResponse) => void;

interface StubHandle {
  readonly baseUrl: string;
  readonly server: Server;
  readonly state: { newOrderCount: number };
}

function startStub(answers: NewOrderAnswer[]): Promise<StubHandle> {
  const state = { newOrderCount: 0 };
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const nonce = randomBytes(16).toString('base64url');
    res.setHeader('Replay-Nonce', nonce);
    const base = `http://${req.headers.host ?? '127.0.0.1'}`;
    if (req.method === 'GET' && req.url === '/directory') {
      res.setHeader('content-type', 'application/json');
      res.writeHead(200);
      res.end(JSON.stringify({
        newNonce: `${base}/new-nonce`,
        newAccount: `${base}/new-acct`,
        newOrder: `${base}/new-order`,
      }));
      return;
    }
    if (req.method === 'HEAD' && req.url === '/new-nonce') {
      res.writeHead(204);
      res.end();
      return;
    }
    if (req.method === 'POST' && req.url === '/new-acct') {
      req.resume();
      req.once('end', () => {
        res.setHeader('Location', `${base}/accounts/1`);
        res.setHeader('content-type', 'application/json');
        res.writeHead(201);
        res.end(JSON.stringify({ status: 'valid' }));
      });
      return;
    }
    if (req.method === 'POST' && req.url === '/new-order') {
      req.resume();
      req.once('end', () => {
        const idx = state.newOrderCount;
        state.newOrderCount += 1;
        const answer = answers[Math.min(idx, answers.length - 1)];
        if (answer !== undefined) answer(res);
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as AddressInfo;
      resolve({ baseUrl: `http://127.0.0.1:${addr.port}`, server, state });
    });
  });
}

function stopStub(h: StubHandle): Promise<void> {
  return new Promise((resolve) => {
    h.server.closeAllConnections();
    h.server.close(() => resolve());
  });
}

describe('acmeSource — the request refusal', () => {
  const dirs: string[] = [];
  const stubs: StubHandle[] = [];
  afterEach(async () => {
    for (const s of stubs.splice(0)) await stopStub(s);
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  it('a 429 fails the attempt at once with the detail and the Retry-After', async () => {
    const t0 = Date.now();
    const stub = await startStub([
      (res) => {
        res.setHeader('Retry-After', '7200');
        res.setHeader('content-type', 'application/problem+json');
        res.writeHead(429);
        res.end(JSON.stringify({
          type: 'urn:ietf:params:acme:error:rateLimited',
          detail: 'too many certificates',
        }));
      },
    ]);
    stubs.push(stub);
    const stateDir = mkdtempSync(join(tmpdir(), 'net-acme-refusal-'));
    dirs.push(stateDir);
    const src = acmeSource({
      directoryUrl: `${stub.baseUrl}/directory`,
      ip: '127.0.0.1',
      stateDir,
      challengePort: 0,
    });

    const started = Date.now();
    let caught: unknown;
    try {
      await src.obtain();
    } catch (e) {
      caught = e;
    }
    const t1 = Date.now();
    expect(t1 - started, 'rejects within 2 s').toBeLessThan(2000);
    expect(caught, 'rejects as AcmeRefusedError').toBeInstanceOf(AcmeRefusedError);
    const err = caught as AcmeRefusedError;
    expect(err.status).toBe(429);
    expect(err.message).toContain('too many certificates');
    expect(err.retryAtMs, 'retryAtMs within [t0+7200s, t1+7200s]').not.toBeNull();
    expect(err.retryAtMs!).toBeGreaterThanOrEqual(t0 + 7_200_000);
    expect(err.retryAtMs!).toBeLessThanOrEqual(t1 + 7_200_000);
    expect(stub.state.newOrderCount, 'one new-order request seen').toBe(1);
  }, 10_000);

  it('a 503 whose Retry-After is an HTTP date names that instant', async () => {
    const future = new Date(Date.now() + 3 * 60 * 60 * 1000);
    const futureHttp = future.toUTCString();
    const stub = await startStub([
      (res) => {
        res.setHeader('Retry-After', futureHttp);
        res.setHeader('content-type', 'application/problem+json');
        res.writeHead(503);
        res.end(JSON.stringify({
          type: 'urn:ietf:params:acme:error:serverInternal',
          detail: 'try later',
        }));
      },
    ]);
    stubs.push(stub);
    const stateDir = mkdtempSync(join(tmpdir(), 'net-acme-refusal-'));
    dirs.push(stateDir);
    const src = acmeSource({
      directoryUrl: `${stub.baseUrl}/directory`,
      ip: '127.0.0.1',
      stateDir,
      challengePort: 0,
    });

    let caught: unknown;
    try {
      await src.obtain();
    } catch (e) {
      caught = e;
    }
    expect(caught, 'rejects as AcmeRefusedError').toBeInstanceOf(AcmeRefusedError);
    const err = caught as AcmeRefusedError;
    expect(err.status).toBe(503);
    expect(err.retryAtMs, 'retryAtMs names the HTTP-date instant').toBe(Date.parse(futureHttp));
  }, 10_000);

  it('a refusal with no Retry-After carries none', async () => {
    const stub = await startStub([
      (res) => {
        res.setHeader('content-type', 'application/problem+json');
        res.writeHead(503);
        res.end(JSON.stringify({
          type: 'urn:ietf:params:acme:error:serverInternal',
          detail: 'try later',
        }));
      },
    ]);
    stubs.push(stub);
    const stateDir = mkdtempSync(join(tmpdir(), 'net-acme-refusal-'));
    dirs.push(stateDir);
    const src = acmeSource({
      directoryUrl: `${stub.baseUrl}/directory`,
      ip: '127.0.0.1',
      stateDir,
      challengePort: 0,
    });

    let caught: unknown;
    try {
      await src.obtain();
    } catch (e) {
      caught = e;
    }
    expect(caught, 'rejects as AcmeRefusedError').toBeInstanceOf(AcmeRefusedError);
    const err = caught as AcmeRefusedError;
    expect(err.status).toBe(503);
    expect(err.retryAtMs, 'retryAtMs is null').toBeNull();
  }, 10_000);

  it('a request the server never answers fails at the request timeout', async () => {
    const stub = await startStub([
      () => {
        // Hold the response — the test asserts the request times out.
      },
    ]);
    stubs.push(stub);
    const stateDir = mkdtempSync(join(tmpdir(), 'net-acme-refusal-'));
    dirs.push(stateDir);
    const src = acmeSource({
      directoryUrl: `${stub.baseUrl}/directory`,
      ip: '127.0.0.1',
      stateDir,
      challengePort: 0,
      requestTimeoutMs: 300,
    });

    const started = Date.now();
    let caught: unknown;
    try {
      await src.obtain();
    } catch (e) {
      caught = e;
    }
    const elapsed = Date.now() - started;
    expect(elapsed, 'rejects within [300, 3000] ms').toBeGreaterThanOrEqual(300);
    expect(elapsed).toBeLessThanOrEqual(3000);
    expect(caught, 'not an AcmeRefusedError').not.toBeInstanceOf(AcmeRefusedError);
    const err = caught as Error;
    expect(err.message, 'the error names the timeout').toMatch(/300/);
  }, 10_000);

  it('a badNonce answer is still retried', async () => {
    const stub = await startStub([
      (res) => {
        res.setHeader('content-type', 'application/problem+json');
        res.writeHead(400);
        res.end(JSON.stringify({
          type: 'urn:ietf:params:acme:error:badNonce',
          detail: 'bad nonce',
        }));
      },
      (res) => {
        res.setHeader('Retry-After', '3600');
        res.setHeader('content-type', 'application/problem+json');
        res.writeHead(429);
        res.end(JSON.stringify({
          type: 'urn:ietf:params:acme:error:rateLimited',
          detail: 'too many certificates',
        }));
      },
    ]);
    stubs.push(stub);
    const stateDir = mkdtempSync(join(tmpdir(), 'net-acme-refusal-'));
    dirs.push(stateDir);
    const src = acmeSource({
      directoryUrl: `${stub.baseUrl}/directory`,
      ip: '127.0.0.1',
      stateDir,
      challengePort: 0,
    });

    let caught: unknown;
    try {
      await src.obtain();
    } catch (e) {
      caught = e;
    }
    expect(caught, 'rejects as AcmeRefusedError').toBeInstanceOf(AcmeRefusedError);
    expect((caught as AcmeRefusedError).status).toBe(429);
    expect(stub.state.newOrderCount, 'two new-order requests seen').toBe(2);
  }, 10_000);

  it.fails('a refused connection reaches the caller as it came', async () => {
    // Open a port and close it: the connection attempt is refused
    // (ECONNREFUSED). The error must reach the caller as it came — not
    // the TypeError acme-client's unpatched handler would throw on
    // `validateStatus(response)` with no response.
    const probe = createServer();
    await new Promise<void>((resolve) =>
      probe.listen(0, '127.0.0.1', () => resolve()),
    );
    const port = (probe.address() as AddressInfo).port;
    await new Promise<void>((resolve) => probe.close(() => resolve()));

    const stateDir = mkdtempSync(join(tmpdir(), 'net-acme-refusal-'));
    dirs.push(stateDir);
    const src = acmeSource({
      directoryUrl: `http://127.0.0.1:${port}/directory`,
      ip: '127.0.0.1',
      stateDir,
      challengePort: 0,
    });

    let caught: unknown;
    try {
      await src.obtain();
    } catch (e) {
      caught = e;
    }
    expect(caught, 'not a TypeError').not.toBeInstanceOf(TypeError);
    const err = caught as Error;
    expect(err.message, 'the error names the connection refusal').toMatch(
      /ECONNREFUSED/,
    );
  }, 10_000);
});
