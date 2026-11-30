// WEB_INTERFACE → The extension → "The Firefox extension looks a node up by
// its .fips name" — the seam the extension hands the mesh client where the
// browser offers `chrome.dns.resolve`. `fipsNamesFromBrowser` wraps the
// browser's `dns.resolve(name, ['disable_trr'])` call so the system
// resolver answers and Firefox's DNS-over-HTTPS never does; it reads the
// `addresses` array the call returns. `undefined` in, `undefined` out —
// the Chromium build has no `chrome.dns` and the mesh client takes no
// `.fips` path.

/**
 * The `dns` surface the browser offers the extension's own pages —
 * Firefox's `browser.dns` / `chrome.dns` under the `dns` permission. The
 * types mirror what Firefox 140+ serves: an answer with `addresses` (the
 * IP literals the resolver returned) and `isTRR` (whether DoH served it).
 */
export interface DnsResolveAnswer {
  addresses: string[];
  isTRR?: boolean;
}

export interface BrowserDnsResolve {
  resolve(name: string, flags: string[]): Promise<DnsResolveAnswer>;
}

/**
 * WEB_INTERFACE → The extension → "The Firefox extension looks a node up
 * by its .fips name" — the mesh client's `fipsNames` seam, built from the
 * browser's `dns` API. The wrapper calls `dns.resolve(name,
 * ['disable_trr'])` and answers its `addresses` array, so the system
 * resolver sees every lookup. A caller handed `undefined` answers
 * `undefined`, which signals the mesh client to run no `.fips` pass at
 * all (Chromium stable has no `chrome.dns`).
 */
export function fipsNamesFromBrowser(
  dns: BrowserDnsResolve | undefined,
): { resolve(name: string): Promise<readonly string[]> } | undefined {
  if (dns === undefined) return undefined;
  return {
    async resolve(name: string): Promise<readonly string[]> {
      const answer = await dns.resolve(name, ['disable_trr']);
      return answer.addresses;
    },
  };
}
