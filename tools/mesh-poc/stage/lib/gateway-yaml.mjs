// MESH_INTERFACE → Acceptance → "Through a gateway" / "Through a stranger"
// — the FIPS daemon yamls the stage writes. Two renderers:
// `renderGatewayYaml` for the gateway host's daemon (TUN + DNS + UDP +
// gateway block + one static peer naming the stranger), and
// `renderStrangerYaml` for the stranger host's daemon (persistent
// identity, no TUN, no DNS, UDP alone, no peers). Pure, no I/O.
//
// Shape held to v0.5.3's `src/config/peer.rs` `PeerConfig`:
//   - `npub: <string>`
//   - `alias: <string>` (optional)
//   - `addresses: [{ transport: "udp", addr: "<host>:<port>" }]`
//   - `connect_policy: auto_connect`  (snake_case: `auto_connect` | `on_demand` | `manual`)
// The struct is `#[serde(deny_unknown_fields)]`, and the string
// shorthand `"<npub>@<host>:<port>"` has no deserialiser, so the daemon
// refuses a file that writes peers as strings and never starts.
//
// Every daemon sets `node.control.socket_path` explicitly: v0.5.3's
// default rule (`src/config/mod.rs`, `resolve_default_socket_with`)
// picks `/run/fips/<file>` as soon as `/run/fips` exists, so a daemon
// started after a sibling's `fips-gateway` left `/run/fips` behind
// would try to bind a socket inside a root-owned directory and fail.
// A per-host path keeps each daemon on its own ground.
//
// `lanInterface` is the interface name the renderer emits in
// `gateway.lan_interface`. The caller (`stage/up.mjs`) passes the
// name it creates the gateway-side veth as, so one name is used in
// both the yaml and the `ip link add` command.

function requireString(obj, path) {
  const parts = path.split('.');
  let cur = obj;
  for (const p of parts) {
    if (cur === null || typeof cur !== 'object' || typeof cur[p] === 'undefined') {
      throw new Error(`gateway yaml: missing ${path}`);
    }
    cur = cur[p];
  }
  if (typeof cur !== 'string' || cur === '') {
    throw new Error(`gateway yaml: ${path} must be a non-empty string`);
  }
  return cur;
}

function requireNumber(obj, path) {
  const parts = path.split('.');
  let cur = obj;
  for (const p of parts) {
    if (cur === null || typeof cur !== 'object' || typeof cur[p] === 'undefined') {
      throw new Error(`gateway yaml: missing ${path}`);
    }
    cur = cur[p];
  }
  if (!Number.isInteger(cur) || cur <= 0 || cur > 65535) {
    throw new Error(`gateway yaml: ${path} must be a 1..65535 integer, got ${JSON.stringify(cur)}`);
  }
  return cur;
}

function requireSocketPath(name, path) {
  if (typeof path !== 'string' || path === '') {
    throw new Error(`${name}: controlSocketPath must be a non-empty string`);
  }
  // v0.5.3's UNIX-domain socket path rides through `bind(2)`; the
  // kernel's `SUN_LEN` is 108 bytes (`include/uapi/linux/un.h` on Linux
  // ≥ 2.0). A longer path fails at bind, measured 2026-11-28 against
  // a longer `XDG_RUNTIME_DIR` by hand.
  if (path.length > 108) {
    throw new Error(`${name}: controlSocketPath is ${path.length} bytes, over SUN_LEN (108): ${path}`);
  }
}

/**
 * Render the gateway's `fips.yaml` body. `gatewayHost` is the topology's
 * `hosts.gateway` row; `strangerNpub` is the stranger's own npub from
 * `fipsctl keygen`; `strangerHost` is the topology's `hosts.stranger` row;
 * `lanInterface` is the gateway-side LAN veth name the caller creates;
 * `controlSocketPath` is the path the daemon binds its control socket
 * on (written into `node.control.socket_path`; v0.5.3's default would
 * pick `/run/fips/control.sock` as soon as `/run/fips` exists).
 *
 * Throws on a missing field so a defect does not reach the daemon.
 */
export function renderGatewayYaml(gatewayHost, strangerNpub, strangerHost, lanInterface, controlSocketPath) {
  const gatewayAddr = requireString(gatewayHost, 'addr');
  const gatewayUdpPort = requireNumber(gatewayHost, 'gateway.udpPort');
  const pool = requireString(gatewayHost, 'gateway.pool');
  const dnsListen = requireString(gatewayHost, 'gateway.dnsListen');
  const dnsUpstream = requireString(gatewayHost, 'gateway.dnsUpstream');
  const strangerAddr = requireString(strangerHost, 'addr');
  const strangerUdpPort = requireNumber(strangerHost, 'fips.udpPort');
  if (typeof strangerNpub !== 'string' || !strangerNpub.startsWith('npub1')) {
    throw new Error(`gateway yaml: strangerNpub must begin with npub1, got ${JSON.stringify(strangerNpub)}`);
  }
  if (typeof lanInterface !== 'string' || lanInterface === '') {
    throw new Error('gateway yaml: lanInterface must be a non-empty string');
  }
  requireSocketPath('gateway yaml', controlSocketPath);
  const lines = [
    '# MESH_INTERFACE → Acceptance → "Through a gateway"',
    'node:',
    '  identity:',
    '    persistent: true',
    '  control:',
    `    socket_path: "${controlSocketPath}"`,
    'tun:',
    '  enabled: true',
    '  name: fips0',
    '  mtu: 1280',
    'dns:',
    '  enabled: true',
    '  port: 5354',
    'transports:',
    '  udp:',
    `    bind_addr: "${gatewayAddr}:${gatewayUdpPort}"`,
    '    accept_connections: true',
    'gateway:',
    '  enabled: true',
    `  pool: "${pool}"`,
    `  lan_interface: "${lanInterface}"`,
    '  dns:',
    `    listen: "${dnsListen}"`,
    `    upstream: "${dnsUpstream}"`,
    '    ttl: 60',
    'peers:',
    `  - npub: "${strangerNpub}"`,
    '    alias: "stranger"',
    '    addresses:',
    '      - transport: udp',
    `        addr: "${strangerAddr}:${strangerUdpPort}"`,
    '    connect_policy: auto_connect',
    '',
  ];
  return lines.join('\n');
}

/**
 * Render the stranger's `fips.yaml` body. `strangerHost` is the
 * topology's `hosts.stranger` row (`addr`, `fips.udpPort`);
 * `controlSocketPath` is the path the daemon binds its control socket
 * on. The stranger daemon runs no TUN, no DNS, no peers, and
 * `accept_connections: true` so it accepts incoming FIPS links from
 * pub1 and pub2 (the two Notis nodes dial it with `FIPS_PUBLIC=on`).
 *
 * Throws on a missing field so a defect does not reach the daemon.
 */
export function renderStrangerYaml(strangerHost, controlSocketPath) {
  const strangerAddr = requireString(strangerHost, 'addr');
  const strangerUdpPort = requireNumber(strangerHost, 'fips.udpPort');
  requireSocketPath('stranger yaml', controlSocketPath);
  const lines = [
    '# MESH_INTERFACE → Acceptance → "Through a stranger"',
    'node:',
    '  identity:',
    '    persistent: true',
    '  control:',
    `    socket_path: "${controlSocketPath}"`,
    'tun:',
    '  enabled: false',
    'dns:',
    '  enabled: false',
    'transports:',
    '  udp:',
    `    bind_addr: "${strangerAddr}:${strangerUdpPort}"`,
    '    accept_connections: true',
    'peers: []',
    '',
  ];
  return lines.join('\n');
}
