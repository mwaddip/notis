// MESH_INTERFACE → Acceptance → "Through a gateway" — "A host behind a FIPS
// gateway — the original FIPS daemon's release and its `fips-gateway` —
// resolves a node's `<npub>.fips` at the gateway, dials WebRTC-direct at
// the pool address it answers, and reads the node's answers byte for byte
// equal to its direct HTTP answers; a TCP connection from that host to the
// node's HTTP port at the pool address does not answer; with the node's
// `socat` killed, the host reads the node again once `socat` is back,
// and again once the node has restarted
// (→ FIPS → "A TUN device `socat` holds carries the packets")."
//
// Five sub-steps, in order:
//   1. The gateway answers pub1's name. `dig AAAA <pub1's npub>.fips` at
//      the gateway's DNS answers an address inside the pool. The pool is
//      the gateway's `fips.yaml` `gateway.pool` (`fd01::/112`, v0.5.3's
//      default). `verdictS11Resolve`.
//   2. Probes byte for byte, reached at the pool address. The miner is
//      paused (SIGSTOP on its leaves) so `/blocks/current` and the proof
//      route do not move between the mesh probe and the direct read.
//      `ipv6-client.mjs` in `notismesh-lanclient` runs `startMeshClient`
//      with pub1 alone as first contact at `/ip6/<answer>/udp/
//      FIPS_IPV6_WEBRTC_PORT/webrtc-direct/certhash/<certhash>/p2p/
//      <peer id>`, reads `/blocks/current` and `/nipopow/proof/24/20`
//      through the client's `fetch`, and names the connection the
//      client reached pub1 at. Each pair's `sha256` and `bytes` equal
//      the direct read, and the client reached pub1 at the pool address
//      alone (not at any other). `verdictS11Probe`.
//   3. The filter — a TCP connection from `lanclient` to
//      `[<answer>]:<pub1's HTTP port>` does not answer within 5 s
//      (refused or timed out). MESH_INTERFACE → FIPS → "From the mesh,
//      the node's kernel sees only what the node serves there": the mesh
//      lets UDP to `FIPS_IPV6_WEBRTC_PORT` through and nothing else, so
//      pub1's HTTP listener at the pool address is not reachable.
//      `verdictS11Filter`.
//   4. `socat` comes back — MESH_INTERFACE → FIPS → "A TUN device `socat`
//      holds carries the packets": a `socat` that exits is started again
//      after a wait drawn as a retry is. The step picks the `socat` PID
//      inside pub1's namespace (the process whose argv names
//      `tun-name=notis0`), kills it with SIGKILL, waits for a new PID,
//      and reads `/blocks/current` again through the client. The wait is
//      bounded at `RETRY_BASE_MS + 5 s` — the first retry's whole upper
//      bound is `RETRY_BASE_MS` with 5 s of slack for `socat`'s own
//      spawn — and the second probe equals the direct read on the first
//      poll. `verdictS11Restart`.
//   5. pub1 restarted — MESH_INTERFACE → FIPS → "A TUN device `socat`
//      holds carries the packets" (a device an earlier run left is
//      replaced, whatever ended that run): pub1's notis node is stopped
//      (`stopTree` on its recorded PID) and restarted from its recorded
//      entry (`restartFromEntry` with `pidsPath`, so `pids.json` names
//      the new PID). The step waits until pub1's networking is up
//      (`waitNetworkingUp` on its admin port), reads `ip -o link show
//      notis0` in pub1's namespace (present and UP), reads
//      `/blocks/current` direct, and reads it through the gateway again
//      with `ipv6-client.mjs` within the gateway's second session
//      rekey (`RESTART_REREAD_WAIT_MS`). The
//      measurement names the old and new PIDs, the device line, the
//      direct and mesh reads, and the time to the first equal read.
//      `verdictS11Reread`.
//
// `finally`: pub1 restarted if a step left it stopped (as s3's teardown
// does), `miner-steady` resumed as s9 and s10 do, anything the scenario
// added removed, and the stage's default `config.json` written back
// last.

import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { FaultLog } from '../lib/fault-log.mjs';
import {
  verdictS11Resolve, verdictS11Probe, verdictS11Filter, verdictS11Restart,
  verdictS11Reread,
} from '../lib/verdicts.mjs';
import { writeStageDefault } from '../lib/scenario-config.mjs';
import {
  execIn, readDirect, findPid, signal, signalPid, leafPids, descendantPids,
  stopTree, restartFromEntry, waitNetworkingUp,
} from '../lib/measure.mjs';
import { StepRecorder } from '../lib/step-recorder.mjs';
import { extractNotisNpubFromMeshIdentity } from './s10-through-a-stranger.mjs';

export const NAME = 's11';
const ACCESS_HOST = 'pub1';
const GATEWAY_HOST = 'gateway';
const LAN_HOST = 'lanclient';
// MESH_INTERFACE → FIPS → "A node is an IPv6 host on the mesh when its
// operator turns it on" — the pool the gateway's `fips.yaml` names and
// the gateway's LAN DNS address. The two values are fixed by the
// gateway's configuration: `fd01::/112` and `[2001:db8:1::1]:53`.
const POOL_PREFIX = 'fd01::/112';
const GATEWAY_LAN_ADDR = '2001:db8:1::1';
// MESH_INTERFACE → FIPS → "A TUN device `socat` holds carries the
// packets" — the device the node makes. The `socat` restart is bounded
// by `retryIntervalMs(1, …)` = `RETRY_BASE_MS` in the whole, plus 5 s
// of slack for `socat`'s own spawn.
const SOCAT_DEVICE = 'notis0';
const RETRY_BASE_MS = 5_000;
const SOCAT_RESTART_WAIT_MS = RETRY_BASE_MS + 5_000;
// The step-3 TCP dial: short-timeout so a refused or dropped dial
// returns within 5 s (5 s is the contract's "does not answer within 5 s").
const FILTER_DIAL_TIMEOUT_MS = 5_000;
// The step-5 re-read bound: scenario-level time budget for the IPv6
// client to read `/blocks/current` through the gateway equal to pub1's
// direct read after pub1 restarts. The bound holds the gateway's second
// session rekey after the restart — MESH_INTERFACE → FIPS → "A gateway
// reaches a restarted node again at its session rekeys" — and two whole
// client attempts: one client call waits 150 s, and
// `CLIENT_ATTEMPT_TIMEOUT_MS` holds a whole call with a short pause
// (`CLIENT_ATTEMPT_PAUSE_MS`) between the two. An attempt starts only
// when its whole timeout fits the bound: 160 s + 3 s pause + 160 s is
// 323 s, inside 330 s, so two attempts run and a third does not.
const RESTART_REREAD_WAIT_MS = 330_000;
const CLIENT_ATTEMPT_TIMEOUT_MS = 160_000;
const CLIENT_ATTEMPT_PAUSE_MS = 3_000;

const PROBE_PATHS = ['/blocks/current', '/nipopow/proof/24/20'];

export function describe() {
  return [
    'the gateway answers pub1\'s name',
    'probes byte for byte, client reached pub1 at the pool address',
    'the filter — a TCP connection to pub1\'s HTTP port at the pool address does not answer',
    '`socat` comes back — a new PID appears and the probe equals the direct read',
    'pub1 restarted — a new PID appears, notis0 is UP, and the probe equals the direct read',
  ];
}

/**
 * MESH_INTERFACE → FIPS → "A node is an IPv6 host on the mesh when its
 * operator turns it on" — the pool test: is `addr` inside the IPv6
 * prefix `pool` (`<hex>/<prefix length>`)? Pure, no I/O. Reads a CIDR
 * with a `/` separator, parses each side's address through
 * `expandIpv6`, and compares the first `prefixLen` bits.
 */
export function addressInPool(addr, pool) {
  if (typeof addr !== 'string' || typeof pool !== 'string') return false;
  const slash = pool.indexOf('/');
  if (slash < 0) return false;
  const poolAddr = pool.slice(0, slash);
  const prefixLen = Number(pool.slice(slash + 1));
  if (!Number.isInteger(prefixLen) || prefixLen < 0 || prefixLen > 128) return false;
  let bytesA;
  let bytesB;
  try {
    bytesA = expandIpv6(addr);
    bytesB = expandIpv6(poolAddr);
  } catch {
    return false;
  }
  if (bytesA.length !== 16 || bytesB.length !== 16) return false;
  const fullBytes = Math.floor(prefixLen / 8);
  for (let i = 0; i < fullBytes; i += 1) {
    if (bytesA[i] !== bytesB[i]) return false;
  }
  const rem = prefixLen - fullBytes * 8;
  if (rem > 0) {
    const mask = (0xff << (8 - rem)) & 0xff;
    if ((bytesA[fullBytes] & mask) !== (bytesB[fullBytes] & mask)) return false;
  }
  return true;
}

/**
 * Parse an IPv6 address string as 16 bytes. Accepts the compressed
 * forms the kernel and `dig` print (`fd01::a0e2`, `::1`,
 * `2001:db8:1::2`) and the uncompressed form; refuses an input that is
 * not a valid IPv6 address with a throw so the caller's try/catch sees
 * the defect in context. No zone id; the mesh's addresses have none.
 */
export function expandIpv6(text) {
  if (typeof text !== 'string' || text.length === 0) throw new Error('empty');
  if (text.includes('.')) throw new Error('v4-mapped not supported here');
  const parts = text.split('::');
  if (parts.length > 2) throw new Error('more than one ::');
  const leftText = parts[0] ?? '';
  const rightText = parts.length === 2 ? parts[1] : null;
  const left = leftText === '' ? [] : leftText.split(':');
  const right = rightText === null ? null : (rightText === '' ? [] : rightText.split(':'));
  const groups = [];
  if (right === null) {
    for (const g of left) groups.push(parseGroup(g));
    if (groups.length !== 8) throw new Error(`expected 8 groups, got ${groups.length}`);
  } else {
    const leftGroups = left.map(parseGroup);
    const rightGroups = right.map(parseGroup);
    const filled = 8 - leftGroups.length - rightGroups.length;
    if (filled < 0) throw new Error('too many groups for ::');
    for (const g of leftGroups) groups.push(g);
    for (let i = 0; i < filled; i += 1) groups.push(0);
    for (const g of rightGroups) groups.push(g);
  }
  const out = new Uint8Array(16);
  for (let i = 0; i < 8; i += 1) {
    out[i * 2] = (groups[i] >> 8) & 0xff;
    out[i * 2 + 1] = groups[i] & 0xff;
  }
  return out;
}

function parseGroup(text) {
  if (text.length === 0 || text.length > 4) throw new Error(`group "${text}"`);
  if (!/^[0-9a-fA-F]+$/.test(text)) throw new Error(`group "${text}"`);
  return parseInt(text, 16);
}

/**
 * Pull the first address out of `dig +short AAAA <name>` stdout. Each
 * answered record is on its own line; the first non-empty line that
 * parses as an IPv6 address is returned. An empty answer (no record)
 * answers `null`, as does one whose only lines fail to parse — the
 * verdict then reads FAIL with the raw text in the measurement.
 */
export function parseDigShortAaaa(stdout) {
  const text = typeof stdout === 'string' ? stdout : stdout.toString('utf8');
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    if (line === '') continue;
    if (line.startsWith(';')) continue;
    try {
      expandIpv6(line);
      return line;
    } catch {
      // Not an address line (a CNAME, an error, a noise line) — keep
      // reading; `dig +short` prints one record per line but a comment
      // or an error can land here too.
    }
  }
  return null;
}

/**
 * MESH_INTERFACE → FIPS → "The node listens for WebRTC-direct at its
 * mesh address and announces it nowhere" — the client's first-contact
 * multiaddr for pub1: the pool address the gateway's DNS answered,
 * `@dagsocial/net`'s `FIPS_IPV6_WEBRTC_PORT`, the certhash from pub1's
 * own WebRTC-direct address (`identities.json` or `/mesh/identity`),
 * and pub1's peer id. The caller hands the parsed identity and the DNS
 * answer; the port comes from net, so the scenario's dialled port is
 * net's constant and nothing else. Throws when the identity carries no
 * WebRTC-direct address with a certhash, or no `/p2p/<peer id>`
 * trailer, so the scenario names the defect in its own words.
 */
export async function firstContactMultiaddrFromIdentity(identity, poolAddr) {
  if (identity === null || typeof identity !== 'object') {
    throw new Error('identity is not an object');
  }
  if (typeof poolAddr !== 'string' || poolAddr === '') {
    throw new Error('poolAddr empty');
  }
  const { FIPS_IPV6_WEBRTC_PORT } = await import('@dagsocial/net');
  const addrs = Array.isArray(identity.multiaddrs) ? identity.multiaddrs : [];
  let certhash = null;
  let peerIdStr = null;
  for (const a of addrs) {
    if (typeof a !== 'string') continue;
    if (!a.includes('/webrtc-direct/')) continue;
    const certIdx = a.indexOf('/certhash/');
    if (certIdx < 0) continue;
    const parts = a.split('/');
    for (let i = 0; i < parts.length - 1; i += 1) {
      if (parts[i] === 'certhash') certhash = parts[i + 1];
      if (parts[i] === 'p2p') peerIdStr = parts[i + 1];
    }
    if (certhash !== null && peerIdStr !== null) break;
  }
  if (certhash === null || peerIdStr === null) {
    throw new Error('identity carries no /webrtc-direct/certhash/.../p2p/<id>');
  }
  return `/ip6/${poolAddr}/udp/${FIPS_IPV6_WEBRTC_PORT}/webrtc-direct/certhash/${certhash}/p2p/${peerIdStr}`;
}

/**
 * MESH_INTERFACE → FIPS → "A TUN device `socat` holds carries the
 * packets" — the `socat` PID inside pub1's namespace is the process
 * whose argv carries `TUN,tun-name=<device>,…`. The `socat` driver
 * spawns one child per device, so one line matches. `psOutput` is
 * `ps -eo pid,args` stdout (one line per process); the first line
 * whose args contain `tun-name=<device>` answers its PID. No match
 * answers `null`.
 */
export function pickSocatPid(psOutput, device) {
  if (typeof psOutput !== 'string') return null;
  if (typeof device !== 'string' || device === '') return null;
  const needle = `tun-name=${device}`;
  for (const rawLine of psOutput.split('\n')) {
    const line = rawLine.trim();
    if (line === '') continue;
    if (!line.includes(needle)) continue;
    const sp = line.indexOf(' ');
    if (sp <= 0) continue;
    const pidText = line.slice(0, sp);
    const pid = Number(pidText);
    if (!Number.isInteger(pid) || pid <= 0) continue;
    return pid;
  }
  return null;
}

/**
 * MESH_INTERFACE → Acceptance → "Through a gateway" — the fault log
 * records every command the scenario would run inside its namespaces,
 * for a reader of the dry-run. No namespace is entered; no process is
 * signalled; no file is written. Exec mode runs the commands one at a
 * time inside `run(ctx)`.
 */
export function applyFaults(log, topology) {
  const gatewayRow = topology?.hosts?.[GATEWAY_HOST];
  const lanRow = topology?.hosts?.[LAN_HOST];
  const pub1Row = topology?.hosts?.[ACCESS_HOST];
  const gatewayAddr = gatewayRow?.gateway?.lanAddr ?? GATEWAY_LAN_ADDR;
  const httpPort = pub1Row?.node?.httpPort ?? null;
  // Dry-run names each step's commands as records so a reader of the
  // whole output sees what the scenario would do. The exec path runs
  // its own commands and records them as it does.
  const gatewayNs = `notismesh-${GATEWAY_HOST}`;
  const lanNs = `notismesh-${LAN_HOST}`;
  const pub1Ns = `notismesh-${ACCESS_HOST}`;
  const digCmd = `sudo ip netns exec ${lanNs} dig +short +time=5 AAAA <pub1-npub>.fips @${gatewayAddr}`;
  log.records.push(`[scenario:${NAME}:step1] ${digCmd}`);
  log.records.push(`[scenario:${NAME}:step2] sudo ip netns exec ${lanNs} sudo -u <user> -- node <ipv6-client.mjs> <first-contact> <path>…`);
  const dialCmd = `sudo ip netns exec ${lanNs} curl --connect-timeout 5 --max-time 6 -s -o /dev/null http://[<answer>]:${httpPort}/`;
  log.records.push(`[scenario:${NAME}:step3] ${dialCmd}`);
  log.records.push(`[scenario:${NAME}:step4] sudo ip netns exec ${pub1Ns} ps -eo pid,args | <pick socat for ${SOCAT_DEVICE}> → kill -KILL <pid>`);
  log.records.push(`[scenario:${NAME}:step5] stopTree <notis:${ACCESS_HOST}> → restartFromEntry → sudo ip netns exec ${pub1Ns} ip -o link show ${SOCAT_DEVICE} → sudo ip netns exec ${lanNs} sudo -u <user> -- node <ipv6-client.mjs> <first-contact> --path /blocks/current`);
  log.records.push(`[fault:${NAME}:miner-steady-pause] kill -STOP <miner-steady-innermost-pids>`);
  log.records.push(`[fault:remove:${NAME}:miner-steady-pause] kill -CONT <miner-steady-innermost-pids>`);
  if (log.dryRun) {
    process.stdout.write(`[scenario:${NAME}:step1] ${digCmd}\n`);
    process.stdout.write(`[scenario:${NAME}:step2] sudo ip netns exec ${lanNs} sudo -u <user> -- node ipv6-client.mjs …\n`);
    process.stdout.write(`[scenario:${NAME}:step3] ${dialCmd}\n`);
    process.stdout.write(`[scenario:${NAME}:step4] sudo ip netns exec ${pub1Ns} ps -eo pid,args | <pick socat for ${SOCAT_DEVICE}> → kill -KILL <pid>\n`);
    process.stdout.write(`[scenario:${NAME}:step5] stopTree <notis:${ACCESS_HOST}> → restartFromEntry → sudo ip netns exec ${pub1Ns} ip -o link show ${SOCAT_DEVICE} → sudo ip netns exec ${lanNs} sudo -u <user> -- node ipv6-client.mjs …\n`);
    process.stdout.write(`[fault:${NAME}:miner-steady-pause] kill -STOP <miner-steady-innermost-pids>\n`);
    process.stdout.write(`[fault:remove:${NAME}:miner-steady-pause] kill -CONT <miner-steady-innermost-pids>\n`);
  }
  if (lanRow === undefined || gatewayRow === undefined || pub1Row === undefined) {
    log.records.push(`[scenario:${NAME}:warning] topology lacks one of ${GATEWAY_HOST}, ${LAN_HOST}, ${ACCESS_HOST}`);
  }
}

/**
 * MESH_INTERFACE → FIPS → "The node answers; it opens nothing" — a TCP
 * dial from `ns` to `[addr]:port` that fails within `timeoutMs`. Shape
 * matches s10's `tcpDialFails`: curl with `--connect-timeout` so a
 * dropped SYN times out in seconds, a refused dial exits `Connection
 * refused` at once. Returns an object with `failed` (true when curl's
 * exit was non-zero) and `reason` (`refused` | `timed-out` | `ok`), so
 * the measurement names which path landed.
 */
export function tcpDialIpv6(ns, addr, port, { user, timeoutMs = FILTER_DIAL_TIMEOUT_MS }) {
  const seconds = Math.max(1, Math.floor(timeoutMs / 1000));
  try {
    execIn(ns, [
      'curl', '-sS', '-o', '/dev/null',
      '--connect-timeout', String(seconds),
      '--max-time', String(seconds + 1),
      `http://[${addr}]:${port}/`,
    ], { user, timeoutMs: timeoutMs + 3_000 });
    return { failed: false, reason: 'ok' };
  } catch (err) {
    const text = String(err?.stderr ?? err?.message ?? err);
    const refused = /refused/i.test(text);
    return { failed: true, reason: refused ? 'refused' : 'timed-out' };
  }
}

/**
 * MESH_INTERFACE → FIPS → "A node's FIPS address is `/fips/<npub>/p2p/
 * <peer id>`" — read pub1's FIPS npub from its `/mesh/identity`
 * answer. The same shape `s10`'s `extractNotisNpubFromMeshIdentity`
 * reads; imported here so one definition serves both scenarios.
 */
function pub1NpubFromIdentity(identity) {
  return extractNotisNpubFromMeshIdentity(identity);
}

/**
 * MESH_INTERFACE → FIPS → "A TUN device `socat` holds carries the
 * packets" — read `device`'s presence and operstate inside `ns` via
 * `ip -o link show <device>`. The operstate is the line's `state`
 * field (`state UP`, `state DOWN`, `state UNKNOWN`); a held device
 * reads `up` (the contract's word for it). A missing device reads
 * `{ present: false, state: null, up: false }` from `ip`'s non-zero
 * exit ("does not exist" / "Cannot find device" on stderr). Any
 * other non-zero exit lands in `error`, so the caller FAILs its
 * step with the error named rather than throwing out of it — the
 * step recorder would otherwise catch the throw as FAIL with
 * `{ error: <message> }` only, losing the rest of the measurement.
 */
function readNotisDevice(ns, device, user) {
  try {
    const buf = execIn(ns, ['ip', '-o', 'link', 'show', device], { user, timeoutMs: 8_000 });
    const text = buf.toString('utf8');
    const stateMatch = text.match(/\bstate\s+(UP|DOWN|UNKNOWN)\b/);
    const state = stateMatch === null ? null : stateMatch[1];
    const up = state === 'UP';
    return { name: device, present: true, state, up };
  } catch (err) {
    const text = String(err?.capturedStderr ?? err?.message ?? err);
    if (/does not exist|Cannot find device/i.test(text)) {
      return { name: device, present: false, state: null, up: false };
    }
    return { name: device, present: false, state: null, up: false, error: text };
  }
}

export async function run(ctx) {
  const log = new FaultLog({ dryRun: ctx.dryRun, scenario: NAME });
  const started = Date.now();
  const rec = new StepRecorder();

  if (ctx.dryRun) {
    applyFaults(log, ctx.topology);
    for (const name of describe()) rec.skipped(name);
    log.removeAll();
    return { scenario: NAME, startedAt: started, endedAt: Date.now(), steps: rec.steps, faults: log.records };
  }

  const identitiesPath = join(ctx.outDir, 'identities.json');
  const identities = existsSync(identitiesPath) ? JSON.parse(readFileSync(identitiesPath, 'utf8')) : null;
  if (identities === null) {
    throw new Error('s11: identities.json missing; stage:up did not run');
  }
  const pub1Row = identities[ACCESS_HOST];
  if (!pub1Row || typeof pub1Row.notisId !== 'string') {
    throw new Error(`s11: identities.json has no ${ACCESS_HOST} row`);
  }
  const pub1HttpPort = pub1Row.httpPort;
  if (typeof pub1HttpPort !== 'number') {
    throw new Error(`s11: identities.json ${ACCESS_HOST} row has no httpPort`);
  }
  const pub1Npub = pub1NpubFromIdentity(pub1Row);
  if (pub1Npub === null) {
    throw new Error(`s11: ${ACCESS_HOST} /mesh/identity carries no /fips/<npub>/p2p/<peer id>`);
  }
  const minerEntry = findPid(ctx.pids?.pids, 'miner-steady');
  const pub1Entry = findPid(ctx.pids?.pids, `notis:${ACCESS_HOST}`);
  let pausedPids = [];
  let pub1Stopped = false;
  const lanNs = `notismesh-${LAN_HOST}`;
  const pub1Ns = `notismesh-${ACCESS_HOST}`;
  const gatewayRow = ctx.topology.hosts[GATEWAY_HOST];
  const gatewayAddr = gatewayRow?.gateway?.lanAddr ?? GATEWAY_LAN_ADDR;

  let poolAnswer = null;

  try {
    // --- Step 1: the gateway answers pub1's name ---
    await rec.step(describe()[0], async () => {
      const buf = execIn(lanNs, [
        'dig', '+short', '+time=5', 'AAAA', `${pub1Npub}.fips`, `@${gatewayAddr}`,
      ], { user: ctx.invokingUser, timeoutMs: 15_000 });
      const stdout = buf.toString('utf8');
      poolAnswer = parseDigShortAaaa(stdout);
      const m = {
        name: `${pub1Npub}.fips`,
        poolAnswer,
        pool: POOL_PREFIX,
        digStdout: stdout.slice(0, 400),
      };
      return { verdict: verdictS11Resolve(m), measurement: m };
    });

    if (minerEntry !== null) {
      pausedPids = leafPids(minerEntry.pid);
      for (const leaf of pausedPids) {
        signal(leaf, 'SIGSTOP');
      }
      log.records.push(`[fault:${NAME}:miner-steady-pause] kill -STOP ${pausedPids.join(' ')} (leaves of ${minerEntry.pid})`);
    }

    // --- Step 2: probes byte for byte, reached at the pool address ---
    await rec.step(describe()[1], async () => {
      if (typeof poolAnswer !== 'string') {
        return { verdict: 'FAIL', measurement: { reason: 'step 1 did not answer with a pool address' } };
      }
      const firstContact = await firstContactMultiaddrFromIdentity(pub1Row, poolAnswer);
      const probes = [];
      for (const probePath of PROBE_PATHS) {
        const directUrl = `http://127.0.0.1:${pub1HttpPort}${probePath}`;
        const direct = readDirect(pub1Ns, directUrl);
        probes.push({ path: probePath, direct });
      }
      // The IPv6 client runs inside `lanclient`'s namespace, as the
      // invoking user. It reads every path through the same mesh client
      // the page uses (`@dagsocial/web/mesh`'s `startMeshClient`,
      // dist-mesh bundle).
      const clientScript = join(ctx.outDir, '..', 'lib', 'ipv6-client.mjs');
      const argv = [
        ctx.nodeBin, clientScript,
        '--notis-id', pub1Row.notisId,
        '--first-contact', firstContact,
        '--pool', POOL_PREFIX,
        '--network', ctx.topology.network ?? 'devnet',
        ...PROBE_PATHS.flatMap((p) => ['--path', p]),
      ];
      const buf = execIn(lanNs, argv, { user: ctx.invokingUser, timeoutMs: 180_000 });
      const answer = JSON.parse(buf.toString('utf8'));
      if (answer === null || typeof answer !== 'object') {
        return { verdict: 'FAIL', measurement: { reason: 'ipv6-client.mjs did not answer with a JSON object', answer } };
      }
      const probeRows = Array.isArray(answer.probes) ? answer.probes : [];
      for (const p of probes) {
        const row = probeRows.find((r) => r?.path === p.path) ?? null;
        p.probe = row === null ? null : { sha256: row.sha256 ?? null, bytes: row.bytes ?? null };
      }
      const m = {
        nodeId: pub1Row.notisId,
        poolAnswer,
        reachedAtPool: answer.reachedAtPool === true,
        reachedAddr: answer.reachedAddr ?? null,
        transport: answer.transport ?? null,
        probes,
      };
      return { verdict: verdictS11Probe(m), measurement: m };
    });

    // --- Step 3: the filter — TCP to pub1's HTTP port at the pool ---
    await rec.step(describe()[2], async () => {
      if (typeof poolAnswer !== 'string') {
        return { verdict: 'FAIL', measurement: { reason: 'step 1 did not answer with a pool address' } };
      }
      const dial = tcpDialIpv6(lanNs, poolAnswer, pub1HttpPort, {
        user: ctx.invokingUser,
        timeoutMs: FILTER_DIAL_TIMEOUT_MS,
      });
      const m = {
        poolAnswer,
        httpPort: pub1HttpPort,
        dialFailed: dial.failed,
        reason: dial.reason,
      };
      return { verdict: verdictS11Filter(m), measurement: m };
    });

    // --- Step 4: `socat` comes back ---
    await rec.step(describe()[3], async () => {
      if (typeof poolAnswer !== 'string') {
        return { verdict: 'FAIL', measurement: { reason: 'step 1 did not answer with a pool address' } };
      }
      const psBefore = execIn(pub1Ns, ['ps', '-eo', 'pid,args'], { user: ctx.invokingUser, timeoutMs: 8_000 });
      const pidBefore = pickSocatPid(psBefore.toString('utf8'), SOCAT_DEVICE);
      if (pidBefore === null) {
        return { verdict: 'FAIL', measurement: { reason: `no socat for ${SOCAT_DEVICE} in ${pub1Ns}` } };
      }
      signalPid(pidBefore, 'SIGKILL');
      const deadline = Date.now() + SOCAT_RESTART_WAIT_MS;
      let pidAfter = null;
      while (Date.now() < deadline) {
        const psAgain = execIn(pub1Ns, ['ps', '-eo', 'pid,args'], { user: ctx.invokingUser, timeoutMs: 8_000 });
        const pid = pickSocatPid(psAgain.toString('utf8'), SOCAT_DEVICE);
        if (pid !== null && pid !== pidBefore) {
          pidAfter = pid;
          break;
        }
        await sleep(500);
      }
      // Read pub1 again through the mesh client at the gateway; one
      // probe is enough here — the step asserts the restarted `socat`
      // carries the same bytes a direct read sees.
      const directUrl = `http://127.0.0.1:${pub1HttpPort}/blocks/current`;
      const direct = readDirect(pub1Ns, directUrl);
      const firstContact = await firstContactMultiaddrFromIdentity(pub1Row, poolAnswer);
      const argv = [
        ctx.nodeBin, join(ctx.outDir, '..', 'lib', 'ipv6-client.mjs'),
        '--notis-id', pub1Row.notisId,
        '--first-contact', firstContact,
        '--pool', POOL_PREFIX,
        '--network', ctx.topology.network ?? 'devnet',
        '--path', '/blocks/current',
      ];
      const buf = execIn(lanNs, argv, { user: ctx.invokingUser, timeoutMs: 120_000 });
      const answer = JSON.parse(buf.toString('utf8'));
      const probeRows = Array.isArray(answer?.probes) ? answer.probes : [];
      const probeRow = probeRows.find((r) => r?.path === '/blocks/current') ?? null;
      const probeAfter = probeRow === null ? null : { sha256: probeRow.sha256 ?? null, bytes: probeRow.bytes ?? null };
      const m = {
        pidBefore,
        pidAfter,
        direct,
        probeAfter,
      };
      return { verdict: verdictS11Restart(m), measurement: m };
    });

    // --- Step 5: pub1 restarted — the host reads it through the gateway again ---
    await rec.step(describe()[4], async () => {
      if (typeof poolAnswer !== 'string') {
        return { verdict: 'FAIL', measurement: { reason: 'step 1 did not answer with a pool address' } };
      }
      if (pub1Entry === null) {
        return { verdict: 'FAIL', measurement: { reason: `pids.json has no notis:${ACCESS_HOST} entry` } };
      }
      const pidBefore = pub1Entry.pid;
      // Set `pub1Stopped` ahead of `stopTree` so a throw after signalling
      // still leaves the teardown to restart pub1.
      pub1Stopped = true;
      try {
        const stopResult = await stopTree(pidBefore, { timeoutMs: 15_000 });
        log.records.push(`[fault:${NAME}:stop-${ACCESS_HOST}-notis] stopTree tree=${stopResult.initialTree.join(',')} term=${stopResult.termSent.length} kill=${stopResult.killSent.length}`);
      } catch (err) {
        return { verdict: 'FAIL', measurement: { pidBefore, reason: `stopTree failed: ${err?.message ?? err}` } };
      }
      let pidAfter;
      try {
        pidAfter = restartFromEntry(pub1Entry, { pidsPath: ctx.pidsPath });
        pub1Entry.pid = pidAfter;
        pub1Stopped = false;
      } catch (err) {
        return { verdict: 'FAIL', measurement: { pidBefore, pidAfter: null, reason: `restartFromEntry failed: ${err?.message ?? err}` } };
      }
      try {
        await waitNetworkingUp(`notismesh-${ACCESS_HOST}`, pub1HttpPort + 1, {
          timeoutMs: 60_000,
          user: ctx.invokingUser,
        });
      } catch (err) {
        return { verdict: 'FAIL', measurement: { pidBefore, pidAfter, reason: `waitNetworkingUp failed: ${err?.message ?? err}` } };
      }
      const device = readNotisDevice(pub1Ns, SOCAT_DEVICE, ctx.invokingUser);
      if (device.error !== undefined) {
        return { verdict: 'FAIL', measurement: { pidBefore, pidAfter, device, reason: `ip -o link show ${SOCAT_DEVICE} failed: ${device.error}` } };
      }
      const directUrl = `http://127.0.0.1:${pub1HttpPort}/blocks/current`;
      const direct = readDirect(pub1Ns, directUrl);
      const firstContact = await firstContactMultiaddrFromIdentity(pub1Row, poolAnswer);
      const argv = [
        ctx.nodeBin, join(ctx.outDir, '..', 'lib', 'ipv6-client.mjs'),
        '--notis-id', pub1Row.notisId,
        '--first-contact', firstContact,
        '--pool', POOL_PREFIX,
        '--network', ctx.topology.network ?? 'devnet',
        '--path', '/blocks/current',
      ];
      // Each client call gets its own full state wait plus slack
      // (`CLIENT_ATTEMPT_TIMEOUT_MS`), so a call does not cut its own
      // wait short.
      const t0 = Date.now();
      let probeAfter = null;
      let timeToEqualMs = null;
      const attempts = [];
      const attemptFits = () =>
        Date.now() - t0 + CLIENT_ATTEMPT_TIMEOUT_MS <= RESTART_REREAD_WAIT_MS;
      while (attemptFits()) {
        if (attempts.length > 0) {
          await sleep(CLIENT_ATTEMPT_PAUSE_MS);
          if (!attemptFits()) break;
        }
        const attemptStart = Date.now();
        const startedMs = attemptStart - t0;
        let exitCode = 0;
        let tail = '';
        let matched = false;
        try {
          const buf = execIn(lanNs, argv, { user: ctx.invokingUser, timeoutMs: CLIENT_ATTEMPT_TIMEOUT_MS });
          const answer = JSON.parse(buf.toString('utf8'));
          const probeRows = Array.isArray(answer?.probes) ? answer.probes : [];
          const probeRow = probeRows.find((r) => r?.path === '/blocks/current') ?? null;
          const latest = probeRow === null
            ? null
            : { sha256: probeRow.sha256 ?? null, bytes: probeRow.bytes ?? null };
          probeAfter = latest;
          if (latest !== null
              && latest.sha256 === direct.sha256
              && latest.bytes === direct.bytes) {
            matched = true;
          }
        } catch (err) {
          exitCode = typeof err?.status === 'number' ? err.status : -1;
          const stderr = String(err?.capturedStderr ?? err?.message ?? err);
          const lines = stderr.split('\n').map((l) => l.trim()).filter((l) => l !== '');
          tail = lines.length === 0 ? '' : lines[lines.length - 1];
        }
        attempts.push({ startedMs, durationMs: Date.now() - attemptStart, exitCode, tail });
        if (matched) {
          timeToEqualMs = Date.now() - t0;
          break;
        }
      }
      const m = {
        pidBefore,
        pidAfter,
        device,
        direct,
        probeAfter,
        timeToEqualMs,
        attempts,
      };
      return { verdict: verdictS11Reread(m), measurement: m };
    });
  } finally {
    if (pub1Stopped && pub1Entry !== null) {
      try {
        const newPid = restartFromEntry(pub1Entry, { pidsPath: ctx.pidsPath });
        pub1Entry.pid = newPid;
        pub1Stopped = false;
        await waitNetworkingUp(`notismesh-${ACCESS_HOST}`, pub1HttpPort + 1, {
          timeoutMs: 60_000,
          user: ctx.invokingUser,
        });
        log.records.push(`[fault:remove:${NAME}:stop-${ACCESS_HOST}-notis] restartFromEntry pid=${newPid}`);
      } catch (err) {
        process.stderr.write(`[s11 teardown] restart ${ACCESS_HOST}: ${err?.message ?? err}\n`);
      }
    }
    if (pausedPids.length > 0 && minerEntry !== null) {
      const treePids = [minerEntry.pid, ...descendantPids(minerEntry.pid)];
      for (const pid of treePids) {
        const r = signalPid(pid, 'SIGCONT');
        if (!r.sent && r.reason !== 'ESRCH') {
          process.stderr.write(`[s11 teardown] SIGCONT ${pid}: ${r.reason}\n`);
        }
      }
      log.records.push(`[fault:remove:${NAME}:miner-steady-pause] kill -CONT ${treePids.join(' ')} (tree of ${minerEntry.pid})`);
    }
    log.removeAll();
    try { writeStageDefault(ctx.outDir); }
    catch (err) { process.stderr.write(`[s11 teardown] writeStageDefault: ${err?.message ?? err}\n`); }
  }
  return {
    scenario: NAME,
    startedAt: started,
    endedAt: Date.now(),
    steps: rec.steps,
    faults: log.records,
  };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

