// NET_INTERFACE → "A mesh node with `fipsIpv6` is an IPv6 host on the mesh"
// — a `MeshConfig.fipsIpv6 === true` builds a `FipsIpv6Host` from the FIPS
// identity's x-only key, starts it before `createLibp2p`, lists
// `/ip6/<mesh address>/udp/FIPS_IPV6_WEBRTC_PORT/webrtc-direct` with the
// mesh listen, announces nothing of it, and hands it to the stack which
// attaches it to its `FipsNode` after start and stops it in its own `stop`.
// MESH_INTERFACE → FIPS → "The node listens for WebRTC-direct at its mesh
// address and announces it nowhere".

import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Libp2p } from '@libp2p/interface';
import { generateKeyPair } from '@dagsocial/types';
import {
  verifyOrderingBlockPoW,
  verifyProtocolVersion,
  verifyTxProtocolVersion,
  verifyTxStructure,
  verifyTxSignatures,
  verifyOrderingBlockStructure,
  verifyUtxoTxRoot,
  verifyHeaderFieldDomains,
  verifyValidatorSignature,
  verifyPostBody,
} from '@dagsocial/validation';

import { NetNode } from '../../src/index.js';
import type { NetValidators, MeshConfig } from '../../src/index.js';
import { FIPS_IPV6_WEBRTC_PORT } from '../../src/mesh/constants.js';
import { makeConfig } from '../helpers.js';

const validators: NetValidators = {
  verifyOrderingBlockPoW,
  verifyProtocolVersion,
  verifyTxProtocolVersion,
  verifyTxStructure,
  verifyTxSignatures,
  verifyOrderingBlockStructure,
  verifyUtxoTxRoot,
  verifyHeaderFieldDomains,
  verifyValidatorSignature,
  verifyPostBody,
};

async function stubUpstream(): Promise<{ base: string; close: () => Promise<void> }> {
  const server: HttpServer = createServer((_req, res) => {
    res.writeHead(404);
    res.end('not found');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;
  return {
    base: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}

function publicMeshOn(stateDir: string, httpBase: string, fipsIpv6?: boolean): MeshConfig {
  const base: MeshConfig = {
    role: 'public',
    network: 'devnet',
    listen: ['/ip4/127.0.0.1/udp/0/webrtc-direct'],
    stateDir,
    httpBase: () => httpBase,
    stun: null,
  };
  // `fipsIpv6` reaches `MeshConfig` at commit 2; a plain spread is
  // held to the current shape, so a cast lands the flag on the
  // config before the field exists.
  return fipsIpv6 === undefined ? base : ({ ...base, fipsIpv6 } as unknown as MeshConfig);
}

function privateMeshOn(stateDir: string, httpBase: string, fipsIpv6?: boolean): MeshConfig {
  const base: MeshConfig = {
    role: 'private',
    network: 'devnet',
    listen: ['/ip4/127.0.0.1/udp/0/webrtc-direct'],
    stateDir,
    httpBase: () => httpBase,
    stun: null,
  };
  return fipsIpv6 === undefined ? base : ({ ...base, fipsIpv6 } as unknown as MeshConfig);
}

function publicMeshWithAnnounce(
  stateDir: string,
  httpBase: string,
  announce: string[],
  fipsIpv6?: boolean,
): MeshConfig {
  const base: MeshConfig = {
    role: 'public',
    network: 'devnet',
    listen: ['/ip4/127.0.0.1/udp/0/webrtc-direct'],
    announce,
    stateDir,
    httpBase: () => httpBase,
    stun: null,
  };
  return fipsIpv6 === undefined ? base : ({ ...base, fipsIpv6 } as unknown as MeshConfig);
}

function libp2pOf(node: NetNode): Libp2p {
  return (node as unknown as { libp2p: Libp2p }).libp2p;
}

function stackOf(node: NetNode): { ipv6: unknown } | null {
  return (node as unknown as { fipsStack?: { ipv6: unknown } }).fipsStack ?? null;
}

function listenerAddrsOf(node: NetNode): string[] {
  const l = libp2pOf(node);
  const components = (l as unknown as {
    components?: {
      transportManager?: {
        getListeners(): Array<{ getAddrs(): Array<{ toString(): string }> }>;
      };
    };
  }).components;
  const tm = components?.transportManager;
  if (!tm) return [];
  const out: string[] = [];
  for (const listener of tm.getListeners()) {
    for (const a of listener.getAddrs()) out.push(a.toString());
  }
  return out;
}

/**
 * A fake host: records every call, answers `start()` with the value
 * the case asks for, and stands in for `FipsIpv6Host` behind the
 * `NetNode` factory seam. `meshAddress` is `::1` — IPv6 loopback,
 * which libp2p binds in this test's child process.
 */
interface FakeHost {
  readonly meshAddress: string;
  start(): Promise<boolean>;
  attachNode(node: { on: unknown; sendDatagram: unknown }): void;
  stop(): Promise<void>;
  readonly calls: Array<
    | { kind: 'start' }
    | { kind: 'attach'; nodeStarted: boolean; passed: unknown }
    | { kind: 'stop' }
  >;
}

function buildFakeHost(opts: { meshAddress?: string; startAnswers: boolean } = { startAnswers: true }): FakeHost {
  const calls: FakeHost['calls'] = [];
  const meshAddress = opts.meshAddress ?? '::1';
  return {
    meshAddress,
    start: async () => {
      calls.push({ kind: 'start' });
      return opts.startAnswers;
    },
    attachNode: (node) => {
      const started = ((node as unknown as { started?: boolean }).started) === true;
      calls.push({ kind: 'attach', nodeStarted: started, passed: node });
    },
    stop: async () => {
      calls.push({ kind: 'stop' });
    },
    calls,
  };
}

type HostFactory = (publicKey: Uint8Array) => FakeHost;

/**
 * The `NetNode` constructor's fifth parameter — the `FipsIpv6Host`
 * factory. Passed to the four-arg constructor through an `unknown`
 * cast; the wiring commit makes the parameter real.
 */
function makeNode(config: Parameters<typeof makeConfig>[0], factory: HostFactory): NetNode {
  const Ctor = NetNode as unknown as new (
    c: unknown,
    v: unknown,
    s: unknown,
    cs: unknown,
    f: unknown,
  ) => NetNode;
  return new Ctor(makeConfig(config), validators, undefined, undefined, factory);
}

describe('MESH_INTERFACE → FIPS: a mesh NetNode with fipsIpv6', () => {
  const dirs: string[] = [];
  const nodes: NetNode[] = [];
  const upstreams: Array<{ close: () => Promise<void> }> = [];

  afterEach(async () => {
    for (const n of nodes) { try { await n.stop(); } catch { /* already */ } }
    nodes.length = 0;
    for (const u of upstreams) { try { await u.close(); } catch { /* already */ } }
    upstreams.length = 0;
    for (const d of dirs) { try { rmSync(d, { recursive: true, force: true }); } catch { /* already */ } }
    dirs.length = 0;
  });

  // Each `it.fails` at commit 1 flips to a plain `it` at commit 2. The
  // last assertion a pre-wiring run fails on sits beside the `.fails`
  // marker in the commit-1 commit message.
  it.fails('a public node with fipsIpv6 listens at its mesh address and announces it nowhere', async () => {
    const up = await stubUpstream();
    upstreams.push(up);
    const dir = mkdtempSync(join(tmpdir(), 'net-ipv6-public-'));
    dirs.push(dir);
    const fake = buildFakeHost({ meshAddress: '::1', startAnswers: true });
    const node = makeNode({
      nodeKey: generateKeyPair(),
      listenAddrs: '/ip4/127.0.0.1/tcp/0',
      mesh: publicMeshOn(dir, up.base, true),
    }, () => fake);
    await node.start();
    nodes.push(node);

    const stack = stackOf(node);
    expect(stack).not.toBeNull();
    expect(stack!.ipv6).toBe(fake);

    const meshExpr = `/ip6/::1/udp/${FIPS_IPV6_WEBRTC_PORT}/webrtc-direct`;
    const listeners = listenerAddrsOf(node);
    expect(listeners.some((a) => a.startsWith(meshExpr))).toBe(true);

    const announced = libp2pOf(node).getMultiaddrs().map((a) => a.toString());
    expect(announced.some((a) => a.includes('/ip6/::1/'))).toBe(false);

    const mesh = node.meshIdentity()!;
    expect(mesh.multiaddrs.some((a) => a.includes('/ip6/::1/'))).toBe(false);

    const self = await libp2pOf(node).peerStore.get(libp2pOf(node).peerId);
    const selfAddrs = self.addresses.map((e) => e.multiaddr.toString());
    expect(selfAddrs.some((a) => a.includes('/ip6/::1/'))).toBe(false);
  }, 30_000);

  it.fails('a private node with fipsIpv6 listens at its mesh address and announces it nowhere', async () => {
    const up = await stubUpstream();
    upstreams.push(up);
    const relayDir = mkdtempSync(join(tmpdir(), 'net-ipv6-privrelay-'));
    dirs.push(relayDir);
    const relay = new NetNode(makeConfig({
      nodeKey: generateKeyPair(),
      listenAddrs: '/ip4/127.0.0.1/tcp/0',
      mesh: publicMeshOn(relayDir, up.base),
    }), validators);
    await relay.start();
    nodes.push(relay);
    const relayAddr = libp2pOf(relay).getMultiaddrs().map((a) => a.toString())
      .find((s) => /\/tcp\/\d+\/p2p\//.test(s) && !s.includes('/fips/')) ?? null;
    expect(relayAddr).not.toBeNull();

    const privDir = mkdtempSync(join(tmpdir(), 'net-ipv6-priv-'));
    dirs.push(privDir);
    const fake = buildFakeHost({ meshAddress: '::1', startAnswers: true });
    const priv = makeNode({
      nodeKey: generateKeyPair(),
      listenAddrs: '/ip4/127.0.0.1/tcp/0',
      bootstrapPeers: [relayAddr!],
      mesh: privateMeshOn(privDir, up.base, true),
    }, () => fake);
    await priv.start();
    nodes.push(priv);
    await new Promise((r) => setTimeout(r, 300));

    const stack = stackOf(priv);
    expect(stack).not.toBeNull();
    expect(stack!.ipv6).toBe(fake);

    const meshExpr = `/ip6/::1/udp/${FIPS_IPV6_WEBRTC_PORT}/webrtc-direct`;
    const listeners = listenerAddrsOf(priv);
    expect(listeners.some((a) => a.startsWith(meshExpr))).toBe(true);

    const announced = libp2pOf(priv).getMultiaddrs().map((a) => a.toString());
    expect(announced.some((a) => a.includes('/ip6/::1/'))).toBe(false);

    const mesh = priv.meshIdentity()!;
    expect(mesh.multiaddrs.some((a) => a.includes('/ip6/::1/'))).toBe(false);
  }, 60_000);

  it.fails('a host that does not start leaves the node as if the setting were off', async () => {
    const up = await stubUpstream();
    upstreams.push(up);
    const dir = mkdtempSync(join(tmpdir(), 'net-ipv6-nostart-'));
    dirs.push(dir);
    const fake = buildFakeHost({ meshAddress: '::1', startAnswers: false });
    const node = makeNode({
      nodeKey: generateKeyPair(),
      listenAddrs: '/ip4/127.0.0.1/tcp/0',
      mesh: publicMeshOn(dir, up.base, true),
    }, () => fake);
    await node.start();
    nodes.push(node);

    // `start()` was called on the fake; attach was not.
    expect(fake.calls.map((c) => c.kind)).toEqual(['start']);

    const stack = stackOf(node);
    expect(stack).not.toBeNull();
    expect(stack!.ipv6).toBeNull();

    // No `::1` listen on FIPS_IPV6_WEBRTC_PORT.
    const listeners = listenerAddrsOf(node);
    expect(listeners.some((a) => a.includes(`/ip6/::1/udp/${FIPS_IPV6_WEBRTC_PORT}`))).toBe(false);
  }, 30_000);

  it.fails('a mesh node without fipsIpv6 builds no host — the factory is never called', async () => {
    const up = await stubUpstream();
    upstreams.push(up);
    const dir = mkdtempSync(join(tmpdir(), 'net-ipv6-absent-'));
    dirs.push(dir);
    let built = 0;
    const factory: HostFactory = () => {
      built += 1;
      return buildFakeHost();
    };
    const node = makeNode({
      nodeKey: generateKeyPair(),
      listenAddrs: '/ip4/127.0.0.1/tcp/0',
      mesh: publicMeshOn(dir, up.base, false),
    }, factory);
    await node.start();
    nodes.push(node);

    expect(built).toBe(0);
    const stack = stackOf(node);
    expect(stack).not.toBeNull();
    expect(stack!.ipv6).toBeNull();
  }, 30_000);

  it.fails('attachNode runs after the FipsNode is started; stop is called once on NetNode.stop()', async () => {
    const up = await stubUpstream();
    upstreams.push(up);
    const dir = mkdtempSync(join(tmpdir(), 'net-ipv6-order-'));
    dirs.push(dir);
    const fake = buildFakeHost({ meshAddress: '::1', startAnswers: true });
    const node = makeNode({
      nodeKey: generateKeyPair(),
      listenAddrs: '/ip4/127.0.0.1/tcp/0',
      mesh: publicMeshOn(dir, up.base, true),
    }, () => fake);
    await node.start();

    const afterStart = fake.calls.map((c) => c.kind);
    expect(afterStart).toEqual(['start', 'attach']);
    const attachCall = fake.calls.find((c) => c.kind === 'attach');
    // The FipsNode the stack hands in is started before `attachNode`.
    expect(attachCall && attachCall.kind === 'attach' && attachCall.nodeStarted).toBe(true);
    expect(attachCall && attachCall.kind === 'attach' && typeof (attachCall.passed as { on?: unknown }).on).toBe('function');

    await node.stop();
    // `stop` was recorded exactly once.
    const stopCount = fake.calls.filter((c) => c.kind === 'stop').length;
    expect(stopCount).toBe(1);
  }, 30_000);

  it.fails('a public node with an operator announce list and fipsIpv6 announces the list and the FIPS address, no mesh address', async () => {
    const up = await stubUpstream();
    upstreams.push(up);
    const dir = mkdtempSync(join(tmpdir(), 'net-ipv6-announce-'));
    dirs.push(dir);
    const announce = ['/ip4/203.0.113.4/tcp/4002'];
    const fake = buildFakeHost({ meshAddress: '::1', startAnswers: true });
    const node = makeNode({
      nodeKey: generateKeyPair(),
      listenAddrs: '/ip4/127.0.0.1/tcp/0',
      mesh: publicMeshWithAnnounce(dir, up.base, announce, true),
    }, () => fake);
    await node.start();
    nodes.push(node);

    const stack = stackOf(node);
    expect(stack!.ipv6).toBe(fake);

    const fipsAddr = node.fipsAddress();
    expect(fipsAddr).not.toBeNull();

    const announced = libp2pOf(node).getMultiaddrs().map((a) => a.toString());
    // Operator announce entry is announced verbatim.
    expect(announced).toContain(announce[0]);
    // The FIPS address is announced as today.
    expect(announced).toContain(fipsAddr);
    // No mesh address.
    expect(announced.some((a) => a.includes('/ip6/::1/'))).toBe(false);
  }, 30_000);
});
