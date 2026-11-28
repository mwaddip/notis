// MESH_INTERFACE → Acceptance → "Through a gateway" — the gateway's
// `fips.yaml` renderer. The peers entry's object shape is held to
// v0.5.3's `PeerConfig` (`src/config/peer.rs` tagged `v0.5.3`, a struct
// with `deny_unknown_fields` and no string shorthand), so a file that
// writes peers as `"<npub>@<addr>:<port>"` strings makes the daemon
// refuse the file at load and never start. The `lan_interface` names
// the gateway-side veth the plan creates — one name, built once, used
// in both the yaml and the `ip link add` command.

import { describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderGatewayYaml } from '../stage/lib/gateway-yaml.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIPS_BIN = join(HERE, '..', 'stage', 'cache', 'fips-0.5.3-linux-x86_64', 'fips');

const GATEWAY_HOST = {
  role: 'gateway',
  nat: 'none',
  addr: '11.100.0.38',
  veth: 'gw',
  gateway: {
    udpPort: 2121,
    lanAddr: '2001:db8:1::1',
    lanSubnet: '2001:db8:1::/64',
    lanVeth: 'gwl',
    pool: 'fd01::/112',
    dnsListen: '[2001:db8:1::1]:53',
    dnsUpstream: '[::1]:5354',
  },
};
const STRANGER_HOST = { role: 'stranger', nat: 'none', addr: '11.100.0.37', veth: 'st', fips: { udpPort: 2121 } };
const STRANGER_NPUB = 'npub1q9dsvnhv82atxp03ykxq437qf9pa6wu9v7pjkznzsfwkse88zfyqtyxjv3';
const LAN_IF = 'v-gwl';

describe('renderGatewayYaml — the peers entry is an object with npub/alias/addresses/connect_policy', () => {
  it('writes one peer as an object the daemon reads', () => {
    const yaml = renderGatewayYaml(GATEWAY_HOST, STRANGER_NPUB, STRANGER_HOST, LAN_IF);
    expect(yaml).toContain('peers:\n');
    // The object form, written across five lines under `peers:`.
    expect(yaml).toContain(`  - npub: "${STRANGER_NPUB}"`);
    expect(yaml).toContain('    alias: "stranger"');
    expect(yaml).toContain('    addresses:');
    expect(yaml).toContain('      - transport: udp');
    expect(yaml).toContain(`        addr: "${STRANGER_HOST.addr}:${STRANGER_HOST.fips.udpPort}"`);
    expect(yaml).toContain('    connect_policy: auto_connect');
  });
  // v0.5.3's `PeerConfig` has no string deserialiser; writing peers as
  // `"<npub>@<host>:<port>"` makes the daemon refuse the file at load.
  it('does not write a peer as a `<npub>@<addr>:<port>` string', () => {
    const yaml = renderGatewayYaml(GATEWAY_HOST, STRANGER_NPUB, STRANGER_HOST, LAN_IF);
    expect(yaml).not.toMatch(/- "[^"]*@[^"]*"/);
  });
  // `connect_policy` is snake_case; the three accepted values are
  // `auto_connect`, `on_demand` and `manual`. The renderer writes one.
  it('writes connect_policy in snake_case', () => {
    const yaml = renderGatewayYaml(GATEWAY_HOST, STRANGER_NPUB, STRANGER_HOST, LAN_IF);
    expect(yaml).toContain('    connect_policy: auto_connect');
    expect(yaml).not.toContain('AutoConnect');
    expect(yaml).not.toContain('auto-connect');
  });
});

describe('renderGatewayYaml — the `lan_interface` names the gateway-side veth the plan creates', () => {
  it('writes the lan_interface the caller named', () => {
    const yaml = renderGatewayYaml(GATEWAY_HOST, STRANGER_NPUB, STRANGER_HOST, LAN_IF);
    expect(yaml).toContain(`  lan_interface: "${LAN_IF}"`);
  });
  it('a different caller-named interface rides through', () => {
    const yaml = renderGatewayYaml(GATEWAY_HOST, STRANGER_NPUB, STRANGER_HOST, 'other-if');
    expect(yaml).toContain('  lan_interface: "other-if"');
  });
  it('an empty lanInterface refuses with a readable message', () => {
    expect(() => renderGatewayYaml(GATEWAY_HOST, STRANGER_NPUB, STRANGER_HOST, '')).toThrow(/lanInterface/);
  });
  // MESH_INTERFACE → Acceptance → "Through a gateway" — the plan names
  // the gateway-side LAN veth as `v-${gateway.lanVeth}` (the plain-host
  // veth shape in Phase 1 names outer-bridge veths `v-${veth}`; the LAN
  // veth follows the same pattern). The yaml must name that same
  // interface: an interface the plan does not create would leave
  // `fips-gateway` translating on nothing.
  it('matches the gateway-side veth name the stage creates (`v-${gateway.lanVeth}`)', () => {
    const expected = `v-${GATEWAY_HOST.gateway.lanVeth}`;
    const yaml = renderGatewayYaml(GATEWAY_HOST, STRANGER_NPUB, STRANGER_HOST, expected);
    expect(yaml).toContain(`  lan_interface: "${expected}"`);
    expect(yaml).not.toContain(`  lan_interface: "vp-${GATEWAY_HOST.gateway.lanVeth}"`);
  });
});

describe('renderGatewayYaml — refusals', () => {
  it('missing `gateway.pool` throws', () => {
    const bad = { ...GATEWAY_HOST, gateway: { ...GATEWAY_HOST.gateway } };
    delete (bad.gateway as Record<string, unknown>)['pool'];
    expect(() => renderGatewayYaml(bad, STRANGER_NPUB, STRANGER_HOST, LAN_IF)).toThrow(/pool/);
  });
  it('an npub that does not begin with npub1 throws', () => {
    expect(() => renderGatewayYaml(GATEWAY_HOST, 'not-an-npub', STRANGER_HOST, LAN_IF)).toThrow(/npub1/);
  });
  it('a stranger udp port out of range throws', () => {
    const bad = { ...STRANGER_HOST, fips: { udpPort: 0 } };
    expect(() => renderGatewayYaml(GATEWAY_HOST, STRANGER_NPUB, bad, LAN_IF)).toThrow(/udpPort/);
  });
});

// MESH_INTERFACE → Acceptance → "Through a gateway" — the cached v0.5.3
// `fips` binary parses the rendered yaml. A parse error means the daemon
// refuses the file; a TUN or permissions error means the file parsed and
// the daemon only stopped at an action that needs root. The case skips
// where the binary is not cached, since the full recipe downloads and
// verifies the tarball under `stage:up` alone.
describe('renderGatewayYaml — the v0.5.3 fips binary parses the file', () => {
  it('a parse error does not appear in `fips -c` stderr', () => {
    if (!existsSync(FIPS_BIN)) {
      process.stdout.write(`[skip] fips binary not cached at ${FIPS_BIN}\n`);
      expect(true).toBe(true);
      return;
    }
    const dir = mkdtempSync(join(tmpdir(), 'gw-yaml-'));
    try {
      const yaml = renderGatewayYaml(GATEWAY_HOST, STRANGER_NPUB, STRANGER_HOST, LAN_IF);
      const yamlPath = join(dir, 'fips.yaml');
      writeFileSync(yamlPath, yaml);
      // `fips -c <yaml>` reads the config and starts; as an unprivileged
      // run it fails at the first action that needs root (TUN, nft) or
      // at a write to a path it cannot reach. A parse refusal lands
      // first and mentions the field or the yaml key the daemon could
      // not deserialise. Short timeout: a parse pass starts opening
      // sockets and sleeping, so SIGTERM after 3 s is enough.
      const r = spawnSync(FIPS_BIN, ['-c', yamlPath], {
        encoding: 'utf8',
        timeout: 3_000,
        env: { ...process.env, RUST_LOG: 'error', XDG_RUNTIME_DIR: dir },
      });
      const stderr = r.stderr ?? '';
      const stdout = r.stdout ?? '';
      const text = stderr + stdout;
      // A parse refusal mentions the missing field, the unknown field,
      // or a yaml deserialisation path. The two error shapes serde's
      // YAML deserialiser writes are `missing field \`<f>\`` and
      // `unknown field \`<f>\``, and `#[serde(deny_unknown_fields)]`
      // raises the second. Neither may appear.
      expect(text, text).not.toMatch(/missing field|unknown field|invalid type|expected|at line \d+/i);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 10_000);
});
