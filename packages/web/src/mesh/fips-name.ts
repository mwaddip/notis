// MESH_INTERFACE → FIPS → "A reader looks a node up by its .fips name when
// nothing else reached it" / → "A .fips answer is a hint for one check" — the
// pure pieces of a `.fips` dial. Four functions over a node's addresses and
// one resolver answer, each reading a multiaddr through
// `@multiformats/multiaddr` components. `fipsNameOf` reads the npub of the
// first FIPS address, `ownCerthashes` the certhashes of the first address
// with `webrtc-direct`, no `p2p-circuit` and the node's own `/p2p/<peer id>`;
// `isMeshAnswer` admits an IPv6 address inside `fd00::/8` alone;
// `fipsNameDialAddr` builds the dial address at `FIPS_IPV6_WEBRTC_PORT`
// (→ "The node listens for WebRTC-direct at its mesh address and announces
// it nowhere").
//
// Browser-safe (`MESH_INTERFACE → Place in the workspace`): no `node:`
// import, no Node global.

import { multiaddr } from '@multiformats/multiaddr';
import { FIPS_IPV6_WEBRTC_PORT } from '@dagsocial/net/browser';

/**
 * MESH_INTERFACE → FIPS → "A reader looks a node up by its .fips name when
 * nothing else reached it" — the `<npub>.fips` name a client looks up for a
 * node. Reads the npub of the first address that parses as a FIPS address
 * with no `p2p-circuit` component (→ "A private node's relay addresses ride
 * IP" — "a client refuses such an address"); answers `null` where no address
 * in the list is a plain FIPS address.
 */
export function fipsNameOf(addrs: readonly string[]): string | null {
  for (const addr of addrs) {
    let ma;
    try {
      ma = multiaddr(addr);
    } catch {
      continue;
    }
    const components = ma.getComponents();
    const names = components.map((c) => c.name);
    if (names[0] !== 'fips') continue;
    if (names.includes('p2p-circuit')) continue;
    const npub = components[0]!.value;
    if (typeof npub !== 'string') continue;
    return `${npub}.fips`;
  }
  return null;
}

/**
 * MESH_INTERFACE → FIPS → "A reader looks a node up by its .fips name when
 * nothing else reached it" — the certhash values of the first address with
 * `webrtc-direct`, no `p2p-circuit` and the node's own `/p2p/<peer id>` at
 * its tail, in their order. A node whose only certhash is a relay's — a
 * private node known by its relay addresses — answers `null`, and a reader
 * never looks that node up. The peer-id condition reads the last
 * `/p2p/<id>` component of the address; a relayed address's tail names the
 * node (the first `/p2p/<id>` names the relay), so the `p2p-circuit`
 * refusal keeps a relayed address out even when its tail matches the
 * node's own peer id.
 */
export function ownCerthashes(
  addrs: readonly string[],
  peerIdString: string,
): string[] | null {
  for (const addr of addrs) {
    let ma;
    try {
      ma = multiaddr(addr);
    } catch {
      continue;
    }
    const components = ma.getComponents();
    const names = components.map((c) => c.name);
    if (!names.includes('webrtc-direct')) continue;
    if (names.includes('p2p-circuit')) continue;
    const last = components[components.length - 1];
    if (last === undefined || last.name !== 'p2p') continue;
    if (last.value !== peerIdString) continue;
    const hashes: string[] = [];
    for (const c of components) {
      if (c.name !== 'certhash') continue;
      if (typeof c.value !== 'string') continue;
      hashes.push(c.value);
    }
    return hashes;
  }
  return null;
}

/**
 * MESH_INTERFACE → FIPS → "A .fips answer is a hint for one check" — "Only
 * an answer inside `fd00::/8` counts". True for an IPv6 address whose first
 * byte is `0xfd` (the ULA range), false for every other string: an IPv4
 * address, an IPv6 address outside `fd00::/8`, a zone-qualified IPv6
 * address (`%iface`), or anything that is not an IPv6 address literal at
 * all.
 */
export function isMeshAnswer(addr: string): boolean {
  if (typeof addr !== 'string' || addr.length === 0) return false;
  // Refuse a zone-id suffix (`%iface`) — a resolver that answers one has
  // handed back something a bare `/ip6/` multiaddr cannot carry.
  if (addr.includes('%')) return false;
  // Refuse an IPv4 literal — a dot in the first four characters names an
  // IPv4 address and no `fd00::/8` is reachable through one.
  if (addr.includes('.')) return false;
  // The ULA prefix begins with a hextet whose first byte is `0xfd`: a
  // hextet of one to four hex digits whose numeric value lies in
  // `0xfd00`–`0xfdff`.
  const m = /^([0-9a-fA-F]{1,4}):/.exec(addr);
  if (m === null) return false;
  const first = parseInt(m[1]!, 16);
  if (!Number.isFinite(first)) return false;
  return first >= 0xfd00 && first <= 0xfdff;
}

/**
 * MESH_INTERFACE → FIPS → "A .fips answer is a hint for one check" — "A
 * node's answers are dialled as one dial, each as
 * `/ip6/<answer>/udp/FIPS_IPV6_WEBRTC_PORT/webrtc-direct/certhash/<the
 * node's certificate hash>/p2p/<its peer id>`". The port is
 * `@dagsocial/net/browser`'s `FIPS_IPV6_WEBRTC_PORT`, never a literal.
 */
export function fipsNameDialAddr(
  answer: string,
  certhashes: readonly string[],
  peerIdString: string,
): string {
  const parts = [`/ip6/${answer}/udp/${FIPS_IPV6_WEBRTC_PORT}/webrtc-direct`];
  for (const h of certhashes) parts.push(`/certhash/${h}`);
  parts.push(`/p2p/${peerIdString}`);
  return parts.join('');
}
