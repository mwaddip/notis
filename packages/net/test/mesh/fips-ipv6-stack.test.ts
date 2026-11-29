// NET_INTERFACE → "A mesh node with `fipsIpv6` is an IPv6 host on the mesh"
// — a `MeshConfig.fipsIpv6 === true` builds a `FipsIpv6Host` from the FIPS
// identity's x-only key, starts it before `createLibp2p`, lists
// `/ip6/<mesh address>/udp/FIPS_IPV6_WEBRTC_PORT/webrtc-direct` with the
// mesh listen, announces nothing of it, and hands it to the stack which
// attaches it to its `FipsNode` after start and stops it in its own `stop`.
// MESH_INTERFACE → FIPS → "The node listens for WebRTC-direct at its mesh
// address and announces it nowhere".

import { afterEach, describe, expect, it, vi } from 'vitest';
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

import { multiaddr } from '@multiformats/multiaddr';

// A module-level knob the mock reads. Set it before a `new
// NetNode(...).start()` call to make `createLibp2p` reject at
// construction. Zero means no change — the default, used by every
// other case.
let createLibp2pShouldThrow = false;

vi.mock('libp2p', async () => {
  const actual = await vi.importActual<typeof import('libp2p')>('libp2p');
  return {
    ...actual,
    createLibp2p: async (opts: Parameters<typeof actual.createLibp2p>[0]) => {
      if (createLibp2pShouldThrow) {
        throw new Error('createLibp2p-construction-throw');
      }
      return actual.createLibp2p(opts);
    },
  };
});

import { NetNode } from '../../src/index.js';
import type { NetValidators, MeshConfig } from '../../src/index.js';
import { FIPS_IPV6_WEBRTC_PORT } from '../../src/mesh/constants.js';
import { meshAnnounceFilter } from '../../src/mesh/libp2p-options.js';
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

/**
 * The address set `AddressManager.getListenAddrs()` answers — libp2p's
 * configured listen multiaddrs, as `addresses.listen` was passed to
 * `createLibp2p`. Read instead of the transport manager's bound
 * addresses: the bound set is empty for a listener whose `listen`
 * refused (`faultTolerance: NO_FATAL` in the private role), and
 * STUN UDP listeners libp2p releases late in a parallel suite can
 * hold the port against a second bind of the same listen.
 */
function configuredListenAddrsOf(node: NetNode): string[] {
  const l = libp2pOf(node);
  const components = (l as unknown as {
    components?: {
      addressManager?: { getListenAddrs(): Array<{ toString(): string }> };
    };
  }).components;
  const am = components?.addressManager;
  if (!am) return [];
  return am.getListenAddrs().map((a) => a.toString());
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
  it('a public node with fipsIpv6 listens at its mesh address and announces it nowhere', async () => {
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
    const configured = configuredListenAddrsOf(node);
    expect(configured).toContain(meshExpr);

    const announced = libp2pOf(node).getMultiaddrs().map((a) => a.toString());
    expect(announced.some((a) => a.includes('/ip6/::1/'))).toBe(false);

    const mesh = node.meshIdentity()!;
    expect(mesh.multiaddrs.some((a) => a.includes('/ip6/::1/'))).toBe(false);

    const self = await libp2pOf(node).peerStore.get(libp2pOf(node).peerId);
    const selfAddrs = self.addresses.map((e) => e.multiaddr.toString());
    expect(selfAddrs.some((a) => a.includes('/ip6/::1/'))).toBe(false);
  }, 30_000);

  it('a private node with fipsIpv6 listens at its mesh address and announces it nowhere', async () => {
    const up = await stubUpstream();
    upstreams.push(up);
    const privDir = mkdtempSync(join(tmpdir(), 'net-ipv6-priv-'));
    dirs.push(privDir);
    const fake = buildFakeHost({ meshAddress: '::1', startAnswers: true });
    const priv = makeNode({
      nodeKey: generateKeyPair(),
      listenAddrs: '/ip4/127.0.0.1/tcp/0',
      mesh: privateMeshOn(privDir, up.base, true),
    }, () => fake);
    await priv.start();
    nodes.push(priv);

    const stack = stackOf(priv);
    expect(stack).not.toBeNull();
    expect(stack!.ipv6).toBe(fake);

    const meshExpr = `/ip6/::1/udp/${FIPS_IPV6_WEBRTC_PORT}/webrtc-direct`;
    const configured = configuredListenAddrsOf(priv);
    expect(configured).toContain(meshExpr);

    const announced = libp2pOf(priv).getMultiaddrs().map((a) => a.toString());
    expect(announced.some((a) => a.includes('/ip6/::1/'))).toBe(false);

    const mesh = priv.meshIdentity()!;
    expect(mesh.multiaddrs.some((a) => a.includes('/ip6/::1/'))).toBe(false);
  }, 30_000);

  it('a host that does not start leaves the node as if the setting were off', async () => {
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
    const configured = configuredListenAddrsOf(node);
    expect(configured.some((a) => a.includes(`/ip6/::1/udp/${FIPS_IPV6_WEBRTC_PORT}`))).toBe(false);
  }, 30_000);

  it('a mesh node without fipsIpv6 builds no host — the factory is never called', async () => {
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

  it('attachNode runs after the FipsNode is started; stop is called once on NetNode.stop()', async () => {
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

  it('a public node with an operator announce list and fipsIpv6 announces the list and the FIPS address, no mesh address', async () => {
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
    // Operator announce entry is announced verbatim (libp2p appends a
    // `/p2p/<peerId>` suffix to each listed address — the entry is
    // present as `<announce[0]>/p2p/<peerId>`).
    expect(announced.some((a) => a.startsWith(announce[0] + '/p2p/'))).toBe(true);
    // The FIPS address is announced.
    expect(announced).toContain(fipsAddr);
    // No mesh address.
    expect(announced.some((a) => a.includes('/ip6/::1/'))).toBe(false);
  }, 30_000);
});

// MESH_INTERFACE → FIPS → "The node listens for WebRTC-direct at its
// mesh address and announces it nowhere" — the announce filter the
// public role adds, exercised against an address shape that holds zero
// groups (where RFC 5952 formatters can part). The filter is checked
// through its exported builder, not through a live libp2p: binding a
// fake mesh address on the TUN device needs root, which the gate does
// not have.
describe('meshAnnounceFilter', () => {
  it('drops a multiaddr whose ip6 component equals the mesh address, zero-group shape included', () => {
    const mesh = 'fd00:0:0:1::5';
    const filter = meshAnnounceFilter(mesh);
    const meshAddr = multiaddr(`/ip6/${mesh}/udp/9733/webrtc-direct`);
    const plainTcp = multiaddr('/ip4/203.0.113.4/tcp/4002');
    const otherIp6 = multiaddr('/ip6/fd00:0:0:2::5/udp/9733/webrtc-direct');
    const out = filter([meshAddr, plainTcp, otherIp6]).map((a) => a.toString());
    expect(out).not.toContain(meshAddr.toString());
    expect(out).toContain(plainTcp.toString());
    expect(out).toContain(otherIp6.toString());
  });

  it('matches multiaddr\'s own text, not every RFC 5952 writer\'s', () => {
    // A mesh address whose `fd00:0:0:1::5` written long-form is
    // `fd00:0000:0000:0001:0000:0000:0000:0005` — two RFC 5952
    // writers agree on the compressed form but differ on which run
    // of zeros to collapse when two runs tie. multiaddr parses both
    // texts and `getComponents()[0].value` answers its own; the
    // filter canonicalises through that same path.
    const filter = meshAnnounceFilter('fd00:0:0:1::5');
    const longForm = multiaddr('/ip6/fd00:0000:0000:0001:0000:0000:0000:0005/udp/9733/webrtc-direct');
    const out = filter([longForm]);
    expect(out).toHaveLength(0);
  });
});

// NET_INTERFACE → "A mesh node with `fipsIpv6` is an IPv6 host on the
// mesh" and MESH_INTERFACE → FIPS → "A failed IPv6 host never stops
// the node" — a `createLibp2p` throw after the host started must stop
// the host before the throw leaves `NetNode.start`.
describe('MESH_INTERFACE → FIPS: a start that throws stops the IPv6 host', () => {
  const dirs: string[] = [];
  const upstreams: Array<{ close: () => Promise<void> }> = [];

  afterEach(async () => {
    for (const u of upstreams) { try { await u.close(); } catch { /* already */ } }
    upstreams.length = 0;
    for (const d of dirs) { try { rmSync(d, { recursive: true, force: true }); } catch { /* already */ } }
    dirs.length = 0;
  });

  it('a createLibp2p that throws at construction stops the host before the throw leaves start', async () => {
    const up = await stubUpstream();
    upstreams.push(up);
    const dir = mkdtempSync(join(tmpdir(), 'net-ipv6-starthrow-'));
    dirs.push(dir);
    const fake = buildFakeHost({ meshAddress: '::1', startAnswers: true });
    createLibp2pShouldThrow = true;
    try {
      const node = makeNode({
        nodeKey: generateKeyPair(),
        listenAddrs: '/ip4/127.0.0.1/tcp/0',
        mesh: publicMeshOn(dir, up.base, true),
      }, () => fake);
      let err: Error | null = null;
      await node.start().catch((e) => { err = e as Error; });
      expect(err).not.toBeNull();
      expect(err!.message).toContain('createLibp2p-construction-throw');
      // The fake's `start` ran; `stop` was called once — on the throw
      // path, through `fipsStack.stop()`. `attach` was never reached
      // (the stack was built but never attached, since `createLibp2p`
      // threw before that).
      const kinds = fake.calls.map((c) => c.kind);
      const startCount = kinds.filter((k) => k === 'start').length;
      const stopCount = kinds.filter((k) => k === 'stop').length;
      expect(startCount).toBe(1);
      expect(stopCount).toBe(1);
      expect(kinds).not.toContain('attach');
    } finally {
      createLibp2pShouldThrow = false;
    }
  }, 30_000);
});
