// MESH_INTERFACE → Acceptance → "By its name" — "A client behind the
// gateway of scenario 11, with no other path to any node and a lookup
// that asks the gateway, starts from a public node's addresses and
// FIPS address and a private node's relay address and FIPS address: it
// looks the public node up once by its `.fips` name, reaches it at the
// pool address with the path `fips-name`, reads its answers byte for
// byte equal to its direct HTTP answers, and reaches the private node
// over FIPS through it in the same check, never looking the private
// node up; the same client with a direct path makes no lookup (→ FIPS
// → "A reader looks a node up by its .fips name when nothing else
// reached it")."
//
// Five sub-steps, in order:
//   1. pub1 looked up once by its name. The Node client runs in
//      `notismesh-lanclient` with the lookup asking the gateway's
//      LAN DNS address; `fips-name-client.mjs` records every lookup
//      by name and the `fips-name` events the client emitted. The
//      step reads exactly one lookup for `<pub1 npub>.fips`, none of
//      priv1's name, and the one `answered` event the pass emitted
//      carries at least one address inside the gateway's pool
//      (`fd01::/112`). `verdictS12Lookup`.
//   2. pub1 reached at the pool address. pub1's entry reads
//      transport `webrtc-direct`, path `fips-name`, and the client's
//      remote address for pub1 carries `/ip6/<addr>` where `<addr>`
//      lies inside the pool. `verdictS12Reached`.
//   3. Probes byte for byte. `/blocks/current` and
//      `/nipopow/proof/24/20` read through the client equal pub1's
//      direct HTTP answers under the paused miner (s11's leaf
//      SIGSTOPs over `miner-steady`'s inner process so neither
//      route's body moves between the probe and the direct read).
//      `verdictS12Probes`.
//   4. priv1 reached through pub1. priv1's entry reads transport
//      `fips` with `via` pub1 and status `ok`, `trailing` or
//      `behind`, and priv1's `.fips` name does not appear among the
//      lookups — the client reaches priv1 over the FIPS link that
//      rides pub1's connection, per the FIPS pass rerun the `.fips`
//      pass triggers in the same check. `verdictS12Priv`.
//   5. A direct path makes no lookup. The same client, in
//      `notismesh-browser` with the lookup handed and the same
//      seeds, reaches pub1 at its public WebRTC-direct address
//      through natC — transport `webrtc-direct`, path `direct`, zero
//      lookups. `verdictS12Direct`.
//
// `finally`: `miner-steady` resumed and the stage's default
// `config.json` written back, as s11 does.

import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { FaultLog } from '../lib/fault-log.mjs';
import {
  verdictS12Lookup, verdictS12Reached, verdictS12Probes,
  verdictS12Priv, verdictS12Direct,
} from '../lib/verdicts.mjs';
import { writeStageDefault } from '../lib/scenario-config.mjs';
import {
  execIn, readDirect, findPid, signal, signalPid, leafPids, descendantPids,
} from '../lib/measure.mjs';
import { StepRecorder } from '../lib/step-recorder.mjs';
import { extractNotisNpubFromMeshIdentity } from './s10-through-a-stranger.mjs';

export const NAME = 's12';
const ACCESS_HOST = 'pub1';
const PRIVATE_HOST = 'priv1';
const LAN_HOST = 'lanclient';
const BROWSER_HOST = 'browser';
// MESH_INTERFACE → FIPS → "A node is an IPv6 host on the mesh when its
// operator turns it on" — the gateway's LAN DNS address and the
// gateway's pool. Fixed by `stage/topology.json` → `hosts.gateway`.
const GATEWAY_LAN_ADDR = '2001:db8:1::1';
const POOL_PREFIX = 'fd01::/112';

const PROBE_PATHS = ['/blocks/current', '/nipopow/proof/24/20'];

// Outer timeout for one `fips-name-client.mjs` run, held by `execIn`.
// Holds the client's own state wait bound (150 s) plus Node startup,
// bundle-module linking and two probe round-trips over the mesh — a
// first dial that loses its packet while the gateway's daemon sets up
// its session is the worst case the bound accepts (`→ "A send to a
// key with no route waits for one"`). Step 5's run reaches pub1
// directly and lands much faster; the same bound is enough.
const CLIENT_RUN_TIMEOUT_MS = 210_000;

export function describe() {
  return [
    'pub1 looked up once by its name',
    'pub1 reached at the pool address',
    'probes byte for byte',
    'priv1 reached through pub1',
    'a direct path makes no lookup',
  ];
}

/**
 * MESH_INTERFACE → The client's node list → "An entry may carry an API
 * base" — a node's own WebRTC-direct address is `/ip4/…/udp/.../
 * webrtc-direct/certhash/…/p2p/<its peer id>`, a plain one with no
 * `/p2p-circuit/` hop. Pull every such address out of an identity's
 * `multiaddrs`. Browser-safe: no `node:` import.
 */
export function webrtcDirectAddrsOf(multiaddrs) {
  if (!Array.isArray(multiaddrs)) return [];
  const out = [];
  for (const a of multiaddrs) {
    if (typeof a !== 'string') continue;
    if (!a.includes('/webrtc-direct/')) continue;
    if (a.includes('/p2p-circuit/')) continue;
    out.push(a);
  }
  return out;
}

/**
 * MESH_INTERFACE → NAT → "A private node announces its relay
 * reservations alone" — the relay addresses are
 * `/p2p-circuit/webrtc/p2p/<id>` under a relay's host. Pull every
 * such address out of a private node's `multiaddrs`.
 */
export function relayAddrsOf(multiaddrs) {
  if (!Array.isArray(multiaddrs)) return [];
  const out = [];
  for (const a of multiaddrs) {
    if (typeof a !== 'string') continue;
    if (!a.includes('/p2p-circuit/webrtc')) continue;
    out.push(a);
  }
  return out;
}

/**
 * MESH_INTERFACE → FIPS → "A node's FIPS address is `/fips/<npub>/p2p/
 * <peer id>`" — the first such entry in a node's `multiaddrs`. A
 * `/fips/.../p2p-circuit/...` is not a FIPS address (→ "A private
 * node's relay addresses ride IP"); answer `null` where none appears.
 */
export function fipsAddrOf(multiaddrs) {
  if (!Array.isArray(multiaddrs)) return null;
  for (const a of multiaddrs) {
    if (typeof a !== 'string') continue;
    if (!a.startsWith('/fips/')) continue;
    if (a.includes('/p2p-circuit/')) continue;
    return a;
  }
  return null;
}

/**
 * MESH_INTERFACE → Acceptance → "By its name" — the fault log records
 * every command the scenario would run inside its namespaces, for a
 * reader of the dry-run. No namespace is entered; no process is
 * signalled; no file is written.
 */
export function applyFaults(log, topology) {
  const lanNs = `notismesh-${LAN_HOST}`;
  const browserNs = `notismesh-${BROWSER_HOST}`;
  const pub1Row = topology?.hosts?.[ACCESS_HOST];
  const privRow = topology?.hosts?.[PRIVATE_HOST];
  log.records.push(`[scenario:${NAME}:step1-4] sudo ip netns exec ${lanNs} sudo -u <user> -- node <fips-name-client.mjs> --access-notis-id <pub1> --access-addr <pub1 webrtc-direct> --access-addr <pub1 fips> --priv-notis-id <priv1> --priv-addr <priv1 relay> --priv-addr <priv1 fips> ${PROBE_PATHS.map((p) => `--path ${p}`).join(' ')} --network <net> --dns-server ${GATEWAY_LAN_ADDR} --lookup`);
  log.records.push(`[scenario:${NAME}:step5] sudo ip netns exec ${browserNs} sudo -u <user> -- node <fips-name-client.mjs> --access-notis-id <pub1> --access-addr <pub1 webrtc-direct> --access-addr <pub1 fips> --priv-notis-id <priv1> --priv-addr <priv1 relay> --priv-addr <priv1 fips> ${PROBE_PATHS.map((p) => `--path ${p}`).join(' ')} --network <net> --dns-server ${GATEWAY_LAN_ADDR} --lookup`);
  log.records.push(`[fault:${NAME}:miner-steady-pause] kill -STOP <miner-steady-innermost-pids>`);
  log.records.push(`[fault:remove:${NAME}:miner-steady-pause] kill -CONT <miner-steady-innermost-pids>`);
  if (log.dryRun) {
    for (const line of log.records.slice(-4)) process.stdout.write(`${line}\n`);
  }
  if (pub1Row === undefined || privRow === undefined) {
    log.records.push(`[scenario:${NAME}:warning] topology lacks one of ${ACCESS_HOST}, ${PRIVATE_HOST}`);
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
    throw new Error('s12: identities.json missing; stage:up did not run');
  }
  const pub1Row = identities[ACCESS_HOST];
  if (!pub1Row || typeof pub1Row.notisId !== 'string') {
    throw new Error(`s12: identities.json has no ${ACCESS_HOST} row`);
  }
  const priv1Row = identities[PRIVATE_HOST];
  if (!priv1Row || typeof priv1Row.notisId !== 'string') {
    throw new Error(`s12: identities.json has no ${PRIVATE_HOST} row`);
  }
  // Each row's `multiaddrs` is the `/mesh/identity` list the node
  // printed — `webrtc-direct` + certhash for pub1, `/p2p-circuit/
  // webrtc/.../p2p/` for priv1, and `/fips/<npub>/p2p/<peer id>` for
  // both. The scenario reads addresses from that list; no second call
  // to `/mesh/identity` is needed.
  const pub1Multiaddrs = Array.isArray(pub1Row.multiaddrs) ? pub1Row.multiaddrs : [];
  const priv1Multiaddrs = Array.isArray(priv1Row.multiaddrs) ? priv1Row.multiaddrs : [];
  const pub1WebrtcAddrs = webrtcDirectAddrsOf(pub1Multiaddrs);
  const pub1FipsAddr = fipsAddrOf(pub1Multiaddrs);
  const priv1RelayAddrs = relayAddrsOf(priv1Multiaddrs);
  const priv1FipsAddr = fipsAddrOf(priv1Multiaddrs);
  if (pub1WebrtcAddrs.length === 0) {
    throw new Error(`s12: ${ACCESS_HOST} multiaddrs carries no WebRTC-direct address`);
  }
  if (pub1FipsAddr === null) {
    throw new Error(`s12: ${ACCESS_HOST} multiaddrs carries no /fips/<npub>/p2p/<peer id>`);
  }
  if (priv1RelayAddrs.length === 0) {
    throw new Error(`s12: ${PRIVATE_HOST} multiaddrs carries no /p2p-circuit/webrtc address`);
  }
  if (priv1FipsAddr === null) {
    throw new Error(`s12: ${PRIVATE_HOST} multiaddrs carries no /fips/<npub>/p2p/<peer id>`);
  }
  const pub1Npub = extractNotisNpubFromMeshIdentity(pub1Row);
  if (pub1Npub === null) {
    throw new Error(`s12: ${ACCESS_HOST} identity carries no /fips/<npub>/p2p/<peer id>`);
  }
  const priv1Npub = extractNotisNpubFromMeshIdentity(priv1Row);
  // priv1's npub need not exist for step 4's PASS — the step asserts
  // no lookup for `<priv1 npub>.fips` — but a row with no npub is a
  // check of its own; a run without one reads `privName` as `null`
  // and the verdict reads a one-sided check (no name to scan against).
  const pub1HttpPort = pub1Row.httpPort;
  if (typeof pub1HttpPort !== 'number') {
    throw new Error(`s12: identities.json ${ACCESS_HOST} row has no httpPort`);
  }

  const accessContactAddrs = [...pub1WebrtcAddrs, pub1FipsAddr];
  const privateContactAddrs = [...priv1RelayAddrs, priv1FipsAddr];

  const minerEntry = findPid(ctx.pids?.pids, 'miner-steady');
  let pausedPids = [];
  const lanNs = `notismesh-${LAN_HOST}`;
  const browserNs = `notismesh-${BROWSER_HOST}`;
  const pub1Ns = `notismesh-${ACCESS_HOST}`;
  const clientScript = join(ctx.outDir, '..', 'lib', 'fips-name-client.mjs');

  const buildArgv = () => [
    ctx.nodeBin, clientScript,
    '--access-notis-id', pub1Row.notisId,
    ...accessContactAddrs.flatMap((a) => ['--access-addr', a]),
    '--priv-notis-id', priv1Row.notisId,
    ...privateContactAddrs.flatMap((a) => ['--priv-addr', a]),
    ...PROBE_PATHS.flatMap((p) => ['--path', p]),
    '--network', ctx.topology.network ?? 'devnet',
    '--dns-server', GATEWAY_LAN_ADDR,
    '--lookup',
  ];

  let lanAnswer = null;
  let browserAnswer = null;

  try {
    if (minerEntry !== null) {
      pausedPids = leafPids(minerEntry.pid);
      for (const leaf of pausedPids) signal(leaf, 'SIGSTOP');
      log.records.push(`[fault:${NAME}:miner-steady-pause] kill -STOP ${pausedPids.join(' ')} (leaves of ${minerEntry.pid})`);
    }

    // One client run in `notismesh-lanclient` covers steps 1–4: the
    // lookup, the reach, the probes and priv1 through pub1 all land
    // in the same check, since the `.fips` pass's rerun of the FIPS
    // pass runs in the same check that `.fips` connected pub1.
    let lanErr = null;
    try {
      const buf = execIn(lanNs, buildArgv(), { user: ctx.invokingUser, timeoutMs: CLIENT_RUN_TIMEOUT_MS });
      lanAnswer = JSON.parse(buf.toString('utf8'));
    } catch (err) {
      lanErr = err;
    }

    // --- Step 1: pub1 looked up once by its name ---
    await rec.step(describe()[0], async () => {
      if (lanErr !== null) {
        return { verdict: 'FAIL', measurement: { reason: `lan client failed: ${lanErr?.message ?? lanErr}` } };
      }
      const name = `${pub1Npub}.fips`;
      const privName = priv1Npub === null ? null : `${priv1Npub}.fips`;
      const m = {
        name,
        privName,
        pool: POOL_PREFIX,
        lookups: lanAnswer?.lookups ?? null,
        fipsNameEvents: Array.isArray(lanAnswer?.fipsNameEvents) ? lanAnswer.fipsNameEvents : [],
      };
      return { verdict: verdictS12Lookup(m), measurement: m };
    });

    // --- Step 2: pub1 reached at the pool address ---
    await rec.step(describe()[1], async () => {
      if (lanErr !== null) {
        return { verdict: 'FAIL', measurement: { reason: `lan client failed: ${lanErr?.message ?? lanErr}` } };
      }
      const n = lanAnswer?.nodes?.[pub1Row.notisId] ?? null;
      const m = {
        nodeId: pub1Row.notisId,
        transport: n?.transport ?? null,
        path: n?.path ?? null,
        remoteAddr: n?.remoteAddr ?? null,
        pool: POOL_PREFIX,
      };
      return { verdict: verdictS12Reached(m), measurement: m };
    });

    // --- Step 3: probes byte for byte ---
    await rec.step(describe()[2], async () => {
      if (lanErr !== null) {
        return { verdict: 'FAIL', measurement: { reason: `lan client failed: ${lanErr?.message ?? lanErr}` } };
      }
      const probes = [];
      const answerProbes = Array.isArray(lanAnswer?.probes) ? lanAnswer.probes : [];
      for (const probePath of PROBE_PATHS) {
        const directUrl = `http://127.0.0.1:${pub1HttpPort}${probePath}`;
        const direct = readDirect(pub1Ns, directUrl);
        const row = answerProbes.find((p) => p?.path === probePath) ?? null;
        const probe = row === null
          ? null
          : { sha256: row.sha256 ?? null, bytes: row.bytes ?? null };
        probes.push({ path: probePath, direct, probe });
      }
      const m = { nodeId: pub1Row.notisId, probes };
      return { verdict: verdictS12Probes(m), measurement: m };
    });

    // --- Step 4: priv1 reached through pub1 ---
    await rec.step(describe()[3], async () => {
      if (lanErr !== null) {
        return { verdict: 'FAIL', measurement: { reason: `lan client failed: ${lanErr?.message ?? lanErr}` } };
      }
      const n = lanAnswer?.nodes?.[priv1Row.notisId] ?? null;
      const m = {
        privNodeId: priv1Row.notisId,
        pub1NodeId: pub1Row.notisId,
        transport: n?.transport ?? null,
        via: n?.via ?? null,
        status: n?.status ?? null,
        privName: priv1Npub === null ? null : `${priv1Npub}.fips`,
        lookups: lanAnswer?.lookups ?? null,
        privFipsCheck: typeof lanAnswer?.privFipsCheck === 'number' ? lanAnswer.privFipsCheck : null,
        pub1AnsweredEventCheck: typeof lanAnswer?.pub1AnsweredEventCheck === 'number' ? lanAnswer.pub1AnsweredEventCheck : null,
        completedChecks: typeof lanAnswer?.completedChecks === 'number' ? lanAnswer.completedChecks : null,
      };
      return { verdict: verdictS12Priv(m), measurement: m };
    });

    // --- Step 5: a direct path makes no lookup ---
    // The same client, same seeds, same `--lookup` flag — but inside
    // `notismesh-browser`, where pub1 is reachable over WebRTC-direct
    // at its public address through natC. The `.fips` pass finds no
    // candidate (pub1 is held over its direct connection), so the
    // lookup is never asked.
    let browserErr = null;
    try {
      const buf = execIn(browserNs, buildArgv(), { user: ctx.invokingUser, timeoutMs: CLIENT_RUN_TIMEOUT_MS });
      browserAnswer = JSON.parse(buf.toString('utf8'));
    } catch (err) {
      browserErr = err;
    }
    await rec.step(describe()[4], async () => {
      if (browserErr !== null) {
        return { verdict: 'FAIL', measurement: { reason: `browser client failed: ${browserErr?.message ?? browserErr}` } };
      }
      const n = browserAnswer?.nodes?.[pub1Row.notisId] ?? null;
      const m = {
        nodeId: pub1Row.notisId,
        transport: n?.transport ?? null,
        path: n?.path ?? null,
        lookups: browserAnswer?.lookups ?? null,
      };
      return { verdict: verdictS12Direct(m), measurement: m };
    });
  } finally {
    if (pausedPids.length > 0 && minerEntry !== null) {
      const treePids = [minerEntry.pid, ...descendantPids(minerEntry.pid)];
      for (const pid of treePids) {
        const r = signalPid(pid, 'SIGCONT');
        if (!r.sent && r.reason !== 'ESRCH') {
          process.stderr.write(`[s12 teardown] SIGCONT ${pid}: ${r.reason}\n`);
        }
      }
      log.records.push(`[fault:remove:${NAME}:miner-steady-pause] kill -CONT ${treePids.join(' ')} (tree of ${minerEntry.pid})`);
    }
    log.removeAll();
    try { writeStageDefault(ctx.outDir); }
    catch (err) { process.stderr.write(`[s12 teardown] writeStageDefault: ${err?.message ?? err}\n`); }
  }
  return {
    scenario: NAME,
    startedAt: started,
    endedAt: Date.now(),
    steps: rec.steps,
    faults: log.records,
  };
}
