// MESH_INTERFACE → FIPS → "A TUN device `socat` holds carries the packets"
// — the driver: a persistent TUN device the node makes with `ip`, `socat`
// attaching to it, packets moved between `socat` and the node on loopback.
// The node's socket stays unconnected: a datagram from anywhere but
// `socat`'s current port is dropped (MESH_INTERFACE → FIPS → "A TUN
// device `socat` holds carries the packets"). Packets admitted from the
// mesh are judged by the filter (MESH_INTERFACE → FIPS → "From the mesh,
// the node's kernel sees only what the node serves there"); packets from
// the device are sent to a learned key compressed and fragmented past
// `FIPS_IPV6_PATH_MTU` (MESH_INTERFACE → FIPS → "The node's packets fit
// the narrowest default path"), and to an unlearned `fd00::/8` address
// are answered with Destination Unreachable (MESH_INTERFACE → FIPS →
// "The node answers; it opens nothing"). A `socat` that exits is started
// again after `retryIntervalMs(exitsInARow, RETRY_BASE_MS, RETRY_CAP_MS,
// random)`; a failed start leaves nothing on the box
// (MESH_INTERFACE → FIPS → "A failed IPv6 host never stops the node").
// Linux alone; `node:dgram` and `node:child_process`.

import { execFile, spawn as realSpawn } from 'node:child_process';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import dgram from 'node:dgram';
import { readFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { promisify } from 'node:util';

import { hexToBytes } from '@dagsocial/types';

import {
  FIPS_IPV6_CACHE_MAX,
  FIPS_IPV6_DEVICE,
  FIPS_IPV6_MTU,
  FIPS_IPV6_PATH_MTU,
  FIPS_IPV6_PORT,
  RETRY_BASE_MS,
  RETRY_CAP_MS,
} from './constants.js';
import {
  MeshAddressCache,
  admitFromMesh,
  compressIpv6,
  decompressIpv6,
  destinationUnreachable,
  fragmentIpv6,
  meshAddressOf,
  meshAddressText,
} from './fips-ipv6.js';
import { retryIntervalMs } from './relay-retry.js';

const MESH_ADDRESS_BYTES = 16;
const IPV6_HEADER_BYTES = 40;
const FD_PREFIX = 0xfd;
const RUN_LIVENESS_MS = 60_000;
const SEND_DROP_LOG_INTERVAL_MS = 60_000;
const IDENTIFICATION_MODULUS = 0x1_0000_0000;

const execFileAsync = promisify(execFile);

/**
 * MESH_INTERFACE → FIPS → "A TUN device `socat` holds carries the packets"
 * — the pair of methods `FipsIpv6Host` reaches a `FipsNode` through: the
 * node's `datagram` event feeds the host, and the host's outbound packets
 * ride `node.sendDatagram`.
 */
export type FipsIpv6NodeLike = {
  on(
    event: 'datagram',
    cb: (ev: {
      src: string;
      dst: string;
      srcPort: number;
      dstPort: number;
      payload: Uint8Array;
    }) => void,
  ): () => void;
  sendDatagram(args: {
    dst: string;
    srcPort?: number;
    dstPort: number;
    payload: Uint8Array;
  }): Promise<void>;
};

export interface FipsIpv6HostOptions {
  readonly publicKey: Uint8Array;
  readonly device?: string;
  readonly run?: (cmd: string, args: readonly string[]) => Promise<void>;
  readonly readOperstate?: (device: string) => Promise<string | null>;
  readonly spawn?: typeof import('node:child_process').spawn;
  readonly log?: (line: string) => void;
  readonly random?: () => number;
}

interface DatagramEvent {
  src: string;
  dst: string;
  srcPort: number;
  dstPort: number;
  payload: Uint8Array;
}

/**
 * MESH_INTERFACE → FIPS → "A TUN device `socat` holds carries the packets"
 * — the driver. `start()` reads the device's operstate: a device no process
 * holds (`down`) is deleted, one a process holds makes `start()` answer
 * `false` with nothing deleted; it then runs the four `ip` commands and
 * spawns `socat`;
 * `attachNode(node)` wires the node's `datagram` event to the device and
 * the device's packets to `node.sendDatagram`; `stop()` tears it all
 * down. `start()` and `stop()` never throw (`MESH_INTERFACE → FIPS →
 * "A failed IPv6 host never stops the node"`).
 */
export class FipsIpv6Host {
  readonly meshAddress: string;
  private readonly meshAddressBytes: Uint8Array;
  private readonly device: string;
  private readonly run: (cmd: string, args: readonly string[]) => Promise<void>;
  private readonly readOperstate: (device: string) => Promise<string | null>;
  private readonly spawnFn: typeof import('node:child_process').spawn;
  private readonly log: (line: string) => void;
  private readonly random: () => number;
  private readonly cache: MeshAddressCache;

  private socket: dgram.Socket | null;
  private child: ChildProcessWithoutNullStreams | null;
  private socatPort: number | null;
  private nodeUnsubscribe: (() => void) | null;
  private nodeRef: FipsIpv6NodeLike | null;
  private restartTimer: ReturnType<typeof setTimeout> | null;
  private runLivenessTimer: ReturnType<typeof setTimeout> | null;
  private exitsInARow: number;
  private identification: number;
  private lastSendDropLogAt: number;
  private socketErrorLoggedThisRun: boolean;
  private lastStderrLine: string;
  private childExitWaiters: Array<() => void>;
  private stopped: boolean;
  private started: boolean;

  constructor(options: FipsIpv6HostOptions) {
    this.meshAddressBytes = meshAddressOf(options.publicKey);
    this.meshAddress = meshAddressText(this.meshAddressBytes);
    this.device = options.device ?? FIPS_IPV6_DEVICE;
    this.run = options.run ?? defaultRun;
    this.readOperstate = options.readOperstate ?? defaultReadOperstate;
    this.spawnFn = options.spawn ?? realSpawn;
    this.log = options.log ?? ((line) => console.error('fips-ipv6: ' + line));
    this.random = options.random ?? Math.random;
    this.cache = new MeshAddressCache(FIPS_IPV6_CACHE_MAX);
    this.socket = null;
    this.child = null;
    this.socatPort = null;
    this.nodeUnsubscribe = null;
    this.nodeRef = null;
    this.restartTimer = null;
    this.runLivenessTimer = null;
    this.exitsInARow = 0;
    this.identification = Math.floor(this.random() * IDENTIFICATION_MODULUS) >>> 0;
    this.lastSendDropLogAt = 0;
    this.socketErrorLoggedThisRun = false;
    this.lastStderrLine = '';
    this.childExitWaiters = [];
    this.stopped = false;
    this.started = false;
  }

  async start(): Promise<boolean> {
    this.stopped = false;
    const socket = dgram.createSocket({ type: 'udp4' });
    socket.on('error', (err) => {
      if (this.socketErrorLoggedThisRun) return;
      this.socketErrorLoggedThisRun = true;
      this.log('node socket: ' + err.message);
    });
    socket.on('message', (msg, rinfo) => {
      if (rinfo.address !== '127.0.0.1') return;
      if (this.socatPort === null || rinfo.port !== this.socatPort) return;
      this.onPacketFromSocat(msg);
    });
    try {
      await bindLoopbackEphemeral(socket);
    } catch (err) {
      this.log('node socket bind: ' + (err as Error).message);
      return false;
    }
    this.socket = socket;
    const nodePort = (socket.address() as AddressInfo).port;

    let socatPort: number;
    try {
      socatPort = await this.reservePort();
    } catch (err) {
      this.log('port reservation: ' + (err as Error).message);
      await this.closeSocket();
      return false;
    }
    this.socatPort = socatPort;

    // MESH_INTERFACE → FIPS → "A TUN device `socat` holds carries the
    // packets": a device of the name no process holds (operstate `down`) is
    // replaced; one a process holds is left alone and the host does not run.
    let state: string | null;
    try {
      state = await this.readOperstate(this.device);
    } catch {
      state = null;
    }
    if (state !== null && state !== 'down') {
      this.log(`device ${this.device} is held by a process; the IPv6 host does not run`);
      await this.closeSocket();
      this.socatPort = null;
      return false;
    }
    if (state === 'down') await this.deleteDeviceQuiet();
    const ip = await this.runIpSequence();
    if (ip.error !== null) {
      this.log(`${ip.error.name}: ${ip.error.message}`);
      if (ip.made) await this.deleteDeviceQuiet();
      await this.closeSocket();
      this.socatPort = null;
      return false;
    }

    const spawnOk = await this.spawnSocat(nodePort, socatPort);
    if (!spawnOk) {
      await this.deleteDeviceQuiet();
      await this.closeSocket();
      this.socatPort = null;
      return false;
    }
    this.started = true;
    return true;
  }

  attachNode(node: FipsIpv6NodeLike): void {
    if (this.nodeUnsubscribe !== null) this.nodeUnsubscribe();
    this.nodeRef = node;
    this.nodeUnsubscribe = node.on('datagram', (ev) => this.onNodeDatagram(ev));
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.nodeUnsubscribe !== null) {
      this.nodeUnsubscribe();
      this.nodeUnsubscribe = null;
    }
    this.nodeRef = null;
    if (this.restartTimer !== null) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    if (this.runLivenessTimer !== null) {
      clearTimeout(this.runLivenessTimer);
      this.runLivenessTimer = null;
    }
    if (this.child !== null) {
      const child = this.child;
      const exitWait = new Promise<void>((resolve) => this.childExitWaiters.push(resolve));
      try {
        child.kill('SIGTERM');
      } catch {
        /* an already-exited child throws; its exit has already fired */
      }
      await exitWait;
    }
    if (this.started) {
      await this.deleteDeviceQuiet();
      this.started = false;
    }
    await this.closeSocket();
    this.socatPort = null;
  }

  private onNodeDatagram(ev: DatagramEvent): void {
    if (ev.dstPort !== FIPS_IPV6_PORT) return;
    let senderKey: Uint8Array;
    try {
      senderKey = hexToBytes(ev.src);
    } catch {
      return;
    }
    let senderMesh: Uint8Array;
    try {
      senderMesh = meshAddressOf(senderKey);
    } catch {
      return;
    }
    const packet = decompressIpv6(ev.payload, senderMesh, this.meshAddressBytes);
    if (packet === null) return;
    if (!admitFromMesh(packet, this.meshAddressBytes)) return;
    this.cache.learn(senderMesh, ev.src);
    this.sendToSocat(packet);
  }

  private onPacketFromSocat(packet: Uint8Array): void {
    if (packet.length < IPV6_HEADER_BYTES) return;
    if ((packet[0]! >> 4) !== 6) return;
    for (let i = 0; i < MESH_ADDRESS_BYTES; i++) {
      if (packet[8 + i]! !== this.meshAddressBytes[i]!) return;
    }
    if (packet[24]! !== FD_PREFIX) return;
    const dst = packet.subarray(24, 24 + MESH_ADDRESS_BYTES);
    const keyHex = this.cache.keyOf(dst);
    if (keyHex === undefined) {
      const reply = destinationUnreachable(packet, this.meshAddressBytes);
      this.sendToSocat(reply);
      return;
    }
    if (this.nodeRef === null) return;
    const node = this.nodeRef;
    const fragments = fragmentIpv6(packet, FIPS_IPV6_PATH_MTU, this.nextIdentification());
    for (const frag of fragments) {
      const payload = compressIpv6(frag);
      if (payload === null) continue;
      node
        .sendDatagram({ dst: keyHex, srcPort: FIPS_IPV6_PORT, dstPort: FIPS_IPV6_PORT, payload })
        .catch(() => {
          const now = Date.now();
          if (now - this.lastSendDropLogAt >= SEND_DROP_LOG_INTERVAL_MS) {
            this.lastSendDropLogAt = now;
            this.log('sendDatagram rejected');
          }
        });
    }
  }

  private sendToSocat(bytes: Uint8Array): void {
    if (this.socket === null || this.socatPort === null) return;
    this.socket.send(bytes, this.socatPort, '127.0.0.1', () => {
      /* a failed send while `socat` is down is dropped — the kernel's
         ECONNREFUSED on an unconnected socket surfaces as an error on
         the callback, logged at most once per `socat` run through the
         socket's `error` event. */
    });
  }

  private async spawnSocat(nodePort: number, socatPort: number): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      let child: ChildProcessWithoutNullStreams;
      try {
        // MESH_INTERFACE → FIPS → "A TUN device `socat` holds carries the packets"
        // — "socat ends with the node": `setpriv --pdeathsig TERM` from
        // util-linux makes the kernel signal the child when the node
        // parent exits, so a socat the node outlived never holds the
        // device or a socket the node passed it (libjuice opens its
        // sockets without close-on-exec, so a socat started after
        // libp2p inherits them). `NODE_INTERFACE → The packaged node`
        // names setpriv beside socat and ip; a tarball install on a
        // distribution without util-linux falls through to the ENOENT
        // path (`MESH_INTERFACE → FIPS → "A failed IPv6 host never
        // stops the node"`) — the Node error's `spawn setpriv ENOENT`
        // names setpriv in the log line.
        child = this.spawnFn(
          'setpriv',
          [
            '--pdeathsig',
            'TERM',
            '--',
            'socat',
            `TUN,tun-name=${this.device},tun-type=tun,iff-no-pi,iff-up`,
            `UDP4:127.0.0.1:${nodePort},bind=127.0.0.1:${socatPort},ai-addrconfig=0`,
          ],
          { stdio: ['ignore', 'ignore', 'pipe'] },
        ) as unknown as ChildProcessWithoutNullStreams;
      } catch (err) {
        this.log('socat spawn: ' + (err as Error).message);
        resolve(false);
        return;
      }
      this.child = child;
      this.lastStderrLine = '';
      this.socketErrorLoggedThisRun = false;

      const onSpawn = (): void => {
        child.off('error', onErrorBeforeSpawn);
        this.wireSocatPostSpawn(child);
        resolve(true);
      };
      const onErrorBeforeSpawn = (err: Error): void => {
        child.off('spawn', onSpawn);
        this.log('socat spawn: ' + err.message);
        this.child = null;
        resolve(false);
      };
      child.once('spawn', onSpawn);
      child.once('error', onErrorBeforeSpawn);
    });
  }

  private wireSocatPostSpawn(child: ChildProcessWithoutNullStreams): void {
    if (child.stderr !== null) {
      child.stderr.on('data', (chunk: Buffer) => {
        const text = chunk.toString('utf8');
        const lines = text.split(/\r?\n/).filter((l) => l.length > 0);
        if (lines.length > 0) this.lastStderrLine = lines[lines.length - 1]!;
      });
    }
    child.on('exit', (code) => this.onSocatExit(code));
    this.runLivenessTimer = setTimeout(() => {
      this.exitsInARow = 0;
      this.runLivenessTimer = null;
    }, RUN_LIVENESS_MS);
  }

  private onSocatExit(code: number | null): void {
    this.child = null;
    if (this.runLivenessTimer !== null) {
      clearTimeout(this.runLivenessTimer);
      this.runLivenessTimer = null;
    }
    this.exitsInARow += 1;
    const tail = this.lastStderrLine.length > 0 ? ' ' + this.lastStderrLine : '';
    this.log('socat exit code=' + (code === null ? 'null' : String(code)) + tail);
    this.lastStderrLine = '';
    const waiters = this.childExitWaiters;
    this.childExitWaiters = [];
    for (const w of waiters) w();
    if (this.stopped) return;
    const wait = retryIntervalMs(this.exitsInARow, RETRY_BASE_MS, RETRY_CAP_MS, this.random);
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      void this.restartSocat();
    }, wait);
  }

  private async restartSocat(): Promise<void> {
    if (this.stopped) return;
    if (this.socket === null) return;
    const nodePort = (this.socket.address() as AddressInfo).port;
    let socatPort: number;
    try {
      socatPort = await this.reservePort();
    } catch (err) {
      this.log('port reservation: ' + (err as Error).message);
      // Treat the failure like a socat exit so the retry schedule moves on.
      this.scheduleNextRetry();
      return;
    }
    if (this.stopped) return;
    this.socatPort = socatPort;
    const ok = await this.spawnSocat(nodePort, socatPort);
    if (!ok) {
      this.scheduleNextRetry();
    }
  }

  private scheduleNextRetry(): void {
    if (this.stopped) return;
    // MESH_INTERFACE → FIPS → "A failed IPv6 host never stops the node"
    // — a failed respawn (port reservation refused, `socat` ENOENT or
    // any other error before `spawn`) counts toward `exitsInARow` the
    // same way an exit does; a persistent cause rides the same retry
    // schedule and reaches `RETRY_CAP_MS` as the exit path does.
    this.exitsInARow += 1;
    const wait = retryIntervalMs(this.exitsInARow, RETRY_BASE_MS, RETRY_CAP_MS, this.random);
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      void this.restartSocat();
    }, wait);
  }

  private async runIpSequence(): Promise<{
    made: boolean;
    error: { name: string; message: string } | null;
  }> {
    let made = false;
    const sequence: { name: string; args: string[] }[] = [
      { name: 'tuntap add', args: ['tuntap', 'add', 'mode', 'tun', 'dev', this.device] },
      {
        name: 'addr add',
        args: ['-6', 'addr', 'add', `${this.meshAddress}/128`, 'dev', this.device, 'nodad'],
      },
      {
        name: 'link set mtu up',
        args: ['link', 'set', 'dev', this.device, 'mtu', String(FIPS_IPV6_MTU), 'up'],
      },
      { name: 'route add fd00::/8', args: ['-6', 'route', 'add', 'fd00::/8', 'dev', this.device] },
    ];
    for (const { name, args } of sequence) {
      try {
        await this.run('ip', args);
      } catch (err) {
        return { made, error: { name, message: (err as Error).message } };
      }
      made = true;
    }
    return { made, error: null };
  }

  private async reservePort(): Promise<number> {
    const probe = dgram.createSocket({ type: 'udp4' });
    probe.on('error', () => {
      /* ignored — the probe is torn down right after it binds */
    });
    await bindLoopbackEphemeral(probe);
    const port = (probe.address() as AddressInfo).port;
    await new Promise<void>((resolve) => probe.close(() => resolve()));
    return port;
  }

  private async deleteDeviceQuiet(): Promise<void> {
    try {
      await this.run('ip', ['link', 'del', this.device]);
    } catch {
      /* a device that is not there is fine */
    }
  }

  private async closeSocket(): Promise<void> {
    if (this.socket === null) return;
    const socket = this.socket;
    this.socket = null;
    await new Promise<void>((resolve) => {
      try {
        socket.close(() => resolve());
      } catch {
        resolve();
      }
    });
  }

  private nextIdentification(): number {
    const id = this.identification;
    this.identification = (this.identification + 1) >>> 0;
    return id;
  }
}

function bindLoopbackEphemeral(socket: dgram.Socket): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const onError = (err: Error): void => reject(err);
    socket.once('error', onError);
    socket.bind(0, '127.0.0.1', () => {
      socket.removeListener('error', onError);
      resolve();
    });
  });
}

async function defaultReadOperstate(device: string): Promise<string | null> {
  try {
    return (await readFile(`/sys/class/net/${device}/operstate`, 'utf8')).trim();
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
}

async function defaultRun(cmd: string, args: readonly string[]): Promise<void> {
  try {
    await execFileAsync(cmd, [...args]);
  } catch (err) {
    const e = err as NodeJS.ErrnoException & { stderr?: string | Buffer };
    const stderr = e.stderr !== undefined ? String(e.stderr).trim() : '';
    const message = stderr.length > 0 ? stderr : (e.message ?? String(err));
    throw new Error(message);
  }
}
