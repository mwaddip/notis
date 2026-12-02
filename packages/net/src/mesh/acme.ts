// MESH_INTERFACE → The IP certificate — a public node that opts in to
// the secure WebSocket fallback obtains a certificate for its own bare
// IP over ACME (`http-01`, port 80 of the IP) and renews it at half
// the lifetime. `renewAtMs` and `renewalStep` are pure; `acmeSource`
// is node-only — it reads and writes files under `<stateDir>/acme/`
// mode 0600 (`MESH_INTERFACE → Place in the workspace`).

import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { X509Certificate, randomBytes } from 'node:crypto';
import acme from 'acme-client';
import { ACME_REQUEST_TIMEOUT_MS, CERT_RETRY_MS } from './constants.js';

export interface IpCertificate {
  readonly certPem: string;
  readonly keyPem: string;
  readonly notBefore: number;
  readonly notAfter: number;
}

export interface CertificateSource {
  current(): Promise<IpCertificate | null>;
  obtain(): Promise<IpCertificate>;
}

export type RenewalStep =
  | { readonly act: 'serve'; readonly nextCheckMs: number }
  | { readonly act: 'renew' }
  | { readonly act: 'stop-wss' };

/**
 * `MESH_INTERFACE → The IP certificate` → "No wait on the certificate
 * authority holds anything else up". The authority's refusal carries
 * its status, the problem detail from the body and the epoch ms its
 * `Retry-After` names (seconds added to the time the response
 * arrived, or an HTTP date parsed), or `null` when the header is
 * absent or does not parse.
 */
export class AcmeRefusedError extends Error {
  readonly status: number;
  readonly retryAtMs: number | null;
  constructor(status: number, detail: string, retryAtMs: number | null) {
    super(`HTTP ${status}: ${detail}`);
    this.name = 'AcmeRefusedError';
    this.status = status;
    this.retryAtMs = retryAtMs;
  }
}

/**
 * `MESH_INTERFACE → The IP certificate` → "No wait on the certificate
 * authority holds anything else up". The authority's `Retry-After`
 * header read as an epoch ms instant: a non-negative integer seconds
 * from the time the response arrived, or an HTTP-date parsed;
 * anything else answers `null`.
 */
function parseRetryAfter(header: string | undefined, receiptMs: number): number | null {
  if (header === undefined) return null;
  const trimmed = header.trim();
  if (trimmed === '') return null;
  if (/^\d+$/.test(trimmed)) {
    const seconds = Number(trimmed);
    if (Number.isFinite(seconds) && seconds >= 0) {
      return receiptMs + seconds * 1000;
    }
    return null;
  }
  const date = Date.parse(trimmed);
  if (Number.isFinite(date)) return date;
  return null;
}

/**
 * The problem detail read off an ACME error body — the string
 * `detail` field by RFC 7807, or the whole body as JSON otherwise.
 */
function problemDetail(data: unknown): string {
  if (data === null || data === undefined) return '';
  if (typeof data === 'string') return data;
  if (typeof data === 'object') {
    const d = data as { detail?: unknown; error?: { detail?: unknown } };
    if (typeof d.detail === 'string') return d.detail;
    const inner = d.error;
    if (inner !== null && typeof inner === 'object') {
      const e = inner as { detail?: unknown };
      if (typeof e.detail === 'string') return e.detail;
    }
    try {
      return JSON.stringify(data);
    } catch {
      return '';
    }
  }
  return String(data);
}

/**
 * `MESH_INTERFACE → The IP certificate` → "No wait on the certificate
 * authority holds anything else up". One response interceptor is
 * installed ahead of acme-client's own on the module-wide axios
 * instance: it throws `AcmeRefusedError` for a 429 or a 5xx, and a
 * plain `Error` naming the request timeout when the request
 * completes with no response. Every other status reaches acme-client
 * as before, so the 400 `badNonce` retry runs. acme-client's own
 * retry is turned off beside the interceptor so a refusal never
 * compounds.
 */
interface AcmeAxiosDefaults {
  acmeSettings: { retryMaxAttempts: number };
  timeout: number;
}
interface AcmeAxiosInterceptorHandler {
  fulfilled: null;
  rejected: (e: unknown) => unknown;
  synchronous: false;
  runWhen: null;
}
interface AcmeAxios {
  defaults: AcmeAxiosDefaults;
  interceptors: { response: { handlers: AcmeAxiosInterceptorHandler[] } };
}

let interceptorInstalled = false;

function installInterceptor(): void {
  if (interceptorInstalled) return;
  interceptorInstalled = true;
  const axiosInstance = acme.axios as unknown as AcmeAxios;
  axiosInstance.defaults.acmeSettings.retryMaxAttempts = 0;
  axiosInstance.interceptors.response.handlers.unshift({
    fulfilled: null,
    rejected: (error: unknown): unknown => {
      const err = error as {
        response?: { status: number; data: unknown; headers: Record<string, string | undefined> };
        code?: string;
        message?: string;
      };
      const response = err.response;
      if (response === undefined) {
        if (err.code === 'ECONNABORTED' || err.code === 'ERR_CANCELED') {
          const timeout = axiosInstance.defaults.timeout;
          throw new Error(
            `ACME request timed out after ${timeout} ms: ${err.message ?? ''}`,
          );
        }
        throw error;
      }
      const status = response.status;
      if (status === 429 || (status >= 500 && status <= 599)) {
        const receiptMs = Date.now();
        const retryHeader = response.headers?.['retry-after'];
        throw new AcmeRefusedError(
          status,
          problemDetail(response.data),
          parseRetryAfter(retryHeader, receiptMs),
        );
      }
      throw error;
    },
    synchronous: false,
    runWhen: null,
  });
}

/**
 * `MESH_INTERFACE → The IP certificate` — "renews it at half its
 * lifetime, `notBefore + (notAfter − notBefore) / 2`".
 */
export function renewAtMs(
  c: Pick<IpCertificate, 'notBefore' | 'notAfter'>,
): number {
  return c.notBefore + (c.notAfter - c.notBefore) / 2;
}

/**
 * `MESH_INTERFACE → The IP certificate` — the renewal timer's state
 * transition. `stop-wss` at or past `notAfter`; a pending failure
 * holds the renewer at `serve` until `lastFailureMs + CERT_RETRY_MS`;
 * otherwise `renew` at or past the half-life, and `serve` before it.
 * Every `serve.nextCheckMs` is capped at `notAfter`, so a retry never
 * schedules a check past the stop.
 */
export function renewalStep(
  c: IpCertificate,
  nowMs: number,
  lastFailureMs: number | null,
): RenewalStep {
  if (nowMs >= c.notAfter) return { act: 'stop-wss' };
  const notAfter = c.notAfter;
  if (lastFailureMs !== null) {
    const retryAt = lastFailureMs + CERT_RETRY_MS;
    if (nowMs >= retryAt) return { act: 'renew' };
    return { act: 'serve', nextCheckMs: Math.min(retryAt, notAfter) };
  }
  const renewAt = renewAtMs(c);
  if (nowMs >= renewAt) return { act: 'renew' };
  return { act: 'serve', nextCheckMs: Math.min(renewAt, notAfter) };
}

const ACCOUNT_KEY_FILE = 'account.key';
// The ACME account URL is persisted beside the account key:
// `createAccount` on an existing key sends an empty account update
// (RFC 8555 §7.3) which servers refuse. On a later `obtain()` the
// client is constructed with `accountUrl` set to this file's content
// and `createAccount` is skipped.
const ACCOUNT_URL_FILE = 'account-url.txt';
// The certificate and its key share one atomic file: a crash between
// two separate writes would leave a pair that does not match. The
// file is written to a tempname in the same directory and renamed
// into place; `rename` is atomic on POSIX.
const CERT_FILE = 'wss-cert.json';

/**
 * `MESH_INTERFACE → The IP certificate` — the ACME driver. An account
 * key, the certificate and its key under `<stateDir>/acme/`, the two
 * keys mode `0600`. `current()` reads the atomic cert+key file;
 * `obtain()` runs the ACME order against the given directory for the
 * `ip` identifier under the `shortlived` profile, answers `http-01`
 * on `challengePort` (default 80) of the node's IP, and writes the
 * result before resolving.
 */
export function acmeSource(o: {
  directoryUrl: string;
  ip: string;
  stateDir: string;
  challengePort?: number;
  requestTimeoutMs?: number;
}): CertificateSource {
  installInterceptor();
  const acmeDir = join(o.stateDir, 'acme');
  const challengePort = o.challengePort ?? 80;
  const requestTimeoutMs = o.requestTimeoutMs ?? ACME_REQUEST_TIMEOUT_MS;

  return {
    async current(): Promise<IpCertificate | null> {
      try {
        const raw = await readFile(join(acmeDir, CERT_FILE), 'utf8');
        const parsed = JSON.parse(raw) as { certPem: string; keyPem: string };
        const certInfo = new X509Certificate(parsed.certPem);
        return {
          certPem: parsed.certPem,
          keyPem: parsed.keyPem,
          notBefore: new Date(certInfo.validFrom).getTime(),
          notAfter: new Date(certInfo.validTo).getTime(),
        };
      } catch (err) {
        if ((err as { code?: string }).code === 'ENOENT') return null;
        throw err;
      }
    },

    async obtain(): Promise<IpCertificate> {
      (acme.axios as unknown as AcmeAxios).defaults.timeout = requestTimeoutMs;
      await mkdir(acmeDir, { recursive: true });

      // Account key: created on first `obtain`, reused thereafter.
      // Mode 0600 on both private keys
      // (`MESH_INTERFACE → The IP certificate`).
      let accountKeyPem: Buffer;
      try {
        accountKeyPem = await readFile(join(acmeDir, ACCOUNT_KEY_FILE));
      } catch (err) {
        if ((err as { code?: string }).code !== 'ENOENT') throw err;
        accountKeyPem = await acme.crypto.createPrivateKey();
        await writeFile(join(acmeDir, ACCOUNT_KEY_FILE), accountKeyPem, {
          mode: 0o600,
          flag: 'wx',
        });
      }

      // Load the persisted account URL, if any. acme-client's
      // `createAccount` on an existing key sends an empty update that
      // RFC 8555 servers refuse; constructing the client with
      // `accountUrl` skips that step and uses the existing account.
      let accountUrl: string | null = null;
      try {
        accountUrl = (await readFile(join(acmeDir, ACCOUNT_URL_FILE), 'utf8')).trim();
        if (accountUrl === '') accountUrl = null;
      } catch (err) {
        if ((err as { code?: string }).code !== 'ENOENT') throw err;
      }

      const client = new acme.Client({
        directoryUrl: o.directoryUrl,
        accountKey: accountKeyPem,
        ...(accountUrl !== null ? { accountUrl } : {}),
      });

      if (accountUrl === null) {
        // `termsOfServiceAgreed: true` is RFC 8555 §7.3's requirement
        // for ACME v2 account registration. The first `obtain()`
        // registers the account; the URL goes beside the key for
        // later runs.
        await client.createAccount({ termsOfServiceAgreed: true });
        const url = client.getAccountUrl();
        await writeFile(join(acmeDir, ACCOUNT_URL_FILE), url + '\n', { mode: 0o600 });
      }

      // `acme-client` passes the payload through to the ACME
      // `newOrder` POST verbatim; the `ip` identifier type (RFC 8738)
      // and the ACME profiles extension's `profile` field ride along
      // to a Pebble or Let's Encrypt server that supports them.
      // `shortlived` is the profile the IP certificate rides.
      const order = await client.createOrder({
        identifiers: [{ type: 'ip', value: o.ip }],
        profile: 'shortlived',
      } as unknown as Parameters<typeof client.createOrder>[0]);

      const authorizations = await client.getAuthorizations(order);

      // The challenge server binds to `o.ip` (not every interface)
      // and the configured `challengePort`. `MESH_INTERFACE → The IP
      // certificate` names the `http-01` challenge on port 80 of
      // that IP, and the stage's ACME server reaches whichever port
      // the operator opts in on; the server's own validation
      // (surfaced by `waitForValidStatus`) is the authoritative
      // check and `client.verifyChallenge`'s local self-check is
      // skipped.
      const tokens = new Map<string, string>();
      const challengeServer = createServer((req, res) => {
        const prefix = '/.well-known/acme-challenge/';
        if (req.method === 'GET' && req.url?.startsWith(prefix)) {
          const token = req.url.slice(prefix.length);
          const keyAuth = tokens.get(token);
          if (keyAuth !== undefined) {
            res.writeHead(200, { 'content-type': 'text/plain' });
            res.end(keyAuth);
            return;
          }
        }
        res.writeHead(404);
        res.end();
      });
      await new Promise<void>((resolve, reject) => {
        const onErr = (e: Error): void => reject(e);
        challengeServer.once('error', onErr);
        challengeServer.listen(challengePort, o.ip, () => {
          challengeServer.off('error', onErr);
          resolve();
        });
      });

      try {
        for (const authz of authorizations) {
          // RFC 8555 §7.1.4 — a `valid` authorization is one the
          // ACME server reuses for an identifier it issued to this
          // account before; `completeChallenge` on it fails with
          // `Cannot update challenge with status valid, only status
          // pending`. Skip it; the pending ones are the ones that
          // need answering.
          if (authz.status === 'valid') continue;
          const challenge = authz.challenges.find((c) => c.type === 'http-01');
          if (!challenge) {
            throw new Error(`no http-01 challenge for ${authz.identifier.value}`);
          }
          const keyAuth = await client.getChallengeKeyAuthorization(challenge);
          tokens.set(challenge.token, keyAuth);
          await client.completeChallenge(challenge);
          await client.waitForValidStatus(challenge);
        }

        // The CSR carries an iPAddress SAN: `acme-client`'s
        // `createCsr` reads `altNames` with `net.isIP` and emits
        // `ip` or `dns` accordingly, so passing the bare IP yields
        // the right SAN.
        const [keyPem, csr] = await acme.crypto.createCsr({
          altNames: [o.ip],
        });
        // `acme-client`'s `getCertificate` returns the whole PEM
        // chain (RFC 8555 §7.4.2 "application/pem-certificate-chain"
        // — leaf, then every intermediate the ACME server offers).
        // `startWssRenewal` hands this `certPem` to
        // `@libp2p/websockets`'s `https` option, which Node's
        // `https.createServer` reads as the server's served chain.
        const certPem = await client.finalizeOrder(order, csr).then((o2) =>
          client.getCertificate(o2),
        );

        // One file for the pair, written atomically through tempname
        // + rename: a crash cannot leave half-written state behind.
        // The temp lives in the same directory so the rename stays on
        // one filesystem.
        const payload = JSON.stringify({ certPem, keyPem: keyPem.toString('utf8') });
        const tempName = `${CERT_FILE}.tmp.${randomBytes(6).toString('hex')}`;
        const tempPath = join(acmeDir, tempName);
        await writeFile(tempPath, payload, { mode: 0o600, flag: 'wx' });
        await rename(tempPath, join(acmeDir, CERT_FILE));

        const certInfo = new X509Certificate(certPem);
        return {
          certPem,
          keyPem: keyPem.toString('utf8'),
          notBefore: new Date(certInfo.validFrom).getTime(),
          notAfter: new Date(certInfo.validTo).getTime(),
        };
      } finally {
        await new Promise<void>((resolve) => {
          challengeServer.close(() => resolve());
        });
      }
    },
  };
}
