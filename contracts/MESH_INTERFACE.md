# MESH Interface Contract

## Scope

The mesh is how a browser reaches a Notis node's HTTP API by the node's key over libp2p, with no DNS name and no hosted
page. **A Notis node run with a mesh role is a mesh node** — one process under its node key (`NET_INTERFACE → The node
key`), `@dagsocial/net` carrying the transports, the roles, the DHT and the endpoint (→ Place in the workspace).
**It changes no consensus, wire or HTTP API rule.** Every answer a client checks is checked by the code the extension
runs. The client is a reader in the nodes' own block gossip, under `net`'s rules (→ Block gossip). **The client is
`@dagsocial/web`'s** — its reasoning about nodes is the extension's first path (`WEB_INTERFACE → The extension → "The
mesh is the extension's first path"`) — and `@dagsocial/mesh-poc` holds the page, the stage and the client's cases on
Node.js (→ Place in the workspace); what the stage has to show is → Acceptance.

It carries Notis's own traffic, and the FIPS traffic it forwards for the public FIPS mesh (→ FIPS); never IP: no exit
to the internet, no IP tunnel. The one name a client looks up is a node's `.fips` name, and only for a node nothing
else reached (→ FIPS → "A reader looks a node up by its .fips name when nothing else reached it").

## Place in the workspace

**The node half is `@dagsocial/net`'s**, under `NetConfig.mesh` (`NET_INTERFACE → The mesh`), configured by the node's
`MESH_*` settings (`NODE_INTERFACE → Configuration`). **The browser half is `@dagsocial/net/browser`**: the reader's
handshake, the gossip rules, the block check, the reader's libp2p options and the mesh fetch, importing no Node
built-in and reading no Node global. **The client is `@dagsocial/web`'s `src/mesh/`**, exported as
`@dagsocial/web/mesh`: the node list, the client's chain, the server pick, the STUN list, the check and the client over
them, which run in the browser as written, held to it by the member's browser typecheck. `tools/mesh-poc` is a member
under `tools/`: it depends on `@dagsocial/web` and on the members its stage and cases reach, and holds the page, the
stage and the client's cases that start a WebRTC transport — node-datachannel's binding holds its live
`RTCPeerConnection`s on one thread per process, and a second worker thread holding one crashes it, so each such file
runs in a process of its own. No WASM. One native module, `node-datachannel` under
`@libp2p/webrtc`, serves WebRTC on Node.js: the WebRTC-direct listener and dials, and a private node's WebRTC.

**FIPS is `mmalmi/fips-ts` and `mmalmi/fips-tcp`**, pure TypeScript, `@dagsocial/net`'s dependencies by release
tarball (→ FIPS → "The FIPS packages are pinned by release tarball").

**libp2p is pinned.** `libp2p` and every `@libp2p/*` dependency of `net`, of `@dagsocial/web` and of `tools/mesh-poc`
are at an exact version, one version per package across the three.
They reach places libp2p does not promise to keep — its `components` object, for a listener added after start (the
secure WebSocket, a private node's relay listens) and for the listener addresses a private node prints; the dial
queue's `dial-queue:calculated-addresses` progress event and its `AggregateError` order, for per-address attribution
— and each is held by a case against the real libp2p, so an upgrade that moves one fails its case. **Six
packages carry local patches** (pnpm's `patchedDependencies`, the diffs under `patches/`), each held by a case against
the patched package: `@libp2p/webrtc`, whose certificate renewal timer re-arms past Node's timer limit (→ Transports →
"The WebRTC-direct certificate persists"), and whose WebRTC-direct listener ties each inbound connection to the UDP
port its request arrived on — unpatched, every connection takes the first listener's port, so a node with two
WebRTC-direct listeners on different ports answers nothing on the second (measured 2026-11-28: the IPv6 host's
listener at the mesh address beside the IPv4 one, → FIPS → "The node listens for WebRTC-direct at its mesh address and
announces it nowhere"); `@libp2p/http-utils`, whose `readHeaders` hands a request's body back to its
stream and whose Node-side server adapter is kept out of the browser's import path; `@libp2p/http-fetch`, whose
request line carries the URL's query, whose string and bytes bodies keep the `content-type` the caller set, and whose
string body is counted in UTF-8 bytes for its `content-length` — so a mesh read keeps its query and a mesh write its
JSON body, as over HTTP (→ The node endpoint); `libp2p`, whose connection manager holds each address to a bound on its
inbound connections still upgrading — an IPv6 address by its /64, an IPv4-mapped one as its IPv4 address — and releases
an address's count when an upgrade ends (`NET_INTERFACE → Readers → "An address upgrades at most four inbound
connections at once, each within five seconds"`), and whose address manager passes over an address that names no IP —
a FIPS address — where it would read one's IP: an observed address of that kind is not stored, and no IP or DNS mapping
holds one (→ FIPS); `@libp2p/gossipsub`, whose router moves its stream to a peer onto
the newer connection the peer's own stream arrives on, and keeps a peer whose replaced stream fails (→ Block gossip →
"A peer's gossip follows its newest connection"), and which takes and lets go of a direct peer while it runs (→ Block
gossip → "A node's readers are its router's direct peers"); and `node-datachannel`, the WebRTC stack `@libp2p/webrtc`
runs in Node, whose polyfill `RTCPeerConnection` forgets a data channel the remote side opened once it closes, as it
forgets one it opened, and closes its data channels when it closes — so a WebRTC connection that stays up holds no
channel of a stream that ended. `node-datachannel` reaches the node through `@libp2p/webrtc`'s version range, `net`
declaring it at that version for its case, and its patch names the one version the lockfile resolves: an install that
resolves another fails on the unused patch. A pin that moves carries its patch to the new version, the cases deciding
that it still applies and still holds.

## Identity

**One key, two spellings.** A mesh node's identity is an Ed25519 key in the form a Notis identity takes
(`TYPES_INTERFACE → Identity`):

- **the Notis spelling** — the 32-byte public key as 64 lowercase hex characters, the `UserId` spelling of the HTTP
  API. The client shows it and a node list names it.
- **the peer id** — libp2p's identity multihash over its protobuf key encoding: `00 24 08 01 12 20` followed by the 32
  bytes.

Each converts to the other. A peer id of any other key type, and any spelling but 64 lowercase hex, is refused.

**The key persists.** A mesh node's key is its node key, read by `net`'s `loadNodeKey` from `NODE_KEY_PATH` under its
rule (`NET_INTERFACE → The node key`): created on first start, never overwritten, a file of any other form refused and
left as it is. A node that restarts keeps its peer id. A client's key is its own, made for the session.

**A mesh node holds a FIPS key beside it** (→ FIPS): the key the FIPS mesh routes to it by, never an identity a client
dials it by.

Nothing about a mesh key touches the chain.

## The mesh URL

`notis-mesh://<notisId><path>` names a path on a node's HTTP API by the node's key —
`notis-mesh://<64 hex>/nipopow/proof/24/20`. The path keeps its query. Any other scheme, a key that is not 64
lowercase hex, or an empty path is refused.

It is the `url` an `HttpFetch` over the mesh takes, so every reader that takes an `HttpFetch` — `@dagsocial/node-reads`'
readers, `@dagsocial/nipopow-client`'s `resolveTip` — runs over the mesh unchanged.

## Transports

| Between | Transport | |
|---|---|---|
| node and node | TCP; WebRTC-direct | |
| browser to a public node | **WebRTC-direct** | the one path with no domain and no certificate authority: the address carries the certificate's hash |
| browser to a node behind NAT | WebRTC, signalled over a circuit relay | → NAT |
| browser to an opted-in public node, UDP blocked | secure WebSocket, with a certificate for the node's bare IP | → The IP certificate |
| reader to a node it holds no path to | libp2p over a TCP/FIPS stream, routed through a node it holds a connection to | → FIPS |

**Every link is authenticated by the key it was dialled for.** libp2p's Noise handshake runs inside every transport
here — over WebRTC it binds the DTLS certificates to the two keys — and a node whose key is not the one dialled is
refused, whatever certificate it holds.

**The WebRTC-direct certificate persists** in the node's mesh state directory, and lives as long as the node's key:
created at first start with a lifespan of `WEBRTC_CERT_LIFESPAN_MS`, never replaced while it is valid, its renewal
timer re-arming in steps under Node's 2 147 483 647 ms limit, so a lifespan past that limit renews only at
`notAfter` less libp2p's renewal threshold. Its hash is part of the address a node list carries, so a certificate that
changed — at a restart or at a renewal — would leave every list naming the node unreachable. **A state directory
whose certificate cannot be read stops the node at start**, naming the directory, and is left as it is, as a key file
of another form is.

**A client dials a private address only when its own configuration names it.** libp2p's default connection gater in a
browser refuses every address in a private or reserved range (`10.0.0.0/8`, `100.64.0.0/10`, `192.168.0.0/16`, the
documentation ranges and the rest of its list). The client runs its own gater, the same in every runtime: it refuses
every private address but those its own configuration names for a key — a first-contact node's, your node's
(→ Discovery → "A node added by hand"), or one the access point's identity URL answered (→ Discovery → "A node the
access point answers") — each for that key alone. A remote node cannot know what is on the reader's
network, so a private address it offers — through the DHT, a peer list or a known node's addresses — is never dialled, and a page cannot
be made to probe its own network. One answer more passes, for one key in one check: what the reader's own resolver
answered for that node's `.fips` name (→ FIPS → "A .fips answer is a hint for one check").

**Plain `ws://` is no browser path**: a browser client's home is a secure context. **WebTransport is not used**:
js-libp2p's WebTransport does not listen on Node.js, and a Notis node is Node.js.

## NAT

**A node's role is its operator's setting**, `public` or `private` — `MESH_ROLE`; a node run with none runs no mesh.
A **public** node runs a circuit relay v2 server and
AutoNAT v2 — the dial-back that tells other nodes which of their addresses answer — and a STUN server on `STUN_PORT`
(RFC 8489's port) at the IP of its first WebRTC-direct listen address, unless its operator names another or turns it
off. A **private** node, one run with no public address, takes a relay reservation on each public node it is told of —
its bootstrap peers, by address and id, over the connection `net` holds to each, never by searching — and is reached
through them; between nodes, DCUtR upgrades a relayed connection
to a direct one where the NATs allow it. A browser reaches a private node over WebRTC signalled through the relay,
gathering ICE candidates against public nodes' STUN servers alone — or, where no direct path opens, over the relay
itself.

**A relay carries data.** Reaching a node — any node — comes first. A public node relays with no data or duration limit
on a circuit, keeping libp2p's default reservation count, so a relayed connection is not a limited one. A node a client
has no direct path to — a node behind a symmetric NAT, for a client behind a NAT of its own — is reached through a
relay, its data relayed; where the NATs allow a direct path, that path is dialled first and read first. A relayed link
is authenticated end to end by the key it was dialled for (→ Transports): the relay can block what it carries, never
read or forge it. Limits against abuse of a relay wait for an abuse that is measured.

**A relay that does not answer never stops a private node.** The node starts on its own addresses alone and asks each
relay for its reservation afterwards, every attempt under `RELAY_LISTEN_TIMEOUT_MS`. A relay that is down, that goes
away, or that never completes a reservation is tried again on the node list's retry cadence, each wait drawn as a
node's is (→ The client's node list → "Retry"), and the node reserves on it once it answers; meanwhile it serves through
whichever relays it holds.

**A public node announces its listen addresses from the start.** libp2p holds back a listen address on a public IP
until a peer confirms it, but an operator who declares a node `public` has said the address is reachable, and a node
that announced nothing could be found by no one. So a `public` node announces every listen address with a concrete
port from the start — the WebRTC-direct ones carrying their certificate hash — and prints its identity only once they
are announced; a configuration with no port of 0 announces exactly its listen addresses. **A listen address with a
port of 0 is announced at the port it bound, as libp2p announces any address it bound** — a loopback or private one at
once, a public one once a peer confirms it: the operator named no port there, so the declaration of `public` vouches
for none. A `private` node announces its relay reservations alone.

**Every STUN server is a mesh node named by IP** — `stun:<ip>:<port>`; a client refuses an ICE server named by a
hostname. Only the relayed WebRTC path uses STUN; WebRTC-direct to a public address needs none. **A client's STUN list
comes from the public nodes it holds**, never a fixed list: from each node not `blacklisted`, each address's first
`/ip4/<ip>/udp/<port>/webrtc-direct` component on an IP the gater's list does not hold — a relayed address's relay hop
included — as `stun:<ip>:3478`, one per IP; verified nodes (`ok`, `trailing`, `behind`) first, the fastest first; at
most `STUN_SERVERS_MAX`. With no public node held the list is empty, and the ICE configuration names no server.

## Block gossip

**A client is a reader of every node it holds a connection to.** On each connection it opens, before any read, it runs
`net`'s handshake as the dialler (`NET_INTERFACE → Handshake`) with a reader's body: no `declaredAddress`, an empty
`nodeName`, its held chain's tip height (0 before it holds one) and the reader's capabilities — none, or
`ModifierRequest` alone while the reader serves posts' text (→ "A client that serves answers the nodes it reads";
`NET_INTERFACE → Readers`). A node whose handshake fails is `retry`, the handshake named, never a lie; a node whose
handshake declares no chain service is not read. The client subscribes to the ordering-block topic alone and publishes
nothing of its own.

**A client that serves answers the nodes it reads.** A client its reader has set to serve declares `ModifierRequest` and
answers it from the posts it holds, on the connections it holds to nodes, by `net`'s rule (`NET_INTERFACE → Readers →
"A serving reader answers from what it holds"`) — the extension from its post cache (`WEB_INTERFACE → The settings
window → "The serve row"`). A node it reads may then learn which of the ids it asks this client holds, with the
connection's address; the client announces nothing it holds, and only a node it dialled can ask. A change of the setting
waits for a check in flight to end, then closes every connection the client holds and dials again at once, so each new
handshake declares the new set; the client's chain and its node list are kept, as across any lost connection, and the
last change made is the one that stands. A client handed no way to serve never declares `ModifierRequest`.

**One router, `net`'s rules.** A node and a client each run gossipsub with `net`'s options (`gossipsubOptions`), a client
on the ordering-block topic alone, with `net`'s envelope, message id and seen window (`NET_INTERFACE → Gossip Topics`):
unsigned, named by `hash32(lpUtf8(topic) ‖ data)`, heard once in `GOSSIP_SEEN_WINDOW_MS`. The code the extension's page
and the stage's page run is `net/browser`'s, the one copy. A node's router holds its node peers in its topics' meshes and its readers as direct
peers (→ "A node's readers are its router's direct peers"); a client's, every node it holds a connection to; nothing
dials for gossip's sake.

**A block is checked before it is forwarded, and never applied.** A receiver runs the ordering-block topic's checks of
`NET_INTERFACE → Stage 1`, in their order, through `net`'s `BlockCheck`, and forwards a block that passes them
(`NET_INTERFACE → Forwarding Rule`). The client checks the schedule where its chain holds the parent (→ The client's
node list → "The client's chain"). A client applies no block and forwards no transaction. A receiver decodes a block
once: what its delivery reads is the block the check's verdict carries (`NET_INTERFACE → Inbound Processing → "A
gossiped message is decoded once"`).

**A refused block is evidence as `net` weighs it.** A block over its bound or undecodable, or well-formed and failing
its field domains, the network's floor, its work, its validator signature, its structure or its body's root, is a lie of
the key that sent it: the client blacklists that key, the evidence kept. A version mismatch, a scheduled-target mismatch
and a header the receiver knows record nothing. A node weighs the sender by `net`'s ban policy (`NET_INTERFACE →
Handshake → "Ban policy"`), and each penalty it records reaches its journal as a `peer_penalised` event naming the
sender's peer id.

**A router scores its peers by gossipsub's defaults, and a shared address costs a peer nothing.** A node's router and a
client's keep libp2p gossipsub's default peer scores and thresholds but one: the IP colocation factor weighs 0
(`GOSSIP_IP_COLOCATION_WEIGHT`, `CONSTANTS → net`), so the count of peers a router has seen from one IP address moves
no peer's score. Gossipsub's default weight, −5, scores each peer past ten from one address −5 × (n − 10)² and keeps
that score an hour after the peer leaves; from the twelfth such peer, below the gossip threshold (−10), a router
forwards them nothing. Each page load is a libp2p key of its own and readers behind one NAT share an address, so at the
default a reader reloading a dozen times an hour, or the twelfth reader behind one NAT, would follow the chain by checks
alone. An address count guards nothing the rules leave open: every block meets the ordering-block topic's checks before
it is forwarded, whatever its sender's score (→ "A block is checked before it is forwarded, and never applied"); a node
chooses its chain by work, from what its sync asks of its peers as well as from what gossip brings (`NET_INTERFACE →
Sync State Machine`); and a client's tip is its own check's (→ The client's node list).

**A peer's gossip follows its newest connection.** A peer can hold two connections to a router at once: a reader
redials when its connection falls silent, and a router that has heard no close still holds the silent one. A router
reads a peer's newest gossip stream and closes the one before; when that stream arrives on a connection that opened
later than the one the router's own stream to the peer runs on, the router opens its stream on the newer connection and
closes the old one. It never moves its stream to an older connection or to the same one, so two routers holding two
connections between them settle, and a new connection alone moves nothing — the peer's stream on it does. A failure on
a stream the router has replaced closes that stream alone: the peer stays the router's peer while a connection to it
stands. So a reader whose connection was cut and restored is forwarded blocks on the connection it holds. Unpatched,
gossipsub 17.2.1 keeps its stream on the first connection and takes a replaced stream's failure for the peer leaving —
a WebRTC stream's close over a silent connection fails at its 10 s FIN_ACK wait — so that reader would follow the
chain by checks alone until it held no connection to the router (→ Place in the workspace → "libp2p is pinned").

**A node's readers are its router's direct peers.** When a reader's handshake completes and the node holds it
(`NET_INTERFACE → Readers → "Readers have a budget of their own"`), the node's router takes it as a direct peer, and lets
it go when the node holds no connection to it. The router forwards and publishes every message on a topic the reader
subscribes to straight to it, holds it in no topic's mesh — a reader the mesh holds when its handshake completes leaves
the mesh with a `PRUNE` — and answers its `GRAFT` with a `PRUNE`. A topic's mesh holds chain-serving peers alone, so its
degree bounds a node's node peers, not its readers, and a node that dials another after that one's readers arrive is
grafted as gossipsub's rules grant. A reader receives each block a node forwards from every node it is connected to; it
subscribes to the ordering-block topic alone, so it is sent no transaction. Gossipsub's mesh shared with readers fills
with whichever peers graft first, and from `Dhi` (12) on it answers a `GRAFT` from any peer that dialled the router —
node or reader — with a `PRUNE`: measured 2026-11-14 over gossipsub 17.2.1, a node that dialled another after 13, 24
or 40 readers was in neither router's mesh for 30 blocks of 30 and took each block the other relayed by `IHAVE` in
0.18–0.37 s, against 4–28 ms through the mesh; the readers left outside it missed 11% of those blocks at 24 readers and
42% at 40. A router never graylists a direct peer by its score, so a reader's misbehaviour is weighed by `net`'s ban
policy, whose ban ends the connection (`NET_INTERFACE → Handshake → "Ban policy"`). Unpatched, gossipsub 17.2.1 reads
its direct peers at construction alone (→ Place in the workspace → "libp2p is pinned").

## Discovery

**First contact.** A client starts from a list of first-contact nodes, each `(notisId, addrs)`: a key and the addresses
that key was last reached at — IP multiaddrs ending in the key's `/p2p/` peer id, a browser's carrying the WebRTC-direct
certificate's hash — and, where the list gives one, the API base the node answers at over HTTPS, `(notisId, addrs,
api)` (→ The client's node list → "An entry may carry an API base"). The extension's are its build's seed list
(`WEB_INTERFACE → The extension → "The seed list, the faucet's base and the network's name"`). For a client that has
never connected, the list is the way in and the distribution channel its one trust point; **after the first check a
first-contact node is a node like any other** — no count, row, weight or word names it. **An address is a hint;
the key is the identity.** A client refuses a first-contact address with a
`/dns4/`, `/dns6/` or `/dnsaddr/` component. Two entries with one key are one entry; the client's own key is none.

**Known nodes.** A client also starts from known nodes — `(notisId, addrs)` contacts it holds without trusting them: the
nodes it remembers (→ What the client remembers), or a peer list it was handed. A known node is a candidate like any
node the DHT finds. The same refusals hold for a known node's addresses as for a first-contact node's.

**A node added by hand.** The reader may add a node by its key and an address, a private one included: **your node**,
the reader's trust assertion, unless the reader adds it as an ordinary candidate. Its address passes the client's gater
for that key alone (→ Transports → "A client dials a private address only when its own configuration names it"). A key
that is not 64 lowercase hex, an address with a `/dns4/`, `/dns6/` or `/dnsaddr/` component, or one without
`/webrtc-direct/` is refused. A private node prints its local WebRTC-direct address with its key, for its operator to
hand over, and announces it to no one (→ NAT). The extension's settings window takes the address alone, the key read
from its `/p2p/` id (`WEB_INTERFACE → The settings window`).

**A node the access point answers.** A box can run a Wi-Fi network that gives a device the mesh and nothing else
(`NODE_INTERFACE → The access-point tool`), and every such box answers at one fixed address, `10.78.79.1`:
`LOCAL_IDENTITY_URL` — `http://10.78.79.1/mesh/identity` — reaches its node's identity
(`NODE_INTERFACE → "A mesh node answers its identity"`). **The URL names an address, never a name**: a browser's
HTTPS-only mode upgrades a plain-`http:` request to a name and leaves one to a private address alone, and an address
asks nothing of DNS. A client started with the URL reads it **at the end of a check
in which no node answered** — every node the check read failed as a transport failure, over the mesh and at its API
base alike — while it holds no connection, once per such check, never while a check's reads are in flight; a client
that reaches a node never reads it, so on a network where a node answers the identity URL is never read. The read is an
`HttpFetch` under `REQUEST_TIMEOUT_MS` and `MESH_IDENTITY_READ_BYTES` (`CONSTANTS → Client reads`).

- **An answer is held to its fields**: an object whose `notisId` is 64 lowercase hex, whose `peerId` is that key's,
  and whose `localAddrs` is an array of addresses each with a `/webrtc-direct/` component, no `/dns4/`, `/dns6/` or
  `/dnsaddr/` one, and a trailing `/p2p/` that is the key's. **A loopback address is dropped** — a node lists its own
  (`127.0.0.1` beside its other interfaces), and a page is never pointed at the reader's loopback. An answer with no
  address left, or one failing any of these, is refused; `multiaddrs` is not read — a private node's are relay
  addresses through public nodes the access point does not reach.
- **An answer adds the node as an ordinary candidate, marked `local`** — never your node, its standing the evidence's
  alone, as every candidate's is — and its addresses pass the gater for that key alone (→ Transports → "A client dials
  a private address only when its own configuration names it"). An entry already held merges the addresses and takes
  the mark; a blacklisted one, and the client's own key, are left as they are. **A check runs at once where the answer
  added the node, an address or the mark**; an answer that changes nothing waits for the check's own cadence, so a box
  whose identity answers while its node does not is read once a check, never in a loop.
- **A failed or refused read is nothing**: no entry, no evidence against any key; the next such check reads again.
  **A found node is remembered with its addresses** while it names a tip on the client's chain (→ What the client
  remembers), so a later session dials it at its start, beside the first-contact nodes; one a session does not reach
  falls out of the list the next check writes. The client's state holds the reads it made in the session and the last one's check and outcome.

**Your node takes precedence** while it agrees with the evidence: once its proof has verified, its chain is the
client's chain, and a routed read goes to it first among the nodes the read's need allows. **It
disagrees** when another node's tip lies off its chain and that node's proof beats its own and continues the kept proof,
or when its own proof does not continue the kept proof (→ What the client remembers); a node behind on the same chain
does not. **A disagreement is the reader's question, never the client's choice.** Until the reader answers, the client's
chain does not move — no switch, no extension by gossip, and where no chain is seated yet none is seated — and its state
names what disagreed, the two tips and their fork, the highest header `compareProofs` finds in both. The answers: *continue on this node* — the client takes its
chain, the kept proof becomes its proof, and the competing chain's proof is recorded as answered — the other node's
for *heavier*, the kept proof your node did not continue for *memory* — at most `ANSWERED_FORKS_MAX`, the oldest
dropped; *disable it* — the reader switches it off until switching it on, and the client takes the best chain by the
rules every other node is held to. **An answered branch growing asks nothing more**: a competing proof is that branch
when the highest header `compareProofs` finds in it and an answered proof is that answered proof's tip, or when it is
that proof — and the answered proof is then replaced by it, so the record follows the branch as it grows. A competing
chain that does not reach an answered proof's tip that way is a new disagreement, and asks again. While a question
stands, a gossiped block runs no check: the chain is held, and the checks on the client's cadence read the question
again.

**The DHT is Notis's own.** Kademlia runs on the protocol `/notis/<network>/kad/1.0.0`, `<network>` one of `devnet`,
`testnet`, `mainnet` — never on libp2p's default, which is the public IPFS DHT. Public nodes serve it, each listening
on WebRTC-direct so a browser can walk it; private nodes and browsers run it as clients. It finds further nodes, and a
known key's current addresses.

## The node endpoint

A mesh node answers HTTP over libp2p (`@libp2p/http`) by forwarding each `GET` and `POST` to its own public HTTP API on
loopback — never its admin port — a `POST`'s body and `content-type` as sent, and answering with the upstream's status,
`content-type` and body bytes as they came. Any other method answers `405`. Every cap the node holds a request to over
HTTP holds over the mesh the same, `HTTP_BODY_MAX_BYTES` among them. **The endpoint forwards to the address its node
names once its HTTP API has bound** (`NODE_INTERFACE → Configuration → "The node's mesh endpoint forwards to its own
public listener"`); a request before then is answered as one whose upstream refused the connection — its stream
aborted.

The client's side is an `HttpFetch` over the mesh URL: `GET` and `POST`, ending at `REQUEST_TIMEOUT_MS` as every read
does (`CONSTANTS → Client reads`). Every cap a reader holds an answer to over HTTP holds over the mesh the same.

**The client checks what it can with the extension's verifier**: `resolveTip` over the mesh URLs — or the API bases —
of the nodes a check reads proofs from (→ The client's node list → "A check"), each proof held to the client's network profile
(`NIPOPOW_INTERFACE → The trust model`). There is no second verifier.

## FIPS

**Every mesh node is a FIPS node.** FIPS is a mesh of nodes addressed by a secp256k1 key — an npub — routed by a
spanning tree and Bloom filters, with an end-to-end session to a key across any number of hops. A node run with a mesh
role runs a FIPS node, fips-ts's `FipsNode`, with **forwarding on**: it carries FIPS packets between the nodes it links
to. A reader runs one with forwarding off and fips-ts's default routing mode — never `strictClient` — and carries
nothing for anyone. **FIPS adds reach, never identity**: a node reached over FIPS is reached by its libp2p key, as over
any transport (→ Transports → "Every link is authenticated by the key it was dialled for").

**A link rides a libp2p connection the two ends already hold.** Two Notis nodes link over FIPS on a stream of the
protocol `/notis/<network>/fips-link/1.0.0` on a connection between them, relayed or direct; a relayed connection
carries data with no limit (→ NAT → "A relay carries data"). A link between Notis nodes opens no socket and no port
of its own. **A node
opens a link over each connection it dialled to a Notis peer**, and answers a link stream on any connection, a reader's
included; a connection carries one link stream at once.

**A key holds one link, and the libp2p peer that named it holds the key.** A later stream naming the key from that same
peer takes the link's place where the peer opened the link too — the newer connection carries it; where this end opened
the link and the peer opens one at once, the stream opened by the end whose FIPS key sorts lower, byte by byte, is kept
and the other closed, so both ends keep the same one. A stream naming the key from another peer is closed. **A link is
up once FIPS's own handshake over it completes**; a link not up within `FIPS_LINK_HINT_TIMEOUT_MS` of its key frames is
closed, and until then it holds its key as an up link does. **When a link ends, the end that opened it opens it again**
over a connection it still holds to that peer, after a wait drawn as a node's retry is (→ The client's node list →
"Retry"), the count of failures in a row ending when a link comes up.

**Each side names its key first.** The stream carries frames of at most `FIPS_LINK_MTU` bytes, each prefixed by its
length as an unsigned varint. The
opener's first frame is its 33-byte compressed FIPS public key; the answerer reads it, then writes its own; every
later frame is one FIPS packet. A stream that names no key within `FIPS_LINK_HINT_TIMEOUT_MS`, a first frame that is
not a valid compressed secp256k1 key, or a frame over the cap is closed, and the connection stays. The stream rides a
connection libp2p authenticated to both libp2p keys, so the key a side names is bound to that side by the connection
itself; a key the far end's FIPS handshake does not prove fails that handshake, and no link forms.

**A node peers with the public FIPS mesh when its operator turns it on.** With `FIPS_PUBLIC=on`
(`NODE_INTERFACE → Configuration`) a mesh node's FIPS node runs a second transport — FIPS over UDP, one FIPS packet per
datagram, the link protocol the original FIPS daemon speaks — beside the libp2p link transport, and links to each public
FIPS node in its list: the built-in list, or the operator's `FIPS_PUBLIC_PEERS` in its place, at most
`FIPS_PUBLIC_PEERS_MAX`. Off — the default — the node opens no UDP socket for FIPS and links to no public node. **There
is one FIPS mesh**: once a Notis node peers, every Notis node linked to it is in the public mesh and every one forwards
(→ "Every mesh node is a FIPS node"), so a Notis node carries strangers' FIPS traffic where the mesh's routing sends it,
whether or not it peers itself. The setting decides which nodes link to public nodes, not which nodes are in the mesh.

**A public peer is an npub at a `host:port`.** The node resolves the host through ordinary DNS — the client's rule
against a DNS lookup does not bind a node — and dials the first address it answers, an IPv4 one before an IPv6 one; a
UDP address is `<ipv4>:<port>` or `[<ipv6>]:<port>`. A peer it holds no link to is dialled again after a wait drawn as
a node's retry is (→ The client's node list → "Retry"), the count of failures in a row ending when its link comes up; a
host that does not resolve, or an address that answers nothing, delays no other peer and is tried again on the same
schedule. FIPS's handshake proves the npub: an address answering for another key never links.

**A node may accept public links.** With `FIPS_UDP_LISTEN` set the node binds that address and links with any FIPS node
that dials it, FIPS's handshake naming the dialler's key; unset, it binds an ephemeral port for its own dials and links
with no address it did not dial. It takes at most `FIPS_PUBLIC_INBOUND_MAX` addresses it did not dial, a handshake
still under way counting as one: a datagram from a new address past the cap is dropped, an address whose link is not up
within twice `FIPS_LINK_HINT_TIMEOUT_MS` of its first datagram is let go, and a held link is never closed to make room.

**Public links are held apart from libp2p's.** A link over UDP takes no libp2p connection slot, no Notis peer's place
and no reader's budget (→ Block gossip → "A node's readers are its router's direct peers"), and a Notis link over
libp2p counts against none of the public links' bounds.

**The built-in list is the public test nodes** the FIPS project keeps for new nodes and integration testing, each
accepting a link from any npub (measured 2026-11-26: all seven linked from one node within 0.2 s):

| Name | npub | Address |
|---|---|---|
| `test-us01` | `npub1qmc3cvfz0yu2hx96nq3gp55zdan2qclealn7xshgr448d3nh6lks7zel98` | `test-us01.fips.network:2121` |
| `test-us02` | `npub10yffd020a4ag8zcy75f9pruq3rnghvvhd5hphl9s62zgp35s560qrksp9u` | `test-us02.fips.network:2121` |
| `test-us03` | `npub136yqae6na688fs75g95ppps3lxe07fvxefj77938zf47uhm6074sxw8ctm` | `test-us03.fips.network:2121` |
| `test-us04` | `npub1gd7ye2qp2lphhzx75fynnjzaxx4dqanddecet0wtt5ss5ek8h9ps62wdkf` | `test-us04.fips.network:2121` |
| `test-de01` | `npub1260n42s06vzc7796w0fh3ny7zcpw6tlk4gq3940gmfrzl5c9pv2s3657q8` | `test-de01.fips.network:2121` |
| `test-es01` | `npub17lpmzulpc98d8ff727k6e98atxn3phzupzsqqwe54ytduym747ws4tw5zm` | `test-es01.fips.network:2121` |
| `test-uk01` | `npub1u0z26dc4qeneu5rvwvmpfhtwh3522ed6rlgxr9jarrfnjrc6ew4qxjysrs` | `test-uk01.fips.network:2121` |

**A node is an IPv6 host on the mesh when its operator turns it on.** With `FIPS_IPV6=on` (`NODE_INTERFACE →
Configuration`) a mesh node answers at its mesh address: `fd` followed by the first 15 bytes of its FIPS node address —
SHA-256 of its x-only key, cut to 16 bytes — the address the original FIPS daemon derives for the same key and answers
for its `<npub>.fips` name (measured 2026-11-28 against v0.5.3). A machine behind a FIPS gateway, or with FIPS of its
own, reaches the node there with ordinary IPv6. Off — the default — the node holds no such address. The setting is its
own, apart from `FIPS_PUBLIC`: there is one FIPS mesh (→ "A node peers with the public FIPS mesh when its operator turns
it on"), so a node that does not peer is reached at its mesh address through one that does. Linux alone.

**IPv6 rides FSP port `FIPS_IPV6_PORT`, compressed as the original compresses it.** A datagram on that port, either
way, carries one IPv6 packet as the format byte `0x00`, the packet's first four bytes, its next header and its hop
limit, then everything after its 40-byte header; the addresses and the payload length come back from the session — the
source from the sender's key, the destination from the receiver's. The node carries them on fips-ts's datagram API as
it stands.

**The node answers; it opens nothing.** It learns which key holds a mesh address from the authenticated sender of each
datagram on `FIPS_IPV6_PORT` the filter admits (→ "From the mesh, the node's kernel sees only what the node serves
there"), at most `FIPS_IPV6_CACHE_MAX` of them, the least recently heard leaving first, and sends a
packet only to an address it learned so: a packet its own kernel sends to any other is answered to the kernel with
ICMPv6 Destination Unreachable, code 3. The node makes no `.fips` lookup of its own.

**From the mesh, the node's kernel sees only what the node serves there.** A packet the mesh delivers reaches the kernel
when it is for the node's mesh address and is UDP to `FIPS_IPV6_WEBRTC_PORT` or ICMPv6 of type 1 to 4 or 128; a first
fragment is judged by the header it carries, and a later fragment passes to the kernel, which reassembles it with the
rest or drops it. Every other packet is dropped, so no listener the node binds to every address — its HTTP API among
them — answers the FIPS mesh.

**The node's packets fit the narrowest default path.** Its TUN device runs at MTU `FIPS_IPV6_MTU`, the IPv6 minimum,
below which Linux takes IPv6 off an interface; a packet above `FIPS_IPV6_PATH_MTU` leaves as IPv6 fragments of at most
that size. Measured 2026-11-28, the original FIPS daemon v0.5.3 carries packets of at most 1203 bytes on its default
UDP link, answers its own host's larger ones with Packet Too Big and fragments none; the node's fragments of at most
1200 bytes crossed a v0.5.3 gateway and reached its client whole. A client's own packet past 1203 bytes behind such a
gateway stops there — the gateway's to carry.

**A TUN device `socat` holds carries the packets.** The node makes the device `notis0`, persistent, with its mesh
address, the MTU and a route for `fd00::/8`; `socat` attaches to it and moves its packets to and from the node over UDP
on loopback, the node taking a datagram from `socat`'s own port alone. A device an earlier run left is replaced, whatever ended that run: a device of that name no process holds — its operstate `down` — is deleted before the node makes its own, since `ip tuntap add` refuses an existing one, held or not (measured 2026-11-29: `ioctl(TUNSETIFF): Device or resource busy`; a held device reads `up`, an unheld one `down`, and any reading but `down` is taken as held); one a process holds is not the node's to take — the node prints one line naming it and runs without the IPv6 host, deleting nothing; a
`socat` that exits is started again after a wait drawn as a node's retry is (→ The client's node list → "Retry"), the
device and its address kept; stopping the node deletes the device. **`socat` ends with the node**: it runs under
`setpriv --pdeathsig TERM`, so the kernel ends it when the node exits by any path — a `socat` the node outlived never
holds the device or a socket the node passed it (libjuice opens its sockets without close-on-exec, so a `socat` started
after libp2p inherits them; measured 2026-11-28). The node needs `CAP_NET_ADMIN`, `socat` and util-linux's `setpriv`
(`NODE_INTERFACE → The packaged node`).

**A gateway reaches a restarted node again at its session rekeys.** A host behind a FIPS gateway reads a node that
has restarted only once the gateway daemon's session to the node is renewed: the daemon keeps sending on the session the
node's earlier run held until it rekeys — `node.rekey.after_secs`, ~120 s after the session was set up — and, measured
2026-11-29 against the v0.5.3 daemon on the stage, replies resumed after its second rekey, not its first: 263 s after the
restart.

**The node listens for WebRTC-direct at its mesh address and announces it nowhere.** It listens at
`[<mesh address>]:FIPS_IPV6_WEBRTC_PORT` with the certificate it uses at its other WebRTC-direct addresses; identify, the
identity line and the DHT carry no address of its mesh address. A client behind a gateway reaches a pool address, not
the node's, and learns the npub from the node's FIPS address (→ "A node's FIPS address is `/fips/<npub>/p2p/<peer
id>`"). The port is the mesh listener's alone: `@libp2p/webrtc` opens one UDP listener per port for both address
families, bound to the address of the first listen on that port, so a mesh listen on the port of another WebRTC-direct
listen binds no socket at the mesh address (measured 2026-11-29 on notis.fun, its public listener at
`64.176.70.50:9733`: a datagram to `[<mesh address>]:9733` refused). The node refuses `FIPS_IPV6=on` where its
configuration binds UDP `FIPS_IPV6_WEBRTC_PORT` to anything else (`NODE_INTERFACE → Configuration`).

**A failed IPv6 host never stops the node.** A refused `ip` command, a missing `socat` or no `CAP_NET_ADMIN`: the node
prints one line naming it, removes what it made, and runs on with neither the IPv6 host nor its listener.

**A node's FIPS key persists.** It is `fips.key` in the mesh state directory (`NODE_INTERFACE → Configuration → "The
mesh state directory is named for the store"`): 32 raw bytes, mode `0600`, written exclusively at first start and never
replaced. A file of any other length, a secret fips-ts refuses, or a path that cannot be read or written stops the node
at start with `MeshStateError` naming the path, and the file is left as it is. A node that restarts keeps its npub, so
every list naming its FIPS address stays good. **A reader's FIPS key is its own**, made for the reader and never
stored.

**A node's FIPS address is `/fips/<npub>/p2p/<peer id>`** — its FIPS key's x-only form as an npub (`npub1…`), then its
libp2p peer id. The `fips` multiaddr protocol is Notis's, numbered `FIPS_MULTIADDR_CODE` from multicodec's private-use
range: its value is the npub as text and the 32-byte x-only key as bytes. A dial addresses the key as `02‖x`, which
reaches a key of either parity.

**A node announces its FIPS address** among its libp2p addresses, in both roles — a private node beside its relay
reservations — and an operator's announce list keeps it: the FIPS listener reports it, the identity line's
`multiaddrs` carry it (`NODE_INTERFACE → Configuration → "A mesh node prints its identity line"`), and libp2p's
identify and DHT records carry it signed by the node's libp2p key, so a reader learns the FIPS address of every node it
meets. **Every Notis libp2p client knows the `fips` code** — a node registers it at start, a reader through
`readerLibp2pOptions`: libp2p reads a signed peer record whole, and one address whose code it does not know fails the
record and every identify with the node that sent it (measured 2026-11-19, `@multiformats/multiaddr` 13.0.3).
`fipsAddress()` answers a node's FIPS address. **An address is a hint; the key is the identity**
(→ Discovery): a FIPS address naming another node's npub reaches a node whose libp2p handshake fails against the
`/p2p/` id, and the dial fails.

**A private node's relay addresses ride IP.** A node announces its own FIPS address and relay addresses whose relay hop
is an IP address — never an address carrying both a `fips` and a `p2p-circuit` component, which libp2p builds from a
relay's FIPS address: a node is reached over FIPS at its own FIPS address, through no relay. A client refuses such an
address wherever it arrives (→ The client's node list → "A FIPS address is ranked last").

**libp2p runs over a TCP/FIPS stream.** fips-tcp carries reliable, ordered streams over FIPS service datagrams; every
FIPS node holds one endpoint on `FIPS_SERVICE_PORT`. **Every mesh node listens on it**: each accepted stream is an
inbound libp2p connection, upgraded as any is — Noise to the node's key, then the muxer — its remote address
`/fips/<the peer's npub>`. **A reader dials over it; a node does not.** A connection over FIPS is a connection like any
other: the reader handshake, reads, writes and gossip run on it unchanged, and the node's caps on connections and
streams hold. **A peer holds at most `FIPS_TCP_CONNECTIONS_PER_PEER` TCP/FIPS connections to a node at once**, and a
node's endpoint at most the node's libp2p connection ceiling: a FIPS connection names no IP, so the per-address upgrade
bound (`NET_INTERFACE → Readers → "An address upgrades at most four inbound connections at once, each within five
seconds"`) does not reach it, and this bound holds it instead. A stream's send buffer is `FIPS_TCP_SEND_BUFFER_BYTES`;
fips-tcp answers what is ready with no event, so each inbound datagram wakes the reads of its sender's streams and the
endpoint's accepts, and a poll every `FIPS_TCP_POLL_MS` runs its timers. A connection that closes hands its queued bytes
to fips-tcp ahead of its FIN, and waits on the mesh for neither.

**A reader links when a node's every other address failed.** A client started with `fips` runs a reader's FIPS node. It
opens a link in a check only when a node it dialled in that check has a FIPS address, the client holds no connection to
it after the check's dials, and it failed at every other address it has — or has no other. It links over a connection it
holds to a node whose handshake passed, never a FIPS connection, which rides a link itself: a `local` node's first (→
Discovery → "A node the access point answers"), then any other, direct or relayed with no limit. It holds at most
`FIPS_READER_LINKS_MAX` links. A link not up within twice `FIPS_LINK_HINT_TIMEOUT_MS` is a failed link, and the check
dials no FIPS address; with a link up, it dials those nodes' FIPS addresses (→ The client's node list → "A FIPS address
is ranked last"). A reader every node answers at another address — on the internet, every reader with a working path —
opens no link.

**A reader's link closes at the end of a check** in which it holds no FIPS connection and dialled no FIPS address. A
link the reader closes is opened again only by a check that needs one; one that drops while its connection holds is
opened again as an opener's link is (→ "A key holds one link, and the libp2p peer that named it holds the key").

**A reader looks a node up by its .fips name when nothing else reached it.** A client handed a lookup runs a `.fips`
pass in a check, after the FIPS pass — the Firefox extension hands it `chrome.dns.resolve`, asked with `disable_trr`, so
the answer is the system resolver's: behind a FIPS gateway the gateway's, under fips2go fips2go's (`WEB_INTERFACE → The
extension → "The Firefox extension looks a node up by its .fips name"`). A node the check dialled, still unreached after
the FIPS pass — no open connection, not blacklisted — that has a FIPS address and a WebRTC-direct certificate hash of its
own, from an address with `webrtc-direct`, no `p2p-circuit` and its own `/p2p/` id, is looked up once in that check as
`<npub>.fips`, the npub its FIPS address names. A node whose only certificate hash is a relay's — a private node known
by its relay addresses — is never looked up: it is reached over the reader's link through a node that answered. The
check's lookups run side by side, each under `REQUEST_TIMEOUT_MS`; one that does not answer within it has failed.
**`<npub>.fips` is the one name a client looks up**, and it asks the system's resolver alone. Where the pass connected
a node and the FIPS pass before it dialled no FIPS address — it held no connection to link over — the FIPS pass runs
once more in the same check, so a node reached only over FIPS — a private node — is reached in that check, over a link
that rides the new connection; a FIPS pass that dialled through a link is not run again, and no node is dialled over
FIPS twice in a check. A reader that reaches a node any other way never looks it up; on the internet, every reader with
a working path makes no lookup.

**A .fips answer is a hint for one check.** Only an answer inside `fd00::/8` counts — a gateway's pool address, or the
node's own mesh address under fips2go; any other is refused, and an answer with none inside it is refused whole. A
node's answers are dialled as one dial, each as `/ip6/<answer>/udp/FIPS_IPV6_WEBRTC_PORT/webrtc-direct/certhash/<the
node's certificate hash>/p2p/<its peer id>` (→ "The node listens for WebRTC-direct at its mesh address and announces it
nowhere"), under the deadline a dial of that many addresses gets, the nodes one at a time. The libp2p handshake to the
`/p2p/` id decides who answered (→ Transports → "Every link is authenticated by the key it was dialled for"): a resolver
that lies can make the dial fail, and can never stand in for a node. The answer passes the client's gater for that key
in that check alone (→ Transports → "A client dials a private address only when its own configuration names it"); it is
written to neither the node list nor the memory, and the next check that needs it looks it up again — a gateway's pool
address is the gateway's to reassign. A failed dial is recorded against the node alone, as a transport failure. **A node
reached by its `.fips` name is that node**: its proof, tip and answers are its own, as over any transport; its entry's
transport reads `webrtc-direct` and its path `fips-name`, for the connection the pass opened.

**A send to a key with no route waits for one.** A FIPS node holds a datagram to a key it has no route to — what a
TCP/FIPS stream sends — for FIPS's route lookup, sent to the nodes its spanning tree places, tried again until one does,
within fips-ts's 5 s lookup deadline, whether it has never reached the key or holds a session to it that outlived the
link its route rode. So a reader's dial straight after a link comes up, a first link or one made again, reaches its node
once the far end's tree announcement over that link lands; a key that stays unreachable fails after the deadline, and
fips-ts's lookup backoff fails the sends after it at once. fips-ts holds a first contact's datagram so; Notis's patch to
it holds a standing session's the same way (→ "The FIPS packages are pinned by release tarball").

**A stopped FIPS node starts no lookup.** A datagram sent after the node's stop — a TCP/FIPS stream's last segments as
its endpoint closes — fails at once, as fips-ts's route resolution does on a node that is not started, so a node's or a
reader's stop waits on no route.

**A FIPS link that carries nothing for `FIPS_LINK_DEAD_MS` ends**, over libp2p and over UDP alike, as the original FIPS
daemon ends one: its `node.link_dead_timeout_secs` is 30 s by default and never less. Anything authenticated the far end
sends on the link counts — its heartbeats, every 5 s from fips-ts and every 10 s from the original, keep a live link
well inside the bound. A link that ends so is a link that ended (→ "A key holds one link, and the libp2p peer that named
it holds the key"): the end that opened a Notis link opens it again, a public peer is dialled again on its retry
schedule (→ "A public peer is an npub at a `host:port`"), and routing takes the paths that remain.

**A FIPS session that carries no application data for `FIPS_SESSION_IDLE_MS` ends**, at a node and at a reader alike,
as the original FIPS daemon ends one: measured 2026-11-26, the daemon removed a session idle for 90 s and dropped every
later message on it as one for an unknown session, while the fips-ts end kept sending on it. Application data is what
a node's applications send or receive on the session — a datagram to or from a service port, or endpoint data — in
either direction; the session's own reports, rekeys and control messages are not. Both ends of a session with an
original let it go together, and the next datagram opens a fresh session.

**The FIPS packages are pinned by release tarball.** `@fips/core` (fips-ts) and `@fips/tcp` (fips-tcp) are
`@dagsocial/net`'s, each named by its GitHub release tarball's URL, the lockfile holding its integrity. A change Notis
makes to either is a patch under `patches/`, as the libp2p patches are (→ Place in the workspace), written by hand:
`pnpm patch` does not open a tarball dependency. fips-ts keeps its own `@noble` 1.x beside Notis's 2.x.

| Name | Value | Reads as |
|---|---|---|
| `FIPS_SERVICE_PORT` | `9733` | the TCP/FIPS endpoint's FIPS service port — the node's WebRTC-direct port, in FIPS's application range |
| `FIPS_MULTIADDR_CODE` | `0x300f15` | the `fips` multiaddr protocol's code, in multicodec's private-use range |
| `FIPS_LINK_MTU` | `1357` | bytes in one FIPS packet on a link, and the link frame's cap — FIPS's own UDP MTU, so a packet fits wherever FIPS carries one; measured 2026-11-19, the rate is the same from 1 357 to 65 535 |
| `FIPS_LINK_HINT_TIMEOUT_MS` | `5_000` | 5 s for a link stream's first frame, and 5 s more for its link to come up — `INBOUND_UPGRADE_TIMEOUT_MS`'s bound on a whole upgrade, here for one 33-byte frame, or for FIPS's two-message handshake, on a connection already upgraded |
| `FIPS_TCP_POLL_MS` | `50` | 50 ms between polls of a TCP/FIPS endpoint — a quarter of fips-tcp's 200 ms least retransmission timeout; data moves as it arrives |
| `FIPS_TCP_SEND_BUFFER_BYTES` | `65_536` | 64 KiB of a TCP/FIPS stream's unsent data — fips-tcp's receive window; measured 2026-11-19, the rate is the same at 64 KiB, 256 KiB and 1 MiB |
| `FIPS_TCP_CONNECTIONS_PER_PEER` | `2` | TCP/FIPS connections one peer holds to a node — a reader's one, and one overlapping its replacement |
| `FIPS_UDP_DEFAULT_PORT` | `2121` | the port of a `FIPS_PUBLIC_PEERS` entry that names none, and of every built-in peer — FIPS's own UDP port |
| `FIPS_PUBLIC_PEERS_MAX` | `16` | the most public peers a node dials, built-in or the operator's — room to double the built-in list's seven |
| `FIPS_PUBLIC_INBOUND_MAX` | `256` | public links a node holds that it did not dial — measured 2026-11-26 on one forwarding node, 256 idle links held 7.3 MiB of heap and 512 held 13.1 MiB; half the 512 a 16 MiB budget allows, since a stranger's link carries a fuller filter and forwarded traffic the measured idle links did not |
| `FIPS_LINK_DEAD_MS` | `30_000` | 30 s with nothing received ends a FIPS link — the original FIPS daemon's `node.link_dead_timeout_secs` default and floor; six of fips-ts's 5 s heartbeats, three of the original's 10 s ones |
| `FIPS_SESSION_IDLE_MS` | `90_000` | 90 s with no application data ends a FIPS session — the original FIPS daemon's session idle timeout, so a session with one ends at both ends together |
| `FIPS_READER_LINKS_MAX` | `1` | the links a reader holds — one, so the node a FIPS connection was routed through is the node its link rides |
| `FIPS_IPV6_PORT` | `256` | the FSP port that carries IPv6 — the original FIPS daemon's |
| `FIPS_IPV6_MTU` | `1280` | the node's TUN MTU — the IPv6 minimum, below which Linux takes IPv6 off an interface |
| `FIPS_IPV6_PATH_MTU` | `1203` | the largest packet the node sends whole, a larger one leaving as fragments of at most this — the original FIPS daemon v0.5.3's largest on its default UDP link, measured 2026-11-28 |
| `FIPS_IPV6_WEBRTC_PORT` | `9734` | the UDP port of the WebRTC-direct listener at the mesh address, which a client dials at a `.fips` answer — one above the boxes' WebRTC-direct 9733 and below Linux's ephemeral range (32768–60999), so a listen on port 0 never takes it |
| `FIPS_IPV6_CACHE_MAX` | `4096` | mesh addresses whose key a node holds — one per remote that reached it, ~82 bytes each, ~330 KB at the bound |

These are local bounds and cadences, outside the constants register as the mesh's others are (`CONSTANTS → Scope`).

## The client's node list

The client keeps one entry per node key and moves it by what a failure is evidence of — the split
`NET_INTERFACE → Handshake → "Ban policy"` draws between nodes:

| What happened | Evidence of | The entry |
|---|---|---|
| a timeout, a refused connection, a dropped link, another transport failure, a non-2xx answer | nothing | `retry`, at growing intervals, never permanent |
| a proof refused by the client's clock check alone — a header stamped later than the client's own clock allows | the client's clock, which may be behind | `retry`, as above; never a lie |
| the tip it names is the client's tip | being at the tip | `ok` |
| the tip it names is one block below the client's tip | being one block behind | `trailing`, ranked below `ok` |
| the tip it names is further down the client's chain; a valid proof that loses, or a chain too short to prove; a tip answered with no hash | being behind | `behind`, ranked below `trailing` |
| an address answers with a key other than the one dialled | the address | that address dropped for that key when the dial's failure names it; the entry otherwise unchanged |
| a malformed answer, a proof that fails verification, or a gossiped block refused as a lie (→ Block gossip), over a link authenticated to the key | a lie | `blacklisted` for good, the evidence kept |
| the same at an entry's API base | the host, not the key — HTTPS authenticates a name, never a node key | `retry`, as a transport failure; never `blacklisted` |

**An entry may carry an API base.** A first-contact entry the list gives one is read there, over HTTPS, wherever the
client holds no connection to its key — always, for one the list gives no address: a check's tip, header and proof reads, and a routed read no node serves over the mesh (→ "A
routed read goes to a node its need allows"). It is one entry whichever way it answers — one witness in every count —
and the pairing of a base with a key is the list's word. A read at an API base holds no connection and dials nothing.

**A check knows an API base's URL by the base it asked.** Every place a check maps a URL back to its entry — a tip
read's speed and bytes, a proof read's echoed URL — maps a URL at an API base by the base the check asked, which may
carry a path, never by parsing a key or a host out of the URL.

**The client's chain.** The client holds its chain's last `k` headers and block 1's — from the start when it remembers a
chain, seated from the kept proof as a check's winner seats one (→ What the client remembers). A check's proofs settle it — the
winner's suffix and its first header — and a switch to another winner replaces it the same way; a winner whose tip the
client's chain already holds is no switch, and the chain stands. A gossiped block whose parent is the client's tip
extends it; one whose parent is held below the tip, or not held at all, runs a check at once — unless a question stands
(→ Discovery → "An answered branch growing asks nothing more"). A fill — a check's reading
of a tip above the client's — reads that node's headers by height, `GET /blocks/:height`, from its tip down to the
client's, each held to its work, its schedule and its link, and no more than `k` of them; a fill that fails, or would
pass `k`, leaves that tip to a proof. **The tip moves only by a header carrying its work on the client's chain**, never
by a node's word. Before the first check settles a chain, a block adds nothing to it.

**A valid proof of a lighter chain is not a lie**: an honest node that was itself cut off serves one. **Nor is a header
stamped ahead of the client's clock**: the verifier holds a header to the client's own time, and a client whose clock
runs behind would otherwise blacklist every honest node for good.

**A node's addresses are dialled as one operation.** libp2p joins every dial to a peer into the one already in flight, so
the client hands it all of a node's addresses at once, under one deadline — all but its FIPS addresses, which the FIPS
pass dials after (→ FIPS → "A reader links when a node's every other address failed"). When another address connects first, an
address that answered with another key is not reported and stays listed; its next dial is refused again, at no cost to
the key. When every address fails, each address libp2p reports it dialled has its failure recorded against it, matched
in the order libp2p dialled them; an address no browser transport carries is passed over by libp2p and takes none. When
the addresses libp2p reports do not account for every failure — a dial joined to one already in flight hears only what
is dialled after it joins — the failure is recorded against the node alone.

**The secure WebSocket is the fallback.** The client gives libp2p its own order for a node's addresses: WebRTC-direct,
then WebRTC signalled over a relay, then the secure WebSocket, then any other address, a plain circuit among them — the
one transport that leans on a certificate authority (→ The IP certificate) is dialled only after every WebRTC path has
failed. Addresses of one transport keep libp2p's order among them.

**A FIPS address is ranked last** — after every other address, a plain circuit among them — and dialled by the FIPS
pass alone, under the deadline a dial of the node's addresses gets, its failure recorded against that address and the
node as any dial's is. The gater admits a FIPS address only while the client holds an up link, whoever asks for the
dial, libp2p's own services included. An address carrying a `fips` component that does not parse, or one carrying both a
`fips` and a `p2p-circuit` component, is refused wherever it arrives — a first-contact entry, the memory, the DHT — and
reaches no dial (→ FIPS → "A private node's relay addresses ride IP"). A node reached over FIPS is that node; its
entry's transport reads `fips` and names `via` — the node whose connection the link rides.

**A read opens no connection.** Every read the client makes over a mesh URL — a check's tips, headers and proofs, a
fill's headers, each routed read, each `fetch` the page makes — opens its stream on a connection the client already
holds to that key: an open one, a direct one first, a relayed one when that is all there is, never a limited one (→
NAT). With none, the read fails as a transport failure, and a failed routed read runs a check at once, which dials from
the list. So the client dials only what the list holds for a key — in its order, without the addresses it dropped —
never an address libp2p keeps for the key from elsewhere.

**Two clocks.** The verifier reads the wall clock — a header's stamp is wall-clock time. The list's retry timers read a
monotonic clock, so a clock that steps never holds a node out or retries it at once. Neither stands in for the other.

**An entry keeps its last failure's kind and message**, for the page to show why a node is in `retry`; the message is
shown, never acted on.

**The client reports what it does.** A client handed an event sink tells it each of these as it happens: a dial's end
— the node, each address's outcome and the time it took; a connection opened or closed — the peer, its transport
(WebRTC-direct, WebRTC over a relay, the secure WebSocket, FIPS) and path, its direction, and for FIPS the node the
link rides; a FIPS link opened, up, failed or closed — the node whose connection carries it, and why it failed; a handshake's verdict and reason;
a check's end — its number, its time, the tip, the agreement counts, the proofs read and each node's event in the table
above; a gossiped block weighed — its height, its source and what became of it: it extended the chain, forked, left a
gap, was held under a question, came before a chain settled, was refused with the lie's detail, or was ignored; a
request answered or failed — its number, its URL, its route, the status or the failure's kind and the time to the
answer's head, and over the mesh the id, transport and path of the connection its stream opened on, which only the
client knows (→ "A read opens no connection"); an answer's body read to its end — the request's number, its bytes and
its time, which a body no caller reads never reports; a serving stream — the node and the connection — and each call of the provider, by the counts of the ids
asked and answered (→ Block gossip → "A client that serves answers the nodes it reads"); a read of the access point's
identity URL — the check it followed, its time, and its outcome: answered, with the key and the addresses it added and
whether it added them, failed with the failure's message, or refused with the field it failed (→ Discovery → "A node
the access point answers"); a `.fips` lookup — the check it ran in, the node, the name, its time, and its outcome:
answered with the addresses it dials, refused with the addresses it refused, or failed with the failure's message (→
FIPS → "A reader looks a node up by its .fips name when nothing else reached it"); a connection the `.fips` pass opened
reads `fips-name` for its path wherever a path is reported. **It answers its diagnostics
when asked**: each open connection — the peer, the remote address, the direction, the transport, the path, its age,
its handshake's verdict — the ordering-block topic's mesh and direct peers, and the ICE servers it dials with. A client
handed no sink reports nothing, and what it reports moves nothing it decides.

**Retry.** After the `n`th failure in a row, a node is next tried after a wait drawn uniformly between half and the
whole of `min(RETRY_CAP_MS, RETRY_BASE_MS · 2^(n−1))`, on a monotonic clock. The draw spreads the clients that failed at
one instant — a node's restart drops every reader at once — across half the wait, so they do not return at one instant
either. A success ends the run.

**A failure at an API base while a node's wait stands moves nothing on.** A check reads a `retry` node at its API base
whatever its wait (→ "Candidates"); a failure there before its time has come — a transport failure, or a lie read as
one — is kept as the entry's last failure, its kind and message, and leaves the run and the wait as they were. The run
counts the attempts its wait holds back, so a base no network reaches — a reader on an access point's network —
holds no node out of reach at its other addresses for longer than their own failures do.

**Candidates** are tried in this order: `ok`, `trailing`, `behind`, nodes not yet tried, then `retry` nodes whose time
has come. A `blacklisted` node is never one. An entry the client holds no connection to is a candidate at its API base
where it has one, whatever its wait: a `retry` node whose time has not come is read there, and not dialled.

**A check** runs at start, every `CHECK_INTERVAL_MS`, and at once after a failed routed read or a gossiped block that
does not extend the client's tip (→ "The client's chain"). It dials the candidates it holds no connection to; reads
every candidate's tip — at its API base where its dial failed and it has one — `GET /blocks/current`, timed from the request to the end of the body — that time is the node's
speed until the next check; and places each tip on the client's chain by hash: the tip, one below, further down, or
above — filled (→ "The client's chain"), the client's tip moving when the fill links — or, below the held headers, held
to the client's own header at that height, read from a node at its tip. **It reads proofs only for what that cannot
place**: at the first check every tip, and after it a tip no rule places — one proof per distinct tip, from the node the
list ranks first among those naming it, the next asked in the same check when that proof is refused; and, while the
client holds a chain, its own tip's proof from a node at its tip, handed to `resolveTip` first so a tie keeps the chain,
as does a proof that shares no block with it — `incomparable`, which only a network pinning no `genesisId` reaches
(`NIPOPOW_INTERFACE → compareProofs`). Every node naming a tip takes that tip's verdict. **A tip whose proof verified and lost keeps its verdict** while the
client's chain stands: a node naming it again is placed off the chain with no proof read, until it names another tip or
the chain switches. A check that places every tip reads no proof. **The kept proof is a contestant in every check that
reads proofs**: a node's verified proof that does not continue it is placed off the chain and keeps that verdict, and the
chain settles to the best of the rest (→ What the client remembers).

**A tip the check has outrun is read again.** A node answers a proof read, and a fill's header reads, from its chain as
it stands at that read, which may run past the tip it named earlier in the same check. So where a check moves the
client's tip — a proof settling the chain, or a fill linking — each node whose tip read then places below the client's
tip is read again, `GET /blocks/current`, once in that check, after its proofs and fills, and that answer places it as
any tip read is placed: at the tip, one below, further down, or above and filled. The first read's time stays the
node's speed. A re-read that fails is a failure as any read's is. A re-read that names a tip no placement holds is left
to the next check, the node keeping its first read's placement. A check that does not move the tip reads no tip twice.

**A node is judged against the chain the check leaves.** Its event, its distance below the tip and its count in the
agreement are read against the client's chain as the check ends — its tip placed on that chain by hash, at the height
the chain holds that hash whatever height the read names, or, where its
verified proof's tip lies off it, `behind` and off the chain — never against the winner of a contest the client did not
take: a fork the reader answered, a question standing, the kept proof's settle (→ What the client remembers). A tip
whose verified proof lost is kept as lost only when it lies off that chain. A lie and a failure land as they were read:
the entry's status is theirs — `blacklisted` or `retry` — while its count in the agreement and its distance follow its
tip read's placement as any node's do, since the counts say what the nodes name (→ What the client remembers → "The
agreement counts").

**A routed read goes to a node its need allows.** A routed read is one the client sends to a node it picks, not to a key
the caller names. One that needs the tip goes to an `ok` node; a read of content older than the newest block goes to an
`ok` or a `trailing` node; a `behind` node serves no read. Freshness is the last check's: between checks the client
knows nothing finer. Among the nodes a read may go to and the client holds a connection to, the fast set is each node
whose speed is within `FAST_SET_FACTOR` times the fastest's plus `FAST_SET_SLACK_MS` — every one of them while none has
a speed — and the read goes to one of the fast set at random; your node, while it takes precedence, before the fast set
(→ Discovery → "A node added by hand"). **Over the mesh first**: a read goes to an API base only
when no node its need allows is reached over the mesh, and among the API bases by the same need and speed. **Before the
first check ends a node the client started from serves any need** — first contact, its known nodes and your node —
over its connection or at its API base, since a verdict never blocks a
read. With none, it fails as a transport failure. The client's
state names the node and path the latest routed read went to; how many checks it has completed, so a reader can tell
one check's state from the next; and, after a check, a node that was `ok` or `trailing` before it and is neither after
it, with its latest event.

**The client's order for a need** is every node the need allows reached over the mesh, the fast set first, then the API
bases of the entries it allows, in the same order — before the first check ends, every node the client started from,
your node first. **A write goes to one
node at a time**: a `POST` the caller hands the client goes to the first node of the order for the tip and, when it ends
with no answer — a transport failure or `REQUEST_TIMEOUT_MS` — the same bytes go to the next; the first answer of any
status is the write's (`WEB_INTERFACE → The extension → "The mesh is the extension's first path"`).

| Name | Value | Reads as |
|---|---|---|
| `RETRY_BASE_MS` | `5_000` | 5 s, the first retry's longest wait |
| `RETRY_CAP_MS` | `600_000` | 10 min, the longest wait |
| `CHECK_INTERVAL_MS` | `30_000` | 30 s between checks |
| `DIAL_TIMEOUT_MS` | `3_000` | 3 s per address in one node's dial; the dial's deadline is this times its addresses, or `PEER_DIAL_MIN_MS`, whichever is longer |
| `PEER_DIAL_MIN_MS` | `20_000` | 20 s, the shortest deadline one node's dial gets — libp2p gives each address 6 s of its own, and a relayed address dials the relay first |
| `RELAY_LISTEN_TIMEOUT_MS` | `10_000` | 10 s for one attempt at a relay reservation; past it the attempt is a failure and the relay is tried again on the retry cadence |
| `CERT_RETRY_MS` | `3_600_000` | 1 h between attempts at a failed renewal |
| `ACME_REQUEST_TIMEOUT_MS` | `30_000` | 30 s for one request to the ACME server |
| `STUN_PORT` | `3478` | the STUN port of RFC 8489 |
| `FAST_SET_FACTOR` | `2` | a node is in the fast set within twice the fastest's speed … |
| `FAST_SET_SLACK_MS` | `50` | … plus 50 ms |
| `STUN_SERVERS_MAX` | `3` | the most STUN servers a client's ICE configuration names |
| `REMEMBERED_NODES_MAX` | `16` | the most known nodes a client remembers — provisional: about 10 KB of memory, and the start-up dial set a check opens |
| `ANSWERED_FORKS_MAX` | `16` | the most answered branches a client remembers, each by its competing proof |
| `BLOCK_READ_BYTES` | `8_388_608` | 8 MiB, the cap on a fill's `GET /blocks/:height` — the header and two 67-byte list entries, a transaction's id and a post's, for every 32 bytes of a body at `MAX_BLOCK_BODY_BYTES` (`TYPES_INTERFACE → Size caps`) stay within it; a block's whole JSON is read for its header, so a fill of full blocks costs more than a proof — `net`'s header sync carries headers alone |

These are local cadences, chosen 2026-10-29 and argued by nothing yet; local cadences are outside
the constants register (`CONSTANTS → Scope`).

## What the client remembers

**A client remembers, per network, the nodes it found, the proof of the chain it verified, and the branches the reader
answered** (→ Discovery → "A node added by hand") — keyed by the genesis the network's profile pins, or by the network's
name where it pins none. After each check it records every node naming a tip on its chain, `ok` or `trailing`, with
the addresses it would dial — no private address but a `local` node's own, never its own key — the most recently seen
first, at most `REMEMBERED_NODES_MAX`; a node blacklisted in the session leaves the list. At its next start they are
its known nodes (→ Discovery → "Known nodes"), **a remembered `local` node marked `local` again**, its addresses
passing the gater for that key alone: the access point answered them, in a session of its own (→ Discovery → "A node
the access point answers").

**The kept proof** is the last proof the client verified of the chain it holds — a check's winner, a switch, its own
tip's proof. **It moves forward only**: a proof is kept only where it does not lose to the one kept, under
`compareProofs` at the client's own `m` and `k` (`NIPOPOW_INTERFACE → compareProofs`); the reader's *continue* is the one
exception. At start the kept proof is verified again, and one that no longer verifies is dropped. **A node's chain
continues the kept one** when `compareProofs(kept, node's)` does not answer the kept proof — the node's wins, or they
tie: work, not height, so a heavier fork from below the kept tip is a deep reorg, and proof of work takes it. **When
every verified proof shares no block with the kept one** — which only a network pinning no `genesisId` reaches — the
kept proof is dropped and the client starts as a first-time client. **When no node continues it** — no node names a tip
on the client's chain and one or more name one off it — the client keeps its own chain and says so: the stage's page in
these words, `No node reached continues the chain you verified.`, and the extension's verdict `thin` · *not-continued*
(`WEB_INTERFACE → The extension → "The verified tip"`).

**What memory cannot stop**: an adversary holding every node a client reaches can extend the kept tip at its own
hashrate; a client with no memory takes the best chain among what first contact reaches (`NIPOPOW_INTERFACE → The
trust model`).

**The agreement counts.** After each check the stage's page shows, and the extension's verdict reads, how many nodes name a tip on the client's chain within its
last `k` headers — `On this chain` — and how many name one off those headers — `Not on
this chain's last 20 blocks`: on another chain, or further back than they reach, which the client cannot tell apart. The
counts say what the nodes name, never that each verified: a node counts without serving a proof of its own, since a
proof carries no challenge and any node can serve one it copied. A node that answered no tip is in no count. **Memory is
no witness**: the kept proof names an old tip, and is in no count.

## The IP certificate

**A public node's operator may opt in to the secure WebSocket fallback.** The node then obtains a certificate for its
own bare IP over ACME — the `http-01` challenge on port 80 of that IP, answered by the node itself or, where the
operator's own server holds port 80, on `MESH_ACME_CHALLENGE_PORT` behind it — with no step by the operator after opting in,
and renews it at half its lifetime, `notBefore + (notAfter − notBefore) / 2`. A renewed certificate replaces the old
one without a restart, and open connections stay up.

> ⚠ **AHEAD OF CODE (2026-12-02).** The node's start waits on the authority when its certificate has expired, the
> authority's client sleeps through a `Retry-After` on its own, the stop at `notAfter` and the retry wait behind an
> attempt in flight, no attempt follows the stop, and a certificate obtained leaves no line: the two leads below lead
> `@dagsocial/net`'s `src/mesh/wss.ts`, `src/mesh/acme.ts` and the node's start in `src/node.ts`, and so do
> `ACME_REQUEST_TIMEOUT_MS` in the constant table under The client's node list and the sentence on `acme-client`'s
> patch.

**No wait on the certificate authority holds anything else up.** The node starts on the certificate it holds: one
before its `notAfter` serves from the start; with none, the node starts without the WebSocket listener and asks for one
at once. Each request to the authority is made once, under `ACME_REQUEST_TIMEOUT_MS`; an answer that refuses — a 429 or
a 5xx — fails the attempt, and a failed attempt is retried at the later of `CERT_RETRY_MS` after it and the time the
authority's `Retry-After` names. At `notAfter` the WebSocket listener stops, whatever attempt is in flight, and every
other transport carries on; the attempts go on, and the first certificate one obtains brings the listener back. A
listener that fails to come back is tried again `CERT_RETRY_MS` later under the certificate already obtained, with no
new one asked for while that one holds.
`acme-client`, the node's ACME client, carries a local patch (pnpm's `patchedDependencies`, the diff under `patches/`),
held by a case against the patched package: with its own retry off, an error that arrived with no response — a request
past `ACME_REQUEST_TIMEOUT_MS`, a refused connection — reaches its caller as it came.

**Each attempt leaves a line in the node's log** — the certificate obtained with its `notAfter`, or the failure with the
authority's answer and the time of the next attempt.

**The certificate is the browser's admission ticket alone.** The link inside it is authenticated by the node's key
like every other (→ Transports). Let's Encrypt has issued IP certificates since 2026-01-15, valid 160 hours; a node
behind NAT cannot hold one.

## Acceptance

A stage on one machine runs the mesh end to end, its page on the client `@dagsocial/web` holds: public nodes, a node behind an endpoint-independent NAT and
one behind a symmetric NAT, a browser behind NAT, a node on the browser's own network, an ACME test server, and hostile
nodes — each host one devnet `@dagsocial/node` run with a mesh role, a hostile host's lie outside the node it runs.
The mesh holds when every step of the twelve scenarios passes on what it measured; a step that did not run reads
`skipped`, never a pass.

1. **No name, no hosted page.** The client reads a node's API by key from its first-contact nodes alone, over WebRTC-direct, with the
   browser's own resolver set to resolve no name at all; the mesh's answers equal the node's direct HTTP answers byte
   for byte; the browser host's DNS log holds no query — anything there went around the browser's resolver; and every
   ICE server the page's peer connections are built with is named by IP. The browser's own services resolve names
   whatever page is open, so a resolver that answers nothing is what separates them from the client; and a name the
   browser's resolver answers never reaches the log, so the page's own ICE configuration is read where it is made.
2. **Behind NAT.** The browser reaches the node behind the endpoint-independent NAT over WebRTC signalled through a
   relay, its data direct, its ICE servers drawn from the public nodes it holds. It reaches the node behind the
   symmetric NAT through a relay, its data relayed: that node reads `ok` or `trailing`, never `retry` for want of a
   direct path, never `blacklisted`.
3. **A node goes away.** Killed, then firewalled: the client's reads move to other nodes within two checks, the node
   reads `retry`, never `blacklisted`; once it is back and within a block of the tip, the next check reads it by its
   tip — `ok` at the tip, `trailing` one block short. With every first-contact node out of reach, a page that has
   connected before reaches the network through the nodes it remembers and reads its chain from them.
4. **A transport is cut.** UDP to one public node: the client stays connected, through another node or over that
   node's secure WebSocket — whichever ranks first. UDP to all: the client gets in through the secure WebSocket; a
   renewal replaces the certificate with no request dropped.
5. **Impersonation.** A node with its own key and a copy of a first-contact node's certificate, at that node's address:
   refused at the link, that address dropped, the node not blacklisted.
6. **Hostile nodes.** A page with an honest kept chain whose reachable nodes all serve the hostile chain keeps its own and says
   no node continues it. A node naming a tip
   of its own that answers malformed proofs, and one that answers failing proofs, are blacklisted with their evidence; a
   node naming the chain's tip is placed there and its proof is never read; a node on a lighter chain is `behind`. A
   mesh node publishing a block that fails its checks is blacklisted with its evidence, and the client does not forward
   it.
7. **Reach and load.** Reads that may go to several nodes spread across them; a read that needs the tip goes to an
   `ok` node alone; a node slowed well past the others serves no read. A node on the browser's own network, named only
   by a seed, is never dialled; added by hand, it is reached at its private address and takes precedence; a hostile node serving a heavier chain
   that continues the page's memory raises the question, and each answer does what it says. The page shows the agreement counts.
8. **Prove once, follow by gossip.** After the first check, no proof is read across five checks while every node names a
   tip on the client's chain; a block mined on a node reaches the browser by gossip and moves the
   client's tip before its next check; a node on another chain — on the stage, a chain mined from its own genesis — has
   its proof read when its tip moves, with the client's own, and the client's tip stays the honest chain's; the
   browser cut off from every mesh node for three blocks and let back on new connections alone — every flow it held at
   the cut stays dropped both ways, as for a reader whose network changed, which the nodes never hear close — its tip
   catches up by headers with no proof read, and gossip extends it after: a block whose parent is the client's tip
   reaches it by gossip with no check between (→ Block gossip → "A peer's gossip follows its newest connection").
9. **Through one node.** A browser whose host routes to one node alone — the access point's shape — reaches another
   node by key through it over FIPS: its check reads both, the other reads `fips` through the one, and its answers
   equal its direct HTTP answers byte for byte; a node reached that way and then cut reads `retry`, never
   `blacklisted`; a browser with direct paths to every node opens no FIPS link.
10. **Through a stranger.** Two Notis nodes whose only FIPS path runs through a FIPS node that is no Notis node — the
    original FIPS daemon's release — reach each other over it: a browser that reaches the one alone reads the other over
    FIPS through it, its answers equal its direct HTTP answers byte for byte, and the stranger lists both nodes among its
    peers.
11. **Through a gateway.** A host behind a FIPS gateway — the original FIPS daemon's release and its `fips-gateway` —
    resolves a node's `<npub>.fips` at the gateway, dials WebRTC-direct at the pool address it answers, and reads the
    node's answers byte for byte equal to its direct HTTP answers; a TCP connection from that host to the node's HTTP
    port at the pool address does not answer; with the node's `socat` killed, the host reads the node again once
    `socat` is back, and again once the node has restarted, within the gateway's second session rekey (→ FIPS → "A TUN device `socat` holds carries the packets", "A gateway reaches a restarted node again at its session rekeys").
12. **By its name.** A client behind the gateway of scenario 11, with no other path to any node and a lookup that asks
    the gateway, starts from a public node's addresses and FIPS address and a private node's relay address and FIPS
    address: it looks the public node up once by its `.fips` name, reaches it at the pool address with the path
    `fips-name`, reads its answers byte for byte equal to its direct HTTP answers, and reaches the private node over
    FIPS through it in the same check, never looking the private node up; the same client with a direct path makes no
    lookup (→ FIPS → "A reader looks a node up by its .fips name when nothing else reached it").

**Browsers.** Chromium and Firefox on default settings; Safari cannot run on the stage's machine and is recorded as
untested. The mesh holds only where WebRTC-direct connects on defaults in both.
