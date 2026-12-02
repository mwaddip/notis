// MESH_INTERFACE → Transports / The IP certificate — a public node's
// secure WebSocket fallback. `WssOptions` names the TLS WebSocket
// listener's bind address, the certificate source and (for tests) the
// clock the renewal driver reads. `startWssRenewal` drives two timers
// of its own — the attempt and the stop — against a running libp2p
// host: a success with the listener up swaps the certificate in place
// via `certificate:renew`; with the listener down it wires a fresh
// listener through `transportManager.remove` + `.add` + `.listen`.
// A wiring that fails keeps the certificate as `current` and the
// retry runs the wiring again with it, no new certificate asked for
// while that one holds. Node-only: libp2p's node-side WebSocket
// transport drives Node's https server.

import { webSockets, type WebSocketsComponents } from '@libp2p/websockets';
import type { Libp2p, Listener } from '@libp2p/interface';
import { multiaddr } from '@multiformats/multiaddr';
import { isIPv6 } from 'node:net';
import {
  AcmeRefusedError,
  nextAttemptMs,
  renewAtMs,
  retryAtAfter,
  type CertificateSource,
  type IpCertificate,
} from './acme.js';

export interface WssOptions {
  readonly port: number;
  readonly ip: string;
  readonly source: CertificateSource;
  readonly clock?: () => number;
}

export interface WssRenewal {
  stop(): void;
}

/**
 * `setTimeout` fires immediately on a delay above `2^31 − 1` ms
 * (≈24.8 days): on a long-lived certificate the renewer would spin
 * against the CA. Cap every schedule at this boundary; both the
 * attempt timer and the stop timer re-arm when a capped tick fires.
 */
const MAX_TIMEOUT_MS = 0x7fff_ffff;

/**
 * The transport tag libp2p's transport manager keys the WebSocket
 * transport under (`@libp2p/websockets`'s own `Symbol.toStringTag`).
 * libp2p's transport manager refuses a second transport under one
 * tag; `remove` closes any listeners it holds under this tag, so a
 * fresh `add` passes.
 */
const WS_TRANSPORT_TAG = '@libp2p/websockets';

/**
 * `MESH_INTERFACE → Place in the workspace / Transports` — reach into
 * the libp2p transport manager's listener map to pick out the WSS
 * listener by its address. The field is `public` on the concrete
 * `Libp2pClass` though it is absent from the exported interface, so
 * the type seam is narrowed here. If either `components.events` or
 * `components.transportManager` is absent the function throws — the
 * driver carries no silent fallback, because a stub `?.` would leave
 * renewal doing nothing while the node reads normal.
 */
interface Libp2pInternals {
  events: {
    safeDispatchEvent(name: string, event: { detail: unknown }): void;
  };
  transportManager: {
    getListeners(): Listener[];
    add(t: unknown): void;
    listen(mas: unknown[]): Promise<void>;
    remove(key: string): Promise<void>;
  };
}

function resolveInternals(libp2p: Libp2p): Libp2pInternals {
  const inner = libp2p as unknown as { components?: Partial<Libp2pInternals> };
  const events = inner.components?.events;
  const transportManager = inner.components?.transportManager;
  if (events === undefined || transportManager === undefined) {
    throw new Error(
      'wss: libp2p.components.{events,transportManager} not reachable — a libp2p release moved the surface',
    );
  }
  return { events, transportManager } as Libp2pInternals;
}

function findWssListener(internals: Libp2pInternals): Listener | null {
  for (const l of internals.transportManager.getListeners()) {
    for (const a of l.getAddrs()) {
      if (a.toString().includes('/tls/ws')) return l;
    }
  }
  return null;
}

/**
 * `MESH_INTERFACE → The IP certificate` — load the certificate the
 * WSS listener starts under. Reads `source.current()` alone: a
 * certificate before `notAfter` serves at start, anything else
 * returns `null` so the node starts without the WSS listener and the
 * renewer asks for one at once. The `clock` option is for tests.
 */
export async function initialCertificate(
  opts: WssOptions,
): Promise<IpCertificate | null> {
  const clock = opts.clock ?? Date.now;
  const existing = await opts.source.current();
  if (existing !== null && clock() < existing.notAfter) return existing;
  return null;
}

/**
 * `MESH_INTERFACE → The IP certificate` → "No wait on the certificate
 * authority holds anything else up". The renewer drives two timers of
 * its own — the next attempt and the stop at `notAfter` — against a
 * started libp2p host. Never two attempts at once; the attempts go on
 * after the stop; the first certificate one obtains brings the
 * listener back. With the listener up, a success writes the next
 * certificate through `certificate:renew`, which
 * `@libp2p/websockets@10.1.25` answers by replacing its https server.
 * With the listener down, a success removes any WebSocket transport
 * left registered and adds a fresh one through
 * `transportManager.remove` + `.add` + `.listen`. Each attempt leaves
 * one line in the node's log.
 */
export function startWssRenewal(
  libp2p: Libp2p,
  opts: WssOptions,
  state: { cert: IpCertificate | null },
): WssRenewal {
  const internals = resolveInternals(libp2p);
  const clock = opts.clock ?? Date.now;
  let current: IpCertificate | null = state.cert;
  // The listener is up at start iff the initial certificate wired it
  // through `createLibp2p`; without one the node starts with no WSS
  // listener (`MESH_INTERFACE → The IP certificate → "No wait on the
  // certificate authority holds anything else up"`).
  let listenerUp = state.cert !== null;
  let pendingRetryAtMs: number | null = null;
  let attemptTimer: ReturnType<typeof setTimeout> | null = null;
  let stopTimer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;

  const dispatchRenew = (c: IpCertificate): void => {
    internals.events.safeDispatchEvent('certificate:renew', {
      detail: { cert: c.certPem, key: c.keyPem },
    });
  };

  const wireFreshListener = async (c: IpCertificate): Promise<void> => {
    // Drop the stopped WebSocket transport the manager still holds;
    // the transport manager refuses a second transport under one
    // tag, and `remove` closes the listeners it carries under the
    // tag, so the fresh `add` passes.
    await internals.transportManager.remove(WS_TRANSPORT_TAG);
    const components = (libp2p as unknown as { components: WebSocketsComponents })
      .components;
    const transport = webSockets({
      https: { cert: c.certPem, key: c.keyPem },
    })(components);
    internals.transportManager.add(transport);
    const ipFamily = isIPv6(opts.ip) ? 'ip6' : 'ip4';
    const ma = multiaddr(`/${ipFamily}/${opts.ip}/tcp/${opts.port}/tls/ws`);
    await internals.transportManager.listen([ma]);
    console.error('wss: listener wired after retry succeeded');
  };

  const closeListener = async (): Promise<void> => {
    // Mark the listener down before the await — an `obtain()` landing
    // inside `close()` sees `listenerUp === false` and goes through
    // the fresh-listener path, never dispatching `certificate:renew`
    // to a closing listener.
    listenerUp = false;
    const l = findWssListener(internals);
    if (l === null) return;
    // `WebSocketListener.close` is public API; it is not expected to
    // throw and a surprise is worth seeing, so no `catch` wraps it.
    await l.close();
    console.error('wss: listener stopped at notAfter');
  };

  const scheduleAttempt = (whenMs: number): void => {
    if (stopped) return;
    if (attemptTimer !== null) clearTimeout(attemptTimer);
    const raw = Math.max(0, whenMs - clock());
    const delay = Math.min(raw, MAX_TIMEOUT_MS);
    attemptTimer = setTimeout(() => {
      void attemptTick(whenMs);
    }, delay);
  };

  const scheduleStop = (notAfterMs: number): void => {
    if (stopped) return;
    if (stopTimer !== null) clearTimeout(stopTimer);
    const raw = Math.max(0, notAfterMs - clock());
    const delay = Math.min(raw, MAX_TIMEOUT_MS);
    stopTimer = setTimeout(() => {
      if (stopped) return;
      if (clock() >= notAfterMs) {
        void stopTick();
      } else {
        // Re-arm — the delay is capped at `MAX_TIMEOUT_MS`.
        scheduleStop(notAfterMs);
      }
    }, delay);
  };

  const stopTick = async (): Promise<void> => {
    stopTimer = null;
    if (stopped) return;
    await closeListener();
  };

  const attemptTick = async (targetMs: number): Promise<void> => {
    attemptTimer = null;
    if (stopped) return;
    // The attempt is only due when the clock has reached its
    // target; a capped delay re-arms under `MAX_TIMEOUT_MS`.
    if (clock() < targetMs) {
      scheduleAttempt(targetMs);
      return;
    }
    // `MESH_INTERFACE → The IP certificate` — "A listener that
    // fails to come back is tried again `CERT_RETRY_MS` later under
    // the certificate already obtained, with no new one asked for
    // while that one holds". A held certificate before its
    // half-life with the listener down means the previous wiring
    // failed: retry the wiring under that certificate, no new
    // `obtain()`.
    if (
      !listenerUp
      && current !== null
      && clock() < renewAtMs(current)
    ) {
      let wireError: Error | null = null;
      try {
        await wireFreshListener(current);
        listenerUp = true;
      } catch (e) {
        wireError = e as Error;
      }
      if (stopped) return;
      if (wireError === null) {
        pendingRetryAtMs = null;
        console.error(
          `wss: certificate obtained, notAfter ${new Date(current.notAfter).toISOString()}`,
        );
      } else {
        pendingRetryAtMs = retryAtAfter(clock(), null);
        console.error(
          `wss: renewal failed: wire failed: ${wireError.message}; next attempt ${new Date(pendingRetryAtMs).toISOString()}`,
        );
      }
      scheduleAttempt(nextAttemptMs(current, pendingRetryAtMs));
      return;
    }
    let nextCert: IpCertificate | null = null;
    let refusedRetryAtMs: number | null = null;
    let failureMessage: string | null = null;
    try {
      const got = await opts.source.obtain();
      // A successful `obtain` whose output is still past the
      // half-life (clock skew, a half-spent certificate) would loop
      // the driver against the authority — treat as a failure with
      // no authority `Retry-After`.
      if (clock() >= renewAtMs(got)) {
        failureMessage = 'obtained cert already past the half-life';
      } else {
        nextCert = got;
      }
    } catch (e) {
      if (e instanceof AcmeRefusedError) {
        refusedRetryAtMs = e.retryAtMs;
      }
      failureMessage = (e as Error).message;
    }
    // A `stop()` past the `obtain()` wires nothing: `stopped` is
    // the node shutting down.
    if (stopped) return;
    if (nextCert !== null) {
      // The certificate is on disk the moment `acmeSource.obtain()`
      // returns, so a wiring failure keeps it as `current`: the
      // retry runs the wiring again under the same certificate.
      current = nextCert;
      if (listenerUp) {
        dispatchRenew(nextCert);
        pendingRetryAtMs = null;
        console.error(
          `wss: certificate obtained, notAfter ${new Date(nextCert.notAfter).toISOString()}`,
        );
        scheduleStop(nextCert.notAfter);
      } else {
        let wireError: Error | null = null;
        try {
          await wireFreshListener(nextCert);
          listenerUp = true;
        } catch (e) {
          wireError = e as Error;
        }
        if (stopped) return;
        if (wireError === null) {
          pendingRetryAtMs = null;
          console.error(
            `wss: certificate obtained, notAfter ${new Date(nextCert.notAfter).toISOString()}`,
          );
          scheduleStop(nextCert.notAfter);
        } else {
          pendingRetryAtMs = retryAtAfter(clock(), null);
          console.error(
            `wss: renewal failed: wire failed: ${wireError.message}; next attempt ${new Date(pendingRetryAtMs).toISOString()}`,
          );
          // `scheduleStop` still armed at `nextCert.notAfter` from a
          // prior success if any; nothing new to arm here while the
          // listener is down.
        }
      }
    } else {
      const failureMs = clock();
      pendingRetryAtMs = retryAtAfter(failureMs, refusedRetryAtMs);
      console.error(
        `wss: renewal failed: ${failureMessage}; next attempt ${new Date(pendingRetryAtMs).toISOString()}`,
      );
    }
    scheduleAttempt(nextAttemptMs(current, pendingRetryAtMs));
  };

  if (current !== null) scheduleStop(current.notAfter);
  scheduleAttempt(nextAttemptMs(current, pendingRetryAtMs));

  return {
    stop(): void {
      stopped = true;
      if (attemptTimer !== null) {
        clearTimeout(attemptTimer);
        attemptTimer = null;
      }
      if (stopTimer !== null) {
        clearTimeout(stopTimer);
        stopTimer = null;
      }
    },
  };
}
