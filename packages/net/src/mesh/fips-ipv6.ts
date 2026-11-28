// MESH_INTERFACE → FIPS → "A node is an IPv6 host on the mesh when its
// operator turns it on" — the mesh address of a key, the port 256
// compression (MESH_INTERFACE → FIPS → "IPv6 rides FSP port FIPS_IPV6_PORT,
// compressed as the original compresses it"), the filter
// (MESH_INTERFACE → FIPS → "From the mesh, the node's kernel sees only what
// the node serves there"), Destination Unreachable and the sender-key cache
// (MESH_INTERFACE → FIPS → "The node answers; it opens nothing"), and
// fragmentation past FIPS_IPV6_PATH_MTU
// (MESH_INTERFACE → FIPS → "The node's packets fit the narrowest default
// path").
//
// Pure functions over `Uint8Array`; imports no Node built-in and reads no
// Node global.

import { sha256 } from '@noble/hashes/sha2.js';
import { FIPS_IPV6_MTU, FIPS_IPV6_WEBRTC_PORT } from './constants.js';

const IPV6_HEADER_BYTES = 40;
const FRAGMENT_HEADER_BYTES = 8;
const DEST_UNREACH_HEADER_BYTES = 8; // type, code, checksum, 4-byte unused
const MESH_ADDRESS_BYTES = 16;
const X_ONLY_PUBKEY_LENGTH = 32;
const COMPRESSED_PUBKEY_LENGTH = 33;

const IPV6_VERSION = 6;
const NH_HOP_BY_HOP = 0;
const NH_UDP = 17;
const NH_ROUTING = 43;
const NH_FRAGMENT = 44;
const NH_ICMPV6 = 58;
const NH_DEST_OPTS = 60;

const ICMPV6_DEST_UNREACHABLE_TYPE = 1;
const ICMPV6_PORT_UNREACHABLE_CODE = 3;
const ICMPV6_HOP_LIMIT = 64;

/**
 * MESH_INTERFACE → FIPS → "A node is an IPv6 host on the mesh when its
 * operator turns it on" — a key's mesh address is `fd` followed by the
 * first 15 bytes of its FIPS node address (SHA-256 of the x-only key,
 * cut to 16 bytes — fips-ts's `deriveNodeAddr`). Takes a 32-byte x-only
 * key or a 33-byte compressed key whose parity byte is `0x02` or `0x03`,
 * as `deriveNodeAddr` does; any other length or parity byte throws.
 */
export function meshAddressOf(publicKey: Uint8Array): Uint8Array {
  let xOnly: Uint8Array;
  if (publicKey.length === X_ONLY_PUBKEY_LENGTH) {
    xOnly = publicKey;
  } else if (publicKey.length === COMPRESSED_PUBKEY_LENGTH) {
    const prefix = publicKey[0]!;
    if (prefix !== 0x02 && prefix !== 0x03) {
      throw new Error(
        `meshAddressOf: compressed public key prefix 0x${prefix.toString(16).padStart(2, '0')}, must be 0x02 or 0x03`,
      );
    }
    xOnly = publicKey.subarray(1);
  } else {
    throw new Error(
      `meshAddressOf: expected ${X_ONLY_PUBKEY_LENGTH} x-only or ${COMPRESSED_PUBKEY_LENGTH} compressed bytes, got ${publicKey.length}`,
    );
  }
  const digest = sha256(xOnly);
  const address = new Uint8Array(MESH_ADDRESS_BYTES);
  address[0] = 0xfd;
  address.set(digest.subarray(0, MESH_ADDRESS_BYTES - 1), 1);
  return address;
}

/**
 * MESH_INTERFACE → FIPS → "A node is an IPv6 host on the mesh when its
 * operator turns it on" — the RFC 5952 canonical text for a 16-byte IPv6
 * address: eight 16-bit groups in lowercase hex, each group's leading
 * zeros dropped, and the longest run of ≥ 2 consecutive all-zero groups
 * collapsed to `::` (the first such run on ties).
 */
export function meshAddressText(address: Uint8Array): string {
  if (address.length !== MESH_ADDRESS_BYTES) {
    throw new Error(`meshAddressText: address must be ${MESH_ADDRESS_BYTES} bytes, got ${address.length}`);
  }
  const groups: number[] = new Array(8);
  for (let i = 0; i < 8; i++) groups[i] = (address[2 * i]! << 8) | address[2 * i + 1]!;

  let runStart = -1;
  let runLen = 0;
  for (let i = 0; i < 8; ) {
    if (groups[i] !== 0) { i++; continue; }
    let j = i;
    while (j < 8 && groups[j] === 0) j++;
    if (j - i > runLen) { runStart = i; runLen = j - i; }
    i = j;
  }
  if (runLen < 2) { runStart = -1; runLen = 0; }

  const parts: string[] = [];
  for (let i = 0; i < 8; i++) {
    if (i === runStart) {
      if (i === 0) parts.push('');
      parts.push('');
      i = runStart + runLen - 1;
      continue;
    }
    parts.push(groups[i]!.toString(16));
  }
  if (runStart !== -1 && runStart + runLen === 8) parts.push('');
  return parts.join(':');
}

/**
 * MESH_INTERFACE → FIPS → "IPv6 rides FSP port FIPS_IPV6_PORT, compressed
 * as the original compresses it" — compress an IPv6 packet for a port 256
 * datagram: format byte `0x00`, the packet's first four bytes, its next
 * header and its hop limit, then everything after its 40-byte header. The
 * addresses and the payload length come from the FSP session on the way
 * out. Null for a packet shorter than 40 bytes or whose version nibble is
 * not 6.
 */
export function compressIpv6(packet: Uint8Array): Uint8Array | null {
  if (packet.length < IPV6_HEADER_BYTES) return null;
  if ((packet[0]! >> 4) !== IPV6_VERSION) return null;
  const upper = packet.length - IPV6_HEADER_BYTES;
  const out = new Uint8Array(7 + upper);
  out[0] = 0x00;
  out[1] = packet[0]!;
  out[2] = packet[1]!;
  out[3] = packet[2]!;
  out[4] = packet[3]!;
  out[5] = packet[6]!;
  out[6] = packet[7]!;
  out.set(packet.subarray(IPV6_HEADER_BYTES), 7);
  return out;
}

/**
 * MESH_INTERFACE → FIPS → "IPv6 rides FSP port FIPS_IPV6_PORT, compressed
 * as the original compresses it" — decompress a port 256 datagram back
 * into its IPv6 packet. Forces the version nibble to 6, sets the payload
 * length from the bytes after the 7-byte compressed header, and places
 * `src` and `dst`. Null for a payload shorter than 7 bytes, a payload
 * whose first byte is not `0x00`, an `src` or `dst` not 16 bytes, or an
 * upper-layer length that would overflow the payload-length field.
 */
export function decompressIpv6(
  payload: Uint8Array,
  src: Uint8Array,
  dst: Uint8Array,
): Uint8Array | null {
  if (payload.length < 7) return null;
  if (payload[0]! !== 0x00) return null;
  if (src.length !== MESH_ADDRESS_BYTES || dst.length !== MESH_ADDRESS_BYTES) return null;
  const upper = payload.length - 7;
  if (upper > 0xffff) return null;
  const packet = new Uint8Array(IPV6_HEADER_BYTES + upper);
  packet[0] = (payload[1]! & 0x0f) | 0x60;
  packet[1] = payload[2]!;
  packet[2] = payload[3]!;
  packet[3] = payload[4]!;
  packet[4] = (upper >> 8) & 0xff;
  packet[5] = upper & 0xff;
  packet[6] = payload[5]!;
  packet[7] = payload[6]!;
  packet.set(src, 8);
  packet.set(dst, 24);
  packet.set(payload.subarray(7), IPV6_HEADER_BYTES);
  return packet;
}

/**
 * MESH_INTERFACE → FIPS → "From the mesh, the node's kernel sees only
 * what the node serves there" — true only for a well-formed IPv6 packet
 * for `own` whose next header is UDP to FIPS_IPV6_WEBRTC_PORT with a
 * whole 8-byte UDP header, ICMPv6 of type 1 to 4 or 128 with a whole
 * 4-byte ICMPv6 header, or Fragment (44): a first fragment (offset 0) is
 * judged by the header it carries after the Fragment header and dropped
 * when that upper header is not whole in it, and a later fragment
 * (offset > 0) passes to the kernel to reassemble or drop. Anything else
 * — TCP, Hop-by-Hop, Routing, Destination Options, No Next Header, a
 * packet for another address — is false.
 */
export function admitFromMesh(packet: Uint8Array, own: Uint8Array): boolean {
  if (own.length !== MESH_ADDRESS_BYTES) return false;
  if (packet.length < IPV6_HEADER_BYTES) return false;
  if ((packet[0]! >> 4) !== IPV6_VERSION) return false;
  const payloadLen = (packet[4]! << 8) | packet[5]!;
  if (payloadLen !== packet.length - IPV6_HEADER_BYTES) return false;
  for (let i = 0; i < MESH_ADDRESS_BYTES; i++) {
    if (packet[24 + i]! !== own[i]!) return false;
  }
  return admitByNextHeader(packet, IPV6_HEADER_BYTES, packet[6]!);
}

function admitByNextHeader(packet: Uint8Array, upperStart: number, nh: number): boolean {
  if (nh === NH_UDP) {
    if (packet.length - upperStart < 8) return false;
    const dport = (packet[upperStart + 2]! << 8) | packet[upperStart + 3]!;
    return dport === FIPS_IPV6_WEBRTC_PORT;
  }
  if (nh === NH_ICMPV6) {
    if (packet.length - upperStart < 4) return false;
    const type = packet[upperStart]!;
    return type === 1 || type === 2 || type === 3 || type === 4 || type === 128;
  }
  if (nh === NH_FRAGMENT) {
    if (packet.length - upperStart < FRAGMENT_HEADER_BYTES) return false;
    const origNh = packet[upperStart]!;
    const offWord = (packet[upperStart + 2]! << 8) | packet[upperStart + 3]!;
    const offset = (offWord >> 3) & 0x1fff;
    if (offset === 0) {
      return admitByNextHeader(packet, upperStart + FRAGMENT_HEADER_BYTES, origNh);
    }
    return true;
  }
  // NH_TCP, NH_HOP_BY_HOP, NH_ROUTING, NH_DEST_OPTS, No Next Header (59)
  // and anything else fall through.
  return false;
}

/**
 * MESH_INTERFACE → FIPS → "The node answers; it opens nothing" — build
 * ICMPv6 Destination Unreachable (type 1, code 3) from `own` to the
 * invoking packet's source: IPv6 header (version 6, traffic class and
 * flow label 0, next header 58, hop limit 64, source `own`, destination
 * the invoking packet's source), type, code, checksum, four zero bytes
 * (RFC 4443 §3.1's unused field), then as much of the invoking packet as
 * keeps the whole reply within FIPS_IPV6_MTU bytes; the checksum per
 * RFC 4443 over the pseudo-header.
 */
export function destinationUnreachable(packet: Uint8Array, own: Uint8Array): Uint8Array {
  if (own.length !== MESH_ADDRESS_BYTES) {
    throw new Error(`destinationUnreachable: own must be ${MESH_ADDRESS_BYTES} bytes, got ${own.length}`);
  }
  if (packet.length < IPV6_HEADER_BYTES) {
    throw new Error(
      `destinationUnreachable: invoking packet must be at least ${IPV6_HEADER_BYTES} bytes, got ${packet.length}`,
    );
  }
  const maxInvoking = FIPS_IPV6_MTU - IPV6_HEADER_BYTES - DEST_UNREACH_HEADER_BYTES;
  const invokingLen = Math.min(packet.length, maxInvoking);
  const icmpLen = DEST_UNREACH_HEADER_BYTES + invokingLen;
  const reply = new Uint8Array(IPV6_HEADER_BYTES + icmpLen);
  reply[0] = 0x60;
  reply[4] = (icmpLen >> 8) & 0xff;
  reply[5] = icmpLen & 0xff;
  reply[6] = NH_ICMPV6;
  reply[7] = ICMPV6_HOP_LIMIT;
  reply.set(own, 8);
  reply.set(packet.subarray(8, 24), 24);
  reply[40] = ICMPV6_DEST_UNREACHABLE_TYPE;
  reply[41] = ICMPV6_PORT_UNREACHABLE_CODE;
  // reply[42..43] stay zero while the checksum is computed.
  // reply[44..47] stay zero: the unused field.
  reply.set(packet.subarray(0, invokingLen), 48);
  const checksum = icmpv6Checksum(reply, icmpLen);
  reply[42] = (checksum >> 8) & 0xff;
  reply[43] = checksum & 0xff;
  return reply;
}

function icmpv6Checksum(reply: Uint8Array, icmpLen: number): number {
  let sum = 0;
  for (let i = 8; i < 24; i += 2) sum += (reply[i]! << 8) | reply[i + 1]!;      // source
  for (let i = 24; i < 40; i += 2) sum += (reply[i]! << 8) | reply[i + 1]!;    // destination
  sum += (icmpLen >>> 16) & 0xffff;
  sum += icmpLen & 0xffff;
  sum += NH_ICMPV6;
  const end = IPV6_HEADER_BYTES + icmpLen;
  const lastWord = end - (icmpLen % 2 === 1 ? 1 : 0);
  for (let i = IPV6_HEADER_BYTES; i < lastWord; i += 2) {
    sum += (reply[i]! << 8) | reply[i + 1]!;
  }
  if (icmpLen % 2 === 1) sum += (reply[lastWord]! << 8);
  while (sum > 0xffff) sum = (sum & 0xffff) + (sum >>> 16);
  return (~sum) & 0xffff;
}

/**
 * MESH_INTERFACE → FIPS → "The node's packets fit the narrowest default
 * path" — split an IPv6 packet past `pathMtu` into IPv6 fragments (next
 * header 44) each at most `pathMtu` bytes; every fragment but the last
 * carries a multiple of 8 bytes after its Fragment header, the largest
 * that keeps the fragment within `pathMtu`. A packet that fits `pathMtu`
 * comes back as a single-element array. A packet whose next header is
 * already Fragment (44) is split the same way, its sub-fragments keeping
 * its identification and original next header, their offsets counted
 * from its own, and the last keeping its more-fragments flag. A packet
 * whose next header is Hop-by-Hop (0), Routing (43) or Destination
 * Options (60) is answered whole — the node's kernel sends none of
 * those.
 */
export function fragmentIpv6(packet: Uint8Array, pathMtu: number, id: number): Uint8Array[] {
  if (packet.length <= pathMtu) return [packet];
  if (packet.length < IPV6_HEADER_BYTES) {
    throw new Error(`fragmentIpv6: packet must be at least ${IPV6_HEADER_BYTES} bytes, got ${packet.length}`);
  }
  const nh = packet[6]!;
  if (nh === NH_HOP_BY_HOP || nh === NH_ROUTING || nh === NH_DEST_OPTS) return [packet];

  let origNh: number;
  let baseOffset = 0;
  let identification: number;
  let incomingMore = false;
  let fragmentable: Uint8Array;
  if (nh === NH_FRAGMENT) {
    if (packet.length < IPV6_HEADER_BYTES + FRAGMENT_HEADER_BYTES) {
      throw new Error(
        `fragmentIpv6: fragment packet must be at least ${IPV6_HEADER_BYTES + FRAGMENT_HEADER_BYTES} bytes, got ${packet.length}`,
      );
    }
    origNh = packet[IPV6_HEADER_BYTES]!;
    const offWord = (packet[IPV6_HEADER_BYTES + 2]! << 8) | packet[IPV6_HEADER_BYTES + 3]!;
    baseOffset = (offWord >> 3) & 0x1fff;
    incomingMore = (offWord & 0x01) === 1;
    identification =
      (((packet[IPV6_HEADER_BYTES + 4]! << 24) >>> 0) |
        (packet[IPV6_HEADER_BYTES + 5]! << 16) |
        (packet[IPV6_HEADER_BYTES + 6]! << 8) |
        packet[IPV6_HEADER_BYTES + 7]!) >>> 0;
    fragmentable = packet.subarray(IPV6_HEADER_BYTES + FRAGMENT_HEADER_BYTES);
  } else {
    origNh = nh;
    identification = id >>> 0;
    fragmentable = packet.subarray(IPV6_HEADER_BYTES);
  }

  const perFragData = pathMtu - IPV6_HEADER_BYTES - FRAGMENT_HEADER_BYTES;
  const perFragChunk = Math.floor(perFragData / 8) * 8;
  if (perFragChunk <= 0) {
    throw new Error(`fragmentIpv6: pathMtu ${pathMtu} is too small to fragment`);
  }

  const results: Uint8Array[] = [];
  let pos = 0;
  while (pos < fragmentable.length) {
    const remaining = fragmentable.length - pos;
    const isLast = remaining <= perFragData;
    const chunk = isLast ? remaining : perFragChunk;
    const frag = new Uint8Array(IPV6_HEADER_BYTES + FRAGMENT_HEADER_BYTES + chunk);
    frag[0] = packet[0]!;
    frag[1] = packet[1]!;
    frag[2] = packet[2]!;
    frag[3] = packet[3]!;
    const payloadLen = FRAGMENT_HEADER_BYTES + chunk;
    frag[4] = (payloadLen >> 8) & 0xff;
    frag[5] = payloadLen & 0xff;
    frag[6] = NH_FRAGMENT;
    frag[7] = packet[7]!;
    for (let i = 8; i < IPV6_HEADER_BYTES; i++) frag[i] = packet[i]!;
    frag[IPV6_HEADER_BYTES] = origNh;
    frag[IPV6_HEADER_BYTES + 1] = 0;
    const fragOffset = baseOffset + Math.floor(pos / 8);
    const moreFlag = isLast ? (incomingMore ? 1 : 0) : 1;
    const offWord = ((fragOffset & 0x1fff) << 3) | moreFlag;
    frag[IPV6_HEADER_BYTES + 2] = (offWord >> 8) & 0xff;
    frag[IPV6_HEADER_BYTES + 3] = offWord & 0xff;
    frag[IPV6_HEADER_BYTES + 4] = (identification >>> 24) & 0xff;
    frag[IPV6_HEADER_BYTES + 5] = (identification >>> 16) & 0xff;
    frag[IPV6_HEADER_BYTES + 6] = (identification >>> 8) & 0xff;
    frag[IPV6_HEADER_BYTES + 7] = identification & 0xff;
    frag.set(fragmentable.subarray(pos, pos + chunk), IPV6_HEADER_BYTES + FRAGMENT_HEADER_BYTES);
    results.push(frag);
    pos += chunk;
  }
  return results;
}

/**
 * MESH_INTERFACE → FIPS → "The node answers; it opens nothing" — the cache
 * of mesh addresses to the public keys that reached the node from them.
 * Holds at most `max` entries, keyed by the address's bytes; a `learn` of
 * a known address replaces its value and moves it to the most recent
 * place, a `keyOf` hit moves it to the most recent place, and past `max`
 * the least recently learned or looked up leaves first.
 */
export class MeshAddressCache {
  private readonly cap: number;
  private readonly entries = new Map<string, string>();

  constructor(max: number) {
    if (!Number.isInteger(max) || max <= 0) {
      throw new Error(`MeshAddressCache: cap must be a positive integer, got ${max}`);
    }
    this.cap = max;
  }

  get size(): number {
    return this.entries.size;
  }

  learn(address: Uint8Array, publicKeyHex: string): void {
    const key = addressKey(address);
    if (this.entries.has(key)) this.entries.delete(key);
    this.entries.set(key, publicKeyHex);
    while (this.entries.size > this.cap) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }

  keyOf(address: Uint8Array): string | undefined {
    const key = addressKey(address);
    const value = this.entries.get(key);
    if (value === undefined) return undefined;
    this.entries.delete(key);
    this.entries.set(key, value);
    return value;
  }
}

function addressKey(address: Uint8Array): string {
  let s = '';
  for (let i = 0; i < address.length; i++) {
    s += address[i]!.toString(16).padStart(2, '0');
  }
  return s;
}
