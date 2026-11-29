// MESH_INTERFACE → Acceptance → "Through a gateway" — the IPv6 client
// loads three modules at runtime through `await import(...)` inside
// its `main()` (so `test/stage-links.test.ts`'s plain Node link check,
// which resolves only top-level imports, cannot catch a defect in any
// of them). This case loads the three the way the client does, and
// asserts each one exports the names the client reads.
//
// `@dagsocial/types` is ESM-only; a `createRequire` of it refuses
// with `ERR_PACKAGE_PATH_NOT_EXPORTED` (`exports."."` carries an
// `import` key alone, no `require`). `await import('@dagsocial/types')`
// is the one load the client runs.
//
// The case does not call `startMeshClient`; `node-datachannel/polyfill`
// is loaded for the resolution check only, and WebRTC is not started.

import { describe, expect, it } from 'vitest';

describe('ipv6-client — runtime imports resolve', () => {
  // Each case bumps the vitest default (5 s) because the three modules
  // pull in heavy dependency graphs — node-datachannel's native
  // binding, libp2p and tsup's dist-mesh bundle — that exceed the
  // default under the full suite's load; one of the cases timed out
  // at 5 s on a loaded run. 30 s is generous even for a stressed
  // machine; a real resolution defect answers instantly.
  it('node-datachannel/polyfill resolves and exports `RTCPeerConnection`', async () => {
    const polyfill = await import('node-datachannel/polyfill');
    // `@libp2p/webrtc` reads `RTCPeerConnection` from this module as a
    // named export (its own `webrtc/index.js` does
    // `export { RTCPeerConnection, ... } from 'node-datachannel/
    // polyfill'`), so the resolution check is the import itself and
    // its named export.
    expect(typeof (polyfill as { RTCPeerConnection?: unknown }).RTCPeerConnection).toBe('function');
  }, 30_000);
  it('@dagsocial/types resolves and exports `profileFor`', async () => {
    const types = await import('@dagsocial/types');
    expect(typeof (types as { profileFor?: unknown }).profileFor).toBe('function');
    // The client passes `--network devnet` or `--network testnet` as
    // its default. `profileFor(name)` must answer a profile for each.
    const devnet = (types as { profileFor: (n: string) => unknown }).profileFor('devnet');
    expect(devnet, '`profileFor(\'devnet\')` answers a profile').toBeDefined();
  }, 30_000);
  it('@dagsocial/web/mesh resolves and exports `startMeshClient`', async () => {
    const mesh = await import('@dagsocial/web/mesh');
    expect(typeof (mesh as { startMeshClient?: unknown }).startMeshClient).toBe('function');
  }, 30_000);
});
