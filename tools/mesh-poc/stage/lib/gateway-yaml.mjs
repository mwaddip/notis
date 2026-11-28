// MESH_INTERFACE → Acceptance → "Through a gateway" — the gateway's
// `fips.yaml`, rendered from the topology's `gateway` block and the
// stranger's npub. Pure, no I/O.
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

/**
 * Render the gateway's `fips.yaml` body. `gatewayHost` is the topology's
 * `hosts.gateway` row; `strangerNpub` is the stranger's own npub from
 * `fipsctl keygen`; `strangerHost` is the topology's `hosts.stranger` row;
 * `lanInterface` is the gateway-side LAN veth name the caller creates.
 *
 * Throws on a missing field so a defect does not reach the daemon.
 */
export function renderGatewayYaml(gatewayHost, strangerNpub, strangerHost, lanInterface) {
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
  const lines = [
    '# MESH_INTERFACE → Acceptance → "Through a gateway"',
    'node:',
    '  identity:',
    '    persistent: true',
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
