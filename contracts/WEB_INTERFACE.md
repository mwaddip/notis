# WEB Interface Contract

**Component:** `@dagsocial/web`
**Status:** the **read surface**, the **write surface's first slice** — the identity machinery,
the composer for a root and a reply, and like — the **identity interface's first unit** — the
`@profile` window, create / import / export / forget / lock / unlock, encryption at rest with unlock per
tab, the reader's own posts marked, the faucet karma step — the **membership actions** — the
identity display with the vouch mark, the author window and the author-posts window, vouch and
unvouch, invite from the profile — the **author's own controls' first unit** — withdraw from the
reader's own card — **content rendering** — the grammar a card renders from content, and the composer's
`link` and `image` types — the **responsive workspace** — K visible columns from the width, one column on
a phone, touch sizes by the pointer — and the **standalone thread** — a post's URL opening the thread alone,
the way into the workspace, `link` on a card — and the **username surface** — the claim and the burn from the
`@profile` window, the handle `@Name` where a row carries a name — and the **extension** — the same client as
the extension's own page, the key held by the extension's background, credits signed by hand and rep silently
(→ The extension) — and the **three windows** — `@profile`, `@wallet` and `@settings`, a header control for each
(→ The profile window, → The wallet window, → The settings window) — and **links into the extension** — a
Notis link taken into the extension's workspace by the bridge, the links preference, and the website's control
offering a thread to an extension first (→ The extension, → The way into the workspace) — and the **signed
Firefox build** — the extension signed through addons.mozilla.org's unlisted channel, the xpi on the release, an
installed copy updating itself from the branch `updates` (→ "The Firefox build ships signed as well") — and the
**verified tip** — the extension checking the chain it reads by NiPoPoW proofs, the verdict in the status corner
(→ The extension → "The verified tip", → The status corner) — and the **mesh** — the extension reaching nodes by key
over libp2p, and over a node's API base where no mesh node serves (→ The extension → "The mesh is the extension's
first path") — are implemented
**Protocol version:** read from the node, never held — see Invariants

> **This client is a standalone product.** The node serves no client (`NODE_INTERFACE → The node serves no client`):
> this is one implementation of the client side of the node's contract, a static bundle any host serves
> beside the API, and another implementation may be written against the same API. The builders'
> frozen vectors (→ The wallet) are constants and read no file.

> **RESOLVED 2026-09-02 — this file carried a banner asserting it was "100% original text … one of the
> few that was never wrong".** By 2026-09-02 it was wrong in two places: an invariant read *"PoW is
> solved client-side"* while the Client-Side Operations table in the same file said there is no client
> PoW and no challenge, and the API table named `POST /identity/import`, which no route in
> `packages/node/src` serves. Recorded rather than quietly deleted, because the banner is a second
> instance of the failure the banner itself was cited as evidence for: **a claim about the tree decays
> when the tree moves, and a disclaimer creates a region nobody re-reads.** The `Status:` line
> convention it argued for stands; the boast does not.

## Scope

Browser-based client for Notis. Depends on a running `@dagsocial/node` HTTP API.

**The package is built in slices, and the `Status:` line above says which are real.** A slice's
boundary is drawn so that the boundary itself is checkable, not so that it is convenient.

### The read surface — every call is a GET

**The read surface holds no key and signs nothing.** No key generation, no signing, no transaction
construction. It **does** hash — and it does so with `@dagsocial/types`, the shared implementation,
never a copy. That is what keeps it from being a further implementation of anything
consensus-critical, and it is why no mirror test applies to it.

Owns: the feed, threads, the tiling workspace of columns, both themes, the identity
spine, and the client's preference rows — in the `@settings` window (→ The settings window). Reads posts,
threads and node status. Sends nothing — every write is the write surface's, through its own module.

**With no identity loaded it sends no `viewer` parameter**, because it has none to name, and every
`likedByViewer` it receives is `null` — the correct value for an anonymous reader rather than a
placeholder for one. **Once an identity is loaded, every read carries `viewer=<pubKeyHex>`** and
`likedByViewer` is the node's answer. A light client carries its identity on every request anyway,
and one rule is cleaner than a local record of likes kept beside the node's.

### The write surface — identity, post and like, the membership actions, and withdraw

Every section and invariant below marked *(write surface)* belongs to this slice; the read surface
is the rest.

**The slice is the identity machinery, the composer for a root and a reply, like, the membership
actions — vouch, unvouch and invite — withdraw, the author's own controls' first unit, the username
surface — a name's claim and burn — and the credits send, a transfer of $NOTIS to a key or a handle** — on
transactions the browser builds and signs. The identity interface — the `@profile` window, its six operations
and the faucet's two steps — is stated below (→ The identity module, → The profile window, → The faucet step);
the name's row is its own section (→ The username row), and everything `$NOTIS` is the wallet window's
(→ The wallet window).

**With no identity loaded, the client is the read surface exactly.** No `new post`, no `↩ reply`, no
`like`, no `viewer` parameter. The way in is `create` or `import` in the `@profile` window (→ The
profile window); nothing else in the interface creates an identity, and a production build exposes no
other door.

### The standalone mode — the same client on one thread

**A post's URL boots the client on that thread alone** — no feed, no workspace of the reader's own — with
every control the card carries in a pane, a way from it into the workspace, and `link` on a card to make
such a URL (→ The standalone thread, → The way into the workspace, → Links). It is the App in a mode, not a
second renderer, and with no identity loaded it is the read surface exactly.

### The extension slice — the same client as its own page, the key in the extension

**The client bundled as a browser extension, the identity held by the extension's background, and every
write signed there.** The property it serves: after install, Notis needs no hosted page, no server-held
key, no server that signs, and no call home — the only traffic is to nodes: the build's, the nodes they name, and
the reader's own (→ The extension → "The mesh is the extension's first path") — and the chain it reads is checked, not taken on one node's word (→ The extension → "The verified tip").
It is the App in a second build, not a second client: with no identity loaded it is the read surface
exactly, and with one it is the write surface with its signing moved out of the page (→ The extension). A post's link
still names the website (→ Links): a reader who follows one is brought from that page into the extension, and
the extension itself sends the website nothing.

## The client's builds substitute nothing

**The browser runs every workspace package it reaches as that package is written**
(`ARCHITECTURE → Package boundaries`): `@dagsocial/types`, `@dagsocial/validation`, `@dagsocial/nipopow`,
`@dagsocial/node-reads`, `@dagsocial/nipopow-client`'s library, `@dagsocial/net`'s browser entry and the client's own
mesh entry import no Node built-in and read no Node global, each held to it by its own browser typecheck. The client supplies nothing in their place — no alias, no injected global, no polyfill — and its hex
conversions are `@dagsocial/types`' pair (`TYPES_INTERFACE → Export table`), not copies of it.

⛔ **A Node built-in fails every build.** `vite.config.ts`, `vite.background.config.ts`, `vite.extension.config.ts`
and `vite.bridge.config.ts` each carry a plugin that refuses any Node built-in a module imports, `node:`-prefixed or
bare. vite alone refuses only a *named* import from one; a namespace or a default import passes it with a warning and
fails at run time, and so would a new dependency that reached for one. The plugin applies to builds alone: vitest runs
the test tree through the same `vite.config.ts`, and a mirror test imports Node's `crypto` on purpose.

⚠ **A test running under Node proves none of this** — under Node the real `crypto` and `Buffer` are present. **The
binding check runs the built bundle in a browser** and recomputes, against live data, a value the node independently
produced: the proof that the bundle's hashing is the node's.

## The client is served from the node's own origin

**The node answers any origin** (`NODE_INTERFACE → Cross-origin requests`): every answer of its public API
carries `Access-Control-Allow-Origin: *`, so a client on any origin reads it — a third-party client on its
own host, or this client pointed at a node on the reader's own machine. **The client never hardcodes an
absolute API origin**: its default is same-origin, served beside the API — in development by the dev
server's proxy, in production by whatever fronts the node — and the `node` preference
(→ The settings window) names any other; its hint says so.

⛔ **The faucet sends no CORS header**, so the web build reaches it from the origin it is served beside — the
shell's `notis-faucet` value is a path on that origin — and the extension, whose value is an absolute base, asks
the browser for that host at the press (→ The faucet step). The rule is the faucet's, for its rate limit's sake
(`NODE_INTERFACE → Faucet`).

**The client ships as its own product.** `vite build` makes it a static bundle, served by whatever fronts
the node; the node's own distributables carry no client (`NODE_INTERFACE → The node serves no client`).
Each GitHub release carries it as **`notis-web-<ver>.zip`** beside the node's packages: a directory
`notis-web-<ver>/` holding `web/`, the built bundle; `nginx.example.conf`, the vhost excerpt; and
`README.txt`, the serving note — built by `packages/web/scripts/build-release.sh`, which the release
workflow's linux job runs. Never an installer. `<ver>` is the repository's version, the one the node's
artifacts carry. **A zip holds one build**: each script assembles its zips in a directory of its own, made empty for
that run and removed however the run ends, and moves each finished zip into the repository's root over any zip of
that name — never adding to one that stands there. `build-extension.sh` moves its two into the directory
`NOTIS_EXTENSION_OUT` names instead, where a caller sets it — the extension check builds there
(`EXTENSION_CHECK_INTERFACE → Builds`), so a check never touches a release zip in the root.

**The extension ships beside it, twice.** Each release also carries **`notis-extension-<ver>-chrome.zip`**
and **`notis-extension-<ver>-firefox.zip`** — the same client built as an extension page (→ The
extension), each zip a directory holding the bundle, the background script, the prompt page, the icons
and that browser's `manifest.json`, built by `packages/web/scripts/build-extension.sh`, which the release
workflow's linux job runs after `build-release.sh`. A store listing is a separate act; the zips load
unpacked (Chrome) or as a temporary add-on (Firefox) as they are. Never an installer.

**The Firefox build ships signed as well.** Each release carries **`notis-extension-<ver>-firefox.xpi`** — the
Firefox zip's contents signed by Mozilla through addons.mozilla.org's unlisted channel, so a release Firefox
installs it and no listing exists; every file outside `META-INF/` equals the zip's — `manifest.json` by its parsed
content, because Mozilla's signing re-serialises it and the closing newline goes; every other file byte for byte.
After the workflow,
`packages/web/scripts/sign-extension.sh` signs the release's own zip — it refuses unless a clean build from the
tag's `git archive` has the same contents, the build a reviewer at Mozilla repeats from
`packages/web/extension/REVIEWERS.md` — and the xpi it returns is attached to the release. **A version is signed
once**, so the script lands the signed file in the repository's root before any check of it can refuse: a refusal
leaves `notis-extension-<ver>-firefox.unverified.xpi` there and names it, and the copy goes only once the verified
file is proven landed. **`web-ext` is the web package's own dev dependency**, at one exact version, its whole tree
pinned by the workspace's lockfile and installed with the package, because the signing process holds the
credentials: the build's lint runs that install and needs no network, and the signing step runs the one the clean
build from the tag's archive installed; neither resolves a package as it runs, and each runs with `web-ext`'s update
check off (`NO_UPDATE_NOTIFIER`). The credentials are the publisher's
own, kept in a file outside the repository that the signing step alone reads, and live in no tracked file. **An
installed copy updates itself:** the manifest's `update_url` names
`https://raw.githubusercontent.com/mwaddip/notis/updates/firefox/updates.json` — the file `firefox/updates.json`
on the repository's branch `updates`, one entry per release carrying the version, the release asset's URL, its
sha256 and the Firefox minimum — and **that URL is permanent**, because an installed copy reads the `update_url`
it was installed with and learns no other. The branch holds the update manifest and nothing of the tree; a release
appends its entry once the signed asset is up. The entry is built, appended and read back through
`packages/web/extension/update-manifest.mjs`, which takes the id, the minimum and the repository from the signed
build's own `manifest.json` and restates none of them. The version is the repository's
(`ARCHITECTURE → Deploy gate → "The release version is the repository's, one for every distributable"`), and a number
Mozilla has
seen is spent: a re-publish is the next release.

**The deployment is six tags in the shell's head, and nothing in the bundle's bytes.** `web/index.html`
opens its head with

```html
<base href="/web/">
<meta name="notis-api" content="/testnet/api">
<meta name="notis-faucet" content="/testnet/faucet">
<meta name="notis-nodes" content="[]">
<meta name="notis-public" content="">
<meta name="notis-network" content="">
```

— the path the client's own files are served under, opening and closing with `/`; the API's path on the
same origin, or any node's absolute origin, no trailing slash; the faucet's on the same origin, empty for
no faucet (→ The faucet step). Every reference the
built shell makes is relative, and so is every reference inside `public/` — the fonts stylesheet names its
files beside itself — so the `<base>` alone decides where the client's files resolve, on the workspace page
and on a standalone page alike. The build writes the six from `VITE_WEB_BASE`, `VITE_API_BASE`,
`VITE_FAUCET_BASE`, `VITE_NODES`, `VITE_PUBLIC` and `VITE_NETWORK` — each one left unset written as `/`, empty,
empty, `[]`, empty and empty, under the dev server and in a web build alike, so no `%VITE_…%` literal reaches the
shell; the web release writes notis.fun's three paths and `[]`, empty and empty; the extension build's values are its
own (→ The extension) — and a host with another layout edits those six values, and the picture's URL below, in one
file. The client reads them once, at load: the
`<base>`'s `href` resolved against the page, its path with a trailing `/` (`/` when the element is absent),
is the base `decideMode` takes (→ The standalone thread); each meta's content, trimmed, one trailing `/`
stripped, is the value the client uses — `notis-api` the default the stored `node` preference overrides
(→ The settings window), `notis-faucet` the faucet's base with no preference beside it (→ The faucet step). The
read takes the element's attribute through the URL constructor, never `document.baseURI`. A foreign origin in
`notis-api` behaves exactly as one in the `node` preference does: the node answers any origin. A foreign origin in
`notis-faucet` works only where the browser grants the host — the extension (→ The faucet step).

**The three later tags.** `notis-nodes` is a JSON array — the build's **seed list**, one per network, the
extension build's way of naming a node without a hosted page (→ The extension). An entry is an API base, or a
**node**: `{ "notisId": <64 lowercase hex>, "addrs": [<multiaddr>, …], "api": <API base> }` — its key, the addresses
the mesh dials it at, each ending in its `/p2p/` id and none with a DNS component, and the base its API answers at;
`addrs` may be empty, a node then reached at its API base alone.
The web build reads an entry's API base — a node's `api` — and the extension its node (→ The extension → "The mesh is
the extension's first path"); anything that is not a JSON array of such entries reads as `[]`. `notis-public` is an origin and base, opening with a
scheme and closing with `/`, or empty — the URL `link` copies from (→ Links): a page whose own location
is not shareable, an extension page, needs one; the web build leaves it empty and `link` copies the
page's own location. `notis-network` names the network the build is for — `testnet`, `devnet`,
`mainnet`, or empty — and is where the extension's verifier takes its profile
(→ The extension → "The verified tip"): `profileFor` of the name (`TYPES_INTERFACE → Network profiles`), **never the
`networkType` a node reports** — a verifier that took its profile from the node it checks would hold a lying node to
whatever target that node named. Empty, or a name no profile answers to, is a build with no verifier; the web release
writes it empty. **In the web build the node the client talks to resolves in one order:** the stored
`node` preference, else the first entry of `notis-nodes`, else `notis-api`. At start, when no `node` preference
is stored and the feed's first read fails — no answer, a refusal, or an answer not of its route's shape (→ Reading a
node's answer) — and the list has more entries, the App adopts the next one whose feed read answers — for the
session, not stored, so the list keeps governing; when none answers, the feed's own report line says *no node
answered — set one in settings*, and the settings window's `node` row is where one is typed. No first-run screen.
**In the extension no one node is talked to**: the mesh client routes each read (→ The extension → "The mesh is the
extension's first path"), and the `node` row adds a node by hand (→ The settings window).

**The shell carries the site's preview card, and the picture's URL is the seventh configured value.** After the
six tags the head carries `description`, `og:type` website, `og:site_name` Notis, `og:title` Notis,
`og:description`, `og:image` with `og:image:type` image/png, `og:image:width` 1200, `og:image:height` 630 and
`og:image:alt`, and `twitter:card` summary_large_image — the words *Reputation not for sale*; the picture `og.png` beside the client's files, 1200×630: the full-tier mark
(`HOUSE_STYLE → Tiers`) with its colours baked in as literals, Fern `#5E8C3A` on keyline `#1B2A12`, centred on Sand
`ground` `#E7DCC6` (`HOUSE_STYLE → Light`), no words, rendered from the docs site's tracked sprite
(`HOUSE_STYLE → Where the artwork lives`). A scraper runs no script and most refuse a relative image, and the base
is a path, so the build composes `og:image` as `<origin><base>og.png` from `VITE_PUBLIC_ORIGIN` — empty under the
dev server, `https://notis.fun` in the release — and a host under another origin or base edits that value with the
other six; `build-release.sh` checks it. No `og:url`, on the root or on a post's page: a scraper takes the page's own. A post's page
carries none of this block — the node removes it before injecting the post's tags (`NODE_INTERFACE → Link previews`).

**The web build's shell carries its own security policy.** The shell a web build writes holds, after its `charset`
and before `<base>`,

```html
<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; img-src *; connect-src *; object-src 'none'; base-uri 'self'; form-action 'none'">
```

— every script, stylesheet and font the bundle's own, no inline script and no inline style; `connect-src` open
because the `node` preference names any origin (→ The settings window), `img-src` because an image loads from its own
host on the reader's press (→ Content — what a card renders, and what the composer writes). The policy rides the shell,
so every host that serves the bundle serves it, and the node's tagged answer carries it (`NODE_INTERFACE → Link
previews`). The build writes it and the dev server does not, since vite's development styles arrive inline; the
extension's pages run under the browser's extension policy instead (→ The extension → "Permissions and policy, the
whole list"). `build-release.sh` checks the shell holds the policy the build writes. **A meta cannot forbid
framing**, so `frame-ancestors 'none'` is the one header a host adds: `nginx.example.conf` sends
`Content-Security-Policy: frame-ancestors 'none'` on the client's two locations, and `README.txt` names it. The
example routes `/web/p/<id>` to `GET /shell/:id` for an id of 64 lowercase hex alone, the ids the node answers.

⚠ **A `<base>` element resolves every relative URL in the document, fragments included.** A same-document
fragment reference — `<use href="#id">`, `<a href="#id">` — becomes a reference to `<base>#id`, another
document on every page but the base itself. So the client carries none: the mark is inline markup in each
header that renders it (`HOUSE_STYLE → Where the artwork lives`), and every URL the client composes from its
base is path-absolute.

## The extension

**The client bundled as a browser extension — Chrome and Firefox, Manifest V3 — with the identity held
by the extension's background and every write signed there.** It is `@dagsocial/web`'s second build
target, not a second client: the App is byte-identical between the web build and the extension build,
and only what the App is handed — the identity implementation, the lock-and-channel pair wrapped to take a
thread from the background, and the mesh client with the readers and writers built on it — the two extra pages, the bridge and the shell's values differ. The
property it serves is stated in the Scope (→ The extension slice): no hosted page, no server-held key, no
server that signs, no call home.

**The contexts, and what each may hold.**

- **The page** is the App at the extension's own origin (`chrome-extension://<id>/`,
  `moz-extension://<uuid>/`). That origin's `localStorage` is persistent and private to the extension,
  so the preferences, the pending ledger, the layout and the lock-and-channel pair between page tabs
  (→ The way into the workspace) work exactly as on the web. **The page never holds a seed.** Its
  identity module is a **proxy**: `current()` is a snapshot `{ pubKeyHex, locked, backedUp }` fetched
  once before the App constructs and kept fresh from the browser's `storage.onChanged` — which is also
  what fires `onChange` — and every other call is a message to the background. The page runs the
  workspace mode only — the standalone mode is unreachable here: a post's link names the website, since
  `link` copies from `notis-public` (→ The client is served from the node's own origin), and a thread
  followed from outside reaches this page through the bridge (→ "Links into the extension", below). **The page
  holds the extension's reader** — its libp2p node, its connections and the mesh client over them (→ "The mesh is the
  extension's first path") — one per page, started at load and stopped at `pagehide`; two pages are two readers.
- **The background** — a service worker on Chrome, an event page on Firefox — holds the identity service
  and nothing else — no connection to any node. **It may be killed between any two events, so it keeps no state in globals** and
  reloads what it needs from storage on every call. The envelope and the backed-up flag live in
  `storage.local` under `notis.identity` and `notis.identity.backedup`, the envelope the shape → The
  identity module states; a clear value there, or an envelope outside the scrypt bound (→ The identity module →
  "An envelope's scrypt cost is bounded"), reads as no identity. **`storage.local` is closed to content scripts
  wherever the browser can close it**: at every start the background calls `storage.local.setAccessLevel({
  accessLevel: 'TRUSTED_CONTEXTS' })` where `storage.local` offers the call — Chrome from 140, the floor its manifest
  names (→ "The manifest") — and the browser keeps the setting with the extension, through a stopped worker and a
  restart, so the bridge's process reads and writes nothing in the area. The background asks whether the call
  exists, never which browser it runs in. **Where `storage.local` offers no such call — Firefox — the area stays
  open to the bridge's process**: a page process taken over on a public thread page can copy the envelope and guess
  its passphrase offline, each guess at the envelope's scrypt cost; delete it, and a key never exported goes with
  it; or write the backed-up flag and the policy. **The unlocked seed lives in
  `storage.session`** under `notis.seed` — memory-only, never written to disk, cleared when the browser
  closes, and it survives the worker being killed, which is what makes the design workable. `lock`
  deletes it; closing the browser is a lock; **the lock state is per browser, not per tab.** **A seed is the
  identity's only when its public key is the envelope's `pubKeyHex`**: the envelope and the seed sit in two storage
  areas, written one after the other and from more than one page, so a seed of another key can stand beside the
  envelope. The identity is unlocked only where the seed is the envelope's — `state`'s `locked` answers that — and
  nothing signs with any other seed (→ "`sign`, in the background, in order"), and `exportFile` seals no other: a
  seed of another key there is no unlocked identity to export, never a file naming the envelope's key over another
  key's seed. A drafted key lives in `storage.session` under `notis.draft` between `draft` and `create`. Never in a
  worker global.
- **The prompt window** is a small extension page, `prompt.html`, the background opens when a signature
  needs a human — one at a time — as a popup the size and place of a wallet's: `windows.create({ type:
  'popup', width: 360, height: 420, focused: true, left, top })`, `left` and `top` placing it at the top-right
  of the last-focused browser window (`windows.getLastFocused`), under the toolbar; unplaced when that
  geometry is unknown. **Where the browser offers no `windows` API — Firefox for Android — the prompt is a tab**:
  `tabs.create({ url, active: true })`, the tab's id held where the window's would be, its close read from
  `tabs.onRemoved`, and every ending removing it and making the tab that asked active again; each rule of the prompt
  that reads its window — its id in the record, its close as a decline, its removal — reads the tab there. The
  background asks whether `windows` exists, never which browser it runs in. It shows what is being signed, derived by the background from the transaction bytes
  it was handed, never taken from the page. Approve signs; decline, Esc — wherever the focus stands in the window, its
  unlock form included — or closing the window is a decline; while an approval is under way Esc declines nothing.
  It is a surface, and every rule of `HOUSE_STYLE` applies to it: the face says `rep` and `$NOTIS`
  (`HOUSE_STYLE → Voice`); **the page is a padded column filling the popup — the lines at the top, the commit
  pair bottom-aligned, `cancel` on the left and `sign` on the right** (`HOUSE_STYLE → Interaction`), *working…*
  while it signs; the page's title is the first line, so the browser's frame names the transaction too.
- **The bridge** is a content script, `bridge.js` — the extension's one script on a web page, declared for
  the build's public thread pages, `<notis-public>p/*`, and nowhere else. **It holds nothing**: no key, no
  seed, no identity, no state between two pages. It reads nothing from storage, and sends the background two
  messages, each carrying a post id (→ "Links into the extension", below). It runs at `document_start`, in the
  top frame, and does nothing in a private window.

**The action button opens or focuses the page** — `action.onClicked` finds a tab at the page's URL and
raises it, else creates one. No `default_popup`, since one suppresses `onClicked`.

**A raise focuses a window only where the browser offers `windows`**: the action button's, the landing's (→ "Both
messages end in one act") and the prompt's each make the tab active, and focus its window where `windows` exists;
the background listens for a closed window only there.

**Permissions and policy, the whole list.** `storage` and `tabs`, and in Firefox's manifest alone `dns`, for a node's
`.fips` name (→ "The Firefox extension looks a node up by its .fips name"); an extension-page CSP of `script-src
'self'` — Chrome's default, and declared in Firefox's manifest, whose default adds `upgrade-insecure-requests` and
would turn the access point's plain-`http:` identity URL into an `https:` one nothing answers (→ "The extension looks
for an access point's node"); Firefox still upgrades an `http:` image under the declared policy — which is why the shell's theme script is a file the shell references and not
an inline script, in both builds; **no host permission for the node**, because every node answers every
origin (`NODE_INTERFACE → Cross-origin requests`) and an extension page fetches under CORS like any page, and none
for the mesh, which WebRTC and the default policy leave open;
**one optional host permission, for the build's faucet origin** — the faucet sends no CORS header
(`NODE_INTERFACE → Faucet`) and an extension context bypasses CORS only for a host it was granted, so the
`ask the faucet` press requests it before the request leaves (→ The faucet step); the manifest declares that
origin and no other, the port dropped — `https://notis.fun/*` in testnet's build — and declares no optional host
under an empty faucet base; **one host granted at
install, by the bridge's match** — `<notis-public>p/*` with the port dropped, since a Firefox match pattern
takes none and a pattern without one matches every port in both browsers — shown by the browser at install,
revocable by the reader, and revoked it leaves the website behaving as it does for anyone; **what the reader
sends, declared to Firefox** — `personalCommunications` for what the reader publishes, a post or a reply and the
signed acts around them (a like, a vouch, an invite, a withdrawal, a name), and `financialAndPaymentInfo` for a
credits send, both required; the public key rides each of them, each read as `viewer` and the faucet's request; the ids
of the posts a list names and the reader lacks go to the nodes in turn, with no key beside them (→ "The resolve"); the
reader's handshake carries a height and a key made for the page, never the reader's (`NET_INTERFACE → Readers`), and
the page forwards the ordering-block gossip and asks the nodes it holds for others (`MESH_INTERFACE → Block gossip`,
`→ Discovery`); the access point's identity URL is read with nothing of the reader's beside it, and only after a
check no node answered (→ "The extension looks for an access point's node"); a node's `<npub>.fips` name is asked of
the system's resolver, and only for a node nothing else reached in a check (→ "The Firefox extension looks a node up by
its .fips name"); and beyond that nothing leaves the browser: no telemetry, no error report, and the secret key never. The debug log stays at the page's origin, and a debug file
leaves the browser only by the reader's own save or copy (→ "The debug log"), so what Firefox is told of is unchanged.
An `update_url` in Firefox's manifest alone (→ "The Firefox build ships signed as well").

**The manifest** is one template and two emitted files. Common: Manifest V3, the repository's version,
the action with no popup, the permissions above, the bridge as the one `content_scripts` entry — emitted when
the build's `notis-public` is not empty, absent otherwise — the mark at 16, 32, 48 and 128 px as PNG
(`HOUSE_STYLE → Where the artwork lives`: the files are tracked, the pipeline is not). Chrome: a
service-worker background, a minimum of Chrome 140, the first whose `storage.local` takes `setAccessLevel` (→ "The
contexts, and what each may hold"), and a pinned `key` — the RSA public key tracked in the
manifest emitter's Chrome overlay, public by nature — so the extension id is stable and derived from the key.
Firefox: `dns` beside the common permissions, an event-page background,
`content_security_policy.extension_pages` `script-src 'self'` (→ "Permissions and policy, the whole list"), and
`browser_specific_settings` — under `gecko` the id `extension@notis.fun`,
a minimum of Firefox 140, the `update_url` (→ "The Firefox build ships signed as well") and
`data_collection_permissions` with `personalCommunications` and `financialAndPaymentInfo` required; under
`gecko_android` a minimum of 142. **140 is the first Firefox with the built-in consent for declared data**, and an
add-on installable below it owes a consent screen of its own; 142 is the same release on Android, and the
extension runs in Firefox for Android from it: a reader there posts, replies, likes and vouches, each signed silently
under `don't ask` (the user, 2026-11-17, Waterfox for Android). A signature that needs the prompt opens it as a
tab there, since Firefox for Android offers no `windows` API (→ "The contexts, and what each may hold"; the user's
credits send, 2026-11-17).
`optional_host_permissions` (from 128) and content-script hosts granted at install (past 127) both hold at 140.
The id and the `update_url` are constants of the emitter's Firefox overlay, the same in every build.
**`optional_host_permissions` is written by the emitter**, for both browsers, from the build's faucet base: the
origin with the port dropped and `/*`, by the module that derives the bridge's match, and no key under an empty
base.
**The background is one classic file with no `import`**, built in lib mode, so both browsers run it as
they are; the bridge is built the same way.
**The build carries its commit.** The extension build writes the commit it was built from into the bundle, beside the
repository's version, which the manifest carries alone, since a manifest's version is numbers: forty lowercase hex,
`-dirty` appended where a tracked file differs from the commit. **A build from `git archive` names the same commit as a
build from a checkout**: a tracked file holds `$Format:%H$` under `export-subst`, which the archive expands, and a
checkout takes `git rev-parse HEAD` where the file still holds the placeholder — so a rebuild from the source archive
equals the release's files (→ "The Firefox build ships signed as well"). The web build carries no commit.

**The seed list, the faucet's base and the network's name** are the per-network facts the build carries, all in the
shell (→ The client is served from the node's own origin): `notis-nodes`, testnet's two nodes — notis.fun's and
node02's — and mainnet `[]` until there is one; `notis-faucet`, testnet
`https://notis.fun/testnet/faucet`, mainnet empty; and `notis-network`, the network's own name — `VITE_FAUCET_BASE`
and `VITE_NETWORK` overriding theirs as `VITE_NODES` overrides the list. They live in the extension's build
configuration, never in `@dagsocial/types`. **The build's `notis-public`** — testnet `https://notis.fun/web/`,
`VITE_PUBLIC` overriding it — is the origin `link` copies from, the one the bridge is declared for, and the
prefix the background checks the bridge's sender against; an empty one builds an extension with no bridge and
no links row. Testnet's `notis-nodes`, each entry a node (→ The client is served from the node's own origin → "The
three later tags"):

```json
[
  { "notisId": "68112eb3027cf9649a2ebc7f5caa48dbaf7fdb77ad3b1427176767ed2bf50d09",
    "addrs": ["/ip4/64.176.70.50/udp/9733/webrtc-direct/certhash/uEiAHocoutEO27UicmZa5J6i7mvNBHjnfOtnAeSTMAR0Ezg/p2p/12D3KooWGpbmMichyTNz56FYsZd8W5rok6JaggtBaXKNqXsdQ8sa",
              "/ip4/70.34.243.81/tcp/443/tls/ws/p2p/12D3KooWGpbmMichyTNz56FYsZd8W5rok6JaggtBaXKNqXsdQ8sa",
              "/fips/npub1lpxz9sucre2dap6u9pa87hyp7hxqkgr73f453809kjy5jjxc52es02zp2u/p2p/12D3KooWGpbmMichyTNz56FYsZd8W5rok6JaggtBaXKNqXsdQ8sa"],
    "api": "https://notis.fun/testnet/api" },
  { "notisId": "e6380c4a6f836f44d6076cde32c8226324b159ef1d909e88dcafdd96a5ca9e72",
    "addrs": ["/ip4/65.20.105.28/udp/9733/webrtc-direct/certhash/uEiANgUbw3RldQddGIXGt_xk6i52NPumh1hAIG2nMKkHQRQ/p2p/12D3KooWRK3WSeTr9LZQtEVz1FsdmfMMbZk59qJwpv5dW4ECrKvq",
              "/fips/npub18a05fdxfc2hud89tycw85dvz2xvh00hspd9n2smh74ujvqrlfunsea3krv/p2p/12D3KooWRK3WSeTr9LZQtEVz1FsdmfMMbZk59qJwpv5dW4ECrKvq"],
    "api": "https://node02.notis.fun/testnet/api" }
]
```

A certhash is the node's for the life of its key while its mesh directory is kept (`MESH_INTERFACE → Transports →
"The WebRTC-direct certificate persists"`); a node whose certhash changed is reached at its API base until a release
names the new one. notis.fun's second address is its secure WebSocket, on port 443 of an IPv4 address of its own
(`MESH_INTERFACE → The IP certificate`): the client dials it after the WebRTC-direct address (`MESH_INTERFACE → The
client's node list → "The secure WebSocket is the fallback"`), and its certificate renews with no change to the address.
Each node's last address is its FIPS address (`MESH_INTERFACE → FIPS`), which the client dials only when the node's other addresses failed and a link is up (`MESH_INTERFACE → FIPS →
"A reader links when a node's every other address failed"`); a node's npub is its for the life of its `fips.key`.

**The mesh is the extension's first path.** The page reaches nodes by key over libp2p through the mesh client
(`MESH_INTERFACE → The client's node list`), the client's own `src/mesh/`, which the extension build alone hands the
App: one reader per page — a key made for the page, `net`'s reader options and handshake (`NET_INTERFACE → The
browser entry`), with `fips` (`MESH_INTERFACE → FIPS → "A reader links when a node's every other address failed"`) — started at load with the seed list's nodes as its first contact (`MESH_INTERFACE → Discovery →
"First contact"`), beside the nodes it remembers (→ "What the extension remembers") and the reader's own node (→ The
settings window). **A node of the seed list is one entry, reached two ways**: over the mesh at the addresses the list names,
and at its API base over HTTPS. **A read goes to a node its need allows over the mesh, and to an API base only when no
such node is reached over the mesh** (`MESH_INTERFACE → The client's node list → "A routed read goes to a node its need
allows"`); before the client's first check ends a node it started from serves any read, since a verdict never blocks
one (→ "The verified tip"). Every reader that takes a fetch — the App's, the light client's, the resolve's — takes the client's,
which sends a `notis-mesh://` URL over the connection it holds (`MESH_INTERFACE → The mesh URL`) and an API base's URL
over the page's `fetch`; every answer is the node's, read as over HTTPS. **A write goes to one node and, with no
answer, to the next**: the same bytes, the nodes reached over the mesh first and then the API bases, in the client's
order, and the first answer of any status is the write's (→ The wallet → "Nothing retries a rejection"). With no answer
from any node, or none to send to, the write waits for a node and goes out at the first answer (→ The wallet → "A write
no node answers waits"). A resend is
safe because a node answers a transaction its pool already holds as held (`NODE_INTERFACE → Service Layer Architecture
→ "A transaction the pool already holds is answered as held"`); one confirmed between two sends is refused by the
second node, its input spent, and the flight reads that refusal until the post or the box lands. The faucet is no node
and is reached at its base alone (→ The faucet step).

**The extension looks for an access point's node.** The page starts its mesh client with `LOCAL_IDENTITY_URL`
(`MESH_INTERFACE → Discovery → "A node the access point answers"`), so a reader on a box's access point with no other
network finds the box's node at the end of the first check no node answered, and reads, writes and follows the gossip
through it as through any node; the verified tip names one witness while it is the one node reached. The hosted web
client reads no such URL: an HTTPS page cannot read a plain-`http:` one.

> ⚠ **AHEAD OF CODE (2026-11-29).** The extension hands its mesh client no lookup and asks for no `dns`: the lead
> below leads `src/extension/`'s wiring of `chrome.dns`, and so do the sentences naming `dns` or a `.fips` lookup under
> "Permissions and policy, the whole list", "The manifest", "The debug log", "The debug file" and the settings window's
> "The debug row".

**The Firefox extension looks a node up by its .fips name.** Where the browser offers `chrome.dns.resolve` — Firefox,
on the desktop and on Android, under the `dns` permission its manifest asks for (→ "The manifest") — the page hands its
mesh client a lookup that asks it with `disable_trr`, so the system's resolver answers and the browser's own
DNS-over-HTTPS resolver never does: a reader on a network whose only way out is a FIPS gateway, or under fips2go, reaches
a node by its `<npub>.fips` name when nothing else reached it (`MESH_INTERFACE → FIPS → "A reader looks a node up by its
.fips name when nothing else reached it"`). Chromium offers `dns.resolve` in its Dev channel alone, so its build takes no
`.fips` path, and neither does the hosted web client, which has no `dns` API.

**A page's first node reads the feed again.** A page whose feed found no node before its first check reached one reads
the feed once more when it does — the access point's node found or dialled from memory, or a seed answering late — and
the next listing that answers lands as a refresh does (→ "A failed listing draws the cache"). Only the page's first
node asks it: a node reached again later, on a page whose feed has answered, reads nothing. **Until the page's first
check has ended, the feed's no-node line reads *searching for a connection…***; after a first check that reached no
node — the access point's identity URL read and unanswered included — it reads as a failed listing does.

**The page's first node reads the reader's own state again.** A page whose read of the reader's own state — the two
listings, `/status`, the vouch set and the escrow, the bonds, the reader's name (→ Reading the feed and threads → "No
answer overwrites a newer one") — failed before its first check reached a node reads it once more when that node is
reached, beside the feed, and each piece lands as any read of it does. A page whose read of it answered reads nothing
then; an identity loaded later reads its state as an identity change does (→ The identity module).

**The mesh client's faults reach the page's console.** The extension hands its mesh client a log that writes each line
to the page's console as an error: a check that threw, a state listener that threw, an accepted gossiped block with no
value kept against it (`NET_INTERFACE → Inbound Processing → "A gossiped message is decoded once"`). A client handed no
log logs nothing, so the extension never starts one without it. Each line is also an error event in the debug log
(→ "The debug log").

**Every answer is read under its route's cap.** Each read the light client makes — `@dagsocial/nipopow-client`'s,
which the command line and the extension both run — and the resolve's batch read (→ "The resolve") is read, over the
mesh or over HTTPS (`MESH_INTERFACE → The node endpoint`), as every client's read is (→ Reading a node's answer): under its route's cap and the one deadline, through
`@dagsocial/node-reads`, the proof route's cap computed by the light client from the `m` and `k` it asks.

**The verified tip.** The extension checks the chain it reads: the mesh client's check proves the network once — a
NiPoPoW proof from each node it holds, verified against the build's own profile and the best kept
(`NIPOPOW_INTERFACE → The trust model`) — and then follows the tip by the ordering-block gossip, each block held to the
stateless checks and linked onto the chain the client holds, a proof asked again only for a tip that chain cannot place
(`MESH_INTERFACE → The client's node list → "A check"`, `→ Block gossip`). The verifier is `resolveTip` of
`@dagsocial/nipopow-client` — the code the command-line light client runs, never a second implementation of a trust
decision — inside the mesh client the extension build alone hands the App, as the identity proxy is; **the web build
is handed none**, since a verifier served by the host it checks says nothing about that host. **A tip run** runs a
check and takes the verdict, the anchor and the chain's name from the client's state after it: at start, on a press of
the status corner, every ten minutes while the tab is visible — a tab that becomes visible again runs one only when the
last began ten minutes ago or more — and when a name check asks for one (→ "The verified names"); one at a time, a
trigger during a run being that run; a run that ends without a verdict leaves the corner where none has returned;
nothing is stored but what the mesh client remembers (→ "What the extension remembers"). The client's own checks between runs (`MESH_INTERFACE → The client's node list → "A check"`) route
reads and move no verdict. A check asks `GET
/nipopow/proof/24/20` — the tool's `DEFAULT_M` and `DEFAULT_K`, imported with `resolveTip`, never a second copy
(`CONSTANTS → Client defaults`; `NODE_INTERFACE → Nipopow`) — of each node it reads a proof from, over the mesh, or at
the node's API base where it holds no connection to it (→ "The mesh is the extension's first path"), each under the
tool's ten-second timeout. **A node is one witness**: a node of the seed list is one entry whether it answers over the
mesh or at its API base, and the pairing of a base with a key is the build's word, as the list itself is. **The
verdict** is a pure function of the client's state after a check, the first row that holds:

| The client's state after a check | Verdict |
|---|---|
| no check has ended | `thin` · *no-proof* |
| the reader's own node disagrees with the evidence and the reader has not answered, a chain seated or not (`MESH_INTERFACE → Discovery → "A node added by hand"`) | `refused` · *your-node*, naming which of the two disagreements it is |
| no chain is seated and no node answered a proof | `thin` · *no-proof* |
| no chain is seated, and a proof answered did not decode or did not verify | `refused` · *invalid-proof* |
| no chain is seated, and every proof answered says its chain is shorter than `m + k` | `thin` · *too-short* |
| no node names a tip on the chain and one or more name one off it, the chain the kept one (`MESH_INTERFACE → What the client remembers`) | `thin` · *not-continued* |
| a node names a tip off the chain's last `k` headers (`MESH_INTERFACE → What the client remembers → "The agreement counts"`) | `thin` · *split* |
| fewer than two nodes name a tip on it | `thin` · *one-node* |
| two or more do | `verified`, with the count |

A node counts without serving a proof of its own, since a proof carries no challenge and any node can serve one it
copied; a seated chain stays seated through a later check whose proofs fail.

**The verdict is total by itself**: a state whose counts are not non-negative integers reads as no check ended —
decided here, never on what the client is known to fill. A node's bad proof never refuses the chain: it thins the
verdict where the second witness is gone, and the client holds the node out as its evidence names (`MESH_INTERFACE →
The client's node list`). Which of these a node's failure is comes from the result's `refuseCode` — `unreachable`,
`too-short`, `http`, `invalid`, a closed set the tool fills from the route's documented answers (`NODE_INTERFACE →
Nipopow`) — never parsed out of the sentence beside it. **It warns and nothing more**: no read is blocked, no write
but a send to a handle (→ "The verified names") and, while the verdict reads *your-node*, every write that can wait
(→ The wallet → "A write no node answers waits"); the client routes reads away from a node its check found behind or
caught (`MESH_INTERFACE → The client's node list → "A routed read goes to a node its need allows"`), and the status
corner is where the verdict shows (→ The status corner). What a verdict says is the trust model's and no more: headers
and work, never a body; nothing about a balance, a name or a post the page shows — the loaded key's own two figures,
the names the page shows and each post's binding to its author are the exceptions, below; nothing with fewer than two
nodes answering; and two nodes under one operator and one DNS zone answer for one box lying, not for the operator.

**What the extension remembers.** The mesh client's memory (`MESH_INTERFACE → What the client remembers`) is one record
in the extension page's `localStorage` under `notis.mesh.memory.<network>`: the genesis it was kept under, the kept
proof as base64 of its encoding and the known nodes, a `local` node with its mark. **The answered branches are kept apart from it**, each its
competing proof as base64 under a key of its own beside the record, written when the reader answers and when the branch
it names grows — never at every check — through the same lock, and cleared with the record. It is read at load — a record kept under
another genesis than the one the build's profile pins, or one that does not parse, is cleared and the page starts as a
first-time client — and written after every check through one lock, `notis.mesh.memory`, so two pages write in turn
and the kept proof only moves forward; the reader's *continue* replaces it. The web build keeps none, and
`build-release.sh` refuses `notis.mesh.memory` in its bundle.

**The chain's name.** A tip run answers `chain` beside its verdict and its anchor: the hash of block 1 the client's
chain keeps — the first header of the proof that seated it, the header `verifyProof` holds to the profile's
`genesisId` where one is pinned (`NIPOPOW_INTERFACE → verifyProof`), the tool's `genesisHash` for that proof. It is
non-null whenever the client's chain is seated, under `verified` and under `thin` alike: naming a chain takes a proof that verifies,
not a second witness. It names the post cache (→ "The post cache") and the waiting view
(→ The wallet → "The waiting view"), and nothing else reads it.

**The verified figures.** The extension proves what a node lists for the loaded key — the node the client routes the
run to, which answers each of its reads — **the plain
listings**, `GET /karma/:key` and `GET /credits/:key`, the confirmed state the profile's rep and the wallet's balance
stand on — against the state the verified chain committed, **the key's holdings read whole, by range**, and says
beneath each figure what does not hold, and what the figure is where it is not the plain listing's: the figures are
the views', the node's word (→ The wallet → "The spendable views are the node's pending view"). **The anchor**: a tip run answers `{ verdict, anchor, chain }`, `anchor` being the two ends of the client's chain —
its tip and the header `k − 1` below it, the suffix head a proof of that tip carries — non-null when and only when the
verdict is `verified`: each header PoW-verified and linked by the proof or the gossip that brought it
(`MESH_INTERFACE → The client's node list → "The client's chain"`). **It moves with the chain**: a block the gossip
links moves both ends by one, and a check that seats another chain answers a new anchor; a node proves at those
heights while they are in its proof window (`NODE_INTERFACE → "A height of the proof window with no kept root is served
from the store"`). The App holds the anchor beside the verdict, written by the tip run that writes it, cleared with it; nothing is stored. **The run** is `proveFigures`
of `@dagsocial/nipopow-client` — the code the command-line light client runs — which reads **what the key holds, by
range**, and judges **the plain listing** — read whole beside every read of the view its row shows — against it, in
this order: at `suffixHead.height`, against its
`stateRoot`, the key's identity record under `identityKey` (`TYPES_INTERFACE → The tree keys`) and the range of each
ledger whose listing the run is handed — `karma`, `credit` — page by page until the range ends
(`NODE_INTERFACE → AVL+ State Root`, the range route; `CONSENSUS_INTERFACE → The holdings page`); the same ranges at
`tip.height`; then one `GET /blocks/current`, `heightAfter`. **A range read leaves nothing out** — each entry's next
key is authenticated — so the two reads are what the key holds of a ledger, whole, at each height. **A ledger is read
up to `LEDGER_READ_MAX` boxes** (`CONSTANTS → Client reads`): a range that runs past it, at either height, ends
that ledger's read `unproven`, its verdict naming the bound — a tip a node mined over a tree of its own making holds a
run to no more — and a key that keeps its boxes consolidated stays far inside it, the holder being the one who pays
for many small boxes (one rent each, about 300 inputs a transaction). The command line reads the listing it judges
itself (`fetchListing`, keyset page by page), held to the same bound: a ledger listed past it fails the listing.
**A listed box is `proven`** when the key holds it at `suffixHead` and at `tip`, in the ledger it was listed under,
with the value and the lock the listing gives — the range a box was read from fixes its owner and its type, so a
node that lists another key's real box, or the wrong ledger's, gets nothing for it. Otherwise: `young` —
held at `tip` and not at `suffixHead`: real, inside the region a reorg can still move; `unchecked` — not held at
`tip`, and `heightAfter` above `tip.height`: a block landed since the anchor, the next run decides — so a landing's
own re-read, proven against the anchor standing, reads its new box *not checked yet* until the next verified tip;
**`absent`** —
not held at `tip`, and `heightAfter` equal to `tip.height`: listed at a height the chain's state does not hold it at, **the
node lists what the chain does not hold** (the anchor predates the listing, so the listing node's height at the listing
was at least the tip's, and a node whose height fell between the reads shows as `unchecked` or a proof failure on the
next run, never as a false `absent`); **`unlisted`** — held at `tip`, named nowhere in the listing of its ledger, and
`heightAfter` equal to `tip.height`: **the chain holds what the node did not list**, a class of the run's own beside
the listed boxes', its value summed apart from theirs — exact for the reason `absent` is: no block landed between the
anchor and `heightAfter`, so the listing was read at the tip's own height, where the key's unspent boxes of a ledger
are its range's. **`undecided`** — held at `tip`, named nowhere in the listing of its ledger, and `heightAfter` not `tip.height`: a
block landed since the anchor and may have spent it, as the reader's own transaction spends its inputs, or the node
withheld it. The run cannot say which, and **it says that much** — the node chooses what `GET /blocks/current`
answers, so a class that fell silent there would be the node's to switch off; the next run under a fresh anchor
decides; `unproven` — a listed value or lock that is not the held box's — a box's value and lock are fixed
by its id — and **an id the listing names more than once**, in either ledger, from its second place on: the chain
holds a box once, so a listing that counts it twice lists what no proof backs; and every box of a ledger, or the
record, whose read fails — a `stateRoot` other than the header's at `suffixHead`, a refused lookup, a page or a value
that does not decode; `no-proof` — nothing served, a height outside the node's proof window among it (`NODE_INTERFACE → "A
height of the proof window with no kept root is served from the store"`). **A `stateRoot` other than the header's at `tip` is no failed
proof**: the node holds another block at that height — its tip was replaced since the anchor — and proves nothing
under the anchor's root, so the ledger's read is `stale` and every listed box of it `unchecked`, until the next
verified tip. **Each ledger's read carries a status of its own beside its boxes'** — read, `unproven`, `no-proof`,
`stale`, or not read — so a failure under an empty listing, where no box stands to carry it, is said.
**A box the key holds at `suffixHead` and not at `tip` was spent since, and is in
no figure.** The record is `proven` or `null` at `suffixHead` — the same `null` the node values — or
`unproven` / `no-proof` by the same rules. **The valuation** is `effectiveKarma` over the proven karma face total and
the proven record **at the plain karma listing's own `height`** — the height the node computed that listing's
`effective` at — so an unchanged state reproduces that `effective` exactly. **That height is the node's word, and is taken only from
`tip.height` to `heightAfter`** — a listing read after the anchor is no older than it and no newer than the height the
node answers next, the lower bound alone where `heightAfter` is unread: a listing valued at any other height has no
valuation, as one whose `height` is no block height has none, since a stale identity valued before its decay would
reproduce the node's own inflated number. The lower bound is the client's own, and the valuation only falls as the
height rises, so no listing values a rep above what the anchor's tip gives; the upper bound is the node's word;
the proven spendable sum is the balance row's rule over the
`proven` credit boxes, each lock read from the proven candidate. Both remainders are non-negative by construction: the
proven set is the listed set less what is younger than `suffixHead`, and a record proven there has clocks no later than
the live one. **It proves a listing read after its anchor, and never one read before it** — the order is what makes
`absent` exact: the anchor predates the listing, so the listing node's height at the listing was at least the tip's,
where a listing read before the anchor may name a box spent since, which the chain rightly no longer holds. **It
runs**, in the extension build alone and only with an identity and an anchor: right after every tip run that ends
`verified`, **reading the reader's plain listings first, beside their views** — `/karma` always, `/credits` while the
wallet window is open — the rows taking the fresh figures in place (`HOUSE_STYLE → Motion`); and after every read of a
view while an anchor stands — a window opening, its `↻`, a 2xx of the reader's own spend, a landing, an identity or a
node change — each of which reads the plain listing beside the view, after the anchor already. **A listing not read after the current anchor is handed to the run as not read** — never as an empty
one, under which every box the key holds would read `unlisted` — and its row, where one is on screen, reads muted
*not checked yet*: the run reads nothing of that ledger. Each plain listing is read whole, following `next` (→ "Paging
is keyset, never offset"); the plain karma listing's first page's `effective` is what the valuation reproduces, and
the row's number is the rep view's (→ The profile window). One run in flight; a listing or an anchor that moves during a
run marks one more run, started when it ends; a result for a listing no longer standing beside its row's view, or under
an older generation, is dropped; a run in flight keeps the line it had. **A run is total**: an answer of any shape from the node — a body that
is not the route's, a `proof` that is not a string, a key that is not 64 hex, bytes the lookup cannot parse — ends in a
status (`unproven`, or `heightAfter` unread), never in a thrown run, because a run that does not end writes no line, and
a figure with no line reads as proven. **A run ends**: a request a run would make later than 60 seconds after it
began is not sent and reads as not served, so a node that paces its answers — a page an entry, each held to the
request's timeout — reads *the node served no proof for …* and cannot keep a row without a line. **What it says** is one
muted line beneath the figure — the element the balance row's locked line is — **and only when something is not whole:
a figure every box of which proved reads as it reads without a verifier.** The lines, the first that holds: **none** in
a build with no verifier; *not checked — the
chain is not verified* while the verdict is `thin` or `refused` and no result stands — a verdict or a run not yet
returned shows nothing; muted *not checked yet* where the run did not read the ledger, or proved a listing no longer
standing beside the row's view — never a figure of
*0 proven* for it; **clay, and the figure clay**, when a box, the record or the ledger's read is `unproven` or a box
is `absent` or
`unlisted` — *the node lists 12.5 $NOTIS the chain does not hold* when any is `absent`, else *the chain holds 12.5
$NOTIS the node does not list* when any is `unlisted`, else *this node's proof of the balance did not verify*, for rep
*… lists 5 rep …*, *… holds 5 rep …* and *… proof of your rep …*; muted *the node served no proof for 12.5 $NOTIS* (*… for
your rep*) when a box, the record or the ledger's read is `no-proof` — *… for the balance* where no listed box gives
an amount; muted *not checked yet* when a box is `undecided` or the ledger's read is `stale`; **nothing** when every
listed box is `proven`, the valuation equals the plain listing's `effective` and the row's figure is the plain
listing's own, and nothing over an empty listing whose ranges the run read with no box `unlisted` or `undecided`, its view empty
too; else muted *87.5 $NOTIS proven at block 9005 · 12.5 $NOTIS landed since* (`young`) · *… · 12.5 $NOTIS not
checked yet* (`unchecked`), both when both, *proven at block* naming `suffixHead.height`, for rep *87 rep proven at
block 9005 · 5 rep landed since*; and last, where the row's figure is not the plain listing's, *… · 75 $NOTIS to spend
in the next block, by this node's word*, for rep *… · 82 rep to spend in the next block, by this node's word* — the
view's figure, which no proof covers, named beside what was proven. The plain listing's `effective` is valued at the
tip and the view's at `tip + 1` (NODE_INTERFACE → UTXO queries → "`pending=1` answers the pending view, as admission
spends from it"), so the clause can stand with nothing pooled — in the block a stale key's decay period turns — and
it never calls the difference a pending spend. **An empty listing takes these lines as any listing does** — that the key holds nothing is the node's claim, and the
range decides it: the line stands beneath the faucet step or the words standing there, with no figure to turn clay,
and only the ledger's own facts speak under it — its read, a box `unlisted` or `undecided`, and for rep the record and
the valuation.
**The line never replaces the figure** — the balance row's spendable sum and the rep row's `effective` are the
views', in every state; the run proves the plain listings beside them, and the line describes the two. The two weights are the corner's
(`HOUSE_STYLE → Gold and clay are not interchangeable`): a heads-up is the line alone, the full rule the line in clay
and the figure in clay (→ The wallet window, → The profile window). **What it means** is the key's holdings of each ledger read, whole, at the two heights:
every proven box is real and the key's, and a node that withholds a box from its listing is never without a line: in
clay on a run it answers the anchor's own height to and proves the tip's range under, and muted on every other —
*not checked yet*, or *the node served no proof for …* where it serves none.

**The verified names.** The extension proves every handle it shows, and every handle it sends to, against the state the
verified chain committed — the figures' anchor, their proofs and their order. **A check** is `proveName` of
`@dagsocial/nipopow-client` over a claim: a **label** — a key and the name a row carries beside it — or a **typed
handle** alone. In this order: **the lookup**, read inside the check and so after the anchor — `GET
/usernames?owner=<key>` for a label, `GET /usernames/<name>` for a handle (`NODE_INTERFACE → Usernames`); **the box** its
answer names, proven at `suffixHead.height`, once more at `tip.height` when excluded there, and one `GET
/blocks/current` when excluded at both; **the checks on the proven value** — every check a figure's box takes up to its
decode, then a `boxType` of `username`, and for a label **the `owner` the claim's key and the name's bytes the claim's
name exactly** (a name is shown as typed, so the name shown is the name committed), for a handle the name's canonical
form the typed name's (`TYPES_INTERFACE → Content limits`) and the `owner` the answer's. A live box carrying both is the
binding, since a name is unique on its canonical form and an identity holds at most one (`NODE_INTERFACE → Username
records`). **The statuses**: `proven` — included at `suffixHead`, every check holding; `young` — excluded there and
included at `tip`, every check holding; `unchecked` — excluded at both and `heightAfter` above `tip.height` or unread;
**`absent`** — excluded at both and `heightAfter` equal to `tip.height`: **the node points at a box the chain does not
hold**, exact for the reason a listing's `absent` is, since the lookup follows the anchor; `unproven` — a proof that
fails, a value that does not decode or hash to the box id its key carries, a `kind` or `boxType` not a username box's, an owner or a name
not the claim's, and — with no request — a label whose key is not 64 hex or whose name is not a well-formed name
(`TYPES_INTERFACE → Content limits`), since no box can carry it; `no-proof` — the lookup or a proof not served; `none` —
the lookup answered 404, or — with no request — a typed handle that is not a well-formed name, which no one can hold.
**A handle reads as it
reads without a verifier while no check has decided it, and under `proven`, `young` and `unchecked`; under `absent`,
`unproven`, `no-proof` and `none` it is clay** — the node showed a name the chain does not back, or could not back one
it showed (→ The identity display, → The author window). **It runs** in the extension build alone and only with an
anchor: every pair on screen right after every tip run that ends `verified`, and a pair when it first appears on a
surface, against the anchor standing. **A check that ends `unchecked` asks for one tip run and runs again on its
result** — a block landed since the anchor, and a fresh anchor makes the next answer exact; a second `unchecked` waits
for the next run. A clay pair is checked again at every verified run. One batch in flight, a trigger during it marking
one more; a node change drops every result with the generation it bumps; a result under an older generation is
dropped; a tip run that ends `thin` or `refused` keeps them — each is a fact about the verified anchor it was proven at,
and dropping one would turn a lie's clay back to ink while a second node is gone. **A check is total**, as a run is
(→ "The verified figures"). **A send to a handle is checked at the press** (→ The wallet window): `proven` goes to the flow,
to the key the proven box names; `none` is *no one holds that name.*; `unchecked` and `young` take one tip run first —
the anchor standing may be minutes old — and the check against its anchor decides: `proven` to the flow, a second
`unchecked` *@bob is too new to check yet.*, and a `young` **refused**, *@bob is too new to send to by name — send to a
key instead.*, with no key beneath the field. The tip's `stateRoot` stands beneath its own header alone
(`NIPOPOW_INTERFACE → The trust model`), a block the node answering the lookup can mine over the honest tip with a root that binds
the name to a key of its own, so a name is sent to by key until it is `k` deep. Every other status refuses and nothing
is signed; with no anchor the press asks for a tip run and waits for its verdict, and `thin` or `refused` refuses.
**What it means**: a handle in ink is one no check has caught — under `proven` it stands beside the key whose box the
verified chain holds under that name at `suffixHead`, `k` deep; under `young`, beside the key the tip's `stateRoot`
binds it to, with the tip's own header the only work behind it — the answering node's word as much as the chain's, which
is why a send refuses it; under `unchecked`, beside a box no anchor has reached yet. A node that shows a key bare, or
answers *no one holds that name.* for a held one, is not caught — omission is what reading both nodes as a union is for — and a name burned in
the last `k` blocks still proves for its old holder, as a box spent since `suffixHead` still proves there.

**The light read.** The extension reads every list of posts as ids with the node's word: the feed, the author window's
list and a thread — its first page, its `↻` and its `more` — ask `light=1` (`NODE_INTERFACE → Posts → "A light row is a
post's id and the node's word"`). **A light page is held to its shape**: every row of every list of the answer is a
`LightJson` or a `WithdrawnJson` with each field of its type — an id of 64 hex, at most one parent, counts that are
non-negative integers, a name that is a well-formed one (`TYPES_INTERFACE → Content limits`) or none — or the answer is
not a page, and the read fails as one the node did not answer: the list's error line, and for a thread the cache
(→ "The post cache"). A node that does not speak the form shows that line and no post. **Each row is taken field by
field**: what a row carries beyond its type's fields is not kept. **A row the cache holds is a card at once**: the post's text, author, parent, type and transaction id from the
entry, bound when it entered, under the row's `status`, block position and time, `likeCount`, `descendantCount`,
`authorName` and `likedByViewer`; nothing of it is checked again and nothing is asked for it. **A withdrawn row** renders
as the withdrawn card does (→ The withdrawn state). **Any other row stands as a slot** where its card will stand — in a
thread at the depth its `parentRefs` gives — showing what the row carries and no more: the handle when it names one, the
time and the counts, in `inkMute`, with no text, no key and no control (`HOUSE_STYLE → Motion → "A slot holds a post's
place"`). **The name on a slot is the node's word, unchecked**: a name is proven beside a key (→ "The verified names"),
and the key arrives with the post. A slot's id goes to the resolve (→ "The resolve"), and the slot becomes the card or
leaves. **Of a thread's answer the subject and `descendants` are resolved**; a pane draws neither `ancestors` nor
`pending`, which give ids and nothing more. **Every list read is the reader's act** — the start, a `↻`, `load older`,
`more`, a window opened, a change of identity — so a slot fills or leaves only inside a read the reader began
(`HOUSE_STYLE → Motion → "A read the reader asked for may move what it is landing"`). The web build asks no `light` and
draws no slot.

**The resolve.** The posts a list lacks are read by id, from the nodes in turn. **The nodes** are the client's order
for an older read — the nodes it reaches over the mesh, then the API bases of the rest (→ "The mesh is the extension's
first path") — duplicates dropped, two bases that differ by a closing `/` being one. **A request** is `POST /posts/batch` with
`tx=1` and at most `BATCH_READ_MAX` ids (`NODE_INTERFACE → Posts → "The batch read answers posts by id"`; `CONSTANTS →
HTTP view bounds`), **and carries no `viewer`**: a node learns the ids a reader lacks and never whose reading it is. **A pointer walks the nodes**: a resolve's first requests go to the node at the pointer and
the ones after it, one each, and the pointer moves on by as many as they leave — round robin across the requests of a
resolve and across resolves, one begun while another is in flight among them. **An answer is read by id**: of the rows
a node sends, the first under each id the request asked, and no other row, go through the post check as one batch
(→ "The post check"). **A node serves an id** when its row is `bound`, well-formed (→ "The post check") and carries the
post's text: the post enters the cache, and every slot standing under that id — in the feed, an author window, a
thread — becomes its card, the figures the slot's own. **A node does not serve an id** it leaves out, answers
`unserved`, `unbound`, withdrawn or with a row that is not well-formed, or whose request fails. **The ids a round
leaves unserved go as new requests, each to its next node**, until every id is served, every node has been asked for
it, or `BATCH_RESOLVE_MS` (`CONSTANTS → Client defaults`) has passed since the resolve began — one limit over all its
requests. **A request the limit beats is aborted**: a resolve leaves none open behind it, and a node that never answers
holds no connection of the reader's past the limit. **A `bound` placeholder is kept
while the rest are asked for the text**, and where none has it the card reads *content not on this node yet*, as a
placeholder's does. **At the end** a slot no node served leaves, with no line — no node said anything of its text — and
one some node answered `unbound` and no node bound leaves and is counted at its list's head (→ "The post check").
**A report counts the posts that stand**: where a `↻` or a `load older` said how many posts it brought — *4 new
posts*, *3 older posts* — a row among them whose slot leaves comes off the count as it leaves, and the line reads
what is left, *no new posts* or *no older posts* at none (`HOUSE_STYLE → Motion → "A read the reader asked for may
move what it is landing"`). A line anything else has written since is not rewritten. A thread's `↻` reports the change
in the node's own count of replies, which a leaving slot does not move.
**One resolve serves every list**: an id asked for is not asked again while its answer is awaited, and an answer lands
wherever a slot stands under its id; one that returns after a change of identity lands nowhere and enters no
cache (→ Reading the feed and threads → "No answer overwrites a newer one") — the read that change starts asks again.
It is the extension build's alone: the web build names no `posts/batch`.

**The post check.** The extension shows a post only when the transaction that created it binds it. Every row
that carries a post's bytes — each row of a batch answer (→ "The resolve"), the single post read's, asked with `tx=1`
(`NODE_INTERFACE → Posts → "The creating transaction rides a post row"`), and the reader's own post at its submit —
passes through `checkPosts` of `@dagsocial/nipopow-client`, the code the command line's `post` runs, before it enters
the client's state or its cache. **A list read brings no bytes and is not checked** (→ "The light read"): a card it
draws is a post an earlier check bound (→ "The post cache"). **A row is `bound`** when all of this holds, read in
this order: its `tx` is hex that
`decodeTx` reads, and the transaction carries a post commit; `computeTxId` of it is the row's `txId`, and
`computePostId(txId, 0)` the row's `id`; the commit's `author`, `parentRefs`, `contentHash`, `type` and
`protocolVersion` are the row's; for a row that carries text, `verifyPostBody(content, contentHash)` holds — the
content rules every honest node applies at every entry, and the hash (`VALIDATION_INTERFACE → verifyPostBody`); and
the signature the transaction carries under the author's key verifies over the transaction id
(`VALIDATION_INTERFACE → Acceptance criterion`) — an answer's rows as one batch, read again one by one only when the
batch fails, so one bad row costs its answer nothing else. **A placeholder is checked as any row, less its text**; **a
withdrawn row is `nothing-to-bind`** — it carries no `tx` and no words to put in anyone's mouth — and renders as it
does without a check. **A row whose `tx` is `null` is `unserved`**: the node says it holds no bytes for that post
(`NODE_INTERFACE → Posts → "The creating transaction rides a post row"`), which is no claim about its text — the row
is not shown and not cached, and no line counts it. Every other row is `unbound`, under one reason of a closed set: `no-tx`, `undecodable`,
`no-post`, `tx-id`, `post-id`, `commit`, `content`, `unsigned`, `signature`, `malformed`. **An `unbound` row is not
shown and not cached.** In a batch answer it sends its id on to the next node (→ "The resolve"), and **an id some node
answered `unbound` and no node bound is said once, at the head of each list that named it, in clay** — *1 post
withheld — it does not match its signature*, *3 posts withheld — they do not match their signatures* — the full
rule's weight (`HOUSE_STYLE → Gold and clay are not interchangeable`), since such a row is a node showing what no
author signed; the line counts what the list's standing reads ended so — a refresh starts it again — and goes when
they ended none. **A checked row is taken field by field**, as a light row is (→ "The light read"): a `bound` row is
kept as a `PostJson` of its own fields alone — its ids, author and content hash 64 hex, at most one parent, text of 1
to `MAX_CONTENT_BYTES` bytes of UTF-8 (`TYPES_INTERFACE → Content limits`) or `null`, a `type` and a `status` of their
sets, a protocol version and counts that are non-negative integers, a block position and time that are such integers
or `null`, a name that is a well-formed one or none, `likedByViewer` a boolean or `null` — and a withdrawn row as a
`WithdrawnJson` of its own; neither keeps `tx` or a key its type does not name. **A row that is not well-formed is not
shown and not cached**, `bound` or withdrawn: the check holds to a signature what the transaction states and none of
the row's other fields, and a signature binds text of any length. In a batch answer a `bound` one sends its id on as
one the node did not serve, on no line — its signature matched; to the single post read either is a withheld answer.
**A post the cache holds is not asked for again**, so no later answer unseats a card. **A thread
whose subject ends so** shows that line and nothing of the node's row; one whose subject no node served shows one
muted line — *no node can serve this post yet.* — and no row. **A withheld answer to the single post read
decides nothing**: the pending entry it was read for (→ The wallet) stays pending until the tip passes its
`expiresAtHeight`, as with no answer at all — never expired as on the node's 404, since a node that serves a post
without its bytes has not said the post is gone. **The check
is total**, as a run is (→ "The verified figures"): a row of any shape ends in a status. **It runs** in the extension
build alone — the web build is handed no check and sends neither `tx` nor `light`, by the rule that hands it no
verifier (→ "The verified tip") — with or without an identity, an anchor or a verdict: it reads no state and asks the
node nothing. **What it means**: the author's key signed this text, under this id, in reply to this parent.
**What it does not**: that the post is confirmed, that it is still live, or that the list is whole — those are the
node's word; a like or a reply to a post that is neither is refused by the network, and no lookup precedes either.

**The post cache.** The extension keeps the posts it has checked — its local post DAG — in IndexedDB at the page's own
origin, behind one module. **The database is named for the chain**: `notis.posts.<chain>` (→ "The chain's name"), so a
chain reset opens an empty one on every network, pinned or not; the last name is kept in `localStorage` under
`notis.posts.chain`, and opens the cache before the first tip run returns and where none does. **One chain's database
at a time**: once a chain's database opens, every other `notis.posts.*` database the browser lists
(`indexedDB.databases()`) is deleted, so what a reset or a chain a node once named left behind goes with the next
open, and the cache holds one chain's posts within `POST_CACHE_BYTES`. The module's own connection closes on
`versionchange`, so a delete another of the extension's pages asks for is never blocked by it. **An entry** is keyed
by post id and holds the transaction's bytes; the row as the node last gave it — text, name, counts, block time; the
author and the parent as the transaction states them; when it was last seen; its size in bytes; and whether it is the
reader's own — indexed by parent, by author and by last seen. **Only `bound` rows enter**, at the answer that checked
them, and the reader's own post at its submit — the signed transaction the client built, through the same check.
**A post checked before any tip run names a chain is kept until one does**: where the browser gives the page IndexedDB,
the module keeps each such entry in memory — within `POST_CACHE_BYTES`, by the eviction rule below — beside its write
to the database the remembered name opened, where one did; a withdrawal or a refresh in that time moves the kept entry
as it moves a stored one, and while no database is open every read answers the kept entries. The first tip run that
names a chain writes them into that chain's database, the remembered chain's or another's, and the module keeps none
after. The posts a page checks before its first tip run are the chain's that run names: the chain's name scopes a
reset, not a post's place on the chain, which is the node's word before the check as after it. An entry written once a
tip run has named the chain stays with that chain, and a later run naming another carries none of it.
**A list is read against it first** (→ "The light read"): a row whose entry holds the post's text is drawn from the
entry and not asked for, and each listing refreshes its held entries' rows — the node's figures as the listing gave
them — and their last-seen. **An entry without text is not held**: a placeholder's, or one a withdrawal emptied under
a row a listing gives as live, is asked for as a post the cache lacks. **A withdrawn row for a held id
empties the entry's text and keeps the entry** — the node's word, and a lie costs a re-fetch. **A thread or a post
the cache holds is read from it when the read from the node fails** — the post, its held ancestors and its held
descendants, each as any card renders, the author's name and the counts as the node last gave them: an entry was
checked, and came from a node, before it was held — and the pane reports the failed read as it does over any rows it
holds; the next read that answers lands on those rows as a refresh does (→ Reading the feed and threads → "No answer
overwrites a newer one"). **A failed listing draws the cache**, by the thread's rule: on any failed first page the
feed draws the cache's roots and an author window that author's entries — the confirmed newest first by block height,
ties by id, then the pending, at most a page — each live card as any card renders, a withdrawn entry filtered out,
under the list's error line and with no next page; the next listing that answers lands on those rows as a refresh
does. A build with no cache — the web build — shows the error line and no row.
**A serving read is answered from it**: while the reader serves (→ The settings window → "The serve row"), a node's
request for posts' text is answered with each asked id whose entry holds a live post's text — the kept entries before a
tip run names a chain included — and with nothing for a withdrawn entry or one without text; the read moves no entry's
last-seen.

**Size**: `POST_CACHE_BYTES` (`CONSTANTS → Client defaults`) over the entries' sizes, the total kept in a record of
its own written with every put, withdrawal and eviction — a put past it evicts the least
recently seen first and the reader's own never, and a put that still does not fit, or that the browser refuses, is
dropped. Where the browser gives the page no IndexedDB the client runs without a cache and says nothing. It takes no
permission, and it is the extension build's alone.

**The debug log.** The extension keeps a record of what its pages did, for whoever reads a report of a fault, in
IndexedDB at the page's own origin: the database `notis.debug`, apart from `localStorage`, which holds the waiting
writes a full log must never crowd out. **It records always**, from a page's load, since the fault it is read for is
the one nobody expected. **Every page of the extension writes to the one log**, each event carrying the page's id —
eight hex drawn at load — beside its wall-clock time and its kind. **The background writes nothing**: every outcome it
decides reaches a page as an answer (→ "Every message is answered"), and the page records it, so the context that
holds the seed is outside the log's path. **A page writes its events in batches**, and at once when it is hidden
(`visibilitychange`) and at `pagehide`; a page the browser ends loses what it held since its last write. **A read of
the log answers every event recorded until it**: the events a batch has not written yet are written first, so the
snapshot's counts and the debug file hold them.

**What the log records**: a page's start — the version, the commit, the network, the browser's user agent; each of
the mesh client's reports (`MESH_INTERFACE → The client's node list → "The client reports what it does"`) — a dial's
end, a connection opened or closed, a handshake's verdict, a check's end, a gossiped block weighed, a request settled
with its route and, over the mesh, the transport and path of its connection, a serving stream and its counts, a read
of the access point's identity URL and its outcome, a FIPS link opened, up, failed or closed and the node it rides, a
`.fips` lookup and its outcome; a
write's walk from the press to its ending, each node it tried a request of its own (→ "The mesh is the extension's
first path"); each `sign` answer the page reads, with the policy in force (→ "`sign`, in the background, in order");
each waiting write stored, and each outcome of the send pass, a walk no node answered among them (→ The wallet →
"Waiting writes go out at the first answer"); each tip, figures and names run's ending; each line the mesh client logs
(→ "The mesh client's faults reach the page's console"); and each error and unhandled rejection the page raises.

**What the log never holds**: the seed, the passphrase, the identity file, a post's text, a signed transaction's bytes
— and **what the reader reads**. A request is recorded by its route's shape: each variable path segment becomes its
parameter's name (`/posts/:id/thread`, `/usernames/:name`) and each query value is dropped but those of `limit`,
`light`, `pending` and `tx`, so no post, thread or author the reader opened is in the log. The reader's own writes
keep their transaction ids.

**Size**: `DEBUG_LOG_BYTES` (`CONSTANTS → Client defaults`) over the events' serialised sizes, the total kept in a
record of its own written with every write and eviction — a write past it evicts the oldest events first. **`clear
log`** (→ The settings window → "The debug row") deletes every event and zeroes the total in one transaction, then
records that it did. Where the browser gives the page no IndexedDB the extension runs without a log and says so in
the row.

**The snapshot** is what a page holds at one moment, taken at the debug row's `show` and at each `refresh`: the build —
version, commit, network, user agent; the settings — serve, links, the sign policy, the hand-added node and whether it
is off; the mesh client's state, each node entry as the client keeps it — a node found at an access point marked
`local` — and its reads of the access point's identity URL, and the client's diagnostics — each open
connection, the gossip topic's mesh and direct peers, the ICE servers (`MESH_INTERFACE → The client's node list → "The
client reports what it does"`); the reader — whether an identity is loaded and unlocked, the public key, the name, each
pending entry's kind, transaction id, expiry and stage, and each waiting write's kind, transaction id, sequence, ledger
and chain, never its bytes; the post cache — its database's name, its entries, its bytes, the reader's own, those kept
before a chain is named; the last tip, figures and names runs; and the log — its events, its bytes, its oldest event's
time. **A snapshot is a copy**: nothing in it moves until the next `refresh` or `save as file`.

**The debug file** is the snapshot and every event, oldest first, as one JSON document — `format` `notis-debug/1`,
`savedAt`, whether the identifying values are in it, `snapshot`, `events` — saved by the reader as
`notis-debug-<YYYYMMDD-HHMMSS>.json`. **`save as file` takes the snapshot and the events at the press**, as `refresh`
does, and the row shows that snapshot after it, so the file holds every event recorded until the press and `savedAt` is
the moment both were taken. **The identifying values** are the reader's public key, the reader's name, the
transaction, box and post ids of the reader's own writes, the hand-added node's key and address, a node found at an
access point — its key and its addresses, from the snapshot and from each read's report in the log, and the npub of its
FIPS address wherever it stands, since an access point says where its reader stands — the addresses a `.fips` lookup
answered or refused, from each lookup's report in the log, since a gateway's pool or a mesh address says where its
reader stands as an access point does — and the address a node observes the reader at, where the client learns one: a transaction or a box leads to the key on the chain, so each is
the key's as much as the key is. **Unless the reader ticks the box beside `save as file`, each is replaced by a
placeholder** naming its class and a number — `key-1`, `tx-3` — one value one placeholder throughout the file, so the
file still shows which entries are one thing. **The replacement is by value**: the identifying values are collected from the
snapshot and from the log's own events — each write's and waiting write's transaction id and the post or box its answer
names — and every string in the document is searched for each of them, so a field no rule names carries none of them
out.

**The log, the snapshot and the file take no permission**, and they are the extension build's alone.

**The policy.** The ledger a transaction moves is read from its outputs: **any output with `boxType`
`credit` or `fee` is a credits transaction; otherwise karma.** Inputs are ids only
(`TYPES_INTERFACE → Layout — UtxoTransaction`), so the read is output-side by necessity, and it is
sufficient — value conserves per ledger, a whole-input fee still outputs `fee`
(`TYPES_INTERFACE → FeeBox`), and a `fee` output on a karma-side transaction is refused by the node, so
nothing karma-side can be misfiled. Then: **credits are always prompted** — not a preference; **karma is
silent while unlocked** by default, and one preference, *sign each rep action: don't ask · ask*, held by
the background under `notis.signPolicy`, prompts for it too — the settings window's row
(→ The settings window). The credits send (→ The wallet window) is the write that prompts under the default; it
inherits the prompt with nothing to add.

**The messages** — page to background, promise-returning, each answering a plain result or `{ error }`,
the background reloading its state from storage on every one: `state` (the proxy's snapshot, with the
policy), `draft`, `discardDraft`, `create { passphrase }`, `inspectFile { text }`, `importFile { text,
passphrase }`, `exportFile { password }` (the envelope text; the page makes the download), `unlock {
passphrase }`, `lock`, `forget`, `policy { karma }`, `links { opens }`, `sign { txBytes, txIdHex, pubKeyHex, hint }` —
`pubKeyHex` the key the flow built the transaction for (→ The identity module → "A signature is made for the key the
transaction was built for"), `hint` `{ content? }`, which the post flow alone passes — `ack { id }`;
from the App's page only, `takeOpen`, and from the prompt page only, `approve { id }` and `decline { id }`, each
checked by the sender's URL; and from the
bridge only, checked by the sender — this extension's id, a tab, and a URL opening with `<notis-public>p/` —
`arrived { id }` and `offered { id }`. **Every other message is taken from the extension's own pages alone**,
checked first, by the sender as the browser reports it — this extension's id and a URL under the extension's own
origin: the bridge runs in a web page's process, so a
message that says it comes from the bridge is a claim, and nothing the background does for a page — a signature
above all — is reachable from there. Change
notification is not a message: the page listens to `storage.onChanged` — `local` for the envelope's
presence, the backed-up flag, the policy and the links preference, `session` for the seed, on whose change the page
reads `state` again for `locked`, and for a thread waiting to be opened (→ "Links into the extension", below).

**Every message is answered.** A failure inside the background — a storage call, a window the browser does not
open — answers `{ error }` with the failure's words; no message is left without its answer. On the page, **a `sign`
that ends without a `SignAnswer` is `{ refused: <reason> }`** — answered `{ error }`, its words the reason, or a
message the browser rejects because no answer came, *the extension did not answer* — so it reaches the flow as
`notSigned` (→ The wallet): nothing was spent and the node never saw it, and it is never the flight's transport
failure.

**`sign`, in the background, in order.** `txBytes` is `encodeTx` of the unsigned transaction; `pubKeyHex` the key the
page built it for; `hint` is `{ content? }`, a post's body, shown only when it verifies.

1. `decodeTx(txBytes)`, the canonical decoder — a failure is `refused: undecodable`.
2. `computeTxId(tx)` must equal `txIdHex`, else `refused: id-mismatch`. The page's id is a claim; the
   background's is the truth, and the signature is over the truth.
3. `tx.signatures` must be empty, else `refused: already-signed`.
4. **The key**: no envelope → `{ locked }`; `pubKeyHex` must equal the envelope's, else `refused: key-changed`.
   The page's key is a claim like its id: it can refuse, and the summary and the signature are never made for it.
5. The ledger, from the outputs.
6. Karma under *don't ask*: the seed the identity's (→ "The contexts, and what each may hold") → `{ signature }` at
   once, 128 hex; otherwise `{ locked }`.
7. Otherwise **the prompt, one at a time**. A record without a result whose window is gone, or that names none, is
   declined — a window that vanished with the browser, or a worker that died between writing a record and its
   window; a record without a result whose window is open answers `refused: busy`. Otherwise the request
   `{ id, pubKeyHex, txIdHex, txBytes, summary, hint }` — `pubKeyHex` the envelope's — is written to
   `storage.session` under `notis.sign.<id>`, the prompt page opens on that id, the window's id is written into the
   record, and the page is answered `{ pending: id }` — the proxy then waits on `storage.session.onChanged` for the
   record's `result`, and `pending` never reaches the wallet. **A worker killed while the human reads the prompt
   loses nothing.** A window the browser does not open removes its record and answers `{ error }`.
8. `approve` reloads the record, the envelope and the seed. **The envelope's key must be the record's**, else the
   record is declined, the window removed and `{ error }` answered — no unlock makes another key the record's. A seed
   that is not the identity's — locked from another tab meanwhile — answers `{ locked }`: the unlock form inside the
   prompt, then the approval, so a prompted flow never dead-ends on a lock. Otherwise it signs over `txIdHex`,
   writes `result: { signature }` and removes the window. `decline`, Esc, or the window's close writes
   `result: { declined }`. **The prompt page mounts its unlock form on `{ locked }` alone** and closes on any other
   answer — the record answered, gone or declined.
9. **Every read and write of a prompt record runs under one Web Lock, `notis.prompt`** (`navigator.locks`): the
   prompt's check and open, `approve`, `decline`, a window's close, `ack`, and the sweep on start that declines
   every record without a result — so two `sign`s cannot both pass the check before either writes, and a window
   closed before its id reaches the record is declined once it does. The lock is the browser's: nothing in a worker
   global holds it, and a worker that dies releases it. A record is removed on the page's `ack`.

**The summary the prompt shows is derived from the transaction.** Its kind — thread or reply from
`tx.post` and its parent refs, like from `likeTarget`, withdraw from `postWithdraw`, vouch, unvouch,
invite, claim and burn from the outputs' `boxType`s, credits from any `credit` or `fee` output — and what
it spends: the outputs that are not change, change being any output to the signer's own key; for credits,
the `credit` outputs whose `owner` is not the signer and the `fee`. **An unvouch names no target and a burn no
name** — the vouch box and the name box are inputs, ids only, so neither is in the transaction; **any other
karma-side shape is shown as its spend**, *sign this rep transaction?*. A post's content is shown only when
`computeContentHash(content) === tx.post.contentHash`; a target is its post id or key in mono, never a
name the page supplied. `protocolVersion` is shown small and not checked — the node refuses a wrong era.
**The prompt reads as three lines: what, how much, to whom.** The first names the transaction — *Notis
transfer* · *Notis post* · *Notis reply* · *Notis like* · *Notis vouch* · *Notis unvouch* · *Notis invite* · *Notis
withdrawal* · *Notis name* · *Notis burn* — and any other karma-side shape *Notis rep transaction*; the second its
amount — *10 $NOTIS*, *5 rep*, none for a withdrawal or a claim; the third its target — *to:* and the key for a
transfer or an invite, *for:* and the key for a vouch, *post:* and the id for a like or a withdrawal, the name for a
claim, none for a burn (its name box is an input, ids only) or an unvouch — **the key or id whole, in mono, wrapped**: the prompt is where a reader
verifies a destination, and a prefix is what a look-alike key defeats. A post's verified content follows as a
fourth line; `protocolVersion` small beneath. **A credits amount on the prompt is $NOTIS, never base units** — a
transfer's amount is the sum of its payments, one *to:* line per recipient, and a fee line only when the
transaction carries a `fee` box (→ The wallet, the denomination rule).

**Links into the extension.** A post's link is the website's (→ Links), and a reader who runs the extension
follows it into the extension's workspace — without being asked where the preference says so, by the website's
own control otherwise. **The preference is the background's**, `notis.links` in `storage.local`: `here` — the
default, and what an absent value reads as — or `site`; set through `links`, and read from `storage.local` by the
background when an `arrived` comes in and by the page, since `state` answers nothing where no identity is loaded
and a reader needs none to follow a link; the settings window's row (→ The settings window).

**A takeover needs a tab created for the link.** On a public thread page the bridge reads the post id from the
path as the client's own mode rule does (→ The standalone thread) and sends `arrived { id }` only when all of
this holds: the page is the tab's only history entry — `history.length === 1`, the rule the website's page closes
itself by (→ The way into the workspace); the navigation entry's type is `navigate`; the document is not
prerendering — `document.prerendering` is `true` only where a browser defines it; the window is not private. The
background lands the thread only where the preference is `here`; under `site` it answers `arrived` and does
nothing, so a tab a link opened under `site` wakes the worker for one storage read. **Everything else is left to
the website**: a link followed inside a tab the reader was
using and a back or forward onto a thread page, each by the history's length — a browser may report a traversal's
type as `navigate` — and a reload, by its type. The predicate fails closed — whatever it does not recognise as a
tab created for the link is the website behaving as it does for anyone, its `add to workspace` one press away.

**The website's control offers the thread to the extension** (→ The way into the workspace): the bridge takes
the page's `notis:open` event — for a 64-hex id, outside a private window, with the extension's context live,
and under the browser's transient user activation, which is the reader's press and which a page cannot forge —
cancels it, and sends `offered { id }`. The preference does not gate it: a press is the reader asking.

**Both messages end in one act, landing the thread in the workspace.** The background writes a pending record
to `storage.session` — `notis.open.<id>`, keyed by the post id so two links arriving together are two records,
holding whether to raise: true for `offered`, and for `arrived` when the arriving tab was the active one, so a
link opened in a background tab lands without moving the reader's view — then looks for a live page tab, one not
discarded and not the arriving tab. **One open:** the record's appearance is the notice, as every change notice
here is, and an arriving tab is closed. **None open:** an arriving tab is pointed at the page and becomes the
workspace; for `offered` a page tab is created. In the page, the tab that holds `notis.workspace` — and no
other — answers a standing record with `takeOpen`: the background reads and removes every pending record in one
step, answers their ids, and raises the asking tab, its window focused, when any said so; the page opens each id
by the placement rule from the feed, exactly as it opens an id from the channel (→ The way into the workspace).
A thread lands in one place, and a worker killed between the record and the landing loses nothing. A tab that
became the workspace keeps the website's page beneath it in its history: back reaches it — past the workspace's
own screen entries, where one column makes the screens history (→ The workspace) — as one entry among several,
which the predicate leaves alone.

**What the public origin can make the extension do** is open a thread by its id and raise the page — for
`offered` only inside a reader's press on that page, and only from the active tab of its window; for `arrived`
once per tab the reader opened on one of its links. **Nothing crosses the bridge but a post id, only a 64-hex
one is acted on, and nothing flows back but the event's cancellation** — no key, no signature, no identity, no
preference.

**The build check that keeps the web bundle honest:** the web build's assets contain no `chrome.`
reference, none of the verifiers' request paths — `nipopow/proof`, the tip's; `api/v1/proof`, the figures' and
the names'; `api/v1/range`, the figures' — no `posts/batch`, the resolve's, no `notis.posts.`, the post cache's
name, no `notis.debug`, the debug log's, no `notis-debug/1`, the debug file's format, and no mesh — no `notis-mesh://`, no `webrtc-direct`, no `/meshsub/`, the mesh client's and libp2p's — in a build
that is handed no verifier.
`build-release.sh` checks each, and that the shell's `notis-network` is empty; `build-extension.sh` checks the
extension's shell has no inline
script, its background and its bridge have no `import`, its manifests parse, their one content-script match is
the pattern the build's `notis-public` derives — and an empty `notis-public` emits no `content_scripts` and no
`bridge.js` — Firefox's `browser_specific_settings` is the object → "The manifest" states and Chrome's manifest
carries none, both manifests' `optional_host_permissions` is the pattern the build's faucet base derives — the key
absent under an empty base — and the package's own `web-ext` (→ "The Firefox build ships signed as well") lints the
Firefox stage clean with `--self-hosted`; without the flag the lint reads the manifest as a listed add-on's, where an
`update_url` is an error. It checks the shell's `notis-network` at the build's value too, and refuses a name no network
profile answers to, and a commit that is not forty lowercase hex, with or without `-dirty` (→ "The build carries its
commit").

**Every pull request runs both build checks.** The ci workflow's `@dagsocial/web` job runs `build-release.sh` and
`build-extension.sh` after the package's tests, as the release workflow's linux job does, so a module both builds share
that pulls extension code into the web bundle fails the pull request, never the release.

## Reading a node's answer

**A node's answer is a claim of its route's shape, and a client takes nothing else.** Every client of the node's HTTP
API — this one in both builds, the light client and the faucet — reads through one package, `@dagsocial/node-reads`, and holds
each answer to its route. **Every answer is rebuilt from its own fields**, each of its type: an id 64 lowercase hex
(`NODE_INTERFACE → HTTP API → "Hex is lowercase"`), a height or a count a non-negative safe integer, a box value a
decimal string in `[0, 2⁶³)` (`TYPES_INTERFACE → Box value domain`) and a sum a non-negative decimal string, a name
`null` or a well-formed one (`TYPES_INTERFACE → Content limits`). An answer that is not is one the node did not give,
and the read fails as a non-2xx does, down the same path. So no value a node chose reaches a parse that throws — no
`BigInt` of a string that is not a decimal — and no node can keep the settings window, the one way to another node,
from drawing (→ The settings window). **A post row of a full list, and the single post read, take the checked row's
field rules** (→ The extension → "A checked row is taken field by field"): the text `null` or 1 to
`MAX_CONTENT_BYTES` bytes, so no text longer than the network carries reaches the renderer in either build
(→ Content); the single post read keeps `confirmedAuthor` beside them, which a reply and a like are built on
(→ The wallet), and under `tx=1` the `tx` the post check reads. **A list holding one row that is not of its type is
not a page**: the whole read fails, as a light page does (→ The extension → "A light page is held to its shape") — no
row is dropped and the rest shown.

**Every page is held to the page the node serves.** Every paged read asks an explicit `limit`, at most
`PAGE_LIMIT_MAX` (`CONSTANTS → HTTP view bounds`); the answer's list carries at most that many rows; its `next` is
`null` or a non-empty string with no lone surrogate, since the next request carries it through `encodeURIComponent`;
and **a page that names a `next` carries exactly the `limit` asked** — the node reads one row past `limit`
(`NODE_INTERFACE → "Every list a view returns is a page"`), so only a list's last page is short. Any other answer is
not a page.

**A whole-list read is bounded.** A read that follows `next` to the end — the reads before a write, the reader's own
listings, the vouch set and the escrow, the reconcile's reads (→ The wallet) — asks every page at `PAGE_LIMIT_MAX`,
refuses a cursor it has followed before and a row whose key it has taken before, and fails past its list's bound:
**the protocol's maximum where one exists** — a `/karma` listing holds at most two boxes (`NODE_INTERFACE → Karma
transition rules → "An identity holds at most two karma boxes"`) — **and `LEDGER_READ_MAX` for every other list**
(`CONSTANTS → Client reads`), credit boxes, vouches, cooldowns and standing bonds, which no protocol maximum bounds. So
a whole-list read asks at most `⌈bound / PAGE_LIMIT_MAX⌉ + 1` pages. **A listing past its bound is a refused
listing, never a figure read from part of it**: a key holding more credit boxes than the bound reads its own
`/credits` as a failed read — the balance row takes nothing from it — and builds no send.

**Every answer is read under its route's cap, and every request runs under one deadline.** The body is read as a
stream and refused past the longest answer an honest node gives on that route — argued from the bounds that already
hold what the route serves (`CONSTANTS → Client reads`), the NiPoPoW proof route's from the `m` and `k` the client asks
— and a body longer than its cap is read no further and reads as a body that will not parse: no honest node sends one,
so the node's answer failed, not the transport. **Every reader names its route's cap**; none reads a body whole. A
request not answered within `REQUEST_TIMEOUT_MS` (`CONSTANTS → Client reads`) is ended and reads as a transport
failure — for a write, the end of that send: in the extension the same bytes then go to the next node (→ The
extension → "The mesh is the extension's first path"), and in the web build it is the flight's ending (→ The wallet). **A failure the deadline ended says so**: beside
the transport failure's `status: 0` it carries `timedOut: true`, whether the deadline fell before the answer began or
while its body was read, so a reader can tell a node that did not answer from one it could not reach. The faucet
answers the first 504 and the second 502 (`NODE_INTERFACE → Faucet`); this client and the light client read both as
a transport failure.

## Reading the feed and threads

| Client action | Endpoint | Query |
|---|---|---|
| Feed | `GET /posts` | `roots=1`, `limit`, `after`, `viewer`; the author window reads it with `author` and no `roots` (→ The author window) |
| One post | `GET /posts/:id` | `viewer` |
| A thread | `GET /posts/:id/thread` | `limit`, `after`, `viewer` |
| — the extension build | the feed, the author window's list and a thread | `light=1` beside the rest (→ The extension → "The light read") |
| — the extension build | `GET /posts/:id` | `tx=1` beside `viewer` (→ The extension → "The post check") |
| — the extension build | `POST /posts/batch` — `{ ids }`, of the nodes in turn | `tx=1`, and no `viewer` (→ The extension → "The resolve") |
| Node status | `GET /status` | — |
| The tip | `GET /blocks/current` | — |

**Paging is keyset, never offset.** `after=<key>` goes in, `next` comes back — a formatted key, or
`null` at the end of the collection. A client that counts rows it rendered, rather than following
`next`, pages wrongly the moment anything is filtered out of a page.

**No answer overwrites a newer one.** Reads answer in any order, so every write of what a read brought
is checked against what stands: a read begun before a change of the node or the identity writes nothing
(→ The settings window, → The identity module); each piece of the reader's own state — the two listings,
`/status`, the vouch set and the escrow, the bonds, the reader's name — keeps the answer of the read begun
last, whichever lands last; a continuation — a `more`, a `load older` — continues the page or cursor it
was asked for and writes nothing once that has moved; a refresh lands its new rows on the rows standing
as it lands, never on the rows it started from, and a refresh of a list that holds no rows reads its
first page. **A withdrawal the client has seen land is final on every write of rows** — no answer shows
that post live again, since any that does is older than the landing — so a list never takes the root
back and a thread keeps the withdrawn card; the set of those posts needs no order and no pruning,
because a withdrawal is never undone.

**The author-posts window reads the same view with `author=<key>`** (→ The author window) — the one
place the client passes the filter; the feed never does.

**The feed carries four things**: `posts`, `next`, `pending` and `pendingCount`. A post sitting in the
mempool is part of the read surface, so a pending post renders before any composer exists to create
one.

### What the feed reads, and what a card shows for it

- **The feed shows roots alone.** It asks `GET /posts?roots=1` (`NODE_INTERFACE → Posts`), so no reply
  renders in the feed; a reply is reached through its thread or its author's window, which reads the same
  endpoint with `author` and no `roots`.

- **A feed card carries the like and the copy glyph in its meta row**, by the same rules a pane's card follows:
  the count `N liked` on every card with likes, the reader's own included; the word `like` after it on
  another's landed or confirmed post the reader has not liked, with the unlock row under the meta when the
  identity is locked; the press removes the word and moves the count by one at once, muted while the like is
  pending and green once a block takes it (→ The wallet) — at the floor it answers the floor's line and moves
  nothing, the word staying (→ The wallet → "The floor is the client's to know"); no control on a pending card; the copy glyph at the
  row's right edge (→ Links); and with no identity loaded neither `like` nor any other write control, the feed
  being the read surface exactly. A like from the feed re-renders that
  card at the press and at its landing — the count moving by the reader's own act and nothing else moving —
  and a rejection or an expiry reports in the feed's report line, where `↻` reports. Reply and withdraw are
  not on a feed card: the composer and the confirm row live inside a pane. The author-posts window's cards
  follow the feed card (→ The author window).

- **A row the reader opened under a card outlasts a redraw of its list.** Three rows mount under a card's meta at the
  reader's press: the unlock form a locked `like` or `withdraw` asks for (→ The identity module) and the withdraw
  question (→ The withdraw control), one of the two at a time directly beneath the meta, and beside either — beneath
  it — the link held as text to copy by hand (→ Links). **Opening a row and ending one redraw nothing else**: the row
  goes in under the card pressed and comes out from under it, and no other node of the list is replaced. A row belongs
  to the card it was opened under — that post, in that list: the feed, an author window, a pane, the standalone
  thread. Every redraw of that list — a slot filling or leaving (→ The extension → "The resolve"), the reader's own
  submission landing (→ The wallet), a `↻` — draws the card with its row beneath it: the same row, what was typed in
  it kept, the focus back in it where it held the focus. What is typed in an unlock row is held nowhere but its field.
  **A row's controls act on the card as it stands at the press**, and so does the card's own `like`: it and the
  question's `withdraw` read the identity's lock when pressed — never as it stood when the card or the row was drawn —
  and the unlock form mounts under the card on screen. **What ends a row**: its own controls; a redraw of its list
  that draws no card for its post offering the control the row was opened from — the post has left the list or stands
  as a slot, a like has taken the `like`, the `withdraw` is gone or cannot be pressed, while the withdrawn card keeps
  its copy glyph and so its link row; its window closed; a change of the identity; and, for an unlock row, the
  identity unlocked from anywhere else. A list that another window of its column covers keeps its rows: they stand
  beneath their cards, what was typed in them kept, when the list is brought back to the front (→ The workspace →
  "A window's body stands while the window is open"). The link row has no control of its own and ends in the other
  ways alone. A row that has ended is not drawn again and nothing of it is kept: its field is emptied.
- **A card's reply count is the row's `descendantCount`** — the node's number, the whole subtree, pending
  included, on the feed's rows, the author window's rows and a pane's descendant rows; a pane's own root
  shows the thread's, which equals the head's. A withdrawn card shows its row's count too
  (`NODE_INTERFACE → Posts`); `?` remains on the reader's own submission card alone (no node row until
  it lands).
- **The feed's rows are posts and withdrawn markers only.** The client filters the withdrawn ones out,
  which costs it rows from a page and is the second reason paging follows `next`.
- **The reader's own pending post is drawn once.** A row of the feed's `pending` whose id a submission card standing
  in the page names is not drawn — the card stands for it until a `↻` reads the node's row; a row the pending ledger
  holds with no card standing for it, as after a reload, is drawn as the node gives it.

## The workspace

**The workspace is a strip of columns, and a column is a stack of windows.** `workspace := column+`,
`column := window+`. A column shows every window's title bar in a fixed block at the top, then the body of the
one focused; focusing another swaps the body and no bar moves. A thread is one kind of window; `@profile`,
`@wallet`, `@settings`, `@author:<key>` and `@posts:<key>` are the others (→ The profile window,
→ The wallet window, → The settings window, → The author window). **The arrangement is text** — `#r1,r2|r5`: `,`
stacks windows in a column, `|` starts the next column — persisted under `notis.layout`, and `serialise` and
`parse` are inverses over it. A stored `/` parses as a `,`, the stacks it separated joining in order, and is never written.
`parse` reads a token lower-cased and drops one it has already read, the first standing: an open window stands in
one place.

**One placement rule.** Opening targets the column immediately right of the surface the press came from — the
feed and the header sit left of column 0 — and creates it only if it is not already there, joining that
column's stack otherwise. An open window is raised, never duplicated. Reuse is what keeps columns from
multiplying as the reader drills; only `→` adds one.

**One tab writes the arrangement.** The workspace tab holding the Web Lock `notis.workspace` is the writer
of `notis.layout`; a second workspace tab in the same browser reads the arrangement at boot and persists
nothing until the lock passes to it when the holder closes, so two tabs never overwrite each other's
(→ The way into the workspace). A thread handed
over from a standalone page opens in the holder by the placement rule from the feed, as a press on the
strip would.

**The strip is a card's only thread-opening control, and it carries state.** An opened post stays in the feed:
its content fades to `inkMute`, the last stop meeting the text floor, and its strip fills, so nothing below it
reflows (`HOUSE_STYLE → Motion`). A press on an open card's strip raises the thread rather than opening a
second copy, which makes the strip the way a reader finds where a thread went.

**The bar carries `↻ ← → ✕`, and its geometry never shifts.** `↻` refreshes the window and reports what it
did; `→` pops the window out of its stack into a new column immediately right; `←` folds it back into the
stack on its left, the inverse, so a split and a merge return the reader to where they began; `✕` closes it. A
control that does not apply renders disabled, never absent — `←` in the leftmost column, `→` on a window alone
in its column, where the move would change nothing — so every bar in a width class shares one geometry.

**The screen shows K columns of the strip, K from the width, and the markup does not change with K.** The
strip is the feed, then column 0, then column 1. At two or more columns the feed is pinned beside a horizontal
scroller holding the columns; at one column the feed and every column are members of one scroller, each the
screen's width, the feed first. The one-column line is `max-width: 955px` — below it the feed and one column
at the floor no longer fit — and the client reads the same number in one media query, so everything that
differs by class (below) follows one value. Both scrollers snap to whole columns; a swipe is the browser's own
scrolling and the page adds no gesture. The widths: the feed `flex: 0 1 660px` and the panes `flex: 1 1 0`,
each with a 450px floor — the least width at which a 1024px landscape tablet holds the feed and one pane; the
columns share the panes' width in equal parts, as many of at least the floor as fit; at one column a member is
the screen's width with no floor of its own, its content capped at 660px and centred, the leftover its
gutters and never less than the gutter floor — 16px on a phone, so a card never touches the screen's edge and
sits on the header's own inset. The gutters are
`clamp(16px, (100vw − 1184px) / 2, 48px)` — the full inert gutter where the feed at its cap and one 500px
column fit inside it, relaxed below (`HOUSE_STYLE → Spacing`) — and the header's side padding is the same
expression.

**The view moves to the column the reader acted on, by an instant scroll.** An open, a raise, `←` or `→`
brings the window's column into view; a `✕` that empties a column shows the column on its left, the feed when
none. A structural rebuild preserves both scrollers' horizontal position before the move. No smooth scroll: a
native one's duration is the browser's and not held under the 150ms ceiling, and a jump in direct response to
the reader's own press is not motion (`HOUSE_STYLE → Motion`).

**The header carries `‹` at its left edge and `›` at its right, at every width.** Each scrolls the view one
column that way. At tiling each is hidden with its space reserved while no column lies that way, so the
header's geometry never shifts and a session with everything in view shows neither; **at one column each is
absent while no column lies that way** — the header is per screen there and changes only when the screen
does, by the reader's own act — **takes the strip's glyph**, 20px at weight 600 in `ink`, the way back drawn as
the way in, **and never shrinks** (`flex: 0 0 44px`). The label names what the control
reaches — *show the feed* when the feed is the next member on the left, else *show the column to the left*;
*show the column to the right* — and the glyph stands alone, typographic like the bar's
(`HOUSE_STYLE → Deliberately not decided`). A gesture is never the only route, as hover is not
(`HOUSE_STYLE → Accessibility contract`).

**The header's children share one axis.** At tiling the row is text: the wordmark sits on the one baseline the
header's words share — a row mixing mono with proportional type aligns on the baseline (`HOUSE_STYLE → Typography`)
— and the mark hangs on that baseline with its centre on the words' box centre. At one column every child is a
box — the arrows, the lockup, the glyphs — and the bar centres them on one axis. A typographic arrow is centred
by its ink, not by its em box: the glyph is lifted by a fixed fraction of its size, which the self-hosted face
makes exact. At every width each child's ink centre lies within one pixel of the axis, and a glyph's ink is centred
in its own 20px box.

**At one column the screens are history.** A tap that changes the screen — an open, a raise, `‹`, `›`, a `✕`
that shows another member — pushes a history entry naming the screen by its column's focused window, the
feed as `feed`; the URL does not change, since the arrangement is not in it. A move that lands on the screen
the current entry was pushed from is a back, whether the arrow or a swipe made it: the client steps the
history back and `popstate` brings that screen into view. A swipe that lands anywhere else is the browser's
own scroll and no entry, and a member stops every swipe (`scroll-snap-stop: always`), so a gesture moves one
screen. Two names are one screen when they resolve to one column, so focusing a window inside a stack
changes nothing. A reload restores the arrangement and the view at the feed, and the current entry with it;
an entry naming a closed window is stepped over. At tiling the view is not a screen and none of this
applies; the standalone page keeps its own history (→ The standalone thread). The browser's back button is
never the only route: `‹` stands beside it (`HOUSE_STYLE → Accessibility contract`).

**What differs at one column, and nothing else does:** the bar carries `↻ ✕` — `←` and `→` arrange columns,
and a phone reader has one screen at a time; the header's three window controls are glyphs at the header's
control size — a person, a wallet and a gear (→ The profile window) — and it carries no theme control, since the
theme is the settings window's first row (→ The settings window); the header's gap is 8px; the empty panel is
not rendered, since nothing lies right of the feed. The phone header — `‹`, the mark and the wordmark, the
person, the wallet, the gear, `›` — is 371px wide with every control 44px wide and none shrinking, and **under 372px
the wordmark yields and the mark stands alone**, 324px on a 360px screen; `dark`, `light`, `profile`, `wallet`,
`settings` and the prefix stay words wherever the header is the tiling one.

**A window's load updates its bar in every column holding it**, and its body only where it is focused, so a
selection or a scroll in another window's body survives and a restored stack shows every excerpt as its thread
lands.

**A window's body stands while the window is open.** The body of `@profile`, `@wallet`, `@settings` and an author
window is built when the window opens and is the same node until it closes. Covered by another window of its column
and brought back, moved by `←` or `→`, or drawn again because another window opened, closed or loaded, it returns as
it was: every form the reader opened in it, and what is typed in every field. **A draw that leaves the window in front
of its column leaves the body's node in the document, where it stands**: the field that holds the focus keeps it, and
no field in it reads a blur or a change from the draw — the bars and the report of its region are drawn around it.
What is typed is held nowhere but its field. **A draw updates a
standing body in place**: each row takes its figures, lines and words from the state as it is at the draw, and leaves
alone a form open in it and a field with text in it; a row adds or removes a form only where the state has changed
whether the form is offered — an invite no longer available, a name now held, a balance with nothing spendable.
**A window's controls act on the state as it stands at the press** — the identity's lock, the backup, the name held,
the column the window stands in — never as it stood when the body was built. **What ends a form in a window**: its own
controls; its row no longer offering it; for an unlock form, the identity unlocked from anywhere else; its window
closed; and a change of the identity or of the node read, which builds every body anew. A form that has ended is not
drawn again and its fields are emptied. A thread and an author-posts window are drawn from their rows at every draw,
and what the reader opened in them is held apart and stands through the same draws and the same covering: the
composer with its drafts, and a card's rows (→ What the feed reads, and what a card shows for it → "A row the reader
opened under a card outlasts a redraw of its list"). The unlock form in a composer's foot ends as every unlock form
does, at an unlock made anywhere else: the foot returns, its field emptied, the drafts as they were. Esc in that form
cancels it and nothing else: the composer stays open on its draft, with no question asked.

**Hit size follows the pointer and hover applies where hover exists** (`HOUSE_STYLE → Interaction`), with
this surface's numbers: under `(pointer: coarse)` every control's hit box is at least 36px tall and a bar's or
the header's control 44px wide; the meta row's, the stage line's and the karma field's fixed line box is 36px;
the strip and the bar label keep their size; a word control's hit box grows by padding a negative margin
absorbs, so its row's geometry is unchanged (`HOUSE_STYLE → Interaction`); a text field is 16px, since WebKit
zooms the page on focusing a smaller one; glyphs and words are unchanged. Every `:hover` rule sits under `(hover: hover)`. The viewport
declares `viewport-fit=cover` and `interactive-widget=resizes-content`, and the header and the gutters respect
the safe-area insets.

## The status corner

**A dot and the chain's height, fixed at the viewport's bottom-right, out of the reading path** — the one thing in
the client that moves unasked (`HOUSE_STYLE → Motion`, the user's exception of 2026-09-17). The height is the tip the
client last read, in mono; the dot before it says how the reading goes: **green** while the height rose within the
last ten minutes — blocks progress; **clay** when the node answers but the height has not moved for ten minutes — the
chain stands; **muted** when the last read failed, or none has run — the number then the last known tip, or `—`. The
corner reads `GET /blocks/current` every thirty seconds while the tab is visible (`document.visibilityState`) and
stops while it is hidden: one request per half minute per visible tab, and the bounded landing poll is untouched
(→ The wallet). Every height the corner reads feeds `viewerTip`, as every read does (→ The identity display). **A change of the node being read drops the corner's tip and its rise with everything else
loaded, and reads the new node at once** — the number beside the dot is never another node's. In the extension
the corner's read is routed as every read is (→ The extension → "The mesh is the extension's first path"). **A
press re-reads at once** — the corner is a control at the size the pointer needs (`HOUSE_STYLE → Interaction`), and
the read it makes is the refresh it reports: the number moves in place, never animates, and no other surface
changes but, in the extension, the two figures the verified tip re-reads and re-proves, each in its own slot (→ The
extension → "The verified figures"). Its `title` names the state in words — *blocks progressing · tip 2295*, *no new block for 12 minutes · tip
2295*, *the node did not answer · last tip 2295*. At one column it sits clear of the bar and of every control; in the
standalone mode it is present, since the page reads the same node; with no node answering at start it reads `—`.

**Where the build carries a verifier, green means nothing is wrong — and a chain nobody checked is something wrong**
(→ The extension → "The verified tip"). The dot is **green** while the height rose within the last ten minutes *and*
the last verdict reads `verified`; **clay with the height muted** — the heads-up — when the node answers and the chain
stands, or the verdict reads `thin`; **clay with the height clay too** — the full rule — when the verdict reads
`refused`, which outranks everything but a failed read; **muted** when the last read failed, when none has run, and
until the first verdict returns. **Where more than one holds, the first of these decides the dot and the title:** a
failed read · no read yet · `refused` · the first verdict not returned · `thin` · the chain standing · green. One hue at two weights, as `HOUSE_STYLE → Gold and clay are not interchangeable`
separates a heads-up from the full rule; on a dot this small the weight is the height's beside it. The `title` names
the case and never a URL or an address (`HOUSE_STYLE → Voice`): *verified across 2 nodes · tip 7766* · *only one node
could be checked · tip 7766* · *the chain is too short to check yet · tip 12* · *no node served a proof · tip 7766* ·
*a node names a tip off this chain · tip 7766* · *no node's proof verified · tip 7766* · *your node's chain does not
continue the one you verified · choose in settings · tip 7766* · *another node serves a heavier chain than your node ·
choose in settings · tip 7766* · *no node reached continues the chain you verified · tip 7766* · *checking the chain ·
tip 7766*; a state that reaches the title without its
verdict reads *the chain could not be checked*. The number stays the
live read — the verified height is rendered nowhere — and a press re-reads the tip and runs a verification; while the
verdict reads *your-node* a press opens the settings window at its `node` row instead. **A build
with no verifier keeps the rule of the paragraph above, word for word**: the web build's corner has nothing to fail.


## The standalone thread

**A post has a URL, and the URL opens the thread alone.** `<origin><base>p/<64hex>` — `https://notis.fun/web/p/<id>`
on notis.fun, `/p/<id>` on the dev server — boots the client in its **standalone** mode on that post: no
feed, no workspace of the reader's own, one member holding the thread. Any other path under the base boots
the **workspace**, the mode everything above describes. The mode is decided once, at boot, from the path
and the client's base — the shell's `<base>` element (→ The client is served from the node's own origin) — by
a pure function; the id is 64 hex characters,
lower-cased on read; a link is always absolute, since a chat app needs the origin.

**Standalone is the App in a mode, not a second renderer.** The thread renders as a pane renders it — the
root and its descendants at their depth, the reply composer and the reader's own submissions under their
parent, `load more replies` following `next`, the absence states as they are — on the same card with the
same controls: the strip, like, `↩ reply`, withdraw on the reader's own post, the unlock rows, images on the
reader's press, `link` (→ Links). **A card's author prefix is display on this page, not a control** — the same text,
face and clay as the control's, as the header's prefix is: the page holds one window and opens no other, and an
author's window is the workspace's (→ The way into the workspace). The identity module, the wallet, the pending ledger and the landing poll
run as in the workspace; with no identity loaded the page is the read surface exactly. The member is capped
at 660 and centred at every width — the one-column member rule (→ The workspace) applied to a page with one
member, by a `standalone` class on the workspace element outside every media query.

**The standalone workspace is never persisted.** It is exactly one column holding one window, built at
boot and never written to `notis.layout`; the stored arrangement is neither read nor touched until the
reader asks for the workspace (→ The way into the workspace).

**The header** carries the brand and wordmark — not a link, as nowhere else — the way in, `add to workspace`
(→ The way into the workspace) — an inverse-filled header word at two columns and more, and on one column a
ghost: its outline in `borderStrong`, no fill, the word in `ink` (`HOUSE_STYLE → Accessibility contract`), since a
fill beside the bare theme glyph dominates the bar — the identity prefix at tiling as display and the
theme control as the width class renders it: the filled word at tiling, the sun or moon on one column — the one
header that carries the glyph, since this page has no settings window to hold the theme (`HOUSE_STYLE → Colour`).
No arrows: there is one member. No window control — no profile, no wallet, no settings: creating,
importing, exporting and forgetting an identity are the workspace's, and the unlock a like or a reply needs
mounts in the card; a visitor who wants a profile presses the way in and finds it there. **The bar** carries
`↻` and its report and nothing else — nothing to move, nothing to close — and its label is the pane's.

**The strip re-roots the page.** A press on a reply's strip inside the thread makes that reply the page's
root — the one window becomes that id, fetched if it is not loaded, the body rendered — and pushes a history
entry naming it, so the URL always names the thread on screen, back returns to the previous root, and back
from the first root leaves the page to wherever the link was followed from. `document.title` is the author's
handle when the root row carries a name, else the prefix, and `Notis` once the thread lands, and on every re-root;
the workspace's stays `Notis`.

## The way into the workspace

**The reader can move the thread to their workspace whether or not an identity is loaded**, by one control,
`add to workspace`, whose mechanism depends on who is there to take the thread: an extension, a workspace tab
open in this browser, or neither.

**The workspace tab declares itself.** At boot in workspace mode the client requests the Web Lock
`notis.workspace` — a queued request, never `ifAvailable` — and, once granted, holds it for the tab's life
(the browser releases it on unload) and names its window `notis-workspace`. The holder is the one writer
of the arrangement (→ The workspace) and the one receiver of a handover: it listens on the BroadcastChannel
`notis` for a post id and opens that thread by the placement rule from the feed — column 0, raised if
already open, fetched, the view moved, persisted. A second workspace tab waits in the lock's queue: until
granted it reads the arrangement, persists nothing and ignores the channel, and when the holder closes it
becomes the holder — so a moved thread lands in exactly one place, and the workspace has a writer for as
long as one tab is open.

**The page offers the thread to an extension first.** On the press — synchronously, before anything is
awaited, so the browser's user activation still stands — the page dispatches on `document` a cancelable
`CustomEvent` named `notis:open` whose `detail` is the post's 64-hex id. A listener that takes the thread calls
`preventDefault()` before the dispatch returns. **Cancelled means handed over**: the bar's report reads `added to
your workspace` and the page closes itself while its history holds one entry, as after a handover on the
channel. **Not cancelled means nobody is there**, and the page asks about the lock, next — which is every reader
without an extension, for whom nothing here is visible. **The event is a convention any extension or client may
implement on either side**; this client's extension implements the listener (→ The extension). The page names no
extension and carries no `chrome.` reference for it, and the event carries the id and nothing else.

**The standalone page asks whether the lock is held**, by a request with `ifAvailable` released at once;
a lock held or waited for answers held.

- **Held — the handover.** The page posts the id on the channel, its bar's report reads `added to your
  workspace`, and it closes itself while its history holds one entry — `history.length` says so before the
  attempt, so the page never tries and fails; after a re-root the report stands and the reader switches
  tabs. **The workspace tab is not raised**: a named-window lookup does not find an unrelated tab — in
  Chromium `window.open` with the name opens a blank tab instead — and the client cannot tell browsers apart
  without a user agent string and never reads one (`HOUSE_STYLE → Interaction`).
- **Not held — the switch in place.** Without a navigation, so the identity stays unlocked and the poll
  runs on: the stored arrangement is restored and its windows read as at a boot — the reader's own state, a
  `@wallet`'s listing, each author and author-posts window's entry — the thread inserted by the placement rule from the feed, the
  lock requested — never awaited, since another tab may hold it, the arrangement persisting once it is
  granted — the URL replaced with the base, the feed rendered and loaded, the view moved to the thread's
  column, the title the workspace's. The tab is a workspace tab from then on. A link pasted into the workspace tab's own address bar
  ends here too, that tab having released the lock when it navigated.

**Without Web Locks** every workspace tab writes, as a browser without the API cannot know about another
tab, and the way in always switches in place. **Nothing crosses the channel but a post id**, and only one of 64
lowercase hex — the ids the client itself writes — is acted on; the `notis:open` event carries the same and no more.

## Links

**A post's link is `<origin><base>p/<id>`** (→ The standalone thread), and the reader makes one from the
card. The meta row carries the copy glyph as its last child at the row's right edge — the edge the date holds
in the who row, so it sits bottom right of the card, right-aligned with the date — on every landed or confirmed
card: inside a pane, on the standalone page, on the feed, in the author-posts window, the withdrawn card
included, its thread surviving its content; a pending card carries none. The glyph is two offset sheets drawn
in the house technique (`HOUSE_STYLE → Illustration`), the interface's third icon, 16px in `currentColor`,
labelled *copy this post's link*. The press writes the URL to the clipboard and the glyph's slot holds the
word `copied` until the card next renders — a swap in a fixed slot, no timer (`HOUSE_STYLE → Motion`).

**A link is the website's in every build.** The extension copies `<notis-public>p/<id>` (→ The client is served
from the node's own origin): a plain `https` URL that opens for a reader without the extension and previews in a
chat app, and a reader with the extension is brought from that page into it (→ The extension).

**Where the clipboard API is absent** — an insecure context, such as a phone reaching the dev server over a
LAN address on `http` — or a write is refused, the press mounts a row under the meta, beneath the unlock row
or the question where one stands, holding the URL as selectable text for the reader to copy by hand, and the
glyph stays. The row stands while its card carries the glyph (→ What the feed reads, and what a card shows for
it → "What ends a row"). The address bar of a standalone page already holds the page's link; each card's glyph
gives that card's own.

**A link previews in a chat app because the server answers for it.** The host proxies `<base>p/<id>` to
the node's `GET /shell/:id` (`NODE_INTERFACE → Link previews`), which answers the client's own shell with
the post's Open Graph tags injected — one response, no redirect — and the client boots from it and reads
the path. A host without that piece serves the shell plain and the thread opens without a preview. The
client itself fetches nothing for a preview: what a chat app shows is the server's answer to the chat app's
own request, never a request the page made (`HOUSE_STYLE → Interaction`).

## The withdrawn state

The one absence state, on screen in ordinary use, and no other social interface has it.

| State | Where it appears | What it is |
|---|---|---|
| **withdrawn** | inside a thread, or as a thread's root; **never in the feed or in an `@posts:` window** | the content is gone and the replies survive |

**Withdrawn is never "deleted", and no rendering may imply that it is.** A withdrawn post keeps its
identity, its replies still hang off it, and hiding it inside a thread would orphan them. That is the
whole difference between withdrawal and deletion.

⚠ **A withdrawn post reaches the screen as a thread's root even though it is never in the feed.** A
workspace arrangement is persisted as post ids, so a thread left open in one session may have been
withdrawn before the next. A restored arrangement that resolves to one renders it; it does not drop
the window and it is not an error.

## Content — what a card renders, and what the composer writes

A post's content is text the node records and never reads (`TYPES_INTERFACE → Post typing and profiles`).
What a card shows for it is this client's rule, stated here; another client may render the same convention,
more of it, or none.

**The client contacts no third party on its own.** Nothing in content is fetched on render — not an image,
not a title, not a preview (`HOUSE_STYLE → Interaction → "Nothing is fetched from a third party without the
reader's act"`). A post that is nothing but a URL renders from the URL itself; an image loads on the reader's
press, and the host is shown before it.

**The grammar** is markdown's, closed to the constructs below and recognised by the client's own scanner. No
HTML string exists at any point: the renderer builds nodes, so an angle bracket is a character and raw HTML
is text.

| Construct | Form | Rendering |
|---|---|---|
| title line | one to six `#`, a space, text — any level the same; `#word` without the space is text | a block one step up the card's type — 17px, weight 600 |
| paragraph | consecutive lines; a blank line ends one; blank lines at either end are dropped | a block; a newline inside it is a line break; 8px between paragraphs |
| link | `[text](url)` — text non-empty, without `]`, plain: nothing nests inside it | `<a>` to the URL, the text as its words |
| bare URL | `http://` or `https://` at the start of the text or after whitespace or `(`, to the next whitespace; trailing `. , ; : ! ? ' "` trimmed, a trailing `)` trimmed when the URL holds no `(` | `<a>` to the URL, the URL as its words |
| image | `![description](url)`, and a bare URL whose path, lowercased, ends in `.png` `.jpg` `.jpeg` `.gif` `.webp` `.avif` | the description as text, then the control *show image from* + the host; the image on the press |
| bold, italic | `**text**`, `*text*` — `**` first; text non-empty, no whitespace at either edge, no emphasis inside, links and bare URLs allowed inside; an opener without its closer on the line is text; `_` is never a marker | `<strong>` at 600, `<em>` in the italic face |
| escape | `\` before one of `\ * [ ] ( ) ! #` | that character as text |

The parenthesised span of a link or image runs to its matching `)` — parentheses inside it nest — and holds
no whitespace; whitespace before the closer fails the construct. **A failed construct's characters are text and
the scan continues past them**, so a bare URL among them still links — `[](https://x)` shows `[](` and `)` as
text around a link. A `[text](url)` link is a link whatever its URL ends in.

**The URL gate.** One function serves the renderer and the composer: the string parses as a URL, its scheme
is `http` or `https` **followed by `//`**, and it holds no whitespace. Without the two slashes a string such as
`https:example.com/x` parses with the host the reader is shown, and the browser resolves it against the page's
`<base>` to a path of the client's own origin — one host shown, another opened. A construct whose URL fails the gate is text,
`[text](javascript:…)` included — its characters are, and the scan continues past them. The `href` is the author's string, never a normalised form; the host shown
is the parser's host — ASCII, so a lookalike domain shows as punycode — and it renders in mono
(`HOUSE_STYLE → Typography`).

**Every link opens a new tab with `rel="noopener noreferrer"` and `referrerpolicy="no-referrer"`, and carries
the URL as its `title`.** A loaded image carries the same referrer policy.

**The link card.** Content that parses to one paragraph holding exactly one link, one image or one bare URL,
and nothing else but whitespace, renders as the link card. For a link: the words as the card's text, and
beneath them the host as the `<a>` — the only control that opens the target. For a bare URL: the URL's path as
the text (nothing when it is `/`), the host beneath. For an image: the description as the text (nothing when
it is blank), the image control beneath; the press replaces the control with the image and the description
stays, as its `alt` too — *image from* the host when it is blank. A link inside longer text renders inline.

**An image loads on the reader's press.** Before it, no `img` element exists for the post; the control names
the host — a word control, the host in mono after it (`HOUSE_STYLE → Interaction`). The press replaces the control with the image in place — nothing else on the page changes — capped
at the card's width and 480px high, carrying the referrer policy and an `alt`: the description, or *image
from* the host when it is blank. The expanded state is kept per post and image for the session, so a
column re-render keeps it. A load that fails says so in place and offers the control again.

**A newline is a line break, a blank line a paragraph.** A card reads as the textarea did.

**The type control.** The composer's foot opens with a `<select>` at its left, ahead of the byte counter:
`text`, `link` and `image`, `text` every time the composer opens. `link` and `image` swap the textarea for two
one-line fields, `url` then `description`, focus on `url`; `text` restores the textarea. Each type keeps its
draft while the composer lives, and cancel asks when any draft holds anything. The composed content is what
the counter measures and what the submission carries: for `link`, the URL alone when the description is blank,
else `[description](url)`; for `image`, `![description](url)`, empty brackets when it is blank; in both, `\`,
`[` and `]` in the description are backslash-escaped. `post` is enabled for `link` and `image` when the URL
passes the gate and the whole fits. The reply composer carries the same control.

**The counter.** `N left` from the moment the composer opens, in UTF-8 bytes of the composed content, `N over`
in clay past `MAX_CONTENT_BYTES`.

## Client-side operations — the write surface

### The identity module *(write surface)*

**One identity at a time, encrypted at rest.** Storage holds an **envelope** under `notis.identity`, and
the exported file is the same envelope — one codec, and importing an encrypted file is storing it:

```json
{ "version": 1, "pubKeyHex": "<64 hex>",
  "kdf":    { "name": "scrypt", "salt": "<16 bytes hex>", "N": 65536, "r": 8, "p": 1 },
  "cipher": { "name": "chacha20-poly1305", "nonce": "<12 bytes hex>" },
  "ciphertext": "<the 32-byte seed ‖ the 16-byte tag, hex>" }
```

| Operation | Algorithm | Notes |
|-----------|-----------|-------|
| Key generation | `generateKeyPair()` from `@dagsocial/types`, over `@noble/curves` | the seed is the DER's last 32 bytes; the RFC 8410 wrapper `302e020100300506032b657004220420` is a constant the codec re-adds |
| Seal | scrypt (`@noble/hashes`) → a 32-byte key; ChaCha20-Poly1305 (`@noble/ciphers`) over the seed with `pubKeyHex` and `version` as associated data | a fresh salt and nonce per seal; a derived key is used once, which is what makes a random 12-byte nonce safe. The parameters travel in the envelope, so `N` can rise with no version bump, up to the bound below |
| Open | scrypt with the envelope's own parameters; the tag verified; the public key recomputed from the seed **must equal** `pubKeyHex` | a wrong passphrase, an edited header and a flipped byte are each refused with a reason |
| Import | an envelope, stored verbatim after one successful open; **or** a clear key file `{ pubKeyHex, privKeyBase64 }` — validated as before (48 bytes, the prefix, the recomputed key) and sealed under a passphrase the reader sets | the clear shape is a **file shape only** — a clear value found in storage reads as no identity and is left in place; this client writes no clear file |
| Export | a **fresh** seal under a password the reader types, downloaded as `notis-identity-<prefix>.json` | needs the seed, so a locked identity unlocks first |
| Signing | `ed25519.sign` from `@noble/curves` over the 32 transaction-id bytes, behind `sign(txBytes, txIdHex, pubKeyHex, hint?): Promise<SignResult>` | 64 raw bytes, hex in JSON, keyed by the hex public key; **answers `locked` while locked** (→ The wallet) |
| Post ID | the node's `postId` from the `POST /posts` response | never derived client-side — the node is authoritative and the value is in the reply |

**An envelope's scrypt cost is bounded.** `r` is `SCRYPT_R` (8) and `p` is `SCRYPT_P` (1) exactly, and `N` is a power
of two from 2 to `SCRYPT_N_MAX` (2¹⁸) — four times the seal's own `SCRYPT_N` (2¹⁶), the room left for the seal's cost
to rise (`CONSTANTS → Client defaults`). Each is a whole number, held where an envelope is parsed — the file an import
reads and the value storage holds alike: an imported file outside the bound is refused with the reason, and a stored
value outside it reads as no identity, as a clear value does, and is left in place. So no unlock derives a key at a
cost above `SCRYPT_N_MAX`'s, whatever an envelope names — 256 MiB and 0.72 s on the i9, against the seal's 64 MiB and
185 ms (measured 2026-10-20). A large `p` beside a small `N` stays under scrypt's own 1 GiB memory limit: `p` = 2¹⁶
took 3.2 s, and the limit admits sixteen times that.

**No Web Crypto, still.** scrypt and ChaCha20 are pure TS in the `@noble` family `@dagsocial/types` builds on, and the
randomness is `getRandomValues`, which no secure context gates. Both primitives are in Node's own
`crypto` (`scryptSync`, `createDecipheriv('chacha20-poly1305')`), so any Node tool opens the file with
the standard library — pinned by a test that decrypts a browser-sealed envelope under Node. ChaCha over
AES because a pure-JS AES leans on table lookups a pure-JS ChaCha does not need.

**The seed is decrypted on demand and lives for the tab.** A page load restores the envelope and the
public key only: `current()` answers `{ pubKeyHex, locked: true }`, reads carry `viewer`, the write
controls render. The first write — or the profile's own `unlock` — takes the passphrase, and the seed
then sits in JS memory until `lock`, a reload or the tab's end. No idle timeout. **Every write checks
`locked` before its flight**, because the unlock is a form in place, and a lock that lands between the
check and the signature is a race the flight answers as `notSigned` (→ The wallet): `post` shows the
unlock form in the composer's foot, `like` in a row under the card's meta row, downward and in response
to the press (`HOUSE_STYLE → Motion`), and success continues the flight.

**`sign` is asynchronous, and there are two implementations of one seam.** `sign(txBytes, txIdHex, pubKeyHex,
hint?)` answers a `SignResult` — `{ signature }`, `{ locked }`, `{ declined }` or `{ refused: reason }` (→ The
wallet). The in-page module, the web build's, signs from the seed in its memory and never answers
`declined`; the extension's proxy forwards to the background, whose seed lives for the browser, not the
tab, and whose prompt can decline (→ The extension). A drafted key in the extension lives in the
background's session store between `draft` and `create`.

**A signature is made for the key the transaction was built for.** `pubKeyHex` is the key the flow read from
`current()` when it began, and built the transaction's inputs and change for; **a key that is not the identity's is
`refused: key-changed`**, in both modules, and nothing is signed — an identity created or imported between the build
and the signature, in this page or another. The key is the page's claim: it can refuse a signature, and
neither module signs with it or computes anything for it.

**`sign` is the only path to the seed.** `current()` returns the public key and the lock state and
nothing else, and no DTO carries the seed. The module's surface:

```
current(): { pubKeyHex, locked } | null          draft(): Promise<Identity> — a key held, not yet stored
create(passphrase): Promise<Identity> — seals and stores the draft      discardDraft(): void
inspectFile(text): Promise<{ kind: 'clear' | 'encrypted', pubKeyHex }>
importFile(text, passphrase): Promise<Identity>  exportFile(password): Promise<string>
unlock(passphrase): Promise<void>                lock(): Promise<void>   forget(): Promise<void>
sign(txBytes, txIdHex, pubKeyHex, hint?): Promise<SignResult>   backedUp(): boolean   onChange(listener): void
policy?(): 'silent' | 'ask'   setPolicy?(p): Promise<void>   — the extension's proxy only (→ The extension)
```

**The browser may remember the passphrase.** Every passphrase form is a real `<form>` with a read-only
`username` field carrying the key and `autocomplete` of `current-password` (unlock) or `new-password`
(create, import, export), so a password manager saves and fills. The export form's username is
`<pubKeyHex> · file`, so a file password that differs from the at-rest passphrase does not offer to
overwrite the identity's saved entry.

**An identity change takes effect at once.** `onChange` fires on create, import and forget; the App
builds the pending ledger for the new key, drops the old key's poll and optimistic likes, and re-reads
every open surface with the new `viewer`.

### The wallet *(write surface)*

⛔ **There is no client proof of work and no challenge.** Posting is a karma-priced UTXO transaction:
karma boxes in, change out, a `KarmaPriceBox` carrying the price, and for a reply a `LikeAccrualBox`
carrying the parent author's share. The post rides inside that transaction — `postFieldBytes` is in
the `computeTxId` preimage — so the signature covers the post and a relay can no more rewrite it than
it can re-point a like.

**Reads before a write, in this order: `GET /karma/:key?pending=1` following `next`, then `GET /status`.**
Every output declares `createdAtBlock`, which may not be below any input's
(`TYPES_INTERFACE → Monotonic creation height`), and a `/karma` row carries no `createdAtBlock` — so
the client declares the `/status` height, and reading it *after* the boxes is what guarantees no
selected box is newer than the height declared: a pooled output declares no height above the tip it was admitted
at, since the node refuses one that claims a height its chain has not reached. **A send reads the other ledger by
the same rule: `GET /credits/:key?pending=1` following `next`, then `GET /status`** — and a credit row whose
`lockedUntilBlock` is above the `/status` height is left out of the view (`TYPES_INTERFACE → CreditBox`): the node
judges a spend at tip + 1, so the client is conservative by one block, and the node's refusal stays the truth.

**The spendable views are the node's pending view** (NODE_INTERFACE → UTXO queries → "`pending=1` answers the
pending view, as admission spends from it"): the reader's confirmed boxes no pooled transaction spends, and the
outputs pooled transactions create to the reader's key that none spends — the reader's own spends from this page,
from another page and from another browser alike, and a send to the reader the node pools. **The client keeps no
model of the pool**: a transaction the node drops returns its inputs to the view at the next read, and a spend made
anywhere else leaves it. In the extension the one model beside the views is of the reader's own writes waiting for a
node (→ "The waiting view"). **The views are the answering node's word** — no proof covers a pooled box — so they choose
a spend's inputs, gate it and fill the `rep` and `balance` rows, and the extension's verified figures never read them
(→ The extension → "The verified figures"). **There are two views, one per ledger:** the rep view is `/karma`'s and
the credits view `/credits`'s, so a send's change is never offered to a post, nor a post's to a send.

**The rep view holds two boxes at most, and every karma builder tells them apart.** The reader's **own
box** is their unmarked karma box — a pooled output to the reader is unmarked (`NODE_INTERFACE → Karma transition
rules → "No karma output carries the mark"`), so the change of the reader's latest pooled spend is the own box;
their **income box** is the one `GET /karma/:userId` answers with `income: true` — where the node pays what the reader
earns (`NODE_INTERFACE → Karma transition rules → "An identity holds at most two karma boxes"`). **A
builder names the own box, always** — the node refuses a karma spend that leaves it out — **and adds the
income box only when the own box does not cover the spend.** A spend that names the income box is refused
when a payout to the reader lands before it does, since the payout replaces that box; a spend of the own
box alone is not. A reader who holds no own box spends the income box. So a reader's rep can stand in two
boxes for as long as the own box covers what they do, and the total shown is the sum of both.

**The pending ledger holds the reader's own submissions, for what they draw** — the pending card, the like's
overlay, a flight's stage line, a landing — and for the bounded poll (→ "Landing is the one unsolicited update, and
it is bounded"); it chooses no input and gates no spend, which the views do. **An entry holds no input and no change**, since nothing
chooses a box from it: its kind, its subject, its transaction's id, its two heights (below) and, for a send, the
payment (→ The wallet window → "The `send` row"); an entry is marked **waiting** while its write waits for a node
(→ "A write no node answers waits"). **It is persisted, per identity** —
`notis.pending.<pubKeyHex>`, constructed for the loaded identity at start, so a key never sees another key's entries,
and a reload still draws what the reader submitted. **An identity change rebuilds the ledger for the new key at
once** (→ The identity module, `onChange`).

**A pending entry's expiry is the client's, and a node's answer can only bring it sooner.** An entry expires at its
`submittedAtHeight` plus `MEMPOOL_EXPIRY_BLOCKS` — the lifetime a node gives every transaction it pools
(`MEMPOOL_INTERFACE → What takes an entry out of the pool`) — or at the `expiresAtHeight` its answer carried when that
is a block height below it. **A waiting entry has no expiry while it waits**: at the answer to its send its
`submittedAtHeight` is the tip the client read then, and the rule runs from there, as the pool's lifetime runs from
admission (→ "Waiting writes go out at the first answer"). `submittedAtHeight` is the height the transaction was built at, the `/status` height its
outputs declare; for a faucet grant, the highest tip the client has read when it asks. The ledger applies the rule
where an entry enters it — added, and restored from storage — so every flow is covered, and a stored entry carrying a
later height is cut back at the next load: an answered height alone would let a node keep an entry drawn as pending,
and the poll running, for good, and across a node change, since the ledger is the identity's. **A 2xx is recorded
whether or not its body carries `expiresAtHeight`** — the transaction is the reader's own and may land, so it is
drawn as pending until it lands or expires. One whose `txId` differs from the built one is a client rejection — *"the node computed a different
transaction id"* — since the client records no entry under an id the node does not share; and so is one whose fields
are not their types — a `txId`, `postId` or `bondBoxId` that is not 64 lowercase hex, a `name` that is not a
well-formed one (→ Reading a node's answer). A 2xx body over its route's cap, or one that does not parse, ends
the flight as a transport failure does.

**Builders exist for a post, a like, a vouch, an unvouch, an invite, a withdrawal, a claim, a burn and a send, and
nothing else.** A root
post: change and a `karma_price` of `POST_PRICE_THREAD`. A reply: change, a `karma_price` of
`POST_PRICE_REPLY − REPLY_AUTHOR_SHARE`, and a `like_accrual` of `REPLY_AUTHOR_SHARE` to the parent's
**`confirmedAuthor`** from `GET /posts/:id` — never the row's `author`, which is a claim rather than the
topology. A like: change and a `like_accrual` of `LIKE_KARMA_COST` to the target's confirmed author,
`likeTarget` set, exactly one signature. A vouch: change and a `vouch` box of exactly
`VOUCH_KARMA_AMOUNT`, `voucherId` the reader's key, `targetId` the identity. An unvouch: one input — the
reader's live `vouch` box naming that identity, resolved from `GET /vouches?voucher=` **at the press**,
never from a cached set, since a box can be spent between a render and a click — and one
`vouch_escrow` output of the same value, `owner` the reader's key, `releaseAtBlock` the vouch's
`createdAtBlock` plus the network's `vouchCooldownBlocks` (`NODE_INTERFACE → Vouch transition rules`:
the cooldown runs from the cast; → Invariants → "A per-network number is read, never assumed"); no karma input and no
change. An invite: change and a `bond` box of
the amount the reader chose inside the network's `inviteBondMin`–`inviteBondMax`, `inviterId` the reader's
key, `inviteePublicKey` the pasted key. A withdrawal: one karma input — the reader's own box, or the income
box where they hold no own box — and one karma output of its value to the reader's key,
`postWithdraw` naming the post; the returned box is its change (→ The withdraw control). A claim: the
same one box in — it spends and returns one box — one karma output
of its value to the reader's key at index 0, its change, and one `username` box of `value: 0n`, `owner`
the reader's key, `name` the bytes as typed (`TYPES_INTERFACE → UsernameBox`); an empty view is a client refusal,
since the transaction needs one box to spend. A burn: karma covering `USERNAME_BURN_PRICE` and the reader's
`username` box in — the box resolved **at the press** from `GET /usernames?owner=`, never from a render — the karma
change at index 0 when any, and one `karma_price` of exactly `USERNAME_BURN_PRICE`
(`NODE_INTERFACE → Username transition rules`). A send: unlocked credit boxes covering the amount in — the
credits view above — the credit change to the reader's key at index 0 when any, the payment — one `credit` box of
the amount to the recipient's key — at the next index, and no `fee` box (`TYPES_INTERFACE → FeeBox`: a
transaction carrying none is valid consensus, and the relay floor is zero, `MEMPOOL_INTERFACE → Fee floor`); an
exact spend emits the payment alone. **Every credit output meets the per-byte floor** — `value ≥
MIN_BOX_VALUE_PER_BYTE × byteLength(boxRecordBytes(out, txId, i))` (`TYPES_INTERFACE → Box value domain`),
checked once the id is known, exactly as the node checks it — and a payment or a change below it is a client
refusal that names the floor, so the reader never spends a rejection to learn it. Zero change is no box
(`TYPES_INTERFACE → Box value domain`). Every builder is frozen against vectors held as constants in
`builders.test.ts`; a change that moves one is a wire change.

**The floor is the client's to know.** The node judges every rep spend against the rep view's `effective` — under
`pending=1` the `remaining` admission judges a spend against at `tip + 1` — a post may spend all of it, and every
other spend only what stands above `KARMA_MINIMUM` (`NODE_INTERFACE → Karma transition rules → "A karma spend is
covered by effective karma, over the block's body as a whole"`). **The client holds each spend to the same rule
before it signs**, against the `effective` of the read its own flow made: a thread while `effective ≥
POST_PRICE_THREAD`, a reply while `effective ≥ POST_PRICE_REPLY`, a like while `effective − LIKE_KARMA_COST ≥
KARMA_MINIMUM`, a vouch while `effective ≥ VOUCH_MIN_BALANCE`, an invite while `effective − bond ≥ KARMA_MINIMUM`, a
burn while `effective − USERNAME_BURN_PRICE ≥ KARMA_MINIMUM`; a withdrawal and a claim spend and return one box, and
the node judges no spend of 0. **A like, a vouch, an invite or a burn the rule refuses ends as a refused signature
does** (→ "A flow can end before the node ever sees it: `notSigned`") — nothing signed, nothing sent, its step undone —
its line the spend's own *… not sent:* and the floor's sentence, *vouch not sent: the last N rep is for posting.*,
*invite not sent: …*, *burn not sent: …*; a post the rule refuses is a client refusal (→ "Nothing retries"), the
composer's *not enough rep to post right now.* **What a surface offers reads the number the `rep` row shows** (→ The profile window): the
composer's `post` (→ Invariants → "Affordability is known before the attempt"), the invite form and its bond's
maximum (→ The profile window), `burn` (→ The username row), the `your vouch` row (→ The author window) — in the
extension, `post` reads the waiting view where the composer's read gets no answer (→ "A page no node answers offers
what can wait"). **`like`
stays live at the floor**: a press the row's number refuses answers *like not sent: the last N rep is for posting.*
in the report line a like's rejection takes, `N` being `KARMA_MINIMUM`, and moves no count; a press it admits
takes its overlay at once, and a refusal from the flow's own read undoes the overlay with the same line. *The last N
rep is for posting* is the floor's one sentence on every surface that names it.

**The reader's spends run one at a time, per ledger.** A rep spend — a post, a like, a vouch, an invite, a
withdrawal, a claim, a burn — makes its reads only once the rep spend before it has its answer: the node's, a
transport failure, or `notSigned`. So each flow reads the rep view with every earlier spend of this page in it, and
two presses never select one box; in the extension a ledger's waiting writes go before every press on it (→ "Waiting
writes go out at the first answer"). A press made while one is in flight waits its turn behind it, in press order,
and keeps its own step at the press — the like's overlay, a flight's `submitting…`. **A press waiting its turn
belongs to the key and the node it was made under**: a change of either ends every press still waiting — no read,
nothing signed, nothing sent. A change of the key takes the press's step with everything the old key had standing
(→ The identity module); a change of the node ends the press as a decline ends one (→ "A flow can end before the node
ever sees it: `notSigned`") — its step undone, and the decline's line wherever the press's surface stands when the
press ends: the composer still open with its text and *post not sent.*, a row's flight its own *… not sent.*, a card's
in the report line of each list that holds its post — none where the change has drawn no such list yet (→ The settings
window). **In the extension no press is made under a node**: it is sent where the client's order names when its
turn comes (→ The extension → "The mesh is the extension's first path"), so a change of the key alone ends one, and a
node added by hand ends none. A send queues the same way on the
credits view, apart from the rep spends; an unvouch spends a `vouch` box, no view's, and queues with neither. A spend
from another page, or another browser, can still meet a box this page selected: the node's 409 (→ "Nothing retries a
rejection").

**A credits amount crosses the API in base units and reaches the face in $NOTIS.** Every `value` on the wire
is a decimal string of base units — 10⁻⁸ of a credit (`TYPES_INTERFACE → Denomination`) — and the face never
shows one: a base-unit amount is formatted as $NOTIS with up to eight decimals and no trailing zeros, and a
typed amount is parsed the same way — digits, at most one point and only between digits, at most eight
decimals, nothing else. One
module does both, and every surface that shows a credits amount reads it — the `$NOTIS` row, its confirm and
flight lines, and the extension's prompt (→ The extension). Rep is indivisible and stays a plain integer.

**Nothing retries a rejection.** A rejection is one `Rejection { status, message }`, normalised from both body
shapes the node uses — `{ error: <status>, reason }` and `{ error: <message> }`; the reader sees the rejection, and
the next spend reads the views anew. **A send that ends with no answer is no rejection**: in the extension the same
bytes go to the next node in the client's order, and the first answer of any status is the send's (→ The extension →
"The mesh is the extension's first path"); in the web build it ends the flight as a transport failure (→ Reading a
node's answer), and in the extension, once every node is tried, the write waits for a node (→ "A write no node answers
waits"). **A rejection's words follow the node's message, never its status alone**: a
409 is the pool's conflict over a box another pooled spend holds (`MEMPOOL_INTERFACE → getBoxWithPending`), which
reads *that rep is still tied up in a spend that has not landed.* on every rep surface, and a like the node already
holds reads *you have already liked this post* only from the node's own words for it.

**A flow can end before the node ever sees it: `notSigned`.** Beside `ok` and `rejection`, every submit
flow answers `{ ok: false, notSigned: 'locked' | 'declined' | 'refused', reason }` when the signature did
not come — the key locked between the pre-check and the signature, the prompt declined (→ The
extension), or the signature refused. It means *nothing was spent and the node never saw this*, and it
is answered without a stage: **the composer's collapse into the hollow card happens after the
signature, not before it.** The post flow calls `onSigned` between the signature and the POST, and the
composer path collapses there; so on `notSigned` **the composer is still open with its text** —
`locked` mounts the unlock form in its foot, `declined` re-enables it with one foot line, *post not sent.*,
`refused` re-enables it with the reason — *post not sent: <reason>.*, *one approval at a time.* for a
second prompt, and *post not sent: another key is loaded now.* for `key-changed` (→ The identity module → "A
signature is made for the key the transaction was built for"). That is the
fourth ending beside the three above — landed, expired, rejected: the text is still there, and the reader
made no mistake. The other writes keep their optimistic step and undo it — the like's overlay, the
withdraw's transient flight, the vouch mark, an invite's, a claim's or a burn's row flight — with the
line in their report: *like not sent.*, *withdraw not sent.*, or *your key is locked* for the race. A
`try again` on an expired card returns to *expired* on `notSigned`, `try again` still offered. A
transport failure after the collapse stays the rejected ending.

**A write no node answers waits.** In the extension a post — a root or a reply — a like, a vouch, an invite, a
withdrawal, a claim and a send to a key **wait for a node** when no node answers their flow, and while the verdict reads
*your-node* (→ The extension → "The verified tip"), signed and kept with no send until the reader answers: its reads before the
write, or its send once every node in the client's order is tried. No answer is what the write rule reads as none — a
transport failure, `status: 0`, the deadline's included (→ Reading a node's answer), from every node, or an order
holding no node to send to; any answer of any status is the node's, and keeps every rule above. A flow whose reads got
no answer builds from the waiting view (→ "The waiting view"), holds the spend to the floor against it (→ "The floor is
the client's to know"), asks for the signature as any flow does, and sends nothing; a flow whose send got no answer
keeps the transaction it signed. Either way the write waits: its transaction, a post's text and what the spend took and
returned are kept in the waiting store, and its pending entry is marked waiting. A waiting post's id is the client's
own, `computePostId(txId, 0)`, and the post enters the post cache then as a submitted one does (→ The extension → "The
post cache"); a reply's parent's or a like's target's author is the one its cache entry states, and a target the cache
does not hold ends the flow as a transport failure. **An unvouch, a burn and a send to a handle never wait**: each
resolves a box or a holder at the press, from a node and never from a cache, so with no node answering each ends as a
transport failure. The web build keeps no waiting store, and a write no node answers ends its flight as a transport
failure.

**The waiting view.** Per ledger, the last spendable view a flow of the identity read — its boxes, its `effective`,
the `/status` height and era — recorded at every read a node answered, and advanced by each waiting write on that
ledger in the order they were made: its inputs out, its change in, `effective` less what it took. **Every spend the
client sends and a node takes advances it the same way** — a write answered 2xx at once as well as a waiting write
sent later — so the view never offers a box the reader's own sent spend has used. A waiting write's
outputs declare the view's height, never above a height a node answered, so no output claims a height the chain has
not reached. **A flow with no waiting view ends as a transport failure** — there is nothing on this browser to build
from. **The view and every waiting write carry the chain's name** (→ The extension → "The chain's name"), and a view of
another chain answers nothing.

**A page no node answers offers what can wait.** In the extension, a control drawn from the reader's own view —
`/karma?pending=1` for rep, `/credits?pending=1` for credits — reads the waiting view of the chain the client names
(→ "The waiting view") where the page's read of that view has ended with no answer and the page holds no node's answer
of it: `withdraw`, enabled while the waiting rep view holds a box (→ The withdraw control); the `send` row, standing
while the waiting credits view holds a box (→ The wallet window). The composer's `post` reads it where its own read at
the open gets no answer (→ Invariants → "Affordability is known before the attempt"). With no waiting view each reads
as on any failed read. **The rows read `—`**: the `rep` row and the `balance` row show a node's answer, never the client's (→ The
profile window → "The `rep` row is the rep view's `effective` alone"). **The invite form, `vouch` and `claim` are not
offered there**: each reads what only a node answers — the key's membership and the invites it has, the vouches it
stands behind and its held stake, whether it holds a name — and the waiting view holds none of it. A page holding a
node's answer of the view reads that answer, and a press there waits as any flow does (→ "A write no node answers
waits"). The web build keeps no waiting view: its controls read the node's answer alone.

**The waiting store keeps every waiting write as a record of its own**, per identity — `notis.waiting.<pubKeyHex>.…`
in `localStorage` — never one list rewritten whole, so no page's write drops another's; a flow builds on the view and
records its write under one lock per identity (`navigator.locks`), so two pages build in turn, the second on the
first's change. A record that does not parse is dropped alone. A waiting write of a key not loaded stays stored, and
goes out when that key is loaded and a node answers.

**Waiting writes go out at the first answer.** None goes out while the verdict reads *your-node*. At every corner read
a node answers (→ The status corner), at every
first page of the feed a node answers, and at a verified tip run that names a new chain — once the client's verified tip
has named the chain — the page sends each ledger's waiting writes in the order they were made, one at a time, by the
write rule (→ The extension → "The mesh is the extension's first path"), the first answer of any status each one's; a
send that again reaches no node leaves it, and those after it, waiting. A ledger's pass runs as a spend in that ledger's queue (→ "The reader's spends run one at a time, per
ledger"), one page sends at a time under a lock, and every page sends every waiting write of the loaded identity,
whichever page made it. A 2xx goes on as a submitted write: its entry stops waiting, and its expiry runs from the tip
the client read at the answer (→ "A pending entry's expiry is the client's, and a node's answer can only bring it
sooner"); a 2xx whose transaction id, or a post's id, differs from the waiting one's is a client rejection, as on any
send. Nothing goes out while no page of the extension is open: the reader runs in the page.

**A refusal ends what it strands.** A waiting write the node refuses is shown as any rejection is and never retried
(→ "Nothing retries a rejection"); every later waiting write on its ledger that spends its change — or the change of
one so ended — ends unsent, *not sent: the one before it was refused.*, and the next press reads the views anew. A
waiting write of another chain than the one the verified tip names ends unsent, *not sent: the chain changed.* Each
ends in its surface's line, where a rejection reads.

**A waiting write is drawn as pending** — the pending card, the like's overlay, a row's flight — its stage line
*waiting for a node*, and after a reload as before it: a waiting post's pending card is drawn from its record — its
text and its parent — where no node lists it. The status corner is unchanged: its muted dot is how the reader sees that no node answers
(→ The status corner).

**Reconcile runs on the reader's own refresh and on the bounded poll below.** A pending post is landed
when `GET /posts/:postId` answers `confirmed`, expired on a 404 or once the tip passes
`expiresAtHeight`; a pending like is landed when `likedByViewer` turns `true`, and the row the reconcile
fetched then replaces the post's row wherever the client holds it — the feed, every thread containing it,
the posts index, an open `@posts:` window — so every surface shows the node's count, green, with no
refresh. That field reflects
store records only, so **the client overlays its own pending like onto the count** — the +1 in muted ink, the
word `like` gone — until it lands or expires.
A pending vouch is landed when `GET /vouches?voucher=<key>` lists the pair; a pending unvouch when the
pair is absent — the escrow it creates is no signal, since one born past its release height is returned
by the next block's settlement and its cooldown row can stand for a single block the poll never sees
(`NODE_INTERFACE → Vouch transition rules`); a pending invite when `GET /invites/<key>`, read whole
(→ Reading a node's answer → "A whole-list read is bounded"), lists a bond naming the invitee; a pending withdrawal
when `GET /posts/:id` answers a tombstone — the withdrawn marker (`NODE_INTERFACE → The withdrawal phase`), and expired
at once on a 404 — each expired once the tip passes its `expiresAtHeight`.
A pending claim is landed when `GET /usernames?owner=<key>` answers the name, a pending burn when it no longer
does — one read per reconcile while either stands, as the bonds are read once for an invite — each expired once
the tip passes its `expiresAtHeight`; the answer is the reader's own name (→ The username row).
A pending send is landed when **the one page its payment box would open** lists it: the box's value is the amount and
its id `computeCandidateBoxId(payment, txId, index)`, exact, and `/credits` is ordered `value DESC, id`
(`NODE_INTERFACE → UTXO queries`), so `GET /credits/<recipient>?after=<amount>:<the id less one>&limit=1` answers the
box as its one row whenever the recipient holds it — a page is strictly after its key, and no id lies between an id
and the id less one. One request a block for each pending send, whatever the recipient holds, so a send to a key
whose listing runs past its bound still lands; an id of all zeros, which has no id below it, is read as pending. It is
expired once the tip passes its `expiresAtHeight`; on landing the reader's own `/credits` is re-read and the `$NOTIS`
row's balance moves in place (→ The wallet window). A pending credits grant is landed when `GET /credits/<key>` lists
the box the faucet named (→ The faucet step).

**Every ending of a pending entry is the node's word, in both builds** — the node read, in the extension the node the
client routes the read to: a row it answers, a 404, a list that
names the box or does not, and the height `/blocks/current` answers. A node that answers a height past every entry's
ends them all, as it could by a 404 each; an ending changes neither view, which is the node's already. No ending
moves value. **A landing reads the plain listings, never `pending=1`**, which lists a pooled box before any block
holds it — a send's one page, a credits grant's `/credits`, a rep grant's `boxCount`. The height is held to a block height, as every
field of an answer is held to its type (→ Reading a node's answer).

**The reader's vouch set is client state read from the node, never stored:** `GET /vouches?voucher=<key>`
to the end of `next` at identity load, again on every vouch or unvouch landing, and the cooldown arm
beside it. The set, with the ledger's pending vouches overlaid, is what the author window's `your vouch` row reads (→ The author
window). The cooldown arm is the escrow gate — after any unvouch, no cast until `releaseAtBlock`
(`NODE_INTERFACE → Vouch transition rules`) — which the client withholds as a courtesy, like the floor
(→ "The floor is the client's to know"); the node's refusal stays the truth for every other rule.

**Landing is the one unsolicited update, and it is bounded.** While the ledger holds an entry the
client reads `GET /blocks/current` every 15 seconds, and when the height moves it reconciles the
ledger's entries. It runs only while the client's own submissions are pending and stops at zero; it
refreshes no feed, no thread and no count; a landed card changes colour and nothing else
(`HOUSE_STYLE → Motion`) — with one exception: a landed withdrawal turns the reader's own card into the
withdrawn card, the shape they asked for (→ The withdraw control).

**A landed submission is replied to where it stands.** Until a `↻` reads it back as the node's row, the
reader's own landed reply stands in its pane as its submission card, and that card takes `↩ reply`, the
strip and `link` as a confirmed card does. The composer its `↩ reply` opens stands beneath that card, and
the reader's own reply to it beneath that in turn — each a level deeper, to the cap a thread's rows hold —
so a conversation the reader carries on alone needs no `↻` between its replies.

### The profile window *(identity interface)*

**The face says `rep`, and the API says `karma`.** Wherever the client shows a person the unit of reputation — a
row's label, a balance, a price, a stake, a bond, a reason, a control's word, an `aria-label`, a `title` — the word is
`rep`; `karma` appears on a surface only where it names the API's own path or field. The coin, where a surface ever
shows one, is `$NOTIS`; the API's `credits` likewise. Identifiers, classes, DTO fields and the builders keep the API's
names (`HOUSE_STYLE → Voice`).

**Three header controls open the three windows — profile, wallet, settings — at the right of the app bar, the
theme toggle after them at tiling.** At one column the three are glyphs (→ The workspace) drawn in the house
technique (`HOUSE_STYLE → Illustration`) as inline SVG in `currentColor` — a person, a wallet, a gear — the same
for every reader and for no reader — the window says who — labelled *open profile*, *open wallet*, *open
settings*; no identity colour and no avatar, as below. At tiling they are words in one outlined style: the
profile control reads `profile` with no identity; with one, the key prefix in mono — `shortHex(pubKeyHex, 16)`,
the card's own rule, so an identity reads the same way in the header and on a card — or the handle
(→ The identity display); then `wallet`, then `settings`. No avatar and no identity colour: nothing may invite a reader
to check identity by colour (`HOUSE_STYLE → Identity colour`). Each opens its window — `@profile`, `@wallet`
(→ The wallet window), `@settings` (→ The settings window) — in the workspace by the placement rule every window
follows, and a second press raises the open window.

**The window is rows, label and field, in two states.** With no identity: one line — *"no identity in
this browser. create one, or import a file."* — then `create` and `import`. With one:

```
username     @Name · burn — here while the reader holds a name (→ The username row)
key          the whole 64 hex, mono — a control: a press copies it
username     the claim form  /  the flight — here while the reader holds none (→ The username row)
rep          the number that spends, or the faucet step
invites      K available · the invite form · the reader's standing bonds
passphrase   locked · unlock  /  unlocked · lock
export · forget — each a form in place (import is offered only with no identity loaded)
```

The window holds the key's own rows and nothing else: everything `$NOTIS` is the wallet's (→ The wallet window)
and every preference the settings window's (→ The settings window). The window's `↻` is live and re-reads
`/karma/:key` and the reader's name.

**The key is a control, and a press copies it.** The whole 64 hex in mono at the labels' size, labelled *copy
this key*; the press writes it to the clipboard and the word `copied` follows the key, muted, until the window
is next drawn — the copy glyph's pattern (→ Links), no timer. Where the clipboard refuses, the key becomes
selectable text followed by *— copy it by hand*. The backup line stays beneath it until the first export.

**The six operations are forms in place, and each is a real `<form>`** the browser's password manager
can save from (→ The identity module). Enter submits, Esc cancels and returns focus to the button that
opened it, and a refusal is one sentence in the voice register under the fields.

- **Create** and **import** are offered only with no identity loaded — switching keys is `forget`, then
  one of them, so a loaded key is never silently replaced. Create drafts a key (`generateKeyPair`) first and
  shows it as the form's username — the key exists before the passphrase is typed, so the browser's
  saved entry names the key it will later unlock, as the unlock form's username does — takes two `new-password` fields (matching,
  non-empty, **no minimum length** — the manager makes the strong ones and a rule only nags), seals and
  stores the draft, and leaves one standing line under `key` until the first export: *"this key lives in this browser only. export it to keep it."* Import is a native file picker:
  a clear file gets a set-passphrase form, an encrypted one a `current-password` form whose successful
  open admits it.
- **Export** unlocks first if locked, takes two `new-password` fields under the username
  `<pubKeyHex> · file`, seals fresh and downloads `notis-identity-<prefix>.json`; the backup line clears.
- **Forget** asks in place — *"forget this key on this browser? without an exported file it cannot be
  recovered."*, the never-exported fact first when it applies — `forget` and `keep`, focus on `keep`, Esc keeps.
  It clears the envelope, the seed and the backup flag, leaves the key's pending ledger, and returns the
  window to its empty state.
- **Lock** drops the seed; **unlock** takes the passphrase — *"that passphrase does not open this
  key."* when it does not.

**No window renders standing.** Resident, member and root are the node's bookkeeping — `member` is the node's
predicate and `invitesAvailable: null` the node saying root (`NODE_INTERFACE → UTXO queries`); the client reads
them for what they gate — the `invites` row's line, the reason a reader cannot vouch (→ The author window) — and
shows the word on no surface (user, 2026-09-18).

**The `invites` row** *(membership actions)*: the line — `K invites available` for a member, *"as many
as your rep covers"* for a root, *"invites come with membership"* for a resident; the form, a real
`<form>` in place shown only when an invite is available and the rep view's `effective` less the minimum bond
leaves `KARMA_MINIMUM` standing (→ The wallet → "The floor is the client's to know") — the invitee's key, 64 hex
pasted out of band, and the bond, a whole number from the network's `inviteBondMin` to the lesser of its
`inviteBondMax` (→ Invariants → "A per-network number is read, never assumed") and `effective − KARMA_MINIMUM`,
**default the minimum**, anything else the form's refusal line — with what happens under it: *"they receive the
bond's rep from the pool. your bond comes back as they receive likes, one rep per three, and the
rest goes to the pool after N blocks."* (`INVITE_BOND_VEST_PER_LIKES` from `@dagsocial/types`, the network's
`inviteProbationBlocks`); the flight in the row, the deferred unlock in the row when
locked; and beneath, **the reader's standing bonds** from `GET /invites/<key>`, one row per bond —
the invitee's identity (→ The identity display, so the reader can vouch for their own invitee here)
and the bond's value — following `next`. No settle height: no view serves it, and the client invents
no number. The available count drops when the bond lands, in place, never animated.

**The `rep` row is the rep view's `effective` alone** (→ The wallet), in mono — the `remaining` admission judges the
reader's next spend against, never the face `total`, which would promise rep the next spend does not have, and never
the plain listing's `effective`, which promises rep the reader's pooled spends already hold; the row's label says what
the number counts, so no unit follows it (user, 2026-09-18). This is the one place a rep balance rests on the
reading surface. **The number takes a new value whenever one is read** (`HOUSE_STYLE → Motion`) — the window's `↻`,
**every 2xx of the reader's own spend and every landing of one**, each of which re-reads `/karma?pending=1` (a post, a
like, a vouch, an invite, a withdrawal, a claim or a burn changed what it counts; the number is the node's answer,
never the client's prediction), and in the extension every verified tip. **In
the extension, beneath the number and only when something is not whole, one muted line says
what the verified-figures run could not prove** — *87 rep proven at block 9005 · 5 rep landed since*, *the node served
no proof for your rep*, *not checked — the chain is not verified* — and, where the row's number is not the plain
listing's `effective` the run valued, what the number is — *87 rep proven at block 9005 · 82 rep to spend in the next
block, by this node's word* — **and under the full rule the line and the number
are clay**: *this node's proof of your rep did not verify*, *the node lists 5 rep the chain does not hold*, *the chain
holds 5 rep the node does not list* (→ The extension → "The verified figures", the rule and every line). **A listing
with no box reads its line too**, beneath the faucet step or *no rep yet.*, where no number stands to turn clay. The
number is the rep view's `effective` in every state; a row every box of which proved, whose valuation reproduces the
plain listing's `effective`, and whose number is that `effective`, reads exactly as it reads on the web. **A card by the
loaded key reads `· you`** after the prefix, muted ink, text only.

### The wallet window *(write surface)*

**`@wallet`** — an `@`-window like `@profile`, opened from the header's `wallet` control (→ The profile window) by
the placement rule every window follows, raised rather than duplicated, persisted in the arrangement. The bar
reads `wallet` and carries no spine. **Everything `$NOTIS` lives here and on no profile** — not the reader's own,
not an author's (user, 2026-09-18). With no identity loaded the window is one line — *"no identity in this
browser. the profile window creates or imports one."* With one, rows:

```
balance      the spendable sum in gold · the locked line · or the faucet step
send         the send form / the confirm row / the flight · the pending line
```

The window's `↻` is live and re-reads `/credits/:key` and `/status`, which the window also reads when it opens — the
`balance` row's empty states wait on a `/status` answer, and that answer is the reader's own state's (→ Reading the
feed and threads → "No answer overwrites a newer one"). A pending send
reconciles whether or not the window is open (→ The wallet); the update in place happens where the row is.

**The `balance` row**: the balance from `GET /credits/:key?pending=1` — the credits view's spendable sum (→ The
wallet), formatted as $NOTIS, in `gold` (`HOUSE_STYLE → "Gold means credits and nothing else"`) — and beneath it, when
a box is locked, one muted line, *N $NOTIS more unlock by block H*, H the latest `lockedUntilBlock` among them.
With no box spendable at the `/status` height: the faucet step when a faucet is set (→ The faucet step), else *no $NOTIS
yet.* — both only once a `/status` answer stands; until then the row reads `—` in their place. **The balance
takes a new value whenever one is read** — the window's opening and `↻`, every 2xx of the reader's own send and every
landing of one (a send's and a grant's landing are read off the plain `/credits` itself, open or closed — → The
wallet → "Every ending of a pending entry is the node's word, in both builds"), and in the extension every
verified tip while the window is open (`HOUSE_STYLE → Motion`). **In the extension, one more muted line of the same element stands beneath the figure only when the verified-figures run could
not prove the whole balance** — *87.5 $NOTIS proven at block 9005 · 12.5 $NOTIS landed since*, *… · 12.5 $NOTIS not
checked yet*, *the node served no proof for 12.5 $NOTIS*, *not checked — the chain is not verified* — or when the
figure is not the plain listing's spendable sum the run valued — *87.5 $NOTIS proven at block 9005 · 75 $NOTIS to
spend in the next block, by this node's word* — **and under the
full rule that line and the gold figure are clay**: *the node lists 12.5 $NOTIS the chain does not hold*, *the chain
holds 12.5 $NOTIS the node does not list*, *this node's proof of the balance did not verify* (→ The extension → "The
verified figures"). **A listing with no box reads its line too**, beneath the faucet step or *no $NOTIS yet.*, where
no figure stands to turn clay. Gold still means credits: the figure
gives up the colour only while the node's own proof of it fails, as the corner's height does on `refused`. The figure is
the credits view's spendable sum in every state; a balance every box of which proved, and whose figure is the plain
listing's spendable sum, reads exactly as it reads on the web.

**The `send` row** stands while a box is spendable, and while a send's own line stands — its flight, the pending
line, *sent* — so a send of the whole balance still reads its ending; in the extension on a page no node answers, a
box of the waiting credits view, the balance reading `—` above it (→ The wallet → "A page no node answers offers what
can wait"). The
send form, a real `<form>` in place: the recipient — a 64-hex key or a handle, the leading `@` optional — on a line
of its own, and beneath it the amount in $NOTIS beside the boxed `send` on one line — a short field, since an amount is
never long, and the box the primary action's, green as `new post` is (`HOUSE_STYLE → Interaction`). **An identity input takes a key or a handle, and a handle is resolved at
the press** through `GET /usernames/:name` (`NODE_INTERFACE → Identity parameters`) — a signed transaction carries
keys only — an unknown one refused in place, *no one holds that name.*; then, **in the web build, the confirm
row**, the burn's pattern: *send 12.5 $NOTIS to @bob · <prefix>?* — the handle when one resolved, and always the
key it resolved to, in mono, the prefix the identity display renders — with `send` and `keep`, focus on `keep`, Esc
keeps; **in the extension there is no confirm row**: the handle is checked against the verified chain first (→ The
extension → "The verified names") — **the row reading *checking @bob…* in the flight's place while the check runs, and
a press during it doing nothing**, so one press is one check and at most one prompt; a press takes away the ending the
send before it left in the flight's place — and once it proves `k` deep (`proven`), `send` shows
the key the proven box names beneath the field, in mono, and goes to the flow — the prompt is the confirmation (→ The
extension) — the build told apart by the
identity module implementing `policy`, the predicate the policy row reads. A locked identity unlocks in place
first — in the confirm's place on the web, under the form in the extension — and the next press needs no second
unlock; the flight
renders in the row; a pending send — *12.5 $NOTIS to @bob · submitted*, from the ledger's entry, so it survives a
reload — stands until it lands, when the line reads *sent* and the balance moves in place, or expires. **The
form keeps its values on every ending but an accepted submission, which clears it** — the fourth ending
(→ The wallet). Refusals in the register: an amount that is not digits with up to eight decimals, or zero, is
*an amount is digits with up to eight decimals.*; a recipient that is neither is *that is not a key or a name.*;
the reader's own key is *that is your own key.*; a payment or a change below the floor names it — *send at least
N $NOTIS.*, *that leaves change under N $NOTIS — send a little more, or all of it.*; a shortfall is *not enough
$NOTIS.*; a decline is *send not sent.*, a refusal *send not sent: <reason>.*, the lock race *your key is locked*
(→ The wallet, `notSigned`); in the extension, a handle that does not prove `k` deep is *this node's answer for @bob
did not verify.* (`absent`, `unproven`), *the node served no proof for @bob.* (`no-proof`), *@bob is too new to check yet.* (a
second `unchecked`), *@bob is too new to send to by name — send to a key instead.* (`young` after the press's one
tip run), *@bob can't be checked — the chain is not verified.* (`thin`, `refused`), *@bob can't be
checked.* (a check that ends without an answer — a check is total, so only a defect reaches it) — the form keeping its
values, nothing signed. **A press belongs to the node, the key and the window it was made under**: a change of the node or of the key, the
wallet closed, or its form ended with nothing left to spend, ends it — its check, its answer and an unlock it owed —
and nothing of it lands. In the extension the prompt is the one
confirmation, because credits always prompt (→ The extension).

### The settings window *(read surface)*

**`@settings`** — an `@`-window opened from the header's `settings` control (→ The profile window), placed,
raised and persisted as every window is. The bar reads `settings` and carries no spine; its `↻` renders disabled,
since nothing here is read from the node (→ The workspace). It needs no identity. Rows:

```
theme           the theme it would switch to
identity tint   two sample bars · spine · wash · both · off
node            the node this client reads — blank resets to the build's
sign each rep action · don't ask / ask — in the extension only (→ The extension)
a Notis link opens · on the site / here — in the extension only (→ The extension)
serve posts · off / on — in the extension only (→ The extension)
debug           show / hide — in the extension only (→ The extension → "The debug log")
```

**The `theme` row is the phone's theme control**: at one column the workspace header carries none
(→ The workspace), so the row is where a phone reader switches; at tiling the header's word does the same
(`HOUSE_STYLE → Colour`). **The identity tint shows what it sets**: above the four words stand two sample title
bars — one focused, one not, two fixed stops of the identity arc (`HOUSE_STYLE → Identity colour`) — wearing the
chosen tint. They are not controls: no handler, no pointer, hidden from assistive technology; and they follow a
press with no re-render, since the tint is the root's attribute and custom properties — the press moves the four
words' pressed state in place and rebuilds nothing, so the pressed word keeps the keyboard's focus. **The `node` row** holds
the effective base: any origin works, blank resets to the build's default, and a change drops everything loaded
and re-reads it from the new node (→ The client is served from the node's own origin). **In the extension the row
adds a node by hand**: the address a node prints at start, its `/p2p/` id included and no DNS component, kept in the
page's storage and handed to the client as the reader's own node (`MESH_INTERFACE → Discovery → "A node added by
hand"`); blank removes it, and adding or removing one drops nothing loaded. **The reader may switch it off**: the row
reads `off` with `turn on`, kept as `notis.node.hand.off`, and a page starts without it until the reader turns it on.
**While it disagrees the row holds the question** in clay — *your node serves a chain that does not continue the one
you verified. It may be compromised.* or *another node serves a heavier chain than your node. Your node may be
compromised.* — with the word controls `continue on this node` and `disable it`, each the client's answer once; the
question lives in this row alone, and nothing else moves (`HOUSE_STYLE → Motion`). **The window draws whatever a
node answers**: it reads nothing from the node, and no answer a node gives reaches it unchecked (→ Reading a node's
answer), so the way to another node is always open. **The policy row**, *sign
each rep action: don't ask · ask*, is the background's policy (→ The extension), read through `state` and set
through `policy`; it renders only when the identity module implements `policy` — the extension's proxy — so the
web build has no such row. **The links row**, *a Notis link opens: on the site · here*, is the background's links
preference (→ The extension), read from `storage.local` and set through `links`, with or without an identity; it
renders only when the identity module implements `links` — the extension's proxy, in a build whose `notis-public`
is not empty — so the web build has no such row either. Its hint: *a link that opens a tab of its own lands in this workspace. a link
followed inside a page stays there — its `add to workspace` brings it here.*

**The serve row**, *serve posts: off · on*, is the reader's choice to answer nodes' requests for posts' text from the
post cache (`MESH_INTERFACE → Block gossip → "A client that serves answers the nodes it reads"`; → The extension → "A
serving read is answered from it"): off by default, kept in the page's storage as `notis.serve` — `'1'` while on, any
other value or none off — with or without an identity. While on, a hint stands beneath it: *nodes this page reads from
may ask it for posts, and learn which ones you hold and your address.* A press that changes it redials every node at
once, and the row reads the choice as the press left it. It renders only where the build hands the client a way to
serve — the extension, which holds a post cache — so the web build has no such row.

**The debug row**, *debug: show*, opens the snapshot beneath it (→ The extension → "The debug log") at the reader's
press, the word reading `hide` while it stands; the window opens with it closed. Open, it reads the lines a person
glances at — the build and its commit; each node, how it is reached (its transport and path — over FIPS `fips · through`
the node its link rides, by its `.fips` name `webrtc-direct · .fips` — or its API base, or that it is not reached), its standing and its read time in whole milliseconds, a node found at an access point reading `found on
this network`; the last read of the access point's identity URL — `not looked up`, `nothing answered`, `refused` or
`found`; the chain's tip, the verdict and the agreement counts; the log's events and bytes against
its bound — then the box *include my key, name and transaction ids* with `save as file`, `clear log`, and `refresh`,
which takes the snapshot again. **Each value is a copy control**, the key row's pattern (→ The profile window → "The
key is a control, and a press copies it"): a press copies the value the snapshot shows, whatever the box says — the
reader sees what they copy — `copied` follows it muted until the window is next drawn, and where the clipboard refuses
it the value stands as selectable mono text followed by *— copy it by hand*. `clear log` asks in place — *clear the
log?* with `clear` and `keep`, focus on `keep`, Esc keeps — as `forget` does. Machine data is mono
(`HOUSE_STYLE → Typography`). It renders only where the build hands the client a debug log — the extension — so the web
build has no such row.

**No `faucet` row and no `arrangement` row.** The faucet's base is the build's value (→ The faucet step), and the
arrangement is persisted text with no row of its own (→ The workspace).

### The faucet step *(identity interface)*

**In the rep row, one word — `ask the faucet for rep` — while three things hold:** an
identity is loaded, its rep view's `boxCount` is 0, and a faucet base is configured. Not a header control:
a grant is once per key for ever (`NODE_INTERFACE → Faucet`), so a standing control would sit dead before
its one press and after it. The request carries only the public key, so a **locked** identity can ask.

**A faucet is a fact of the deployment, not of the network**, so the client reaches it as it reaches the
node: the shell's `notis-faucet` meta, written by the build from `VITE_FAUCET_BASE` and editable after
(→ The client is served from the node's own origin) — empty means no faucet and no button. **No preference
overrides it** (user, 2026-09-18): the web release's value is the path beside the API, the extension build's the
testnet faucet's absolute base (→ The extension). In development the proxy takes a second target from
`NOTIS_FAUCET`, and the base is `/faucet` while it does, so the one knob carries both. **In the extension the
press asks the browser for the faucet's origin first** — the one optional host permission (→ The extension) —
inside the press itself and before any other asynchronous work, since a browser grants a permission only from a
reader's act; an origin already granted answers at once with no dialog; refused, the window's report line reads
*the browser refused access to that origin.* and no request leaves.

The call, `POST <faucet>/karma { pubkey }`, lives in its own module beside the write client — the read
client stays GET-only and the write client stays the node's edge — and the faucet's `{ error }` bodies
normalise to the same `Rejection { status, message }`. In the register: a relayed 400 → *"this key
already had its faucet grant."*; 429 → *"the faucet is busy right now. try again in a while."*; 503 →
*"the faucet is empty right now."*; anything else → *"the faucet said:"* and the message, lowercased.

**The wait rides the bounded poll, as a `grant` entry in the pending ledger.** A 202 adds
`{ kind: 'grant', txId, expiresAtHeight, submittedAtHeight }`, so the tip poll runs while it stands and
stops at zero (→ The wallet). Reconcile is the plain `GET /karma/:key`: `boxCount` risen → landed, and the row's
fixed line box reads the balance; past `expiresAtHeight` and still zero → expired — *"no block took the
faucet's invite by height N."* with `ask again`. Colour and text in a fixed box: the geometry price the
motion contract asks of pending state (`HOUSE_STYLE → Motion`).

⛔ **A 202 without `expiresAtHeight` is refused** — *"the faucet did not say when its invite expires."*
— the faucet relays the field (`NODE_INTERFACE → Faucet`), so an answer without it is not the route's; a grant
reserves nothing of the reader's, so refusing one releases nothing. The expiry a 202 carries is bounded as every
entry's is (→ The wallet).

**The $NOTIS step, in the wallet's `balance` row — `ask the faucet for $NOTIS` — while an identity is loaded, a
faucet base is configured, a `/status` answer stands, and its credits view shows no box spendable at that height**
(→ The wallet window). A grant records the highest tip the client has read (→ The wallet), and an ask before any
`/status` answer would record none. The call is `POST <faucet>/credits
{ pubkey }` in the same module; the answer is `202 { txId, status, expiresAtHeight, boxId }`
(`NODE_INTERFACE → Faucet`) — the transfer's expiry relayed from the node, and the id of the box the grant
creates. The wait rides the ledger as a `creditGrant` entry whose subject is that box id; reconcile is the plain `GET /credits/:key`: the box listed → landed, and the row's
balance reads it; past `expiresAtHeight` and absent → expired — *no block took the faucet's transfer by height
N.*, and `ask again` beside it once a `/status` answer stands, for the step's own reason; the line survives a change of
the node being read, so it can stand before one does. A 202 without a numeric `expiresAtHeight` or a 64-hex `boxId` is refused, for the reason
above. The relayed refusals map as the rep step's do, except a 400 — credits repeat, so it is not the
once-per-key rule: *the faucet refused that key: <message>*.

### The username row *(username surface)*

**A name is claimed and burned from the profile window, in one row whose place follows the name** — above `key`
while the reader holds a name, below it while not, placed by every draw of the window — three
slots, line, form and flight, drawn where the row stands by a landing, as the invites row is, so a landing moves
text and colour in a fixed row and never the window (`HOUSE_STYLE → Motion`): a claim that lands reads `@Name` where
its form stood, and the next draw of the window — a window opened, closed or moved, the `↻`, a reload — places the
row on top. What the row shows follows the
reader's own name, read from `GET /usernames?owner=<key>` at identity load, on the profile's `↻`, and on every reconcile while a claim
or burn stands (→ The wallet); a 404 is *holding none*, and a read not yet answered is `—`.

- **Holding none, nothing pending, a rep box to spend:** the claim form — a real `<form>`: one text field
  (*the name to claim*, `maxlength` `M`, no autocomplete, no autocapitalise, no spellcheck) and the boxed `claim`
  beside it on one line — the box the primary action's, green as `send` is (`HOUSE_STYLE → Interaction`) —
  one refusal line, and under it *free, once per key. 1 to M letters, digits or _, shown as typed; one name is
  one name whatever its case. a later burn costs N rep and restores the claim.* — `M` is `USERNAME_MAX_BYTES` (24)
  and `N` is `USERNAME_BURN_PRICE`, both from `@dagsocial/types`, wherever the row or a refusal names them. The
  value is trimmed and one leading `@` dropped, since `@` is the
  written form and never the name (`ARCHITECTURE → Usernames`), and refused with *a name is 1 to M letters,
  digits or _.* unless `isValidUsernameBytes` accepts its UTF-8 bytes — the one implementation of the rule,
  never a copy and never an HTML `pattern` (`TYPES_INTERFACE → Content limits`). A locked identity mounts the
  unlock form in a row under the form, and success continues (→ The identity module). The client looks no
  name up before the attempt: a claim costs nothing but the transaction, and its refusal is one sentence.
- **Holding none and no rep box:** one line — *a claim spends and returns one rep box; this key has none.*
  — the gate the withdraw control reads (→ The withdraw control); no form.
- **A claim or a burn pending** — the ledger's entry, durable across a reload: the pending handle in `inkMute`
  and the stage line `submitted` in the flight slot, `submitting…` while the press is in flight; no control.
- **Holding `@Name`:** the handle, the word `burn`, and *held since block N. a burn costs N rep and restores
  your free claim.* `burn` is disabled with the reason as its `title` — *a burn costs N rep, and the last M rep is
  for posting; this key has less*, `M` being `KARMA_MINIMUM` — while the rep view's `effective` less
  `USERNAME_BURN_PRICE` stands below `KARMA_MINIMUM` (→ The wallet → "The floor is the client's to know"), the
  invite gate's shape; the node's refusal is the truth for everything else. The press asks in place, as `forget` does — *burn @Name for N rep? the name is
  open to anyone again, and your free claim returns.* with `burn` and `keep`, focus on `keep`, Esc and `keep`
  restoring the word — and the question's `burn` signs, the unlock form in the question's place first when the
  identity is locked. The name and its box are resolved at the press (→ The wallet).

**The flight ends in the row.** A rejection reads *claim rejected:* or *burn rejected:* and the node's refusal
as a sentence — *that name is taken.*, *this key already holds a name.*, *that name is not 1 to M letters,
digits or _.* (`M` as above), *a claim for that name is already pending.*, *this key already has a claim pending.*,
*that name is not held any more.*, *the node's pool is full right now.*, *can't reach the node right now.*, else the
node's message lowercased — and the form or the word returns (`HOUSE_STYLE → Voice`). A landing re-renders the row
and the header (→ The identity display) and nothing else. An expiry reads *no block took this by height N.* with
`try again`, which rebuilds from the current view with the same name; the entry is removed.

### The identity display *(membership actions)*

**Wherever an identity is shown it is the handle `@Name` where the row carries the name, else the key prefix in
mono, then `· you` on the reader's own** — cards in the feed and in panes, a title bar, an endorser row and a bond
row, the author window's subject line. **The handle** is `@` and the name as the node carries it — as typed at
the claim, never lowercased, never shortened: a shortened name is a different name, so on a bar the excerpt
yields — in the page's proportional face at weight 600 in `ink`, class `handle`, never mono
(`HOUSE_STYLE → Typography`: a name is what a person reads aloud); on an open card it fades as the prefix does. A hex-looking
name is legal and reads as a handle by its `@`, its face and its ink, where a prefix is mono and muted. **Where
the prefix is a control the handle is the same control** — the who row's button, its label and its handler,
only its text and its face changed. The rows that carry a name: a card's who row from its row's `authorName`,
a thread's bar from its root row, the standalone page's title (→ The standalone thread), the reader's own
submission cards from the reader's own name, the header's profile control, the profile's `username` row (→ The
username row) and the standalone header's display from the reader's own name, the author window's bars and `name` row
from its subject's (→ The author
window), an endorser row from its row's `voucherName` and a standing-bond row from its row's `inviteeName`. **An endorser row and a bond row carry the handle**: the endorser row from its row's `voucherName`, the bond row from its row's `inviteeName` (`NODE_INTERFACE → Usernames`), the prefix where the name is `null`. **In the extension a handle the chain does not back is clay** — the text alone: the same control, the same face and size, nothing moving (`HOUSE_STYLE → Motion`), at every site above (→ The extension → "The verified names"). **A row fetched before a
landing keeps what it fetched** — the reader's own claim or burn landing re-renders the header and the profile
row and nothing else (`HOUSE_STYLE → Motion`); the feed's ↻ brings newer posts and leaves the rows on screen as
they are, a thread's ↻ re-reads its rows, and a reload re-reads everything (→ What the feed reads, and what a
card shows for it). The
prefix is `shortHex(key, 16)` on a card and the whole key in a window. **No mark rides beside it**: a vouch
is cast and read in the author window alone (→ The author window), so a card reads the same with or without
an identity loaded — the prefix, `· you` on the reader's own, the date. The count a reader sees is the
author window's endorsers line, from `GET /vouches?target=`.

**The prefix on a card is the way into the author window, and it looks exactly like the text prefix
it stands in for.** It is a `<button>` in the who row (`aria-label` *"open this author"*) rendered as the
prefix itself — mono, muted ink, no outline, no fill, no padding, the same box and baseline as the text
prefix a card shows where the prefix is not a control — so a card reads the same with or without an
identity loaded and nothing on it is styled as a browser button. Its affordances are the pointer cursor,
the keyboard focus ring (`HOUSE_STYLE → Accessibility contract`: hover is never the only route) and a
hover that darkens the ink to `ink` and changes nothing else (`HOUSE_STYLE → Interaction`). It has no
boundary but its text, so the border floor does not apply; the text meets the text floor as `inkMute`
does. **The same rendering holds wherever a prefix is a control** — an endorser row in the author
window, a standing-bond row in the profile — at that row's prefix size. The strip stays the card's only
control for opening a thread and the card body stays selectable text (`HOUSE_STYLE → Interaction`). On
a title bar the prefix is text and opens nothing: the bar is the tightest space in the design. Opening
a window spends nothing, so the panes-only rule that governs like and reply does not bind it. **It is the
pattern every word control follows** (`HOUSE_STYLE → Interaction`): the word alone in its row's face, `ink`
at rest and `inkMute` when it cannot act, the focus ring, the underline on hover where hover exists, and at a
coarse pointer a 36px hit box by padding a negative margin absorbs.

### The author window *(membership actions)*

**`@author:<64hex>`** — an `@`-window like `@profile`, opened from an identity's prefix — in the workspace; the
standalone page opens none (→ The standalone thread) — by the placement rule every window follows, raised rather than duplicated, persisted in the arrangement (`isWindowId`
accepts the prefix with 64 hex). The bar reads `author · <prefix>` — `author · @Name` when the subject holds a
name (→ The identity display), in every column holding the window, stacked or focused, as its read lands, the way a
thread's bar reads its load — and carries no spine. `↻` is live and re-reads the endorsers page and the
subject's name (`GET /usernames?owner=`). Rows:

```
key          the whole key, mono
name         @Name · no name — loading… before the read
endorsers    N vouches, then one row per voucher — their identity, following next
your vouch   vouch · vouched since block N · unvouch — or the one-line reason the reader cannot
posts        a word that opens the author-posts window beside this one
```

No standing and no balance: an author's window shows neither (→ The profile window, → The wallet window). **In the
extension a clay handle in the `name` row carries one clay line beneath it** — *this node's answer for this name did not
verify* — the element the figures' line is (→ The extension → "The verified names"); no other site grows a line. **The
line is drawn with the window's render** — the window opening, its `↻`, a read that fills it — and never by a result
alone: a result that lands after the window rendered turns the handle clay or ink in place and leaves the line and the
rows beneath it where they stand until the next render, since a line that arrives or leaves unasked pushes the rows
below it (`HOUSE_STYLE → Motion`).

**`vouch` is a word, and this row is the one place a vouch is cast**
(`HOUSE_STYLE → Interaction`): a press on it vouches at once — no confirmation — with the stakes sentence
beside it; a locked identity mounts the unlock form in the row's place first (→ The identity module). While
the vouch flies the row carries the flight's stage line in the word's place — `submitting…`, `submitted` —
as an unvouch does, and the landing renders `vouched since block N`; a rejection's line reads there too.
**`unvouch`**, a word too, resolves the vouch box at the press (→ The wallet); a pair already gone
re-renders the row to `vouch` and says so — *"that vouch was already withdrawn."* Its copy states what
happens: the stake is held until block N and no new vouch until then. The reasons the reader cannot
vouch, one line each: *"vouching comes with membership"*, *"your stake from an unvouch is held until
block N"*, *"this is you"*, and while the rep view's `effective` is under `VOUCH_MIN_BALANCE` *"the last N rep is for
posting"*, `N` being `KARMA_MINIMUM` (→ The wallet → "The floor is the client's to know"). While no rep view has
been read, the row on another key's window reads `—` and offers no action: membership is the view's to answer, so no
reason that reads it stands before it does (→ The wallet → "A page no node answers offers what can wait"). With no identity loaded the window is the
read surface exactly — key, name, endorsers, posts, and no `your vouch` row.

**The author-posts window — `@posts:<64hex>`** — opened from `posts`, placed by the same rule (from the
feed, the author window takes the first column and the posts the next), raised when open, persisted.
Its body is `GET /posts?author=<key>` — the author's committed posts, newest first, following `next` —
as feed cards: the strip, the prefix, `· you`, the like count and word and the copy glyph by the feed card's rules
(→ What the feed reads, and what a card shows for it), and no reply, which lives in the pane the strip
opens. `↻` reports what it did — `4 new posts` / `no new posts`. The bar reads `posts · <prefix>` — `posts · @Name` when the author holds a name — no spine.

### The withdraw control *(author's own controls)*

**Withdraw is the author's first own control, and it lives in the card's meta row inside a pane.** On the
reader's own confirmed live post — the pane's root included — the meta row's first slot — where `like`
sits on another's card, and the read-only like count on the reader's own — gains the word `withdraw`
after that count, beside `↩ reply` — both words (`HOUSE_STYLE → Interaction`); the count stays. `· you` in the who row stays text. The control
appears nowhere else: not on a feed card (the author's controls live inside a pane; a feed card's controls are
`like` and `link`), not on a pending card or the client's own submission, not on a withdrawn card (a post
withdraws once), not in the `@posts:` window's cards, never with no identity loaded.

**Two presses, the second in a confirm row.** The first press mounts a confirm row after the meta row —
where the unlock row mounts, one row at a time — reading *"withdraw this post? the content goes; the
replies stay."* with two actions, `withdraw` and `keep`, focus on `keep`; `keep` and Esc remove it. The
second press, on the row's `withdraw`, signs: a locked identity gets the unlock form in that row's place
first, and success continues the flight (→ The identity module). The copy never says "deleted" (→ The
withdrawn state).

**The client withholds one gate: a key with no rep box cannot sign a withdrawal.** The transaction
spends and returns one karma box, so with an empty spendable view the button renders disabled with the
reason as its `title` — *"needs one rep box to sign with; this key has none"* (`HOUSE_STYLE →
Interaction`); in the extension on a page no node answers, the view is the waiting rep view (→ The wallet → "A page no
node answers offers what can wait"). With no view read, and none waiting, its `title` is *"can't read your rep right
now"*. The maturity bind, liveness and authorship are the node's to refuse.

**The flight runs in the slot.** The second press replaces the `withdraw` button with the stage line —
`submitting…`, then `submitted`, the like count staying beside it — and the ledger holds a `withdraw` entry:
its subject the post, its `expiresAtHeight` the ledger's (→ The wallet). A reload
renders `submitted` from the entry. **Landed:** the entry's `GET /posts/:id` answered the withdrawn marker,
and the client replaces the row in place with what it fetched — in every open thread the post becomes the
withdrawn card at its depth (the marker's `parentRefs`, `NODE_INTERFACE → Withdrawal`), the feed and any
`@posts:` window drop the row, the live-post index forgets it — and re-renders only the columns holding
it; no thread and no feed is refreshed. **The client's own submission of the post goes the same way:** a
landed root submission leaves the feed as the row does, and a landed reply submission becomes the
withdrawn card at its depth in every open thread that holds its parent — the marker joins that
thread's descendants ahead of its ↻, so no rendering of the reply implies it was deleted; the count
stays the node's until the ↻. A submission card is the composer's placeholder until the reader's ↻
replaces it with the node's row, and a withdrawal landing is the one event that settles it sooner.
This is the one landing that changes a card's shape (→ The wallet, `HOUSE_STYLE → Motion`).
**Expired:** the stage line reads *"no block took this by height N."* with `try
again`, which rebuilds from the current view and submits anew; the entry is removed. **Rejected:** the column's report line reads *"withdraw rejected: …"* with the node's
refusal in the voice register — its known refusals mapped to sentences, as the like's and the vouch's
are (`HOUSE_STYLE → Voice`) — and the control returns; a transport failure reads *"withdraw rejected:
can't reach the node right now."* and leaves nothing pending.

## Writes

| Client action | Endpoint | Standing |
|---------------|----------|----------|
| Ask the faucet for karma | `POST <faucet>/karma` — `{ pubkey }` → `{ txId, status, expiresAtHeight }` | *(identity interface)* — the faucet's edge, not the node's (`NODE_INTERFACE → Faucet`) |
| Ask the faucet for $NOTIS | `POST <faucet>/credits` — `{ pubkey }` → `{ txId, status, expiresAtHeight, boxId }` | *(identity interface)* — the faucet's edge, repeatable (`NODE_INTERFACE → Faucet`) |
| Submit a post | `POST /posts` — `{ tx, content }` → `{ postId, status, expiresAtHeight, txId }` | *(write surface)* |
| Like | `POST /likes` — `{ tx }` → `{ status, txId, expiresAtHeight }` | *(write surface)* |
| The reader's rep and $NOTIS | `GET /karma/:userId?pending=1`, `GET /credits/:userId?pending=1` — the views; the plain `GET /karma/:userId`, `GET /credits/:userId` for a landing and the extension's verified figures | *(write surface)* — the spendable views (→ The wallet) |
| Vouch | `POST /vouches` — `{ tx }` → `{ status, txId, expiresAtHeight }` | *(membership actions)* |
| Unvouch | `DELETE /vouches/:targetId` — `{ tx }` → `{ status, txId, expiresAtHeight, karmaReturnsAtBlock }` — the one non-`POST` write; the client reads the release from the cooldown arm, not the last field | *(membership actions)* |
| Invite | `POST /invites` — `{ tx }` → `{ status, txId, expiresAtHeight, bondBoxId }` | *(membership actions)* |
| The reader's vouches, cooldowns and standing bonds; an identity's endorsers and count | `GET /vouches?voucher=`, `GET /vouches?voucher=&cooldowns=1`, `GET /invites/:userId`, `GET /vouches?target=` | *(membership actions)* — reads, in the read client |
| Withdraw | `POST /posts/:id/withdraw` — `{ tx }` → `{ status, txId, postId, expiresAtHeight }` | *(author's own controls)* |
| Claim a name | `POST /usernames` — `{ tx }` → `{ status, txId, expiresAtHeight, name }` | *(username surface)* |
| Burn a name | `POST /usernames/:name/burn` — `{ tx }` → `{ status, txId, expiresAtHeight }` | *(username surface)* |
| The reader's own name; an author's name | `GET /usernames?owner=` — 404 is *no name* | *(username surface)* — a read, in the read client |
| Send $NOTIS | `POST /credits/transfer` — `{ tx }` → `{ status, txId, expiresAtHeight }` | *(write surface)* |
| A handle's holder | `GET /usernames/:name` — 404 is *unknown* | *(write surface)* — a read, in the read client; resolved at the press, before a send builds |

**The write client is its own module beside the read client.** The read client issues `GET` requests
and nothing else, and that stays literally checkable; the writes live next door, and a `viewer`
parameter is a query on a `GET`, not a write.

**There is no identity registration endpoint.** A key is created in the browser and becomes known to
the node by appearing as the author of a transaction the node accepts. No route registers one, and a
client that expects to announce itself first is built against an endpoint that does not exist.

## Dependencies

- **No WASM.** Pure-TS only, per the preference order the project holds for every package.
- No server-side rendering — a static bundle, served beside the API by default.
- Modern browser. **No Web Crypto.** Keys and signatures are pure TS through `@noble/curves`, the
  family `@dagsocial/types` already builds on, so the write surface needs no secure context and adds no
  primitive the read surface lacks. The identity envelope's scrypt and ChaCha20-Poly1305 are the same
  family — `@noble/hashes` and `@noble/ciphers` — and its randomness is `getRandomValues`, which no
  secure context gates (→ The identity module).
- **In the workspace the client depends on `@dagsocial/types`, on `@dagsocial/node-reads` for reading a node's
  answers in both builds (→ Reading a node's answer), and on `@dagsocial/nipopow-client` for the extension's
  verifier**, which brings `@dagsocial/nipopow` and `@dagsocial/validation` with it, and on `@dagsocial/net`'s browser
  entry with `libp2p` and the `@libp2p/*` packages for the extension's mesh, each at the version `MESH_INTERFACE → Place
  in the workspace → "libp2p is pinned"` names; tree-shaking keeps `validation`'s signature path out of every bundle,
  and the web build's assets carry none of them (→ The extension, the build check).
- **Manifest V3, and nothing added.** The `chrome.*` surface the extension uses is declared in the
  package's own `chrome.d.ts`; `@types/chrome` is not a dependency, and no polyfill is (→ The extension).

## Preconditions

- `@dagsocial/node` HTTP API reachable from the client's origin — the node answers every origin — and, for the
  extension's mesh, a node's endpoint by its key (`MESH_INTERFACE → The node endpoint`)
- Static assets served, fonts among them — self-hosted, never fetched from a third party
- The standalone path `<base>p/<id>` answered with the client's shell — by the node's `GET /shell/:id`
  behind the host's proxy for a preview, or the shell plain without one (→ Links)

## Invariants

- **A private key never travels to any server.** It is stored, used and exported in the browser, and
  an export is the reader's own file (→ The identity module). *(write surface)*
- **Storage never holds the seed in the clear.** The stored identity is an encrypted envelope, the seed
  is decrypted into memory on demand and for the tab only, and a clear value in storage reads as no
  identity (→ The identity module). *(identity interface)*
- **In the extension the seed is never at rest in the clear either**, and it lives for the browser, not
  the tab: the envelope in `storage.local`, the seed in `storage.session` only (→ The extension).
  *(extension)*
- **The background signs only a transaction it decoded itself, under an id it recomputed itself.** The
  page's bytes and id are claims; a mismatch is refused, never signed (→ The extension). *(extension)*
- **The prompt's summary is derived from the transaction**, never from what the page says about it; a
  page-supplied body is shown only when it hashes to the commit (→ The extension). *(extension)*
- **The web bundle carries no extension code.** The build checks it; the App is one source tree in two
  builds (→ The extension). *(extension)*
- **Nothing crosses the bridge but a post id.** The bridge holds nothing and reads no storage, only a 64-hex id
  is acted on, nothing flows back to the page but its event's cancellation, and the background takes the bridge's
  two messages from this extension's own content script on a public thread page alone — and every other message
  from the extension's own pages alone, so a web page's process reaches no signature (→ The extension).
  *(extension)*
- **The website shows a reader without the extension nothing of it.** The offer is a DOM event inside the
  press, cancelled or not; the page names no extension (→ The way into the workspace). *(extension)*
- **Every read carries the viewer's key once an identity is loaded, and none does before.** *(write
  surface)*
- **A consensus constant is imported; a per-network number is read.** `POST_PRICE_THREAD`,
  `POST_PRICE_REPLY`, `REPLY_AUTHOR_SHARE`, `LIKE_KARMA_COST`, `USERNAME_BURN_PRICE`, `KARMA_MINIMUM` and
  `VOUCH_MIN_BALANCE` are consensus and ruled
  (`CONSTANTS → Post price and likes`, `CONSTANTS → Usernames`, `CONSTANTS → Karma`, `CONSTANTS → Vouch`) and come from `@dagsocial/types`; what differs per
  network is never held as a constant (→ "A per-network number is read, never assumed"). *(write surface)*
- **Affordability is known before the attempt.** Opening a composer reads the rep view once; a price its
  `effective` does not cover disables `post` and says so, so the reader never spends a rejection to learn
  what the client already knew; every other rep spend is held to the floor before it signs (→ The wallet → "The
  floor is the client's to know"). In the extension a read no node answers takes the waiting view's `effective`
  instead (→ The wallet → "The waiting view"), so a composer opened while no node answers offers `post` as the post
  it would make can wait; with no waiting view the foot says the rep could not be read, as on any failed read.
  *(write surface)*

- **The client reads the protocol era; it never holds one.** `GET /status` → `protocolVersion` is the
  era at `blockHeight + 1`, and the field is in every id preimage, so a client learns the era before
  it signs. A build constant would agree with one network and be refused by another
  (`ARCHITECTURE → Protocol Versioning`). *(write surface)*
- **A per-network number is read, never assumed.** `vouchCooldownBlocks`, `inviteBondMin`,
  `inviteBondMax` and `inviteProbationBlocks` differ per network: an unvouch's `VouchEscrowBox.releaseAtBlock` is
  pinned as `vouch.createdAtBlock + vouchCooldownBlocks`, so a client holding a constant builds a transaction the node
  rejects. **A build that names its network reads them from that network's profile** (`profileFor` of the shell's
  `notis-network`, → The client is served from the node's own origin), never from a node's `/status` — the network
  is the build's, as the proof-of-work profile the extension's tip verifier holds is, so no node moves the bond a
  reader signs silently; **a build that names none — the web build — reads them from `GET /status`**, its node being
  its authority by contract. *(write surface)*
- **Content length is enforced in UTF-8 bytes before submission** — `MAX_CONTENT_BYTES` is 300 bytes,
  and one emoji is four of them; the composer counts it down from the moment it opens (→ Content).
  *(write surface)*
- **All hashing is client-side; the node verifies, it does not assist.** *(write surface)*
- **A credits amount reaches the face in $NOTIS, never in base units**, and a typed amount is parsed to base
  units by the same module (→ The wallet). *(write surface)*
- **The read surface holds no key and signs nothing.** Its boundary is checkable: it issues `GET`
  requests and nothing else, and it constructs no transaction.
- **The standalone workspace is never persisted, and only the lock holder writes the arrangement.** A page
  opened on a post's URL never touches `notis.layout`; a workspace tab writes it only while holding
  `notis.workspace` (→ The standalone thread, → The way into the workspace).
