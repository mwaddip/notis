// `MESH_INTERFACE → The IP certificate` — the renewal driver against
// a stub libp2p: a long-lived certificate does not spin the attempt
// or the stop timer; a successful `obtain()` whose output is still
// past the half-life is treated as a failure; the attempt and the
// stop run on their own timers, so a stop at `notAfter` closes the
// listener whatever an `obtain()` in flight does; a certificate that
// arrives after start, or after the stop, brings the listener in via
// `transportManager.remove` + `.add` + `.listen`; a refusal's
// `Retry-After` is honoured past `CERT_RETRY_MS` and floored short of
// it; each attempt leaves one line in the exact wording.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Libp2p, Listener } from '@libp2p/interface';
import type { Multiaddr } from '@multiformats/multiaddr';
import { initialCertificate, startWssRenewal } from '../../src/mesh/wss.js';
import {
  AcmeRefusedError,
  type CertificateSource,
  type IpCertificate,
} from '../../src/mesh/acme.js';
import { CERT_RETRY_MS } from '../../src/mesh/constants.js';

interface MockListener {
  getAddrs(): Multiaddr[];
  close(): Promise<void>;
  closed: boolean;
}

interface MockTransportManager {
  added: unknown[];
  listened: unknown[][];
  listeners: MockListener[];
  removed: string[];
  getListeners(): Listener[];
  add(t: unknown): void;
  listen(mas: unknown[]): Promise<void>;
  remove(key: string): Promise<void>;
}

interface MockEvents {
  dispatched: Array<{ name: string; detail: unknown }>;
  safeDispatchEvent(name: string, event: { detail: unknown }): void;
}

interface MockLibp2p {
  components: {
    events: MockEvents;
    transportManager: MockTransportManager;
    // `@libp2p/websockets` reads `components.logger.forComponent(name)`
    // when the driver's first-cert path builds the transport; a mock
    // satisfies the signature without pulling in a real @libp2p/logger.
    logger: {
      forComponent(name: string): {
        (..._args: unknown[]): void;
        error: (..._args: unknown[]) => void;
        trace: (..._args: unknown[]) => void;
        enabled: boolean;
      };
    };
  };
}

function makeLibp2p(): MockLibp2p {
  const dispatched: Array<{ name: string; detail: unknown }> = [];
  const listeners: MockListener[] = [];
  const noopLog = Object.assign(
    (..._args: unknown[]): void => {
      /* silent */
    },
    {
      error: (..._args: unknown[]): void => {
        /* silent */
      },
      trace: (..._args: unknown[]): void => {
        /* silent */
      },
      enabled: false,
    },
  );
  return {
    components: {
      logger: {
        forComponent() {
          return noopLog;
        },
      },
      events: {
        dispatched,
        safeDispatchEvent(name, event) {
          dispatched.push({ name, detail: event.detail });
        },
      },
      transportManager: {
        added: [],
        listened: [],
        listeners,
        removed: [],
        getListeners() {
          return this.listeners as unknown as Listener[];
        },
        add(t) {
          this.added.push(t);
        },
        async listen(mas) {
          this.listened.push(mas);
          // A listener per `/tls/ws` address — the driver reaches
          // it through `getListeners()` later on `stop-wss`.
          const addrsStr = mas.map((m) => String(m));
          const l: MockListener = {
            getAddrs() {
              return addrsStr.map((s) => ({ toString: () => s })) as unknown as Multiaddr[];
            },
            async close() {
              this.closed = true;
            },
            closed: false,
          };
          listeners.push(l);
        },
        async remove(key: string) {
          this.removed.push(key);
          // Close every open listener and drop the whole set; the
          // real `transportManager.remove` closes the listeners that
          // belong to the transport and clears the transports map.
          for (const l of this.listeners) {
            if (!l.closed) await l.close();
          }
          this.listeners.length = 0;
          // A fresh transport added under the same tag passes
          // `transportManager.add`'s one-per-tag check.
        },
      },
    },
  };
}

function cert(notBefore: number, notAfter: number): IpCertificate {
  return { certPem: 'C', keyPem: 'K', notBefore, notAfter };
}

function wssClosedCount(libp2p: MockLibp2p): number {
  // Every listener held or dropped: the real transport manager's
  // `remove` closes a listener and then forgets it, so the mock keeps
  // a count by watching every listener object a `listen` has made.
  let closed = 0;
  for (const l of libp2p.components.transportManager.listeners) {
    if (l.closed) closed++;
  }
  return closed;
}

describe('wss driver — timers, dispatches and log lines', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let errSpy: any = null;

  beforeEach(() => {
    errSpy = vi.spyOn(console, 'error').mockImplementation(() => {
      /* capture */
    });
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    errSpy?.mockRestore();
    errSpy = null;
  });

  it('a 5-year lifetime does not spin the attempt or the stop timer', async () => {
    // `MESH_INTERFACE → The IP certificate` — the renewer schedules
    // its own `setTimeout`s; a delay above `2^31 − 1` ms (≈ 24.8
    // days) overflows to immediate. Both timers cap at the boundary
    // and re-arm. Advancing past two caps (≈ 49.6 days) exercises
    // the re-arm on both the attempt timer (half-life ≈ 2.5 years
    // ahead) and the stop timer (`notAfter` 5 years ahead). A
    // seeded `/tls/ws` listener holds the stop's re-arm: a premature
    // stop would close it, so the case reads that the listener
    // stays open and no `wss: listener stopped at notAfter` line
    // fires.
    const now = 1_000_000_000_000;
    vi.setSystemTime(now);
    const fiveYears = 5 * 365 * 24 * 60 * 60_000;
    const MAX_TIMEOUT_MS = 0x7fff_ffff;
    let obtains = 0;
    const source: CertificateSource = {
      async current() {
        return null;
      },
      async obtain() {
        obtains++;
        return cert(now, now + fiveYears);
      },
    };
    const libp2p = makeLibp2p();
    // `createLibp2p` wires a `/tls/ws` listener when the node starts
    // with an initial certificate; the mock seeds one to match.
    await libp2p.components.transportManager.listen(['/ip4/127.0.0.1/tcp/0/tls/ws']);
    const renewal = startWssRenewal(libp2p as unknown as Libp2p, { ip: '127.0.0.1', port: 0, source }, {
      cert: cert(now, now + fiveYears),
    });
    try {
      // Past the cap twice plus one hour: both timers re-arm under
      // the cap; no obtain fires, no listener closes, no stop line.
      await vi.advanceTimersByTimeAsync(2 * MAX_TIMEOUT_MS + 60 * 60_000);
      expect(obtains).toBe(0);
      expect(libp2p.components.transportManager.added.length).toBe(0);
      expect(wssClosedCount(libp2p)).toBe(0);
      const stopLines = (errSpy!.mock.calls as unknown[][]).filter((c2) =>
        c2.map(String).join(' ').includes('wss: listener stopped at notAfter'),
      );
      expect(stopLines.length).toBe(0);
    } finally {
      renewal.stop();
    }
  });

  it('an obtain that lands past the half-life is treated as a failure', async () => {
    // A clock skew or a CA handing out a half-spent certificate
    // would make the driver loop on obtain. Treat as a failure (one
    // renewal failed log, retry waits `CERT_RETRY_MS`).
    const now = 2_000_000_000_000;
    vi.setSystemTime(now);
    const halfSpent = cert(now - 100_000, now + 60_000); // past the half-life
    let obtains = 0;
    const source: CertificateSource = {
      async current() {
        return halfSpent;
      },
      async obtain() {
        obtains++;
        return halfSpent;
      },
    };
    const libp2p = makeLibp2p() as unknown as Libp2p;
    const renewal = startWssRenewal(libp2p, { ip: '127.0.0.1', port: 0, source }, {
      cert: halfSpent,
    });
    try {
      // Immediate renew tick; then the throttle; obtain is called once.
      await vi.advanceTimersByTimeAsync(100);
      expect(obtains).toBe(1);
      const errors = errSpy!.mock.calls as unknown[][];
      const halfSpentErrors = errors.filter((e) =>
        /half-life|renewal failed/i.test(e.map(String).join(' ')),
      );
      expect(halfSpentErrors.length).toBe(1);
      // Advance up to just under `CERT_RETRY_MS`: no further
      // obtain (the retry's pending instant holds the next try off).
      await vi.advanceTimersByTimeAsync(CERT_RETRY_MS - 1_000);
      expect(obtains).toBe(1);
    } finally {
      renewal.stop();
    }
  });

  it('the WSS listener appears when the first attempt succeeds', async () => {
    // `MESH_INTERFACE → The IP certificate` — a node starts without
    // the WSS listener when no certificate is held at start; the
    // first attempt (fired at once, `nextAttemptMs(null, null) = 0`)
    // wires the listener via `transportManager.add` and `.listen`
    // when a certificate arrives.
    const now = 3_000_000_000_000;
    vi.setSystemTime(now);
    const good = cert(now + 100, now + 10_000_000);
    let obtains = 0;
    const source: CertificateSource = {
      async current() {
        return null;
      },
      async obtain() {
        obtains++;
        return good;
      },
    };
    const libp2p = makeLibp2p() as unknown as Libp2p;
    const tm = (libp2p as unknown as MockLibp2p).components.transportManager;
    const renewal = startWssRenewal(libp2p, { ip: '127.0.0.1', port: 1234, source }, {
      cert: null,
    });
    try {
      // Advance one millisecond past the macrotask: the first
      // attempt fires, obtain resolves, the listener goes up.
      await vi.advanceTimersByTimeAsync(10);
      expect(obtains).toBe(1);
      expect(tm.added.length).toBe(1);
      expect(tm.listened.length).toBe(1);
      expect(String(tm.listened[0]![0])).toContain('/tls/ws');
      expect(String(tm.listened[0]![0])).toContain('127.0.0.1');
      expect(String(tm.listened[0]![0])).toContain('/tcp/1234');
    } finally {
      renewal.stop();
    }
  });

  it('absent libp2p internals throw a clear error', () => {
    // `MESH_INTERFACE → The IP certificate` — the renewer resolves
    // `components.events` and `components.transportManager` once
    // and throws if either is absent; the driver carries no silent
    // fallback.
    const now = 4_000_000_000_000;
    vi.setSystemTime(now);
    const source: CertificateSource = {
      async current() {
        return null;
      },
      async obtain() {
        throw new Error('unused');
      },
    };
    const emptyLibp2p = { components: {} } as unknown as Libp2p;
    expect(() =>
      startWssRenewal(emptyLibp2p, { ip: '127.0.0.1', port: 0, source }, {
        cert: null,
      }),
    ).toThrow(/components\.\{events,transportManager\}/);
  });

  it('the listener stops at notAfter while an attempt is in flight', async () => {
    // `MESH_INTERFACE → The IP certificate → "No wait on the
    // certificate authority holds anything else up"` — the stop
    // timer fires on its own at `notAfter`; the held `obtain()`
    // keeps running.
    const now = 5_000_000_000_000;
    vi.setSystemTime(now + 6 * 3_600_000); // clock at 6 h
    const c = cert(now, now + 10 * 3_600_000); // notAfter at 10 h
    const source: CertificateSource = {
      async current() {
        return c;
      },
      async obtain() {
        // Never resolves while the test holds the clock.
        return new Promise<IpCertificate>(() => {
          /* held */
        });
      },
    };
    // Seed the mock with the starting listener (the real libp2p's
    // `createLibp2p` wires one from `wssInitialCert`).
    const libp2p = makeLibp2p();
    await libp2p.components.transportManager.listen(['/ip4/127.0.0.1/tcp/0/tls/ws']);
    const renewal = startWssRenewal(libp2p as unknown as Libp2p, { ip: '127.0.0.1', port: 0, source }, {
      cert: c,
    });
    try {
      // Advance past `notAfter` (4 h + 1 s from the clock's 6 h).
      await vi.advanceTimersByTimeAsync(4 * 3_600_000 + 1_000);
      // The stop fired: the one listener is closed.
      expect(wssClosedCount(libp2p)).toBe(1);
      const calls = errSpy!.mock.calls as unknown[][];
      const stopLines = calls.filter((c2) =>
        c2.map(String).join(' ').includes('wss: listener stopped at notAfter'),
      );
      expect(stopLines.length).toBe(1);
    } finally {
      renewal.stop();
    }
  });

  it('an attempt in flight is never doubled', async () => {
    // `MESH_INTERFACE → The IP certificate` — one request to the
    // authority at a time. A re-arming attempt timer that would
    // fire while an attempt is in flight skips the call.
    const now = 6_000_000_000_000;
    vi.setSystemTime(now);
    const c = cert(now - 6 * 3_600_000, now + 4 * 3_600_000); // past half-life
    let obtains = 0;
    const source: CertificateSource = {
      async current() {
        return c;
      },
      async obtain() {
        obtains++;
        return new Promise<IpCertificate>(() => {
          /* held */
        });
      },
    };
    const libp2p = makeLibp2p();
    await libp2p.components.transportManager.listen(['/ip4/127.0.0.1/tcp/0/tls/ws']);
    const renewal = startWssRenewal(libp2p as unknown as Libp2p, { ip: '127.0.0.1', port: 0, source }, {
      cert: c,
    });
    try {
      await vi.advanceTimersByTimeAsync(3 * CERT_RETRY_MS);
      expect(obtains).toBe(1);
    } finally {
      renewal.stop();
    }
  });

  it('after the stop the attempts go on and the first certificate brings the listener back', async () => {
    // `MESH_INTERFACE → The IP certificate` — "the attempts go on,
    // and the first certificate one obtains brings the listener
    // back". The listener is wired via `transportManager.remove`
    // (dropping the stopped WSS transport), `.add` (the fresh
    // transport under the new certificate) and `.listen` (the new
    // `/tls/ws` address).
    const now = 7_000_000_000_000;
    vi.setSystemTime(now + 6 * 3_600_000);
    const c1 = cert(now, now + 10 * 3_600_000);
    let obtainsAfterStop = 0;
    let holdOffUntil = now + 10 * 3_600_000 + 1_000;
    const c2 = cert(now + 10 * 3_600_000, now + 20 * 3_600_000);
    const source: CertificateSource = {
      async current() {
        return c1;
      },
      async obtain() {
        if (Date.now() < holdOffUntil) {
          throw new Error('ACME down');
        }
        obtainsAfterStop++;
        return c2;
      },
    };
    const libp2p = makeLibp2p();
    await libp2p.components.transportManager.listen(['/ip4/127.0.0.1/tcp/0/tls/ws']);
    const renewal = startWssRenewal(libp2p as unknown as Libp2p, { ip: '127.0.0.1', port: 0, source }, {
      cert: c1,
    });
    try {
      // Past `notAfter`: the listener closed. Attempts kept going.
      await vi.advanceTimersByTimeAsync(4 * 3_600_000 + 10 * 1_000);
      expect(wssClosedCount(libp2p)).toBeGreaterThanOrEqual(1);

      // Keep advancing past the hold-off: an attempt succeeds and
      // wires the fresh listener.
      await vi.advanceTimersByTimeAsync(CERT_RETRY_MS + 1_000);
      expect(obtainsAfterStop).toBe(1);
      expect(libp2p.components.transportManager.removed).toContain('@libp2p/websockets');
      expect(libp2p.components.transportManager.added.length).toBe(1);
      const lastListened =
        libp2p.components.transportManager.listened[
          libp2p.components.transportManager.listened.length - 1
        ]!;
      expect(String(lastListened[0])).toContain('/tls/ws');
      const calls = errSpy!.mock.calls as unknown[][];
      const wiredLines = calls.filter((c2m) =>
        c2m.map(String).join(' ').includes('wss: listener wired after retry succeeded'),
      );
      expect(wiredLines.length).toBe(1);
    } finally {
      renewal.stop();
    }
  });

  it('a Retry-After past CERT_RETRY_MS is honoured', async () => {
    // `MESH_INTERFACE → The IP certificate` — a failed attempt
    // retries at the LATER of `CERT_RETRY_MS` after it and the
    // authority's `Retry-After`.
    const now = 8_000_000_000_000;
    vi.setSystemTime(now);
    const retryAt = now + 5 * 3_600_000; // 5 h ahead, well past CERT_RETRY_MS
    let obtains = 0;
    const source: CertificateSource = {
      async current() {
        return null;
      },
      async obtain() {
        obtains++;
        throw new AcmeRefusedError(429, 'rateLimited', retryAt);
      },
    };
    const libp2p = makeLibp2p() as unknown as Libp2p;
    const renewal = startWssRenewal(libp2p, { ip: '127.0.0.1', port: 0, source }, {
      cert: null,
    });
    try {
      // The first attempt fires at once.
      await vi.advanceTimersByTimeAsync(100);
      expect(obtains).toBe(1);
      // Past `CERT_RETRY_MS` after the failure but before the
      // authority's instant: no second call.
      await vi.advanceTimersByTimeAsync(CERT_RETRY_MS + 1_000);
      expect(obtains).toBe(1);
      // Past the authority's instant: one more call.
      await vi.advanceTimersByTimeAsync(5 * 3_600_000 - CERT_RETRY_MS);
      expect(obtains).toBe(2);
    } finally {
      renewal.stop();
    }
  });

  it('a Retry-After short of CERT_RETRY_MS is floored', async () => {
    // `MESH_INTERFACE → The IP certificate` — the floor stands when
    // the authority's `Retry-After` is earlier than
    // `failure + CERT_RETRY_MS`.
    const now = 9_000_000_000_000;
    vi.setSystemTime(now);
    const retryAt = now + 60_000; // 60 s, well short of CERT_RETRY_MS
    let obtains = 0;
    const source: CertificateSource = {
      async current() {
        return null;
      },
      async obtain() {
        obtains++;
        throw new AcmeRefusedError(503, 'overloaded', retryAt);
      },
    };
    const libp2p = makeLibp2p() as unknown as Libp2p;
    const renewal = startWssRenewal(libp2p, { ip: '127.0.0.1', port: 0, source }, {
      cert: null,
    });
    try {
      await vi.advanceTimersByTimeAsync(100);
      expect(obtains).toBe(1);
      // Advance up to just under `CERT_RETRY_MS`: no second call.
      await vi.advanceTimersByTimeAsync(CERT_RETRY_MS - 1_000);
      expect(obtains).toBe(1);
    } finally {
      renewal.stop();
    }
  });

  it('each attempt leaves one line in the journal', async () => {
    // `MESH_INTERFACE → The IP certificate → "Each attempt leaves
    // a line in the node's log"` — the certificate obtained with
    // its `notAfter`, or the failure with the authority's answer
    // and the time of the next attempt.
    const now = 10_000_000_000_000;
    vi.setSystemTime(now);
    const retryAt = now + 2 * 3_600_000;
    const good = cert(now + CERT_RETRY_MS, now + CERT_RETRY_MS + 10 * 3_600_000);
    let calls = 0;
    const source: CertificateSource = {
      async current() {
        return null;
      },
      async obtain() {
        calls++;
        if (calls === 1) {
          throw new AcmeRefusedError(429, 'too many certificates', retryAt);
        }
        return good;
      },
    };
    const libp2p = makeLibp2p() as unknown as Libp2p;
    const renewal = startWssRenewal(libp2p, { ip: '127.0.0.1', port: 0, source }, {
      cert: null,
    });
    try {
      // The first attempt fires at once (a refusal).
      await vi.advanceTimersByTimeAsync(100);
      // Past the authority's `Retry-After`: the second attempt
      // succeeds.
      await vi.advanceTimersByTimeAsync(2 * 3_600_000 + 1_000);
      expect(calls).toBe(2);

      const lines = (errSpy!.mock.calls as unknown[][]).map((c2) =>
        c2.map(String).join(' '),
      );
      const failLine = lines.find((l) => l.includes('wss: renewal failed:'));
      const goodLine = lines.find((l) => l.includes('wss: certificate obtained,'));
      const wiredLine = lines.find((l) =>
        l.includes('wss: listener wired after retry succeeded'),
      );
      expect(failLine).toBe(
        `wss: renewal failed: HTTP 429: too many certificates; next attempt ${new Date(retryAt).toISOString()}`,
      );
      expect(goodLine).toBe(
        `wss: certificate obtained, notAfter ${new Date(good.notAfter).toISOString()}`,
      );
      expect(wiredLine).toBeDefined();
      // The attempt that succeeds wires the listener; no wiring-failure line.
      const wireFailLines = lines.filter((l) =>
        l.startsWith('wss: listener failed to come back:'),
      );
      expect(wireFailLines.length).toBe(0);
    } finally {
      renewal.stop();
    }
  });

  it('stop() while an attempt is in flight wires nothing when it lands', async () => {
    // `MESH_INTERFACE → The IP certificate` — the renewer's `stop()`
    // is the node's shutdown: a late successful obtain must not
    // wire a listener nothing holds the lifecycle of.
    const now = 11_000_000_000_000;
    vi.setSystemTime(now);
    const good = cert(now + 100, now + 10 * 3_600_000);
    let resolveObtain: ((c: IpCertificate) => void) | null = null;
    const source: CertificateSource = {
      async current() {
        return null;
      },
      async obtain() {
        return new Promise<IpCertificate>((r) => {
          resolveObtain = r;
        });
      },
    };
    const libp2p = makeLibp2p();
    const renewal = startWssRenewal(libp2p as unknown as Libp2p, { ip: '127.0.0.1', port: 0, source }, {
      cert: null,
    });
    try {
      // Advance to let the first attempt start.
      await vi.advanceTimersByTimeAsync(100);
      expect(resolveObtain).not.toBeNull();

      renewal.stop();
      // Resolve the obtain after stop: nothing is wired.
      resolveObtain!(good);
      await vi.advanceTimersByTimeAsync(100);

      expect(libp2p.components.events.dispatched.length).toBe(0);
      expect(libp2p.components.transportManager.added.length).toBe(0);
      expect(libp2p.components.transportManager.listened.length).toBe(0);
    } finally {
      renewal.stop();
    }
  });

  it('the stop re-arms at the new notAfter when a half-life renewal lands', async () => {
    // `MESH_INTERFACE → The IP certificate → "No wait on the
    // certificate authority holds anything else up"` — a successful
    // renewal re-points the stop timer at the new `notAfter`. The
    // old certificate's stop must not close a listener the renewed
    // one holds past it.
    const now = 14_000_000_000_000;
    vi.setSystemTime(now);
    const cert1 = cert(now, now + 10 * 3_600_000); // half-life 5 h
    const cert2 = cert(now + 5 * 3_600_000, now + 30 * 3_600_000); // notAfter 30 h
    const source: CertificateSource = {
      async current() {
        return cert1;
      },
      async obtain() {
        return cert2;
      },
    };
    const libp2p = makeLibp2p();
    await libp2p.components.transportManager.listen(['/ip4/127.0.0.1/tcp/0/tls/ws']);
    const renewal = startWssRenewal(libp2p as unknown as Libp2p, { ip: '127.0.0.1', port: 0, source }, {
      cert: cert1,
    });
    try {
      // Half-life passes: renewal attempt lands cert2 (dispatched
      // through `certificate:renew`; the listener stays up).
      await vi.advanceTimersByTimeAsync(5 * 3_600_000 + 1_000);
      const dispatched = libp2p.components.events.dispatched;
      expect(dispatched.length).toBe(1);
      expect(dispatched[0]!.name).toBe('certificate:renew');
      expect(wssClosedCount(libp2p)).toBe(0);

      // Past `cert1.notAfter` (10 h): the listener stays open; no
      // `wss: listener stopped at notAfter` line.
      await vi.advanceTimersByTimeAsync(5 * 3_600_000 + 1_000);
      expect(wssClosedCount(libp2p)).toBe(0);
      let stops = (errSpy!.mock.calls as unknown[][]).filter((c2) =>
        c2.map(String).join(' ').includes('wss: listener stopped at notAfter'),
      ).length;
      expect(stops).toBe(0);

      // Past `cert2.notAfter` (30 h): the listener closes.
      await vi.advanceTimersByTimeAsync(20 * 3_600_000 + 1_000);
      expect(wssClosedCount(libp2p)).toBe(1);
      stops = (errSpy!.mock.calls as unknown[][]).filter((c2) =>
        c2.map(String).join(' ').includes('wss: listener stopped at notAfter'),
      ).length;
      expect(stops).toBe(1);
    } finally {
      renewal.stop();
    }
  });

  it('a failed wiring keeps the certificate and retries the wiring', async () => {
    // `MESH_INTERFACE → The IP certificate` — "A listener that
    // fails to come back is tried again `CERT_RETRY_MS` later under
    // the certificate already obtained, with no new one asked for
    // before that one's half-life". The obtained certificate's
    // line fires before any wiring; a wiring that fails fires a
    // `listener failed to come back` line; a wire retry obtains
    // nothing, so it prints no `certificate obtained` line.
    const now = 15_000_000_000_000;
    vi.setSystemTime(now);
    const good = cert(now, now + 10 * 3_600_000); // half-life at 5 h
    let obtains = 0;
    const source: CertificateSource = {
      async current() {
        return null;
      },
      async obtain() {
        obtains++;
        return good;
      },
    };
    const libp2p = makeLibp2p();
    const tm = libp2p.components.transportManager;
    const origListen = tm.listen.bind(tm);
    let listenRejects = 1;
    tm.listen = async (mas: unknown[]) => {
      if (listenRejects > 0) {
        listenRejects--;
        throw new Error('port 443 in use');
      }
      await origListen(mas);
    };
    const renewal = startWssRenewal(libp2p as unknown as Libp2p, { ip: '127.0.0.1', port: 443, source }, {
      cert: null,
    });
    try {
      // First attempt fires at once: `obtain()` lands `good`, the
      // obtained line fires before wiring, the wiring rejects, the
      // wiring-failure line fires.
      await vi.advanceTimersByTimeAsync(100);
      const linesAfter1 = (errSpy!.mock.calls as unknown[][])
        .map((c2) => c2.map(String).join(' '));
      const obtainedAfter1 = linesAfter1.filter((l) =>
        l.startsWith('wss: certificate obtained,'),
      );
      expect(obtainedAfter1.length).toBe(1);
      expect(obtainedAfter1[0]).toBe(
        `wss: certificate obtained, notAfter ${new Date(good.notAfter).toISOString()}`,
      );
      const wireFailAfter1 = linesAfter1.filter((l) =>
        l.startsWith('wss: listener failed to come back:'),
      );
      expect(wireFailAfter1.length).toBe(1);
      expect(wireFailAfter1[0]).toContain('port 443 in use');
      expect(wireFailAfter1[0]).toContain('next try');
      // No renewal-failed line — the obtain succeeded.
      expect(linesAfter1.filter((l) => l.startsWith('wss: renewal failed:')).length).toBe(0);
      expect(obtains).toBe(1);

      // At `+ CERT_RETRY_MS`: the retry wires the same certificate;
      // no fresh `obtain()`, so no new `certificate obtained` line.
      await vi.advanceTimersByTimeAsync(CERT_RETRY_MS + 1_000);
      expect(obtains).toBe(1);
      expect(tm.added.length).toBe(2);
      const addedTransport = tm.added[tm.added.length - 1] as {
        [Symbol.toStringTag]?: string;
      };
      expect(addedTransport[Symbol.toStringTag]).toBe('@libp2p/websockets');
      // The wired listener's address carries the port the driver
      // was built with — the wiring went through the same path.
      const lastListened = tm.listened[tm.listened.length - 1]!;
      expect(String(lastListened[0])).toContain('/tcp/443/tls/ws');

      const linesAfter2 = (errSpy!.mock.calls as unknown[][])
        .map((c2) => c2.map(String).join(' '));
      // Still exactly one `certificate obtained` line.
      const obtainedAfter2 = linesAfter2.filter((l) =>
        l.startsWith('wss: certificate obtained,'),
      );
      expect(obtainedAfter2.length).toBe(1);
      // The wire-success line fires.
      const wiredAfter2 = linesAfter2.filter((l) =>
        l.includes('wss: listener wired after retry succeeded'),
      );
      expect(wiredAfter2.length).toBe(1);
    } finally {
      renewal.stop();
    }
  });

  it('the stop marks the listener down before it waits on close', async () => {
    // `MESH_INTERFACE → The IP certificate` — the listener is
    // marked down the moment the stop fires. An `obtain()` landing
    // inside the listener's `close()` await goes through the
    // fresh-listener path, never through `certificate:renew` on a
    // closing listener.
    const now = 16_000_000_000_000;
    vi.setSystemTime(now + 6 * 3_600_000); // clock at 6 h
    const cert1 = cert(now, now + 10 * 3_600_000); // notAfter at 10 h
    const cert2 = cert(now + 10 * 3_600_000, now + 20 * 3_600_000);
    let releaseClose: (() => void) | null = null;
    let resolveObtain: ((c: IpCertificate) => void) | null = null;
    const source: CertificateSource = {
      async current() {
        return cert1;
      },
      async obtain() {
        return new Promise<IpCertificate>((r) => {
          resolveObtain = r;
        });
      },
    };
    const libp2p = makeLibp2p();
    // Seed a listener whose first `close()` holds until the test
    // releases it; a later call (the fresh-listener path's `remove`
    // calls `close()` again on an already-closing listener) returns
    // at once.
    let closeStarted = false;
    const slowListener: MockListener = {
      getAddrs() {
        return [{ toString: () => '/ip4/127.0.0.1/tcp/0/tls/ws' } as unknown as Multiaddr];
      },
      async close() {
        if (closeStarted) return;
        closeStarted = true;
        await new Promise<void>((r) => {
          releaseClose = r;
        });
        this.closed = true;
      },
      closed: false,
    };
    libp2p.components.transportManager.listeners.push(slowListener);

    const renewal = startWssRenewal(libp2p as unknown as Libp2p, { ip: '127.0.0.1', port: 0, source }, {
      cert: cert1,
    });
    try {
      // Advance to the stop at `notAfter`: the listener's close
      // starts, but is held by the test.
      await vi.advanceTimersByTimeAsync(4 * 3_600_000 + 10 * 1_000);
      expect(releaseClose).not.toBeNull();
      expect(slowListener.closed).toBe(false);

      // The attempt timer fired an attempt (obtain started);
      // resolve `obtain()` while close is still pending.
      expect(resolveObtain).not.toBeNull();
      resolveObtain!(cert2);
      // Give the attempt tick a microtask to run its success
      // branch — it should pick the fresh-listener path.
      await vi.advanceTimersByTimeAsync(10);

      // No `certificate:renew` dispatched (listener was marked down
      // first).
      const renewDispatches = libp2p.components.events.dispatched.filter(
        (d) => d.name === 'certificate:renew',
      );
      expect(renewDispatches.length).toBe(0);
      // The fresh-listener path ran: `remove` + `add` + `listen`.
      expect(libp2p.components.transportManager.removed).toContain('@libp2p/websockets');
      expect(libp2p.components.transportManager.added.length).toBeGreaterThanOrEqual(1);

      releaseClose!();
    } finally {
      renewal.stop();
    }
  });

  it('the stop follows current when a wire retry succeeds', async () => {
    // `MESH_INTERFACE → The IP certificate` — "a failed attempt is
    // retried at the later of `CERT_RETRY_MS` after it and the time
    // the authority's `Retry-After` names". A wire retry serves the
    // new certificate; the stop then follows that certificate to
    // its own `notAfter`, so the listener closes on time even when
    // the first wiring failed.
    const now = 17_000_000_000_000;
    vi.setSystemTime(now);
    const good = cert(now, now + 10 * 3_600_000); // notAfter at 10 h, half-life at 5 h
    let obtains = 0;
    const source: CertificateSource = {
      async current() {
        return null;
      },
      async obtain() {
        obtains++;
        if (obtains === 1) return good;
        throw new Error('ACME down');
      },
    };
    const libp2p = makeLibp2p();
    const tm = libp2p.components.transportManager;
    const origListen = tm.listen.bind(tm);
    let listenRejects = 1;
    tm.listen = async (mas: unknown[]) => {
      if (listenRejects > 0) {
        listenRejects--;
        throw new Error('port 443 in use');
      }
      await origListen(mas);
    };
    const renewal = startWssRenewal(libp2p as unknown as Libp2p, { ip: '127.0.0.1', port: 443, source }, {
      cert: null,
    });
    try {
      // First attempt: obtain lands `good`, wire fails.
      await vi.advanceTimersByTimeAsync(100);
      // At `+ CERT_RETRY_MS`: wire retry succeeds.
      await vi.advanceTimersByTimeAsync(CERT_RETRY_MS + 1_000);
      expect(tm.listeners.length).toBe(1);
      // Past `good.notAfter`: the stop closes the listener even
      // though every later `obtain()` fails.
      await vi.advanceTimersByTimeAsync(9 * 3_600_000 + 1_000);
      const stopLines = (errSpy!.mock.calls as unknown[][])
        .map((c2) => c2.map(String).join(' '))
        .filter((l) => l.includes('wss: listener stopped at notAfter'));
      expect(stopLines.length).toBe(1);
      expect(wssClosedCount(libp2p)).toBe(1);
    } finally {
      renewal.stop();
    }
  });
});

describe('initialCertificate — start reads the file alone', () => {
  it('start never asks the authority', async () => {
    // `MESH_INTERFACE → The IP certificate` → "No wait on the
    // certificate authority holds anything else up". `initialCertificate`
    // reads `source.current()` alone: a certificate before `notAfter`
    // serves at start; anything else answers `null` and the renewer
    // asks for one at once after the node is up.
    const now = 13_000_000_000_000;
    const good = cert(now, now + 10 * 3_600_000);
    const expired = cert(now - 20 * 3_600_000, now - 10 * 3_600_000);
    let obtainCalls = 0;

    async function run(current: IpCertificate | null): Promise<IpCertificate | null> {
      const src: CertificateSource = {
        async current() {
          return current;
        },
        async obtain() {
          obtainCalls++;
          throw new Error('obtain should not be called at start');
        },
      };
      return await initialCertificate({
        ip: '127.0.0.1',
        port: 0,
        source: src,
        clock: () => now,
      });
    }

    expect(await run(null)).toBeNull();
    expect(await run(expired)).toBeNull();
    expect(await run(good)).toBe(good);
    expect(obtainCalls).toBe(0);
  });
});
