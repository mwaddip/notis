#!/usr/bin/env node
// MESH_INTERFACE → Acceptance → "Through a gateway" — the IPv6 client
// scenario 11 runs inside `notismesh-lanclient`'s namespace to probe
// pub1 over WebRTC-direct at the pool address. The script is a client
// of the built mesh bundle (`@dagsocial/web/mesh`'s `dist-mesh`, as
// the page uses it) — no source import, no Vite plugin, no browser.
//
// Flow:
//   1. Resolve `<notisId>.fips` at the gateway's DNS when `--name` is
//      given (the scenario already resolved it in step 1; `--name`
//      is kept for an operator running the script directly) — a Node
//      `node:dns` `Resolver` with the gateway's LAN address as its
//      server.
//   2. Start the mesh client with pub1 alone as first contact at
//      the `/ip6/<pool>/udp/FIPS_IPV6_WEBRTC_PORT/webrtc-direct/
//      certhash/<ch>/p2p/<id>` the scenario passes in `--first-contact`.
//   3. Poll `client.state()` until the node reads `ok`, `trailing` or
//      `behind` with `transport === 'webrtc-direct'` (the node answered
//      a check). Record the address the client reached pub1 at from
//      `client.diagnostics()` (`connections[].remoteAddr`), so the
//      scenario can hold that the reach was at the pool address alone.
//   4. For each `--path`, read the URL `notis-mesh://<notisId><path>`
//      through `client.fetch`, compute the body's SHA-256 (Node ≥ 20's
//      Web Crypto, `globalThis.crypto.subtle`), and record
//      `{ path, nodeId, status, bytes, sha256 }`.
//   5. Print one JSON line with `{ reachedAtPool, reachedAddr,
//      transport, probes }` and exit 0. Any throw or timeout prints
//      a JSON error line and exits 2 — the scenario reads JSON and
//      drops the probe into the step's `measurement`.
//
// WebRTC in Node runs through `node-datachannel/polyfill`'s
// `RTCPeerConnection`, as `@libp2p/webrtc` binds. The polyfill
// installs globals on import (`import 'node-datachannel/polyfill'`),
// so this script's load order matters: the import comes before any
// `@libp2p/webrtc` resolution.

// `node-datachannel/polyfill` installs globals (`RTCPeerConnection`, etc.)
// on import, so loading it eagerly turns a plain module-link into a
// polyfill install. The link check (`test/stage-links.test.ts`) only
// resolves imports; the CLI entry at the end of this file loads the
// polyfill and the mesh bundle through `await import(...)` inside
// `main()`, so a `node -e "import(url)"` reaches no runtime behaviour.
import { Resolver } from 'node:dns/promises';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// MESH_INTERFACE → Acceptance — the state wait bound. Pub1's first dial
// may fail while the gateway's daemon makes its session to pub1 (the
// first packet can be lost while the daemon sets up its session), and
// the client retries on its own `RETRY_BASE_MS` + jitter cadence.
// Bound: three whole checks + four retries' whole upper bound
// (5 + 10 + 20 + 40 s) + 30 s for the daemon's session + the first
// dial. 180 s is the outer bound the scenario passes to `execIn`; the
// client runs within it and reads a shorter one here.
const STATE_WAIT_MS = 150_000;
const POLL_MS = 500;

function parseArgs(argv) {
  const out = {
    notisId: null,
    firstContact: null,
    paths: [],
    pool: null,
    network: 'devnet',
    name: null,
    dnsServer: null,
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
      case '--notis-id': out.notisId = take(); break;
      case '--first-contact': out.firstContact = take(); break;
      case '--path': out.paths.push(take()); break;
      case '--pool': out.pool = take(); break;
      case '--network': out.network = take(); break;
      case '--name': out.name = take(); break;
      case '--dns-server': out.dnsServer = take(); break;
      default: throw new Error(`unknown argument ${JSON.stringify(flag)}`);
    }
  }
  if (out.notisId === null) throw new Error('--notis-id is required');
  if (out.firstContact === null) throw new Error('--first-contact is required');
  if (out.paths.length === 0) throw new Error('--path is required (one or more)');
  return out;
}

async function resolveAaaa(name, server) {
  const r = new Resolver();
  if (server !== null) r.setServers([server]);
  const addrs = await r.resolve6(name);
  return addrs.length === 0 ? null : addrs[0];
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
 * from `client.diagnostics()`. Shape: `{ connections: [{ peerId,
 * remoteAddr, notisId, transport }] }` — the one entry per live
 * connection. The function answers the first entry whose `notisId`
 * matches, or `null` when none exists.
 */
function reachedAddrFor(client, notisId) {
  try {
    const diag = client.diagnostics?.();
    const conns = Array.isArray(diag?.connections) ? diag.connections : [];
    for (const c of conns) {
      // `diagnostics()` returns `{ connections: [{ peer, peerKind,
      // remoteAddr, transport, ... }] }`; `peerKind === 'notis'` tells
      // the entry's `peer` field is the Notis id hex, which the client
      // matched the dial for.
      if (c?.peerKind === 'notis' && c?.peer === notisId) {
        return {
          addr: typeof c?.remoteAddr === 'string' ? c.remoteAddr : null,
          transport: typeof c?.transport === 'string' ? c.transport : null,
        };
      }
    }
  } catch { /* diagnostics can throw while libp2p is tearing down */ }
  return { addr: null, transport: null };
}

/**
 * The `/ip6/<pool>/udp/.../webrtc-direct/.../p2p/<id>` first-contact
 * multiaddr the scenario passed in `--first-contact` carries the pool
 * answer; pull it out so the step's `reachedAtPool` check reads the
 * same address the client dialled. A multiaddr that has no `/ip6/<addr>`
 * answers `null` — unexpected shape; the scenario reads it as `false`.
 */
function ip6AddrOf(firstContact) {
  const parts = firstContact.split('/');
  for (let i = 0; i < parts.length - 1; i += 1) {
    if (parts[i] === 'ip6') return parts[i + 1];
  }
  return null;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const here = dirname(fileURLToPath(import.meta.url));
  // Lazy-load the WebRTC polyfill so a plain module-link does not
  // install globals. The polyfill registers `RTCPeerConnection`,
  // `RTCSessionDescription` and the datachannel interfaces that
  // `@libp2p/webrtc` reads — the same binding the hostile hosts' Node
  // clients use.
  await import('node-datachannel/polyfill');
  // Load the network profile from `@dagsocial/types`' built profiles.
  // `NetworkProfile` carries the magic bytes and the protocol version
  // schedule the client needs at construct. `@dagsocial/types` is
  // ESM-only (its `package.json` exports `"."` under `import` alone),
  // so `require('@dagsocial/types')` fails with
  // `ERR_PACKAGE_PATH_NOT_EXPORTED`; load it the way the other two
  // lazy imports here do.
  const { profileFor } = await import('@dagsocial/types');
  const profile = profileFor(args.network);
  // Load the built mesh bundle. tsup writes CJS-interop for ESM, so
  // the import reads `startMeshClient` directly.
  const { startMeshClient } = await import('@dagsocial/web/mesh');

  // Optional DNS pass — the scenario resolved the name in step 1; this
  // arm is for a direct run. `--dns-server` picks the gateway's LAN
  // DNS address; `node:dns`'s `Resolver` sends the query to that
  // server.
  if (args.name !== null) {
    try {
      const addr = await resolveAaaa(args.name, args.dnsServer);
      process.stderr.write(`[ipv6-client] resolved ${args.name} → ${addr}\n`);
    } catch (err) {
      process.stderr.write(`[ipv6-client] resolve ${args.name}: ${err?.message ?? err}\n`);
    }
  }

  const poolAddr = ip6AddrOf(args.firstContact);
  // Peek at the file so a reader of the ipv6-client log can see the
  // profile that loaded — the client's config refuses a shape its
  // profile does not know.
  const pkgPath = join(here, '..', '..', 'package.json');
  try { readFileSync(pkgPath, 'utf8'); } catch { /* informational only */ }

  const client = await startMeshClient({
    firstContact: [{ notisId: args.notisId, addrs: [args.firstContact] }],
    network: args.network,
    profile,
    agentName: 'notis-mesh-poc/ipv6-client',
  });

  // Poll until the client's state reads the node reached over WebRTC-
  // direct. A `null` nodeId means no check has settled yet; an entry
  // reads `ok`, `trailing` or `behind` once the check named a tip for
  // the node.
  const start = Date.now();
  let reachedEntry = null;
  while (Date.now() - start < STATE_WAIT_MS) {
    const s = client.state?.() ?? null;
    const nodes = Array.isArray(s?.nodes) ? s.nodes : [];
    const e = nodes.find((n) => n?.notisId === args.notisId) ?? null;
    if (e !== null && (e.status === 'ok' || e.status === 'trailing' || e.status === 'behind')
        && e.transport === 'webrtc-direct') {
      reachedEntry = e;
      break;
    }
    await sleep(POLL_MS);
  }
  if (reachedEntry === null) {
    const s = client.state?.() ?? null;
    process.stdout.write(JSON.stringify({
      error: 'the client never read pub1 over webrtc-direct within the wait',
      waitMs: STATE_WAIT_MS,
      state: s,
    }) + '\n');
    await client.stop?.();
    process.exit(2);
  }
  const reached = reachedAddrFor(client, args.notisId);

  const probes = [];
  for (const path of args.paths) {
    const url = `notis-mesh://${args.notisId}${path}`;
    const res = await client.fetch(url);
    const buf = new Uint8Array(await res.arrayBuffer());
    const digest = new Uint8Array(
      await globalThis.crypto.subtle.digest('SHA-256', buf),
    );
    probes.push({
      path,
      nodeId: args.notisId,
      status: res.status,
      bytes: buf.length,
      sha256: bytesToHex(digest),
    });
  }

  const reachedAtPool = poolAddr !== null && reached.addr !== null
    && reached.addr.includes(`/ip6/${poolAddr}/`);

  process.stdout.write(JSON.stringify({
    reachedAtPool,
    reachedAddr: poolAddr,
    reachedRaw: reached.addr,
    transport: reached.transport,
    probes,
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
