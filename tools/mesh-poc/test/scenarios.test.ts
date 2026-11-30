// MESH_INTERFACE → Acceptance — the scenario modules' pure parts and
// their dry-run shape: `describe()`, `applyFaults`, `run({dryRun:true})`
// return results without touching the host. The exec-mode flow runs
// on the real stage (not here).

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { appendFileSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FIPS_IPV6_WEBRTC_PORT } from '@dagsocial/net';
import { buildPredicate } from '../stage/cdp.mjs';
import { verdictS11Reread } from '../stage/lib/verdicts.mjs';
import * as s1 from '../stage/scenarios/s1-no-name.mjs';
import * as s2 from '../stage/scenarios/s2-nat.mjs';
import * as s3 from '../stage/scenarios/s3-node-goes-away.mjs';
import * as s4 from '../stage/scenarios/s4-transport-cut.mjs';
import * as s5 from '../stage/scenarios/s5-impersonation.mjs';
import * as s6 from '../stage/scenarios/s6-hostile.mjs';
import * as s7 from '../stage/scenarios/s7-reach-and-load.mjs';
import * as s8 from '../stage/scenarios/s8-prove-once.mjs';
import * as s9 from '../stage/scenarios/s9-through-one-node.mjs';
import * as s10 from '../stage/scenarios/s10-through-a-stranger.mjs';
import * as s11 from '../stage/scenarios/s11-through-a-gateway.mjs';
import * as s12 from '../stage/scenarios/s12-by-its-name.mjs';

const TOPOLOGY = {
  network: 'devnet',
  hosts: {
    browser: { role: 'browser', nat: 'endpoint-independent', parent: 'natC', addr: '10.103.0.11', veth: 'br', httpPort: 80 },
    pub1: {
      role: 'public', nat: 'none', addr: '10.100.0.11', veth: 'p1',
      mesh: { role: 'public', webrtcPort: 4001, tcpPort: 4002, stunPort: 3478, wss: { port: 443, acmeChallengePort: 5002 } },
      node: { httpPort: 3100, p2pPort: 9100, role: 'miner' },
    },
    pub2: {
      role: 'public', nat: 'none', addr: '10.100.0.12', veth: 'p2',
      mesh: { role: 'public', webrtcPort: 4001, tcpPort: 4002, stunPort: 3478 },
      node: { httpPort: 3100, p2pPort: 9100, role: 'server' },
    },
  },
};

describe('s1 (no name)', () => {
  it('describe() lists five steps: node + two probes + DNS silent + ICE record', () => {
    const names = s1.describe();
    expect(names.length, 'five steps').toBe(5);
    expect(names[0]).toMatch(/first-contact node within/);
    expect(names[1]).toMatch(/\/blocks\/current/);
    expect(names[2]).toMatch(/\/nipopow\/proof\/24\/20/);
    expect(names[3]).toMatch(/DNS log/);
    expect(names[4]).toMatch(/RTCPeerConnection/);
  });
  it('run({dryRun:true}) returns one result per describe() name, every verdict skipped', async () => {
    const r = await s1.run({ dryRun: true, topology: TOPOLOGY });
    expect(r.scenario).toBe('s1');
    expect(r.steps.length).toBe(5);
    for (const step of r.steps) {
      expect(step.verdict, step.name).toBe('skipped');
      expect(step.measurement).toBe(null);
    }
    // s1 pauses miner-steady with SIGSTOP for the probe window and
    // resumes with SIGCONT in finally (MESH_INTERFACE → Acceptance 1).
    expect(r.faults.some((f: string) => f.includes('miner-steady-pause]') && f.includes('STOP')),
      'STOP record present').toBe(true);
    expect(r.faults.some((f: string) => f.includes('miner-steady-pause]') && f.includes('CONT')),
      'CONT record present').toBe(true);
  });
  it('hostOfNodeId maps a notisId to the host that owns it', () => {
    const identities = {
      pub1: { notisId: 'aa'.repeat(32), meshRole: 'public', addr: '10.100.0.11', httpPort: 3100 },
      pub2: { notisId: 'bb'.repeat(32), meshRole: 'public', addr: '10.100.0.12', httpPort: 3100 },
    };
    expect(s1.hostOfNodeId(identities, 'aa'.repeat(32))).toBe('pub1');
    expect(s1.hostOfNodeId(identities, 'bb'.repeat(32))).toBe('pub2');
    expect(s1.hostOfNodeId(identities, 'cc'.repeat(32))).toBe(null);
    expect(s1.hostOfNodeId(null, 'aa'.repeat(32))).toBe(null);
  });
  it('firstContactIdSet reads config.firstContact[].notisId into a Set', () => {
    const config = { firstContact: [{ notisId: 'a'.repeat(64) }, { notisId: 'b'.repeat(64) }] };
    const s = s1.firstContactIdSet(config);
    expect(s.size).toBe(2);
    expect(s.has('a'.repeat(64))).toBe(true);
    expect(s.has('c'.repeat(64))).toBe(false);
  });
});

describe('s3 (node goes away)', () => {
  it('describe() lists five steps: stop, restart, firewall, unfirewall, known-nodes reach', () => {
    const names = s3.describe();
    expect(names.length).toBe(5);
    expect(names[0]).toMatch(/stopped/);
    expect(names[1]).toMatch(/restarted/);
    expect(names[2]).toMatch(/firewalled/);
    expect(names[3]).toMatch(/unfirewalled/);
    expect(names[4]).toMatch(/first contact out of reach|remembered|known-nodes reach/);
  });
  it('run({dryRun:true}) emits the firewall apply + remove and skipped steps', async () => {
    const r = await s3.run({ dryRun: true, topology: TOPOLOGY });
    expect(r.scenario).toBe('s3');
    expect(r.steps.length).toBe(5);
    for (const step of r.steps) {
      expect(step.verdict).toBe('skipped');
    }
    // Fault records: five adds + one delete (step 3's firewall).
    const adds = r.faults.filter((f) => / nft add /.test(f) && !f.includes('[fault:remove'));
    const dels = r.faults.filter((f) => /\[fault:remove/.test(f));
    expect(adds.length, 'five adds (table, chain, three drops) from step 3').toBe(5);
    expect(dels.length, 'one delete (the firewall table)').toBe(1);
  });
  it('firstContactBlockArgs produces nft argvs inside notismesh-browser, one drop per first-contact address', () => {
    const a = s3.firstContactBlockArgs(TOPOLOGY, ['11.100.0.11', '11.100.0.12']);
    for (const argv of [a.addTable, a.addChain, a.deleteTable]) {
      expect(argv.slice(0, 5)).toEqual(['sudo', 'ip', 'netns', 'exec', 'notismesh-browser']);
    }
    expect(a.drops.length).toBe(2);
    for (const argv of a.drops) {
      expect(argv.slice(0, 5)).toEqual(['sudo', 'ip', 'netns', 'exec', 'notismesh-browser']);
      expect(argv.slice(-1)[0]).toBe('drop');
    }
    expect(a.drops[0]!.join(' ')).toContain('ip daddr 11.100.0.11 drop');
    expect(a.drops[1]!.join(' ')).toContain('ip daddr 11.100.0.12 drop');
  });
  it('pub1FirewallArgs produces nft argvs inside notismesh-pub1 with ports read from the topology', () => {
    const a = s3.pub1FirewallArgs(TOPOLOGY);
    for (const argv of [a.addTable, a.addChain, a.dropUdp, a.dropTcpMesh, a.dropTcpWss, a.deleteTable]) {
      expect(argv.slice(0, 5)).toEqual(['sudo', 'ip', 'netns', 'exec', 'notismesh-pub1']);
    }
    // The three drop rules carry the mesh-webrtc, mesh-tcp and WSS ports.
    expect(a.dropUdp.join(' ')).toContain('udp dport 4001 drop');
    expect(a.dropTcpMesh.join(' ')).toContain('tcp dport 4002 drop');
    expect(a.dropTcpWss.join(' ')).toContain('tcp dport 443 drop');
  });
  // MESH_INTERFACE → The client's node list → "A routed read goes to a
  // node its need allows" — "how many checks it has completed, so a
  // reader can tell one check's state from the next". The recovery
  // step waits on `checks`: a baseline on `agreement` never changes
  // when the same nodes answer the same way. The predicate is built
  // the way cdp.mjs builds it — `buildPredicate(body)`, no `window`
  // in scope — so the test runtime is the live one.
  beforeEach(() => {
    delete (globalThis as Record<string, unknown>).__s3CheckBaseline;
  });
  afterEach(() => {
    delete (globalThis as Record<string, unknown>).__s3CheckBaseline;
  });
  it('S3_POLL_NEXT_COMPLETED_CHECK_PREDICATE (via buildPredicate) waits on checks: baseline at first poll, done when greater', () => {
    const fn = buildPredicate(s3.S3_POLL_NEXT_COMPLETED_CHECK_PREDICATE);
    const stateAt = (checks: number): string => JSON.stringify({
      checks,
      agreement: { onChain: 2, offChain: 1 },
    });
    expect(fn(stateAt(3))).toBe(false);
    expect(fn(stateAt(3))).toBe(false);
    expect(fn(stateAt(4))).toBe(true);
  });
  it('S3_POLL_NEXT_COMPLETED_CHECK_PREDICATE never ends when `checks` is missing (old `agreement` stamp)', () => {
    const fn = buildPredicate(s3.S3_POLL_NEXT_COMPLETED_CHECK_PREDICATE);
    const stateNoChecks = JSON.stringify({
      agreement: { onChain: 2, offChain: 1 },
    });
    expect(fn(stateNoChecks)).toBe(false);
    expect(fn(stateNoChecks)).toBe(false);
  });
  // cdp.mjs' `buildPredicate` runs the body with no `window` in scope.
  // The catch covers `JSON.parse` alone: a predicate body that
  // references a page global throws, cdp.mjs' `main` does not catch
  // it, and the poll fails at once with the error.
  it('a predicate body that references a page global throws (poll fails fast, no silent timeout)', () => {
    const fn = buildPredicate(`let s;
      try { s = JSON.parse(v); } catch (_e) { return false; }
      return s.checks > window.__someBaseline;`);
    expect(() => fn(JSON.stringify({ checks: 1 }))).toThrow(/window is not defined/);
  });
});

describe('s2 (NAT)', () => {
  it('describe() lists two steps: priv1 relay-then-direct, priv2 reached through a relay that carries its data', () => {
    const names = s2.describe();
    expect(names.length).toBe(2);
    expect(names[0]).toMatch(/priv1/);
    expect(names[0]).toMatch(/endpoint-independent/);
    expect(names[1]).toMatch(/priv2/);
    expect(names[1]).toMatch(/symmetric/);
    expect(names[1]).toMatch(/relay/);
  });
  it('run({dryRun:true}) returns two skipped steps and no faults', async () => {
    const r = await s2.run({ dryRun: true, topology: TOPOLOGY });
    expect(r.scenario).toBe('s2');
    expect(r.steps.length).toBe(2);
    for (const step of r.steps) {
      expect(step.verdict).toBe('skipped');
      expect(step.measurement).toBe(null);
    }
    expect(r.faults).toEqual([]);
  });
});

describe('s4 (transport cut)', () => {
  it('describe() lists four steps', () => {
    const names = s4.describe();
    expect(names.length).toBe(4);
    expect(names[0]).toMatch(/UDP to pub1/);
    expect(names[1]).toMatch(/UDP to every public node/);
    expect(names[2]).toMatch(/renewal/);
    expect(names[3]).toMatch(/TCP between the Notis nodes/);
  });
  it('udpDropArgs builds an add-table + add-chain + per-host rule in the browser namespace', () => {
    const a = s4.udpDropArgs(TOPOLOGY);
    expect(a.addTable.slice(0, 5)).toEqual(['sudo', 'ip', 'netns', 'exec', 'notismesh-browser']);
    expect(a.addChain.slice(0, 5)).toEqual(['sudo', 'ip', 'netns', 'exec', 'notismesh-browser']);
    expect(a.deleteTable.slice(0, 5)).toEqual(['sudo', 'ip', 'netns', 'exec', 'notismesh-browser']);
    expect(a.perHost.length, 'one rule per public mesh node').toBeGreaterThan(0);
    for (const { name, argv } of a.perHost) {
      expect(typeof name).toBe('string');
      expect(argv.join(' ')).toContain('meta l4proto udp drop');
    }
  });
  it('notisTcpCutArgs builds a per-public-host rule for each public mesh host', () => {
    const t = s4.notisTcpCutArgs(TOPOLOGY);
    expect(t.length, 'at least one public mesh host').toBeGreaterThan(0);
    for (const row of t) {
      expect(row.addTable[4]).toMatch(/^notismesh-/);
      expect(row.dropDport.join(' ')).toMatch(/tcp dport \d+ drop/);
    }
  });
  it('run({dryRun:true}) emits a UDP table + chain + rules + TCP tables', async () => {
    const r = await s4.run({ dryRun: true, topology: TOPOLOGY });
    expect(r.scenario).toBe('s4');
    expect(r.steps.length).toBe(4);
    for (const step of r.steps) expect(step.verdict).toBe('skipped');
    const adds = r.faults.filter((f) => / nft add table /.test(f) && !f.includes('[fault:remove'));
    const dels = r.faults.filter((f) => /\[fault:remove/.test(f) && / nft delete table /.test(f));
    expect(adds.length, 'at least UDP + two TCP tables').toBeGreaterThanOrEqual(3);
    expect(dels.length, 'each added table has its removal').toBe(adds.length);
  });
});

describe('s5 (impersonation)', () => {
  it('describe() lists two steps', () => {
    expect(s5.describe()).toEqual([
      'impostor on pub1 address: refused at the link, address dropped, pub1 not blacklisted',
      'impostor stopped and pub1 restarted, mesh networking up',
    ]);
  });
  it('run({dryRun:true}) prints the stop + impostor notis spawn with pub1 bind addr', async () => {
    const r = await s5.run({ dryRun: true, topology: TOPOLOGY });
    expect(r.scenario).toBe('s5');
    expect(r.steps.length).toBe(2);
    const stopLine = r.faults.find((f) => f.includes('stop-pub1-notis'));
    expect(stopLine, 'stop line names the notis target').toBeDefined();
    const spawnLine = r.faults.find((f) => f.includes('impostor-notis'));
    expect(spawnLine, 'impostor spawn line').toBeDefined();
    expect(spawnLine!).toContain('/ip4/10.100.0.11/udp/4001/webrtc-direct');
    expect(spawnLine!).toContain('MESH_LISTEN=');
    expect(spawnLine!).toContain('NODE_KEY_PATH=');
    // The impostor spawns the notis binary.
    expect(spawnLine!).toContain('packages/node/dist/index.js');
  });
  it('writeFreshMeshKey writes 48 bytes (PKCS8 Ed25519) and returns a 64-hex notisId', () => {
    const { mkdtempSync, rmSync, readFileSync } = require('node:fs');
    const dir = mkdtempSync(require('node:os').tmpdir() + '/mesh-s5-');
    try {
      const path = require('node:path').join(dir, 'mesh.key');
      // Deterministic seed for the test: xor-shift of a fixed byte.
      const seedByte = 0x5a;
      const randomBytes = (n: number): Buffer => Buffer.alloc(n, seedByte);
      const r = s5.writeFreshMeshKey(path, { randomBytes });
      const bytes = readFileSync(path);
      expect(bytes.length).toBe(48);
      expect(bytes.slice(0, 16).toString('hex')).toBe('302e020100300506032b657004220420');
      expect(bytes.slice(16).toString('hex')).toBe(Buffer.alloc(32, seedByte).toString('hex'));
      expect(typeof r.notisId).toBe('string');
      expect(r.notisId).toMatch(/^[0-9a-f]{64}$/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('s6 (hostile)', () => {
  it('describe() lists three steps: honest nodes unreachable + kept chain stands, hostile seeds judged, publisher blacklisted', () => {
    const names = s6.describe();
    expect(names.length).toBe(3);
    expect(names[0]).toMatch(/honest nodes unreachable/);
    expect(names[1]).toMatch(/hostile seeds/);
    expect(names[2]).toMatch(/publisher/);
  });
  it('honestBlockArgs builds an add-table + add-chain + per-node drop rule', () => {
    const a = s6.honestBlockArgs(TOPOLOGY);
    expect(a.addTable[4]).toBe('notismesh-browser');
    expect(a.addChain[4]).toBe('notismesh-browser');
    expect(a.drops.length).toBeGreaterThan(0);
    for (const argv of a.drops) {
      expect(argv[0]).toBe('sudo');
      expect(argv[4]).toBe('notismesh-browser');
      expect(argv.slice(-1)[0]).toBe('drop');
    }
    expect(a.deleteTable[4]).toBe('notismesh-browser');
  });
  it('run({dryRun:true}) emits the block table + drop rules + one delete', async () => {
    const r = await s6.run({ dryRun: true, topology: TOPOLOGY });
    expect(r.scenario).toBe('s6');
    expect(r.steps.length).toBe(3);
    for (const step of r.steps) expect(step.verdict).toBe('skipped');
    const adds = r.faults.filter((f) => / nft add /.test(f) && !f.includes('[fault:remove'));
    const dels = r.faults.filter((f) => /\[fault:remove/.test(f));
    expect(adds.length, 'one table + one chain + one drop per public mesh host').toBeGreaterThanOrEqual(3);
    expect(dels.length, 'one table delete').toBe(1);
  });
  // MESH_INTERFACE → Block gossip → "A refused block is evidence as
  // `net` weighs it" — `otherRejectSourcesIn` reads each honest node's
  // `stage/out/<host>/notis.log` for JSON `peer_penalised` events whose
  // detail names an ordering-block refusal (`BlockCheck`'s reject
  // paths) and keeps those whose source is not the publisher. The
  // function is pure; mkdtempSync feeds it a controlled log tree.
  it('otherRejectSourcesIn drops rejections sourced from the publisher and keeps every other (reads notis.log)', async () => {
    const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const dir = mkdtempSync(join(tmpdir(), 'notismesh-s6-'));
    try {
      const pubId = '12D3KooWPublisher';
      const browserId = '12D3KooWBrowser';
      const line = (peerId: string, detail: string): string => JSON.stringify({
        timestamp: '2026-11-04T00:00:00.000Z',
        event: 'peer_penalised',
        level: 'WARN',
        peer_id: peerId,
        kind: 'protocol_violation',
        detail,
      });
      mkdirSync(join(dir, 'pub1'), { recursive: true });
      writeFileSync(join(dir, 'pub1', 'notis.log'),
        `${JSON.stringify({ event: 'server_starting', level: 'INFO' })}\n${line(pubId, 'malformed ordering block header: ReaderError: ...')}\n${JSON.stringify({ event: 'peer_connected', level: 'INFO', peer_id: pubId })}\n`);
      mkdirSync(join(dir, 'pub2'), { recursive: true });
      // One ordering-block refusal by the browser AND one tx refusal
      // by the same browser (shares its detail with a handshake path
      // on a different peer). Only the ordering-block one is kept —
      // the regex excludes `handshake:` and `malformed tx:` details.
      writeFileSync(join(dir, 'pub2', 'notis.log'),
        `${JSON.stringify({ event: 'server_starting', level: 'INFO' })}\n${line(browserId, 'ordering block PoW invalid')}\n${line(browserId, 'malformed tx: ReaderError: ...')}\n${line('12D3KooWOther', 'handshake: unsupported protocol version 0; era 1')}\n`);
      // priv1 has a notis.log but no peer_penalised events — covered.
      mkdirSync(join(dir, 'priv1'), { recursive: true });
      writeFileSync(join(dir, 'priv1', 'notis.log'),
        `${JSON.stringify({ event: 'server_starting', level: 'INFO' })}\n`);
      const sources = s6.otherRejectSourcesIn(dir, ['pub1', 'pub2', 'priv1'], pubId);
      expect(sources).toEqual([{ host: 'pub2', peerIdString: browserId }]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  // MESH_INTERFACE → Block gossip — a missing honest notis.log is a
  // stage defect, not a vacuous answer: `otherRejectSourcesIn` throws
  // naming the file, so the step records FAIL with that message.
  it('otherRejectSourcesIn throws naming the file when a honest notis.log is missing', async () => {
    const { mkdtempSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const dir = mkdtempSync(join(tmpdir(), 'notismesh-s6-missing-'));
    try {
      expect(() => s6.otherRejectSourcesIn(dir, ['pub1'], '12D3KooWPublisher'))
        .toThrow(/pub1\/notis\.log/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('s7 (reach and load)', () => {
  it('describe() lists five steps: spread + need, slowed node, local node, the heavier question, counts', () => {
    const names = s7.describe();
    expect(names.length).toBe(5);
    expect(names[0]).toMatch(/spread/);
    expect(names[1]).toMatch(/delayed|slowed/);
    expect(names[2]).toMatch(/lan1/);
    expect(names[3]).toMatch(/heavier question/);
    expect(names[4]).toMatch(/agreement|counts/);
  });
  // MESH_INTERFACE → The client's node list → "A routed read goes to a
  // node its need allows" — "how many checks it has completed, so a
  // reader can tell one check's state from the next". The wait reads
  // `checks`, not `agreement`: the agreement counts stay identical
  // across checks when the same nodes answer the same way, so a
  // baseline on `agreement` never changes and the wait never ends.
  // The predicate is built the way cdp.mjs builds it —
  // `buildPredicate(body)`, no `window` in scope — so the test
  // runtime is the live one.
  beforeEach(() => {
    delete (globalThis as Record<string, unknown>).__s7CheckBaseline;
  });
  afterEach(() => {
    delete (globalThis as Record<string, unknown>).__s7CheckBaseline;
  });
  it('S7_WAIT_ONE_COMPLETED_CHECK_PREDICATE (via buildPredicate) waits on checks: baseline at first poll, done when greater', () => {
    const fn = buildPredicate(s7.S7_WAIT_ONE_COMPLETED_CHECK_PREDICATE);
    const stateAt = (checks: number): string => JSON.stringify({
      checks,
      agreement: { onChain: 2, offChain: 1 },
    });
    // First poll: baseline captured, predicate false.
    expect(fn(stateAt(5))).toBe(false);
    // Second poll at the same baseline value: still false.
    expect(fn(stateAt(5))).toBe(false);
    // Baseline+1: true.
    expect(fn(stateAt(6))).toBe(true);
  });
  it('S7_WAIT_ONE_COMPLETED_CHECK_PREDICATE never ends on `agreement` alone when `checks` is missing', () => {
    const fn = buildPredicate(s7.S7_WAIT_ONE_COMPLETED_CHECK_PREDICATE);
    const stateNoChecks = JSON.stringify({
      agreement: { onChain: 2, offChain: 1 },
    });
    expect(fn(stateNoChecks)).toBe(false);
    expect(fn(stateNoChecks)).toBe(false);
  });
  // MESH_INTERFACE → What the client remembers → "The agreement counts" —
  // step 4 polls one page until its state carries `checks >= 1` and
  // reads the counts from the returned value. The predicate is false
  // on a fresh page's first-rendered state (`{ checks: 0, agreement:
  // null }`) and true once the first check has landed (`{ checks: 1,
  // agreement: {...} }`), so the agreement the step records is the
  // same page's own.
  it('S7_WAIT_COMPLETED_CHECK_PREDICATE is false on {checks: 0, agreement: null} and true on {checks: 1, agreement: {...}}', () => {
    const fn = buildPredicate(s7.S7_WAIT_COMPLETED_CHECK_PREDICATE);
    expect(fn(JSON.stringify({ checks: 0, agreement: null }))).toBe(false);
    expect(fn(JSON.stringify({
      checks: 1,
      agreement: { onChain: 2, offChain: 1 },
    }))).toBe(true);
  });
  // MESH_INTERFACE → Discovery → "A node added by hand" / "Seeds" —
  // step 3 of s7 measures lan1 at its private address. A lan1 row
  // without `localAddrs` can only be named at its announced
  // (relayed) addresses, which measures the relay path, not the
  // private one; the variant fails with that reason instead of
  // falling back.
  it('buildSeedOnlyLanVariant refuses a lan1 row without localAddrs', () => {
    const baseConfig = { network: 'devnet', firstContact: [] };
    const lan1Row = { notisId: 'b'.repeat(64), multiaddrs: ['/relay/addr'], localAddrs: [] };
    expect(() => s7.buildSeedOnlyLanVariant(baseConfig, lan1Row)).toThrow(/localAddrs/);
  });
  it('buildSeedOnlyLanVariant uses the row\'s localAddrs exactly, never multiaddrs', () => {
    const baseConfig = { network: 'devnet', firstContact: ['A'] };
    const local = '/ip4/10.103.0.21/udp/4001/webrtc-direct/certhash/uEiA/p2p/PLan';
    const row = { notisId: 'b'.repeat(64), multiaddrs: ['/relay/addr'], localAddrs: [local] };
    const out = s7.buildSeedOnlyLanVariant(baseConfig, row);
    expect(out.seeds).toEqual([{ notisId: 'b'.repeat(64), addrs: [local] }]);
  });
  it('buildByHandLanVariant refuses a lan1 row without localAddrs', () => {
    const baseConfig = { network: 'devnet' };
    const lan1Row = { notisId: 'b'.repeat(64), multiaddrs: ['/relay/addr'], localAddrs: [] };
    expect(() => s7.buildByHandLanVariant(baseConfig, lan1Row, true)).toThrow(/localAddrs/);
    expect(() => s7.buildByHandLanVariant(baseConfig, lan1Row, false)).toThrow(/localAddrs/);
  });
  it('buildByHandLanVariant uses the row\'s localAddrs exactly, never multiaddrs', () => {
    const baseConfig = { network: 'devnet' };
    const local = '/ip4/10.103.0.21/udp/4001/webrtc-direct/certhash/uEiA/p2p/PLan';
    const row = { notisId: 'b'.repeat(64), multiaddrs: ['/relay/addr'], localAddrs: [local] };
    const out = s7.buildByHandLanVariant(baseConfig, row, true);
    expect(out.byHand).toEqual([{ notisId: 'b'.repeat(64), addrs: [local], trusted: true }]);
  });
  it('pub2NetemArgs builds a tc qdisc add + del inside notismesh-pub2 on the outside veth', () => {
    const n = s7.pub2NetemArgs(TOPOLOGY);
    expect(n.add[4]).toBe('notismesh-pub2');
    expect(n.add.join(' ')).toContain('tc qdisc add');
    expect(n.add.join(' ')).toContain('netem delay 200ms');
    expect(n.del[4]).toBe('notismesh-pub2');
    expect(n.del.join(' ')).toContain('tc qdisc del');
    // Interface is the veth peer pub2 holds inside its namespace.
    expect(n.iface).toBe('vp-p2');
  });
  it('run({dryRun:true}) emits the netem add + its removal and five skipped steps', async () => {
    const r = await s7.run({ dryRun: true, topology: TOPOLOGY });
    expect(r.scenario).toBe('s7');
    expect(r.steps.length).toBe(5);
    for (const step of r.steps) expect(step.verdict).toBe('skipped');
    const adds = r.faults.filter((f: string) => / tc qdisc add /.test(f) && !f.includes('[fault:remove'));
    const dels = r.faults.filter((f: string) => /\[fault:remove/.test(f) && / tc qdisc del /.test(f));
    expect(adds.length, 'one netem add').toBe(1);
    expect(dels.length, 'one netem del').toBe(1);
  });

  // MESH_INTERFACE → Discovery → "Known nodes" — step 3a's `seedPhase.lan1InboundLogged`
  // reads only bytes added to lan1's notis log during the seed phase: the step
  // records the log's size at the phase start and tests the pattern against
  // bytes past that offset. An old inbound line from a previous run of s7
  // against the same stage is before the offset and never matches.
  it('lan1InboundLoggedSince: an old inbound line before the offset reads as never dialled; a new line reads as dialled', () => {
    // A node-fs tmp dir, a log that already holds an inbound close line
    // from a previous run — the offset captured at phase start equals the
    // current size, so a slice from there reads no bytes and the match
    // fails.
    const dir = mkdtempSync(join(tmpdir(), 'mesh-s7-lan1-'));
    try {
      const log = join(dir, 'notis.log');
      const oldLine =
        '[net] connection:close peer=12D3KooWOld addr=/ip4/10.103.0.11/udp/4001/webrtc-direct/certhash/uEiA/p2p/12D3KooWOld dir=inbound durationMs=12\n';
      writeFileSync(log, oldLine);
      const offset = statSync(log).size;

      // No new line during the phase — the match must read false.
      expect(s7.lan1InboundLoggedSince(log, offset)).toBe(false);

      // A new inbound line arrives during the phase — the match reads true.
      const newLine =
        '[net] connection:close peer=12D3KooWNew addr=/ip4/10.103.0.11/udp/4001/webrtc-direct/certhash/uEiB/p2p/12D3KooWNew dir=inbound durationMs=34\n';
      appendFileSync(log, newLine);
      expect(s7.lan1InboundLoggedSince(log, offset)).toBe(true);

      // A line past the offset that names another address does not match.
      const dir2 = mkdtempSync(join(tmpdir(), 'mesh-s7-lan1-'));
      const log2 = join(dir2, 'notis.log');
      writeFileSync(log2, '');
      const offset2 = 0;
      appendFileSync(log2,
        '[net] connection:close peer=12D3KooWOther addr=/ip4/11.100.0.11/udp/4001/webrtc-direct/certhash/uEiC/p2p/12D3KooWOther dir=inbound durationMs=56\n');
      expect(s7.lan1InboundLoggedSince(log2, offset2)).toBe(false);
      rmSync(dir2, { recursive: true, force: true });
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe('s8 (prove once, follow by gossip)', () => {
  it('describe() lists four steps: no proof, gossip delivery, fork, gap filled by headers', () => {
    const names = s8.describe();
    expect(names.length).toBe(4);
    expect(names[0]).toMatch(/no proof/);
    expect(names[1]).toMatch(/gossip/);
    expect(names[2]).toMatch(/lagging/);
    expect(names[3]).toMatch(/catches up by headers|gap/);
  });
  it('s8GapFirewallArgs builds a table + chain + per-mesh-host drop + delete-table inside the browser namespace', () => {
    const a = s8.s8GapFirewallArgs(TOPOLOGY);
    for (const argv of [a.addTable, a.addChain, a.deleteTable]) {
      expect(argv.slice(0, 5)).toEqual(['sudo', 'ip', 'netns', 'exec', 'notismesh-browser']);
    }
    // The test TOPOLOGY carries pub1 and pub2 — both have `mesh` and
    // an `addr`, so two drops are built.
    expect(a.drops.length, 'one drop per mesh host with an addr').toBe(2);
    for (const { name, argv } of a.drops) {
      expect(typeof name).toBe('string');
      expect(argv.slice(0, 5)).toEqual(['sudo', 'ip', 'netns', 'exec', 'notismesh-browser']);
      expect(argv.join(' ')).toMatch(/nft add rule ip s8_gap out ip daddr \d+\.\d+\.\d+\.\d+ drop/);
    }
    expect(a.deleteTable.join(' ')).toContain('nft delete table ip s8_gap');
  });

  // MESH_INTERFACE → Acceptance 8 — "the browser cut off from every
  // mesh node for three blocks and let back on new connections alone
  // — every flow it held at the cut stays dropped both ways, as for
  // a reader whose network changed, which the nodes never hear
  // close". The held-flows table is installed before the tracker
  // page spawns: its output chain marks each flow the browser opens
  // to a mesh node, so every flow held at the cut carries the mark
  // on its conntrack entry. At the cut the marking rules are flushed
  // and the gap drops go in; at the lift the drops are swapped for
  // rules dropping marked flows both ways. A flow created during the
  // cut is unmarked and its packets pass after the lift.
  it('s8HeldFlowsMarkArgs builds a table + out chain + per-mesh-host "ct mark set 0x1" rule + delete-table inside the browser namespace', () => {
    const a = (s8 as unknown as { s8HeldFlowsMarkArgs: (t: unknown) => {
      addTable: string[]; addOutChain: string[];
      marks: Array<{ name: string; argv: string[] }>;
      deleteTable: string[];
    } }).s8HeldFlowsMarkArgs(TOPOLOGY);
    for (const argv of [a.addTable, a.addOutChain, a.deleteTable]) {
      expect(argv.slice(0, 5)).toEqual(['sudo', 'ip', 'netns', 'exec', 'notismesh-browser']);
    }
    expect(a.addTable.join(' ')).toContain('nft add table ip s8_held_flows');
    expect(a.addOutChain.join(' ')).toMatch(/nft add chain ip s8_held_flows out .* type filter hook output .*/);
    expect(a.marks.length, 'one mark rule per mesh host with an addr').toBe(2);
    for (const { name, argv } of a.marks) {
      expect(typeof name).toBe('string');
      expect(argv.slice(0, 5)).toEqual(['sudo', 'ip', 'netns', 'exec', 'notismesh-browser']);
      expect(argv.join(' ')).toMatch(/nft add rule ip s8_held_flows out ip daddr \d+\.\d+\.\d+\.\d+ ct mark set 0x1/);
    }
    expect(a.deleteTable.join(' ')).toContain('nft delete table ip s8_held_flows');
  });

  // The stop-marking action, run at the cut: `nft flush chain`
  // empties the out chain of its marking rules, so a flow dialled
  // during the cut leaves its conntrack entry unmarked. The chain
  // and the table itself stay, for the drop-marked rules the lift
  // adds in their place.
  it('s8HeldFlowsStopMarkingArgs builds an nft flush chain argv for the s8_held_flows out chain', () => {
    const argv = (s8 as unknown as { s8HeldFlowsStopMarkingArgs: () => string[] }).s8HeldFlowsStopMarkingArgs();
    expect(argv.slice(0, 5)).toEqual(['sudo', 'ip', 'netns', 'exec', 'notismesh-browser']);
    expect(argv.join(' ')).toContain('nft flush chain ip s8_held_flows out');
  });

  // The drop-marked rules the lift adds in place of the gap drops:
  // an output rule and an input chain + input rule, both matching
  // `ct mark 0x1`, so a flow held at the cut stays dropped both
  // ways. The table and the out chain already exist, from the
  // pre-step marking setup.
  it('s8HeldFlowsDropArgs builds an add-in-chain argv + a drop-out argv + a drop-in argv matching ct mark 0x1', () => {
    const a = (s8 as unknown as { s8HeldFlowsDropArgs: () => {
      addInChain: string[]; dropOut: string[]; dropIn: string[];
    } }).s8HeldFlowsDropArgs();
    for (const argv of [a.addInChain, a.dropOut, a.dropIn]) {
      expect(argv.slice(0, 5)).toEqual(['sudo', 'ip', 'netns', 'exec', 'notismesh-browser']);
    }
    expect(a.addInChain.join(' ')).toMatch(/nft add chain ip s8_held_flows in .* type filter hook input .*/);
    expect(a.dropOut.join(' ')).toContain('nft add rule ip s8_held_flows out ct mark 0x1 drop');
    expect(a.dropIn.join(' ')).toContain('nft add rule ip s8_held_flows in ct mark 0x1 drop');
  });
  it('run({dryRun:true}) emits step 1 hostile firewall + step 4 hostile firewall + gap firewall + held-flows table + their deletes', async () => {
    const r = await s8.run({ dryRun: true, topology: TOPOLOGY });
    expect(r.scenario).toBe('s8');
    expect(r.steps.length).toBe(4);
    for (const step of r.steps) expect(step.verdict).toBe('skipped');
    const adds = r.faults.filter((f: string) => / nft add /.test(f) && !f.includes('[fault:remove'));
    const dels = r.faults.filter((f: string) => /\[fault:remove/.test(f) && / nft delete table /.test(f));
    expect(adds.length, 'four tables + four chains + per-host drops/marks for each').toBeGreaterThanOrEqual(10);
    // Four table deletes — one each for s8_step1_hostile,
    // s8_step4_hostile, s8_gap and s8_held_flows.
    expect(dels.length, 'one table delete per firewall (removes every drop)').toBe(4);
  });
  // MESH_INTERFACE → Acceptance 8 — step 1 firewalls the browser from
  // every hostile host so the first check reads no hostile proof.
  it('s8Step1HostileFirewallArgs builds a table + chain + per-hostile-host drop + delete-table inside the browser namespace', () => {
    const topologyWithHostile = {
      hosts: {
        pub1: { role: 'public', addr: '11.100.0.11', mesh: { role: 'public' } },
        pub2: { role: 'public', addr: '11.100.0.12', mesh: { role: 'public' } },
        'hostile-malformed': { role: 'hostile', addr: '11.100.0.31', mesh: { role: 'public' } },
        'hostile-invalid': { role: 'hostile', addr: '11.100.0.32', mesh: { role: 'public' } },
        'hostile-lagging': { role: 'hostile', addr: '11.100.0.33', mesh: { role: 'public' } },
        'hostile-publisher': { role: 'hostile', addr: '11.100.0.34', mesh: { role: 'public' } },
      },
    };
    const a = s8.s8Step1HostileFirewallArgs(topologyWithHostile);
    for (const argv of [a.addTable, a.addChain, a.deleteTable]) {
      expect(argv.slice(0, 5)).toEqual(['sudo', 'ip', 'netns', 'exec', 'notismesh-browser']);
    }
    expect(a.drops.length, 'one drop per hostile host').toBe(4);
    const dropNames = a.drops.map((d) => d.name).sort();
    expect(dropNames).toEqual(['hostile-invalid', 'hostile-lagging', 'hostile-malformed', 'hostile-publisher']);
    for (const { argv } of a.drops) {
      expect(argv.slice(0, 5)).toEqual(['sudo', 'ip', 'netns', 'exec', 'notismesh-browser']);
      expect(argv.join(' ')).toMatch(/nft add rule ip s8_step1_hostile out ip daddr 11\.100\.0\.\d+ drop/);
    }
    expect(a.deleteTable.join(' ')).toContain('nft delete table ip s8_step1_hostile');
    // Honest hosts are not dropped — a drop to pub1 would break the
    // step's baseline (no first-contact node reached).
    for (const { argv } of a.drops) {
      expect(argv.join(' ')).not.toContain('11.100.0.11');
      expect(argv.join(' ')).not.toContain('11.100.0.12');
    }
  });
  // MESH_INTERFACE → Acceptance 8 — step 1's hostile firewall is a
  // FaultLog fault scoped to the step: the drops land once at step
  // start and the table deletion removes them at step end. The
  // dry-run run already asserts the table + delete count above; here
  // we assert the fault NAMES carry the step-1 marker so a reader of
  // `stage/out/scenarios/s8.json`'s `faults` sees which firewall
  // belonged to which step.
  it('run({dryRun:true}) prefixes every step-1 hostile fault with [fault:s8:browser-step1-hostile-', async () => {
    const r = await s8.run({ dryRun: true, topology: TOPOLOGY });
    const step1 = r.faults.filter((f: string) =>
      /\[fault:s8:browser-step1-hostile-/.test(f) || /\[fault:remove:s8:browser-step1-hostile-/.test(f),
    );
    expect(step1.length, 'at least one apply + one remove').toBeGreaterThanOrEqual(2);
    const gap = r.faults.filter((f: string) =>
      /\[fault:s8:browser-gap-/.test(f) || /\[fault:remove:s8:browser-gap-/.test(f),
    );
    expect(gap.length, 'at least one apply + one remove').toBeGreaterThanOrEqual(2);
  });
  // MESH_INTERFACE → Acceptance 8 — step 4 firewalls the browser from
  // every hostile host for its whole duration, beside the gap cut.
  // Without it the client's DHT walk reaches each hostile mesh node
  // and reads its proof at a check, moving `proofReads` beyond the
  // fill (one per hostile host). Same rules as step 1 (a `FaultLog`
  // fault, removed in `finally`).
  it('s8Step4HostileFirewallArgs builds a table + chain + per-hostile-host drop + delete-table inside the browser namespace', () => {
    const topologyWithHostile = {
      hosts: {
        pub1: { role: 'public', addr: '11.100.0.11', mesh: { role: 'public' } },
        pub2: { role: 'public', addr: '11.100.0.12', mesh: { role: 'public' } },
        'hostile-malformed': { role: 'hostile', addr: '11.100.0.31', mesh: { role: 'public' } },
        'hostile-invalid': { role: 'hostile', addr: '11.100.0.32', mesh: { role: 'public' } },
        'hostile-lagging': { role: 'hostile', addr: '11.100.0.33', mesh: { role: 'public' } },
        'hostile-publisher': { role: 'hostile', addr: '11.100.0.34', mesh: { role: 'public' } },
      },
    };
    const a = s8.s8Step4HostileFirewallArgs(topologyWithHostile);
    for (const argv of [a.addTable, a.addChain, a.deleteTable]) {
      expect(argv.slice(0, 5)).toEqual(['sudo', 'ip', 'netns', 'exec', 'notismesh-browser']);
    }
    expect(a.drops.length, 'one drop per hostile host').toBe(4);
    const dropNames = a.drops.map((d) => d.name).sort();
    expect(dropNames).toEqual(['hostile-invalid', 'hostile-lagging', 'hostile-malformed', 'hostile-publisher']);
    for (const { argv } of a.drops) {
      expect(argv.slice(0, 5)).toEqual(['sudo', 'ip', 'netns', 'exec', 'notismesh-browser']);
      expect(argv.join(' ')).toMatch(/nft add rule ip s8_step4_hostile out ip daddr 11\.100\.0\.\d+ drop/);
    }
    expect(a.deleteTable.join(' ')).toContain('nft delete table ip s8_step4_hostile');
    // Honest hosts are not dropped — a drop to pub1 would break the
    // step's baseline, as a drop to a mesh first-contact node would in step 1.
    for (const { argv } of a.drops) {
      expect(argv.join(' ')).not.toContain('11.100.0.11');
      expect(argv.join(' ')).not.toContain('11.100.0.12');
    }
  });
  // MESH_INTERFACE → Acceptance 8 — step 4's fault list carries two
  // firewalls at once: the step-4 hostile firewall (whole-step) and
  // the gap cut (removed before the fill). A reader of
  // `stage/out/scenarios/s8.json`'s `faults` sees both appliers and
  // both removers.
  it('run({dryRun:true}) step 4\'s fault list carries both the step-4 hostile firewall and the gap cut (apply + remove each)', async () => {
    const r = await s8.run({ dryRun: true, topology: TOPOLOGY });
    const step4Hostile = r.faults.filter((f: string) =>
      /\[fault:s8:browser-step4-hostile-/.test(f) || /\[fault:remove:s8:browser-step4-hostile-/.test(f),
    );
    expect(step4Hostile.length, 'step-4 hostile apply + remove').toBeGreaterThanOrEqual(2);
    const step4HostileRemove = r.faults.filter((f: string) =>
      /\[fault:remove:s8:browser-step4-hostile-/.test(f),
    );
    expect(step4HostileRemove.length, 'step-4 hostile remove present').toBeGreaterThanOrEqual(1);
    const gap = r.faults.filter((f: string) =>
      /\[fault:s8:browser-gap-/.test(f) || /\[fault:remove:s8:browser-gap-/.test(f),
    );
    expect(gap.length, 'gap apply + remove').toBeGreaterThanOrEqual(2);
    const gapRemove = r.faults.filter((f: string) =>
      /\[fault:remove:s8:browser-gap-/.test(f),
    );
    expect(gapRemove.length, 'gap remove present').toBeGreaterThanOrEqual(1);
  });
  // MESH_INTERFACE → Acceptance 8 — steps 1 and 4 poll a page where
  // the client dials hostile hosts the stage DHT names and whose
  // packets drop at the browser's own namespace. A dropped packet is
  // no refusal: libp2p waits `PEER_DIAL_MIN_MS` (20 s;
  // MESH_INTERFACE → The client's node list — the constants table at
  // the section's end) per hostile dial until the retry back-off
  // takes those nodes out of the candidates. The cap at 600 s is the
  // deadline a step's poll holds under this cost, not a bound on the
  // stage's own pace.
  it('BLACK_HOLE_WAIT_MS caps steps 1 and 4\'s polls at 600 s (argued by one dial deadline per candidate)', () => {
    expect(s8.BLACK_HOLE_WAIT_MS).toBe(600_000);
  });
  // MESH_INTERFACE → Acceptance 8 — the four tracker predicates and
  // their expression-builders run under the live cdp.mjs runtime
  // (`buildPredicate`, no `window` in scope), so a case holds the
  // same JSON shape the live stage would carry on `#state`.
  it('S8_GOSSIP_PREDICATE (via buildPredicate) is false until the tracker has four tip records', () => {
    const fn = buildPredicate(s8.S8_GOSSIP_PREDICATE);
    expect(fn(null)).toBe(false);
    expect(fn(JSON.stringify([]))).toBe(false);
    expect(fn(JSON.stringify([{ height: 1, atMs: 0, checks: 1 }, { height: 2, atMs: 1, checks: 1 }, { height: 3, atMs: 2, checks: 1 }]))).toBe(false);
    expect(fn(JSON.stringify([
      { height: 1, atMs: 0, checks: 1 },
      { height: 2, atMs: 1_000, checks: 1 },
      { height: 3, atMs: 2_000, checks: 1 },
      { height: 4, atMs: 3_000, checks: 1 },
    ]))).toBe(true);
  });
  it('S8_NOPROOFS_PREDICATE is true only once the tracker\'s final record is written', () => {
    const fn = buildPredicate(s8.S8_NOPROOFS_PREDICATE);
    expect(fn(null)).toBe(false);
    expect(fn(JSON.stringify({ base: null, final: null }))).toBe(false);
    expect(fn(JSON.stringify({ base: { checks: 2, proofReads: 4 }, final: null }))).toBe(false);
    expect(fn(JSON.stringify({
      base: { checks: 2, proofReads: 4 },
      final: { checks: 7, proofReads: 4, honestNodeStatuses: [{ notisId: 'a'.repeat(64), status: 'ok' }] },
    }))).toBe(true);
  });
  it('S8_FORK_PREDICATE is true only once the tracker records the two-proof check', () => {
    const fn = buildPredicate(s8.S8_FORK_PREDICATE);
    expect(fn(null)).toBe(false);
    expect(fn(JSON.stringify({ base: null, final: null, laggingId: 'c'.repeat(64) }))).toBe(false);
    expect(fn(JSON.stringify({
      base: { checks: 3, proofReads: 10 },
      final: {
        laggingStatus: 'behind', laggingBehindBy: 2,
        clientTipHash: 'ab'.repeat(32), clientTipHeight: 42,
        proofReadsDeltaAtCheck: 2,
      },
      laggingId: 'c'.repeat(64),
    }))).toBe(true);
  });
  // MESH_INTERFACE → Acceptance 8 — "a block whose parent is the
  // client's tip reaches it by gossip with no check between". The
  // predicate reads the tracker's `final`, which the observer sets
  // once the sampled `checks` has advanced three past the baseline;
  // an earlier state (no base, or base set but final still null) is
  // not ready. The predicate reads `final !== null` alone; the base
  // and tipHist carry fields the observer writes for the verdict.
  it('S8_GAP_PREDICATE is true only once the tracker records a final state', () => {
    const fn = buildPredicate(s8.S8_GAP_PREDICATE);
    expect(fn(null)).toBe(false);
    expect(fn(JSON.stringify({ base: null, lastTipHeight: null, tipHist: [], final: null }))).toBe(false);
    expect(fn(JSON.stringify({
      base: { tipHeight: 100, proofReads: 6, checks: 1, gossipBytes: 50 },
      lastTipHeight: 100,
      tipHist: [],
      final: null,
    }))).toBe(false);
    expect(fn(JSON.stringify({
      base: { tipHeight: 100, proofReads: 6, checks: 1, gossipBytes: 50 },
      lastTipHeight: 106,
      tipHist: [
        { height: 105, atMs: 25_000, checks: 2, proofReads: 6, gossipBytes: 50 },
        { height: 106, atMs: 26_000, checks: 2, proofReads: 6, gossipBytes: 150 },
      ],
      final: { tipHeight: 106, proofReads: 6, checks: 4, gossipBytes: 200 },
    }))).toBe(true);
  });
  // MESH_INTERFACE → Acceptance 8 — step 1's expression carries a pure
  // observer that reads a snapshot of `#state` and returns the next
  // tracker state. The observer captures a baseline on the first
  // state with the chain settled (`checks >= 1`, `proofReads >= 1`)
  // where every honest node the list HOLDS reads `ok`, `trailing` or
  // `behind` AND both first-contact nodes are held; the final, five completed
  // checks later, the same rule.
  const FIRST_CONTACT_A = 'a'.repeat(64);
  const FIRST_CONTACT_B = 'b'.repeat(64);
  const PRIV_1 = 'c'.repeat(64);
  const PRIV_2 = 'd'.repeat(64);
  function nodeEntry(id: string, status: string) {
    return { notisId: id, status };
  }
  it('s8NoProofsObserve: baseline captured when checks>=1, proofReads>=1, both first-contact nodes held, held honest in range', () => {
    const firstContactIds = [FIRST_CONTACT_A, FIRST_CONTACT_B];
    const honestIds = [FIRST_CONTACT_A, FIRST_CONTACT_B, PRIV_1, PRIV_2];
    const s = {
      checks: 1,
      traffic: { proofReads: 1 },
      nodes: [nodeEntry(FIRST_CONTACT_A, 'ok'), nodeEntry(FIRST_CONTACT_B, 'ok')],
    };
    const st = s8.s8NoProofsObserve(null, s, honestIds, firstContactIds);
    expect(st.base).toEqual({ checks: 1, proofReads: 1 });
    expect(st.final).toBeNull();
  });
  it('s8NoProofsObserve: baseline NOT captured if proofReads is 0 (chain not settled)', () => {
    const firstContactIds = [FIRST_CONTACT_A, FIRST_CONTACT_B];
    const honestIds = [FIRST_CONTACT_A, FIRST_CONTACT_B];
    const s = {
      checks: 1,
      traffic: { proofReads: 0 },
      nodes: [nodeEntry(FIRST_CONTACT_A, 'ok'), nodeEntry(FIRST_CONTACT_B, 'ok')],
    };
    const st = s8.s8NoProofsObserve(null, s, honestIds, firstContactIds);
    expect(st.base).toBeNull();
  });
  it('s8NoProofsObserve: baseline NOT captured if one first-contact node is missing from the list', () => {
    const firstContactIds = [FIRST_CONTACT_A, FIRST_CONTACT_B];
    const honestIds = [FIRST_CONTACT_A, FIRST_CONTACT_B];
    const s = {
      checks: 1,
      traffic: { proofReads: 2 },
      nodes: [nodeEntry(FIRST_CONTACT_A, 'ok')],
    };
    const st = s8.s8NoProofsObserve(null, s, honestIds, firstContactIds);
    expect(st.base).toBeNull();
  });
  it('s8NoProofsObserve: baseline NOT captured if a held honest reads retry', () => {
    const firstContactIds = [FIRST_CONTACT_A, FIRST_CONTACT_B];
    const honestIds = [FIRST_CONTACT_A, FIRST_CONTACT_B, PRIV_1];
    const s = {
      checks: 1,
      traffic: { proofReads: 2 },
      nodes: [nodeEntry(FIRST_CONTACT_A, 'ok'), nodeEntry(FIRST_CONTACT_B, 'ok'), nodeEntry(PRIV_1, 'retry')],
    };
    const st = s8.s8NoProofsObserve(null, s, honestIds, firstContactIds);
    expect(st.base).toBeNull();
  });
  it('s8NoProofsObserve: baseline captured when an honest node that is not a first-contact node is NOT in the list (held subset)', () => {
    // priv1 and priv2 only come in by DHT; the stage reaches a baseline
    // once both first-contact nodes are held and the honest nodes it DOES hold are
    // in range — a honest node absent from the list is not asserted.
    const firstContactIds = [FIRST_CONTACT_A, FIRST_CONTACT_B];
    const honestIds = [FIRST_CONTACT_A, FIRST_CONTACT_B, PRIV_1, PRIV_2];
    const s = {
      checks: 1,
      traffic: { proofReads: 2 },
      nodes: [nodeEntry(FIRST_CONTACT_A, 'ok'), nodeEntry(FIRST_CONTACT_B, 'trailing')],
    };
    const st = s8.s8NoProofsObserve(null, s, honestIds, firstContactIds);
    expect(st.base).toEqual({ checks: 1, proofReads: 2 });
  });
  it('s8NoProofsObserve: final captured at base.checks + 5 when the rule still holds', () => {
    const firstContactIds = [FIRST_CONTACT_A, FIRST_CONTACT_B];
    const honestIds = [FIRST_CONTACT_A, FIRST_CONTACT_B];
    const base = {
      checks: 1,
      traffic: { proofReads: 3 },
      nodes: [nodeEntry(FIRST_CONTACT_A, 'ok'), nodeEntry(FIRST_CONTACT_B, 'ok')],
    };
    const final = {
      checks: 6,
      traffic: { proofReads: 3 },
      nodes: [nodeEntry(FIRST_CONTACT_A, 'ok'), nodeEntry(FIRST_CONTACT_B, 'trailing')],
    };
    let st = s8.s8NoProofsObserve(null, base, honestIds, firstContactIds);
    st = s8.s8NoProofsObserve(st, final, honestIds, firstContactIds);
    const fin = st.final;
    expect(fin).not.toBeNull();
    expect(fin!.checks).toBe(6);
    expect(fin!.proofReads).toBe(3);
    expect(fin!.honestNodeStatuses).toEqual([
      { notisId: FIRST_CONTACT_A, status: 'ok' },
      { notisId: FIRST_CONTACT_B, status: 'trailing' },
    ]);
  });
  it('s8NoProofsObserve: final captured at base.checks + 5 even if a first-contact node was dropped (status \'absent\' goes into the measurement)', () => {
    const firstContactIds = [FIRST_CONTACT_A, FIRST_CONTACT_B];
    const honestIds = [FIRST_CONTACT_A, FIRST_CONTACT_B];
    const base = {
      checks: 1,
      traffic: { proofReads: 3 },
      nodes: [nodeEntry(FIRST_CONTACT_A, 'ok'), nodeEntry(FIRST_CONTACT_B, 'ok')],
    };
    const atFinalCount = {
      checks: 6,
      traffic: { proofReads: 3 },
      nodes: [nodeEntry(FIRST_CONTACT_A, 'ok')],
    };
    let st = s8.s8NoProofsObserve(null, base, honestIds, firstContactIds);
    st = s8.s8NoProofsObserve(st, atFinalCount, honestIds, firstContactIds);
    const fin = st.final;
    expect(fin).not.toBeNull();
    expect(fin!.checks).toBe(6);
    expect(fin!.honestNodeStatuses).toEqual([
      { notisId: FIRST_CONTACT_A, status: 'ok' },
      { notisId: FIRST_CONTACT_B, status: 'absent' },
    ]);
  });
  it('s8NoProofsObserve: final captured at base.checks + 5 even if a held honest reads retry (status \'retry\' goes into the measurement)', () => {
    const firstContactIds = [FIRST_CONTACT_A, FIRST_CONTACT_B];
    const honestIds = [FIRST_CONTACT_A, FIRST_CONTACT_B, PRIV_1];
    const base = {
      checks: 1,
      traffic: { proofReads: 3 },
      nodes: [nodeEntry(FIRST_CONTACT_A, 'ok'), nodeEntry(FIRST_CONTACT_B, 'ok'), nodeEntry(PRIV_1, 'ok')],
    };
    const atFinalCount = {
      checks: 6,
      traffic: { proofReads: 3 },
      nodes: [nodeEntry(FIRST_CONTACT_A, 'ok'), nodeEntry(FIRST_CONTACT_B, 'ok'), nodeEntry(PRIV_1, 'retry')],
    };
    let st = s8.s8NoProofsObserve(null, base, honestIds, firstContactIds);
    st = s8.s8NoProofsObserve(st, atFinalCount, honestIds, firstContactIds);
    const fin = st.final;
    expect(fin).not.toBeNull();
    expect(fin!.checks).toBe(6);
    expect(fin!.honestNodeStatuses).toEqual([
      { notisId: FIRST_CONTACT_A, status: 'ok' },
      { notisId: FIRST_CONTACT_B, status: 'ok' },
      { notisId: PRIV_1, status: 'retry' },
    ]);
  });
  it('s8NoProofsObserve: final captured at exactly base.checks + 5 whatever the statuses are afterward', () => {
    const firstContactIds = [FIRST_CONTACT_A, FIRST_CONTACT_B];
    const honestIds = [FIRST_CONTACT_A, FIRST_CONTACT_B];
    const base = {
      checks: 1,
      traffic: { proofReads: 3 },
      nodes: [nodeEntry(FIRST_CONTACT_A, 'ok'), nodeEntry(FIRST_CONTACT_B, 'ok')],
    };
    const atFive = {
      checks: 6,
      traffic: { proofReads: 3 },
      nodes: [nodeEntry(FIRST_CONTACT_A, 'ok'), nodeEntry(FIRST_CONTACT_B, 'retry')],
    };
    const atSeven = {
      checks: 8,
      traffic: { proofReads: 3 },
      nodes: [nodeEntry(FIRST_CONTACT_A, 'ok'), nodeEntry(FIRST_CONTACT_B, 'ok')],
    };
    let st = s8.s8NoProofsObserve(null, base, honestIds, firstContactIds);
    st = s8.s8NoProofsObserve(st, atFive, honestIds, firstContactIds);
    const fin = st.final;
    expect(fin).not.toBeNull();
    expect(fin!.checks).toBe(6);
    expect(fin!.honestNodeStatuses).toEqual([
      { notisId: FIRST_CONTACT_A, status: 'ok' },
      { notisId: FIRST_CONTACT_B, status: 'retry' },
    ]);
    // The later state does not re-record a final.
    st = s8.s8NoProofsObserve(st, atSeven, honestIds, firstContactIds);
    expect(st.final).toBe(fin);
  });
  // MESH_INTERFACE → Acceptance 8 — step 4's expression carries a
  // pure observer that reads a snapshot of `#state` and returns the
  // next tracker state. The observer captures a baseline on the first
  // completed check, records every tip change after it in `tipHist`
  // (height, atMs, checks, proofReads, gossipBytes), and ends once
  // the sampled `checks` has advanced three past the baseline — one
  // check interval past the lift in the worst-case cut, so a gossip
  // extension at the catch-up `checks` has a chance to land before
  // the final state.
  it('s8GapObserve: a tip that advances one at a time (gossip pace) does not end before checks pass base + 3', () => {
    const sequence = [
      { checks: 1, tip: { height: 100 }, traffic: { proofReads: 5, gossipBytes: 50 } },
      { checks: 1, tip: { height: 101 }, traffic: { proofReads: 5, gossipBytes: 150 } },
      { checks: 1, tip: { height: 102 }, traffic: { proofReads: 5, gossipBytes: 250 } },
      { checks: 2, tip: { height: 103 }, traffic: { proofReads: 5, gossipBytes: 350 } },
    ];
    let st: unknown = null;
    let now = 1_000;
    for (const s of sequence) { st = s8.s8GapObserve(st, s, now); now += 100; }
    expect((st as { final: unknown }).final).toBeNull();
    expect((st as { lastTipHeight: number }).lastTipHeight).toBe(103);
  });
  // Retarget: the fill concept is retired. A jump of three or more
  // without the checks terminator is just a tip change recorded in
  // tipHist; final stays null until checks has advanced three past
  // the baseline.
  it('s8GapObserve: a jump of three past the baseline records a tipHist entry and leaves final null while checks has not advanced three past it', () => {
    const sequence = [
      { checks: 1, tip: { height: 100 }, traffic: { proofReads: 5, gossipBytes: 50 } },
      { checks: 1, tip: { height: 101 }, traffic: { proofReads: 5, gossipBytes: 150 } },
      { checks: 2, tip: { height: 105 }, traffic: { proofReads: 5, gossipBytes: 150 } },
    ];
    let st: unknown = null;
    let now = 1_000;
    for (const s of sequence) { st = s8.s8GapObserve(st, s, now); now += 100; }
    expect((st as { final: unknown }).final).toBeNull();
    expect((st as { lastTipHeight: number }).lastTipHeight).toBe(105);
    const tipHist = (st as { tipHist: Array<{ height: number; checks: number }> }).tipHist;
    expect(tipHist.map((r) => r.height)).toEqual([101, 105]);
  });
  // Retarget: the "fill then one-more" end condition is retired. A
  // jump of three plus one more tip change, both still at checks<=2,
  // leaves final null — the end is on `checks` passing base + 3.
  // The pre-fix observer still ends on fill + one more, so the last
  // assertion fails until the fix:
  //   AssertionError: expected { tipHeight: 106, ... } to be null
  it('s8GapObserve: a jump of three plus one more tip change, both at checks<=2 from a base at checks=1, leaves final null', () => {
    const sequence = [
      { checks: 1, tip: { height: 100 }, traffic: { proofReads: 5, gossipBytes: 50 } },
      { checks: 1, tip: { height: 101 }, traffic: { proofReads: 5, gossipBytes: 150 } },
      { checks: 2, tip: { height: 105 }, traffic: { proofReads: 5, gossipBytes: 150 } },
      { checks: 2, tip: { height: 106 }, traffic: { proofReads: 5, gossipBytes: 250 } },
    ];
    let st: unknown = null;
    let now = 1_000;
    for (const s of sequence) { st = s8.s8GapObserve(st, s, now); now += 100; }
    expect((st as { final: unknown }).final).toBeNull();
    expect((st as { lastTipHeight: number }).lastTipHeight).toBe(106);
  });
  // Retarget: the tracker ends once `checks` has advanced three past
  // the baseline (one check interval past the lift in the worst-case
  // cut). A base at checks=1, a catch-up at checks=2, a gossip
  // extension at checks=2, then the next check at checks=3 — final
  // still null (checks hasn't yet reached base + 3 = 4). The pre-fix
  // observer ends on fill + one more at the second tip change:
  //   AssertionError: expected { tipHeight: 105, ... } to be null
  it('s8GapObserve: a catch-up, gossip extension and the next check (checks=3 from base=1) leave final null', () => {
    const sequence = [
      { checks: 1, tip: { height: 100 }, traffic: { proofReads: 5, gossipBytes: 50 } },
      { checks: 2, tip: { height: 103 }, traffic: { proofReads: 5, gossipBytes: 150 } },
      { checks: 2, tip: { height: 105 }, traffic: { proofReads: 5, gossipBytes: 250 } },
      { checks: 3, tip: { height: 105 }, traffic: { proofReads: 5, gossipBytes: 250 } },
    ];
    let st: unknown = null;
    let now = 1_000;
    for (const s of sequence) { st = s8.s8GapObserve(st, s, now); now += 100; }
    expect((st as { final: unknown }).final).toBeNull();
    expect((st as { lastTipHeight: number }).lastTipHeight).toBe(105);
  });
  // Retarget: the "jump=3 is the smallest fill" edge is retired.
  // A jump of exactly three from a base at checks=1, with checks=2
  // and checks=3 observed, still does not end the tracker — the
  // terminator reads `checks >= base + 3`.
  it('s8GapObserve: a baseline at checks=1 and a snapshot at checks=4 records final with the snapshot\'s figures', () => {
    const sequence = [
      { checks: 1, tip: { height: 100 }, traffic: { proofReads: 7, gossipBytes: 20 } },
      { checks: 2, tip: { height: 103 }, traffic: { proofReads: 7, gossipBytes: 20 } },
      { checks: 2, tip: { height: 104 }, traffic: { proofReads: 7, gossipBytes: 120 } },
      { checks: 4, tip: { height: 110 }, traffic: { proofReads: 7, gossipBytes: 220 } },
    ];
    let st: unknown = null;
    let now = 1_000;
    for (const s of sequence) { st = s8.s8GapObserve(st, s, now); now += 100; }
    expect((st as { final: { tipHeight: number; proofReads: number; checks: number; gossipBytes: number } }).final).toEqual({
      tipHeight: 110,
      proofReads: 7,
      checks: 4,
      gossipBytes: 220,
    });
  });
  // Retarget: the "jump of two does not record a fill" edge is
  // retired with the fill concept. A jump of two is just a tip
  // change: the observer records it in tipHist and final stays null
  // while checks has not passed base + 3.
  it('s8GapObserve: a jump of two is recorded in tipHist and leaves final null while checks has not passed base + 3', () => {
    const sequence = [
      { checks: 1, tip: { height: 100 }, traffic: { proofReads: 7, gossipBytes: 10 } },
      { checks: 2, tip: { height: 102 }, traffic: { proofReads: 7, gossipBytes: 110 } },
    ];
    let st: unknown = null;
    let now = 1_000;
    for (const s of sequence) { st = s8.s8GapObserve(st, s, now); now += 100; }
    expect((st as { final: unknown }).final).toBeNull();
    expect((st as { lastTipHeight: number }).lastTipHeight).toBe(102);
    const tipHist = (st as { tipHist: Array<{ height: number }> }).tipHist;
    expect(tipHist.map((r) => r.height)).toEqual([102]);
  });
  it('s8GapObserve: baseline NOT captured before the first completed check', () => {
    const st = s8.s8GapObserve(null, { checks: 0, tip: { height: 100 }, traffic: { proofReads: 0, gossipBytes: 0 } }, 1_000);
    expect((st as { base: unknown }).base).toBeNull();
  });
  // Retarget: tipHist now carries gossipBytes beside height, atMs,
  // checks and proofReads. The end condition is on `checks` passing
  // base + 3, not on a fill-plus-one-more.
  it('s8GapObserve: tipHist records every tip change after the baseline, carrying height, atMs, checks, proofReads and gossipBytes', () => {
    const sequence = [
      { snap: { checks: 1, tip: { height: 100 }, traffic: { proofReads: 5, gossipBytes: 50 } }, nowMs: 1_000 },
      { snap: { checks: 1, tip: { height: 100 }, traffic: { proofReads: 5, gossipBytes: 50 } }, nowMs: 1_100 },
      { snap: { checks: 2, tip: { height: 103 }, traffic: { proofReads: 5, gossipBytes: 150 } }, nowMs: 1_200 },
      { snap: { checks: 2, tip: { height: 102 }, traffic: { proofReads: 5, gossipBytes: 150 } }, nowMs: 1_300 },
      { snap: { checks: 4, tip: { height: 104 }, traffic: { proofReads: 6, gossipBytes: 250 } }, nowMs: 1_400 },
    ];
    let st: unknown = null;
    for (const r of sequence) st = s8.s8GapObserve(st, r.snap, r.nowMs);
    const tipHist = (st as { tipHist: Array<{ height: number; atMs: number; checks: number; proofReads: number; gossipBytes: number }> }).tipHist;
    expect(tipHist).toEqual([
      { height: 103, atMs: 1_200, checks: 2, proofReads: 5, gossipBytes: 150 },
      { height: 102, atMs: 1_300, checks: 2, proofReads: 5, gossipBytes: 150 },
      { height: 104, atMs: 1_400, checks: 4, proofReads: 6, gossipBytes: 250 },
    ]);
    expect((st as { final: { tipHeight: number; proofReads: number; checks: number; gossipBytes: number } }).final).toEqual({
      tipHeight: 104,
      proofReads: 6,
      checks: 4,
      gossipBytes: 250,
    });
  });
  // MESH_INTERFACE → Acceptance 8 — the expression-builders substitute
  // the honest-id set, the first-contact set and the lagging node's id into
  // the live page's tracker; the substitutions use `JSON.stringify` so
  // a notisId with special characters cannot break the expression. A
  // hex notisId round-trips through `JSON.stringify` as a quoted
  // string.
  it('buildS8NoProofsExpression embeds the honestIds and firstContactIds as JSON arrays', () => {
    const honestIds = ['a'.repeat(64), 'b'.repeat(64), 'c'.repeat(64)];
    const firstContactIds = ['a'.repeat(64), 'b'.repeat(64)];
    const expr = s8.buildS8NoProofsExpression(honestIds, firstContactIds);
    expect(expr).toContain(JSON.stringify(honestIds));
    expect(expr).toContain(JSON.stringify(firstContactIds));
    expect(expr).toContain('__s8NP');
  });
  it('buildS8ForkExpression embeds the laggingId as a JSON string', () => {
    const id = 'c'.repeat(64);
    const expr = s8.buildS8ForkExpression(id);
    expect(expr).toContain(JSON.stringify(id));
    expect(expr).toContain('__s8F');
  });
  it('buildS8GapExpression contains the gap tracker namespace and the observer source', () => {
    const expr = s8.buildS8GapExpression();
    expect(expr).toContain('__s8GAP');
    // The observer is inlined by `.toString()` so a browser-side
    // tracker runs the same transition the Node suite drove.
    expect(expr).toContain('lastTipHeight');
  });
  // MESH_INTERFACE → Acceptance 8 — step 1 and step 4's baseline reads
  // the honest mesh hosts the stage-default config can reach. A host
  // the stage-default never dials — lan1 (browser's own network, s7
  // joins it by hand), every hostile host — is left out, so the base
  // of each tracker is not held forever by an entry that never
  // answers.
  it('honestMeshHosts picks pub/private mesh hosts, excludes lan1 (browser-net) and hostile hosts', () => {
    const topology = {
      hosts: {
        browser: { role: 'browser', parent: 'natC', addr: '10.103.0.11' },
        pub1: { role: 'public', addr: '11.100.0.11', mesh: { role: 'public' } },
        pub2: { role: 'public', addr: '11.100.0.12', mesh: { role: 'public' } },
        priv1: { role: 'private', parent: 'natA', addr: '10.101.0.11', mesh: { role: 'private' } },
        priv2: { role: 'private', parent: 'natB', addr: '10.102.0.11', mesh: { role: 'private' } },
        lan1: { role: 'private', parent: 'natC', addr: '10.103.0.21', mesh: { role: 'private' } },
        'hostile-publisher': { role: 'hostile', addr: '11.100.0.34', mesh: { role: 'public', publisher: true } },
        'hostile-lagging': { role: 'hostile', addr: '11.100.0.33', mesh: { role: 'public' } },
      },
    };
    expect(s8.honestMeshHosts(topology)).toEqual(['pub1', 'pub2', 'priv1', 'priv2']);
  });
  it('honestMeshHosts: a host without a mesh config is left out even if its role is public or private', () => {
    const topology = {
      hosts: {
        browser: { role: 'browser', parent: 'natC', addr: '10.103.0.11' },
        pub1: { role: 'public', addr: '11.100.0.11', mesh: { role: 'public' } },
        'pub-no-mesh': { role: 'public', addr: '11.100.0.13' },
      },
    };
    expect(s8.honestMeshHosts(topology)).toEqual(['pub1']);
  });
  // MESH_INTERFACE → Acceptance 8 — the pure delivery read: given the
  // tracker's clientHist (tip-change records) and the scenario's
  // pub1Hist (first-seen atMs per height), computeDeliveries pairs
  // each pub1 height past the baseline with the client's first atMs
  // at or above it. Three deliveries, each under 1 s, checksMoved
  // false — the shape the step reads when the tracker value is parsed
  // as an array.
  it('computeDeliveries over clientHist (parsed) and pub1Hist arrays answers three deliveries, each under 1 s, checksMoved false', () => {
    const clientHist = [
      { height: 2132, atMs: 1793623452426, checks: 1 },
      { height: 2133, atMs: 1793623453726, checks: 1 },
      { height: 2134, atMs: 1793623456726, checks: 1 },
      { height: 2135, atMs: 1793623458726, checks: 1 },
    ];
    const pub1Hist = [
      { height: 2132, atMs: 1793623452004 },
      { height: 2133, atMs: 1793623453110 },
      { height: 2134, atMs: 1793623456364 },
      { height: 2135, atMs: 1793623458345 },
    ];
    const deliveries = s8.computeDeliveries(clientHist, pub1Hist);
    expect(deliveries).toEqual([
      { height: 2133, delayMs: 616, checksMoved: false },
      { height: 2134, delayMs: 362, checksMoved: false },
      { height: 2135, delayMs: 381, checksMoved: false },
    ]);
    for (const d of deliveries) {
      expect(d.delayMs).toBeLessThan(1_000);
      expect(d.checksMoved).toBe(false);
    }
  });
  it('computeDeliveries over a string clientHist answers an empty list (the shape `clientHist` carries on the wire)', () => {
    // `clientHist` crosses as a JSON string — `cdp.mjs`'s stdout is
    // `JSON.stringify(result)` where the expression's `result` is
    // itself the `JSON.stringify(...)` of the tracker. One
    // `JSON.parse` leaves a string; the step parses it to an array
    // before calling `computeDeliveries`.
    const clientHistString = '[{"height":2132,"atMs":1793623452426,"checks":1},{"height":2133,"atMs":1793623453726,"checks":1}]';
    const pub1Hist = [{ height: 2132, atMs: 1793623452004 }, { height: 2133, atMs: 1793623453110 }];
    expect(s8.computeDeliveries(clientHistString, pub1Hist)).toEqual([]);
  });
  it('computeDeliveries over a non-array pub1Hist answers an empty list', () => {
    const clientHist = [{ height: 2132, atMs: 1793623452426, checks: 1 }];
    expect(s8.computeDeliveries(clientHist, 'not-an-array')).toEqual([]);
    expect(s8.computeDeliveries(clientHist, null)).toEqual([]);
  });

  // MESH_INTERFACE → Acceptance 8 — one delivery per client tip
  // change past the baseline: each new client height is paired with
  // pub1's first record at or above it, so a pub1 height the poll's
  // 250 ms cadence misses does not drop the client's own change. The
  // three client changes below land as three deliveries, each within
  // the 5 s bound and with `checksMoved` false, when pub1 records
  // only two of three adjacent heights (921 and 923, not 922, 2 s
  // apart).
  it('computeDeliveries over a clientHist and a pub1Hist missing one height answers one delivery per client change past baseline', () => {
    const clientHist = [
      { height: 920, atMs: 1793631574361, checks: 1 },
      { height: 921, atMs: 1793631579468, checks: 1 },
      { height: 922, atMs: 1793631582561, checks: 1 },
      { height: 923, atMs: 1793631582661, checks: 1 },
    ];
    const pub1Hist = [
      { height: 920, atMs: 1793631574011 },
      { height: 921, atMs: 1793631579690 },
      { height: 923, atMs: 1793631582672 },
    ];
    const deliveries = s8.computeDeliveries(clientHist, pub1Hist);
    expect(deliveries).toEqual([
      { height: 921, delayMs: -222, checksMoved: false },
      { height: 922, delayMs: -111, checksMoved: false },
      { height: 923, delayMs: -11, checksMoved: false },
    ]);
    for (const d of deliveries) {
      expect(d.delayMs).toBeLessThanOrEqual(5_000);
      expect(d.checksMoved).toBe(false);
    }
  });

  // MESH_INTERFACE → Acceptance 8 — `checksMoved === true` when the
  // client's `checks` advanced between pub1's atMs for the delivery's
  // height (or the first pub1 record at or above it) and the client's
  // own tip-change atMs. A check that ran mid-window carried the block
  // by proof, not gossip; `verdictS8Gossip` reads this field.
  it('computeDeliveries marks checksMoved true when a check ran between pub1\'s atMs and the client\'s tip change', () => {
    const clientHist = [
      { height: 100, atMs: 1_000, checks: 5 },
      { height: 101, atMs: 2_000, checks: 6 }, // pub1 saw 101 at 1_500; checks went 5 → 6
    ];
    const pub1Hist = [{ height: 101, atMs: 1_500 }];
    const deliveries = s8.computeDeliveries(clientHist, pub1Hist);
    expect(deliveries).toEqual([
      { height: 101, delayMs: 500, checksMoved: true },
    ]);
  });

  // MESH_INTERFACE → Acceptance 8 — the step reads the FIRST three
  // deliveries past the baseline. A fourth client change does not
  // enter the verdict's read; `verdictS8Gossip` keyed on
  // `deliveries.length === 3`.
  it('computeDeliveries caps at three deliveries', () => {
    const clientHist = [
      { height: 10, atMs: 0, checks: 0 },
      { height: 11, atMs: 100, checks: 0 },
      { height: 12, atMs: 200, checks: 0 },
      { height: 13, atMs: 300, checks: 0 },
      { height: 14, atMs: 400, checks: 0 },
    ];
    const pub1Hist = [
      { height: 11, atMs: 50 },
      { height: 12, atMs: 150 },
      { height: 13, atMs: 250 },
      { height: 14, atMs: 350 },
    ];
    const deliveries = s8.computeDeliveries(clientHist, pub1Hist);
    expect(deliveries.length).toBe(3);
    expect(deliveries.map((d) => d.height)).toEqual([11, 12, 13]);
  });
});

// MESH_INTERFACE → Acceptance 8 — `cdp.mjs poll`'s stdout is
// `JSON.stringify(result)` where `result` is itself the expression's
// `JSON.stringify(window.__s8GAP)`: one JSON.parse unwraps the
// stdout to a JSON STRING of the inner payload, a second parse reads
// it as an object. `parseTrackerValue` is the shared parser the
// steps call; a single parse leaves a string and reading its fields
// throws. The case below pins a double-encoded payload against the
// shared parser.
describe("s8 — parseTrackerValue reads cdp.mjs' double-encoded stdout", () => {
  it('parses a double-encoded tracker value as the inner object', () => {
    const inner = {
      base: { tipHeight: 100, proofReads: 1, checks: 1, gossipBytes: 50 },
      lastTipHeight: 103,
      tipHist: [{ height: 103, atMs: 1_200, checks: 2, proofReads: 1, gossipBytes: 150 }],
      final: { tipHeight: 103, proofReads: 1, checks: 4, gossipBytes: 250 },
    };
    const stdout = JSON.stringify(JSON.stringify(inner));
    const r = s8.parseTrackerValue(stdout);
    expect(r).toEqual(inner);
    // The run's throw: a single JSON.parse of the double-encoded
    // stdout returns a string; dereferencing `.base.proofReads` throws
    // the "undefined" message the saved run holds.
    const once = JSON.parse(stdout);
    expect(typeof once).toBe('string');
    expect(() => once.base.proofReads).toThrow(/Cannot read properties of undefined/);
    // Confirming the shape of the thrown message so a reader of the
    // saved run finds the match the test asserts.
    try { void (once as any).base.proofReads; }
    catch (err) {
      expect((err as Error).message).toContain("reading 'proofReads'");
    }
  });

  it('parses a once-encoded tracker value as the inner object (idempotent)', () => {
    // The scenario's cdpPoll helper does one parse before resolving;
    // the shared parser is safe to call on both an already-parsed
    // object and a once-encoded string.
    const inner = { base: null, final: null };
    const r1 = s8.parseTrackerValue(JSON.stringify(inner));
    expect(r1).toEqual(inner);
  });

  it('answers null on a non-string input', () => {
    expect(s8.parseTrackerValue(null)).toBeNull();
    expect(s8.parseTrackerValue(42 as any)).toBeNull();
    expect(s8.parseTrackerValue({} as any)).toBeNull();
  });
});

describe('s9 (through one node)', () => {
  const TOPO_S9 = {
    network: 'devnet',
    hosts: {
      browser: { role: 'browser', nat: 'endpoint-independent', parent: 'natC', addr: '10.103.0.11' },
      pub1: {
        role: 'public', nat: 'none', addr: '11.100.0.11',
        mesh: { role: 'public', webrtcPort: 4001, tcpPort: 4002 },
        node: { httpPort: 3100, p2pPort: 9100, role: 'miner' },
      },
      pub2: {
        role: 'public', nat: 'none', addr: '11.100.0.12',
        mesh: { role: 'public', webrtcPort: 4001, tcpPort: 4002 },
        node: { httpPort: 3100, p2pPort: 9100, role: 'server' },
      },
      'hostile-malformed': {
        role: 'hostile', nat: 'none', addr: '11.100.0.31',
        mesh: { role: 'public', webrtcPort: 4001, tcpPort: 4002 },
        node: { httpPort: 3100, p2pPort: 9100, role: 'server' },
      },
      lan1: {
        role: 'private', nat: 'endpoint-independent', parent: 'natC', addr: '10.103.0.21',
        mesh: { role: 'private', webrtcPort: 4001, tcpPort: 4002 },
        node: { httpPort: 3100, p2pPort: 9100, role: 'miner' },
      },
      'lan1-peer': {
        role: 'private', nat: 'endpoint-independent', parent: 'natC', addr: '10.103.0.22',
        mesh: { role: 'private', webrtcPort: 4001, tcpPort: 4002 },
        node: { httpPort: 3100, p2pPort: 9100, role: 'server' },
      },
    },
  };

  it('describe() lists four steps: direct paths, through-one, probe, cut', () => {
    const names = s9.describe();
    expect(names.length).toBe(4);
    expect(names[0]).toMatch(/direct paths/);
    expect(names[1]).toMatch(/pub2 reads fips through pub1/);
    expect(names[2]).toMatch(/probe/);
    expect(names[3]).toMatch(/cut/);
  });

  it('run({dryRun:true}) returns four skipped steps and records the drop + cut faults', async () => {
    const r = await s9.run({ dryRun: true, topology: TOPO_S9 });
    expect(r.scenario).toBe('s9');
    expect(r.steps.length).toBe(4);
    for (const step of r.steps) {
      expect(step.verdict, step.name).toBe('skipped');
    }
    // One add-table per firewall + chain + per-host drops + its
    // delete-table — two tables, each with its removal.
    const adds = r.faults.filter((f: string) => / nft add /.test(f) && !f.includes('[fault:remove'));
    const dels = r.faults.filter((f: string) => /\[fault:remove/.test(f) && / nft delete table /.test(f));
    expect(adds.length, 'drop table + chain + per-host drops + cut table + chain + three drops')
      .toBeGreaterThanOrEqual(8);
    expect(dels.length, 'one delete per table — the drop and the cut').toBe(2);
    // The probe window pauses miner-steady and resumes it.
    expect(r.faults.some((f: string) => f.includes('miner-steady-pause') && f.includes('STOP')),
      'STOP record present').toBe(true);
    expect(r.faults.some((f: string) => f.includes('miner-steady-pause') && f.includes('CONT')),
      'CONT record present').toBe(true);
  });

  // MESH_INTERFACE → FIPS → "A node announces its FIPS address" — the
  // stage default lists each public node's WebRTC-direct and secure
  // WebSocket addresses alone, so scenarios 1-8 assert what a node
  // with no FIPS address does. s9 is the one scenario that appends
  // each first-contact node's FIPS address through `withFipsAddresses`,
  // written via `writeConfigVariant` so the drop table in step 2
  // leaves FIPS the one path to pub2. The dry-run records that intent.
  it('run({dryRun:true}) records the FIPS variant it would write through writeConfigVariant', async () => {
    const r = await s9.run({ dryRun: true, topology: TOPO_S9 });
    expect(r.faults.some((f: string) =>
      f.includes('config:s9:write-variant')
      && f.includes('writeConfigVariant')
      && f.includes('withFipsAddresses')
    ), 'FIPS variant write record present').toBe(true);
  });

  // MESH_INTERFACE → Acceptance 9 — the drop table drops every mesh
  // host but the access host. A drop on 11.100.x addresses alone
  // would leave lan1 and lan1-peer reachable through natC's inside
  // bridge with the browser (they both live under 10.103.0.x), so
  // their own addresses are in the table.
  it('s9ThroughOneNodeArgs with pub1 the access host drops every other mesh host, lan1 and lan1-peer included', () => {
    const a = s9.s9ThroughOneNodeArgs(TOPO_S9, 'pub1');
    for (const argv of [a.addTable, a.addChain, a.deleteTable]) {
      expect(argv.slice(0, 5)).toEqual(['sudo', 'ip', 'netns', 'exec', 'notismesh-browser']);
    }
    const names = a.drops.map((d) => d.name).sort();
    expect(names).toEqual(['hostile-malformed', 'lan1', 'lan1-peer', 'pub2']);
    const line = a.drops.map((d) => d.argv.join(' ')).join('\n');
    expect(line).toMatch(/ip daddr 11\.100\.0\.12 drop/);
    expect(line).toMatch(/ip daddr 11\.100\.0\.31 drop/);
    expect(line).toMatch(/ip daddr 10\.103\.0\.21 drop/);
    expect(line).toMatch(/ip daddr 10\.103\.0\.22 drop/);
    // pub1 is NOT dropped — it is the access host.
    expect(line).not.toContain('11.100.0.11');
    expect(a.deleteTable.join(' ')).toContain('nft delete table ip s9_drop');
  });

  it('s9ThroughOneNodeArgs refuses an empty accessHost', () => {
    expect(() => s9.s9ThroughOneNodeArgs(TOPO_S9, '')).toThrow(/accessHost/);
  });

  // MESH_INTERFACE → Acceptance 9 — the cut drops ALL inbound UDP on
  // pub2's own namespace (the all-UDP rule covers the stranger-
  // forwarded path too, which the public FIPS mesh carries on a
  // flow whose port is not WebRTC-direct's) plus the mesh and node
  // TCP ports (nftables' default input hook has no `ct state
  // established accept`, so an existing flow's packets drop too).
  it('s9CutArgs for pub2 builds a table + input chain + an all-UDP drop beside the WebRTC and mesh and node port drops', () => {
    const c = s9.s9CutArgs(TOPO_S9, 'pub2');
    for (const argv of [c.addTable, c.addChain, c.dropWebrtc, c.dropMeshTcp, c.dropNotisTcp, c.dropAllUdp, c.deleteTable]) {
      expect(argv.slice(0, 5)).toEqual(['sudo', 'ip', 'netns', 'exec', 'notismesh-pub2']);
    }
    expect(c.dropWebrtc.join(' ')).toContain('udp dport 4001 drop');
    expect(c.dropMeshTcp.join(' ')).toContain('tcp dport 4002 drop');
    expect(c.dropNotisTcp.join(' ')).toContain('tcp dport 9100 drop');
    // MESH_INTERFACE → Acceptance → "Through a stranger" — the all-UDP
    // drop rule names no port, so the stranger-forwarded UDP on pub2's
    // ephemeral port is dropped beside WebRTC-direct's own port.
    expect(c.dropAllUdp.join(' ')).toContain('udp drop');
    expect(c.dropAllUdp.join(' ')).not.toContain('dport');
    expect(c.deleteTable.join(' ')).toContain('nft delete table ip s9_cut');
  });

  it('s9CutArgs refuses a non-mesh host', () => {
    expect(() => s9.s9CutArgs(TOPO_S9, 'browser')).toThrow(/mesh host/);
  });
});

// MESH_INTERFACE → Acceptance — every nft rule the scenarios would
// apply passes `nft -c -f` under unshare -rn (see the top-level case
// in stage-run.test.ts). s9's argvs ride that same gate; the pure
// check below pins s9's own rulesets to the stage's syntax.
describe("s9 — the nft argvs pass nft -c under unshare -rn", () => {
  it('s9ThroughOneNodeArgs + s9CutArgs builds rules nft -c accepts', () => {
    const { spawnSync } = require('node:child_process');
    const { mkdtempSync, writeFileSync, rmSync } = require('node:fs');
    const { tmpdir } = require('node:os');
    const path = require('node:path');
    const preflight = spawnSync('unshare', ['-rn', 'true'], { encoding: 'utf8', timeout: 5_000 });
    if (preflight.status !== 0) {
      process.stdout.write('[skip] s9 nft case: unshare -rn is not available\n');
      expect(true).toBe(true);
      return;
    }
    const topology = {
      hosts: {
        browser: { role: 'browser', parent: 'natC', addr: '10.103.0.11' },
        pub1: {
          role: 'public', addr: '11.100.0.11',
          mesh: { role: 'public', webrtcPort: 4001, tcpPort: 4002 },
          node: { httpPort: 3100, p2pPort: 9100, role: 'miner' },
        },
        pub2: {
          role: 'public', addr: '11.100.0.12',
          mesh: { role: 'public', webrtcPort: 4001, tcpPort: 4002 },
          node: { httpPort: 3100, p2pPort: 9100, role: 'server' },
        },
      },
    };
    const drop = s9.s9ThroughOneNodeArgs(topology, 'pub1');
    const cut = s9.s9CutArgs(topology, 'pub2');
    // `nft -c -f` reads a ruleset file where each line is an nft
    // command WITHOUT the leading `nft` word; the stage's own argv
    // starts with `sudo ip netns exec <ns> nft`, so the file-form
    // drops those six words.
    const stripToRule = (argv: string[]): string => argv.slice(6).join(' ');
    const dropRules = [drop.addTable, drop.addChain, ...drop.drops.map((d) => d.argv)].map(stripToRule).join('\n') + '\n';
    const cutRules = [cut.addTable, cut.addChain, cut.dropWebrtc, cut.dropMeshTcp, cut.dropNotisTcp].map(stripToRule).join('\n') + '\n';
    const dir = mkdtempSync(path.join(tmpdir(), 's9-nft-'));
    try {
      const dropFile = path.join(dir, 's9-drop.nft');
      const cutFile = path.join(dir, 's9-cut.nft');
      writeFileSync(dropFile, dropRules);
      writeFileSync(cutFile, cutRules);
      for (const file of [dropFile, cutFile]) {
        const r = spawnSync('unshare', ['-rn', 'nft', '-c', '-f', file], { encoding: 'utf8', timeout: 10_000 });
        if (r.status !== 0) {
          throw new Error(`nft -c refused ${file}: ${(r.stderr || r.stdout || '').trim()}`);
        }
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('s10 (through a stranger)', () => {
  const TOPO_S10 = {
    network: 'devnet',
    hosts: {
      browser: { role: 'browser', nat: 'endpoint-independent', parent: 'natC', addr: '10.103.0.11' },
      pub1: {
        role: 'public', nat: 'none', addr: '11.100.0.11',
        mesh: { role: 'public', webrtcPort: 4001, tcpPort: 4002 },
        node: { httpPort: 3100, p2pPort: 9100, role: 'miner' },
      },
      pub2: {
        role: 'public', nat: 'none', addr: '11.100.0.12',
        mesh: { role: 'public', webrtcPort: 4001, tcpPort: 4002 },
        node: { httpPort: 3100, p2pPort: 9100, role: 'server' },
      },
      'hostile-malformed': {
        role: 'hostile', nat: 'none', addr: '11.100.0.31',
        mesh: { role: 'public', webrtcPort: 4001, tcpPort: 4002 },
        node: { httpPort: 3100, p2pPort: 9100, role: 'server' },
      },
      lan1: {
        role: 'private', nat: 'endpoint-independent', parent: 'natC', addr: '10.103.0.21',
        mesh: { role: 'private', webrtcPort: 4001, tcpPort: 4002 },
        node: { httpPort: 3100, p2pPort: 9100, role: 'miner' },
      },
      stranger: {
        role: 'stranger', nat: 'none', addr: '11.100.0.37',
        fips: { udpPort: 2121 },
      },
    },
  };

  it('describe() lists four steps: stranger peers, the split, through, probes', () => {
    const names = s10.describe();
    expect(names.length).toBe(4);
    expect(names[0]).toMatch(/stranger lists pub1 and pub2/);
    expect(names[1]).toMatch(/pub2 reaches no Notis host/);
    expect(names[2]).toMatch(/pub2 reads fips through pub1/);
    expect(names[3]).toMatch(/forwarded count rose/);
  });

  it('run({dryRun:true}) returns four skipped steps and records the pub2 split and browser drop faults', async () => {
    const r = await s10.run({ dryRun: true, topology: TOPO_S10 });
    expect(r.scenario).toBe('s10');
    expect(r.steps.length).toBe(4);
    for (const step of r.steps) {
      expect(step.verdict, step.name).toBe('skipped');
    }
    // Two nft tables added: pub2's split, browser's drop; two
    // deleted. pub1's namespace gets no fault.
    const addTables = r.faults.filter((f: string) => / nft add table ip s10_(split|drop)/.test(f));
    const delTables = r.faults.filter((f: string) => / nft delete table ip s10_(split|drop)/.test(f));
    expect(addTables.length, 'two tables added: pub2-split, browser-drop').toBe(2);
    expect(delTables.length, 'two tables removed').toBe(2);
    // pub1's namespace has no s10 fault at all.
    const pub1Faults = r.faults.filter((f: string) => / notismesh-pub1 nft /.test(f));
    expect(pub1Faults, `no fault in notismesh-pub1: ${pub1Faults.join('\n')}`).toEqual([]);
    // The probe window pauses miner-steady and resumes it.
    expect(r.faults.some((f: string) => f.includes('miner-steady-pause') && f.includes('STOP')),
      'STOP record present').toBe(true);
    expect(r.faults.some((f: string) => f.includes('miner-steady-pause') && f.includes('CONT')),
      'CONT record present').toBe(true);
  });

  // MESH_INTERFACE → FIPS → "A node announces its FIPS address" — the
  // stage default lists each public node's WebRTC-direct and secure
  // WebSocket addresses alone; s10 appends each first-contact node's
  // FIPS address through `withFipsAddresses`, written via
  // `writeConfigVariant`, so the browser drop in step 3 leaves FIPS
  // the one path to pub2. The dry-run records that intent.
  it('run({dryRun:true}) records the FIPS variant it would write through writeConfigVariant', async () => {
    const r = await s10.run({ dryRun: true, topology: TOPO_S10 });
    expect(r.faults.some((f: string) =>
      f.includes('config:s10:write-variant')
      && f.includes('writeConfigVariant')
      && f.includes('withFipsAddresses')
    ), 'FIPS variant write record present').toBe(true);
  });

  // MESH_INTERFACE → Acceptance → "Through a stranger" — the split
  // isolates pub2 to the stranger: its namespace gets two chains at
  // policy drop plus accepts for loopback and stranger traffic. pub1's
  // namespace gets nothing (the stage left as-is reaches pub2 only
  // through the stranger's FIPS forwarding).
  it('s10SplitArgs for pub2 + stranger builds one table in pub2\'s namespace alone, accepting lo and stranger', () => {
    const s = s10.s10SplitArgs(TOPO_S10, 'pub2', 'stranger');
    for (const argv of [s.addTable, s.addChainIn, s.addChainOut, s.acceptLoIn, s.acceptLoOut, s.acceptStrangerIn, s.acceptStrangerOut, s.deleteTable]) {
      expect(argv.slice(0, 5)).toEqual(['sudo', 'ip', 'netns', 'exec', 'notismesh-pub2']);
    }
    expect(s.addTable.join(' ')).toContain('nft add table ip s10_split');
    expect(s.addChainIn.join(' ')).toContain('hook input');
    expect(s.addChainIn.join(' ')).toContain('policy drop');
    expect(s.addChainOut.join(' ')).toContain('hook output');
    expect(s.addChainOut.join(' ')).toContain('policy drop');
    // Loopback accepts let the direct reads s10 makes inside pub2's
    // namespace answer (the kernel routes `127.0.0.1` via `lo`).
    expect(s.acceptLoIn.join(' ')).toContain('iifname lo accept');
    expect(s.acceptLoOut.join(' ')).toContain('oifname lo accept');
    // The stranger's addr is explicitly accepted in and out — the one
    // UDP flow the split leaves open.
    expect(s.acceptStrangerIn.join(' ')).toContain('ip saddr 11.100.0.37 accept');
    expect(s.acceptStrangerOut.join(' ')).toContain('ip daddr 11.100.0.37 accept');
    expect(s.deleteTable.join(' ')).toContain('nft delete table ip s10_split');
    // No rule names pub1's addr — pub1's namespace gets no nft from
    // s10; whatever pub1 reaches reaches it as before.
    const whole = [
      ...s.acceptLoIn, ...s.acceptLoOut,
      ...s.acceptStrangerIn, ...s.acceptStrangerOut,
    ].join(' ');
    expect(whole).not.toContain('11.100.0.11');
  });

  it('s10SplitArgs refuses an empty isolatedHost', () => {
    expect(() => s10.s10SplitArgs(TOPO_S10, '', 'stranger')).toThrow(/isolatedHost/);
  });
  it('s10SplitArgs refuses a strangerHost not in the topology', () => {
    expect(() => s10.s10SplitArgs(TOPO_S10, 'pub2', 'nowhere')).toThrow(/addr/);
  });
  it('s10SplitArgs refuses an isolatedHost with no mesh entry', () => {
    expect(() => s10.s10SplitArgs(TOPO_S10, 'stranger', 'stranger')).toThrow(/mesh/);
  });

  it('s10BrowserDropArgs with pub1 the access host drops every other mesh host, lan1 included, stranger not', () => {
    const a = s10.s10BrowserDropArgs(TOPO_S10, 'pub1');
    for (const argv of [a.addTable, a.addChain, a.deleteTable]) {
      expect(argv.slice(0, 5)).toEqual(['sudo', 'ip', 'netns', 'exec', 'notismesh-browser']);
    }
    const names = a.drops.map((d) => d.name).sort();
    expect(names).toEqual(['hostile-malformed', 'lan1', 'pub2']);
    const line = a.drops.map((d) => d.argv.join(' ')).join('\n');
    expect(line).toMatch(/ip daddr 11\.100\.0\.12 drop/);
    expect(line).toMatch(/ip daddr 11\.100\.0\.31 drop/);
    expect(line).toMatch(/ip daddr 10\.103\.0\.21 drop/);
    // pub1 is NOT dropped — it is the access host.
    expect(line).not.toContain('11.100.0.11');
    // The stranger is not a mesh host (no `mesh` entry), so it is not
    // in the drop table at all. Its UDP link to pub1 is what carries
    // scenario 10's FIPS path.
    expect(line).not.toContain('11.100.0.37');
    expect(a.deleteTable.join(' ')).toContain('nft delete table ip s10_drop');
  });

  it('s10BrowserDropArgs refuses an empty accessHost', () => {
    expect(() => s10.s10BrowserDropArgs(TOPO_S10, '')).toThrow(/accessHost/);
  });
});

// MESH_INTERFACE → Acceptance → "Through a stranger" — the two parsers
// the scenario feeds verdict measurements from: `fipsctl show peers`
// stdout → the array of npubs it holds, and a parsed `/mesh/identity`
// answer → the Notis node's own npub, read from its `/fips/<npub>/p2p/
// <peer id>` entry in `multiaddrs`. The cases below feed each the real
// bytes the v0.5.3 release of `jmcorgan/fips` answers (trimmed) and
// the shape `packages/node/src/routes/mesh-identity.ts` builds.
describe('s10 — fipsctl show peers → npubs', () => {
  // Captured on 2026-11-27 from the v0.5.3 release running on loopback
  // with one peer connected: the outer shape is `{"peers":[{...}]}` and
  // the peer entry carries `"npub": "npub1..."` as its own top-level
  // field. The capture is trimmed to the fields a reader expects (the
  // parser reads `npub` alone).
  const REAL_PEERS_ONE = JSON.stringify({
    peers: [
      {
        npub: 'npub1jd9sa2ng26n7ap0nxay8udunnmqc4mhpm5ag69p227s88445xyrq3alac7',
        display_name: 'npub1jd9s...lac7',
        direction: 'inbound',
        connectivity: 'connected',
        transport_type: 'udp',
        transport_addr: '127.0.0.1:2122',
        stats: { bytes_recv: 1664, bytes_sent: 1632, packets_recv: 6, packets_sent: 6 },
      },
    ],
  }, null, 2);
  const REAL_PEERS_NONE = JSON.stringify({ peers: [] }, null, 2);

  it('parses one connected peer\'s npub from the real v0.5.3 answer', () => {
    expect(s10.parseStrangerPeerNpubs(REAL_PEERS_ONE))
      .toEqual(['npub1jd9sa2ng26n7ap0nxay8udunnmqc4mhpm5ag69p227s88445xyrq3alac7']);
  });
  it('an empty peers array answers an empty list', () => {
    expect(s10.parseStrangerPeerNpubs(REAL_PEERS_NONE)).toEqual([]);
  });
  // The parser accepts a Buffer too — `execIn` answers one, and the
  // scenario hands it straight through without a `toString` of its own.
  it('accepts a Buffer in place of a string', () => {
    expect(s10.parseStrangerPeerNpubs(Buffer.from(REAL_PEERS_ONE, 'utf8'))).toHaveLength(1);
  });
  it('a two-peer answer answers both npubs in order', () => {
    const two = JSON.stringify({
      peers: [
        { npub: 'npub1q9dsvnhv82atxp03ykxq437qf9pa6wu9v7pjkznzsfwkse88zfyqtyxjv3', transport_type: 'udp' },
        { npub: 'npub1jd9sa2ng26n7ap0nxay8udunnmqc4mhpm5ag69p227s88445xyrq3alac7', transport_type: 'udp' },
      ],
    });
    expect(s10.parseStrangerPeerNpubs(two)).toEqual([
      'npub1q9dsvnhv82atxp03ykxq437qf9pa6wu9v7pjkznzsfwkse88zfyqtyxjv3',
      'npub1jd9sa2ng26n7ap0nxay8udunnmqc4mhpm5ag69p227s88445xyrq3alac7',
    ]);
  });
  it('a malformed JSON answers an empty list rather than throwing', () => {
    expect(s10.parseStrangerPeerNpubs('not json')).toEqual([]);
  });
  // MESH_INTERFACE → Acceptance → "Through a stranger" — the earlier
  // defect in s10 read a `fipsNpub` field from `/mesh/identity` that
  // the route source does not answer. The symmetric defect here would
  // be reading a differently-named field from `fipsctl show peers`; a
  // peer entry with an npub at a different key is dropped, not read.
  it('a peer entry with an npub at another key is dropped', () => {
    expect(s10.parseStrangerPeerNpubs(JSON.stringify({ peers: [{ display_name: 'npub1foo' }] }))).toEqual([]);
  });
});

describe('s10 — /mesh/identity → the Notis node\'s FIPS npub', () => {
  // NODE_INTERFACE → Mesh identity — the route answers
  // `{ notisId, peerId, multiaddrs, localAddrs }`; the FIPS npub rides
  // among `multiaddrs` as `/fips/<npub>/p2p/<peer id>`. The fixture
  // below is a Notis mesh identity whose multiaddrs list carries the
  // shape net announces when `FIPS_PUBLIC=on`.
  const NPUB = 'npub1q9dsvnhv82atxp03ykxq437qf9pa6wu9v7pjkznzsfwkse88zfyqtyxjv3';
  const PEER_ID = '12D3KooWCnwwicBE8ujqkyzjbT4xPyFqggDxJdeNVcBehtt3AHiA';
  const NOTIS_ID = 'a'.repeat(64);
  const REAL_IDENTITY = {
    notisId: NOTIS_ID,
    peerId: PEER_ID,
    multiaddrs: [
      `/ip4/11.100.0.11/tcp/4002/p2p/${PEER_ID}`,
      `/ip4/11.100.0.11/udp/4001/webrtc-direct/certhash/uEiAE_EXAMPLE_CERTHASH_BYTES______________________/p2p/${PEER_ID}`,
      `/fips/${NPUB}/p2p/${PEER_ID}`,
    ],
    localAddrs: [`/ip4/11.100.0.11/tcp/4002/p2p/${PEER_ID}`],
  };

  it('reads the npub from the /fips/<npub>/p2p/<peer id> entry', () => {
    expect(s10.extractNotisNpubFromMeshIdentity(REAL_IDENTITY)).toBe(NPUB);
  });
  it('answers null when no multiaddr begins /fips/', () => {
    const noFips = { ...REAL_IDENTITY, multiaddrs: REAL_IDENTITY.multiaddrs.filter((a) => !a.startsWith('/fips/')) };
    expect(s10.extractNotisNpubFromMeshIdentity(noFips)).toBeNull();
  });
  // MESH_INTERFACE → FIPS → "A private node's relay addresses ride IP"
  // — a `/fips/.../p2p-circuit/...` address is refused; the parser
  // skips it so a private node's relay-ride entry does not land as
  // the node's own FIPS npub.
  it('skips a /fips/.../p2p-circuit/... entry', () => {
    const circuit = { ...REAL_IDENTITY, multiaddrs: [`/fips/${NPUB}/p2p-circuit/p2p/${PEER_ID}`] };
    expect(s10.extractNotisNpubFromMeshIdentity(circuit)).toBeNull();
  });
  it('null identity answers null', () => {
    expect(s10.extractNotisNpubFromMeshIdentity(null)).toBeNull();
  });
  it('missing multiaddrs answers null', () => {
    expect(s10.extractNotisNpubFromMeshIdentity({ notisId: NOTIS_ID })).toBeNull();
  });
  it('ignores an entry whose segment-2 does not begin npub1', () => {
    const bad = { ...REAL_IDENTITY, multiaddrs: [`/fips/not_an_npub/p2p/${PEER_ID}`] };
    expect(s10.extractNotisNpubFromMeshIdentity(bad)).toBeNull();
  });
});

// MESH_INTERFACE → Acceptance — every nft rule the scenarios would apply
// passes `nft -c -f` under unshare -rn. s10's argvs ride that gate; the
// pure check below pins s10's own rulesets to the stage's syntax.
describe("s10 — the nft argvs pass nft -c under unshare -rn", () => {
  it('s10SplitArgs + s10BrowserDropArgs builds rules nft -c accepts', () => {
    const { spawnSync } = require('node:child_process');
    const { mkdtempSync, writeFileSync, rmSync } = require('node:fs');
    const { tmpdir } = require('node:os');
    const path = require('node:path');
    const preflight = spawnSync('unshare', ['-rn', 'true'], { encoding: 'utf8', timeout: 5_000 });
    if (preflight.status !== 0) {
      process.stdout.write('[skip] s10 nft case: unshare -rn is not available\n');
      expect(true).toBe(true);
      return;
    }
    const topology = {
      hosts: {
        browser: { role: 'browser', parent: 'natC', addr: '10.103.0.11' },
        pub1: {
          role: 'public', addr: '11.100.0.11',
          mesh: { role: 'public', webrtcPort: 4001, tcpPort: 4002 },
          node: { httpPort: 3100, p2pPort: 9100, role: 'miner' },
        },
        pub2: {
          role: 'public', addr: '11.100.0.12',
          mesh: { role: 'public', webrtcPort: 4001, tcpPort: 4002 },
          node: { httpPort: 3100, p2pPort: 9100, role: 'server' },
        },
        stranger: {
          role: 'stranger', addr: '11.100.0.37',
          fips: { udpPort: 2121 },
        },
      },
    };
    const split = s10.s10SplitArgs(topology, 'pub2', 'stranger');
    const drop = s10.s10BrowserDropArgs(topology, 'pub1');
    const stripToRule = (argv: string[]): string => argv.slice(6).join(' ');
    const splitRules = [
      split.addTable, split.addChainIn, split.addChainOut,
      split.acceptLoIn, split.acceptLoOut,
      split.acceptStrangerIn, split.acceptStrangerOut,
    ].map(stripToRule).join('\n') + '\n';
    const dropRules = [drop.addTable, drop.addChain, ...drop.drops.map((d) => d.argv)].map(stripToRule).join('\n') + '\n';
    const dir = mkdtempSync(path.join(tmpdir(), 's10-nft-'));
    try {
      const splitFile = path.join(dir, 's10-pub2-split.nft');
      const dropFile = path.join(dir, 's10-browser-drop.nft');
      writeFileSync(splitFile, splitRules);
      writeFileSync(dropFile, dropRules);
      for (const file of [splitFile, dropFile]) {
        const r = spawnSync('unshare', ['-rn', 'nft', '-c', '-f', file], { encoding: 'utf8', timeout: 10_000 });
        if (r.status !== 0) {
          throw new Error(`nft -c refused ${file}: ${(r.stderr || r.stdout || '').trim()}`);
        }
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// MESH_INTERFACE → Acceptance → "Through a gateway" — the three pure
// helpers scenario 11 feeds its measurements from: the pool test of an
// address, the client's first-contact multiaddr from an identity and a
// DNS answer, and the `socat` PID picked from a process list.
describe('s11 — addressInPool (the gateway\'s pool test)', () => {
  const POOL = 'fd01::/112';
  it('an address inside fd01::/112 answers true', () => {
    expect(s11.addressInPool('fd01::a0e2', POOL)).toBe(true);
  });
  it('an address outside fd01::/112 answers false', () => {
    expect(s11.addressInPool('fd02::1', POOL)).toBe(false);
  });
  it('fd01::0 — the low end of the pool — answers true', () => {
    expect(s11.addressInPool('fd01::', POOL)).toBe(true);
  });
  it('an address that falls outside the 112-bit prefix answers false', () => {
    // POOL = fd01::/112: its prefix is fd01:0000:0000:0000:0000:0000:0000::,
    // i.e. the first 14 bytes are zero past fd:01. An address whose 3rd
    // group is non-zero differs in the first 48 bits and so lands outside.
    expect(s11.addressInPool('fd01:ffff:ffff::', POOL)).toBe(false);
  });
  it('a malformed address answers false, not a throw', () => {
    expect(s11.addressInPool('not an address', POOL)).toBe(false);
  });
  it('a malformed pool answers false, not a throw', () => {
    expect(s11.addressInPool('fd01::1', 'not a pool')).toBe(false);
  });
  it('a pool with no / answers false', () => {
    expect(s11.addressInPool('fd01::1', 'fd01::')).toBe(false);
  });
  it('a pool with a prefix out of range answers false', () => {
    expect(s11.addressInPool('fd01::1', 'fd01::/129')).toBe(false);
  });
});

describe('s11 — firstContactMultiaddrFromIdentity', () => {
  // MESH_INTERFACE → FIPS → "The node listens for WebRTC-direct at its
  // mesh address and announces it nowhere" — the dialled multiaddr
  // carries the pool address the gateway's DNS answered,
  // `@dagsocial/net`'s `FIPS_IPV6_WEBRTC_PORT`, the certhash from pub1's
  // own WebRTC-direct address, and pub1's peer id. The function reads
  // the port from net; the caller passes identity and the pool answer.
  const PEER_ID = '12D3KooWCnwwicBE8ujqkyzjbT4xPyFqggDxJdeNVcBehtt3AHiA';
  const CERTHASH = 'uEiAE_EXAMPLE_CERTHASH_BYTES______________________';
  const IDENTITY = {
    notisId: 'a'.repeat(64),
    peerId: PEER_ID,
    multiaddrs: [
      `/ip4/11.100.0.11/tcp/4002/p2p/${PEER_ID}`,
      `/ip4/11.100.0.11/udp/4001/webrtc-direct/certhash/${CERTHASH}/p2p/${PEER_ID}`,
      `/fips/npub1q9dsvnhv82atxp03ykxq437qf9pa6wu9v7pjkznzsfwkse88zfyqtyxjv3/p2p/${PEER_ID}`,
    ],
  };
  const POOL_ANSWER = 'fd01::a0e2';
  it('builds an /ip6/<pool>/udp/FIPS_IPV6_WEBRTC_PORT/webrtc-direct/certhash/<ch>/p2p/<id> address', async () => {
    expect(FIPS_IPV6_WEBRTC_PORT).toBe(9734);
    const addr = await s11.firstContactMultiaddrFromIdentity(IDENTITY, POOL_ANSWER);
    expect(addr).toBe(`/ip6/${POOL_ANSWER}/udp/${FIPS_IPV6_WEBRTC_PORT}/webrtc-direct/certhash/${CERTHASH}/p2p/${PEER_ID}`);
  });
  it('an identity with no /webrtc-direct/certhash/.../p2p/ entry throws', async () => {
    const noWebrtc = { ...IDENTITY, multiaddrs: [`/ip4/11.100.0.11/tcp/4002/p2p/${PEER_ID}`] };
    await expect(s11.firstContactMultiaddrFromIdentity(noWebrtc, POOL_ANSWER)).rejects.toThrow(/webrtc-direct/);
  });
  it('a null identity throws with a readable message', async () => {
    await expect(s11.firstContactMultiaddrFromIdentity(null, POOL_ANSWER)).rejects.toThrow();
  });
  it('an empty pool answer throws', async () => {
    await expect(s11.firstContactMultiaddrFromIdentity(IDENTITY, '')).rejects.toThrow(/poolAddr/);
  });
});

describe('s11 — pickSocatPid (from a `ps -eo pid,args` listing)', () => {
  // A real `ps -eo pid,args` listing: `pid<space>args…`. The one line
  // the scenario reads is the `socat` whose argv carries
  // `tun-name=notis0` — the FipsIpv6Host driver's own argv.
  const PS = [
    '    1 /sbin/init',
    '  120 /usr/bin/socat TUN,tun-name=notis0,tun-type=tun,iff-no-pi,iff-up UDP4:127.0.0.1:41234,bind=127.0.0.1:50001,ai-addrconfig=0',
    '  121 /usr/bin/node /opt/dagsocial/node.js',
    '  122 /usr/bin/socat TUN,tun-name=tun7,tun-type=tun,iff-no-pi,iff-up UDP4:127.0.0.1:1,bind=127.0.0.1:2',
  ].join('\n');
  it('picks the socat whose argv names tun-name=notis0', () => {
    expect(s11.pickSocatPid(PS, 'notis0')).toBe(120);
  });
  it('a device with no socat answers null', () => {
    expect(s11.pickSocatPid(PS, 'notis9')).toBeNull();
  });
  it('an empty listing answers null', () => {
    expect(s11.pickSocatPid('', 'notis0')).toBeNull();
  });
  it('a non-string listing answers null, not a throw', () => {
    expect(s11.pickSocatPid(null as unknown as string, 'notis0')).toBeNull();
  });
  it('an empty device name answers null', () => {
    expect(s11.pickSocatPid(PS, '')).toBeNull();
  });
  it('a line whose first column is not a positive integer is skipped', () => {
    const bad = '  nope /usr/bin/socat TUN,tun-name=notis0,tun-type=tun,iff-no-pi,iff-up';
    expect(s11.pickSocatPid(bad, 'notis0')).toBeNull();
  });
});

describe('s11 — parseDigShortAaaa (one IPv6 line from `dig +short` stdout)', () => {
  // `dig +short AAAA <name> @<server>` prints one record per line; the
  // first that parses as an IPv6 address is the answer.
  it('one record line answers that address', () => {
    expect(s11.parseDigShortAaaa('fd01::a0e2\n')).toBe('fd01::a0e2');
  });
  it('an empty answer (NXDOMAIN) answers null', () => {
    expect(s11.parseDigShortAaaa('')).toBeNull();
  });
  it('a comment line is skipped and the next record is read', () => {
    expect(s11.parseDigShortAaaa(';; connection timed out; no servers could be reached\n')).toBeNull();
  });
  it('a line that is not an address is skipped and the next line is read', () => {
    expect(s11.parseDigShortAaaa('error: nothing\nfd01::a0e2\n')).toBe('fd01::a0e2');
  });
  it('accepts a Buffer as stdout', () => {
    expect(s11.parseDigShortAaaa(Buffer.from('fd01::a0e2\n', 'utf8'))).toBe('fd01::a0e2');
  });
});

describe('s11 — describe() names five steps in the scenario\'s order', () => {
  it('describe() lists the five steps the scenario names, the fifth naming pub1 restarted', () => {
    const names = s11.describe();
    expect(names.length).toBe(5);
    expect(names[0]).toMatch(/name/);
    expect(names[1]).toMatch(/byte for byte/);
    expect(names[2]).toMatch(/filter/i);
    expect(names[3]).toMatch(/socat/);
    expect(names[4]).toMatch(/restart/i);
  });
  it('run({dryRun:true}) returns five results, every verdict skipped', async () => {
    const r = await s11.run({ dryRun: true, topology: TOPOLOGY, outDir: '/tmp/s11-dry' });
    expect(r.scenario).toBe('s11');
    expect(r.steps.length).toBe(5);
    for (const step of r.steps) {
      expect(step.verdict, step.name).toBe('skipped');
    }
  });
  it('applyFaults records the miner-steady pause/resume pair', () => {
    const records: string[] = [];
    const log = { records, dryRun: false, apply: () => {}, removeAll: () => {} };
    s11.applyFaults(log, TOPOLOGY);
    expect(records.some((r) => r.includes('miner-steady-pause]') && r.includes('STOP'))).toBe(true);
    expect(records.some((r) => r.includes('miner-steady-pause]') && r.includes('CONT'))).toBe(true);
  });
});

// MESH_INTERFACE → Acceptance → "Through a gateway" — the verdict for
// scenario 11 step 5: a re-read of pub1 through the gateway after pub1
// has stopped and come back. PASSes an equal probe with a new PID and
// the device present and UP; FAILs an unequal probe, a missing device,
// and a probe that never answered within the bound.
describe('verdictS11Reread — the re-read after pub1 restarts', () => {
  const PASS = {
    pidBefore: 100,
    pidAfter: 200,
    device: { name: 'notis0', present: true, up: true },
    direct: { sha256: 'ab'.repeat(32), bytes: 123 },
    probeAfter: { sha256: 'ab'.repeat(32), bytes: 123 },
    timeToEqualMs: 7500,
  };
  it('equal probe, new PID, device present and UP → PASS', () => {
    expect(verdictS11Reread(PASS)).toBe('PASS');
  });
  it('an unequal probe → FAIL', () => {
    expect(verdictS11Reread({
      ...PASS,
      probeAfter: { sha256: 'ee'.repeat(32), bytes: 123 },
    })).toBe('FAIL');
  });
  it('a missing device → FAIL', () => {
    expect(verdictS11Reread({
      ...PASS,
      device: { name: 'notis0', present: false, up: false },
    })).toBe('FAIL');
  });
  it('a probe that never answered within the bound → FAIL', () => {
    expect(verdictS11Reread({
      ...PASS,
      probeAfter: null,
      timeToEqualMs: null,
    })).toBe('FAIL');
  });
  it('pidAfter equals pidBefore (unchanged PID) → FAIL', () => {
    expect(verdictS11Reread({
      ...PASS,
      pidAfter: PASS.pidBefore,
    })).toBe('FAIL');
  });
  it('probe sha256 matches but bytes differ → FAIL', () => {
    expect(verdictS11Reread({
      ...PASS,
      probeAfter: { sha256: PASS.direct.sha256, bytes: PASS.direct.bytes + 1 },
    })).toBe('FAIL');
  });
});

describe('s12 — webrtcDirectAddrsOf (pulls own WebRTC-direct addresses out of multiaddrs)', () => {
  it('picks a /webrtc-direct/ entry whose /p2p/ tail is the node\'s own', () => {
    const addrs = [
      '/ip4/10.100.0.11/udp/4001/webrtc-direct/certhash/uEiC/p2p/12D3KooWFoo',
      '/fips/npub1abc/p2p/12D3KooWFoo',
    ];
    expect(s12.webrtcDirectAddrsOf(addrs)).toEqual([
      '/ip4/10.100.0.11/udp/4001/webrtc-direct/certhash/uEiC/p2p/12D3KooWFoo',
    ]);
  });
  it('drops a /p2p-circuit/ entry (its tail is a relay\'s, not the node\'s)', () => {
    const addrs = [
      '/ip4/10.100.0.11/tcp/4002/p2p/12D3KooWRelay/p2p-circuit/webrtc/p2p/12D3KooWFoo',
    ];
    expect(s12.webrtcDirectAddrsOf(addrs)).toEqual([]);
  });
  it('non-array in answers []', () => {
    expect(s12.webrtcDirectAddrsOf('not-an-array')).toEqual([]);
    expect(s12.webrtcDirectAddrsOf(undefined)).toEqual([]);
    expect(s12.webrtcDirectAddrsOf(null)).toEqual([]);
  });
});

describe('s12 — relayAddrsOf (pulls a private node\'s relay addresses out of multiaddrs)', () => {
  it('picks every /p2p-circuit/webrtc/ entry', () => {
    const addrs = [
      '/ip4/10.100.0.11/tcp/4002/p2p/12D3KooWRelayA/p2p-circuit/webrtc/p2p/12D3KooWPriv',
      '/ip4/10.100.0.12/tcp/4002/p2p/12D3KooWRelayB/p2p-circuit/webrtc/p2p/12D3KooWPriv',
      '/fips/npub1priv/p2p/12D3KooWPriv',
    ];
    expect(s12.relayAddrsOf(addrs)).toEqual([
      '/ip4/10.100.0.11/tcp/4002/p2p/12D3KooWRelayA/p2p-circuit/webrtc/p2p/12D3KooWPriv',
      '/ip4/10.100.0.12/tcp/4002/p2p/12D3KooWRelayB/p2p-circuit/webrtc/p2p/12D3KooWPriv',
    ]);
  });
  it('non-array answers []', () => {
    expect(s12.relayAddrsOf(undefined)).toEqual([]);
  });
});

describe('s12 — fipsAddrOf (picks the first /fips/<npub>/p2p/<peer id>)', () => {
  it('picks the FIPS entry', () => {
    const addrs = [
      '/ip4/10.100.0.11/udp/4001/webrtc-direct/certhash/uEiC/p2p/12D3KooWFoo',
      '/fips/npub1abc/p2p/12D3KooWFoo',
    ];
    expect(s12.fipsAddrOf(addrs)).toBe('/fips/npub1abc/p2p/12D3KooWFoo');
  });
  it('a /fips/.../p2p-circuit/ address is not a FIPS address', () => {
    const addrs = [
      '/fips/npub1relay/p2p/12D3KooWRelay/p2p-circuit/webrtc/p2p/12D3KooWFoo',
    ];
    expect(s12.fipsAddrOf(addrs)).toBe(null);
  });
  it('none answered', () => {
    expect(s12.fipsAddrOf([
      '/ip4/10.100.0.11/udp/4001/webrtc-direct/certhash/uEiC/p2p/12D3KooWFoo',
    ])).toBe(null);
  });
});

describe('s12 — describe() names five steps in the scenario\'s order', () => {
  it('describe() lists the five steps the scenario names, the fifth naming the direct path', () => {
    const names = s12.describe();
    expect(names.length).toBe(5);
    expect(names[0]).toMatch(/looked up once/);
    expect(names[1]).toMatch(/pool/);
    expect(names[2]).toMatch(/byte for byte/);
    expect(names[3]).toMatch(/priv1/);
    expect(names[4]).toMatch(/direct path/);
  });
  it('run({dryRun:true}) returns five results, every verdict skipped', async () => {
    const r = await s12.run({ dryRun: true, topology: TOPOLOGY, outDir: '/tmp/s12-dry' });
    expect(r.scenario).toBe('s12');
    expect(r.steps.length).toBe(5);
    for (const step of r.steps) {
      expect(step.verdict, step.name).toBe('skipped');
    }
  });
  it('applyFaults records the miner-steady pause/resume pair', () => {
    const records: string[] = [];
    const log = { records, dryRun: false, apply: () => {}, removeAll: () => {} };
    s12.applyFaults(log, TOPOLOGY);
    expect(records.some((r) => r.includes('miner-steady-pause]') && r.includes('STOP'))).toBe(true);
    expect(records.some((r) => r.includes('miner-steady-pause]') && r.includes('CONT'))).toBe(true);
  });
});
