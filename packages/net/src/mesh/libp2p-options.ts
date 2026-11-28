// NET_INTERFACE → The mesh — the libp2p options a mesh node adds to a
// plain `NetNode`'s. With `mesh`, `createLibp2p` gains the WebRTC-direct
// transport beside TCP, the keychain, the Notis DHT (`clientMode: false`
// for a public node, `true` for a private), AutoNAT v2 and the
// circuit-relay server on a public node, DCUtR and the circuit-relay
// transport on a private, and `@libp2p/http` serving the endpoint.
// Without `mesh`, nothing of these is added — the plain options stand
// (`NET_INTERFACE → The mesh`).

import { webRTC, webRTCDirect } from '@libp2p/webrtc';
import { autoNATv2 } from '@libp2p/autonat-v2';
import { circuitRelayServer, circuitRelayTransport } from '@libp2p/circuit-relay-v2';
import { dcutr } from '@libp2p/dcutr';
import { kadDHT } from '@libp2p/kad-dht';
import { keychain } from '@libp2p/keychain';
import { http as httpService, type HTTP } from '@libp2p/http';
import type { Datastore } from 'interface-datastore';
import { multiaddr, type Multiaddr } from '@multiformats/multiaddr';

import type { MeshConfig } from './config.js';
import { meshEndpoint } from './endpoint.js';
import { FIPS_PROTOCOL_NAME } from './fips-addr.js';
import {
  WEBRTC_CERT_LIFESPAN_MS,
  dhtProtocol,
  type MeshNetworkName,
} from './constants.js';

/**
 * The mesh's listen addresses, prepended with the plain listen address
 * the `NetNode` already carries. A private role adds a bare `/webrtc`
 * marker so each circuit reservation publishes
 * `<relay>/p2p-circuit/webrtc/p2p/<self>`
 * (`@libp2p/webrtc@7.0.2`'s `WebRTCPeerListener` encapsulates `/webrtc`
 * onto every circuit listener's addresses,
 * `private-to-private/listener.ts:41-52`). Any later de-duplication is
 * libp2p's.
 */
export function meshListenAddrs(
  plainListen: string,
  mesh: MeshConfig,
): string[] {
  const out = [plainListen, ...mesh.listen];
  if (mesh.role === 'private' && !out.includes('/webrtc')) {
    out.push('/webrtc');
  }
  return out;
}

/**
 * `MESH_INTERFACE → NAT → "A public node announces its listen addresses from the start"`
 * — the same paragraph's close names the private role: a private
 * node announces its relay reservations. libp2p 3.5's `AddressManager`
 * runs this filter over every address it would otherwise announce
 * (`libp2p/src/address-manager/index.js` `getAddresses()`).
 *
 * `MESH_INTERFACE → FIPS → "A private node's relay addresses ride IP"` —
 * a plain relay address (a `p2p-circuit` component, no `fips` component)
 * is kept, and so is the node's own FIPS address (first component
 * `fips`, no `p2p-circuit`); a relay address libp2p built on a relay's
 * FIPS address — carrying both components — is dropped. Decided by
 * components, not substrings.
 */
/**
 * `MESH_INTERFACE → FIPS → "The node listens for WebRTC-direct at its
 * mesh address and announces it nowhere"` — the public role's announce
 * filter when a `fipsIpv6` host runs: drops every multiaddr whose `ip6`
 * component equals the mesh address. The mesh address is
 * canonicalised through multiaddr's own formatter, so the comparison
 * holds against the text libp2p 3.5's `AddressManager` reads at
 * `getComponents()` — a shape with zero groups is where two IPv6
 * formatters part.
 */
export function meshAnnounceFilter(meshAddress: string): (mas: Multiaddr[]) => Multiaddr[] {
  const canonical = multiaddr(`/ip6/${meshAddress}`).getComponents()[0]?.value;
  if (canonical === undefined) return (mas) => mas;
  return (mas) => mas.filter((ma) => {
    for (const c of ma.getComponents()) {
      if (c.name === 'ip6' && c.value === canonical) return false;
    }
    return true;
  });
}

export function privateAnnounceFilter(mas: Multiaddr[]): Multiaddr[] {
  return mas.filter((ma) => {
    const components = ma.getComponents();
    let hasFips = false;
    let fipsFirst = false;
    let hasCircuit = false;
    for (let i = 0; i < components.length; i++) {
      const name = components[i]!.name;
      if (name === FIPS_PROTOCOL_NAME) {
        hasFips = true;
        if (i === 0) fipsFirst = true;
      } else if (name === 'p2p-circuit') {
        hasCircuit = true;
      }
    }
    if (hasCircuit && !hasFips) return true;
    if (fipsFirst && !hasCircuit) return true;
    return false;
  });
}

/**
 * `MESH_INTERFACE → NAT → "A public node announces its listen addresses from the start"`
 * — the public role's address options. The result names at most one
 * of `announce` and `appendAnnounce`: libp2p 3.5's `AddressManager`
 * returns `announce` alone when set and otherwise combines transport
 * addresses, `appendAnnounce` and observed addresses
 * (`libp2p/src/address-manager/index.ts` `getAddressesWithMetadata`).
 *
 * - `mesh.announce` explicit: announce that list verbatim.
 * - no port-0 listen entry: announce exactly the listen entries, so a
 *   public IP among them is announced from the start and does not wait
 *   on AutoNAT (`transport-addresses.ts` would otherwise hold it out).
 * - any port-0 listen entry: use `appendAnnounce` for the concrete
 *   entries and let transport addresses carry the bound port-0 ones.
 *   On loopback the transport addresses are private, so
 *   `AddressManager` returns them verified; the WebRTC-direct
 *   listener's `getAddrs()` carries the certhash. The concrete
 *   entries in `appendAnnounce` ride the same `updateAnnounceAddrs`
 *   pass, so webrtc-direct entries pick up their certhash too.
 * - `private` role: `undefined` — `privateAnnounceFilter` carries the
 *   private rule, announcing its relay reservations alone.
 */
export function effectiveAnnounce(
  listen: readonly string[],
  mesh: MeshConfig,
): { announce?: string[]; appendAnnounce?: string[] } | undefined {
  if (mesh.announce !== undefined && mesh.announce.length > 0) {
    return { announce: [...mesh.announce] };
  }
  if (mesh.role !== 'public') return undefined;
  const anyPortZero = listen.some((a) => /\/(tcp|udp)\/0(?:\/|$)/.test(a));
  if (!anyPortZero) {
    return { announce: [...listen] };
  }
  const concrete = listen.filter((a) => !/\/(tcp|udp)\/0(?:\/|$)/.test(a));
  if (concrete.length === 0) return undefined;
  return { appendAnnounce: concrete };
}

/**
 * A public mesh node's service map addition. The caller spreads this
 * beside its `pubsub`, `identify`, `ping` entries at `createLibp2p`.
 */
export function meshPublicServices(mesh: MeshConfig, _datastore: Datastore): {
  http: ReturnType<typeof httpService>;
  keychain: ReturnType<typeof keychain>;
  dht: ReturnType<typeof kadDHT>;
  autoNAT: ReturnType<typeof autoNATv2>;
  circuitRelay: ReturnType<typeof circuitRelayServer>;
} {
  // `MESH_INTERFACE → NAT → "A relay carries data"` — a public node
  // relays with no circuit limit; `applyDefaultLimit: false` drops
  // libp2p's default 128 KiB / 2-minute reservation limit.
  return {
    http: httpService({
      server: meshEndpoint(mesh.httpBase, { upstreamTimeoutMs: mesh.upstreamTimeoutMs }),
    }),
    keychain: keychain(),
    dht: kadDHT({
      protocol: dhtProtocol(mesh.network as MeshNetworkName),
      clientMode: false,
    }),
    autoNAT: autoNATv2(),
    circuitRelay: circuitRelayServer({ reservations: { applyDefaultLimit: false } }),
  };
}

/**
 * A private mesh node's service map addition. The DHT runs in client
 * mode so the private node does not answer the server-side protocol;
 * DCUtR upgrades a relayed connection to a direct one where NATs
 * allow (`MESH_INTERFACE → NAT`). A private node runs no AutoNAT and
 * no circuit-relay server.
 */
export function meshPrivateServices(mesh: MeshConfig, _datastore: Datastore): {
  http: ReturnType<typeof httpService>;
  keychain: ReturnType<typeof keychain>;
  dht: ReturnType<typeof kadDHT>;
  dcutr: ReturnType<typeof dcutr>;
} {
  return {
    http: httpService({
      server: meshEndpoint(mesh.httpBase, { upstreamTimeoutMs: mesh.upstreamTimeoutMs }),
    }),
    keychain: keychain(),
    dht: kadDHT({
      protocol: dhtProtocol(mesh.network as MeshNetworkName),
      clientMode: true,
    }),
    dcutr: dcutr(),
  };
}

/**
 * The mesh's WebRTC-direct transport — public and private alike. The
 * empty `iceServers` list disables libp2p's `DEFAULT_ICE_SERVERS`
 * fallback (`@libp2p/webrtc@7.0.2/src/constants.ts:12`); WebRTC-direct
 * to a public address needs none, since STUN carries the relayed
 * WebRTC path alone (`MESH_INTERFACE → NAT → "Every STUN server is a mesh node named by IP"`).
 * The lifespan is pinned past any operator horizon, holding the
 * certhash an anchor lists steady across restarts
 * (`MESH_INTERFACE → Transports → "The WebRTC-direct certificate persists"`).
 */
export function meshWebRTCDirectTransport(): ReturnType<typeof webRTCDirect> {
  return webRTCDirect({
    rtcConfiguration: { iceServers: [] },
    certificateLifespan: WEBRTC_CERT_LIFESPAN_MS,
  });
}

/**
 * A private mesh node's WebRTC transport, signalled through a relay.
 * The configured `stunServers` reach every new peer connection —
 * `@libp2p/webrtc@7.0.2/src/private-to-private/transport.js:100,143`
 * reads `rtcConfiguration` at each dial — so a changing STUN list
 * does not need a restart. `MESH_INTERFACE → NAT → "Every STUN server
 * is a mesh node named by IP"`.
 */
export function meshPrivateWebRTCTransport(
  stunServers: readonly string[],
): ReturnType<typeof webRTC> {
  const servers = [...stunServers];
  return webRTC({
    rtcConfiguration: () => ({
      iceServers: servers.map((url) => ({ urls: url })),
    }),
  });
}

/**
 * A private mesh node's circuit-relay transport. Each configured
 * relay takes its reservation in parallel; the PeerQueue of
 * `DEFAULT_RESERVATION_CONCURRENCY = 1` would otherwise serialize
 * them and a stall on one would block every other
 * (`@libp2p/circuit-relay-v2@4.2.17/src/transport/reservation-store.ts`).
 */
export function meshPrivateCircuitTransport(
  relayCount: number,
): ReturnType<typeof circuitRelayTransport> {
  return circuitRelayTransport({
    reservationConcurrency: Math.max(1, relayCount),
  });
}

export type { HTTP };
