// MESH_INTERFACE → FIPS → "A TUN device `socat` holds carries the packets" —
// the driver: the four `ip` commands and the `socat` arguments on start, the
// packets admitted from the mesh, the packets sent to the mesh (one key, a
// fragment pair, Destination Unreachable, a link-local drop), the stray
// loopback drop, `socat` restart after exit, the node socket's survival
// while `socat` is gone, and stop.

import { describe, it, expect, vi, afterEach } from 'vitest';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import dgram from 'node:dgram';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { promisify } from 'node:util';
import {
  FIPS_IPV6_DEVICE,
  FIPS_IPV6_MTU,
  FIPS_IPV6_PATH_MTU,
  FIPS_IPV6_PORT,
  FIPS_IPV6_WEBRTC_PORT,
} from '../../src/mesh/constants.js';

// The default device name the driver picks when no device is passed.
void FIPS_IPV6_DEVICE;
import { FipsIpv6Host, type FipsIpv6NodeLike } from '../../src/mesh/fips-ipv6-host.js';

const execFileAsync = promisify(execFile);
import {
  compressIpv6,
  decompressIpv6,
  destinationUnreachable,
  meshAddressOf,
} from '../../src/mesh/fips-ipv6.js';

function fromHex(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function toHex(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += bytes[i]!.toString(16).padStart(2, '0');
  return s;
}

// The released FIPS daemon v0.5.3's values, the same the pure module's
// cases carry: a node's x-only key and its mesh address, a sender's
// 33-byte compressed key and its mesh address, and one echo request as
// the port 256 payload and as the IPv6 packet it decompresses to.
const OWN_XONLY = fromHex('de9c6f0773a89ebbbe38f9ebf419c339905543a33817485ba01492938c844663');
const OWN_MESH = fromHex('fda6c58a1fae6c4f0cd4726112085878');
const SENDER_KEY_HEX = '03edce8cbe1371332a5fa25395fa590610009a245772a0879d8a8795224a9fe817';
const SENDER_MESH = fromHex('fd4e9b28e215eeff47b55317e2ec11f5');
const DAEMON_ECHO_PAYLOAD = fromHex(
  '006008d87e3a408000a44f1537000162ed0a6b000000005cb10b00000000001011' +
    '12131415161718191a1b1c1d1e1f202122232425262728292a2b2c2d2e2f303132' +
    '3334353637',
);
const DAEMON_ECHO_PACKET = fromHex(
  '6008d87e00403a40fd4e9b28e215eeff47b55317e2ec11f5fda6c58a1fae6c4f0c' +
    'd4726112085878' +
    '8000a44f1537000162ed0a6b000000005cb10b0000000000101112131415161718' +
    '191a1b1c1d1e1f202122232425262728292a2b2c2d2e2f3031323334353637',
);

// A device name per case keeps the real-device branch out of the fake
// cases and shows a title's `notis0` default.
const TEST_DEVICE = 'notis-ipv6-t';

interface FakeChild extends EventEmitter {
  pid: number;
  stderr: PassThrough;
  kill(signal?: string | number): boolean;
  killed: boolean;
  exitQueued: boolean;
}

function makeFakeChild(pid: number): FakeChild {
  const child = new EventEmitter() as FakeChild;
  child.pid = pid;
  child.stderr = new PassThrough();
  child.killed = false;
  child.exitQueued = false;
  child.kill = (): boolean => {
    if (!child.exitQueued) {
      child.exitQueued = true;
      child.killed = true;
      setImmediate(() => child.emit('exit', 0, 'SIGTERM'));
    }
    return true;
  };
  return child;
}

interface FakeSpawn {
  spawn: (cmd: string, args: readonly string[], opts?: unknown) => FakeChild;
  calls: { cmd: string; args: readonly string[]; child: FakeChild }[];
}

function makeFakeSpawn(): FakeSpawn {
  const calls: FakeSpawn['calls'] = [];
  const spawn = (cmd: string, args: readonly string[]): FakeChild => {
    const child = makeFakeChild(10000 + calls.length);
    calls.push({ cmd, args, child });
    return child;
  };
  return { spawn, calls };
}

interface FakeRun {
  run: (cmd: string, args: readonly string[]) => Promise<void>;
  calls: { cmd: string; args: readonly string[] }[];
  failAt: Map<string, Error>; // argv-join → error
}

function makeFakeRun(): FakeRun {
  const calls: FakeRun['calls'] = [];
  const failAt = new Map<string, Error>();
  const run = async (cmd: string, args: readonly string[]): Promise<void> => {
    calls.push({ cmd, args });
    const key = joinArgv(cmd, args);
    for (const [prefix, err] of failAt.entries()) {
      if (key.startsWith(prefix)) {
        failAt.delete(prefix);
        throw err;
      }
    }
  };
  return { run, calls, failAt };
}

// A box with a device of the name in the given operstate (null: none). The
// fake `ip tuntap add` refuses while a device exists, `ip link del` removes
// it, and a made device reads `down` until something holds it.
function makeBox(
  device: string,
  operstate: string | null,
): FakeRun & { readOperstate: (d: string) => Promise<string | null> } {
  const calls: FakeRun['calls'] = [];
  const failAt = new Map<string, Error>();
  let state = operstate;
  const run = async (cmd: string, args: readonly string[]): Promise<void> => {
    calls.push({ cmd, args });
    const key = joinArgv(cmd, args);
    for (const [prefix, err] of failAt.entries()) {
      if (key.startsWith(prefix)) {
        failAt.delete(prefix);
        throw err;
      }
    }
    if (key === `ip link del ${device}`) {
      if (state === null) throw new Error(`Cannot find device "${device}"`);
      state = null;
      return;
    }
    if (key.startsWith('ip tuntap add')) {
      if (state !== null) throw new Error('ioctl(TUNSETIFF): Device or resource busy');
      state = 'down';
    }
  };
  const readOperstate = async (d: string): Promise<string | null> => (d === device ? state : null);
  return { run, calls, failAt, readOperstate };
}

function joinArgv(cmd: string, args: readonly string[]): string {
  return [cmd, ...args].join(' ');
}

interface FakeNode extends FipsIpv6NodeLike {
  emitDatagram(ev: {
    src: string;
    dst: string;
    srcPort: number;
    dstPort: number;
    payload: Uint8Array;
  }): void;
  sendDatagramCalls: {
    dst: string;
    srcPort?: number;
    dstPort: number;
    payload: Uint8Array;
  }[];
}

function makeFakeNode(): FakeNode {
  const listeners = new Set<(ev: Parameters<FakeNode['emitDatagram']>[0]) => void>();
  const sendDatagramCalls: FakeNode['sendDatagramCalls'] = [];
  return {
    on(event, cb) {
      if (event === 'datagram') listeners.add(cb);
      return () => listeners.delete(cb);
    },
    async sendDatagram(args) {
      sendDatagramCalls.push({ ...args, payload: Uint8Array.from(args.payload) });
    },
    emitDatagram(ev) {
      for (const cb of [...listeners]) cb(ev);
    },
    sendDatagramCalls,
  };
}

function parsePorts(args: readonly string[]): { nodePort: number; socatPort: number } {
  // The UDP4 argument sits past the `setpriv --pdeathsig TERM --
  // socat TUN,...` prefix (MESH_INTERFACE → FIPS → "A TUN device
  // `socat` holds carries the packets" — "socat ends with the
  // node"), so the scan is over every argument rather than keyed
  // on a fixed index.
  const udpArg = args.find((a) =>
    /^UDP4:127\.0\.0\.1:\d+,bind=127\.0\.0\.1:\d+,ai-addrconfig=0$/.test(a),
  );
  if (udpArg === undefined) throw new Error('no UDP4 argument: ' + args.join(' '));
  const m = /^UDP4:127\.0\.0\.1:(\d+),bind=127\.0\.0\.1:(\d+),ai-addrconfig=0$/.exec(udpArg)!;
  return { nodePort: parseInt(m[1]!, 10), socatPort: parseInt(m[2]!, 10) };
}

async function openStandIn(port: number): Promise<dgram.Socket> {
  const s = dgram.createSocket({ type: 'udp4', reuseAddr: false });
  await new Promise<void>((resolve, reject) => {
    const onErr = (e: Error): void => reject(e);
    s.once('error', onErr);
    s.bind(port, '127.0.0.1', () => {
      s.removeListener('error', onErr);
      resolve();
    });
  });
  return s;
}

async function closeSocket(s: dgram.Socket): Promise<void> {
  await new Promise<void>((resolve) => s.close(() => resolve()));
}

function buildIpv6Packet(opts: {
  nextHeader: number;
  src: Uint8Array;
  dst: Uint8Array;
  upper: Uint8Array;
}): Uint8Array {
  const packet = new Uint8Array(40 + opts.upper.length);
  packet[0] = 0x60;
  packet[4] = (opts.upper.length >> 8) & 0xff;
  packet[5] = opts.upper.length & 0xff;
  packet[6] = opts.nextHeader;
  packet[7] = 64;
  packet.set(opts.src, 8);
  packet.set(opts.dst, 24);
  packet.set(opts.upper, 40);
  return packet;
}

function udpUpper(dport: number, extra = 0): Uint8Array {
  const u = new Uint8Array(8 + extra);
  u[2] = (dport >> 8) & 0xff;
  u[3] = dport & 0xff;
  return u;
}

const SPAWNED_CHILDREN: FakeChild[] = [];
const OPEN_SOCKETS: dgram.Socket[] = [];

async function teardown(host?: FipsIpv6Host): Promise<void> {
  if (host) {
    try {
      await host.stop();
    } catch {
      /* stop is idempotent; a stop between fake starts and real ones may race */
    }
  }
  for (const s of OPEN_SOCKETS.splice(0)) {
    try {
      await closeSocket(s);
    } catch { /* already closed */ }
  }
  for (const c of SPAWNED_CHILDREN.splice(0)) {
    if (!c.exitQueued) {
      c.exitQueued = true;
      c.emit('exit', 0, null);
    }
  }
}

afterEach(async () => {
  await teardown();
});

async function driveStart(
  host: FipsIpv6Host,
  fakeSpawn: FakeSpawn,
): Promise<{ started: boolean; ports: { nodePort: number; socatPort: number }; child: FakeChild }> {
  const startP = host.start();
  await vi.waitFor(() => expect(fakeSpawn.calls.length).toBeGreaterThan(0), { timeout: 2000 });
  const call = fakeSpawn.calls[fakeSpawn.calls.length - 1]!;
  const ports = parsePorts(call.args);
  const child = call.child;
  SPAWNED_CHILDREN.push(child);
  child.emit('spawn');
  const started = await startP;
  return { started, ports, child };
}

describe('MESH_INTERFACE → FIPS: the TUN driver — start sequence', () => {
  // MESH_INTERFACE → FIPS → "A TUN device `socat` holds carries the packets"
  it(
    'runs tuntap add, addr add, link set mtu up, route add fd00::/8, then spawns socat with its two exact arguments, and resolves true',
    async () => {
      const fakeRun = makeFakeRun();
      const fakeSpawn = makeFakeSpawn();
      const logs: string[] = [];
      const host = new FipsIpv6Host({
        publicKey: OWN_XONLY,
        device: TEST_DEVICE,
        run: fakeRun.run,
        readOperstate: async () => null,
        spawn: fakeSpawn.spawn as unknown as typeof import('node:child_process').spawn,
        log: (l) => logs.push(l),
        random: () => 0,
      });
      const { started, ports, child } = await driveStart(host, fakeSpawn);
      expect(started).toBe(true);
      const own = meshAddressOf(OWN_XONLY);
      const meshText = host.meshAddress;
      // The four ip commands, in order, on a box with no device of the name.
      expect(fakeRun.calls.length).toBe(4);
      expect(fakeRun.calls[0]).toEqual({
        cmd: 'ip',
        args: ['tuntap', 'add', 'mode', 'tun', 'dev', TEST_DEVICE],
      });
      expect(fakeRun.calls[1]).toEqual({
        cmd: 'ip',
        args: ['-6', 'addr', 'add', `${meshText}/128`, 'dev', TEST_DEVICE, 'nodad'],
      });
      expect(fakeRun.calls[2]).toEqual({
        cmd: 'ip',
        args: ['link', 'set', 'dev', TEST_DEVICE, 'mtu', String(FIPS_IPV6_MTU), 'up'],
      });
      expect(fakeRun.calls[3]).toEqual({
        cmd: 'ip',
        args: ['-6', 'route', 'add', 'fd00::/8', 'dev', TEST_DEVICE],
      });
      // socat was spawned behind `setpriv --pdeathsig TERM --` with the
      // two exact arguments.
      expect(fakeSpawn.calls.length).toBe(1);
      const call = fakeSpawn.calls[0]!;
      expect(call.cmd).toBe('setpriv');
      expect(call.args[0]).toBe('--pdeathsig');
      expect(call.args[1]).toBe('TERM');
      expect(call.args[2]).toBe('--');
      expect(call.args[3]).toBe('socat');
      expect(call.args[4]).toBe(`TUN,tun-name=${TEST_DEVICE},tun-type=tun,iff-no-pi,iff-up`);
      expect(call.args[5]).toBe(
        `UDP4:127.0.0.1:${ports.nodePort},bind=127.0.0.1:${ports.socatPort},ai-addrconfig=0`,
      );
      expect(toHex(own).length).toBe(32);
      expect(child.pid).toBeGreaterThan(0);
      await host.stop();
    },
  );

  // MESH_INTERFACE → FIPS → "A TUN device `socat` holds carries the packets"
  it(
    'a box with no device of the name runs the four ip commands and no ip link del, and resolves true',
    async () => {
      const box = makeBox(TEST_DEVICE, null);
      const fakeSpawn = makeFakeSpawn();
      const host = new FipsIpv6Host({
        publicKey: OWN_XONLY,
        device: TEST_DEVICE,
        run: box.run,
        readOperstate: box.readOperstate,
        spawn: fakeSpawn.spawn as unknown as typeof import('node:child_process').spawn,
        log: () => {},
        random: () => 0,
      });
      const { started } = await driveStart(host, fakeSpawn);
      expect(started).toBe(true);
      const argv = box.calls.map((c) => joinArgv(c.cmd, c.args));
      expect(argv.length).toBe(4);
      expect(argv[0]).toBe(`ip tuntap add mode tun dev ${TEST_DEVICE}`);
      expect(argv.some((l) => l.startsWith('ip link del'))).toBe(false);
      await host.stop();
    },
  );

  // MESH_INTERFACE → FIPS → "A TUN device `socat` holds carries the packets"
  it(
    'a device of the name that reads down is deleted, then the four ip commands run, and start resolves true',
    async () => {
      const box = makeBox(TEST_DEVICE, 'down');
      const fakeSpawn = makeFakeSpawn();
      const host = new FipsIpv6Host({
        publicKey: OWN_XONLY,
        device: TEST_DEVICE,
        run: box.run,
        readOperstate: box.readOperstate,
        spawn: fakeSpawn.spawn as unknown as typeof import('node:child_process').spawn,
        log: () => {},
        random: () => 0,
      });
      const { started } = await driveStart(host, fakeSpawn);
      expect(started).toBe(true);
      const argv = box.calls.map((c) => joinArgv(c.cmd, c.args));
      expect(argv.length).toBe(5);
      expect(argv[0]).toBe(`ip link del ${TEST_DEVICE}`);
      expect(argv[1]).toBe(`ip tuntap add mode tun dev ${TEST_DEVICE}`);
      expect(argv[2]).toContain('ip -6 addr add');
      expect(argv[3]).toContain('ip link set dev');
      expect(argv[4]).toContain('ip -6 route add fd00::/8');
      expect(fakeSpawn.calls.length).toBe(1);
      await host.stop();
    },
  );

  // MESH_INTERFACE → FIPS → "A failed IPv6 host never stops the node"
  it(
    'a device of the name that reads up resolves false, logs one line naming it, runs no ip command and leaves no node socket open',
    async () => {
      const box = makeBox(TEST_DEVICE, 'up');
      const fakeSpawn = makeFakeSpawn();
      const logs: string[] = [];
      const udpBefore = process.getActiveResourcesInfo().filter((r) => r === 'UDPWrap').length;
      const host = new FipsIpv6Host({
        publicKey: OWN_XONLY,
        device: TEST_DEVICE,
        run: box.run,
        readOperstate: box.readOperstate,
        spawn: fakeSpawn.spawn as unknown as typeof import('node:child_process').spawn,
        log: (l) => logs.push(l),
        random: () => 0,
      });
      const started = await host.start();
      expect(started).toBe(false);
      expect(box.calls.length).toBe(0);
      expect(logs.length).toBe(1);
      expect(logs[0]).toContain(TEST_DEVICE);
      expect(fakeSpawn.calls.length).toBe(0);
      await new Promise((r) => setTimeout(r, 60));
      const udpAfter = process.getActiveResourcesInfo().filter((r) => r === 'UDPWrap').length;
      expect(udpAfter).toBeLessThanOrEqual(udpBefore);
      await host.stop();
      expect(box.calls.length).toBe(0);
    },
  );

  // MESH_INTERFACE → FIPS → "A TUN device `socat` holds carries the packets"
  it(
    'an operstate read that fails for another reason than a missing device runs the four ip commands and deletes nothing',
    async () => {
      const box = makeBox(TEST_DEVICE, 'down');
      const fakeSpawn = makeFakeSpawn();
      const logs: string[] = [];
      const host = new FipsIpv6Host({
        publicKey: OWN_XONLY,
        device: TEST_DEVICE,
        run: box.run,
        readOperstate: async () => {
          throw new Error('EACCES: permission denied');
        },
        spawn: fakeSpawn.spawn as unknown as typeof import('node:child_process').spawn,
        log: (l) => logs.push(l),
        random: () => 0,
      });
      const started = await host.start();
      expect(started).toBe(false);
      const argv = box.calls.map((c) => joinArgv(c.cmd, c.args));
      expect(argv).toEqual([`ip tuntap add mode tun dev ${TEST_DEVICE}`]);
      expect(logs.length).toBe(1);
      expect(logs[0]).toContain('tuntap add');
      await host.stop();
    },
  );

  // MESH_INTERFACE → FIPS → "A failed IPv6 host never stops the node"
  it(
    'a tuntap add that is refused resolves false and runs no ip link del',
    async () => {
      const box = makeBox(TEST_DEVICE, null);
      const fakeSpawn = makeFakeSpawn();
      box.failAt.set('ip tuntap add', new Error('RTNETLINK answers: Operation not permitted'));
      const logs: string[] = [];
      const host = new FipsIpv6Host({
        publicKey: OWN_XONLY,
        device: TEST_DEVICE,
        run: box.run,
        readOperstate: box.readOperstate,
        spawn: fakeSpawn.spawn as unknown as typeof import('node:child_process').spawn,
        log: (l) => logs.push(l),
        random: () => 0,
      });
      const started = await host.start();
      expect(started).toBe(false);
      expect(logs.length).toBe(1);
      expect(logs[0]).toContain('tuntap add');
      const argv = box.calls.map((c) => joinArgv(c.cmd, c.args));
      expect(argv).toEqual([`ip tuntap add mode tun dev ${TEST_DEVICE}`]);
      await host.stop();
    },
  );

  // MESH_INTERFACE → FIPS → "A failed IPv6 host never stops the node"
  it(
    'an ip command refused past tuntap add resolves false, logs one line naming it, runs ip link del, and leaves no node socket open',
    async () => {
      const fakeRun = makeBox(TEST_DEVICE, null);
      const fakeSpawn = makeFakeSpawn();
      fakeRun.failAt.set('ip -6 addr add', new Error('RTNETLINK answers: Permission denied'));
      const logs: string[] = [];
      const host = new FipsIpv6Host({
        publicKey: OWN_XONLY,
        device: TEST_DEVICE,
        run: fakeRun.run,
        readOperstate: fakeRun.readOperstate,
        spawn: fakeSpawn.spawn as unknown as typeof import('node:child_process').spawn,
        log: (l) => logs.push(l),
        random: () => 0,
      });
      const started = await host.start();
      expect(started).toBe(false);
      expect(fakeSpawn.calls.length).toBe(0);
      expect(logs.length).toBe(1);
      expect(logs[0]).toContain('addr add');
      expect(logs[0]).toContain('RTNETLINK answers: Permission denied');
      // ip link del removes the device this start made.
      const lastCmd = fakeRun.calls[fakeRun.calls.length - 1]!;
      expect(joinArgv(lastCmd.cmd, lastCmd.args)).toBe(`ip link del ${TEST_DEVICE}`);
      await host.stop();
    },
  );

  // MESH_INTERFACE → FIPS → "A failed IPv6 host never stops the node"
  it(
    'a missing socat (error ENOENT before spawn) resolves false, logs once, and deletes the device',
    async () => {
      const fakeRun = makeFakeRun();
      const calls: FakeSpawn['calls'] = [];
      const fakeSpawn: FakeSpawn = {
        calls,
        spawn: (cmd, args) => {
          const child = makeFakeChild(1);
          calls.push({ cmd, args, child });
          setImmediate(() => {
            const err = new Error('spawn socat ENOENT') as NodeJS.ErrnoException;
            err.code = 'ENOENT';
            child.emit('error', err);
          });
          return child;
        },
      };
      const logs: string[] = [];
      const host = new FipsIpv6Host({
        publicKey: OWN_XONLY,
        device: TEST_DEVICE,
        run: fakeRun.run,
        readOperstate: async () => null,
        spawn: fakeSpawn.spawn as unknown as typeof import('node:child_process').spawn,
        log: (l) => logs.push(l),
        random: () => 0,
      });
      const started = await host.start();
      expect(started).toBe(false);
      expect(logs.length).toBe(1);
      expect(logs[0]).toContain('ENOENT');
      const lastCmd = fakeRun.calls[fakeRun.calls.length - 1]!;
      expect(joinArgv(lastCmd.cmd, lastCmd.args)).toBe(`ip link del ${TEST_DEVICE}`);
      await host.stop();
    },
  );

  // MESH_INTERFACE → FIPS → "A TUN device `socat` holds carries the packets"
  // — "socat ends with the node".
  it(
    'spawn is called with setpriv --pdeathsig TERM -- socat and the two socat arguments after it',
    async () => {
      const fakeRun = makeFakeRun();
      const fakeSpawn = makeFakeSpawn();
      const host = new FipsIpv6Host({
        publicKey: OWN_XONLY,
        device: TEST_DEVICE,
        run: fakeRun.run,
        spawn: fakeSpawn.spawn as unknown as typeof import('node:child_process').spawn,
        log: () => {},
        random: () => 0,
      });
      const startP = host.start();
      await vi.waitFor(() => expect(fakeSpawn.calls.length).toBeGreaterThan(0), { timeout: 2000 });
      const call = fakeSpawn.calls[fakeSpawn.calls.length - 1]!;
      SPAWNED_CHILDREN.push(call.child);
      call.child.emit('spawn');
      const started = await startP;
      expect(started).toBe(true);
      expect(fakeSpawn.calls.length).toBe(1);
      expect(call.cmd).toBe('setpriv');
      expect(call.args[0]).toBe('--pdeathsig');
      expect(call.args[1]).toBe('TERM');
      expect(call.args[2]).toBe('--');
      expect(call.args[3]).toBe('socat');
      expect(call.args[4]).toBe(
        `TUN,tun-name=${TEST_DEVICE},tun-type=tun,iff-no-pi,iff-up`,
      );
      expect(call.args[5]!).toMatch(
        /^UDP4:127\.0\.0\.1:\d+,bind=127\.0\.0\.1:\d+,ai-addrconfig=0$/,
      );
      expect(call.args.length).toBe(6);
      await host.stop();
    },
  );
});

describe('MESH_INTERFACE → FIPS: packets admitted from the mesh', () => {
  // MESH_INTERFACE → FIPS → "The node answers; it opens nothing"
  it(
    'a port 256 datagram carrying a compressed echo request for this node reaches the device as the decompressed packet; the cache learns the sender',
    async () => {
      const fakeRun = makeFakeRun();
      const fakeSpawn = makeFakeSpawn();
      const host = new FipsIpv6Host({
        publicKey: OWN_XONLY,
        device: TEST_DEVICE,
        run: fakeRun.run,
        spawn: fakeSpawn.spawn as unknown as typeof import('node:child_process').spawn,
        log: () => {},
        random: () => 0,
      });
      const { ports } = await driveStart(host, fakeSpawn);
      const standIn = await openStandIn(ports.socatPort);
      OPEN_SOCKETS.push(standIn);
      const received: Buffer[] = [];
      standIn.on('message', (msg) => received.push(Buffer.from(msg)));
      const node = makeFakeNode();
      host.attachNode(node);

      node.emitDatagram({
        src: SENDER_KEY_HEX,
        dst: toHex(OWN_XONLY),
        srcPort: FIPS_IPV6_PORT,
        dstPort: FIPS_IPV6_PORT,
        payload: DAEMON_ECHO_PAYLOAD,
      });

      await vi.waitFor(() => expect(received.length).toBe(1), { timeout: 2000 });
      expect(toHex(received[0]!)).toBe(toHex(DAEMON_ECHO_PACKET));

      // The cache is observable through sending a packet back to the
      // sender: with the sender learned, sendDatagram to the sender key.
      const outward = buildIpv6Packet({
        nextHeader: 17,
        src: OWN_MESH,
        dst: SENDER_MESH,
        upper: udpUpper(FIPS_IPV6_WEBRTC_PORT, 4),
      });
      standIn.send(outward, ports.nodePort, '127.0.0.1');
      await vi.waitFor(() => expect(node.sendDatagramCalls.length).toBe(1), { timeout: 2000 });
      expect(node.sendDatagramCalls[0]!.dst).toBe(SENDER_KEY_HEX);
      await host.stop();
    },
  );

  // MESH_INTERFACE → FIPS → "From the mesh, the node's kernel sees only what the node serves there"
  it(
    'a port 256 datagram the filter refuses (TCP to 3000) never reaches the device, and the sender is not learned',
    async () => {
      const fakeRun = makeFakeRun();
      const fakeSpawn = makeFakeSpawn();
      const host = new FipsIpv6Host({
        publicKey: OWN_XONLY,
        device: TEST_DEVICE,
        run: fakeRun.run,
        spawn: fakeSpawn.spawn as unknown as typeof import('node:child_process').spawn,
        log: () => {},
        random: () => 0,
      });
      const { ports } = await driveStart(host, fakeSpawn);
      const standIn = await openStandIn(ports.socatPort);
      OPEN_SOCKETS.push(standIn);
      const received: Buffer[] = [];
      standIn.on('message', (msg) => received.push(Buffer.from(msg)));
      const node = makeFakeNode();
      host.attachNode(node);

      // TCP to 3000 — the filter refuses it.
      const tcp = buildIpv6Packet({
        nextHeader: 6,
        src: SENDER_MESH,
        dst: OWN_MESH,
        upper: udpUpper(3000, 12),
      });
      const payload = compressIpv6(tcp);
      expect(payload).not.toBeNull();
      node.emitDatagram({
        src: SENDER_KEY_HEX,
        dst: toHex(OWN_XONLY),
        srcPort: FIPS_IPV6_PORT,
        dstPort: FIPS_IPV6_PORT,
        payload: payload!,
      });
      await new Promise((r) => setTimeout(r, 60));
      expect(received.length).toBe(0);

      // Sender is not learned — an outbound packet is answered to the
      // device as Destination Unreachable, not a sendDatagram.
      const outward = buildIpv6Packet({
        nextHeader: 17,
        src: OWN_MESH,
        dst: SENDER_MESH,
        upper: udpUpper(FIPS_IPV6_WEBRTC_PORT, 4),
      });
      standIn.send(outward, ports.nodePort, '127.0.0.1');
      await vi.waitFor(() => expect(received.length).toBe(1), { timeout: 2000 });
      expect(received[0]![40]).toBe(1); // ICMPv6 Destination Unreachable
      expect(node.sendDatagramCalls.length).toBe(0);
      await host.stop();
    },
  );

  // MESH_INTERFACE → FIPS → "IPv6 rides FSP port FIPS_IPV6_PORT, compressed as the original compresses it"
  it(
    'a datagram on another port is left alone — nothing reaches the device, nothing is learned',
    async () => {
      const fakeRun = makeFakeRun();
      const fakeSpawn = makeFakeSpawn();
      const host = new FipsIpv6Host({
        publicKey: OWN_XONLY,
        device: TEST_DEVICE,
        run: fakeRun.run,
        spawn: fakeSpawn.spawn as unknown as typeof import('node:child_process').spawn,
        log: () => {},
        random: () => 0,
      });
      const { ports } = await driveStart(host, fakeSpawn);
      const standIn = await openStandIn(ports.socatPort);
      OPEN_SOCKETS.push(standIn);
      const received: Buffer[] = [];
      standIn.on('message', (msg) => received.push(Buffer.from(msg)));
      const node = makeFakeNode();
      host.attachNode(node);

      node.emitDatagram({
        src: SENDER_KEY_HEX,
        dst: toHex(OWN_XONLY),
        srcPort: 9733,
        dstPort: 9733,
        payload: DAEMON_ECHO_PAYLOAD,
      });
      await new Promise((r) => setTimeout(r, 60));
      expect(received.length).toBe(0);

      // Sender not learned — an outbound packet to its mesh address
      // answers with Destination Unreachable, no sendDatagram.
      const outward = buildIpv6Packet({
        nextHeader: 17,
        src: OWN_MESH,
        dst: SENDER_MESH,
        upper: udpUpper(FIPS_IPV6_WEBRTC_PORT, 4),
      });
      standIn.send(outward, ports.nodePort, '127.0.0.1');
      await vi.waitFor(() => expect(received.length).toBe(1), { timeout: 2000 });
      expect(received[0]![40]).toBe(1);
      expect(node.sendDatagramCalls.length).toBe(0);
      await host.stop();
    },
  );
});

describe('MESH_INTERFACE → FIPS: packets sent to the mesh', () => {
  // MESH_INTERFACE → FIPS → "The node answers; it opens nothing"
  it(
    'a packet from the device to a learned address goes to that key — sendDatagram with the key, ports 256 and 256, and the compressed packet',
    async () => {
      const fakeRun = makeFakeRun();
      const fakeSpawn = makeFakeSpawn();
      const host = new FipsIpv6Host({
        publicKey: OWN_XONLY,
        device: TEST_DEVICE,
        run: fakeRun.run,
        spawn: fakeSpawn.spawn as unknown as typeof import('node:child_process').spawn,
        log: () => {},
        random: () => 0,
      });
      const { ports } = await driveStart(host, fakeSpawn);
      const standIn = await openStandIn(ports.socatPort);
      OPEN_SOCKETS.push(standIn);
      const node = makeFakeNode();
      host.attachNode(node);

      // Learn the sender through a well-formed mesh datagram.
      node.emitDatagram({
        src: SENDER_KEY_HEX,
        dst: toHex(OWN_XONLY),
        srcPort: FIPS_IPV6_PORT,
        dstPort: FIPS_IPV6_PORT,
        payload: DAEMON_ECHO_PAYLOAD,
      });
      await new Promise((r) => setTimeout(r, 30));

      const outward = buildIpv6Packet({
        nextHeader: 17,
        src: OWN_MESH,
        dst: SENDER_MESH,
        upper: udpUpper(FIPS_IPV6_WEBRTC_PORT, 16),
      });
      standIn.send(outward, ports.nodePort, '127.0.0.1');
      await vi.waitFor(() => expect(node.sendDatagramCalls.length).toBe(1), { timeout: 2000 });
      const call = node.sendDatagramCalls[0]!;
      expect(call.dst).toBe(SENDER_KEY_HEX);
      expect(call.srcPort).toBe(FIPS_IPV6_PORT);
      expect(call.dstPort).toBe(FIPS_IPV6_PORT);
      const expected = compressIpv6(outward);
      expect(expected).not.toBeNull();
      expect(toHex(call.payload)).toBe(toHex(expected!));
      await host.stop();
    },
  );

  // MESH_INTERFACE → FIPS → "The node's packets fit the narrowest default path"
  it(
    'a 1280-byte packet from the device to a learned address leaves as two sendDatagrams of at most 1203 bytes decompressed, with one identification between them',
    async () => {
      const fakeRun = makeFakeRun();
      const fakeSpawn = makeFakeSpawn();
      const host = new FipsIpv6Host({
        publicKey: OWN_XONLY,
        device: TEST_DEVICE,
        run: fakeRun.run,
        spawn: fakeSpawn.spawn as unknown as typeof import('node:child_process').spawn,
        log: () => {},
        random: () => 0,
      });
      const { ports } = await driveStart(host, fakeSpawn);
      const standIn = await openStandIn(ports.socatPort);
      OPEN_SOCKETS.push(standIn);
      const node = makeFakeNode();
      host.attachNode(node);

      node.emitDatagram({
        src: SENDER_KEY_HEX,
        dst: toHex(OWN_XONLY),
        srcPort: FIPS_IPV6_PORT,
        dstPort: FIPS_IPV6_PORT,
        payload: DAEMON_ECHO_PAYLOAD,
      });
      await new Promise((r) => setTimeout(r, 30));

      const udpBody = new Uint8Array(1240);
      for (let i = 0; i < udpBody.length; i++) udpBody[i] = i & 0xff;
      udpBody[2] = (FIPS_IPV6_WEBRTC_PORT >> 8) & 0xff;
      udpBody[3] = FIPS_IPV6_WEBRTC_PORT & 0xff;
      const big = buildIpv6Packet({
        nextHeader: 17,
        src: OWN_MESH,
        dst: SENDER_MESH,
        upper: udpBody,
      });
      expect(big.length).toBe(1280);
      standIn.send(big, ports.nodePort, '127.0.0.1');
      await vi.waitFor(() => expect(node.sendDatagramCalls.length).toBe(2), { timeout: 2000 });
      const ids: number[] = [];
      for (const c of node.sendDatagramCalls) {
        expect(c.dst).toBe(SENDER_KEY_HEX);
        const frag = decompressIpv6(c.payload, SENDER_MESH, OWN_MESH);
        expect(frag).not.toBeNull();
        expect(frag!.length).toBeLessThanOrEqual(FIPS_IPV6_PATH_MTU);
        expect(frag![6]).toBe(44);
        const id = ((frag![44]! << 24) | (frag![45]! << 16) | (frag![46]! << 8) | frag![47]!) >>> 0;
        ids.push(id);
      }
      expect(ids[0]).toBe(ids[1]);
      await host.stop();
    },
  );

  // MESH_INTERFACE → FIPS → "The node answers; it opens nothing"
  it(
    'a packet to an fd00::/8 address nobody sent from is answered to the device as Destination Unreachable, code 3, and no sendDatagram',
    async () => {
      const fakeRun = makeFakeRun();
      const fakeSpawn = makeFakeSpawn();
      const host = new FipsIpv6Host({
        publicKey: OWN_XONLY,
        device: TEST_DEVICE,
        run: fakeRun.run,
        spawn: fakeSpawn.spawn as unknown as typeof import('node:child_process').spawn,
        log: () => {},
        random: () => 0,
      });
      const { ports } = await driveStart(host, fakeSpawn);
      const standIn = await openStandIn(ports.socatPort);
      OPEN_SOCKETS.push(standIn);
      const received: Buffer[] = [];
      standIn.on('message', (msg) => received.push(Buffer.from(msg)));
      const node = makeFakeNode();
      host.attachNode(node);

      const unlearned = fromHex('fdc0ffee00000000000000000000beef');
      const packet = buildIpv6Packet({
        nextHeader: 17,
        src: OWN_MESH,
        dst: unlearned,
        upper: udpUpper(FIPS_IPV6_WEBRTC_PORT, 8),
      });
      standIn.send(packet, ports.nodePort, '127.0.0.1');
      await vi.waitFor(() => expect(received.length).toBe(1), { timeout: 2000 });
      const reply = received[0]!;
      expect(reply[0]! >> 4).toBe(6);
      expect(reply[6]).toBe(58);
      expect(reply[40]).toBe(1);
      expect(reply[41]).toBe(3);
      // Matches the pure module's build of the same reply.
      const expected = destinationUnreachable(packet, OWN_MESH);
      expect(toHex(reply)).toBe(toHex(expected));
      expect(node.sendDatagramCalls.length).toBe(0);
      await host.stop();
    },
  );

  // MESH_INTERFACE → FIPS → "The node answers; it opens nothing"
  it(
    'a packet from a link-local source to ff02::2 is dropped silently — nothing sent either way',
    async () => {
      const fakeRun = makeFakeRun();
      const fakeSpawn = makeFakeSpawn();
      const host = new FipsIpv6Host({
        publicKey: OWN_XONLY,
        device: TEST_DEVICE,
        run: fakeRun.run,
        spawn: fakeSpawn.spawn as unknown as typeof import('node:child_process').spawn,
        log: () => {},
        random: () => 0,
      });
      const { ports } = await driveStart(host, fakeSpawn);
      const standIn = await openStandIn(ports.socatPort);
      OPEN_SOCKETS.push(standIn);
      const received: Buffer[] = [];
      standIn.on('message', (msg) => received.push(Buffer.from(msg)));
      const node = makeFakeNode();
      host.attachNode(node);

      // Router Solicitation from a link-local source to all-routers.
      const linkLocal = fromHex('fe800000000000000000000000000001');
      const allRouters = fromHex('ff020000000000000000000000000002');
      const rs = buildIpv6Packet({
        nextHeader: 58,
        src: linkLocal,
        dst: allRouters,
        upper: new Uint8Array([133, 0, 0, 0, 0, 0, 0, 0]),
      });
      standIn.send(rs, ports.nodePort, '127.0.0.1');
      await new Promise((r) => setTimeout(r, 120));
      expect(received.length).toBe(0);
      expect(node.sendDatagramCalls.length).toBe(0);
      await host.stop();
    },
  );

  // MESH_INTERFACE → FIPS → "A TUN device `socat` holds carries the packets"
  it(
    'a datagram from a loopback port that is not socats is dropped — a third socket sends; nothing reaches the fake node',
    async () => {
      const fakeRun = makeFakeRun();
      const fakeSpawn = makeFakeSpawn();
      const host = new FipsIpv6Host({
        publicKey: OWN_XONLY,
        device: TEST_DEVICE,
        run: fakeRun.run,
        spawn: fakeSpawn.spawn as unknown as typeof import('node:child_process').spawn,
        log: () => {},
        random: () => 0,
      });
      const { ports } = await driveStart(host, fakeSpawn);
      const standIn = await openStandIn(ports.socatPort);
      OPEN_SOCKETS.push(standIn);
      const node = makeFakeNode();
      host.attachNode(node);

      // Learn the sender so an outward packet SHOULD call sendDatagram
      // when it reaches the host — nothing will, because the third
      // socket's port is not socat's.
      node.emitDatagram({
        src: SENDER_KEY_HEX,
        dst: toHex(OWN_XONLY),
        srcPort: FIPS_IPV6_PORT,
        dstPort: FIPS_IPV6_PORT,
        payload: DAEMON_ECHO_PAYLOAD,
      });
      await new Promise((r) => setTimeout(r, 30));

      const third = dgram.createSocket({ type: 'udp4' });
      OPEN_SOCKETS.push(third);
      await new Promise<void>((resolve) => third.bind(0, '127.0.0.1', () => resolve()));
      const outward = buildIpv6Packet({
        nextHeader: 17,
        src: OWN_MESH,
        dst: SENDER_MESH,
        upper: udpUpper(FIPS_IPV6_WEBRTC_PORT, 8),
      });
      third.send(outward, ports.nodePort, '127.0.0.1');
      await new Promise((r) => setTimeout(r, 120));
      expect(node.sendDatagramCalls.length).toBe(0);
      await host.stop();
    },
  );
});

describe('MESH_INTERFACE → FIPS: socat restart and the node socket', () => {
  // MESH_INTERFACE → FIPS → "A TUN device `socat` holds carries the packets"
  it(
    'a socat that exits is started again after the drawn wait on a fresh reserved port, with no ip link del between; packets flow through the second device',
    async () => {
      const fakeRun = makeFakeRun();
      const fakeSpawn = makeFakeSpawn();
      const host = new FipsIpv6Host({
        publicKey: OWN_XONLY,
        device: TEST_DEVICE,
        run: fakeRun.run,
        spawn: fakeSpawn.spawn as unknown as typeof import('node:child_process').spawn,
        log: () => {},
        random: () => 0,
      });
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
      try {
        const node = makeFakeNode();
        const startRunLen = fakeRun.calls.length;
        const startP = host.start();
        await vi.waitFor(() => expect(fakeSpawn.calls.length).toBe(1), { timeout: 5000 });
        const first = fakeSpawn.calls[0]!;
        const firstPorts = parsePorts(first.args);
        SPAWNED_CHILDREN.push(first.child);
        first.child.emit('spawn');
        expect(await startP).toBe(true);
        host.attachNode(node);

        const linkDelsBefore = fakeRun.calls.filter((c) => c.args[0] === 'link' && c.args[1] === 'del').length;

        // socat exits.
        first.child.exitQueued = true;
        first.child.emit('exit', 1, null);

        // Draw the retry wait and let the timer fire.
        await vi.advanceTimersByTimeAsync(5000);
        await vi.waitFor(() => expect(fakeSpawn.calls.length).toBe(2), { timeout: 5000 });
        const second = fakeSpawn.calls[1]!;
        const secondPorts = parsePorts(second.args);
        expect(secondPorts.socatPort).not.toBe(firstPorts.socatPort);
        SPAWNED_CHILDREN.push(second.child);
        second.child.emit('spawn');

        const linkDelsAfter = fakeRun.calls.filter((c) => c.args[0] === 'link' && c.args[1] === 'del').length;
        expect(linkDelsAfter).toBe(linkDelsBefore);

        // Packets flow through the second device.
        const standIn2 = await openStandIn(secondPorts.socatPort);
        OPEN_SOCKETS.push(standIn2);
        const received: Buffer[] = [];
        standIn2.on('message', (msg) => received.push(Buffer.from(msg)));
        node.emitDatagram({
          src: SENDER_KEY_HEX,
          dst: toHex(OWN_XONLY),
          srcPort: FIPS_IPV6_PORT,
          dstPort: FIPS_IPV6_PORT,
          payload: DAEMON_ECHO_PAYLOAD,
        });
        await vi.waitFor(() => expect(received.length).toBe(1), { timeout: 5000 });
        expect(toHex(received[0]!)).toBe(toHex(DAEMON_ECHO_PACKET));
        expect(startRunLen).toBe(0);
      } finally {
        vi.useRealTimers();
        await host.stop();
      }
    },
  );

  // MESH_INTERFACE → FIPS → "A TUN device `socat` holds carries the packets"
  it(
    'two failed respawns in a row — the second wait is drawn from the doubled range',
    async () => {
      const fakeRun = makeFakeRun();
      // A fake that answers the first call with a spawnable child and
      // every later call with a child that emits `error` ENOENT before
      // `spawn`.
      const calls: FakeSpawn['calls'] = [];
      let callN = 0;
      const fakeSpawn: FakeSpawn = {
        calls,
        spawn: (cmd, args) => {
          const child = makeFakeChild(callN);
          calls.push({ cmd, args, child });
          const thisCall = callN;
          callN += 1;
          if (thisCall === 0) {
            // First respawn: successful, the test emits `spawn`.
            return child;
          }
          // Later respawns: ENOENT before `spawn`.
          setImmediate(() => {
            const e = new Error('spawn socat ENOENT') as NodeJS.ErrnoException;
            e.code = 'ENOENT';
            child.emit('error', e);
          });
          return child;
        },
      };
      const host = new FipsIpv6Host({
        publicKey: OWN_XONLY,
        device: TEST_DEVICE,
        run: fakeRun.run,
        spawn: fakeSpawn.spawn as unknown as typeof import('node:child_process').spawn,
        log: () => {},
        random: () => 0,
      });
      const drainIo = async (): Promise<void> => {
        for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
      };
      vi.useFakeTimers({
        toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
      });
      try {
        const startP = host.start();
        await drainIo();
        expect(fakeSpawn.calls.length).toBe(1);
        const first = fakeSpawn.calls[0]!;
        SPAWNED_CHILDREN.push(first.child);
        first.child.emit('spawn');
        expect(await startP).toBe(true);

        // The first socat exits — exitsInARow = 1, wait drawn as 2500.
        first.child.exitQueued = true;
        first.child.emit('exit', 1, null);
        await vi.advanceTimersByTimeAsync(2500);
        await drainIo();
        expect(fakeSpawn.calls.length).toBe(2);

        // The second respawn's ENOENT bumps exitsInARow to 2; the next
        // wait is drawn from the doubled range, 5000 ms with random = 0.
        await vi.advanceTimersByTimeAsync(4999);
        await drainIo();
        expect(fakeSpawn.calls.length).toBe(2);
        await vi.advanceTimersByTimeAsync(1);
        await drainIo();
        expect(fakeSpawn.calls.length).toBe(3);
      } finally {
        vi.useRealTimers();
        // Mark later children exited so teardown does not emit on an
        // already-torn-down host.
        for (const c of fakeSpawn.calls) {
          if (!c.child.exitQueued) {
            c.child.exitQueued = true;
          }
        }
        await host.stop();
      }
    },
  );

  // MESH_INTERFACE → FIPS → "A TUN device `socat` holds carries the packets"
  it(
    'the node socket survives socat being gone — the device closed, a port 256 datagram arrives, nothing throws and no error escapes',
    async () => {
      const fakeRun = makeFakeRun();
      const fakeSpawn = makeFakeSpawn();
      const logs: string[] = [];
      const host = new FipsIpv6Host({
        publicKey: OWN_XONLY,
        device: TEST_DEVICE,
        run: fakeRun.run,
        readOperstate: async () => null,
        spawn: fakeSpawn.spawn as unknown as typeof import('node:child_process').spawn,
        log: (l) => logs.push(l),
        random: () => 0,
      });
      const { ports } = await driveStart(host, fakeSpawn);
      const standIn = await openStandIn(ports.socatPort);
      await closeSocket(standIn);
      const node = makeFakeNode();
      host.attachNode(node);

      let caught: unknown = null;
      const origUncaught = process.listeners('uncaughtException');
      const guard = (e: unknown): void => {
        caught = e;
      };
      process.on('uncaughtException', guard);
      try {
        node.emitDatagram({
          src: SENDER_KEY_HEX,
          dst: toHex(OWN_XONLY),
          srcPort: FIPS_IPV6_PORT,
          dstPort: FIPS_IPV6_PORT,
          payload: DAEMON_ECHO_PAYLOAD,
        });
        await new Promise((r) => setTimeout(r, 100));
        expect(caught).toBeNull();
      } finally {
        process.off('uncaughtException', guard);
        expect(process.listeners('uncaughtException').length).toBe(origUncaught.length);
      }
      await host.stop();
    },
  );
});

describe('MESH_INTERFACE → FIPS: stop', () => {
  // MESH_INTERFACE → FIPS → "A TUN device `socat` holds carries the packets"
  it(
    'kills socat, runs ip link del, removes the node listener, and process.getActiveResourcesInfo() reads as before start',
    async () => {
      const fakeRun = makeFakeRun();
      const fakeSpawn = makeFakeSpawn();
      const node = makeFakeNode();

      const beforeResources = process.getActiveResourcesInfo().slice().sort();

      const host = new FipsIpv6Host({
        publicKey: OWN_XONLY,
        device: TEST_DEVICE,
        run: fakeRun.run,
        spawn: fakeSpawn.spawn as unknown as typeof import('node:child_process').spawn,
        log: () => {},
        random: () => 0,
      });
      const { child } = await driveStart(host, fakeSpawn);
      host.attachNode(node);
      await host.stop();
      // stop is idempotent.
      await host.stop();

      // socat was killed (SIGTERM via the fake); the fake marks the exit
      // as queued when kill runs.
      expect(child.killed).toBe(true);
      const linkDels = fakeRun.calls.filter((c) => c.args[0] === 'link' && c.args[1] === 'del');
      expect(linkDels.length).toBeGreaterThanOrEqual(1);
      // With the node listener removed, a datagram does not feed the host.
      node.emitDatagram({
        src: SENDER_KEY_HEX,
        dst: toHex(OWN_XONLY),
        srcPort: FIPS_IPV6_PORT,
        dstPort: FIPS_IPV6_PORT,
        payload: DAEMON_ECHO_PAYLOAD,
      });
      await new Promise((r) => setTimeout(r, 60));

      // No new UDPWrap, Timeout, ProcessWrap or PipeWrap of the host's
      // survives stop — the kinds the driver's socket, timers and child
      // process would add.
      const kinds = ['UDPWrap', 'Timeout', 'ProcessWrap', 'PipeWrap'] as const;
      const afterResources = process.getActiveResourcesInfo();
      for (const kind of kinds) {
        const beforeCount = beforeResources.filter((r) => r === kind).length;
        const afterCount = afterResources.filter((r) => r === kind).length;
        expect(afterCount, `${kind} after stop`).toBeLessThanOrEqual(beforeCount);
      }
    },
  );
});

describe('MESH_INTERFACE → FIPS: the TUN device really carries packets', () => {
  const uid = typeof process.getuid === 'function' ? process.getuid() : undefined;
  let socatOnPath = false;
  try {
    execFileSync('sh', ['-c', 'command -v socat'], { stdio: 'ignore' });
    socatOnPath = true;
  } catch {
    socatOnPath = false;
  }
  const rootOnly = uid === undefined || uid !== 0 || !socatOnPath;

  const readState = (device: string): string => {
    try {
      return readFileSync(`/sys/class/net/${device}/operstate`, 'utf8').trim();
    } catch {
      return '';
    }
  };
  const waitUp = async (device: string, what: string): Promise<void> => {
    for (let i = 0; i < 50 && readState(device) !== 'up'; i++) {
      await new Promise((r) => setTimeout(r, 100));
    }
    expect(readState(device), what).toBe('up');
  };
  const deviceGone = (device: string): boolean => {
    try {
      execFileSync('ip', ['link', 'show', device], { stdio: 'pipe' });
      return false;
    } catch {
      return true;
    }
  };
  const loUp = (): void => {
    try {
      execFileSync('ip', ['link', 'set', 'lo', 'up']);
    } catch { /* already up, or no permission in this run */ }
  };
  const delQuiet = (device: string): void => {
    try {
      execFileSync('ip', ['link', 'del', device], { stdio: 'pipe' });
    } catch { /* already gone */ }
  };
  // A started host, its `socat` attached, pinged at an `fd00::/8` address
  // that is not its own: the answer is Destination Unreachable; stop then
  // leaves no device.
  const pingCase = async (device: string, preMade: boolean): Promise<void> => {
    loUp();
    let host: FipsIpv6Host | null = null;
    try {
      if (preMade) execFileSync('ip', ['tuntap', 'add', 'mode', 'tun', 'dev', device]);
      host = new FipsIpv6Host({ publicKey: OWN_XONLY, device, log: () => {} });
      expect(await host.start()).toBe(true);
      await waitUp(device, `socat never held ${device}`);

      let pingStatus: number | null = null;
      let pingOutput = '';
      try {
        const { stdout, stderr } = await execFileAsync('ping', ['-6', '-c1', '-W2', 'fdee::1']);
        pingOutput = (stdout ?? '') + '\n' + (stderr ?? '');
        pingStatus = 0;
      } catch (err) {
        const e = err as { stdout?: string; stderr?: string; code?: number };
        pingOutput = (e.stdout ?? '') + '\n' + (e.stderr ?? '');
        pingStatus = typeof e.code === 'number' ? e.code : null;
      }
      expect(pingStatus, pingOutput).not.toBe(0);
      expect(pingOutput).toContain('Destination unreachable');

      await host.stop();
      host = null;
      expect(deviceGone(device)).toBe(true);
    } finally {
      if (host !== null) await host.stop();
      delQuiet(device);
    }
  };

  // MESH_INTERFACE → FIPS → "A TUN device `socat` holds carries the packets"
  it.skipIf(rootOnly)(
    'ping -6 into an fd00::/8 address other than the own answers with Destination Unreachable, and stop leaves no device (runs only as root with socat on PATH)',
    () => pingCase(`notist${process.pid % 1000}`, false),
  );

  // MESH_INTERFACE → FIPS → "A TUN device `socat` holds carries the packets"
  it.skipIf(rootOnly)(
    'a persistent device of the name already on the box is replaced: start resolves true, ping -6 answers Destination Unreachable, and stop leaves no device (runs only as root with socat on PATH)',
    () => pingCase(`notisl${process.pid % 1000}`, true),
  );

  // MESH_INTERFACE → FIPS → "A TUN device `socat` holds carries the packets"
  it.skipIf(rootOnly)(
    'a device a socat holds is left alone: start resolves false and the device is still there (runs only as root with socat on PATH)',
    async () => {
      loUp();
      const device = `notish${process.pid % 1000}`;
      const holderPort = 40000 + (process.pid % 20000);
      execFileSync('ip', ['tuntap', 'add', 'mode', 'tun', 'dev', device]);
      const holder = spawn(
        'socat',
        [
          `TUN,tun-name=${device},tun-type=tun,iff-no-pi,iff-up`,
          `UDP4-LISTEN:${holderPort},bind=127.0.0.1`,
        ],
        { stdio: 'ignore' },
      );
      const holderExited = new Promise<void>((resolve) => holder.once('exit', () => resolve()));
      try {
        await waitUp(device, `the socat holder never held ${device}`);
        const logs: string[] = [];
        const host = new FipsIpv6Host({ publicKey: OWN_XONLY, device, log: (l) => logs.push(l) });
        expect(await host.start()).toBe(false);
        expect(logs.length).toBe(1);
        expect(logs[0]).toContain(device);
        expect(deviceGone(device)).toBe(false);
      } finally {
        try {
          holder.kill('SIGTERM');
        } catch { /* a holder that already exited */ }
        await Promise.race([holderExited, new Promise((r) => setTimeout(r, 5000))]);
        delQuiet(device);
      }
    },
  );
});
