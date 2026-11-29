// MESH_INTERFACE → FIPS → "A reader looks a node up by its .fips name when
// nothing else reached it" / → "A .fips answer is a hint for one check" —
// the pure pieces of a `.fips` dial: `fipsNameOf` (the npub the client
// looks up), `ownCerthashes` (the node's own certhash, never a relay's),
// `isMeshAnswer` (`fd00::/8` alone), and `fipsNameDialAddr` (the mesh
// listener address at `FIPS_IPV6_WEBRTC_PORT`).

import { describe, it, expect } from 'vitest';
import { registerFipsProtocol, fipsMultiaddr } from '@dagsocial/net/browser';
import {
  fipsNameOf,
  ownCerthashes,
  isMeshAnswer,
  fipsNameDialAddr,
} from '../../src/mesh/fips-name.js';

// The `fips` multiaddr protocol must be known before any
// `multiaddr('/fips/…')` runs; the call is idempotent.
registerFipsProtocol();

const PEER_A = '12D3KooWFyi1JVSSzc8c2wLmbmgt9vAzUqjgRd8LKDqeQiJtuLUx';
const PEER_B = '12D3KooWNMCqSxUA3kusbLTh5xVqSnCkBvRR6bquHdcvBtr4ZiLx';
const PEER_R = '12D3KooWGpbmMichyTNz56FYsZd8W5rok6JaggtBaXKNqXsdQ8sa';

const CH_1 = 'uEiAVW0kMrCSHcwPfHllqpyMjWqa_oU1I91T6axx34DWWDw';
const CH_2 = 'uEiAHocoutEO27UicmZa5J6i7mvNBHjnfOtnAeSTMAR0Ezg';
const CH_R = 'uEiAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

// A 32-byte x-only FIPS key — `fipsMultiaddr` spells it as a bech32 npub.
const xOnly = new Uint8Array(32);
for (let i = 0; i < 32; i++) xOnly[i] = (i * 17 + 1) & 0xff;
const NPUB_A = String(fipsMultiaddr(xOnly, PEER_A).getComponents()[0]!.value);

const WEBRTC_A = `/ip4/1.2.3.4/udp/9733/webrtc-direct/certhash/${CH_1}/p2p/${PEER_A}`;

describe('fipsNameOf', () => {
  it('reads the npub of the first FIPS address', () => {
    expect(fipsNameOf([WEBRTC_A, `/fips/${NPUB_A}/p2p/${PEER_A}`])).toBe(`${NPUB_A}.fips`);
    expect(fipsNameOf([WEBRTC_A])).toBeNull();
    expect(
      fipsNameOf([
        `/ip4/1.2.3.4/udp/9733/webrtc-direct/certhash/${CH_R}/p2p/${PEER_R}/p2p-circuit/fips/${NPUB_A}/p2p/${PEER_A}`,
      ]),
    ).toBeNull();
  });

  it('refuses a FIPS-first address that carries a p2p-circuit', () => {
    expect(
      fipsNameOf([`/fips/${NPUB_A}/p2p/${PEER_R}/p2p-circuit/p2p/${PEER_A}`]),
    ).toBeNull();
  });
});

describe('ownCerthashes', () => {
  it('takes the first own address', () => {
    expect(
      ownCerthashes(
        [
          `/ip4/1.2.3.4/udp/9733/webrtc-direct/certhash/${CH_1}/p2p/${PEER_A}`,
          `/ip4/5.6.7.8/udp/9733/webrtc-direct/certhash/${CH_2}/p2p/${PEER_A}`,
        ],
        PEER_A,
      ),
    ).toEqual([CH_1]);
  });

  it('refuses a relay hop and another key', () => {
    expect(
      ownCerthashes(
        [
          `/ip4/1.2.3.4/udp/9733/webrtc-direct/certhash/${CH_R}/p2p/${PEER_R}/p2p-circuit/p2p/${PEER_A}`,
        ],
        PEER_A,
      ),
    ).toBeNull();
    expect(
      ownCerthashes(
        [`/ip4/1.2.3.4/udp/9733/webrtc-direct/certhash/${CH_1}/p2p/${PEER_B}`],
        PEER_A,
      ),
    ).toBeNull();
  });

  it('skips an own address with no certhash and answers the next own address\'s certhashes', () => {
    expect(
      ownCerthashes(
        [`/ip4/1.2.3.4/udp/9733/webrtc-direct/p2p/${PEER_A}`],
        PEER_A,
      ),
    ).toBeNull();
    expect(
      ownCerthashes(
        [
          `/ip4/1.2.3.4/udp/9733/webrtc-direct/p2p/${PEER_A}`,
          `/ip4/5.6.7.8/udp/9733/webrtc-direct/certhash/${CH_1}/p2p/${PEER_A}`,
        ],
        PEER_A,
      ),
    ).toEqual([CH_1]);
  });
});

describe('isMeshAnswer', () => {
  it('admits fd00::/8 alone', () => {
    for (const a of ['fd01::5', 'fd70:7fc5:d7b7:dfb4:5121:de45:faaf:2e4a']) {
      expect(isMeshAnswer(a)).toBe(true);
    }
    for (const a of ['fc00::1', 'fe80::1', '2001:db8::1', '10.0.0.1', '::1', 'fd01::5%wlan0', 'not-an-address']) {
      expect(isMeshAnswer(a)).toBe(false);
    }
  });

  it('refuses a string that is not a well-formed IPv6 address', () => {
    for (const a of ['fd01:zz', 'fd01::5::6', 'fd01:']) {
      expect(isMeshAnswer(a)).toBe(false);
    }
  });
});

describe('fipsNameDialAddr', () => {
  it('builds the mesh listener address', () => {
    expect(fipsNameDialAddr('fd01::5', [CH_1], PEER_A)).toBe(
      `/ip6/fd01::5/udp/9734/webrtc-direct/certhash/${CH_1}/p2p/${PEER_A}`,
    );
  });
});
