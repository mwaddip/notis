// `MESH_INTERFACE → The IP certificate` — `renewAtMs` reads the
// half-life from the certificate; `nextAttemptMs` and `retryAtAfter`
// are the pure pieces the renewal driver schedules on. The schedule
// is: a pending retry fires at its instant; with no certificate held,
// at once; otherwise at the half-life. A refused request's
// `Retry-After` is honoured when later than `failure + CERT_RETRY_MS`,
// floored at that otherwise. `acmeSource.current()` reads the atomic
// cert+key file and ignores leftover temp files.

import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { X509Certificate } from 'node:crypto';
import {
  acmeSource,
  nextAttemptMs,
  renewAtMs,
  retryAtAfter,
  type IpCertificate,
} from '../../src/mesh/acme.js';
import { CERT_RETRY_MS } from '../../src/mesh/constants.js';

const H = 3_600_000;

function cert(notBefore: number, notAfter: number): IpCertificate {
  return { certPem: '', keyPem: '', notBefore, notAfter };
}

describe('acme — renewAtMs, nextAttemptMs, retryAtAfter', () => {
  it('renewal at half the lifetime', () => {
    // `MESH_INTERFACE → The IP certificate` — "renews it at half its
    // lifetime, `notBefore + (notAfter − notBefore) / 2`".
    expect(renewAtMs({ notBefore: 0, notAfter: 160 * H })).toBe(80 * H);
  });

  it('nextAttemptMs: at the half-life with a certificate and no pending retry', () => {
    // With a certificate held and no refusal pending, the next
    // attempt fires at the half-life.
    const c = cert(0, 160 * H);
    expect(nextAttemptMs(c, null)).toBe(80 * H);
  });

  it('nextAttemptMs: at once with no certificate', () => {
    // With no certificate held the first attempt fires at once
    // (epoch ms 0 — any clock reads past it).
    expect(nextAttemptMs(null, null)).toBe(0);
  });

  it('nextAttemptMs: at the pending retry when one is held', () => {
    // A pending retry's instant takes precedence over the half-life
    // and over the no-certificate-at-once rule.
    const c = cert(0, 160 * H);
    expect(nextAttemptMs(c, 90 * H)).toBe(90 * H);
    expect(nextAttemptMs(null, 90 * H)).toBe(90 * H);
  });

  it('retryAtAfter: a refusal with no Retry-After floors at failure + CERT_RETRY_MS', () => {
    // `MESH_INTERFACE → The IP certificate` — "a failed attempt is
    // retried at the later of `CERT_RETRY_MS` after it and the time
    // the authority's `Retry-After` names".
    expect(retryAtAfter(10 * H, null)).toBe(10 * H + CERT_RETRY_MS);
  });

  it('retryAtAfter: a Retry-After later than the floor is honoured', () => {
    // The authority's instant takes the retry when it is later.
    const later = 10 * H + CERT_RETRY_MS + 2 * H;
    expect(retryAtAfter(10 * H, later)).toBe(later);
  });

  it('retryAtAfter: a Retry-After earlier than the floor is floored', () => {
    // The floor stands when the authority's instant is earlier.
    const earlier = 10 * H + CERT_RETRY_MS / 2;
    expect(retryAtAfter(10 * H, earlier)).toBe(10 * H + CERT_RETRY_MS);
  });
});

// A self-signed PEM pair for `acmeSource.current()` to parse —
// generated at the test's start-up so the file is a real X.509 that
// `X509Certificate` reads back without a trust anchor.
import 'reflect-metadata';
import * as x509 from '@peculiar/x509';
import { webcrypto } from 'node:crypto';
x509.cryptoProvider.set(webcrypto as unknown as Crypto);

async function selfSignedPair(): Promise<{ certPem: string; keyPem: string }> {
  const keys = await x509.cryptoProvider.get().subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify'],
  );
  const cert = await x509.X509CertificateGenerator.createSelfSigned({
    serialNumber: '01',
    name: 'CN=127.0.0.1',
    notBefore: new Date(Date.now() - 60_000),
    notAfter: new Date(Date.now() + 10 * 365 * 24 * 60 * 60_000),
    signingAlgorithm: { name: 'ECDSA', hash: 'SHA-256' },
    keys,
    extensions: [
      new x509.SubjectAlternativeNameExtension([
        { type: 'ip', value: '127.0.0.1' },
      ]),
    ],
  });
  const pkcs8 = await x509.cryptoProvider.get().subtle.exportKey(
    'pkcs8',
    keys.privateKey,
  );
  const keyPem =
    '-----BEGIN PRIVATE KEY-----\n' +
    Buffer.from(pkcs8).toString('base64').match(/.{1,64}/g)!.join('\n') +
    '\n-----END PRIVATE KEY-----\n';
  return { certPem: cert.toString('pem'), keyPem };
}

describe('acme — acmeSource reads the state directory', () => {
  const dirs: string[] = [];

  afterEach(() => {
    while (dirs.length > 0) {
      const d = dirs.pop();
      if (d) rmSync(d, { recursive: true, force: true });
    }
  });

  it('a leftover temp file beside a good certificate file is ignored', async () => {
    // `MESH_INTERFACE → The IP certificate` — the certificate and
    // its key live under the node's state directory. A crash
    // between writes leaves a temp name that the next start must
    // not treat as the current certificate. The implementation
    // writes `<stateDir>/acme/wss-cert.json` atomically through
    // `tempname + rename`.
    const stateDir = mkdtempSync(join(tmpdir(), 'net-acme-'));
    dirs.push(stateDir);
    const acmeDir = join(stateDir, 'acme');
    mkdirSync(acmeDir, { recursive: true });
    const good = await selfSignedPair();
    writeFileSync(join(acmeDir, 'wss-cert.json'), JSON.stringify(good));
    // A leftover temp file from a prior crashed write.
    writeFileSync(
      join(acmeDir, 'wss-cert.json.tmp.deadbeef'),
      '{"bogus":true}',
    );
    const src = acmeSource({
      directoryUrl: 'http://127.0.0.1:0/',
      ip: '127.0.0.1',
      stateDir,
    });
    const got = await src.current();
    expect(got).not.toBeNull();
    expect(got!.certPem).toBe(good.certPem);
    expect(got!.keyPem).toBe(good.keyPem);
    // The notBefore/notAfter are read from the certificate itself.
    const parsed = new X509Certificate(good.certPem);
    expect(got!.notBefore).toBe(new Date(parsed.validFrom).getTime());
    expect(got!.notAfter).toBe(new Date(parsed.validTo).getTime());
  });
});
