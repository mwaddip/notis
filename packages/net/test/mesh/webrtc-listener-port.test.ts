// MESH_INTERFACE → "libp2p is pinned." — `@libp2p/webrtc`'s
// WebRTC-direct listener ties each inbound connection to the UDP
// port its request arrived on; unpatched, every connection takes the
// first listener's port, so a libp2p host with two WebRTC-direct
// listeners on different ports answers nothing on the second
// (`@libp2p/webrtc@7.0.2/src/private-to-public/utils/get-rtcpeerconnection.ts`
// builds each inbound `PeerConnection` with `enableIceUdpMux: true`
// and no port, so libjuice's agent attaches to the first mux in the
// process).
//
// The case runs a bare libp2p server with `@libp2p/webrtc`'s
// WebRTC-direct transport on `/ip4/127.0.0.1/udp/0/webrtc-direct`
// and `/ip6/::1/udp/0/webrtc-direct` — two listeners on different
// families, each on a fresh mux — and a bare libp2p client with the
// same transport. The client pings the SECOND (IPv6) listener first,
// then the first (IPv4). The patched `@libp2p/webrtc` sets
// `portRangeBegin` and `portRangeEnd` on the server's inbound
// `PeerConnection` from the listener's bound port and `bindAddress`
// from the listener's bound host, so libjuice's agent attaches to
// the mux the STUN request arrived on.
//
// Each listener runs on its own mux (`UDP_MUX_LISTENERS` indexes by
// port; two distinct ports produce two distinct mux sockets), and
// the forks pool isolates this file in its own child process so the
// native binding's single-thread rule holds (`vitest.config.ts`).

import { afterEach, describe, expect, it } from 'vitest';
import { createLibp2p, type Libp2p } from 'libp2p';
import { identify } from '@libp2p/identify';
import { noise } from '@libp2p/noise';
import { ping, type Ping } from '@libp2p/ping';
import { webRTCDirect } from '@libp2p/webrtc';
import { yamux } from '@libp2p/yamux';
import { multiaddr } from '@multiformats/multiaddr';

function portOf(ma: string): number | null {
  const m = /\/udp\/(\d+)\//.exec(ma);
  return m ? Number(m[1]) : null;
}

function webrtcDirectAddrs(node: Libp2p): string[] {
  return node
    .getMultiaddrs()
    .map((m) => m.toString())
    .filter((s) => s.includes('/webrtc-direct/certhash/'));
}

async function makeServer(): Promise<Libp2p> {
  return await createLibp2p({
    addresses: {
      listen: [
        '/ip4/127.0.0.1/udp/0/webrtc-direct',
        '/ip6/::1/udp/0/webrtc-direct',
      ],
    },
    transports: [webRTCDirect({ rtcConfiguration: { iceServers: [] } })],
    connectionEncrypters: [noise()],
    streamMuxers: [yamux()],
    services: { identify: identify(), ping: ping() },
  });
}

async function makeClient(): Promise<Libp2p<{ ping: Ping }>> {
  return await createLibp2p({
    addresses: { listen: [] },
    transports: [webRTCDirect({ rtcConfiguration: { iceServers: [] } })],
    connectionEncrypters: [noise()],
    streamMuxers: [yamux()],
    services: { identify: identify(), ping: ping() },
  });
}

describe('MESH_INTERFACE → Transports — a libp2p host with two WebRTC-direct listeners on different ports', () => {
  let server: Libp2p | null = null;
  let client: Libp2p<{ ping: Ping }> | null = null;

  afterEach(async () => {
    try { await client?.stop(); } catch { /* already stopped */ }
    try { await server?.stop(); } catch { /* already stopped */ }
    client = null;
    server = null;
  });

  // MESH_INTERFACE → "libp2p is pinned." — "@libp2p/webrtc, …
  // whose WebRTC-direct listener ties each inbound connection to the
  // UDP port its request arrived on".
  it.fails(
    'a client pings each of a server\'s IPv4 and IPv6 WebRTC-direct listeners (IPv6 then IPv4)',
    async () => {
      server = await makeServer();
      client = await makeClient();

      // Control: the server lists two /webrtc-direct/ addresses with
      // distinct UDP ports and each with a certhash.
      const addrs = webrtcDirectAddrs(server);
      expect(addrs.length, `addrs = ${addrs.join(', ')}`).toBe(2);
      const portA = portOf(addrs[0]!);
      const portB = portOf(addrs[1]!);
      expect(portA).not.toBeNull();
      expect(portB).not.toBeNull();
      expect(portA).not.toBe(portB);

      // The client dials the SECOND listener first — the one whose
      // mux was opened second. A 5 000 ms dial deadline keeps the
      // case inside vitest's 15 000 ms file timeout; the patched
      // transport pings within a second on loopback.
      const second = multiaddr(addrs[1]!);
      const first = multiaddr(addrs[0]!);

      const rttSecond = await client.services.ping.ping(second, {
        signal: AbortSignal.timeout(5_000),
      });
      expect(rttSecond).toBeGreaterThanOrEqual(0);

      // The first listener answers too. The two dials in sequence
      // show the fix reaches both muxes, not just the second.
      const rttFirst = await client.services.ping.ping(first, {
        signal: AbortSignal.timeout(5_000),
      });
      expect(rttFirst).toBeGreaterThanOrEqual(0);
    },
    30_000,
  );
});
