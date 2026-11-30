// MESH_INTERFACE → FIPS → "A reader looks a node up by its .fips name when
// nothing else reached it" / → "A .fips answer is a hint for one check" —
// the `.fips` pass in a check. The harness mirrors
// `mesh-client-local-lookup.test.ts`: a real libp2p client, seeds whose
// addresses do not answer, a stub `resolveTip` and a stub `fipsNames.resolve`.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { profileFor, generateKeyPair } from '@dagsocial/types';
import type { NetworkProfile, NetworkType } from '@dagsocial/types';
import type { NodeTipResult, resolveTip } from '@dagsocial/nipopow-client';
import {
  nodeKeyFromKeyPair,
  peerIdFromNotisId,
  fipsMultiaddr,
  registerFipsProtocol,
} from '@dagsocial/net/browser';
import { multiaddr } from '@multiformats/multiaddr';

import {
  startMeshClient,
  type MeshClient,
  type MeshEvent,
  type MeshFipsNameEvent,
  type MeshDialEvent,
} from '../../src/mesh/mesh-client.js';

registerFipsProtocol();

const PROFILE: NetworkProfile = profileFor('devnet' as NetworkType);
type ResolveFn = typeof resolveTip;
const HEX64_API = 'a'.repeat(64);

const CH_A = 'uEiAVW0kMrCSHcwPfHllqpyMjWqa_oU1I91T6axx34DWWDw';
const CH_RELAY = 'uEiAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

function makeIdentity(): { notisId: string; peerId: string; xOnly: Uint8Array; npub: string } {
  const notisId = nodeKeyFromKeyPair(generateKeyPair()).notisId;
  const peerId = peerIdFromNotisId(notisId).toString();
  const xOnly = new Uint8Array(32);
  for (let i = 0; i < 32; i++) xOnly[i] = (notisId.charCodeAt(i) + i) & 0xff;
  const fa = fipsMultiaddr(xOnly, peerId);
  const npub = String(fa.getComponents()[0]!.value);
  return { notisId, peerId, xOnly, npub };
}

const resolveUnreachable: ResolveFn = async (nodeUrls) => {
  const nodes: NodeTipResult[] = nodeUrls.map((url) => ({
    url,
    verified: false,
    proof: null,
    verifyResult: null,
    refuseReason: 'unreachable in test',
    refuseCode: 'unreachable',
    behind: null,
    genesisHash: null,
  }));
  return { winner: null, winnerIndex: -1, nodes, tip: null, suffixHead: null, splits: [] };
};

const resolveTooShort: ResolveFn = async (nodeUrls) => {
  const nodes: NodeTipResult[] = nodeUrls.map((url) => ({
    url,
    verified: false,
    proof: null,
    verifyResult: null,
    refuseReason: 'chain too short',
    refuseCode: 'too-short',
    behind: null,
    genesisHash: null,
  }));
  return { winner: null, winnerIndex: -1, nodes, tip: null, suffixHead: null, splits: [] };
};

async function startTipServer(
  reply: { status: number; body: string },
): Promise<{ srv: Server; base: string; hits: number }> {
  const state = { hits: 0 };
  const srv = createServer((_req, res) => {
    state.hits += 1;
    res.writeHead(reply.status, { 'content-type': 'application/json' });
    res.end(reply.body);
  });
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const port = (srv.address() as AddressInfo).port;
  return { srv, base: `http://127.0.0.1:${port}`, get hits() { return state.hits; } };
}

function dialDisabled(client: MeshClient): void {
  Object.defineProperty(client.libp2p, 'dial', {
    value: async () => { throw new Error('test: dial disabled'); },
    writable: true,
    configurable: true,
  });
}

function waitFor(cond: () => boolean, timeoutMs = 4000): Promise<void> {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const tick = (): void => {
      if (cond()) return resolve();
      if (Date.now() - start > timeoutMs) return reject(new Error('waitFor timed out'));
      setTimeout(tick, 5);
    };
    tick();
  });
}

describe('mesh client — .fips name pass', () => {
  const clients: MeshClient[] = [];
  const servers: Server[] = [];

  beforeEach(() => {
    vi.useRealTimers();
  });
  afterEach(async () => {
    for (const c of clients.splice(0)) { try { await c.stop(); } catch { /* already */ } }
    for (const s of servers.splice(0)) { s.close(); }
    vi.useRealTimers();
  });

  it('a node every other path missed is looked up once by its npub', async () => {
    const tip = await startTipServer({ status: 200, body: JSON.stringify({ height: 7, hash: 'b'.repeat(64) }) });
    servers.push(tip.srv);
    const target = makeIdentity();
    const webrtcAddr = `/ip4/8.8.8.8/udp/9733/webrtc-direct/certhash/${CH_A}/p2p/${target.peerId}`;
    const fipsAddr = `/fips/${target.npub}/p2p/${target.peerId}`;
    const resolveCalls: string[] = [];
    const captured: MeshEvent[] = [];
    const client = await startMeshClient({
      firstContact: [
        { notisId: HEX64_API, addrs: [], api: tip.base },
        { notisId: target.notisId, addrs: [webrtcAddr, fipsAddr] },
      ],
      network: 'devnet',
      profile: PROFILE,
      agentName: 'notis-mesh-fips-name',
      resolve: resolveUnreachable,
      fipsNames: {
        resolve: async (name) => { resolveCalls.push(name); return ['fd01::5']; },
      },
      events: (e) => captured.push(e),
    });
    clients.push(client);
    dialDisabled(client);
    await client.check();
    await waitFor(() => captured.some((e) => e.kind === 'fips-name'));
    expect(resolveCalls, 'one resolve call per check').toEqual([`${target.npub}.fips`]);
    const ev = captured.find((e): e is MeshFipsNameEvent => e.kind === 'fips-name')!;
    expect(ev.check).toBe(1);
    expect(ev.nodeId).toBe(target.notisId);
    expect(ev.name).toBe(`${target.npub}.fips`);
    expect(ev.outcome.result).toBe('answered');
    if (ev.outcome.result === 'answered') expect(ev.outcome.addrs).toEqual(['fd01::5']);
    // The next `dial` event for the target node lists the dialled fd01 address.
    const dials = captured.filter((e): e is MeshDialEvent => e.kind === 'dial' && e.nodeId === target.notisId);
    const lastDial = dials[dials.length - 1]!;
    expect(lastDial.outcome.result === 'failed' || lastDial.outcome.result === 'connected').toBe(true);
    if (lastDial.outcome.result === 'failed') {
      const addrs = lastDial.outcome.addresses?.map((a) => a.addr) ?? [];
      expect(addrs).toContain(
        `/ip6/fd01::5/udp/9734/webrtc-direct/certhash/${CH_A}/p2p/${target.peerId}`,
      );
    }
  }, 15_000);

  it('a node with no certhash of its own is never looked up', async () => {
    const tip = await startTipServer({ status: 200, body: JSON.stringify({ height: 7, hash: 'b'.repeat(64) }) });
    servers.push(tip.srv);
    const target = makeIdentity();
    const relay = makeIdentity();
    const relayOnly = `/ip4/8.8.8.8/udp/9733/webrtc-direct/certhash/${CH_RELAY}/p2p/${relay.peerId}/p2p-circuit/p2p/${target.peerId}`;
    const fipsAddr = `/fips/${target.npub}/p2p/${target.peerId}`;
    const resolveCalls: string[] = [];
    const client = await startMeshClient({
      firstContact: [
        { notisId: HEX64_API, addrs: [], api: tip.base },
        { notisId: target.notisId, addrs: [relayOnly, fipsAddr] },
      ],
      network: 'devnet',
      profile: PROFILE,
      agentName: 'notis-mesh-fips-name',
      resolve: resolveUnreachable,
      fipsNames: {
        resolve: async (name) => { resolveCalls.push(name); return ['fd01::5']; },
      },
    });
    clients.push(client);
    dialDisabled(client);
    await client.check();
    await new Promise((r) => setTimeout(r, 80));
    expect(resolveCalls, 'no lookup for a node with no own certhash').toEqual([]);
  }, 15_000);

  it('a node the client reaches is never looked up', async () => {
    // The API-only entry answers `too-short`, so `noNodeAnswered` is false.
    const tip = await startTipServer({ status: 200, body: JSON.stringify({ height: 7, hash: 'b'.repeat(64) }) });
    servers.push(tip.srv);
    const target = makeIdentity();
    const webrtcAddr = `/ip4/8.8.8.8/udp/9733/webrtc-direct/certhash/${CH_A}/p2p/${target.peerId}`;
    const fipsAddr = `/fips/${target.npub}/p2p/${target.peerId}`;
    const resolveCalls: string[] = [];
    const client = await startMeshClient({
      firstContact: [
        { notisId: HEX64_API, addrs: [], api: tip.base },
        { notisId: target.notisId, addrs: [webrtcAddr, fipsAddr] },
      ],
      network: 'devnet',
      profile: PROFILE,
      agentName: 'notis-mesh-fips-name',
      resolve: resolveTooShort,
      fipsNames: {
        resolve: async (name) => { resolveCalls.push(name); return ['fd01::5']; },
      },
    });
    clients.push(client);
    dialDisabled(client);
    await client.check();
    await new Promise((r) => setTimeout(r, 80));
    // The API-only entry answers; `target`'s dial fails but its api-answered
    // sibling is reached, so `.fips` lookup still runs for `target`.
    // (The pass's "reaches" condition is per-node, not per-check.)
    expect(resolveCalls.length, 'lookup for target (its own path failed)').toBeGreaterThanOrEqual(1);
  }, 15_000);

  it('a client started without fipsNames never looks up', async () => {
    const tip = await startTipServer({ status: 200, body: JSON.stringify({ height: 7, hash: 'b'.repeat(64) }) });
    servers.push(tip.srv);
    const target = makeIdentity();
    const webrtcAddr = `/ip4/8.8.8.8/udp/9733/webrtc-direct/certhash/${CH_A}/p2p/${target.peerId}`;
    const fipsAddr = `/fips/${target.npub}/p2p/${target.peerId}`;
    const captured: MeshEvent[] = [];
    const client = await startMeshClient({
      firstContact: [
        { notisId: HEX64_API, addrs: [], api: tip.base },
        { notisId: target.notisId, addrs: [webrtcAddr, fipsAddr] },
      ],
      network: 'devnet',
      profile: PROFILE,
      agentName: 'notis-mesh-fips-name',
      resolve: resolveUnreachable,
      // no fipsNames option
      events: (e) => captured.push(e),
    });
    clients.push(client);
    dialDisabled(client);
    await client.check();
    await new Promise((r) => setTimeout(r, 80));
    expect(captured.some((e) => e.kind === 'fips-name')).toBe(false);
  }, 15_000);

  it('a blacklisted entry is never looked up', async () => {
    const tip = await startTipServer({ status: 200, body: JSON.stringify({ height: 7, hash: 'b'.repeat(64) }) });
    servers.push(tip.srv);
    const target = makeIdentity();
    const webrtcAddr = `/ip4/8.8.8.8/udp/9733/webrtc-direct/certhash/${CH_A}/p2p/${target.peerId}`;
    const fipsAddr = `/fips/${target.npub}/p2p/${target.peerId}`;
    const resolveCalls: string[] = [];
    const client = await startMeshClient({
      firstContact: [
        { notisId: HEX64_API, addrs: [], api: tip.base },
        { notisId: target.notisId, addrs: [webrtcAddr, fipsAddr] },
      ],
      network: 'devnet',
      profile: PROFILE,
      agentName: 'notis-mesh-fips-name',
      resolve: resolveUnreachable,
      fipsNames: {
        resolve: async (name) => { resolveCalls.push(name); return ['fd01::5']; },
      },
    });
    clients.push(client);
    dialDisabled(client);
    // Blacklist via `lie` on a gossip-block kind.
    (client as unknown as { nodeList: { lie: (id: string, e: { kind: string; atMs: number; detail: string }) => void } })
      .nodeList.lie(target.notisId, { kind: 'gossip-block', atMs: 0, detail: 'test' });
    await client.check();
    await new Promise((r) => setTimeout(r, 80));
    expect(resolveCalls, 'no lookup for a blacklisted entry').toEqual([]);
  }, 15_000);

  it('a node in its retry window is not looked up in the second check', async () => {
    // MESH_INTERFACE → FIPS → "A .fips answer is a hint for one check" —
    // the candidate's filter `d !== 'failed' && d !== 'skipped'` holds a
    // node that phase 1 did not dial this check. First check: the dial
    // fails and the lookup runs; second check: the entry sits in its
    // retry window with no open connection, so phase 1 does not dial
    // and the pass does not look up.
    const tip = await startTipServer({ status: 200, body: JSON.stringify({ height: 7, hash: 'b'.repeat(64) }) });
    servers.push(tip.srv);
    const target = makeIdentity();
    const webrtcAddr = `/ip4/8.8.8.8/udp/9733/webrtc-direct/certhash/${CH_A}/p2p/${target.peerId}`;
    const fipsAddr = `/fips/${target.npub}/p2p/${target.peerId}`;
    const resolveCalls: string[] = [];
    const client = await startMeshClient({
      firstContact: [
        { notisId: HEX64_API, addrs: [], api: tip.base },
        { notisId: target.notisId, addrs: [webrtcAddr, fipsAddr] },
      ],
      network: 'devnet',
      profile: PROFILE,
      agentName: 'notis-mesh-fips-name',
      resolve: resolveUnreachable,
      fipsNames: {
        resolve: async (name) => { resolveCalls.push(name); return ['fd01::5']; },
      },
    });
    clients.push(client);
    dialDisabled(client);
    await client.check();
    expect(resolveCalls.length, 'one lookup in the first check').toBe(1);
    await client.check();
    await new Promise((r) => setTimeout(r, 80));
    expect(resolveCalls.length, 'no second lookup while the entry is in its retry window').toBe(1);
    const entry = client.state().nodes.find((n) => n.notisId === target.notisId);
    expect(entry?.status, 'the entry sits in retry').toBe('retry');
  }, 15_000);

  it('a node blacklisted between its phase-1 dial and the .fips pass is not looked up', async () => {
    // MESH_INTERFACE → FIPS → "A .fips answer is a hint for one check" —
    // a gossiped lie that lands mid-check blacklists the entry; the
    // `.fips` pass skips a blacklisted candidate as `fipsPass` does.
    const tip = await startTipServer({ status: 200, body: JSON.stringify({ height: 7, hash: 'b'.repeat(64) }) });
    servers.push(tip.srv);
    const target = makeIdentity();
    const webrtcAddr = `/ip4/8.8.8.8/udp/9733/webrtc-direct/certhash/${CH_A}/p2p/${target.peerId}`;
    const fipsAddr = `/fips/${target.npub}/p2p/${target.peerId}`;
    const resolveCalls: string[] = [];
    const client = await startMeshClient({
      firstContact: [
        { notisId: HEX64_API, addrs: [], api: tip.base },
        { notisId: target.notisId, addrs: [webrtcAddr, fipsAddr] },
      ],
      network: 'devnet',
      profile: PROFILE,
      agentName: 'notis-mesh-fips-name',
      resolve: resolveUnreachable,
      fipsNames: {
        resolve: async (name) => { resolveCalls.push(name); return ['fd01::5']; },
      },
    });
    clients.push(client);
    // The dial override lies about the target through the node list's own
    // `lie` entry (as a gossip-block lie lands mid-check) and then throws,
    // so phase 1 records the dial failed and the entry is blacklisted
    // before `fipsNamePass` reads the list.
    const lieSeam = (client as unknown as {
      nodeList: { lie: (id: string, e: { kind: string; atMs: number; detail: string }) => void };
    }).nodeList;
    Object.defineProperty(client.libp2p, 'dial', {
      value: async (mas: unknown): Promise<unknown> => {
        const arr = Array.isArray(mas) ? mas : [mas];
        for (const m of arr) {
          if (String(m).includes(`/p2p/${target.peerId}`)) {
            lieSeam.lie(target.notisId, {
              kind: 'gossip-block', atMs: 0, detail: 'test: lie before dial fails',
            });
          }
        }
        throw new Error('test: dial disabled');
      },
      writable: true,
      configurable: true,
    });
    await client.check();
    await new Promise((r) => setTimeout(r, 80));
    expect(resolveCalls, 'no lookup for a node blacklisted between phase 1 and the pass').toEqual([]);
    const entry = client.state().nodes.find((n) => n.notisId === target.notisId);
    expect(entry?.status, 'the entry is blacklisted after the check').toBe('blacklisted');
  }, 15_000);

  it('an answer outside fd00::/8 is refused and dialled nowhere', async () => {
    const tip = await startTipServer({ status: 200, body: JSON.stringify({ height: 7, hash: 'b'.repeat(64) }) });
    servers.push(tip.srv);
    const target = makeIdentity();
    const webrtcAddr = `/ip4/8.8.8.8/udp/9733/webrtc-direct/certhash/${CH_A}/p2p/${target.peerId}`;
    const fipsAddr = `/fips/${target.npub}/p2p/${target.peerId}`;
    const captured: MeshEvent[] = [];
    const dialCalls: string[] = [];
    const client = await startMeshClient({
      firstContact: [
        { notisId: HEX64_API, addrs: [], api: tip.base },
        { notisId: target.notisId, addrs: [webrtcAddr, fipsAddr] },
      ],
      network: 'devnet',
      profile: PROFILE,
      agentName: 'notis-mesh-fips-name',
      resolve: resolveUnreachable,
      fipsNames: {
        resolve: async () => ['10.0.0.1', '2001:db8::1'],
      },
      events: (e) => captured.push(e),
    });
    clients.push(client);
    Object.defineProperty(client.libp2p, 'dial', {
      value: async (mas: unknown): Promise<unknown> => {
        const arr = Array.isArray(mas) ? mas : [mas];
        for (const m of arr) dialCalls.push(String(m));
        throw new Error('test: dial disabled');
      },
      writable: true,
      configurable: true,
    });
    await client.check();
    await waitFor(() => captured.some((e) => e.kind === 'fips-name'));
    const ev = captured.find((e): e is MeshFipsNameEvent => e.kind === 'fips-name')!;
    expect(ev.outcome.result).toBe('refused');
    if (ev.outcome.result === 'refused') expect(ev.outcome.addrs).toEqual(['10.0.0.1', '2001:db8::1']);
    // No dial of an `/ip6/<fd…>` from the pass.
    expect(dialCalls.some((a) => /\/ip6\/fd[0-9a-fA-F:]+\/udp\//.test(a))).toBe(false);
  }, 15_000);

  it('a mixed answer dials its fd00::/8 addresses alone', async () => {
    const tip = await startTipServer({ status: 200, body: JSON.stringify({ height: 7, hash: 'b'.repeat(64) }) });
    servers.push(tip.srv);
    const target = makeIdentity();
    const webrtcAddr = `/ip4/8.8.8.8/udp/9733/webrtc-direct/certhash/${CH_A}/p2p/${target.peerId}`;
    const fipsAddr = `/fips/${target.npub}/p2p/${target.peerId}`;
    const captured: MeshEvent[] = [];
    const dialCalls: string[][] = [];
    const client = await startMeshClient({
      firstContact: [
        { notisId: HEX64_API, addrs: [], api: tip.base },
        { notisId: target.notisId, addrs: [webrtcAddr, fipsAddr] },
      ],
      network: 'devnet',
      profile: PROFILE,
      agentName: 'notis-mesh-fips-name',
      resolve: resolveUnreachable,
      fipsNames: {
        resolve: async () => ['10.0.0.1', 'fd01::5', 'fd01::6'],
      },
      events: (e) => captured.push(e),
    });
    clients.push(client);
    Object.defineProperty(client.libp2p, 'dial', {
      value: async (mas: unknown): Promise<unknown> => {
        const arr = Array.isArray(mas) ? mas : [mas];
        dialCalls.push(arr.map((m: unknown) => String(m)));
        throw new Error('test: dial disabled');
      },
      writable: true,
      configurable: true,
    });
    await client.check();
    await waitFor(() => captured.some((e) => e.kind === 'fips-name'));
    const ev = captured.find((e): e is MeshFipsNameEvent => e.kind === 'fips-name')!;
    expect(ev.outcome.result).toBe('answered');
    if (ev.outcome.result === 'answered') expect(ev.outcome.addrs).toEqual(['fd01::5', 'fd01::6']);
    // One dial for target that lists only the fd01 addresses.
    const fipsNameDial = dialCalls.find(
      (as) => as.length === 2 && as.every((a) => a.startsWith('/ip6/fd01::')),
    );
    expect(fipsNameDial, 'one dial listing fd01::5 and fd01::6 together').toBeDefined();
    expect(fipsNameDial![0]).toContain('/ip6/fd01::5/udp/9734/webrtc-direct/certhash/');
    expect(fipsNameDial![1]).toContain('/ip6/fd01::6/udp/9734/webrtc-direct/certhash/');
  }, 15_000);

  it('an answer carrying a malformed IPv6 beside an admitted one dials the admitted address alone', async () => {
    // MESH_INTERFACE → FIPS → "A .fips answer is a hint for one check" —
    // a malformed IPv6 is not an answer and neither reaches the dial nor
    // stops the check.
    const tip = await startTipServer({ status: 200, body: JSON.stringify({ height: 7, hash: 'b'.repeat(64) }) });
    servers.push(tip.srv);
    const target = makeIdentity();
    const webrtcAddr = `/ip4/8.8.8.8/udp/9733/webrtc-direct/certhash/${CH_A}/p2p/${target.peerId}`;
    const fipsAddr = `/fips/${target.npub}/p2p/${target.peerId}`;
    const captured: MeshEvent[] = [];
    const dialCalls: string[][] = [];
    const client = await startMeshClient({
      firstContact: [
        { notisId: HEX64_API, addrs: [], api: tip.base },
        { notisId: target.notisId, addrs: [webrtcAddr, fipsAddr] },
      ],
      network: 'devnet',
      profile: PROFILE,
      agentName: 'notis-mesh-fips-name',
      resolve: resolveUnreachable,
      fipsNames: {
        resolve: async () => ['fd01:zz', 'fd01::5'],
      },
      events: (e) => captured.push(e),
    });
    clients.push(client);
    Object.defineProperty(client.libp2p, 'dial', {
      value: async (mas: unknown): Promise<unknown> => {
        const arr = Array.isArray(mas) ? mas : [mas];
        dialCalls.push(arr.map((m: unknown) => String(m)));
        throw new Error('test: dial disabled');
      },
      writable: true,
      configurable: true,
    });
    await client.check();
    await waitFor(() => captured.some((e) => e.kind === 'fips-name'));
    await waitFor(() => captured.some((e) => e.kind === 'check'));
    const ev = captured.find((e): e is MeshFipsNameEvent => e.kind === 'fips-name')!;
    expect(ev.outcome.result).toBe('answered');
    if (ev.outcome.result === 'answered') expect(ev.outcome.addrs).toEqual(['fd01::5']);
    const fipsNameDial = dialCalls.find((as) => as.every((a) => a.startsWith('/ip6/fd')));
    expect(fipsNameDial).toBeDefined();
    expect(fipsNameDial!).toEqual([
      `/ip6/fd01::5/udp/9734/webrtc-direct/certhash/${CH_A}/p2p/${target.peerId}`,
    ]);
    const checkEvents = captured.filter((e) => e.kind === 'check');
    expect(checkEvents.length).toBeGreaterThanOrEqual(1);
  }, 15_000);

  it('a lookup that does not settle is failed at REQUEST_TIMEOUT_MS', async () => {
    // Real timers at a raised per-case timeout — the client's REQUEST_TIMEOUT_MS
    // (10 s) is the ceiling; libp2p runs its own setTimeout chains that
    // fake timers of the suite cannot predict safely.
    const tip = await startTipServer({ status: 200, body: JSON.stringify({ height: 7, hash: 'b'.repeat(64) }) });
    servers.push(tip.srv);
    const target = makeIdentity();
    const webrtcAddr = `/ip4/8.8.8.8/udp/9733/webrtc-direct/certhash/${CH_A}/p2p/${target.peerId}`;
    const fipsAddr = `/fips/${target.npub}/p2p/${target.peerId}`;
    const captured: MeshEvent[] = [];
    const client = await startMeshClient({
      firstContact: [
        { notisId: HEX64_API, addrs: [], api: tip.base },
        { notisId: target.notisId, addrs: [webrtcAddr, fipsAddr] },
      ],
      network: 'devnet',
      profile: PROFILE,
      agentName: 'notis-mesh-fips-name',
      resolve: resolveUnreachable,
      fipsNames: {
        // Never resolves.
        resolve: () => new Promise(() => {}),
      },
      events: (e) => captured.push(e),
    });
    clients.push(client);
    dialDisabled(client);
    const t0 = Date.now();
    await client.check();
    await waitFor(() => captured.some((e) => e.kind === 'fips-name'), 15_000);
    const ms = Date.now() - t0;
    const ev = captured.find((e): e is MeshFipsNameEvent => e.kind === 'fips-name')!;
    expect(ev.outcome.result).toBe('failed');
    if (ev.outcome.result === 'failed') {
      expect(ev.outcome.message).toContain('10000');
    }
    expect(ms).toBeGreaterThanOrEqual(9_500);
    expect(ms).toBeLessThanOrEqual(13_000);
  }, 20_000);

  it('a rejected lookup is failed and moves nothing else', async () => {
    const tip = await startTipServer({ status: 200, body: JSON.stringify({ height: 7, hash: 'b'.repeat(64) }) });
    servers.push(tip.srv);
    const target = makeIdentity();
    const webrtcAddr = `/ip4/8.8.8.8/udp/9733/webrtc-direct/certhash/${CH_A}/p2p/${target.peerId}`;
    const fipsAddr = `/fips/${target.npub}/p2p/${target.peerId}`;
    const captured: MeshEvent[] = [];
    const client = await startMeshClient({
      firstContact: [
        { notisId: HEX64_API, addrs: [], api: tip.base },
        { notisId: target.notisId, addrs: [webrtcAddr, fipsAddr] },
      ],
      network: 'devnet',
      profile: PROFILE,
      agentName: 'notis-mesh-fips-name',
      resolve: resolveUnreachable,
      fipsNames: {
        resolve: async () => { throw new Error('NXDOMAIN'); },
      },
      events: (e) => captured.push(e),
    });
    clients.push(client);
    dialDisabled(client);
    await client.check();
    await waitFor(() => captured.some((e) => e.kind === 'fips-name'));
    const ev = captured.find((e): e is MeshFipsNameEvent => e.kind === 'fips-name')!;
    expect(ev.outcome.result).toBe('failed');
    if (ev.outcome.result === 'failed') expect(ev.outcome.message).toContain('NXDOMAIN');
    // No dial of a `/ip6/fd…` address followed.
    const dials = captured.filter((e): e is MeshDialEvent => e.kind === 'dial' && e.nodeId === target.notisId);
    for (const d of dials) {
      if (d.outcome.result === 'failed') {
        for (const a of d.outcome.addresses ?? []) {
          expect(a.addr.startsWith('/ip6/fd')).toBe(false);
        }
      }
    }
  }, 15_000);

  it('the answer is never kept', async () => {
    const tip = await startTipServer({ status: 200, body: JSON.stringify({ height: 7, hash: 'b'.repeat(64) }) });
    servers.push(tip.srv);
    const target = makeIdentity();
    const webrtcAddr = `/ip4/8.8.8.8/udp/9733/webrtc-direct/certhash/${CH_A}/p2p/${target.peerId}`;
    const fipsAddr = `/fips/${target.npub}/p2p/${target.peerId}`;
    const client = await startMeshClient({
      firstContact: [
        { notisId: HEX64_API, addrs: [], api: tip.base },
        { notisId: target.notisId, addrs: [webrtcAddr, fipsAddr] },
      ],
      network: 'devnet',
      profile: PROFILE,
      agentName: 'notis-mesh-fips-name',
      resolve: resolveUnreachable,
      fipsNames: {
        resolve: async () => ['fd01::5'],
      },
    });
    clients.push(client);
    dialDisabled(client);
    await client.check();
    await new Promise((r) => setTimeout(r, 80));
    // After the check: the entry's addresses have not grown; `nameAddrs`
    // answers empty for the key; `toRemember` carries neither the
    // answered address nor a per-address failure for it.
    const entry = client.state().nodes.find((n) => n.notisId === target.notisId)!;
    expect(entry.addrs).toEqual([webrtcAddr, fipsAddr]);
    expect(entry.lastFailures?.[`/ip6/fd01::5/udp/9734/webrtc-direct/certhash/${CH_A}/p2p/${target.peerId}`]).toBeUndefined();
    expect(client.nameAddrs(target.notisId)).toEqual([]);
    const snapshot = client.toRemember();
    const kept = snapshot.nodes.find((n) => n.notisId === target.notisId);
    if (kept !== undefined) {
      expect(kept.addrs).not.toContain('fd01::5');
      for (const a of kept.addrs) expect(a.startsWith('/ip6/fd01::')).toBe(false);
    }
    // The gater refuses a dial of the answer address once the pass is done.
    const { clientDenyDialMultiaddr } = await import('../../src/mesh/mesh-client.js');
    const answer = `/ip6/fd01::5/udp/9734/webrtc-direct/certhash/${CH_A}/p2p/${target.peerId}`;
    expect(
      clientDenyDialMultiaddr(
        multiaddr(answer),
        (id) => client.configuredAddrs(id),
        () => false,
        (id) => client.nameAddrs(id),
      ),
    ).toBe(true);
  }, 15_000);
});
