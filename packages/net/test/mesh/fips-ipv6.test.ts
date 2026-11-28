// MESH_INTERFACE → FIPS → "A node is an IPv6 host on the mesh when its
// operator turns it on" — the mesh address of a key, the port 256
// compression, the filter, Destination Unreachable, fragmentation past
// FIPS_IPV6_PATH_MTU, and the sender-key cache.

import { describe, it, expect } from 'vitest';
import {
  FIPS_IPV6_MTU,
  FIPS_IPV6_PATH_MTU,
  FIPS_IPV6_WEBRTC_PORT,
} from '../../src/mesh/constants.js';
import {
  meshAddressOf,
  meshAddressText,
  compressIpv6,
  decompressIpv6,
  admitFromMesh,
  destinationUnreachable,
  fragmentIpv6,
  MeshAddressCache,
} from '../../src/mesh/fips-ipv6.js';

function fromHex(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function toHex(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += bytes[i]!.toString(16).padStart(2, '0');
  return s;
}

function bytesEq(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

// The released FIPS daemon v0.5.3's answers, measured 2026-11-28: the
// x-only key and its mesh address (the daemon's .fips answer); the
// sender's 33-byte compressed key and its mesh address (the daemon's TUN
// address); the port 256 datagram payload the fips-ts node received for
// one echo request from that sender, and the IPv6 packet it decompresses
// to under senderMesh → ownMesh.
const OWN_XONLY = fromHex('de9c6f0773a89ebbbe38f9ebf419c339905543a33817485ba01492938c844663');
const OWN_MESH = fromHex('fda6c58a1fae6c4f0cd4726112085878');
const OWN_MESH_TEXT = 'fda6:c58a:1fae:6c4f:cd4:7261:1208:5878';
const SENDER_KEY = fromHex('03edce8cbe1371332a5fa25395fa590610009a245772a0879d8a8795224a9fe817');
const SENDER_MESH = fromHex('fd4e9b28e215eeff47b55317e2ec11f5');
const SENDER_MESH_TEXT = 'fd4e:9b28:e215:eeff:47b5:5317:e2ec:11f5';
const DAEMON_ECHO_PAYLOAD = fromHex(
  '006008d87e3a408000a44f1537000162ed0a6b000000005cb10b00000000001011' +
    '12131415161718191a1b1c1d1e1f202122232425262728292a2b2c2d2e2f303132' +
    '3334353637',
);
const DAEMON_ECHO_PACKET = fromHex(
  '6008d87e00403a40fd4e9b28e215eeff47b55317e2ec11f5fda6c58a1fae6c4f0c' +
    'd4726112085878' +
    '8000a44f1537000162ed0a6b000000005cb10b0000000000101112131415161718' +
    '191a1b1c1d1e1f202122232425262728292a2b2c2d2e2f3031323334353637',
);

// Build a well-formed IPv6 packet of the given shape.
function buildIpv6(opts: {
  nextHeader: number;
  src: Uint8Array;
  dst: Uint8Array;
  upper: Uint8Array;
  hopLimit?: number;
}): Uint8Array {
  const upper = opts.upper;
  const packet = new Uint8Array(40 + upper.length);
  packet[0] = 0x60;
  packet[4] = (upper.length >> 8) & 0xff;
  packet[5] = upper.length & 0xff;
  packet[6] = opts.nextHeader;
  packet[7] = opts.hopLimit ?? 64;
  packet.set(opts.src, 8);
  packet.set(opts.dst, 24);
  packet.set(upper, 40);
  return packet;
}

function udpUpper(dport: number, extra = 0): Uint8Array {
  const u = new Uint8Array(8 + extra);
  // source port 0; destination port; length; checksum 0 — values the filter
  // never reads, so they stay zero.
  u[2] = (dport >> 8) & 0xff;
  u[3] = dport & 0xff;
  return u;
}

function icmpv6Upper(type: number, extra = 0): Uint8Array {
  const u = new Uint8Array(4 + extra);
  u[0] = type;
  return u;
}

function fragmentHeader(opts: {
  nextHeader: number;
  offset: number;
  more: boolean;
  identification: number;
}): Uint8Array {
  const h = new Uint8Array(8);
  h[0] = opts.nextHeader;
  const offWord = ((opts.offset & 0x1fff) << 3) | (opts.more ? 1 : 0);
  h[2] = (offWord >> 8) & 0xff;
  h[3] = offWord & 0xff;
  h[4] = (opts.identification >>> 24) & 0xff;
  h[5] = (opts.identification >>> 16) & 0xff;
  h[6] = (opts.identification >>> 8) & 0xff;
  h[7] = opts.identification & 0xff;
  return h;
}

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const p of parts) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
}

// Reassemble IPv6 fragments in the test — mirrors Linux's job well
// enough to prove a fragment set is lossless.
function reassemble(fragments: Uint8Array[]): Uint8Array {
  if (fragments.length === 0) throw new Error('reassemble: no fragments');
  const first = fragments[0]!;
  const origNh = first[40]!;
  const ipv6Header = first.subarray(0, 40);
  // Gather (offset, data) pieces.
  const pieces: { offset: number; data: Uint8Array }[] = [];
  for (const frag of fragments) {
    const offWord = (frag[42]! << 8) | frag[43]!;
    const offset = ((offWord >> 3) & 0x1fff) * 8;
    pieces.push({ offset, data: frag.subarray(48) });
  }
  pieces.sort((a, b) => a.offset - b.offset);
  const total = pieces[pieces.length - 1]!.offset + pieces[pieces.length - 1]!.data.length;
  const whole = new Uint8Array(40 + total);
  whole.set(ipv6Header, 0);
  whole[4] = (total >> 8) & 0xff;
  whole[5] = total & 0xff;
  whole[6] = origNh;
  for (const p of pieces) whole.set(p.data, 40 + p.offset);
  return whole;
}

// Compute the ICMPv6 checksum over a reply built for own → dst, with the
// checksum field left at zero — verifies the reply's own by matching.
function recomputeIcmpv6Checksum(reply: Uint8Array): number {
  const saved0 = reply[42]!;
  const saved1 = reply[43]!;
  reply[42] = 0;
  reply[43] = 0;
  const icmpLen = reply.length - 40;
  let sum = 0;
  for (let i = 8; i < 24; i += 2) sum += (reply[i]! << 8) | reply[i + 1]!;
  for (let i = 24; i < 40; i += 2) sum += (reply[i]! << 8) | reply[i + 1]!;
  sum += (icmpLen >>> 16) & 0xffff;
  sum += icmpLen & 0xffff;
  sum += 58;
  const end = 40 + icmpLen;
  const lastWord = end - (icmpLen % 2 === 1 ? 1 : 0);
  for (let i = 40; i < lastWord; i += 2) sum += (reply[i]! << 8) | reply[i + 1]!;
  if (icmpLen % 2 === 1) sum += (reply[lastWord]! << 8);
  while (sum > 0xffff) sum = (sum & 0xffff) + (sum >>> 16);
  const checksum = (~sum) & 0xffff;
  reply[42] = saved0;
  reply[43] = saved1;
  return checksum;
}

describe('MESH_INTERFACE → FIPS: the mesh address of a key', () => {
  // MESH_INTERFACE → FIPS → "A node is an IPv6 host on the mesh when its operator turns it on"
  it('fd followed by the first 15 bytes of fips-ts\'s deriveNodeAddr, and meshAddressText writes it as RFC 5952', () => {
    const own = meshAddressOf(OWN_XONLY);
    expect(toHex(own)).toBe(toHex(OWN_MESH));
    const sender = meshAddressOf(SENDER_KEY);
    expect(toHex(sender)).toBe(toHex(SENDER_MESH));
    // The x-only form of a 33-byte compressed key answers the same address.
    const senderXOnly = meshAddressOf(SENDER_KEY.subarray(1));
    expect(toHex(senderXOnly)).toBe(toHex(SENDER_MESH));
    expect(meshAddressText(OWN_MESH)).toBe(OWN_MESH_TEXT);
    expect(meshAddressText(SENDER_MESH)).toBe(SENDER_MESH_TEXT);
  });
});

describe('MESH_INTERFACE → FIPS: compress and decompress on FIPS_IPV6_PORT', () => {
  // MESH_INTERFACE → FIPS → "IPv6 rides FSP port FIPS_IPV6_PORT, compressed as the original compresses it"
  it('a port 256 payload decompresses to its packet, and a packet compresses back to its payload', () => {
    const decompressed = decompressIpv6(DAEMON_ECHO_PAYLOAD, SENDER_MESH, OWN_MESH);
    expect(decompressed).not.toBeNull();
    expect(toHex(decompressed!)).toBe(toHex(DAEMON_ECHO_PACKET));
    const compressed = compressIpv6(DAEMON_ECHO_PACKET);
    expect(compressed).not.toBeNull();
    expect(toHex(compressed!)).toBe(toHex(DAEMON_ECHO_PAYLOAD));
  });

  it('null for a payload shorter than 7 bytes or not beginning with 0x00; null for a packet shorter than 40 bytes or of version 4', () => {
    expect(decompressIpv6(new Uint8Array(6), SENDER_MESH, OWN_MESH)).toBeNull();
    const badLead = new Uint8Array(10);
    badLead[0] = 0x01;
    expect(decompressIpv6(badLead, SENDER_MESH, OWN_MESH)).toBeNull();
    expect(compressIpv6(new Uint8Array(39))).toBeNull();
    const v4 = new Uint8Array(40);
    v4[0] = 0x40;
    expect(compressIpv6(v4)).toBeNull();
  });
});

describe('MESH_INTERFACE → FIPS: the filter', () => {
  // MESH_INTERFACE → FIPS → "From the mesh, the node's kernel sees only what the node serves there"
  it('admits UDP to FIPS_IPV6_WEBRTC_PORT and ICMPv6 Echo Request for this node', () => {
    const udp = buildIpv6({ nextHeader: 17, src: SENDER_MESH, dst: OWN_MESH, upper: udpUpper(FIPS_IPV6_WEBRTC_PORT, 16) });
    expect(admitFromMesh(udp, OWN_MESH)).toBe(true);
    const echo = buildIpv6({ nextHeader: 58, src: SENDER_MESH, dst: OWN_MESH, upper: icmpv6Upper(128, 32) });
    expect(admitFromMesh(echo, OWN_MESH)).toBe(true);
  });

  it('drops TCP to another port, UDP to another port, ICMPv6 Router Solicitation (133), an Echo Request for another address, and a packet whose payload-length field disagrees with its length', () => {
    const tcp = buildIpv6({ nextHeader: 6, src: SENDER_MESH, dst: OWN_MESH, upper: udpUpper(3000, 12) });
    expect(admitFromMesh(tcp, OWN_MESH)).toBe(false);
    const udpOther = buildIpv6({ nextHeader: 17, src: SENDER_MESH, dst: OWN_MESH, upper: udpUpper(3000, 8) });
    expect(admitFromMesh(udpOther, OWN_MESH)).toBe(false);
    const rs = buildIpv6({ nextHeader: 58, src: SENDER_MESH, dst: OWN_MESH, upper: icmpv6Upper(133, 4) });
    expect(admitFromMesh(rs, OWN_MESH)).toBe(false);
    const echoForOther = buildIpv6({ nextHeader: 58, src: SENDER_MESH, dst: SENDER_MESH, upper: icmpv6Upper(128, 32) });
    expect(admitFromMesh(echoForOther, OWN_MESH)).toBe(false);
    const udpBadLen = buildIpv6({ nextHeader: 17, src: SENDER_MESH, dst: OWN_MESH, upper: udpUpper(FIPS_IPV6_WEBRTC_PORT, 16) });
    udpBadLen[4] = 0;
    udpBadLen[5] = 8; // claims 8 bytes of payload while the array holds 24
    expect(admitFromMesh(udpBadLen, OWN_MESH)).toBe(false);
  });

  it('drops a packet whose next header is Hop-by-Hop, Routing or Destination Options', () => {
    for (const nh of [0, 43, 60]) {
      const p = buildIpv6({ nextHeader: nh, src: SENDER_MESH, dst: OWN_MESH, upper: new Uint8Array(16) });
      expect(admitFromMesh(p, OWN_MESH)).toBe(false);
    }
  });

  it('drops a first fragment whose inner next header is itself Fragment, offset 0 or past', () => {
    // A first fragment carrying a nested Fragment header — RFC 8200 §4.1
    // allows one Fragment header; the inner header must be UDP or ICMPv6.
    // Nested at offset 0:
    const nestedZero = buildIpv6({
      nextHeader: 44,
      src: SENDER_MESH,
      dst: OWN_MESH,
      upper: concatBytes(
        fragmentHeader({ nextHeader: 44, offset: 0, more: true, identification: 0xaaaa0000 }),
        fragmentHeader({ nextHeader: 17, offset: 0, more: true, identification: 0xbbbb0000 }),
        udpUpper(FIPS_IPV6_WEBRTC_PORT, 1152 - 16),
      ),
    });
    expect(admitFromMesh(nestedZero, OWN_MESH)).toBe(false);
    // Nested with a non-zero offset:
    const nestedPast = buildIpv6({
      nextHeader: 44,
      src: SENDER_MESH,
      dst: OWN_MESH,
      upper: concatBytes(
        fragmentHeader({ nextHeader: 44, offset: 0, more: true, identification: 0xaaaa1111 }),
        fragmentHeader({ nextHeader: 17, offset: 144, more: false, identification: 0xbbbb1111 }),
        new Uint8Array(80),
      ),
    });
    expect(admitFromMesh(nestedPast, OWN_MESH)).toBe(false);
  });

  it('admits a first fragment of UDP to FIPS_IPV6_WEBRTC_PORT and drops a first fragment of TCP or one too short to hold its UDP header; a later fragment for this node passes and one for another address is dropped', () => {
    // First fragment carrying UDP header to FIPS_IPV6_WEBRTC_PORT — admit.
    const firstUdp = buildIpv6({
      nextHeader: 44,
      src: SENDER_MESH,
      dst: OWN_MESH,
      upper: concatBytes(
        fragmentHeader({ nextHeader: 17, offset: 0, more: true, identification: 0xcafebabe }),
        udpUpper(FIPS_IPV6_WEBRTC_PORT, 1152 - 8),
      ),
    });
    expect(admitFromMesh(firstUdp, OWN_MESH)).toBe(true);

    // First fragment of TCP — drop.
    const firstTcp = buildIpv6({
      nextHeader: 44,
      src: SENDER_MESH,
      dst: OWN_MESH,
      upper: concatBytes(
        fragmentHeader({ nextHeader: 6, offset: 0, more: true, identification: 0x11111111 }),
        udpUpper(3000, 1152 - 8),
      ),
    });
    expect(admitFromMesh(firstTcp, OWN_MESH)).toBe(false);

    // First fragment too short to hold its UDP header — drop.
    const firstTooShort = buildIpv6({
      nextHeader: 44,
      src: SENDER_MESH,
      dst: OWN_MESH,
      upper: concatBytes(
        fragmentHeader({ nextHeader: 17, offset: 0, more: true, identification: 0x22222222 }),
        new Uint8Array(4),
      ),
    });
    expect(admitFromMesh(firstTooShort, OWN_MESH)).toBe(false);

    // Later fragment for this node — admit.
    const laterOwn = buildIpv6({
      nextHeader: 44,
      src: SENDER_MESH,
      dst: OWN_MESH,
      upper: concatBytes(
        fragmentHeader({ nextHeader: 17, offset: 144, more: false, identification: 0xcafebabe }),
        new Uint8Array(80),
      ),
    });
    expect(admitFromMesh(laterOwn, OWN_MESH)).toBe(true);

    // Later fragment for another address — drop.
    const laterOther = buildIpv6({
      nextHeader: 44,
      src: SENDER_MESH,
      dst: SENDER_MESH,
      upper: concatBytes(
        fragmentHeader({ nextHeader: 17, offset: 144, more: false, identification: 0xcafebabe }),
        new Uint8Array(80),
      ),
    });
    expect(admitFromMesh(laterOther, OWN_MESH)).toBe(false);
  });
});

describe('MESH_INTERFACE → FIPS: Destination Unreachable', () => {
  // MESH_INTERFACE → FIPS → "The node answers; it opens nothing"
  it('type 1 code 3 from this node to the invoking packet source, carrying the packet\'s start, its checksum verifies, and a 1280-byte invoking packet makes a reply of at most 1280 bytes', () => {
    const reply = destinationUnreachable(DAEMON_ECHO_PACKET, OWN_MESH);
    // IPv6 header
    expect(reply[0]! >> 4).toBe(6);
    expect(reply[6]!).toBe(58);
    expect(reply[7]!).toBe(64);
    expect(toHex(reply.subarray(8, 24))).toBe(toHex(OWN_MESH));
    expect(toHex(reply.subarray(24, 40))).toBe(toHex(DAEMON_ECHO_PACKET.subarray(8, 24)));
    // ICMPv6 message
    expect(reply[40]!).toBe(1);
    expect(reply[41]!).toBe(3);
    expect(reply[44]!).toBe(0);
    expect(reply[45]!).toBe(0);
    expect(reply[46]!).toBe(0);
    expect(reply[47]!).toBe(0);
    // Carries the invoking packet's start.
    const carried = DAEMON_ECHO_PACKET.length;
    expect(toHex(reply.subarray(48, 48 + carried))).toBe(toHex(DAEMON_ECHO_PACKET));
    // Checksum verifies.
    const storedChecksum = (reply[42]! << 8) | reply[43]!;
    expect(storedChecksum).toBe(recomputeIcmpv6Checksum(reply));

    // A 1280-byte invoking packet makes a reply at most FIPS_IPV6_MTU bytes long.
    const big = new Uint8Array(1280);
    big[0] = 0x60;
    big[6] = 17;
    big[7] = 64;
    big.set(SENDER_MESH, 8);
    big.set(OWN_MESH, 24);
    const bigReply = destinationUnreachable(big, OWN_MESH);
    expect(bigReply.length).toBeLessThanOrEqual(FIPS_IPV6_MTU);
  });
});

describe('MESH_INTERFACE → FIPS: fragmentation past FIPS_IPV6_PATH_MTU', () => {
  // MESH_INTERFACE → FIPS → "The node's packets fit the narrowest default path"
  it('a 1280-byte UDP packet fragments into pieces of at most FIPS_IPV6_PATH_MTU that reassemble to it; a 1203-byte packet is answered whole; every fragment but the last carries a multiple of 8 bytes after its Fragment header', () => {
    const udpBody = new Uint8Array(1240);
    for (let i = 0; i < udpBody.length; i++) udpBody[i] = i & 0xff;
    udpBody[2] = (FIPS_IPV6_WEBRTC_PORT >> 8) & 0xff;
    udpBody[3] = FIPS_IPV6_WEBRTC_PORT & 0xff;
    const udp1280 = buildIpv6({ nextHeader: 17, src: OWN_MESH, dst: SENDER_MESH, upper: udpBody });
    const fragments = fragmentIpv6(udp1280, FIPS_IPV6_PATH_MTU, 0xdeadbeef);
    expect(fragments.length).toBeGreaterThan(1);
    for (const frag of fragments) {
      expect(frag.length).toBeLessThanOrEqual(FIPS_IPV6_PATH_MTU);
      expect(frag[6]!).toBe(44);
    }
    for (let i = 0; i < fragments.length - 1; i++) {
      expect((fragments[i]!.length - 48) % 8).toBe(0);
    }
    const reassembled = reassemble(fragments);
    expect(toHex(reassembled)).toBe(toHex(udp1280));

    const udpSmallBody = new Uint8Array(FIPS_IPV6_PATH_MTU - 40);
    udpSmallBody[2] = (FIPS_IPV6_WEBRTC_PORT >> 8) & 0xff;
    udpSmallBody[3] = FIPS_IPV6_WEBRTC_PORT & 0xff;
    const udpPathMtu = buildIpv6({ nextHeader: 17, src: OWN_MESH, dst: SENDER_MESH, upper: udpSmallBody });
    expect(udpPathMtu.length).toBe(FIPS_IPV6_PATH_MTU);
    const whole = fragmentIpv6(udpPathMtu, FIPS_IPV6_PATH_MTU, 0xdeadbeef);
    expect(whole.length).toBe(1);
    expect(bytesEq(whole[0]!, udpPathMtu)).toBe(true);
  });

  it('a 1280-byte packet whose next header is Fragment splits into sub-fragments that keep its identification and original next header, more-fragments flag on the last, and offsets counted from its own', () => {
    const inputOffset = 320; // in 8-byte units
    const identification = 0xfeedface;
    const fragBody = new Uint8Array(1232);
    for (let i = 0; i < fragBody.length; i++) fragBody[i] = (i + 0x80) & 0xff;
    const inputFragment = buildIpv6({
      nextHeader: 44,
      src: OWN_MESH,
      dst: SENDER_MESH,
      upper: concatBytes(
        fragmentHeader({ nextHeader: 17, offset: inputOffset, more: true, identification }),
        fragBody,
      ),
    });
    expect(inputFragment.length).toBe(1280);
    const subs = fragmentIpv6(inputFragment, FIPS_IPV6_PATH_MTU, 0x00);
    expect(subs.length).toBeGreaterThan(1);
    let prevOffset = -1;
    for (const sub of subs) {
      expect(sub.length).toBeLessThanOrEqual(FIPS_IPV6_PATH_MTU);
      expect(sub[6]!).toBe(44);
      expect(sub[40]!).toBe(17); // kept the input's original next header
      const id =
        ((sub[44]! << 24) | (sub[45]! << 16) | (sub[46]! << 8) | sub[47]!) >>> 0;
      expect(id).toBe(identification);
      const offWord = (sub[42]! << 8) | sub[43]!;
      const offset = (offWord >> 3) & 0x1fff;
      expect(offset).toBeGreaterThanOrEqual(inputOffset);
      expect(offset).toBeGreaterThan(prevOffset);
      prevOffset = offset;
    }
    const last = subs[subs.length - 1]!;
    const lastOffWord = (last[42]! << 8) | last[43]!;
    expect(lastOffWord & 0x01).toBe(1); // keeps the input's more-fragments flag
  });

  it('each fragment compresses and decompresses back to itself', () => {
    const udpBody = new Uint8Array(1240);
    udpBody[2] = (FIPS_IPV6_WEBRTC_PORT >> 8) & 0xff;
    udpBody[3] = FIPS_IPV6_WEBRTC_PORT & 0xff;
    const udp1280 = buildIpv6({ nextHeader: 17, src: OWN_MESH, dst: SENDER_MESH, upper: udpBody });
    const fragments = fragmentIpv6(udp1280, FIPS_IPV6_PATH_MTU, 0xdeadbeef);
    for (const frag of fragments) {
      const compressed = compressIpv6(frag);
      expect(compressed).not.toBeNull();
      const src = frag.subarray(8, 24);
      const dst = frag.subarray(24, 40);
      const decompressed = decompressIpv6(compressed!, src, dst);
      expect(decompressed).not.toBeNull();
      expect(toHex(decompressed!)).toBe(toHex(frag));
    }
  });
});

describe('MESH_INTERFACE → FIPS: the mesh address cache', () => {
  // MESH_INTERFACE → FIPS → "The node answers; it opens nothing"
  it('holds at most its cap, drops the least recently used, and a learn or keyOf of an entry moves it to the most recent place', () => {
    const cache = new MeshAddressCache(3);
    const addrA = fromHex('fd000000000000000000000000000000');
    const addrB = fromHex('fd010000000000000000000000000000');
    const addrC = fromHex('fd020000000000000000000000000000');
    const addrD = fromHex('fd030000000000000000000000000000');
    cache.learn(addrA, 'keyA');
    cache.learn(addrB, 'keyB');
    cache.learn(addrC, 'keyC');
    expect(cache.size).toBe(3);
    expect(cache.keyOf(addrA)).toBe('keyA'); // moves A to most recent
    cache.learn(addrD, 'keyD'); // evicts B (least recently used)
    expect(cache.size).toBe(3);
    expect(cache.keyOf(addrB)).toBeUndefined();
    expect(cache.keyOf(addrA)).toBe('keyA');
    expect(cache.keyOf(addrC)).toBe('keyC');
    expect(cache.keyOf(addrD)).toBe('keyD');
    // A learn of a known address replaces the value and moves it; another
    // insert evicts the least recently used of the rest.
    cache.learn(addrA, 'keyA2');
    expect(cache.keyOf(addrA)).toBe('keyA2');
    cache.learn(fromHex('fd040000000000000000000000000000'), 'keyE');
    expect(cache.keyOf(addrC)).toBeUndefined();
  });
});
