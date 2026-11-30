#!/usr/bin/env node
// MESH_INTERFACE → Acceptance → "By its name" — the Node client
// scenario 12 runs inside `notismesh-lanclient` and inside
// `notismesh-browser` to probe a public node by its `.fips` name and a
// private node over FIPS through it in the same check. The script is a
// client of the built mesh bundle (`@dagsocial/web/mesh`'s `dist-mesh`,
// as the page uses it) — no source import, no Vite plugin, no browser.
//
// Flow:
//   1. Parse the first-contact entries (`(notisId, addrs)` pairs) and
//      the probe paths. The access node is the one the probes read
//      from; the private node is a second entry whose relay address
//      and FIPS address reach the client over the access node's link.
//   2. Build a `fipsNames` seam from a `node:dns/promises` `Resolver`
//      with the gateway's LAN address as its server, where
//      `--lookup` is present. Every call records the name the pass
//      asked; the stub returns `resolve6`'s answer unchanged.
//   3. Start the mesh client with `fips: true` and the two entries.
//      The client's `events` sink collects `fips-name` events,
//      counts `check` events (one per check end) as
//      `completedChecks`, and on the first `connection`/`open` event
//      whose peer is priv1 with transport `fips` records
//      `privFipsCheck = completedChecks + 1` (the running check,
//      numbered as the `fips-name` events number it); on the first
//      `fips-name` `answered` event for pub1 records
//      `pub1AnsweredEventCheck` from the event's `check` field.
//      Scenario 12 step 4's same-check rule reads these two.
//   4. Poll `client.state()` until the configured nodes each read
//      `ok`, `trailing` or `behind`, or the wait bound passes. The
//      access node's reach rides the `.fips` pass, the private node's
//      the second FIPS pass in the same check
//      (→ "A reader looks a node up by its .fips name when nothing
//      else reached it", "Where the pass connected a node and the
//      FIPS pass before it dialled no FIPS address — ... the FIPS
//      pass runs once more in the same check").
//   5. For each `--path`, read the URL `notis-mesh://<accessId><path>`
//      through `client.fetch`, compute the body's SHA-256 (Node ≥ 20's
//      Web Crypto, `globalThis.crypto.subtle`), and record
//      `{ path, status, bytes, sha256 }`.
//   6. Print one JSON line with
//      `{ lookups, nodes, fipsNameEvents, probes, privFipsCheck,
//        pub1AnsweredEventCheck, completedChecks }` and exit 0. A
//      throw or a wait that reaches its bound prints a JSON error
//      line and exits 2.
//
// WebRTC in Node runs through `node-datachannel/polyfill`'s
// `RTCPeerConnection`, as `@libp2p/webrtc` binds. The polyfill
// installs globals on import, so the import is lazy inside `main()`,
// after `test/stage-links.test.ts`'s plain module-link resolution.

import { Resolver } from 'node:dns/promises';
import { fileURLToPath } from 'node:url';

// MESH_INTERFACE → Acceptance, scenario 12 "By its name" — the wait
// bound a scenario accepts for the client's state to settle. The `.fips` pass dials under
// `REQUEST_TIMEOUT_MS`, the FIPS pass's second run dials one node
// under its own deadline, and a tip reader runs on each. 150 s holds
// three whole checks + four retries' whole upper bound + 30 s of
// slack for the gateway's session set-up; the scenario passes its
// own outer timeout to `execIn`.
const STATE_WAIT_MS_DEFAULT = 150_000;
const POLL_MS = 500;

function parseArgs(argv) {
  const out = {
    accessNotisId: null,
    accessAddrs: [],
    privNotisId: null,
    privAddrs: [],
    paths: [],
    network: 'devnet',
    dnsServer: null,
    lookup: false,
    stateWaitMs: STATE_WAIT_MS_DEFAULT,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    const take = () => {
      const v = argv[i + 1];
      if (v === undefined) throw new Error(`${flag}: missing value`);
      i += 1;
      return v;
    };
    switch (flag) {
      case '--access-notis-id': out.accessNotisId = take(); break;
      case '--access-addr': out.accessAddrs.push(take()); break;
      case '--priv-notis-id': out.privNotisId = take(); break;
      case '--priv-addr': out.privAddrs.push(take()); break;
      case '--path': out.paths.push(take()); break;
      case '--network': out.network = take(); break;
      case '--dns-server': out.dnsServer = take(); break;
      case '--lookup': out.lookup = true; break;
      case '--state-wait-ms': out.stateWaitMs = Number(take()); break;
      default: throw new Error(`unknown argument ${JSON.stringify(flag)}`);
    }
  }
  if (out.accessNotisId === null) throw new Error('--access-notis-id is required');
  if (out.accessAddrs.length === 0) throw new Error('--access-addr is required (one or more)');
  if (out.paths.length === 0) throw new Error('--path is required (one or more)');
  return out;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function bytesToHex(bytes) {
  let s = '';
  for (const b of bytes) s += b.toString(16).padStart(2, '0');
  return s;
}

/**
 * Pull the remote address the client's connection to `notisId` names
 * from `client.diagnostics()`, with its transport. `null` where none.
 */
function reachedConnFor(client, notisId) {
  try {
    const diag = client.diagnostics?.();
    const conns = Array.isArray(diag?.connections) ? diag.connections : [];
    for (const c of conns) {
      if (c?.peerKind === 'notis' && c?.peer === notisId) {
        return {
          remoteAddr: typeof c?.remoteAddr === 'string' ? c.remoteAddr : null,
          transport: typeof c?.transport === 'string' ? c.transport : null,
        };
      }
    }
  } catch { /* diagnostics can throw while libp2p is tearing down */ }
  return { remoteAddr: null, transport: null };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  // Lazy-load the WebRTC polyfill so a plain module-link does not
  // install globals. The polyfill registers `RTCPeerConnection`,
  // `RTCSessionDescription` and the datachannel interfaces that
  // `@libp2p/webrtc` reads — the same binding the hostile hosts' Node
  // clients use.
  await import('node-datachannel/polyfill');
  // `@dagsocial/types` is ESM-only, so `require` fails; load through
  // dynamic import.
  const { profileFor } = await import('@dagsocial/types');
  const profile = profileFor(args.network);
  // The built mesh bundle. tsup writes CJS-interop for ESM, so the
  // import reads `startMeshClient` directly.
  const { startMeshClient } = await import('@dagsocial/web/mesh');

  // MESH_INTERFACE → FIPS → "A reader looks a node up by its .fips
  // name when nothing else reached it" — the lookup seam. The scenario
  // hands the DNS server; `node:dns`'s `Resolver` sends the query to
  // that server alone and reads the namespace's `/etc/resolv.conf`
  // for nothing. Every call records the name asked, so the scenario's
  // step can read the count and the list.
  const lookups = { count: 0, names: [] };
  let fipsNames;
  if (args.lookup) {
    const resolver = new Resolver();
    if (args.dnsServer !== null) resolver.setServers([args.dnsServer]);
    fipsNames = {
      async resolve(name) {
        lookups.count += 1;
        lookups.names.push(name);
        try {
          const addrs = await resolver.resolve6(name);
          return addrs;
        } catch (err) {
          process.stderr.write(`[fips-name-client] resolve6 ${name}: ${err?.message ?? err}\n`);
          return [];
        }
      },
    };
  }

  const fipsNameEvents = [];
  // MESH_INTERFACE → The client's node list → "The client reports what
  // it does" — the `check` event fires at a check's end, and a
  // `connection` event's fields are the connection's at the open. The
  // running check's number is `completedChecks + 1`, numbered the way
  // the `fips-name` events number it. `privFipsCheck` is the first
  // `connection`/`open` event whose peer is priv1 and whose transport
  // is `fips`; `pub1AnsweredEventCheck` is the first `fips-name`
  // `answered` event for pub1.
  let completedChecks = 0;
  let privFipsCheck = null;
  let pub1AnsweredEventCheck = null;
  const firstContact = [{ notisId: args.accessNotisId, addrs: args.accessAddrs }];
  if (args.privNotisId !== null && args.privAddrs.length > 0) {
    firstContact.push({ notisId: args.privNotisId, addrs: args.privAddrs });
  }

  const client = await startMeshClient({
    firstContact,
    network: args.network,
    profile,
    agentName: 'notis-mesh-poc/fips-name-client',
    fips: true,
    fipsNames,
    events: (e) => {
      if (e === null || typeof e !== 'object') return;
      if (e.kind === 'check') {
        completedChecks += 1;
        return;
      }
      if (e.kind === 'fips-name') {
        fipsNameEvents.push(e);
        if (pub1AnsweredEventCheck === null
            && e.nodeId === args.accessNotisId
            && e.outcome?.result === 'answered'
            && typeof e.check === 'number') {
          pub1AnsweredEventCheck = e.check;
        }
        return;
      }
      if (e.kind === 'connection' && e.event === 'open'
          && args.privNotisId !== null
          && e.peerKind === 'notis'
          && e.peer === args.privNotisId
          && e.transport === 'fips'
          && privFipsCheck === null) {
        privFipsCheck = completedChecks + 1;
        return;
      }
    },
  });

  // Poll until each configured node reads a settled status. A node
  // with no `priv` entry is just the access node; a node with one is
  // both. `behind` and `trailing` count as reached — the check named
  // a tip for that key over its transport.
  const wanted = [args.accessNotisId];
  if (args.privNotisId !== null && args.privAddrs.length > 0) wanted.push(args.privNotisId);
  const start = Date.now();
  while (Date.now() - start < args.stateWaitMs) {
    const s = client.state?.() ?? null;
    const nodes = Array.isArray(s?.nodes) ? s.nodes : [];
    let allSettled = true;
    for (const id of wanted) {
      const e = nodes.find((n) => n?.notisId === id) ?? null;
      if (e === null || (e.status !== 'ok' && e.status !== 'trailing' && e.status !== 'behind')) {
        allSettled = false;
        break;
      }
    }
    if (allSettled) break;
    await sleep(POLL_MS);
  }

  const finalState = client.state?.() ?? null;
  const stateNodes = Array.isArray(finalState?.nodes) ? finalState.nodes : [];
  const nodesOut = {};
  for (const id of wanted) {
    const entry = stateNodes.find((n) => n?.notisId === id) ?? null;
    const reached = reachedConnFor(client, id);
    nodesOut[id] = {
      status: entry?.status ?? null,
      transport: entry?.transport ?? null,
      path: entry?.path ?? null,
      via: entry?.via ?? null,
      remoteAddr: reached.remoteAddr,
    };
  }

  // The access node never reached settles the run: with no connection,
  // its `/blocks/current` `client.fetch` rejects as a transport
  // failure. The access node must read `ok`/`trailing`/`behind` for
  // the step-3 probes to land; a run that times out before it does
  // prints an error line and exits 2.
  if (nodesOut[args.accessNotisId]?.transport === null) {
    process.stdout.write(JSON.stringify({
      error: `access node ${args.accessNotisId} did not read ok/trailing/behind within ${args.stateWaitMs} ms`,
      stateWaitMs: args.stateWaitMs,
      lookups,
      nodes: nodesOut,
      fipsNameEvents,
      privFipsCheck,
      pub1AnsweredEventCheck,
      completedChecks,
      state: finalState,
    }) + '\n');
    await client.stop?.();
    process.exit(2);
  }

  const probes = [];
  for (const path of args.paths) {
    const url = `notis-mesh://${args.accessNotisId}${path}`;
    const res = await client.fetch(url);
    const buf = new Uint8Array(await res.arrayBuffer());
    const digest = new Uint8Array(
      await globalThis.crypto.subtle.digest('SHA-256', buf),
    );
    probes.push({
      path,
      nodeId: args.accessNotisId,
      status: res.status,
      bytes: buf.length,
      sha256: bytesToHex(digest),
    });
  }

  process.stdout.write(JSON.stringify({
    lookups,
    nodes: nodesOut,
    fipsNameEvents,
    probes,
    privFipsCheck,
    pub1AnsweredEventCheck,
    completedChecks,
  }) + '\n');
  await client.stop?.();
  process.exit(0);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    process.stdout.write(JSON.stringify({
      error: String(err?.message ?? err),
      stack: typeof err?.stack === 'string' ? err.stack.split('\n').slice(0, 10).join('\n') : null,
    }) + '\n');
    process.exit(2);
  });
}
