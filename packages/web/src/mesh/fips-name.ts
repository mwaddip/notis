// MESH_INTERFACE → FIPS → "A reader looks a node up by its .fips name when
// nothing else reached it" / → "A .fips answer is a hint for one check" — the
// pure pieces of a `.fips` dial.
//
// Browser-safe (`MESH_INTERFACE → Place in the workspace`): no `node:`
// import, no Node global.

/**
 * MESH_INTERFACE → FIPS → "A reader looks a node up by its .fips name when
 * nothing else reached it" — the `<npub>.fips` name a client looks up for a
 * node. Reads the npub of the first address that parses as a FIPS address
 * with no `p2p-circuit` component (→ "A private node's relay addresses ride
 * IP" — "a client refuses such an address"); answers `null` where no address
 * in the list is a plain FIPS address.
 */
export function fipsNameOf(_addrs: readonly string[]): string | null {
  throw new Error('fipsNameOf: not yet implemented');
}

/**
 * MESH_INTERFACE → FIPS → "A reader looks a node up by its .fips name when
 * nothing else reached it" — the certhash values of the first address with
 * `webrtc-direct`, no `p2p-circuit` and the node's own `/p2p/<peer id>` at
 * its tail, in their order. A node whose only certhash is a relay's — a
 * private node known by its relay addresses — answers `null`.
 */
export function ownCerthashes(
  _addrs: readonly string[],
  _peerIdString: string,
): string[] | null {
  throw new Error('ownCerthashes: not yet implemented');
}

/**
 * MESH_INTERFACE → FIPS → "A .fips answer is a hint for one check" — "Only
 * an answer inside `fd00::/8` counts".
 */
export function isMeshAnswer(_addr: string): boolean {
  throw new Error('isMeshAnswer: not yet implemented');
}

/**
 * MESH_INTERFACE → FIPS → "A .fips answer is a hint for one check" — "A
 * node's answers are dialled as one dial, each as
 * `/ip6/<answer>/udp/FIPS_IPV6_WEBRTC_PORT/webrtc-direct/certhash/<the
 * node's certificate hash>/p2p/<its peer id>`".
 */
export function fipsNameDialAddr(
  _answer: string,
  _certhashes: readonly string[],
  _peerIdString: string,
): string {
  throw new Error('fipsNameDialAddr: not yet implemented');
}
