# NODE Interface Contract

**Component:** `@dagsocial/node`
**Protocol version:** 1
**Last updated:** 2026-08-24

## Scope

HTTP server exposing the DAGsocial API. Owns: post
verifier (Stage 2 stateful validation), UTXO engine,
like processing, invite creation and bond resolution, ordering block creator,
mining subsystem, unified mempool, and persistent storage (SQLite).

Depends on:
- `@dagsocial/types` — shared data structures and constants
- `@dagsocial/validation` — Stage 1 stateless checks (PoW, signatures,
  structural validity)
- `@dagsocial/net` — libp2p networking for ordering block and UTXO
  transaction gossip

---

## Values are BigInt (P0 — Spec B)

Box `value` and every credit/karma **amount** are `bigint` (8-decimal integer base
units of 10⁻⁸ credit; karma small bigints). Rationale + the type-level contract:
`TYPES_INTERFACE.md` "Value denomination (P0)". No float math anywhere in a consensus
value path. Node-side obligations:

- **Authoritative value guard.** `utxo-engine.checkOutputValues` (engine) and
  `assertValidBoxValue` (`routes/json-to-tx`, the HTTP→tx edge) enforce
  `typeof value === 'bigint' && value >= 0n && value < BOX_VALUE_BOUND` — the **tight** bound.
  ⛔ **The number is `@dagsocial/types`' (TYPES_INTERFACE → "Box value domain"), imported and never
  restated** — it was stated three times across two packages, and `validation`'s copy said in its
  own comment that it was written to match node's.
  `@dagsocial/validation`'s coinbase check is the loose structural pre-filter; this is
  the tight apply-side twin — the two move together. The HTTP edge coerces the incoming
  JSON value (string or number) to `bigint` before it enters consensus.
- **All value arithmetic is `bigint`** — conservation sums, coinbase split, like
  settlement and carry, decay, fees. `Math.max/min/floor` **throw** on bigint: use
  bigint operators and manual min/max; bigint `/` truncates toward zero (the intended
  floor).
- **JSON boundaries emit strings (client-visible).** JSON cannot carry a bigint
  (`JSON.stringify(5n)` throws). Every HTTP response field carrying a box `value` or a
  `total` is serialized as a **decimal string**; a client parses them with `BigInt()`.
  Same for the SQLite `extra_data` `originalValue` (coerce before
  `JSON.stringify`) and any stdout log field carrying an amount.
- **`block-creator.computeUtxoTxRoot` coinbase leaf** — ⚠ **SUPERSEDED 2026-08-17: the leaf
  class and its encoder are both gone.** `coinbaseOutputBytes` has no definition anywhere;
  coinbase outputs are outputs of the block's settlement transaction and reach `utxoTxRoot`
  under the `'utxotx'` leaf that transaction's id already gets. ✅ **The conclusion this bullet
  drew survives its subject**: a byte encoder is not a JSON boundary, so the decimal-string
  workaround stays retired — `value` rides as `vlqU64` inside `boxContentBytes` instead.
  The bullet above still governs every *JSON* boundary; this one is not among them. This is the
  `utxoTxRoot` coinbase Merkle leaf —
  **consensus**; the *same* function is both producer (block build) and verifier
  (`block-apply` recompute), so the leaf bytes cannot diverge between the two roles. What
  Phase 4 adds is that they cannot diverge from the **wire** encoding of the same struct
  either — see `TYPES_INTERFACE` → Layout — Merkle leaf preimages are the struct's own wire bytes.
- **SQLite `.safeIntegers()`** on every `value`-column read and on `SUM(value)`
  (`getTotalKarma` / `getTotalCredits`) — without it better-sqlite3 returns a lossy
  `number` and loses precision above 2⁵³.
- **DB reset.** Box ids and the AVL `stateRoot` changed in the types phase — fresh
  chain / coordinated cutover, no in-place migration.
- **No demo UI.** The node package carries no page, no static directory and no mirror test
  (→ The node serves no client); the web client is its own package.

---

## Unified Mempool

All state-changing operations flow through a single mempool. No operation
applies UTXO state immediately — every mutation is queued as a pool entry,
included in an ordering block, and applied atomically when the block is
finalized. See `MEMPOOL_INTERFACE.md` for the full contract.

**Key properties:**
- Single SQLite table `mempool`, one entry type (`utxo_tx`)
- FIFO ordering by insertion (`ORDER BY rowid ASC`)
- TTL: 720 blocks (~12h at 60s block time)
- Expired entries leave with the block that passes their expiry, on every node
- Confirmed entries leave with the block that applies them
- No replacement semantics
  > ⚠ **"No size cap" was wrong and has been removed.** A cap exists, is documented in
  > detail in `MEMPOOL_INTERFACE.md`, and is **enforced at all three insert sites**
  > (`MAX_MEMPOOL_ENTRIES`, default `10000`). `MEMPOOL_INTERFACE.md` is authoritative for
  > mempool behaviour; this section is a summary and must not restate its rules. Two
  > documents disagreeing about whether a bound exists is worse than either being wrong
  > alone — a reader here would size a DoS assumption on a cap that is actually present.

---

## HTTP API

Base URL: `http://{host}:{port}` (default: `localhost:3000`)
All responses are JSON. Binary fields (public keys, signatures)
are hex-encoded.

`userId` on the wire is hex-encoded (64 lowercase hex chars). Internally `UserId` is
`Uint8Array` (32 raw bytes).

**A body the parser refuses is the client's error.** Every route that reads a body reads JSON of at most
`HTTP_BODY_MAX_BYTES` (64 KiB) — a power of two above the longest body a write request carries (`CONSTANTS → HTTP
server bounds`) — parsed ahead of every route. A request whose `Content-Type` is JSON and whose body is not — a
syntax error, or a top-level value that is neither an object nor an array — answers **400 `{ error: 400, reason:
'malformed JSON body' }`**; a body over the limit answers **413 `{ error: 413, reason: 'body too large' }`**; any
other refusal of the parser's — a `Content-Encoding` the parser does not accept, a request
cut short — answers the 4xx status the parser gives it with `{ error: <status>, reason: 'bad request body' }`. **A
refusal is the parser's by where it comes from**: every error the parser hands back with a 4xx status is its refusal,
whatever else the error carries, and an error raised anywhere else is not. None reaches a route, and **none is
logged**: a line a stranger can write at will is a log a stranger can fill. A request with no JSON `Content-Type` has
no body as far as a route sees — an empty object — and the route's own check answers it. **500 `{ error: 'internal'
}` is a fault of the node's**, and it alone logs its stack.

**The node reads no compressed request body.** The body parser runs with `inflate: false`, so a request carrying
any `Content-Encoding` is refused before a decompression stream is created — the 4xx the parser gives it, by the rule
above — and no request body is piped through `zlib`. The node's clients send plain JSON; none is encoded.

**Hex is lowercase.** Every hex value the node reads — in a body, a path or a query: a key, an id, a box field, a
signature — is lowercase hex of the width its field states, and any other spelling, uppercase included, is a 400 on
every route. It is the one spelling the node writes and the one `types`' `hexToBytes` decodes.

**A query parameter is one string.** A query string is read as names that each hold one string. A name given twice is
a 400 on every route (`query parameter <name> given twice`); a name written with brackets — `after[]`, `author[x]` —
is a name of its own, which no route reads. No route reads an array or an object out of a query.

**A write request's transaction is checked whole before anything reads it.** Every route that takes `{ tx }` —
`POST /posts`, `/likes`, `/vouches`, `/invites`, `/credits/transfer`, `/usernames`, `/usernames/:name/burn`,
`/backers/unstake` and `/posts/:id/withdraw`, and `DELETE /vouches/:targetId` — reads it through one edge, and no
service reads it before every step has passed:

1. **The JSON form.** `tx` is a plain object carrying `inputs`, `outputs` and `signatures`, and `outputs` is an array
   of plain objects. Every binary field — each signature, the post commit's `contentHash` and `author`, each box field
   `jsonToTx` decodes as bytes (`BINARY_BOX_FIELDS`) — is a string of lowercase hex of even length; every amount is a
   safe integer or a decimal string of 1 to 19 digits with no leading zero but `0` itself — one spelling for a value,
   as hex has one, and enough digits for every value of the domain (`TYPES_INTERFACE → Box value domain`). The edge supplies an absent `protocolVersion` — the transaction's, and a
   post commit's — as the era at `tip + 1` (→ Transaction envelope shape); every other key is the client's or
   absent.
2. **The envelope and the outputs.** `checkTxEnvelope` at `tip + 1` (→ Transaction envelope shape), then
   `checkOutputShape` (→ Output shape).
3. **Stage 1.** `verifyTxStructure` (`VALIDATION_INTERFACE → verifyTxStructure`), the check a relayed transaction
   meets; its size bound, last, answers **413** with the pool's `TxTooLargeError` message.

Any other refusal at the edge is a **400** in the route's own error body, and none is logged. Step 2 is
`validateTx`'s own steps 0 and 5 and step 3 the relay's Stage 1, so the edge moves no verdict — what a block accepts is
unchanged, and a transaction step 3 refuses is one no peer would relay from this node; what it decides is that a
malformed request is answered before a store read, a signature or a cost estimate is spent on it.

### The node serves no client

**The node is an HTTP API and nothing else.** It serves no page at `/`, no static file and no bundle;
`GET /` answers 404 like any unmounted path. A client is a separate product against this contract:
`@dagsocial/web` is one implementation of the client side (`WEB_INTERFACE`), served by whatever fronts
the node, and another may be written against the same API. A client on any origin reads it
(→ Cross-origin requests); `@dagsocial/web` is served beside the API by default
(`WEB_INTERFACE → The client is served from the node's own origin`). The one client file the node reads is
the shell `WEB_SHELL_PATH` names, which `GET /shell/:id` answers with a post's preview tags for the host's
proxy to place (→ Link previews) — a link-preview service, not a served client.

**No demo UI exists.** The node package carries no page, no static directory and no mirror test; the
web client's builder vectors are constants that read no file (`WEB_INTERFACE → The wallet`).

### Cross-origin requests

**The node answers any origin.** Every answer of the public app carries `Access-Control-Allow-Origin: *`,
whatever its status — a route's 400, the 404 for an unmounted path and the error handler's 500 included — so
a browser page on any origin reads the API: a client on its own host, or one served beside another node and
pointed at this one. **An `OPTIONS` request to any path is answered 204 with no body, ahead of the body parser
and every route**, whether or not it is a browser's preflight, carrying `Access-Control-Allow-Origin: *`,
`Access-Control-Allow-Methods: GET, POST, DELETE, OPTIONS`, `Access-Control-Allow-Headers: Content-Type,
Authorization` and `Access-Control-Max-Age: 86400`; no route sees an `OPTIONS`. The values are fixed in the
code — there is no origin list and no environment variable — and an operator who wants less puts it in the
proxy that fronts the node. `Access-Control-Allow-Credentials` is never sent. The answer counts in
`http_requests_total` like any request the public app receives (→ Admin Listener).

**`*` hands a page on another origin exactly what curl has.** The node sets no cookie and keeps no session, so
a request carries nothing its sender did not put there; every write is a transaction the client signed,
which the same page could submit from anywhere; and the mining routes' bearer (→ Mining) is explicit — a
browser attaches it only when the page holds the secret, and a page holding the secret needed no browser.
An origin list would exist to protect an ambient credential, and none exists. **The admin listener sends no
CORS header**: it is the operator's, unauthenticated on loopback, and a page on any origin must not read a
local node's metrics through it (→ Admin Listener). **The faucet sends none** (→ Faucet): its rate limit is
keyed on the caller's address, so a page on another origin could spend each visitor's allowance on a key of
its choosing.

### The public server

**One function builds the public server, and every bound below is set there.** `listenPublic(app, port)` in
`server.ts` creates the HTTP server over the app `createApp` answers, sets each bound on it and listens; the node's
start listens through it and through nothing else. A bound left at Node's default is one nobody chose, so none is.
The admin listener is the operator's, on loopback (→ Admin Listener): it carries the two headers below and none of the
bounds.

**No answer names the software, and none is read as another type.** Neither the public app nor the admin listener
sends `X-Powered-By`, and every answer of both carries `X-Content-Type-Options: nosniff`, whatever its status — the
type a route sets is the type a browser reads. Framing and transport security are the host's: the shell's
`frame-ancestors` rides the host's own locations (`WEB_INTERFACE → The client is served from the node's own origin`).

**A connection is held while it moves, and no longer.**

- A request's headers arrive within `HTTP_HEADERS_TIMEOUT_MS` (20 s) and the whole request within
  `HTTP_REQUEST_TIMEOUT_MS` (30 s); past either the node answers `408` and closes the connection. Both are read every
  `HTTP_CHECK_INTERVAL_MS` (1 s), so each closes within a second of its time.
- A kept connection with no request in it closes after `HTTP_KEEP_ALIVE_TIMEOUT_MS` (5 s).
- A connection on which no byte moves either way for `HTTP_IDLE_TIMEOUT_MS` (30 s) is closed, unanswered. That is a
  reader that stopped taking its answer, and equally a request the node has not begun to answer in that time: a stall
  of the node's own longer than the deadline closes the connections that waited through it, and their clients ask
  again.

**At most `HTTP_CONNECTIONS_MAX` (1 024) connections are open at once**, and a connection past it is closed as it
arrives, unanswered. The bound keeps the node, not a client: a held connection pins about one request of
`HTTP_BODY_MAX_BYTES` while that request arrives, so the API refuses before the node runs short of the memory and the
file descriptors its peers need (`CONSTANTS → HTTP server bounds`). A bound per client is the fronting proxy's, as an
origin list is (→ Cross-origin requests).

**The node holds at most `HTTP_UNREAD_ANSWER_BYTES` (64 MiB) of answers its readers have not taken.** Every
`HTTP_CHECK_INTERVAL_MS` the bytes queued on the open connections and not yet handed to the operating system — each
connection's `writableLength` — are summed; past the budget the connection holding the most is closed, then the next,
until the sum is within it. An answer is queued whole as it is written, and a reader that keeps reading drains its
own, so the budget fills with readers that stop: a slow honest reader of a large answer is closed only while the
budget is full and it holds the most, and asks again; a reader holding less than the ones that stopped is never
reached. Between two checks the sum may pass the budget by what one interval's answers write.

### Posts

| Method | Path | Request | Response | Errors |
|--------|------|---------|----------|--------|
| `POST` | `/posts` | `{ tx: UtxoTransaction, content: string }` — client-built, client-signed post tx with `tx.post` (the `PostCommit`) set, and the body beside it ("Post transactions" below) | `{ postId, status: "pending", expiresAtHeight, txId }` (200) | 400 if `tx`, `tx.post` or `content` is missing or malformed, `content` fails `verifyPostBody` against `tx.post.contentHash` (reason named), the commit fails verification, the transaction fails `validateTx`, or the first input is not a karma box owned by `post.author` |
| `GET` | `/posts/:id` | `?viewer=hex&tx=1` — both optional ("`viewer` names the identity a read is for" and "The creating transaction rides a post row" below) | `PostJson` or `WithdrawnJson` (both below), **plus `confirmedAuthor`** | 404 only for an id the node has never heard of ("Resolution order for a post id"); 400 if `:id` is not 64 lowercase hex, a present `viewer` is neither 64 hex chars nor an `@handle` or a present `tx` is not the string `1` (`tx must be 1`), 404 `unknown handle` (→ Identity parameters) |
| `GET` | `/posts/:id/thread` | `?viewer=hex&tx=1&light=1&limit=50&after=<blockHeight>:<blockIndex>` — `viewer`, `tx` and `light` optional; `limit` and `after` page the descendants ("Every list a view returns is a page" below) | `{ post, ancestors, ancestorCount, descendants, descendantCount, next, pending, pendingCount }` — `post` is `PostJson` or `WithdrawnJson`, and under `light=1` every live row of the answer, `post` among them, is a `LightJson` ("A light row is a post's id and the node's word" below); `ancestors` the nearest `limit` ancestors, oldest first (`after` does not apply — the context above the topmost one is that post's own thread); `descendants` one page of the subtree's **committed** rows in committed order, `(blockHeight, blockIndex)` ascending, strictly after `after`, with `next` the key to continue from; `pending` the subtree's pending posts, newest arrival first, cut to `limit`, with `pendingCount` over all of them; `ancestorCount` and `descendantCount` are over the whole chain and the whole subtree, pending included — a `PostJson` `post` carries the same number as its own `descendantCount`. **A withdrawn subject answers its `ancestors`, `descendants`, `pending` and counts as a live subject does** — the row, its topology and every descendant's anchor survive the withdrawal (→ Withdrawal transactions), so its replies hang off it | 404 as above; 400 for an `:id` as `GET /posts/:id`, and as `/posts` |
| `GET` | `/posts` | `?author=hex&roots=1&viewer=hex&tx=1&light=1&limit=50&after=<blockHeight>:<blockIndex>` — `author`, `roots`, `viewer`, `tx` and `light` optional; `roots=1` restricts every list in the answer to posts with no parent (`parentRefs: []`), absent the listing is unfiltered, and the two filters compose (`author` with `roots` is the author's roots); `limit` and `after` page the committed rows ("Every list a view returns is a page" below) | `{ posts: (PostJson \| WithdrawnJson)[], next, pending: PostJson[], pendingCount }`, every live row a `LightJson` under `light=1` — `posts` one page of the committed rows, live and withdrawn, newest first in committed order (placeholders included; ordering below), `next` the key to continue from; `pending` the live pending rows — the author's when `author` is present — newest arrival first, cut to `limit`, `pendingCount` over all of them; with `roots=1`, `posts`, `pending` and `pendingCount` are over the roots alone, the keyset walking the filtered set | 400 if a present `limit` or `after` does not parse ("Every list a view returns is a page"), a present `roots` is not the string `1` (`roots must be 1`), a present `tx` is not the string `1` (`tx must be 1`), a present `light` is not the string `1` (`light must be 1`), `tx` and `light` are both present (`tx and light cannot both be 1`), or a present `viewer` is neither 64 hex chars nor an `@handle`; 404 `unknown handle` (→ Identity parameters) |
| `POST` | `/posts/batch` | `{ ids: postId[] }`, `?viewer=hex&tx=1` — both optional ("The batch read answers posts by id" below) | `{ posts: (PostJson \| WithdrawnJson)[] }` — a row for each id the node holds, in the order asked | 400 if `ids` is missing or not an array (`ids required (array)`), holds no id or more than `BATCH_READ_MAX` (`ids must hold 1 to 100 post ids`), holds an entry that is not 64 lowercase hex chars (`ids must be 64 lowercase hex characters`) or one id twice (`ids must not repeat`); `viewer` and `tx` as `/posts` |

**Every list a view returns is a page.** `limit` defaults to `PAGE_LIMIT_DEFAULT` (50) and clamps
to `PAGE_LIMIT_MAX` (100); a present `limit` that does not parse as a positive safe integer is a
400. `after` names the key of the last row the client holds, spelled as the list's stated total
order in the API's own conventions — `<blockHeight>:<blockIndex>` for posts, `<value>:<boxId>` for
karma and credit boxes (`value` a decimal integer in the box value domain, `TYPES_INTERFACE → Box
value domain`), `<boxId>` for bonds and vouches; hex is lowercase (→ HTTP API → "Hex is lowercase"),
and a present `after` that does not parse is a 400. One parser, `routes/page.ts`,
serves every paged route in both directions — it reads `limit` and `after` and spells `next` — and
the two numbers are `@dagsocial/types`' exports, which every client asks within (`CONSTANTS → HTTP view bounds`,
`WEB_INTERFACE → Reading a node's answer`). **A page is the first `limit` rows of
a stated total order strictly after the key**, from the head when `after` is absent; the order is a
function of state, never of row order, and **the key need not name a row** — a row spent
or withdrawn since the client read it still bounds the page, which is what makes a page continue
correctly across the inserts, spends and withdrawals between two requests
(`MEMPOOL_INTERFACE → "afterRowid is a keyset cursor, not an offset"` is the same rule on the
pool). **Every paged response carries `next`**: the key of its last row when a row follows it,
`null` when none does — the read peeks one row past `limit`, so a client tells a complete list
from a first page by `next` alone; the counts beside a page (`descendantCount`, `boxCount`,
`bondCount`, `count`) are over the whole set and informational. There is no `offset`; a present one
is ignored like any unknown parameter. **Pending posts have no committed position**, so the cursor
walks committed rows only, and every page of `GET /posts` and of the thread carries `pending` —
that list's pending rows, newest arrival first, cut to `limit` — beside `pendingCount` over all of
them. The paged lists: `GET /posts`, the thread's `descendants`, `/vouches?target=`,
`/vouches?voucher=` and its cooldown arm, and the `boxes` and `bonds` of `/karma/:userId`,
`/credits/:userId` and `/invites/:userId` (→ UTXO queries). The thread's `ancestors` is not paged
— the nearest `limit`, oldest first. Every other list a view returns is bounded by rule: a block's
body by its caps, a batch read's rows by the ids it was asked ("The batch read answers posts by id").

**`viewer` names the identity a read is for.** Optional on `GET /posts`, `GET /posts/:id` and
`GET /posts/:id/thread`, 64 hex chars or an `@handle` (→ Identity parameters; 400 otherwise). When it is present, every `PostJson` in the
response answers `likedByViewer` — whether that identity holds a like-record on the post
(`hasLikeRecord`, one keyed read per post) — and when it is absent the field is `null`. **The node
serves no list of who liked a post.** `likeCount` is the count, `likedByViewer` is the one
per-identity question a client has, and the records themselves are consensus state an indexer
derives from the blocks.

**PostJson shape.** The post's own fields, hex where they are bytes, plus what the node knows
about it:

```
PostJson = {
  id: postId,                  // 64-hex
  txId: txId,                  // 64-hex — the transaction that created the post ("The creating transaction rides a post row" below)
  tx?: hex | null,             // with ?tx=1 alone: that transaction as `encodeTx` writes it
  content: string | null,      // null = placeholder: structure known from the transaction, body not yet held
  contentHash: hex,            // the commit's 32-byte content commitment — an indexer verifies a body it holds elsewhere against it
  author: hex(authorId),       // 32-byte Ed25519 key as hex
  parentRefs: postId[],
  protocolVersion: number,
  type: PostType,              // TYPES_INTERFACE → Layout — PostCommit
  status: PostStatus,          // 'pending' | 'confirmed' — Store Interface → Posts DAG
  blockHeight: number | null,  // the three node-local columns — "PostJson time and order" below
  blockIndex: number | null,
  blockCreatedAt: number | null,
  likeCount: number,
  descendantCount: number,     // the thread's number: the whole subtree, pending included — one walk per row (Store Interface → Posts DAG)
  authorName: string | null,   // the author's username as typed, or null — one keyed read per distinct author per response (→ Usernames)
  likedByViewer: boolean | null // with ?viewer=: does that identity hold a like-record on this post; without: null
}
```

**The creating transaction rides a post row.** Every `PostJson` and every `WithdrawnJson` carries `txId`, the id
of the transaction that created the post — the row's own `tx_id` (Store Interface → Posts DAG), written with the row
by each of its three writers — so a post names its transaction as the transaction names its post:
`computePostId(txId, 0)` is the row's `id`. **`tx=1`** — the string `1`, or absent — adds `tx` to every `PostJson` of
the answer, live or pending, a placeholder among them, on all three read routes and in every list of each: that
transaction's bytes as `encodeTx` writes them, hex. A pending post's are its pool entry's, read by `tx_id`; a
confirmed post's are read out of the stored body at `blockHeight` by that id (`TYPES_INTERFACE → One transaction of a
body`) — the body neither decoded nor kept: whatever a page holds, one body's bytes are in memory at a time. **A `WithdrawnJson` carries no `tx`**:
it holds no text for a transaction to bind. A pending row whose pool entry is gone answers `tx: null`; a confirmed
row whose block lists no such id, or whose height holds no stored body or one that will not read, is a stored chain
that contradicts itself — a `CorruptChainStateError`, fail-stop under each of the three routes, never an answer. **The node checks nothing at the read**: the bytes are what a client derives the post's id, author,
parent and content hash from, and verifies the author's signature over, with no word of the node's in the binding
(`WEB_INTERFACE → The extension → "The post check"`).

**What `tx=1` costs, so the exposure is a number** — measured 2026-10-08 with `packages/node/bench/post-tx.test.ts`
(the store on a SQLite file, the routes on an Express app, Node 22, an i9-14900HX on mains, `powersave` governor,
unpinned; rows seeded directly, 20 calls a case, medians). A page of 100 rows without `tx` answers in 43 ms. With
`tx=1` and its rows in **100 distinct full blocks** — bodies of 1 998 946 bytes built from 9 519 transactions of a
credit send's size, the fullest a body gets — it answers in **142 ms** (175 ms at worst), of which reading the 100
body blobs from SQLite is about 74 ms and the walk to the transactions about 1 ms; with the 100 rows in one such block,
33 ms; one post, 2 ms. A request holds one body's bytes: a burst of 20 such pages raised the process's array buffers
by 48 MB at its peak and its heap by 8 MB, both returned after.

**A light row is a post's id and the node's word.** `light=1` — the string `1`, or absent — on `GET /posts` and
`GET /posts/:id/thread` answers every live row of the answer, in every list of it and the thread's `post` among them,
as a `LightJson`:

```
LightJson = {
  kind: 'light',
  id: postId,                  // 64-hex
  parentRefs: postId[],        // 0–1 — where a reader that lacks the post places its row
  status: PostStatus,
  blockHeight: number | null,
  blockIndex: number | null,
  blockCreatedAt: number | null,
  likeCount: number,
  descendantCount: number,
  authorName: string | null,
  likedByViewer: boolean | null
}
```

Each field is `PostJson`'s under the same definition. **It carries no `txId`, `tx`, `content`, `contentHash`, `author`,
`protocolVersion` or `type`** — what a post's creating transaction fixes under its id, which a reader that holds the
post has and one that lacks it reads by id ("The batch read answers posts by id" below) — and **it does not say whether
the node holds the body**. `parentRefs` is the transaction's too; the row carries it because a thread is laid out by
it, and a reader holds the row to it only until it holds the post. **A withdrawn row is its `WithdrawnJson`, whole**:
it carries no text and no transaction as it stands, and nothing reads a withdrawn post's bytes. **The page is the full
form's page** — the same rows in the same order under the same `limit`, `after`, `author`, `roots` and `viewer`, with
the same `next`, `pendingCount` and counts beside it. **`light` and `tx` do not combine**: both present is a 400, since
one asks for a row without its transaction and the other for the transaction. `GET /posts/:id` takes no `light`.

**The batch read answers posts by id.** `POST /posts/batch` takes `{ ids }` — 1 to `BATCH_READ_MAX` (100,
`CONSTANTS → HTTP view bounds`) post ids of 64 lowercase hex chars, none
twice — and answers `{ posts }`: for each id the node holds, the row `GET /posts/:id` answers less `confirmedAuthor` —
a `PostJson`, a placeholder among them, or a `WithdrawnJson` — **in the order asked, an id the node has never heard of
left out** ("Resolution order for a post id" below). `viewer` and `tx=1` read as on the three post reads: with `tx=1`
every `PostJson` carries its creating transaction's bytes by the rules above, and a confirmed row its block does not
list, or a stored body that will not read, is fail-stop under this route as under those. **It is a `POST` for its body
alone** — a hundred ids outgrow a query string — **and it writes nothing**: no store row, no pool entry, no gossip.
**Its cost is a page's**: each id is resolved by the path a page's row takes, so the most a request reads is
`BATCH_READ_MAX` rows in as many distinct blocks — the shape "What `tx=1` costs, so the exposure is a number" measures.
**Measured beside the page** — 2026-10-09, that bench and its fullest shape, on mains under `powersave` with the
testnet miner running, two runs of 20 calls a case, medians: 100 ids in 100 distinct full blocks with `tx=1` answer in
156 ms and 164 ms (188 ms at worst) where the page of the same rows answers in 140 ms and 158 ms (196 ms at worst) —
within the page's own spread from run to run; without `tx`, 44 ms and 39 ms beside the page's 43 ms and 41 ms; 100 ids
two to a block in 50 blocks, no two neighbours in one block, 134 ms and 136 ms. **A light page of those 100 rows is
26 245 bytes** and answers in 42 ms and 38 ms, where the full page is 53 837 bytes and the `tx=1` page 80 237.

**`GET /posts/:id` adds `confirmedAuthor`** to whichever shape it returns: the consensus-recorded
author from `block_topology`, hex, or `null` until an applied block confirms the post. It is a
distinct field from `author` on purpose — `author` is the DAG's, content a node may hold, may have
dropped at a withdrawal, or may never have received, while `confirmedAuthor` is derived from block data alone and
is identical on every node — and it is **the only key a like may earmark karma to** ("Karma
transition rules"). A withdrawn view carries it too: topology survives withdrawal.
`GET /posts/:id/thread` and the listing do not carry it.

**PostJson time and order.** Decided 2026-08-20. A post has no timestamp
(TYPES_INTERFACE → Layout — PostCommit). `PostJson` carries the post's `type` with the rest of its
fields, plus three node-local columns: `blockHeight` and `blockIndex` — the confirming block
and the post's committed position in it — and `blockCreatedAt`, the confirming block
**header's** `createdAt`, joined from the store (`ordering_blocks.created_at` holds exactly
that value). All three are `null` while the post is pending; clients render the pending
state, not a time. Feed order: `posts` is confirmed posts by `(blockHeight, blockIndex)` — the
committed order, newest first — and `pending` is the pending posts beside them, newest arrival
first ("Every list a view returns is a page").

`PostJson` carries no `kind` field; clients discriminate the shapes on `kind`: absent → `PostJson`,
`'withdrawn'` → `WithdrawnJson` ("Resolution order for a post id" below), `'light'` → `LightJson` ("A light row is a
post's id and the node's word" above).

#### Resolution order for a post id

`getPost` — and through it every read route — resolves an id in this order, and the order is
the rule:

1. a `dag_posts` row → `StoredPost` — `content` a string (held) or `null` (**placeholder**:
   the transaction applied, the body has not arrived — Store Interface → Posts DAG, "Backfill
   after sync"; or withdrawn, the marker set — below)
2. else `null` → 404: an id the node has never heard of

**A placeholder is a live post.** It is confirmed structure: a like credits its topology author,
a reply resolves it as a parent, the listing and threads show it with `content: null`. Clients
render "not yet available", not an error. **Liveness is the typed guard `isLivePost` (a
`dag_posts` row, body or not), never `'content' in x`** — a placeholder has the key and a
`null`; every site that asks whether a post is live narrows through the
guard (Post transactions → the placeholder rules).

⛔ **A WITHDRAWN POST IS ARM 1 AND IS NOT LIVE, AND THOSE ARE TWO QUESTIONS.** It keeps its
`dag_posts` row — no second arm — with `content` `null` and `withdrawn_at_height` set. The
guards split accordingly:

- **`isLivePost`** = `x !== null && x.withdrawnAtHeight === null` — the liveness question,
  and the one the like arm asks at block application.

⚠ **`content: null` alone cannot tell a placeholder from a withdrawal**, and the difference is
the whole of the guard: a placeholder is *waiting for* its body and a withdrawn post must never
receive one. Every read that distinguishes them reads the **marker**, never the null.

**The JSON projection has two arms where the store has one shape.** `feedService` answers
`WithdrawnJson { kind: 'withdrawn', id, txId, author, parentRefs, withdrawnAtHeight, descendantCount,
authorName }` — carrying **no content field**, the row's `parentRefs`, which the withdrawal keeps
(→ Withdrawal transactions), and the two counts `PostJson` carries under the same definitions (the
author counted once per distinct author per response, withdrawn rows and live rows in one dedup) — for
the subject of a thread, for its ancestors and descendants, and in the listing.
A withdrawn post that answered `404` would be indistinguishable from an id the node never heard
of, and one projected as a live post with `content: null` would render as a body still loading.

**`FeedServiceDeps.getPost`, `VerifierDeps.getPost` and `PostServiceDeps.getPost` name the store's
return type** (`StoredPost | null`), never `unknown` — which collapses a union — and with zero casts,
so a variant added to the store's return breaks at the boundary instead of in a response body.

**Post submission flow (mempool-based):**

**A post is submitted as one transaction** carrying the post payload and locking
the author's karma. There is no `batchId`, no challenge, and no PoW — the flow,
its validation and its store writes are "Post transactions" below. The
transaction is built and signed **client-side**; the server validates it, does
NOT build it.

⚠ **A post transaction arriving does not signal the block creator.** What goes into a block and
when one is produced are separate questions: production is difficulty-regulated, and a rebuild
mid-solve would void every miner's in-flight work (`MINING_INTERFACE` → GET /mining/template).
The post is stored and servable immediately; what waits for the next block is finalization, not
visibility.

Parent refs name confirmed posts, live or withdrawn — the DAG traversal handles both.

State is NOT changed at submission. The post and its karma lock are applied when
an ordering block includes the transaction.

### Likes

| Method | Path | Request | Response | Errors |
|--------|------|---------|----------|--------|
| `POST` | `/likes` | `{ tx: UtxoTransaction }` — client-signed like tx (`likeTarget` set) | `{ status: "pending", txId, expiresAtHeight }` | 400 if `likeTarget` missing/malformed, post unknown, withdrawn or one's own, insufficient karma, already liked, or tx invalid |

**There is no `/likes/remove`** (unlike is not a feature), no free tier, and no refund
schedule. One like per `(liker, post)`, forever, costing exactly `LIKE_KARMA_COST`.

**Like flow** — after the pool's word on the id
(→ Service Layer Architecture → "A write request runs in one order, cheapest first"):

1. Extract `likeTarget` from the tx; reject if absent or not 64-hex
2. Verify the target post exists and is live (not withdrawn; a placeholder is live — `isLivePost`)
3. Verify not already liked: like-record `(liker, targetPostId)` absent; a pending like of the pair is
   admission's gate (`MEMPOOL_INTERFACE → Correctness gates`), refused in the same words
4. `validateTx` — the engine enforces the biconditional like shape **both ways** (§validateTx
   step 7): karma inputs one owner, at most one karma output same owner (omitted when the change
   would be zero), plus exactly one `LikeAccrualBox` output of exactly `LIKE_KARMA_COST` whose
   `author` is the target's author and not the liker — and the transaction **conserves**. There is
   no deficit.
5. Insert into mempool: `insertUtxoTx(tx, txId, expiresAtHeight)` (gate metadata
   `like_target`/`like_liker` from `likeTarget` + the signer)
6. Return `{ status: "pending", txId, expiresAtHeight }`

The gateway checks are courtesy; **the consensus checks run again at apply** (see UTXO
engine → like transition, and Block application → per-block like settlement). The liker is
the karma inputs' owner — no separate liker field exists anywhere.

**The marker is client-built.** The transaction is **client-signed** before it reaches this
endpoint, so the client constructs the `LikeAccrualBox` output and signs over it — and it must
learn the target's **author** to do so — **the author the post's confirmation recorded**, which `confirmedAuthor`
serves (→ Posts; → Block Topology), **never `dag_posts.author`**, which carries a zeroed author on placeholder rows.
An author read from the wrong column earmarks karma to the zero key while every gateway check passes.

**Step 3's duplicate-like gate is load-bearing, not courtesy-only in effect.** Conservation
cannot see a repeat: a second like on the same post is a perfectly balanced transaction, so
only the like-record check refuses it.

**A like tx still carries exactly one signature.** The marker is an output, not a signer, and
the liker is the karma inputs' owner.

**A like tx carries exactly one signature — the liker's** (decided in N1, ratified
2026-08-08). `castLike` rejects multi-signature like txs with a legible 400, and the
mempool gate derives `like_liker` as NULL from any signature map without exactly one key.
Rationale: a first-key-wins derivation would let a valid tx carrying a spare signature pin
an arbitrary `(liker, target)` pair in the gate and block that pair's real like — a
gateway DoS for the price of one extra signature.

### Invites

| Method | Path | Request | Response | Errors |
|--------|------|---------|----------|--------|
| `POST` | `/invites` | `{ tx: UtxoTransaction }` — inviter-signed create tx naming the invitee's public key | `{ status: "pending", txId, expiresAtHeight, bondBoxId }` | 400 if insufficient karma, 400 if that key is already an account, 400 if the inviter is neither a root nor a member with an invite available, 400 `Every invite this member has is already pending` when its pending bonds take every invite it has; 409 `A pending invite already names this key` |

**There is one step, and no secret in it** (`ARCHITECTURE` → Invite System). The
invitee shares their public key out of band; the inviter submits one transaction,
and the block's settlement grants the invitee the bond's value from the pool.

**Create flow** — after the pool's word on the id
(→ Service Layer Architecture → "A write request runs in one order, cheapest first"):

0. Verify the inviter is a root, or a member with `invitesAvailable ≥ 1` —
   `⌊memberVouches / D(N)⌋ − invitesUsed`, `D` from the network record (`ARCHITECTURE → The
   invite budget`). A courtesy ahead of the engine's rule (→ Bond transition rules), like every
   check below: the refusal names the reason, and the verdict is the arm's
1. Verify what remains of the inviter's effective karma covers **this transaction's own bond value** and
   `KARMA_MINIMUM` beside it (→ Karma transition rules). ⛔ **Against the bond named, never against a constant** — the inviter
   picks it, so a fixed threshold passes someone who cannot afford the invite
   they built, and the rejection then arrives from conservation, which is the
   message this layer exists to replace. The bond is still the whole cost: the
   grant comes from the pool, so the inviter never pays it
2. Verify the named `inviteePublicKey` has **no `IdentityRecord` at all** —
   `ARCHITECTURE → Invite System` argues why the weaker test fails.
   ⛔ **This service-layer check is a courtesy, exactly as the vouch balance gate
   is:** a record-existence query cannot see a **sibling transaction in the same
   block** naming the same key. The consensus rule *"no other bond in this block
   names this key"* (§Legal box transitions) is what closes the duplicate grant.
   Admission's gates (`MEMPOOL_INTERFACE → Correctness gates`) then refuse a bond whose invitee a
   pending bond names, and a member's bond its pending bonds leave no invite for
3. Build the transaction: karma box → karma box (`balance − bond`) + **`BondBox`
   only**
4. `insertUtxoTx(tx, txId, expiresAtHeight)`; return the one box id

Block application writes `invitedAtBlock` at the grant, which starts the
probation clock — and, when the inviter is a root, the invitee's membership
(→ Bond transition rules); the key becomes an account in the same step, which is what bars
any further invite naming it; and the inviter's `invitesUsed` is incremented when the bond is
created, never decremented. The bond settles `INVITE_PROBATION_BLOCKS` after
creation, so nothing stays open. `expiresAtHeight` on the response is the
**mempool** entry's expiry.

### Vouches

| Method | Path | Handler | Description |
|--------|------|---------|-------------|
| `POST` | `/vouches` | `castVouch` | Signed UTXO tx (KarmaBox to KarmaBox + VouchBox) → `200 { status: 'pending', txId, expiresAtHeight }` |
| `DELETE` | `/vouches/:targetId` | `initiateUnvouch` | Signed UTXO tx (VouchBox to none) → `200 { status: 'pending', txId, expiresAtHeight, karmaReturnsAtBlock }` — the escrow's `releaseAtBlock`, relayed; 400 where `:targetId` is not the target of the VouchBox the transaction spends |
| `GET` | `/vouches?target=X&limit=50&after=<boxId>` | `getVouchesForTargetPage` | `{ vouches: [{ voucherId, voucherName, targetId, targetName }], count, next }` — one page of the identity's vouchers, each name the holder's username as typed or `null` (→ Usernames → "A list row carries its names"), ascending box id, strictly after `after`; `count` over the whole set, `next` the key to continue from (HTTP API → "Every list a view returns is a page") |
| `GET` | `/vouches?voucher=X&limit=50&after=<boxId>` | `getVouchesForVoucherPage` | `{ vouches: [{ boxId, value, voucherId, voucherName, targetId, targetName, createdAtBlock }], count, next }` — one page of the identity's live vouches, the names as on the target arm, ascending box id strictly after `after`; `count` over the whole set, `next` the key to continue from. The one arm carrying `boxId`: the unvouch builder names the box it spends |
| `GET` | `/vouches?voucher=X&cooldowns=1&limit=50&after=<boxId>` | `getVouchEscrowsForPage` | `{ cooldowns: [{ boxId, value, releaseAtBlock }], count, next }` — one page of the identity's unspent escrows, ascending box id strictly after `after` |

**Members vouch, without a cap.** `castVouch` refuses with a named `400`, ahead of the engine and
changing no verdict: a voucher who is not a member (`ARCHITECTURE → Membership`); a target that
holds no `IdentityRecord`; a self-vouch; a live vouch for the same `(voucher, target)` pair in
the UTXO set. Admission refuses, in the same `400`, a cast whose pair a pending entry already
carries (`hasPendingVouch(voucherId, targetId)`, the pair-scoped mirror — `MEMPOOL_INTERFACE →
Correctness gates`). Each is a consensus rule of the cast arm (→ Vouch transition rules); the
escrow gate — no cast while an unspent escrow names the voucher — is also the arm's, mirrored
here the same way. There is no one-vouch-at-a-time rule and no voucher-scoped pending check: a
member holds as many live vouches as they have karma to stake.

> ✅ **A client builds and signs both transactions.** `@dagsocial/web`'s `buildVouch` and
> `buildUnvouch` construct them, its wallet signs, and both handlers POST `{ tx }`. Unvouch resolves
> the VouchBox id from `GET /vouches?voucher=` — the only arm carrying `boxId` — **at the press**,
> since a box can be spent between opening a window and pressing the word (`WEB_INTERFACE → The wallet`).

**The JSON edge:** `jsonToTx`'s `BINARY_BOX_FIELDS` names `voucherId` and `targetId`, so a vouch
transaction crosses HTTP JSON with both as bytes. A field missing from that set makes its box
inexpressible over JSON: it arrives as a hex string, which the output shape refuses at the edge
(→ HTTP API → "A write request's transaction is checked whole before anything reads it"). Route tests drive
cast and unvouch through the JSON edge. `GET /vouches?voucher=X` carries a `boxId` per entry, which the
unvouch builder names as the VouchBox it spends.

**Route error policy:** services signal intentional, client-safe
rejections with a typed client-error class; route handlers return its message
with the mapped status (400/404/409). Any other thrown error returns a
**generic** body (`{ error: "Internal error" }`, 500) and is logged
server-side with full detail — `err.message` from unexpected errors never
reaches a response. `MempoolFullError` maps to 503 with a generic
"mempool full" body. Applies to all tx-submitting routes (posts, likes,
invites, vouches, credits, withdraw).

### Withdrawal

| Method | Path | Request | Response | Errors |
|--------|------|---------|----------|--------|
| `POST` | `/posts/:id/withdraw` | `{ tx }` — a withdrawal transaction, JSON-encoded like every other route's (`jsonToTx`) | `{ status: "submitted", txId: hex, postId: hex, expiresAtHeight }` (201) | 400 if the payload is absent or names a post other than `:id`, the post is unconfirmed or confirmed at or above the block the withdrawal is judged for (`tip + 1` at admission, → validateTx), the signer is not its author, the post is already withdrawn, or `validateTx` refuses it; 404 if the post is unknown; 409 `A withdrawal of this post is already pending`, and on a pending-spend conflict; 503 if the pool is full |

**Withdraw flow:**

1. The client builds a **withdrawal transaction** — a karma self-transfer carrying a
   `PostWithdrawCommit` (→ Withdrawal transactions) — and signs its `txId`. There is no separate
   signature: the transaction's own covers the payload.
2. ⛔ **The route answers `submitted`, never `withdrawn` and never `deleted`.** It reports that the
   transaction entered the pool, which is what happened; the outcome it does **not** promise is that
   a block carries it.
3. After the edge (→ HTTP API → "A write request's transaction is checked whole before anything reads it"), the route
   holds the payload's `postId` to `:id`, asks the pool for the transaction's id
   (→ Service Layer Architecture → "A transaction the pool already holds is answered as held") and runs the
   withdrawal-specific checks — the post known, a 404 where it is not; confirmed in an **earlier** block, read from
   `block_topology`; the signer its consensus-recorded author; the row not already withdrawn — then admission
   (→ Service Layer Architecture → "One function admits"), then `net.broadcastTx`. **The same order every sibling route
   uses**, and the broadcast is what makes a withdrawal submitted to a non-mining node reach consensus.
   > ⚠ **The maturity bind reads topology, not the DAG.** A pending post has a `dag_posts` row and no
   > topology row, so a DAG-based read would admit a withdrawal that consensus must reject.
4. At block application (→ The withdrawal phase): the transaction's own validation has already bound
   authorship (`inputKarma.owner` against the post's topology author) and covered the payload by
   signature. What remains is the **maturity bind** and the row emptied — its content captured into
   the block's journal first (Block Journal → `withdrawnPosts`), so a reverted withdrawal restores it
   exactly; below the reorg horizon (`maxReorgDepth`, TYPES_INTERFACE → Chain reorganisation) the
   journal is dropped and the node holds no byte of the content anywhere (ARCHITECTURE → Withdrawal).

### UTXO queries

| Method | Path | Response | Errors |
|--------|------|----------|--------|
| `GET` | `/karma/:userId?limit=50&after=<value>:<boxId>&pending=1` | `{ userId: hex, total, effective, boxes: [{ boxId, value, income? }], boxCount, next, lastActivityBlock, lastDecayBlock, lifetimeLikesReceived, memberSinceBlock, memberBar, memberVouches, memberLikes, invitesUsed, invitedAtBlock, member, invitesAvailable, height }` — a box carries `income: true` when it is the owner's income box and no such key when it is their own (`TYPES_INTERFACE → KarmaBox`); `total` the face sum over every unspent karma box, own and income (`getKarmaTotal`, the view's `SUM` over the set `getKarmaValue` sums), `effective` that sum after virtual decay (`effectiveKarma`, the call every karma-sufficiency check on the node makes), `boxes` one page in `value DESC, id` strictly after `after`, `boxCount` over the whole set, `next` the key to continue from; under `pending=1` the five range over the pending view (→ "`pending=1` answers the pending view, as admission spends from it"). **An identity with no unspent karma box answers the empty page** — `boxes: []`, `boxCount 0`, `total "0"`, `effective "0"`, `next null`, its clocks, `lifetimeLikesReceived` and `memberLikes` (decimal strings, the record's counters — `"0"` where none) and the membership fields from the record, `height` — an exact spend leaves a live identity holding no box, and a page of zero is a page ("Every list a view returns is a page"). `invitedAtBlock` is the record's invite height as stored, `0` = never invited (→ Identity Records), so a client evaluates `root` exactly as the node does | 400 if `userId` is not 64 chars, a present `limit`/`after` does not parse, or a present `pending` is not `1` |
| `GET` | `/credits/:userId?limit=50&after=<value>:<boxId>&pending=1` | `{ userId: hex, total, boxes: [{ boxId, value, lockedUntilBlock? }], boxCount, next }` — `total` over every unspent credit box (`getCreditValue`), `boxes` one page in `value DESC, id` strictly after `after`, `boxCount` over the whole set, `next` the key to continue from; under `pending=1` the four range over the pending view (→ "`pending=1` answers the pending view, as admission spends from it"); an identity with no unspent credit box answers the empty page — `boxes: []`, `boxCount 0`, `total "0"`, `next null` | 400 if `userId` is not 64 chars, a present `limit`/`after` does not parse, or a present `pending` is not `1` |
| `GET` | `/invites/:userId?limit=50&after=<boxId>` | `{ bonds: [{ id, value, inviterId, inviterName, inviteePublicKey, inviteeName, createdAtBlock }], bondCount, next }` — the inviter's **unspent** bonds, each with its box's `createdAtBlock` (the bond's settle height) and each name the holder's username as typed or `null` (→ Usernames → "A list row carries its names"), one page ascending box id strictly after `after`, `bondCount` over the whole set, `next` the key to continue from; a bond IS the open invite, so a settled one is not listed and there is no second list | 400 if `userId` is not 64 chars or a present `limit`/`after` does not parse; an inviter holding no live bond answers `{ bonds: [], bondCount: 0, next: null }` |

Multi-box UTXO model — an identity can hold any number of credit boxes, and two karma boxes at most: its
own box and its income box (→ Karma transition rules → "An identity holds at most two karma boxes").
`total` is the sum across all boxes, and `boxes` is a page of them, largest first. That is the order
credit selection reads, so a client covering a credit amount takes boxes from the front of the page and
never needs the whole set to know its balance; a karma spend names the own box whatever its place on
the page, and adds the income box only as the client chooses. **`value`, `total` and `effective` are decimal
strings** in the JSON (box values are `bigint`; JSON cannot carry one) — clients parse them with
`BigInt(...)`. Applies to every response carrying a `value`/`total` (`/karma`,
`/credits`, `/status` totals, mining template, etc.). See "Values are BigInt (P0)".

**`/karma/:userId` answers the balance twice, and a client spends against `effective`.** `total`
is the face sum; `effective` is the same sum after virtual decay, computed by the one
`effectiveKarma` every karma-sufficiency check on the node reads (→ Karma decay) — a client that derives it from the clocks holds a second implementation of a
consensus valuation, which is the mirror class. The three plain numbers beside them —
`lastActivityBlock` and `lastDecayBlock`, the owner's identity-record clocks (`0` where no record
exists), and `height`, the chain height at the time of the response — are that valuation's inputs,
served so a client can show when the next period falls. Of `effective`, a post may spend all and
any other spend what stands above `KARMA_MINIMUM` (→ Karma transition rules); without `pending=1` the
pool's pending spends are not in the number.

**`pending=1` answers the pending view, as admission spends from it.** On either route, `boxes`,
`boxCount`, `next` and `total` then range over the owner's boxes of the route's kind as
`getBoxWithPending` sees them (`MEMPOOL_INTERFACE → getBoxWithPending`): the confirmed boxes no pooled
transaction spends, and the outputs of that kind pooled transactions create to the owner that no pooled
transaction spends — in the same order, paged the same way, a pooled output under the id block application
will give it. A pooled karma output carries no `income` mark (→ Karma transition rules → "No karma
output carries the mark") and a pooled credit output no `lockedUntilBlock`. On `/karma`, `effective` is the
`remaining` admission judges a spend against at `tip + 1` — `held` less `owed`, each read as admission reads it
(→ Karma transition rules → "Engine inputs the rule needs"; → "A karma spend is covered by effective karma, over
the block's body as a whole"), `"0"` where `owed` exceeds `held` — and every other field reads as without the
flag. **The view is the answering node's pool, and its word**: no proof covers a pooled box
(→ The block proof), and another node's pool can differ until gossip carries an entry to it. A client that
spends more than once a block chains its spends on this view instead of modelling the pool itself; the
faucet builds on nothing else (→ Faucet).

**`/karma/:userId` answers standing, and the client evaluates nothing.** `memberSinceBlock`,
`memberBar`, `memberVouches` and `invitesUsed` are the record's plain numbers, `memberLikes` its
second counter as a decimal string (`0` and `"0"` where no record exists); `member` is the derived
predicate `memberSinceBlock > 0 ∧ memberVouches ≥ memberBar` evaluated by the node (`ARCHITECTURE
→ Membership`), and `invitesAvailable` is `⌊memberVouches / D(N)⌋ − invitesUsed` for a member, clamped at `0`
(a bar that rose after invites were spent can put the difference below zero), `0` for a resident —
a lapsed member included — and **`null` for a root** — a genesis-seeded record, never an invitee
(`ARCHITECTURE → Roots`) — unbounded, not zero; a root's invitee is a member with a budget and reads
a number. A client deriving either from the
five fields holds a second implementation of a consensus predicate, the mirror class.

### Credits

| Method | Path | Request | Response | Errors |
|--------|------|---------|----------|--------|
| `POST` | `/credits/transfer` | `{ tx: UtxoTransaction }` — client-built, client-signed; every output a credit box or a fee box — the outputs a credit spend may create (→ Legal box transitions) | `{ status: "pending", txId, expiresAtHeight }` | 400 on an output of another type, an invalid tx or signature; 402 when its fee is below this node's floor (`MEMPOOL_INTERFACE → Fee floor`) |

**A credit transfer is a transaction, and it settles when it is mined.** The client builds and signs it; the node reads
it through the edge (→ HTTP API → "A write request's transaction is checked whole before anything reads it") and admits
it (→ Service Layer Architecture → "One function admits"), its outputs held to credit and fee boxes among the service's
own checks, and relays it with `net.broadcastTx` — the path every write takes. Credits move at block application on
every node, not when the HTTP call returns. **A fee box is how a transfer bids** (`MEMPOOL_INTERFACE → Fee floor`), so a
floor above zero prices a transfer and refuses none outright.

**The node never builds a transfer.** A transaction built and applied by the node itself enters no block and no
journal and never reaches the tree, so the node's box table parts from its peers' with nothing to show it until a
rebuild fails its `stateRoot` check; and a builder of the node's own would be a second implementation of the client's
construction, which has to agree with it byte for byte for the signature to verify. The client's signed transaction is
the only one.

### Usernames

A username is a soulbound `UsernameBox` with one free claim per identity (`ARCHITECTURE → Usernames`;
the arms → Username transition rules). The two writes take a client-built, client-signed transaction
like every other route's.

| Method | Path | Request | Response | Errors |
|--------|------|---------|----------|--------|
| `POST` | `/usernames` | `{ tx: UtxoTransaction }` — a claim: karma in, karma change and one `username` box out | `{ status: "pending", txId, expiresAtHeight, name }` — `name` as typed (200) | 400 with the refusal named — `name invalid`, `name taken`, `identity holds a name`, or `validateTx`'s reason; 409 while a pending claim carries the same canonical name or the same claimant (`hasPendingClaim`, `hasPendingClaimBy`), or on a pending-spend conflict; 503 pool full |
| `POST` | `/usernames/:name/burn` | `{ tx: UtxoTransaction }` — a burn of `:name` | `{ status: "pending", txId, expiresAtHeight }` (200) | 400 if the transaction does not consume `:name`'s box, the signer is not its holder, the price box is absent or wrong, or `validateTx` refuses; 404 if `:name` is not held; 409 pending-spend conflict; 503 |
| `GET` | `/usernames/:name` | `:name` with or without a leading `@`, matched on its canonical form | `{ name, owner, boxId, claimedAtBlock }` — `name` as typed | 400 if `:name` is not a well-formed name; 404 if not held |
| `GET` | `/usernames?owner=<identity>` | `owner` a key or an `@handle` (→ Identity parameters) | the same shape | 400; 404 if the identity holds no name |

The refusals a claim can meet are consensus rules of the claim arm, mirrored here for a legible 400 as
the invite and vouch routes mirror theirs; the 409s are the pool's gates. `/status` carries `usernameCount`
(→ Status).

**A list row carries its names.** Every list row the HTTP API serves that carries an identity carries that
identity's username beside it, as typed, or `null` where it holds none — `authorName` beside `author` on every
`PostJson` and `WithdrawnJson` (→ Posts), `voucherName` and `targetName` on both vouch arms (→ Vouches),
`inviterName` and `inviteeName` on the bond rows (→ UTXO queries) — filled by **one keyed read per distinct
identity per response**, through the one name-fill implementation the feed service and the routers share. The
rule is by the row's shape, not by what a client renders: a name that names the request's own subject on every
row of a page (`targetName` on the target arm, `inviterName` on the bonds) is carried for one read. Not a list
row, and not covered: the `userId` a `/karma` or `/credits` answer echoes, the `owner` of a `/usernames` answer,
the cooldowns arm (no identity).

### Backers

A stake is a `BackerStakeBox` seeded at genesis from the network's backer table (`ARCHITECTURE → The backer
pool`; the arm → Backer transition rules). The write takes a client-built, client-signed transaction like
every other route's.

| Method | Path | Request | Response | Errors |
|--------|------|---------|----------|--------|
| `GET` | `/backers` | — | `{ supply, staked, accrual, unreleased, accrualEndsAtBlock }` — the profile's `backerSupply`, the pool box's `staked`, `accrual` and `value` as decimal strings, and `creditFixedRateBlocks` as a plain number | 404 `no backer pool` on a network whose table is empty |
| `GET` | `/backers/:userId` | `:userId` a key or an `@handle` (→ Identity parameters) | `{ owner, boxId, weight, accrued }` — the identity's live stake; `accrued = ⌊weight × accrual / supply⌋` against the current pool box, a decimal string | 404 `no backer pool` on a network whose table is empty, ahead of the parameter; else 400 malformed; 404 `unknown handle`; 404 `no stake` |
| `POST` | `/backers/unstake` | `{ tx: UtxoTransaction }` — one stake in, the marker and at most one successor out | `{ status: "pending", txId, expiresAtHeight }` (200) | 400 with the refusal named — `unstake outputs must be one backer_unstake marker and at most one backer_stake successor` for a transaction of any other shape, `unstake weight not conserved`, `unstake below minimum`, `unstake marker names another owner`, `stake successor names another owner`, or `validateTx`'s reason; 409 pending-spend conflict; 503 pool full |

`/status` carries nothing of the pool; a client reads `/backers`. The refusals mirror the arm's rules for a
legible 400, as the username routes mirror theirs.

#### Identity parameters

**A parameter typed *identity* is a 64-hex public key or an `@handle`.** A handle — `@` followed by a
well-formed name — resolves through the name record at request time, on its canonical form, to the
holder's key; an unknown handle answers **404 `unknown handle`**, and a value that is neither — a key in uppercase
among them (→ HTTP API → "Hex is lowercase") — answers 400 as a malformed key does. The identity-typed parameters
are `author` and `viewer` on `GET /posts`,
`GET /posts/:id` and `GET /posts/:id/thread`; `target` and `voucher` on `GET /vouches`; `:userId` on
`GET /karma/:userId`, `GET /credits/:userId`, `GET /invites/:userId` and `GET /backers/:userId`; `miner` on
`GET /mining/template`; and `owner` on `GET /usernames`. **A signed transaction carries keys, never
handles**: a client resolves a handle here before it builds, and shows the key it resolved to. A name
that changes holder between that resolution and the transaction's confirmation pays the old holder,
which every name system accepts (`ARCHITECTURE → Usernames`).

### Blocks

| Method | Path | Response | Errors |
|--------|------|----------|--------|
| `GET` | `/blocks/:height` | OrderingBlock object (JSON with hex fields) | 400 unless `:height` is a non-negative safe integer written in decimal digits alone, 404 |
| `GET` | `/blocks/current` | `{ height, hash }` — **`hash` is nullable** | — |
| `GET` | `/blocks/:height/proof` | the block's AVL+ proof, raw bytes, `application/octet-stream` (→ The block proof) | 400 unless `:height` is a non-negative safe integer written in decimal digits alone; 404 for a height whose proof this node does not hold |

The `header` object in `/blocks/:height`'s response carries all eleven header fields, `interlinkRoot` and
`adProofsRoot` included (`TYPES_INTERFACE` → Layout — Block) — the field a client that recomputes the interlink
vector from served headers checks.

**`hash` is `string | null`.** It is `blockHash` of the stored tip
header, and that function returns `null` for a header outside the encodable domain
(`VALIDATION_INTERFACE` → `blockHash`). A stored tip cannot be outside it — every header in the
store passed `verifyOrderingBlockStructure` at apply, whose header checks *are*
`verifyHeaderFieldDomains` — so `null` here means the node's own chain state is corrupt.

It is exposed rather than suppressed deliberately. The alternatives were a 500, which conflates
"corrupt state" with "request failed", and a fabricated placeholder hash, which is the class of
lie this whole bundle exists to remove. A client seeing `null` learns something true.

### Faucet

**The node serves no faucet, and holds no key it could sign one with.** `POST /faucet` and
`POST /credits/faucet` do not exist; both answer 404 on every network.

⚠ **A client's faucet call therefore goes to a proxy, not to the node.** The web client posts to
`<faucet>/karma` under its configured faucet base — on notis.fun `/testnet/faucet/`, which the
deployment maps to the faucet service's own port (`WEB_INTERFACE → The faucet step`); the node's own
origin has nothing to answer it with. **The service sends no CORS header**, so a client reaches it from
the origin it is served beside: its rate limit is keyed on the caller's address, and a page on another
origin could spend each visitor's allowance on a key of its choosing (→ Cross-origin requests).

**The service's edge, for any client that calls it.** `POST <faucet>/karma { pubkey }` answers
`202 { txId, status: "pending", expiresAtHeight }` once the invite is in the node's pool —
`expiresAtHeight` the node's own mempool expiry for that invite (→ Invites), relayed so a client can
bound its wait rather than guess a bound. `POST <faucet>/credits { pubkey }` answers
`202 { txId, status, expiresAtHeight, boxId }` and repeats — `expiresAtHeight` the node's expiry for the
transfer, relayed from `POST /credits/transfer`'s answer (→ Credits) for the reason the invite's is, and
`boxId` the granted `credit` box's id, `computeCandidateBoxId` over the payment output at index 0
(`TYPES_INTERFACE → BoxId`), so a client can recognise the grant among boxes the key already holds.
**Every other answer is the service's own or the node's, never one dressed as the other.** `400 { error }`
names a malformed body or key, or the faucet's own key; **a refusal of the node's is relayed with the
node's status and message** — a key that already holds a record (the once-per-identity rule) its 400, a key
a pooled invite already names its 409 (`MEMPOOL_INTERFACE → Correctness gates`), so a second request for one
key is refused by the node and never by a list the service keeps; `429 { error }` is the service's own rate
limit; `503 { error }` is a drained faucet and nothing else — for an invite, one whose `effective` under
`pending=1`, less the bond, stands below the `KARMA_MINIMUM` an invite leaves standing (→ Karma transition
rules → "Only a post spends the floor"), and for a credit grant, one whose first page of the pending view
cannot cover it; `502 { error }` is a node that failed — a 5xx of the node's, its 503 for a full pool among
them, an answer that is not its route's, a connection that failed — and `504 { error }` a node that did not
answer within `REQUEST_TIMEOUT_MS` (`CONSTANTS → Client reads`); `500 { error }` is a fault of the
service's own.

**The service builds on the node's pending view, one request at a time per endpoint.** A request reads
`/status`, then the faucet identity's listing of the ledger it spends under `pending=1` — `/karma` for an
invite, `/credits` for a grant, its first page at `PAGE_LIMIT_MAX`, largest first (→ UTXO queries) — and builds, signs and
submits; the endpoint's next request waits for that submission's answer, in arrival order. The two
endpoints spend different ledgers and wait for each other in nothing. **The service keeps no record of
its own submissions**: one the node pooled is in the view the next request reads, one the node refused
never entered it, one the node drops leaves it, and a restarted service reads what the node holds. Its
reads of the node's answers are `@dagsocial/node-reads`' — each under its route's cap and
`REQUEST_TIMEOUT_MS`, each field held to its type (`WEB_INTERFACE → Reading a node's answer`). **Its rate
limit is keyed on the caller's address, an IPv6 caller's by its /64** — the smallest prefix a network
routes to one subscriber, so a caller cycling the addresses inside it holds one allowance — and an IPv4
address, or one mapped into IPv6, whole.

**The service's server keeps the public server's headers, deadlines and connection bound** (→ The public server):
`listenFaucet(app, port)` in its `server.ts` sets them and its start listens through it — no `X-Powered-By`,
`X-Content-Type-Options: nosniff` on every answer, a request's headers within `HTTP_HEADERS_TIMEOUT_MS` and the whole
within `HTTP_REQUEST_TIMEOUT_MS`, both read every `HTTP_CHECK_INTERVAL_MS`, a kept connection closed after
`HTTP_KEEP_ALIVE_TIMEOUT_MS`, at most `HTTP_CONNECTIONS_MAX` open, and a body of at most `FAUCET_BODY_MAX_BYTES`
(128 bytes; `{ pubkey }` is 77), one over it a malformed body's `400`, and its body parser reads no encoding —
`inflate: false` — as the node's does (→ "A body the parser refuses is the client's error"). **It has no idle deadline and no answer
budget**: a request waits its turn in its endpoint's line with no byte moving, which an idle deadline would end, and
every answer is under a kilobyte, which a connection takes whole.

A faucet is an **ordinary account** whose secret lives in a service outside the node. Genesis seeds
that account's karma and credit boxes on the networks whose profile names a `faucetPublicKey`;
mainnet's does not, so no faucet identity exists in mainnet state. **Absence of the field is the whole
of the gate** — the seeded boxes reach `genesisStateRoot`, so a node that invents a faucet identity
computes a different root and cannot join the network. The gate is chain-committed rather than read
from configuration, which is what distinguishes it from the allow-list it replaced.

**The two assets reach a newcomer by different routes, and the difference is a property of the
assets.** Credits are tradeable, so the service sends them by an ordinary owner-signed transfer and no
rule is involved. Karma is non-transferable, so it cannot be sent at all: the service **invites**, and
the block's settlement grants the invitee out of the supply pool. There is no karma transfer to
perform, and no exemption that would make one legal.

⛔ **A user transaction may never name the karma pool.** The settlement is the pool's only spender and
it spends once per block, from state fixed before the body applies — a second spender names a box the
settlement already consumed, and the loser is permanently invalid rather than deferred. **A faucet
transaction drawing on the pool directly is unbuildable, whatever authorises it.** That is why the
faucet is a client of the invite grant rather than a transition of its own.

⛔ **No privileged key is representable.** `getSystemKeypair`, `signWithSystemKey`,
`initSystemKeypair`, the `system_keypair` row and `isSystemBox` are gone, along with the same-owner
karma exemption `isSystemBox` gated. No consensus rule resolves against a configured key.

**The faucet identity is a root** (`ARCHITECTURE → Roots`): its record is seeded with
`memberBar = 0` and `invitedAtBlock = 0`, so it vouches and invites with no budget check and never
lapses — and every key it invites is a member at the grant, for life (→ Bond transition rules),
which is how a chain whose committee is empty admits its first members. The faucet service neither
vouches nor likes, so nothing else could set one: the earned tier begins with its invitees'
invitees.

**Idempotency is consensus state, not a ledger.** An invite may name only a key holding no identity
record, checked in the invite transition — so an identity is granted once, ever, from state that is in
the AVL root and reads the same way on every node. The `faucet_grants` table is gone: a node-local row
cannot decide a validity question identically across a network, which is the property that made the
grant ledger unusable as a consensus input.

### Mining

| Method | Path | Request | Response | Errors |
|--------|------|---------|----------|--------|
| `GET` | `/mining/template` | `?miner=<identity>` optional payout override — a key or an `@handle` (→ Identity parameters) | Template (nested header + body sections + `powPreimage`) — see `MINING_INTERFACE.md` | 400, 401, 404 |
| `POST` | `/mining/submit` | `{ powNonce: number, height: number }` | `{ blockHash, height }` (201) | 400, 401, 422 |

Mounted **only** when `NODE_ROLE=miner`. A miner node is by definition one
that serves templates — the node holds no solver of its own. That role requires
a configured non-empty `MINING_SECRET` — startup fails otherwise; there is no
unauthenticated passthrough. Every request needs
`Authorization: Bearer <MINING_SECRET>` (constant-time comparison), and the
`?miner=` coinbase payout override sits behind that auth. Full
endpoint semantics in `MINING_INTERFACE.md`.
### Nipopow

| Method | Path | Response | Errors |
|--------|------|----------|--------|
| `GET` | `/nipopow/proof/:m/:k` | `{ proof: hex }` — `encodeNipopowProof` bytes (`NIPOPOW_INTERFACE` → NipopowProof) | 400 unless `:m` and `:k` parse as integers in `[1, MAX_NIPOPOW_PARAM]`; 404 `{ error: 'chain too short' }` while the chain height is below `m + k` |

Unauthenticated, on every role. The bytes are the proof's positional encoding, hex in JSON like
every byte-valued field. The by-header variant (`/:m/:k/:headerId`, proving a named header is in
the chain) is not served. The prover behind it is `Nipopow prover` below.

### Status

| Method | Path | Response |
|--------|------|----------|
| `GET` | `/status` | `{ networkType, blockHeight, protocolVersion, postCount, pendingPosts, usernameCount, totalKarma, liquidKarma, totalCredits, inviteProbationBlocks, vouchCooldownBlocks, inviteBondMin, inviteBondMax, membership: { memberCount, memberBar, memberLikesBar } }` |

> ⚠ **`totalKarma` is karma in existence; `liquidKarma` is karma its owner can spend now.**
> `totalKarma` sums the karma-bearing types; `liquidKarma` sums `karma` alone. `credit` is the
> other ledger and `genesis_proof` holds no value on either.

> `vouchCooldownBlocks` is served because a client must **reproduce** it: an unvouch outputs a
> `VouchEscrowBox` whose `releaseAtBlock` the engine pins as `vouch.createdAtBlock +
> vouchCooldownBlocks` ("Vouch transition rules"). `inviteProbationBlocks` is the probation window
> the settlement dates from `IdentityRecord.invitedAtBlock` ("Bond transition rules"). Both are
> per-network values, plain numbers, served rather than held as client constants. `inviteBondMin`
> and `inviteBondMax` are served for the same reason — the range the invite-create arm admits a bond
> in (→ Legal box transitions) is per-network, so a client building an invite reads the floor here
> rather than holding one network's constant — as decimal strings, being `bigint` amounts.
>

> `membership` is the network record read once: `memberCount` is `N`, `memberBar` is `D(N)` and
> `memberLikesBar` is `Y(N)` (`ARCHITECTURE → Membership`) — the bar a newcomer faces and the
> divisor of every member's invite budget, served so a client shows them rather than reproducing
> `icbrt` and the profile's multiplier.
>

**Every figure but `pendingPosts` is read once per applied tip.** `postCount`, `usernameCount`, `totalKarma`,
`liquidKarma` and `totalCredits` are aggregates — a count of every confirmed post and every name, a sum over every
unspent box of a type — and only a block's apply or revert moves them. The node computes them at the first `/status`
after the applied tip moves, keyed by the tip's height and its hash — an empty chain's by its height 0 alone — and
answers every later request at that tip from what it computed; `pendingPosts` is read on each request, over
`dag_posts (status) WHERE status = 'pending'`, which the pool's cap bounds. The three sums measured 51 ms a read at 500 000 boxes half spent (2026-10-21), and no index answers a sum
over a whole type for less: the read is the type's every box.

#### Three karma sets, and none derives from another

**Each is a different question, and a box type may answer them differently:**

| Set | Answers | Read by |
|---|---|---|
| the **transition** set | may a karma spend create this box type? | `utxo-engine.ts`'s karma transition arm |
| the **supply** set | does this box type's value count as karma that **exists**? | `getTotalKarma` |
| the **conservation** set | does this box type participate in the total that **never changes**? | `conservation-axiom.test.ts`'s classification, which asserts the axiom's sum over an applied chain (ARCHITECTURE → The conservation axiom) |

⛔ **`karma_pool` IS THE FIRST TYPE WHOSE ANSWERS DIFFER, AND IT IS WHY THE THIRD SET EXISTS.**
Transition **no**, supply **no**, conservation **yes**. Every earlier case had the answers coincide,
so a single shared list happened to be right; here it would be **actively wrong**.

⛔ **THE CONSERVATION TOTAL IS `circulating + pool`, AND IT IS A DIFFERENT SUM FROM `getTotalKarma`.**
Measured, not reasoned: a like burn given a correct pool sink — consume `karma(40)`, insert
`karma(39)`, consume `pool(P)`, insert `pool(P+1)` — still moves the circulating accrual by `−1`,
because the pool is deliberately outside the supply set. ⚠ **So "the circulating delta is zero at
every commit" is NOT the axiom's check** — it is true only while nothing can name the pool, and it
stops being true the moment anything legitimately does. **Do not use the supply accrual to assert
conservation.**

⛔ **NO SET MAY BE DEFINED AS ANOTHER, OR DERIVED FROM IT.** Two types already answer the three
questions differently — `karma_pool` (transition **no** · supply **no** · conservation **yes**) and
`vouch_escrow` (**no** · **yes** · **yes**: it is created by spending a `VouchBox`, never a karma
box) — and where two sets do share a member they share it **for different reasons**. A shared
constant would encode the overlap as though it were a rule.

⛔ **A KARMA-BEARING TYPE CAN BELONG TO NEITHER SET, AND `karma_pool` IS ONE.** The karma supply
pool holds the karma not in circulation and is spent **only by the block's settlement
transaction** — it never reaches `validateTx`. So it joins `genesis_proof`, `emission` and
`treasury` in being **barred from both transaction positions**, which puts it outside the
transition set; and its value must **never** reach `totalKarma`, which reports circulation and
would otherwise overstate it by the entire uncirculated supply — that puts it outside the supply
set.

⚠ **`backer_stake`, `backer_unstake` and `backer_pool` answer no three times** (`TYPES_INTERFACE →
BackerPoolBox`): none is karma, none is created by a karma spend, and none is in the total that never
changes — the pool box holds credits. Every verdict table carries their rows all the same.

⚠ **Membership is therefore three-way, not two.** "Which list?" is the wrong question to ask of a
new box type. The right one is asked three times, independently: *may a karma spend create it?*,
*does its value count as karma that exists?* and *does it belong to the total that never changes?*
— and **every answer may be no.** That is exactly what a single shared list could not express.

⛔ **EACH SET IS A TOTAL VERDICT TABLE, NEVER A BARE LIST.** A set is stated as
`Record<AnyBox['boxType'], boolean>` — one row per box type, every row written by hand — and the
array its readers consume (the karma arm's allow-list, `getTotalKarma`'s `IN` list) is **derived
from the rows that answer yes**, in declaration order. So a new box type is a **compile error at
every set** until each has been given its verdict, instead of a silent omission: an array of the
union is satisfied by any subset of it and tracks the set only by hand. The tables answer different
questions, so deriving each array from its own table is not a derivation of one set from another.
The general form of the rule — every enumeration over box types, in every package — is
`TYPES_INTERFACE → What a new box type costs`.

✅ **The credit ledger already works this way, and it is the precedent.** The credit transition arm
names its allowed outputs **inline** (`credit` or `fee`), and `getTotalCredits` keys on `credit`
independently. Neither reads the other, so `emission` and `treasury` are not *excluded* from the
credit supply — they were never in it. `getTotalCredits`'s own comment states the discipline:
*"Keyed on `credit` by name rather than by excluding them, so a later credit-bearing box type is a
deliberate addition here."* **An allow-list per question, never one list per ledger.**

⚠ **A fixture assertion pins the supply set and must say so.** `blocks.test.ts` asserts that the box
types it seeds equal the karma family; keyed on the transition set it turns red when a
transition-only type is added and invites the wrong repair — adding a fixture, which is exactly the
defect. **It belongs to the supply set.**

> ✅ **RESOLVED — `inviteProbationBlocks` is served. Verified 2026-08-11.** This read
> `AHEAD OF CODE` until Phase 9. The node resolves it from the network profile in
> `node/src/config.ts`, wires it into the blocks router from `node/src/server.ts`, and serves it
> on `GET /status` (`node/src/routes/blocks.ts`). **No client reads it today** — the demo UI,
> `tools/e2e` and `tools/faucet` hold neither a reader nor a probation constant; the node's own
> reader is `block-creator`'s `getBondsSettlingAt`, which dates a settling bond's `invitedAt` as
> `height − inviteProbationBlocks`, and no engine check compares it (`checkTransitions` is
> height-free). Confirmed against the running node as well — `notis.fun/testnet/api/status`
> returns `inviteProbationBlocks`. A plain `number`, not a decimal string: unlike `totalKarma` /
> `totalCredits` it is not a `bigint` server-side.
>
> **Why a per-network value has to be served rather than known.** ⚠ **The instance below is
> historical and its mechanism is gone** — there are no bond commits, and a bond carries no
> probation window for a client to reproduce. It is kept because the RULE it illustrates is live
> and the field is still served: the probation length now dates a bond's settlement through
> `IdentityRecord.invitedAtBlock`, so a client that wants to *display* when a bond settles still
> has to learn it from the node.
>
> The original instance: the UI built bond commits, `utxo-engine` required the window to equal
> `config.inviteProbationBlocks` **exactly**, and the UI hardcoded `1000`. That agreed on every
> network only while the node also read the constant — once the node resolved the field from the
> network profile, a devnet node wanted `10` and every devnet bond commit was rejected.
>
> The general rule this instance is an example of: **a per-network consensus value the client must
> reproduce is served by the node, never held as a client constant.** A client constant is a second
> source for a value `NETWORK_TYPE` is
> supposed to select alone, and it fails silently — the UI has no way to learn it guessed wrong,
> because the rejection arrives as a generic invalid-transition error. A client that comes to read
> it takes the served value with a default in the safe-failure direction, as the UI's existing
> `networkType || 'mainnet'` does.

> ✅ **`networkMode` → `networkType` landed in P2-A phase 4**, in the same commit as the demo
> UI change because renaming a response field is a breaking API change. `totalKarma` and
> `totalCredits` are **decimal strings**, not numbers — they are `bigint` server-side and
> JSON has no such type.
>
> ✅ **`identityCount` is gone, 2026-08-07.** The demo UI used to render `s.identityCount` in
> its status bar — a field this endpoint has never emitted — so a live node showed
> "Identities: **undefined**". Its only producer was `src/routes/status.ts`, a router that was
> **exported and never mounted**, querying three tables that do not exist (`blocks`, `posts`,
> `identities`). Both the UI row and that file were deleted. `/status` did **not** gain the
> field: there is no identity table by design. The residue came from an abandoned design in
> which the node generated keypairs server-side, which is also why the dead router expected an
> `identities` table.

### Mesh identity

| Method | Path | Response | Errors |
|--------|------|----------|--------|
| `GET` | `/mesh/identity` | `{ notisId, peerId, multiaddrs, localAddrs }` — the node's mesh identity, the identity line's four fields in its order | 404 `{ error }` on a node that runs no mesh, or before its mesh has started |

**A mesh node answers its identity.** `GET /mesh/identity` answers what the node prints as its identity line — its key
in the Notis spelling and as a peer id, the addresses it announces, and, for a `private` node, its local WebRTC-direct
addresses with their certificate hash and `/p2p/` id (→ Configuration → "A mesh node prints its identity line") — read
from `net` at the request, so an address that changed answers changed. An operator reads the node's identity without
its journal; a client on the node's local network finds a private node by it (`MESH_INTERFACE → Discovery → "A node
the access point answers"`). It is the node's data, as every route's answer is; over the mesh endpoint it answers as
every `GET` does (`MESH_INTERFACE → The node endpoint`).

### Link previews

| Method | Path | Response |
|--------|------|----------|
| `GET` | `/shell/:id` | **The web client's shell with the post's preview tags injected** — the file at `WEB_SHELL_PATH` (→ Configuration), read on every request so a new bundle needs no restart, answered with `<title>`, `og:title`, `description`, `og:description`, `og:type` article, `og:site_name` Notis and `twitter:card` summary injected before `</head>`, every value HTML-escaped (`& < > "`) and spliced in as it stands — the title and the tags are put in place by position, so no character of a value is read as a replacement pattern (`$&`, `` $` ``, `$'`, `$$`); **no `og:url`**: a scraper takes the page's own, as on the root (`WEB_INTERFACE → The client is served from the node's own origin`), and the node reads no forwarding header — no `X-Forwarded-*`, no `X-Original-URI` — so nothing a client sends reaches the tags but the post id in the path, and the client's public path stays the host's. 404 plain when no shell is configured; 500 when the file cannot be read; 400 when `:id` is not 64 lowercase hex; **404 with the untagged shell** for an id the node has never heard of, so the client boots and says what it found and a crawler finds nothing to preview; 200 tagged for a live post with content, untagged for one whose content is not on this node yet, tagged as withdrawn (`withdrawn · Notis`, *withdrawn by its author*) for a withdrawn post. The node reads no client convention: the description is the content's first 200 characters as they are, cut at a word with `...`, whitespace collapsed; the title `@name · Notis` when the author holds a name (→ Usernames), else the author's first 16 hex characters and `…`, then ` · Notis` (`WEB_INTERFACE → Links`). **A tagged answer replaces the shell's own preview tags**: before the post's tags go in, every `<meta property="og:…">`, every `<meta name="twitter:…">` and the `<meta name="description">` the shell carries are removed, so the page holds exactly one of each and the node's values only, and no `og:image` — the shell's site card (`WEB_INTERFACE → The client is served from the node's own origin`) is a page's own only where the answer is the file as it is: the 404 for an unknown id and the 200 for content not yet on this node |

---

## Verifier Contract

`verifyPost(deps, post: Post): { valid: boolean; error?: string }`

Verification order (fail-fast):

0. **Field domains** — `verifyPostFieldDomains`. The precondition, not a
   courtesy: fixed-width writers throw on out-of-domain input, so the domain is
   established before the payload can reach `computeTxId`
1. **Parent refs count** — at most `MAX_PARENT_REFS`
2. **Protocol version** — the commit's equals the era at `tip + 1` (VALIDATION_INTERFACE → Protocol
   Version); the early rejection — the envelope's `verifyTxProtocolVersion` is the consensus check
3. **Karma** — the author's **summed** karma must cover the price: threads (no
   parentRefs) ≥ `POST_PRICE_THREAD`, replies ≥ `POST_PRICE_REPLY`.
   ⚠ An early, friendlier rejection, NOT the enforcement point — the engine's
   post biconditional is what a block re-validates
4. **Parent refs existence** — every referenced id resolves to a stored post, live or withdrawn

There is no challenge, no PoW and no signature check: authorship is the creating
transaction's signature over its `TxId` ("Post transactions"), and a parent
ref's id cannot be recomputed from the parent post — a post id is
provenance-derived, so the store's recorded id is the only statement of it and
existence is what remains checkable here.

---

## UTXO Engine Contract

The UTXO engine manages box lifecycle, transaction validation, and
conservation rules. A karma spend is judged against the owner's **effective**
value, over the block's body as a whole, and only a post spends the last
`KARMA_MINIMUM` of it (→ Karma transition rules; `ARCHITECTURE` → Karma decay);
conservation is checked over face values. The engine is split into three functions:

### validateTx

```
validateTx(deps, tx: UtxoTransaction, txId: TxId, currentBlockHeight: number): UtxoResult
```

**`txId` is `computeTxId(tx)` as the caller computed it, and `validateTx` hashes nothing itself.** Block application
passes the id the block declares, which it has just held to `computeTxId` of the decoded bytes (`CONSENSUS_INTERFACE →
Applying a block`); admission passes the id it computed for the pool's lookup (`MEMPOOL_INTERFACE → "A transaction the
pool holds is answered as held, before anything reads state"`). Step 8's signatures are checked over that id and the
outputs materialize under it — one hash a transaction, read at every use.

**`currentBlockHeight` is the height of the block the transaction is judged for** — at admission
`tip + 1`, the block that would carry it; at block application the block's own height. Every rule keyed
on it (step 3's unlock floor, step 6's creation bound, step 7's era) reads that height, so a transaction
admitted at the tip is judged exactly as the next block judges it.

Full read-only validation. Performs all checks without modifying state. The
step numbers below are the code's own — one numbering, shared by every
citation of a `validateTx` step in this repo:

0. Transaction envelope shape (`checkTxEnvelope`, its own section below) —
   ahead of every other read of `tx`.
1. No duplicate input box IDs
2. All input boxes exist and are unspent
3. Spend timing: no input is spent before the unlock height its type states
   (see "Spend timing" below). Runs ahead of authorization — timing is
   cheaper than signature verification and refuses a transaction that cannot
   succeed either way.
4. All inputs have the same boxType — **except a `username` input riding beside karma inputs, the
   burn's shape and the only mixed-input transition** (→ Username transition rules)
5. Output shape: every output is a non-null object matching the closed
   per-boxType schema — exact key set and every field's runtime type (see
   "Output shape" below). This is the **first step that reads `tx.outputs`**:
   steps 6–9 operate on outputs whose
   structure and field types are already pinned, and may dereference output
   fields freely.
6. No output claims a height the chain has not reached:
   `createdAtBlock <= currentBlockHeight` for every output. **And no output is
   older than the oldest input** — `output.createdAtBlock >= max(input.createdAtBlock)`,
   on every box type (TYPES_INTERFACE → Monotonic creation height).


   ⛔ **The two halves answer different attackers and neither replaces the
   other.** The upper bound stops a box claiming the future, which is the
   creator lying about their own box. The monotonic bound stops a box being
   handed to someone else already aged — a credit output's height is the
   **sender's** choice, not the recipient's, so without it one party can make
   another's box rent-collectible at once. ⚠ **A rule deriving from
   `createdAtBlock` still owes its own check where it needs one tighter than
   this**: the vouch cast window under "Vouch transition rules" is one, and it
   stands beside the monotonic bound rather than being replaced by it.
7. Value conservation: `sum(input values) == sum(output values)` **across the
   transaction as a whole — one total per side, not per box type —
   unconditionally. The exception list is empty.** Every user transaction's
   cost lands in a box the transaction itself outputs: a like's in its
   `LikeAccrualBox`, an unvouch's stake in its `VouchEscrowBox`, a credit fee
   in its `FeeBox` — so the sums balance with no carve-out
   (`ARCHITECTURE → The conservation axiom`: every operation names a source
   and a sink).

   > ⛔ **PER-TYPE EQUALITY WOULD REJECT MOST KARMA TRANSACTIONS.** Value
   > changes **form** inside the karma family: an invite is
   > `karma(K) → karma(K−B) + bond(B)`, which conserves as one
   > total and fails per type. Posting and vouch casting have the same shape.
   > Step 4 constrains the **inputs** to a single value-bearing box type (a `username` input beside
   > them holds `0n`); the outputs
   > deliberately span several, and `checkValueConservation` reduces each side
   > to one `bigint` with no type predicate anywhere in it.

   > **A whole-input fee is expressible, and the encoding is worth knowing.** An
   > output `value` is a **non-negative** `bigint` (step 5's schema, `u64`), so
   > `credit(X) → fee(X)` pays the entire input and conserves. What the transition
   > rules refuse is the zero-**length** output list — a constraint on the output
   > list's shape, not on the fee's size. **The two are independent, and reading the
   > first as bounding the second is wrong.**

   > ⛔ **AN EMPTY EXCEPTION LIST IS WHERE THE LIKE LOSES ITS ARITHMETIC PROTECTION.**
   > While the like's cost was a deficit, an imbalance was **self-announcing** — the
   > conservation check fired on it unconditionally and the only escape was matching
   > the like shape exactly. A balancing marker removes that trigger, so the like's
   > cost is enforced by **shape the validator must be told to look for** rather than
   > by arithmetic it cannot be talked out of. That is why the marker biconditional
   > runs in BOTH directions (step 9's like rules):
   >
   > 1. `likeTarget` present ⟺ exactly one `LikeAccrualBox` output of exactly
   >    `LIKE_KARMA_COST` naming the target post's author;
   > 2. a `LikeAccrualBox` output present ⟺ `likeTarget` present, the marker
   >    naming that target's author.
   >
   > ⚠ **Without (2) the marker is a karma transfer primitive.**
   > `myKarma(K) → myKarma(K−n) + LikeAccrualBox(n, author=Bob)` **balances**, carries no `likeTarget`,
   > and pays Bob at settlement. Karma is non-tradeable (§Karma transition rules' same-owner rule;
   > `ARCHITECTURE` → Invariants), and a marker is by construction a karma-bearing output earmarked
   > for someone else — **the exact shape that rule forbids, arriving as a new exemption.**
   > It would also let karma paid diverge from likes recorded: a marker without a
   > `likeTarget` pays an author with no like-record behind it, and
   > `IdentityRecord.lifetimeLikesReceived` is what settles bonds.

   Karma and credit mint and burn happen only in
   block-application paths (the settlement transaction's outputs, decay),
   never inside a user transaction. The `value` **type** bound (non-negative `bigint` base units
   `< BOX_VALUE_BOUND` — a negative value could otherwise balance the sums while minting
   into a sibling box) is pinned by step 5's schema; conservation owns the
   **sums**. `assertValidBoxValue` remains at the JSON→tx boundary as the
   HTTP-edge early reject of the same rule — an ergonomics twin, not the
   consensus gate. Conservation sums are `bigint` (P0 — see "Values are BigInt")
8. Authorization: the transition's requirement is satisfied (signatures verified
   against tx hash)
9. Legal box transitions (per the transition table below)

Returns `{ valid, error?, computedOutputs?, txId? }`. On success, `computedOutputs`
contains boxes with pre-computed IDs (for use by `applyTx`), and `txId` is the
deterministic transaction ID.

**One implementation, both gates:** admission runs it on every transaction it accepts, and
block application runs it again on every embedded transaction before the block applies.

### Spend timing (`SPEND_TIMING`)

**When a box of this type may be spent — the third table keyed on `boxType`,
beside `AUTHORIZATION` and the output-shape schema.** Each entry either states
the box's unlock height or declares it always spendable. Typed over every
`boxType`, so a new type fails to compile until its timing is stated — the
obligation `AUTHORIZATION` carries for the signer and the schema for output
shape.

⛔ **It is a table, keyed on the type, because the property is *"this type has
an unlock height"* and never *"this field is present"*** — a check keyed on one
field name silently admits a type whose clock lives under another. The entry
with a clock today:

| Type | Unlock height | Absent means |
|---|---|---|
| `credit` | `lockedUntilBlock` | spendable — most credit boxes carry no lock; only the coinbase's do |

Every other type is always spendable *at this gate*: the timed boxes
(`bond`, `karma_price`, `emission`, `treasury`, `karma_pool`, `like_accrual`,
`vouch_escrow`) — and `backer_unstake` and `backer_pool` beside them — are `BLOCK_APPLICATION_ONLY`, so their timing is enforced by no
user transaction being able to name them at all — `vouch_escrow.releaseAtBlock`
is read by the settlement leg that returns it, not by this gate. This table
exists for the types that must be **user-spendable and carry a clock**.

**Checked once per input at `validateTx` step 3**, after liveness (its only
precondition) and before authorization: timing is cheaper than signature
verification and refuses a transaction that cannot succeed either way. The height compared is
`currentBlockHeight` as `validateTx` defines it — the carrying block's — so an input unlocking at `L`
is admitted at tip `L − 1`, the block that will spend it being `L`.

⛔ **A tightening.** A historical block containing a premature spend would be
rejected on resync; testnet and devnet wipe at deploy and mainnet does not
exist, so nothing is stranded — but it is a consensus break, not a refactor.

### Validity ceiling (`ceilingOf`)

**The highest block height at which a transaction can still validate — the dual of `SPEND_TIMING`.**
Spend timing is a floor on height and refuses an input spent too *early*; a validity ceiling is a
ceiling on the same axis and marks a transaction that can no longer be included at all. `null` means
the transaction has no ceiling, which is the ordinary case.

⛔ **A ceiling is DERIVED, never decided.** A node does not choose it; it reads it off the consensus
rules a transaction must already satisfy. Two nodes therefore always agree on it, and an operator
cannot tune it — unlike the fee floor, which is local policy (MEMPOOL_INTERFACE → Fee floor). Both
nonetheless sit **above** the store rather than inside it, for different reasons: the floor because
the store cannot tell a submitter from the reorg caller, the ceiling because the only caller that can
present a past-ceiling transaction is the reorg caller, and it is the only one holding the height to
judge it against.

⛔ **It is NOT a table keyed on `boxType`, and that is a limitation rather than a choice.**
`AUTHORIZATION`, the output-shape schema and `SPEND_TIMING` are all keyed on the input's type and get
a compile-time obligation from it. A ceiling is a property of the *transition*, which has no name in
this codebase — `checkTransitions` discriminates by a `switch` on input type with nested output-shape
arms — and the input's type is a fact about the input *boxes*, which is state. A ceiling must be
readable from the transaction's bytes alone (below), so it cannot key on that. **`ceilingOf` is a
function, and the obligation it cannot get from the type system is carried by a test instead**
(below).

⛔ **A ceiling is a function of the transaction's own bytes and resolves nothing** — the standing the
pool's fee and class metadata already have (MEMPOOL_INTERFACE → Fee floor). A node computes it whether
or not it has ever seen the inputs, which is what lets the pool store it on the row at insert.

The ceilings that exist:

| Transaction, read from its bytes | Ceiling | The rule it mirrors |
|---|---|---|
| A rent collection that outputs a successor | the credit outputs' declared `createdAtBlock` | the successor is created at the collecting height, and at no other |
| A rent collection with no successor | none | a box that cannot cover its charge is taken entire, so no successor is required of it |
| A vouch cast | the vouch output's `createdAtBlock` + `VOUCH_CAST_HEIGHT_WINDOW` | a cast may not lag its carrying block by more than the window |
| Everything else | none | |

⛔ **A ceiling recognises a rent collection by SHAPE, not by the biconditional.** Admission tests
signature-absence alone, and that is sound only because every caller of `admitTx` has already run
`validateTx` — an unsigned transaction that passed authorization *is* a rent collection
(NODE_INTERFACE → Storage rent is a transition requiring no signature). **`ceilingOf` has no such
guarantee**: it runs inside `insertUtxoTx`, which a switch's re-insertion (`reorg`) reaches directly, so it sees
transactions no validation has vouched for. It therefore uses the stronger test the block creator uses
when it splits a body — credit-side *and* unsigned — which reads the outputs and the signature map and
needs nothing else.

**Where it is enforced: the pool reclaims, the reorg caller screens, and consensus does nothing.** No
block is ever rejected for a ceiling — a block carrying a past-ceiling transaction is already refused
by the rule the ceiling mirrors, at `validateTx`. The ceiling exists so an entry that can never be
included stops occupying a slot and stops being reconsidered on every build
(MEMPOOL_INTERFACE → Validity ceiling).

⛔ **Only re-insertion after a reorg can present a past-ceiling transaction.** Every submission path
runs `validateTx` before admission, so a stale vouch dies at its window check and a rent collection at
the rent refusal (MEMPOOL_INTERFACE → Storage rent is refused at admission). A switch alone
returns transactions to the pool without validating them, which is why the screen belongs there and
nowhere else.

**Re-insertion screens the ceiling and not the floor.** A reverted transaction whose input is immature
or locked at the new tip (`validateTx` step 3 — the spend-timing floor) is re-inserted all the same and
sits in the pool until the screen of a body carrying it evicts it: one rejected speculation and one screen per
reorg over such entries (`MINING_INTERFACE → Template and submit`, the rejected-body loop's bound), no fork, no
stall. A reorg onto a shorter, heavier branch lowers the tip by up to `maxReorgDepth` blocks, so the case is ordinary,
and it is bounded rather than screened.

⚠ **A new height cap owes a ceiling arm.** Any rule inside `checkTransitions` that bounds
`currentBlockHeight` from above makes some transaction permanently unincludable once the chain passes
it, and a rule that does so without a matching arm leaves those entries in the pool until expiry.
Because the type system cannot demand this, **a test enumerates every `currentBlockHeight` comparison
in `checkTransitions` against an inventory declared beside it**, and a new comparison fails that test
until its author records whether it caps height.

⚠ **Two ceilings are known and both were found by hand**, one of them only because storage rent
landed. The test is what makes the third one fail loudly instead of surfacing as a pool that quietly
carries dead rows.


### Genesis proof boxes are never in a transaction

**A `genesis_proof` box may never appear as a transaction input or an output.**
It is written by genesis seeding and readable forever. Without the output half,
any user sprays unbounded opaque blobs into the UTXO set through an ordinary
transaction; without the input half, the one box that defines a network can be
spent away.

**The rule has two halves and they cannot share a home.**

| Half | Home | Keyed on | Why it can only go there |
|---|---|---|---|
| not an **output** | `validation` (relay gate), and node's twin in `checkOutputShape` | `boxType` | A candidate output is a whole box, so typing it needs no state. Every other field is attacker-supplied and unchecked until after the type is known, so the type is the only trustworthy property at this site. |
| not an **input** | `node`, in the authorization rules | the **transition** | `tx.inputs` are box **id strings**; typing one requires the UTXO set. An input box always comes out of the store, so its type is known by construction. A type is barred from inputs by **no transition admitting it**, which is an absence rather than a rejecting arm. |

✅ **A type barred from inputs needs no edit to be barred.** `genesis_proof`, `emission` and
`treasury` are unspendable because nothing names them as a legal input, and a *new* barred type
inherits that by saying nothing about it. The bar is the default, and admitting a type is the
deliberate act.

> ⛔ **The two halves of a both-positions bar cost differently, and only one is free.** The
> **input** bar is inherited by saying nothing. The **output** bar is not: `OUTPUT_SHAPE` is keyed
> on an `Exclude`, so a new type compiles as *requiring a shape* until it is named in that
> exclusion — which is the deliberate act the `Exclude` exists to force. **One edit, not two, and
> not zero.**

`OUTPUT_SHAPE` is keyed on `Exclude<AnyBox['boxType'], 'genesis_proof'>`, so the
exclusion is a type error to undo rather than an omitted entry indistinguishable
from a forgotten one — while a *new* box type still fails to compile until it is
given a shape. `checkOutputShape` names `genesis_proof` in its own reject arm
ahead of the table lookup: the verdict would be identical either way, but an
assigned tag refused by protocol rule is not an *unknown* one, and a test
asserting rejection must be able to assert which rule rejected.

The `emission`, `treasury` and `karma_pool` types join `genesis_proof` in being
barred from both transaction positions: no transition admits one as an input and
no user transaction may output one. They are created at genesis seeding or as
settlement outputs, and the settlement transaction is the only thing that spends
any of them (`genesis_proof` is never spent at all).

### Output shape — the closed per-boxType schema (field-type pin)

Transaction outputs are attacker-controlled structure (HTTP JSON through
`jsonToTx`, gossip and block-embedded positional decodes), and their bytes-level
consumers assume the per-type field domains: `canonicalBoxBytes` (the id
preimage) and `boxRecordBytes` (the tree value, so the `stateRoot`) write the
declared field set for the output's `boxType`, where an out-of-domain value
throws (`b32`, `vlqU64OrThrow`) or **collides on the sentinel** (`vlqU` —
TYPES_INTERFACE → Totality), and the transition arms' reads of byte fields
(`bytesToHex`, `equalBytes`, the hash) assume a `Uint8Array` — on anything else
they throw or answer garbage. Transition rules filter on `boxType` and
`checkOutputValues` reads `value`; the schema is what stands between ingress
and all of them.

`validateTx` therefore rejects any output that does not match the **closed
schema for its `boxType`**:

- **Key set is exact.** Required fields present, no key outside the declared
  set (`TYPES_INTERFACE` box definitions are authoritative; the declared-optional
  field — `CreditBox.lockedUntilBlock` — may be present
  or absent, nothing else may vary). A key the schema does not name is a
  reject, not a strip: a stripped key would change the bytes the client signed.
  **`KarmaBox.income` is not a user transaction's to carry**: the karma row names no
  `income` key, and the settlement's own shape check alone admits `income: true` on a
  karma output (→ The settlement transaction → "The income leg pays each owner once").
  > **`fee` is user-created and consumable only by block application**, which is
  > the shape `bond`, `like_accrual` and `karma_price` have: a user transaction creates the
  > box, and only block application may consume it. The schema below has a row for
  > every boxType a user transaction may emit. `genesis_proof`,
  > `emission`, `treasury`, `karma_pool` and `backer_pool` have none, because no transaction may create them.
- **Field types are pinned** (field-type pin). Every present field's runtime
  type matches its `TYPES_INTERFACE` box definition:
  - `bigint`, `0 ≤ v < BOX_VALUE_BOUND` (TYPES_INTERFACE → "Box value domain"):
    `value` (every boxType). The bound is absorbed from
    `checkOutputValues`, which retired with this pin (one owner per rule;
    `json-to-tx`'s `assertValidBoxValue` stays as the HTTP-edge twin).
  - 32-byte `Uint8Array`: `owner` (karma, credit), `inviterId` and
    `inviteePublicKey` (invite, bond), `voucherId`, `targetId` (vouch). The
    empty state went with the commit transition, so `inviteePublicKey`'s length
    is no longer a transition-arm question and `bytes0or32` has no user.
  - Non-negative safe integer, and never `-0`: `lockedUntilBlock`
    (credit, when present). `-0` is called out because it is JSON-reachable
    and breaks value round-trips: the positional writer encodes it as `0`, so
    a re-decode returns integer `0` — two values, one byte string.
  - `string`: no box field carries one. `targetPostId` was the only entry and it
    is deleted with the field (TYPES_INTERFACE → PostLockBox) — the circularity,
    not a domain fix. Kept as a row because the *kind* is still part of the
    schema vocabulary.
- **Unknown `boxType` is a reject — and the schema lookup is an own-property
  lookup** (`Object.hasOwn` or equivalent), never a bare index into the
  table: `boxType: 'constructor'` must land in the unknown-boxType reject,
  not retrieve `Object.prototype.constructor` and throw downstream. A
  non-object or `null`/absent-`boxType` output entry rejects through the
  same arm. With the check at step 5 this arm is **reachable** and is the
  primary gate — the transition arms' own unknown-type rejections
  (karma/credit totality counts, `outputs.length` pins), which made it
  unreachable while the check ran last, are now the defense-in-depth
  layer behind it.

**Why this is a consensus rule and not input hygiene:** an accepted stray key
produces a stored box whose committed bytes — id preimage and AVL leaf both —
disagree with every later reconstruction of it, because `rowToBox` rebuilds from
the typed row. The store and the tree then permanently disagree about the box's bytes.
That is the unpinned-field class (P2-B found six instances, F1 a seventh, this
is #8), and the divergence surface under journal replay and any future
snapshot sync. Ergo closes the whole class structurally — its wire format is a
closed positional schema with no maps, so a stray field is unrepresentable and
the spending condition *is* content (the ErgoTree itself: hashed = stored = enforced); its
Rust implementation additionally recomputes every box id from re-serialized
bytes at each deserialization boundary and hard-errors on mismatch. This check
is the same move at our one open edge.

Placement: `validateTx`, so pool entry, gossip relay, and block finalization
(which re-validates every embedded tx — step 5) all inherit it from the single
site. A JSON-edge-only check would leave the gossip and block paths open.

**Within `validateTx` the check runs at step 5** — before conservation,
authorization, and transitions, as the first consumer of `tx.outputs`. Steps 6–9
dereference output fields under a schema guarantee instead of defending
per-site: the alternative — per-arm guards before every
`bytesToHex(karmaOut.owner)`-shaped read — scatters the totality obligation
across every current and future transition arm, which is precisely the pattern
by which the unpinned-field class keeps producing (an arm added later forgets
its check). One gate, ahead of all semantic rules, is Ergo's
serializer-is-validator shape: parse-time strictness first, semantics after.
Consequence of the move: rejections that previously surfaced arm-specific
errors on *malformed* outputs now surface shape errors; the accepted set for
well-typed outputs is unchanged (the invariance pin — every id- and
root-asserting test passes unmodified).

**Totality.** With the schema at step 5, `validateTx` returns
`{valid: false}` and never throws for **any** contents of `tx.outputs` —
arbitrary decoded or JSON values, missing fields, wrong types, `null`
entries, unknown or prototype-colliding `boxType`s — provided the tx envelope
itself is structurally well-formed. Four live failure classes on the pre-pin
tree collapse into clean rejections:

1. **Validate-time throws** — transition arms dereference output fields
   (`Buffer.from(karmaOut.owner)` and seven sibling sites across the cancel,
   reveal, karma, vouch, creation, commit, and settlement arms), so a missing
   or non-buffer field TypeErrors out of `validateTx` (HTTP 500; the block
   funnel's totality catch converts to a block rejection).

> **What the funnel's totality catch is FOR** (Phase 1f), stated because it was never written down
> and the omission produced a real disagreement.
>
> The catch converts an unexpected failure during apply into a block rejection, so that **no block a
> peer can construct takes the node down**. Every instance documented in this contract is of that
> kind: a poisoned tx that TypeErrors out of `validateTx`, two byte-identical boxes colliding on a
> primary key, a stored lie that throws at read time. The property is *totality with respect to
> untrusted input*.
>
> **It is not a promise that no condition may halt the node**, and a whole *class* of conditions
> deliberately does. **The allowlist keys on `CorruptChainStateError`, the base class — not on any
> one subclass** — which is the property `corrupt-state.test.ts` pins as *"a third kind must not need
> a boundary edit to be fatal"*. Thirteen subclasses, and every boundary is fatal for all of them with no
> boundary edit.
>
> | Subclass | Raised when | Raising site |
> |---|---|---|
> | `UnhashableStoredHeaderError` | a header already in our store cannot be hashed | ⚠ **now dead `src`** — see below |
> | `MissingStoredBlockError` | a block the chain refers to is absent from the store | `services/block-apply.ts`, `services/fork-resolution.ts`, `services/block-creator.ts` |
> | `UnreadableStoredBlockError` | a stored block's bytes, its interlinks vector or its journal will not decode — or a header-tree row's header or interlinks, or a staged block's bytes | `store/ordering.ts` → `rowToOrderingBlock`, `getInterlinks`; `store/journal.ts` → `getBlockJournal`; `store/header-tree.ts` → `getHeaderRow`, `getStagedBlock` |
> | `DivergedStateTreeError` | the AVL+ tree refuses one of a block's writes or of genesis's — writes derived from the tree's own state, so the tree contradicts itself | `state/avl-prover.ts` |
> | `InconsistentStateTreeError` | a read of this node's own tree contradicts itself — `consensus`'s `TreeInconsistencyError` over the node's prover session (`CONSENSUS_INTERFACE → The tree view`), in block application, the speculative run or the settlement's build | `services/block-apply.ts`, `services/block-creator.ts` |
> | `MissingJournalError` | a block journal at or above the lowest one kept is absent. Every height `revertBlock` can be asked for lies there: the reach floor admits no fork point below `lowestJournal − 1`, the revert starts one above it, and a fork at the root is reachable only while `lowestJournal ≤ 1` (Fork choice decides on verified headers → "The reach floor is the horizon, one rule for every fork point"). So does every height a switch applies, whose journal its own apply wrote in the same transaction (Block Journal) | `services/fork-resolution.ts` → `revertBlock`, `reorg` |
> | `MissingStateVersionError` | no AVL version at or before a fork height the reach floor admits. `MAX_PROOF_HISTORY < maxReorgDepth` is refused at load (Configuration), so a missing version is a row the store lost | `services/fork-resolution.ts` → `reorg` |
> | `DuplicateStateVersionError` | a version row already stands at the height being checkpointed — the store's version history has run ahead of its chain. The write path keeps one row per height and `idx_avl_tree_versions_height` refuses a second (AVL+ State Root) | `state/avl-storage.ts` → `update` |
> | `MissingStagedBlockError` | a switch reads a staged block its own synchronous item found staged a moment before — the row is gone, so the store lost it (Fork choice decides on verified headers → "The switch") | `services/fork-resolution.ts` → `reorg` |
> | `InconsistentHeaderTreeError` | the header tree contradicts itself where the switch reads it — an applied header with no `block_headers` row, a gap in `best_chain` below its tip, a `best_chain` hash with no row: the pipeline is the tables' one writer and writes none of these (Store Interface → Header tree) | `services/intake.ts` → the switch |
> | `UnreachableForkPointError` | the switch's fork-point walk reaches the reach floor with no match between the applied chain and the best chain — admission holds every stored header's parent at or above the floor, so the tree contradicts itself (Fork choice decides on verified headers → "The reach floor is the horizon, one rule for every fork point") | `services/intake.ts` → the switch |
> | `InconsistentAvlNodeRowsError` | a label of the AVL+ store answers no row alive at a height it must, or two (AVL+ State Root → "A height of the proof window with no kept root is served from the store") | `state/avl-storage.ts` |
> | `ConfirmedPostTxNotInBlockBodyError` | a confirmed post row names a transaction the stored body of its block does not list — the body and the row disagree (Posts → "The creating transaction rides a post row") | `services/feed-service.ts` |
>
> The class is outside the totality property's scope by construction, and the argument is about
> **provenance, not validation** — but it takes two shapes, and only the first is about bytes.
>
> **Stored bytes: peer bytes are never stored.** The provenance claim is stated once, on
> `createOrderingBlock` in `node/src/store/ordering.ts` — one INSERT, one `src` caller, this node's
> own re-encoding of an already-decoded block — and that statement carries the re-derivation,
> because neither obvious grep reproduces it. An attacker inverting it would have to make our writer
> emit bytes our reader rejects: a bug in us, which is what fail-stop is for.
>
> **Two stores disagreeing: neither arm is reachable from peer input.** `DivergedStateTreeError`
> examines nothing a peer sent — it fires when the AVL+ tree and `utxo_boxes` have drifted apart.
> See AVL+ State Root → "the tree is asked".
>
> **Both arms are enforced before the tree is asked**, and the enforcement is what puts the condition
> outside peer reach rather than an argument about the callers: the overlay refuses each first, before
> the feed is derived (`CONSENSUS_INTERFACE → The overlay`), and the store refuses each again when the
> effects are written.
>
> The **`Insert`** arm: a box id the state holds or held throws `BoxIdTakenError` in the overlay, and
> dies on `utxo_boxes.id`'s primary key inside the applying transaction.
>
> The **`Remove`** arm: a spend of a box that is not live throws `SpendOfNonLiveBoxError` in the
> overlay, so a remove in the effects follows a spend that really happened; `consumeBox`'s `UPDATE`
> carries `AND spent_at_block IS NULL` and refuses a zero row count with `BoxNotLiveError`. Either
> throw lands in the funnel's totality catch as a block rejection — the same shape the `Insert`
> arm's takes.
>
> ⛔ **A second remove of one id therefore cannot reach the effects at all**, which is the property
> this arm rests on. Two mechanisms stop it first: within one transaction, `validateTx` step 1 rejects
> duplicate inputs; across two, the apply loop's liveness pre-check runs against state the loop is
> itself evolving, so the second transaction defers forever. **The backstops are under both**, and
> they have to be — the feed derivation cancels insert-then-remove pairs but does not dedupe repeated
> removes, so a second remove reaching the feed would reach the tree. A repeated consume costs the
> block, never the node.
>
> ✅ **The fee-box consume names ids from the block's own outputs**, inserted earlier in the same
> transaction, so it spends a live box like every other site. Its insert+remove pair nets out in the
> feed derivation and neither op reaches the tree: `fee-box-prover-feed.test.ts` proves both halves
> were journalled *and* that neither reaches either feed, the speculative or the applied. Change the
> netting and it goes red.
>
> ⚠ **The store is now a raising site, and that is the point.** An earlier draft of this section
> implied the boundary lives only at apply's callers. **It cannot.** By the time a `ReaderError`
> reaches `applyOrderingBlock`'s catch it is indistinguishable from the one `decodeTx` raises over
> the block's own `utxoTxs`, which are **peer-chosen and an ordinary rejection**. Only the store
> frame knows the bytes are ours. `rowToOrderingBlock` therefore catches **every** throw, not just
> `ReaderError`: the claim is about the bytes' provenance, which holds however the decoder fails, and
> narrowing to a class would leave a `TypeError` from a decoder bug misfiled as an arriving block's
> rejection.
>
> **Reach is the live argument, not the halt.** `rowToOrderingBlock` is the one decoder of
> `ordering_blocks`, and its callers are every consumer of the chain: the pipeline (the funnel's
> chain-link read, at extension and inside a switch), the
> block creator's tip read, the two `/blocks` routes, and the provider handed to
> `net.setHeadersHandler`, through which every served `GetBlocks` decodes stored rows — a served
> `GetHeaders` decodes headers alone, through `setHeaderProvider`'s read of `header_bytes`; a handshake
> decodes none: its `chainHeight` is the `setChainHeightProvider` read, `MAX(height)`; a `SyncInfo`
> decodes none: it carries the tip height and the tip's stored `block_hash`, and a `GetHeaders` locator or
> a `GetBlocks` id resolves through `setHeightByBlockIdProvider` point lookups the same way — only the
> blocks actually served decode. Only apply's read passes through a catch that could promote anything;
> the store frame names the fault so that all of them raise one class — and **every outer frame is a
> boundary**: the gossip registration and net's `setPipeline` hand the intake's corrupt-state errors to
> `failStopIfCorruptChain` (Relay handlers; Sync handlers); the intake hands it a
> corrupt-state error out of an item (Fork choice decides on verified headers → "The intake owns what it
> runs"); `submitMinedBlock` hands the intake's corrupt-state error out of the mined block's item to it
> (Block finalization → "A mined block is applied through the pipeline's intake"); `createOrderingBlock`
> calls the boundary directly; and the providers handed to `setHeadersHandler` and `setHeaderProvider` and the
> `getOrderingBlock` the blocks routes are given wrap the store read, so a corrupt row met while
> serving stops the node instead of failing every `SyncInfo` and query as a peer's fault. A frame that
> merely contains — net's dispatch catches, Express's default 500 — is never the outer frame of a
> store read.
>
> ✅ **`UnhashableStoredHeaderError` is unreachable from the store as of Phase 3b.** Every value
> `readVlqU` / `readHexN` / `readBytesN` can produce is already inside `verifyHeaderFieldDomains`, so
> **a stored header that decodes is always hashable** and `blockHash` cannot answer `null` on that
> path. The decode boundary subsumes the domain check — *the serializer is the validator*, arriving
> for the header. The type and its allowlist entry are deliberately left in place; removing them needs
> its own enumeration.
>
> **Why halting beats rejecting here.** A corrupt stored `prevBlock` would otherwise reject every
> subsequent block, forever, logged as "unexpected failure during apply". A
> node that stays up while rejecting everything is indistinguishable from a quiet network until
> somebody reads logs. The failure is fail-stop, deliberate, and diagnostic-first — a typed error
> carrying site and height as *fields*, an explicit boundary at every caller, and a log before exit.
> It is **not** an unhandled rejection, which is what it was when first written, and which would have
> silently become a swallow the moment any caller started awaiting.
>
> Adding a new escape from this catch is a consensus-visible decision and needs the same argument:
> show the condition cannot be caused by untrusted input.
2. **Apply-time throws** — fields no arm reads reach `insertBox`, which
   `Buffer.from`s them mid-block-apply (e.g. a numeric `vouch.targetId`).
3. **Read-time throws** — a stored lie poisons the row: `rowToBox` does
   `BigInt(e.originalValue)`, so `originalValue: "x"` crashes **every later
   read of that box**. Measured on the pre-pin tree: the poison block APPLIED
   through the real funnel, and the first like-settlement touching
   the target post then threw mid-apply — caught by the funnel (block
   rejected, node survives), but every node stored the same poison, so the
   post becomes unlikeable network-wide, a permanent per-post
   landmine. Restart recovers the process (the startup box scan died with
   P2-B phase 4) but never the row.
4. **Committed-byte lies** — a mistyped field enters the id preimage and the
   AVL leaf but round-trips differently through the store's JSON `extra_data`
   (a string `owner` becomes a char-array becomes zero-bytes;
   `-0` becomes `0`), breaking `computeBoxId(rowToBox(row)) === row.id`.

### Transaction envelope shape (`checkTxEnvelope`)

**Implemented 2026-08-08.** The pre-gate behaviour it replaced, all measured
rather than reasoned: `inputs: null` threw at step 1 (`tx.inputs.length`),
`inputs: 5` at `new Set(5)`, `inputs: [{}]` at the SQLite bind inside `getBox`;
a missing or `null` `signatures` map threw at `tx.signatures[hexKey]`;
`outputs: null` threw inside `checkOutputShape` itself, while a non-array
`outputs` *object* slipped that loop (its `length` is `undefined`) and threw at
conservation's `.reduce`; `likeTarget: null` passed conservation's
`!== undefined` presence test and threw at `h.update(null)` inside
`computeTxId` — which `checkAuthorization` calls on its FIRST line, so the whole
envelope reached the hasher at step 6 — and non-`Uint8Array` `preimages` values
threw there the same way. Every one was an HTTP 500 or, through the block
funnel, a whole-block rejection logged as an unexpected failure.

Two holes this contract had missed before the code was written, both measured
during it: **`protocolVersion` was validated nowhere** in the transaction path
(only block headers checked theirs), so a tx signed with
`protocolVersion: "x"` validated, pooled and applied end-to-end with the string
`String()`-coerced into its own id preimage; and an **unknown envelope key was
free malleability**, invisible to `computeTxId`.

`checkTxEnvelope(tx: unknown): UtxoResult` — **exported** from the engine.
**Total**: returns `{valid: false}` and never throws for any decoded
value (error strings quote input via the total `describeValue`, never bare
`String(v)`). The envelope's key set is **closed** — an unknown key rejects.
`computeTxId` hashes only the known fields, so an extra envelope key would
otherwise be free malleability: two distinct transaction objects carrying the
same txId.

The checks:

1. `tx` is a **plain** object: non-null, non-array, and its prototype is
   `Object.prototype` or `null`. The prototype clause is load-bearing and was
   added by the implementation, then ratified here: presence is decided with
   `Object.hasOwn`, while every downstream read (`tx.likeTarget`,
   `tx.signatures[hexKey]`) is a plain property access that walks the chain.
   Pinning the prototype is what makes the two agree — without it an object
   carrying the four required keys but *inheriting* a `likeTarget` passes a
   `hasOwn`-based gate and still drives `computeTxId` and the conservation
   carve-out off the inherited value. Note this does NOT rest on decoder
   behaviour: measured 2026-08-08, cbor-x does not set the prototype from a
   `__proto__` map key — it renames the key to `__proto_`, which lands in the
   closed-key-set rejection below — and `JSON.parse` defines `__proto__` as an
   own key. The clause closes the class structurally rather than trusting
   either decoder's sanitizing to stay as it is.
2. **Closed key set**: `inputs`, `outputs`, `signatures`, `protocolVersion`,
   optionally `likeTarget`, `post` and `postWithdraw`. Any other key
   rejects.
   ⛔ **AT MOST ONE PAYLOAD FIELD.** `likeTarget`, `post` and `postWithdraw` are
   mutually exclusive — a transaction carrying two of them rejects here, before any transition arm
   runs, and the rejection names both fields. The arms recognise a transaction's kind by payload
   presence and each pins its own shape and nothing else's, so a second payload would ride through
   the first's arm unexamined: `postsOf` confirms every `tx.post` whatever arm validated the
   transaction, and the post arm is the only place a commit's `author` is bound to the karma's owner
   — a like carrying a `PostCommit` would confirm the post, under any author the commit names, for
   the price of the like. The rule is the envelope's because it is structural: no state is read to
   decide it.
   > ⛔ **A NEW PAYLOAD FIELD IS TWO ENTRIES HERE, NOT ONE.** `decodeTx` writes
   > every field unconditionally, holding `undefined` where the tag said absent,
   > so a field must also join the set of keys **permitted to hold `undefined`**.
   > The allowed set alone still rejects every transaction that is *not* of the
   > new kind — which is the whole embedded path — and the failure names the new
   > key, not the missing exemption.
   > **`postWithdraw`'s domain is `verifyPostWithdrawCommitDomains`'s** (VALIDATION_INTERFACE →
   > `verifyPostWithdrawCommitDomains`), the same obligation `post` carries: `txIdBytes` writes the
   > payload through `postWithdrawFieldBytes`, whose fixed-width writers throw outside their domain, so
   > the envelope check is where a malformed payload is refused rather than hashed.
   > ⛔ **`preimages` LEFT THIS SET, AND THE GATE ACCEPTED IT AFTER `computeTxId` STOPPED HASHING
   > IT. Corrected 2026-08-18.** The field is deleted (TYPES_INTERFACE → Layout — UtxoTransaction).
   > ⚠ **Node was conforming to this row while it was wrong** — the defect was the contract's, and
   > the exposed surface was the HTTP request body and the object `jsonToTx` builds. **The mempool
   > row, the gossip frame and every committed byte were clean**, because the pool stores
   > `encodeTx` output and the field had already left the codec. **Gate integrity, no value at risk.**
   >
   > ⛔ **A REQUIRED key with value `undefined` still rejects. An OPTIONAL one no longer does**, and
   > the reason is that this rule outlived its premise: under `cbor-x`, `undefined` **encoded** while
   > `computeTxId`'s presence test was `!== undefined`, so present-`undefined` hashed as absent —
   > two encodings, one hash, a real malleability. Under the positional codec `opt()` gives absence
   > **exactly one encoding**, so present-`undefined` and absent are indistinguishable on the wire and
   > refusing one refuses nothing the wire can express. ⚠ **The rule was correct when written and
   > nothing about it looked stale.**
3. `inputs`: an array; every entry a 64-char lowercase-hex string (the closed
   live set — `computeBoxId` emits nothing else). Emptiness remains step 1's
   rule ("at least one input"), not the gate's.
4. `outputs`: an array. Entries are NOT typed here — that is step 5's closed
   per-boxType schema. The gate only guarantees the iteration/reduce sites
   are total.
5. `signatures`: a plain object; every key a 64-char lowercase-hex string
   (an Ed25519 public key), every value a `Uint8Array` of length 64. An
   empty map is shape-legal; whether any transition's requirement can be
   satisfied with no signature is the authorization layer's question, not this
   gate's. Extra well-formed keys are shape-legal (authorization only
   looks up, nothing iterates; the like path's exactly-one-signature rule is
   `castLike`/gate-metadata policy, unchanged).
6. ⚠ **`preimages` — RULE DELETED with the field, 2026-08-18.** It required a non-empty object and
   refused present-but-empty, because under `cbor-x` `{}` and absence were two encodings of one
   `TxId`. The field is not in the id preimage, not in the type and not on the wire, so there is
   nothing left to constrain. ⛔ **The name stays reserved** — a future secret-carrying field would
   have to state what reads it, which is precisely what this one never did.
7. `protocolVersion`: equals the era at the judged-for height —
   `verifyTxProtocolVersion(tx, currentBlockHeight, schedule)` (VALIDATION_INTERFACE → Protocol
   Version), which holds `tx.post.protocolVersion` to the same era when a commit is present; the
   schedule rides on `deps`. Rider: `jsonToTx`'s default is `?? protocolVersionAt(schedule, tip + 1)`,
   so the HTTP edge cannot mint a foreign-era transaction; a signing client learns the era first
   (`/status` → `protocolVersion`, the era at `blockHeight + 1` — served, never known, like every
   per-network value on that route), the field being in the id preimage.
8. `likeTarget`: absent, or a 64-char lowercase-hex string.

**Call sites (all of them, or the guarantee is path-dependent):**

- `validateTx` **step 0** — ahead of every other read of `tx`.
- `applyBlock`'s body decode, immediately after `decodeTx` (`CONSENSUS_INTERFACE → Applying a block`) — it
  computes `computeTxId(tx)` for its id-equality check BEFORE
  `validateTx` runs, so the gate is what keeps that hash total. Its verdict
  there is **block rejection**, under the proof obligation stated at
  "Embedded transactions" below; it is not a per-tx skip.
- The JSON edge, at `tip + 1`, before any service reads the transaction
  (→ HTTP API → "A write request's transaction is checked whole before anything
  reads it").

Gossip needs no separate call: its intake reaches `validateTx`. `fork-resolution`'s
mempool reinsert decodes `encodeTx` bytes the node itself produced from
once-valid txs — outside the gate's call list, deliberately.

**Consensus scope:** a validation tightening in the same class as the field-type
pin — honest bytes unmoved; txs that previously
applied while carrying envelope garbage (junk `protocolVersion`, stray keys)
become rejections. Covered by the standing fresh-chain gate.

### applyTx

```
applyTx(deps, tx: UtxoTransaction, outputsWithIds: AnyBox[], currentBlockHeight: number): void
```

Write-only. Consumes all input boxes and inserts all output boxes inside a
SQLite transaction. Performs no validation — call `validateTx` first.

### Legal box transitions

Every condition in this table is a **consensus rule enforced by the engine** — reachable by
block-embedded transactions, not only by the service layer. Service-layer checks (rate limits, fixed
amounts, pairing at create) are policy on *this node's* mempool entry and are NOT listed here.

⛔ **AUTHORIZATION IS PART OF THE TRANSITION, NOT A PROPERTY OF THE BOX.** A row states what it
requires — *invitee-signed*, *inviter-signed*, *voucher-signed*, *the signing key is the post's
author*, *block application only* — and that statement is the whole authorization rule for that
transition. There is no second pass that consults the box to decide who may spend it.

**Rows that name no signer require the owner's signature** — every karma and credit row above. That
is a requirement of those transitions, stated once here, not a property the box carries.

⛔ **The signature map carries no key a transition does not require.** Authorization looks each
required signer up in the map and verifies it; a key beyond that set is verified by nothing, so it
must be refused rather than ignored. `computeTxId` covers no signature (TYPES_INTERFACE → Layout —
UtxoTransaction), so an unrequired key would be a second spelling of one transaction under one id.
`checkAuthorization` collects the keys the inputs require and refuses a transaction whose map holds
any other. The rent collection below is the transaction whose map holds none; with one key present,
every `credit` input requires its owner's (→ Storage rent is a transition requiring no signature).

⛔ **A payload binds the transition, exclusively.** A `post`, `postWithdraw` or `likeTarget` is
present ⟹ every input is a `karma` box **and** the transition is the payload's — selected by the
payload ahead of any output-shape arm, admitting only that transition's own outputs. The envelope's
one-payload rule (→ Transaction envelope shape) stops two payloads sharing a transaction; this
stops a single payload riding a transition that does not read it. Both halves are load-bearing and
answer different attackers: a payload on a non-`karma` input (a credit or vouch spend) reaches no arm
that reads it, yet `postsOf`/`withdrawalsOf` act on it at apply — so a credit self-transfer confirms
a post under any author, or withdraws any post, for the price of the transfer; and a `postWithdraw`
or `post` beside a `vouch` or `bond` output, though its inputs are karma, is dispatched by the output
into the vouch or invite arm, which never reads the payload while apply still acts on it. Each payload
arm therefore admits only its own outputs (a withdrawal is `karma → karma`, exactly one karma output;
a post its price and marker; a like its marker), and a `vouch`, `bond` or foreign output beside a
payload is refused.

#### Storage rent is a transition requiring no signature


⛔ **A rent collection carries no signature, and a `credit` spend that carries none is a rent
collection.** A `credit` box is past its rent period when

```
currentBlockHeight - box.createdAtBlock > profile.storageRentPeriodBlocks
```

A transaction whose signature map is empty may spend `credit` boxes only where every one is past its
period, and it takes the rent shape (below) and no other. **It names no key**: the requirement is *no
signature at all* — a requirement of the transition, as every requirement here is, and not a property
of the box.

⛔ **Its owner's signature spends a box past its period as it spends any other.** A `credit` spend
whose map holds a key requires the owner's signature for every input, past its period or not, and
takes the ordinary transfer shape (the `CreditBox` row below). Rent is taken by whoever collects, and
only then: an owner who moves a box before a producer collects it has paid none, and the boxes that
transfer creates begin their own periods at their own heights.

⛔ **The waiver and the shape hang on one predicate — the empty map.** A transaction with a key in its
map waives nothing, so a signature placed beside a box past its period reaches none of that box's
value: the box's owner must sign like any other input's, and a key no input requires is refused ("The
signature map carries no key a transition does not require"). A transaction with an empty map has the
rent shape or is refused, so every box it spends returns to its own owner less the charge.

⛔ **RENT IS AN ORDINARY BODY TRANSACTION, NOT A SETTLEMENT LEG, AND THE CHOICE IS LOAD-BEARING.**
The settlement's input list is **derived whole** and a verifier recomputes it position by position
(→ "The two orders are consensus"). Producer-chosen inputs inside it would end that guarantee for
every settlement, to buy a mechanism that does not need it. A rent transaction rides the body like
any other, `validateTx` governs it, and **the settlement's derivation is untouched**.

✅ **Its income reaches the coinbase by the path a fee takes, but as a SEPARATE total.** The
settlement already accumulates `fees` from the body's transactions; rent accumulates the same way and
into its own term. ⛔ **Not into `fees`** — the treasury takes 5% of fees and none of rent, so folding
the two would tax rent by arithmetic no rule states. The settlement classifies each body transaction
and sums both (MINING_INTERFACE → Coinbase Application).

✅ **This is where a guarding script would sit on Ergo, and the absence of scripting makes it
simpler, not harder.** Ergo's rent works by the protocol **overriding** a box's script so a miner may
spend it. Nothing here holds a script to override, so the empty map and the period predicate are the entire
mechanism.

⛔ **Which eligible boxes are collected is nobody's rule.** A producer includes the rent transactions
it chooses, exactly as it chooses which transactions to include at all; a verifier checks eligibility
and the charge and nothing else. **Two honest producers building different blocks from one state is
not a divergence.**

✅ **This node's producer collects at its template, from the boxes no pooled transaction spends.** It
chooses its rent transactions when it builds a template and leaves out every eligible box an entry of
its pool spends (MEMPOOL_INTERFACE → Block Creator Integration): an owner's spend the pool holds then
moves the box first, and no body carries one box twice. A spend admitted after the template that
collects its box was built loses to that block — a template is rebuilt only when the tip moves
(→ Triggers → "The template is voided at the commit that moves the tip, and nowhere else") — and
leaves the pool at the block's application (MEMPOOL_INTERFACE → followAppliedBlock). **Policy, not
consensus**, as the admission refusal below is: a block that collects a box a pooled spend names is
valid whoever built it.

⛔ **A rent transaction is REFUSED AT MEMPOOL ADMISSION, and that is what makes collection the
producer's.** `admitTx` rejects one outright — the same seam the fee floor occupies and for the same
reason: **policy, not consensus.** A block carrying a rent transaction is valid whoever built it, and
apply re-validates without reference to authorship.

⚠ **This is the normal case, not a guarantee, and the difference is worth stating.** A transaction
carries no author, so consensus has no key to test a producer restriction against — the producer's
identity exists only at settlement, as the coinbase payout key. Refusal at admission removes the only
path a non-producer has into a block **on nodes that apply it**; an operator who relayed them anyway
would be within their rights, exactly as one who sets a different fee floor is.

⚠ **What the refusal is protecting is the consume-whole branch.** A box that cannot cover its charge
is taken entire, so open submission would let anyone race for under-funded boxes rather than only
whoever wins a block. The amounts are sub-minimum credits and carry no tokens, so the exposure is far
below Ergo's equivalent — but the collection is the block producer's by design, and admission is where
that is expressed.

**The charge is `STORAGE_RENT_PER_BYTE × byteLength(boxRecordBytes(box))`, exactly.** Where the box
covers it, exactly one successor `credit` box carries `value − charge` to the **same owner** at the
current height, which resets the clock. Where it does not, the box is **consumed whole and no
successor exists**. **A successor answers for one input and no other**: the transaction's `credit`
outputs are, as a multiset of `(owner, value)`, exactly its inputs' successors, so two boxes of one
owner and one value yield two. **A successor carries no `lockedUntilBlock`.** The one `FeeBox` carries
the summed charge, the whole value of each box consumed whole included. ⚠ **A box at the credit
minimum cannot cover one period** — the rent-to-floor
ratio is 3,889× (TYPES_INTERFACE → Box value domain) — so the minimum is a spam bound and never a
survival guarantee.

⚠ **Rent is a third coinbase income term, and the treasury takes none of it** (MINING_INTERFACE →
Coinbase Application).

⛔ **No requirement may name a key that is not already in consensus state.** A rule may demand a
signature by the key at `box.owner`, or by a key the box names (`inviteePublicKey`, `inviterId`,
`voucherId`), or no signature at all. A rule shape that names a key from **configuration** is what
makes a privileged key representable, and `ARCHITECTURE` → Treasury requires the opposite property of
the treasury.

> ✅ **NO RULE VIOLATES THIS, AND THE LAST COUNTER-EXAMPLE IS GONE.** The same-owner karma rule
> carried a faucet exemption gated on `deps.isSystemBox`, which resolved a box id against a
> **configured system keypair** — a consensus rule naming a key from configuration. The faucet is now
> an ordinary account whose secret lives outside the node, so the exemption has nothing left to name:
> `isSystemBox`, the keypair and the exemption are all deleted. **No key reaches consensus from
> outside state, and no second one may be added.**
>
> The like accrual marker is now the **only** exemption from the same-owner karma rule, and
> §Karma transition rules states what pins it.

| Consumed | Created | Condition |
|----------|---------|-----------|
| KarmaBox | KarmaBox | **Consolidation**: the owner's own box, or their own box and their income box, into at most one karma output — same owner, value conserved — the one karma-side row that pays nothing, so it counts no actor toward the inclusion bonus (MINING_INTERFACE → Coinbase Application) and moves no activity clock (→ Populating the record) |
| KarmaBox | KarmaBox + LikeAccrualBox | **Like**: `likeTarget` present ⟺ exactly one `LikeAccrualBox` output of exactly `LIKE_KARMA_COST` whose `author` is the target's recorded author (→ Block Topology), and that author is not the liker — the karma inputs' owner — **and the converse**, a `LikeAccrualBox` output ⟺ exactly one of `likeTarget` present or `post` present with a parent (the Reply row). At most one karma output, same owner as all inputs — omitted when the change would be zero; target live; `(liker, target)` not recorded; the cost leaves the floor (→ Karma transition rules). **Value conserved** |
| KarmaBox | KarmaBox + KarmaPriceBox | **Thread**: `post` present with no `parentRefs` ⟺ exactly one `KarmaPriceBox` output of exactly `POST_PRICE_THREAD` and no `LikeAccrualBox`. At most one karma output, same owner as all inputs — omitted when the change would be zero; the signing key is the post's author; the price covered by what remains of the author's effective karma (→ Karma transition rules). **Value conserved** — a post carries **no** deficit and **no** surplus |
| KarmaBox | KarmaBox + KarmaPriceBox + LikeAccrualBox | **Reply**: `post` present with one parent ⟺ exactly one `KarmaPriceBox` output of exactly `POST_PRICE_REPLY − REPLY_AUTHOR_SHARE` **and** exactly one `LikeAccrualBox` output of exactly `REPLY_AUTHOR_SHARE` whose `author` is the parent's recorded author (→ Block Topology). The karma output and the cover as above; the signing key is the post's author. **Value conserved** |
| KarmaBox | KarmaBox + BondBox | **Invite**: at most one karma output, same owner, value conserved; `inviteBondMin ≤ bond.value ≤ inviteBondMax` (per-network caps) and the settlement grants **exactly `bond.value`**; `bond.inviterId` = the karma input owner; `inviteePublicKey` holds **no `IdentityRecord`**, and **no other bond in this block names it**; `bond.inviterId` is a root, or a member with `⌊memberVouches / D(N)⌋ − invitesUsed ≥ 1` on its record at apply, `N` from pre-body state (→ Bond transition rules, → Membership pass); the bond leaves the floor (→ Karma transition rules) |
| KarmaBox | KarmaBox + VouchBox | Vouch cast: at most one karma output, same owner; `vouch.value == VOUCH_KARMA_AMOUNT`; `vouch.voucherId` == the karma input's owner; the voucher is a member — `member(voucher)` on its record at apply (→ Membership pass); `vouch.targetId ≠ vouch.voucherId`; the target holds an `IdentityRecord`; no unspent `vouch` box carries the same `(voucherId, targetId)`; the stake leaves the floor — what remains of the voucher's effective karma, **summed**, ≥ `VOUCH_MIN_BALANCE` (→ Karma transition rules); no unspent escrow names the voucher; `vouch.createdAtBlock` within `[height − VOUCH_CAST_HEIGHT_WINDOW, height]` (the upper bound is step 6's; the window bounds backdating, which would shorten the cooldown the escrow derives from it) |
| KarmaBox | KarmaBox + UsernameBox | **Claim**: exactly one `username` output — `owner` = the karma inputs' owner, `value == 0n`, its `name` valid (`TYPES_INTERFACE → UsernameBox`); no name record for the name's canonical form; **no holder record for the owner** (available, holding none); the karma output same owner, value conserved; the signing key is the owner's (→ Username transition rules) |
| KarmaBox + UsernameBox | KarmaBox + KarmaPriceBox | **Burn**: exactly one `username` input, its `owner` the karma inputs' owner, holder-signed; exactly one `KarmaPriceBox` output of exactly `USERNAME_BURN_PRICE`; no `username` output; the karma output same owner, value conserved (→ Username transition rules); the price leaves the floor (→ Karma transition rules) |
| VouchBox | VouchEscrowBox | **Unvouch**: exactly one VouchBox input, voucher-signed; exactly one escrow output with `value ==` the consumed box's, `owner == voucherId`, and `releaseAtBlock == vouch.createdAtBlock + vouchCooldownBlocks` — an exact pin, derivable from the consumed box alone. The cooldown runs from the **cast**, so a long-held endorsement costs no extra lockup and no withdrawal pattern returns the stake early. Value conserved |
| VouchEscrowBox | KarmaBox | **Block application only**: the settlement of the first block at or past `releaseAtBlock` consumes the escrow and returns its value to `owner` as karma (§The settlement transaction) — **no user transaction can spend a `VouchEscrowBox`**. Withdrawal itself is never gated — only the stake's return waits, and it waits in the escrow |
| LikeAccrualBox | — | **Settlement only.** No user transition admits one as an input |
| CreditBox | CreditBox(s) and/or FeeBox | Any owner, value conserved. **At most one FeeBox**, and it may not hold `0` — zero fee means no box. A transaction whose only output is the FeeBox is legal |
| CreditBox, every input past its rent period | One successor CreditBox for each input that covers its charge, and one FeeBox | **Rent collection**: the signature map is **empty** — the transition requires no signature and admits none. Each successor carries `value − charge` to its input's owner at the current height, with no lock; the FeeBox carries the summed charge (→ Storage rent is a transition requiring no signature) |
| KarmaPriceBox | — | **Settlement only.** No user transition admits one as an input; the settlement of the block that created it consumes it and returns its value to the pool |
| BondBox | KarmaBox / — | Block application only: settlement at the probation deadline — **no user transaction can spend a `BondBox`** |
| KarmaPoolBox | KarmaPoolBox + … | **Settlement only** — the pool's sole spender, spent in blocks whose settlement moves karma and left alone otherwise |
| BackerStakeBox | BackerUnstakeBox [+ BackerStakeBox] | **Unstake**: exactly one `backer_stake` input, owner-signed; exactly one `backer_unstake` output — `owner` the input's, `weight ≥ 1n`, `value 0n`; at most one `backer_stake` output — `owner` the input's, `weight ≥ 1n`, `value 0n`; `marker.weight + successor.weight == input.weight`; `marker.weight × 100 ≥ input.weight × BACKER_UNSTAKE_MIN_PCT`; nothing else (→ Backer transition rules). `value` is `0n` throughout, so step 7 sees nothing and the arm conserves weight |
| BackerUnstakeBox | — | **Settlement only.** No user transition admits one as an input; the settlement of the block that created it consumes it and pays its `owner` the release (§The settlement transaction) |
| BackerPoolBox | BackerPoolBox | **Settlement only** — spent on every block inside the accrual window and on every block whose body carries an unstake (MINING_INTERFACE → The backer pool) |

⚠ **"Same owner" binds the inputs to each other, not only the outputs to
`inputs[0]`.** Every karma row above requires **all karma inputs to share one
owner** — see "Karma transition rules" below. An owner's own box beside their
income box is the legitimate two-input case, and **every karma row makes at most
one karma output, never a marked one** (→ Karma transition rules → "An identity
holds at most two karma boxes"). The like
accrual marker is the **only** exemption from the same-owner karma rule, and
§Karma transition rules states what pins it.

There is **no other legal bond or invite shape**. In particular:

- **A BondBox has no user-transaction shape at all.** It is created as an
  output of invite creation, and every later movement is block application's.
- **A karma surplus or deficit in any user transaction is invalid** —
  §validateTx step 7's exception list is empty.
- **A FeeBox is reachable only from the credit row.** The karma rows admit
  the karma family alone — "Karma transition rules" holds the family's one
  statement — so a fee output on a karma-side transaction is refused by that
  allowlist rather than by a rule naming `fee`. A karma transaction holds no
  credits to pay with, so the shape has nothing to express.

### Post transactions (unit 2)

- **A post is a transaction, and that is the whole of its admission.** It pays
  the post's price and conserves value; there is no separate post signature,
  no PoW and no challenge. The author is the transaction's signer.
- **A post pays its price into a `KarmaPriceBox`**, and a reply pays `REPLY_AUTHOR_SHARE` of it
  to the parent's author through a `LikeAccrualBox` — the Thread and Reply rows under Legal box
  transitions state the shapes, `ARCHITECTURE → The post price` the rule. The parent's author is
  the one its confirmation recorded (→ Block Topology), exactly as a like's target author is, and a reply to a
  withdrawn post pays that recorded author. ⛔ **The reply's marker moves no like counter**:
  `lifetimeLikesReceived` is bumped from like transactions and from nothing else.
- **A reply's parent may still be pending at admission.** The marker names the parent's author, and
  admission's `validateTx` resolves it from `block_topology` — and, where the parent has no row yet because it
  is in this node's pool, from the parent's own pending row, whose `author` is the commit its
  transaction carries and which that transaction's post arm binds to its signer. **At apply only
  the post record is read** (`CONSENSUS_INTERFACE → StateView`): a parent confirmed in the applying block is
  in the block's own posts, which the overlay holds before the loop (`CONSENSUS_INTERFACE → The overlay`), an
  earlier one has its record under the root, and a parent in neither refuses the reply (*"names no author"*). The fallback is the reply's alone — a like's
  target and a withdrawal's post must be confirmed at admission exactly as before.
  This is what keeps a reply able to spend its own thread's change with no block between the two
  (`TYPES_INTERFACE → Monotonic creation height`, the chaining a block interval must allow).
- ⛔ **The relay gate is a cached MEMBERSHIP check, not a balance read.** `net`
  drops a post from an author who holds no karma **at all**, consulting an
  in-memory set rather than the store. The set moves only when an identity first
  receives karma and when it falls to zero — it is not a decay or settlement
  concern, so it is not on any hot path.

  **A miss penalises nobody** (NET_INTERFACE → Stage 1 → "A refusal that rests on this node's state
  records nothing"): the set is this node's, and the relay that sent the post may hold a block this
  node has not applied, or lack one it has.

  **The set moves after a commit, never inside a transaction.** Once a block's
  transaction commits, the node moves it for every owner whose karma boxes the
  block's effects inserted or spent — present iff the owner holds an unspent karma
  box — and once a reorg commits, it re-seeds the set from the store
  (`getKarmaOwners`). A block the funnel refuses, a speculative run and a reorg
  that rolls back move nothing.

  > ✅ **RESOLVED 2026-08-22 — closed by PR #119 (`9945682`).** `index.ts` seeds
  > the set at startup with `getKarmaOwners()` (every identity holding an unspent karma box) and
  > registers a store hook (`registerKarmaMembershipHook`) that `insertBox` / `consumeBox` /
  > `deleteBox` / `unconsumeBox` fire on exactly the two transitions — an owner's first unspent
  > karma box and its last — so apply and revert move the set alike.
  >
  > **The record — this was VIOLATED, verified 2026-08-22:** node owned the set and never wrote it;
  > no caller of net's `setKarmaMembers` / `addKarmaMember` / `removeKarmaMember` existed in
  > `packages/node/src`, so the set was empty from the day the gate landed and every relayed post was
  > rejected at the topic validator — posts reached other nodes only inside blocks. Found by the e2e
  > packet chapter, the first test that needed a relayed post's body.

  **Measured:** Ed25519 verify through `verifyEd25519` **1.1–1.7 ms** (noble,
  strict; 2026-09-25 — OpenSSL verifies the same signature in ≈0.07 ms), one
  `blake2b512` **2.08 µs**, `Set.has()` **0.023 µs** (2026-08-15). The signature
  outweighs the PoW check it replaced some 500×, so **the cost objection to
  replacing PoW is answered by measurement.** ⚠ Single core, no batching; the
  *ordering* of those costs is the durable result, and the binding constraint on
  a real node is signature verification — at ≈460-byte transactions, above
  ≈2–3 Mbit/s CPU binds before bandwidth does (`CONSENSUS_INTERFACE → Cost`).
- **Stateful admission is strictly stronger than PoW was.** PoW proved someone
  burned a millisecond; a post transaction proves its author holds the karma and
  really locked it. That is why the two removals are one unit and not two.
- **The transaction carries the commit; the body travels beside it; the packet is the unit.**
  `tx.post` is a `PostCommit` — `contentHash`, `author`, `parentRefs`, `protocolVersion`,
  `type` (TYPES_INTERFACE → Layout — PostCommit); the body reaches a node only in the same
  message as its transaction: `POST /posts { tx, content }` locally, the gossip packet from a
  peer (NET_INTERFACE → Gossip Topics). Both are validated together (`verifyPostBody(content,
  tx.post.contentHash)`, then the pool's word on the id — a held post is answered as held
  (→ Service Layer Architecture) — then the commit and the transaction) and **admitted together in
  one store transaction — the mempool entry and the DAG's pending row with the body — or refused
  together.** A producer therefore holds every body it mines by construction: a bodiless post
  transaction never enters a pool. A relayed post is visible on the receiving node as a pending
  row from admission, as it is on its origin node.
- **The pending row is the mempool entry's DAG shadow — it exists iff the transaction is in the
  pool, or the post is confirmed.** Every exit of an unconfirmed post entry deletes its pending row — expiry,
  eviction, a block's spends, an entry it depends on leaving (`MEMPOOL_INTERFACE → removeUnconfirmed`);
  `removeUtxoTxEntry` at confirmation does not (apply confirms the row);
  a reverted block's re-inserted transactions find their rows returned to pending by
  `unconfirmPost`, body intact, and a reverted post the switch neither returns to the pool nor applies again loses its
  row at the switch, its pooled dependents with it (MEMPOOL_INTERFACE → What takes an entry out of the pool → "A
  reverted transaction that does not return leaves as an unconfirmed entry does").
- **A post applied without its packet is a placeholder.** Block application inserts a row from
  the commit with `content = NULL` when none exists, confirms it, and the body is backfilled by
  id (Store Interface → Posts DAG, "Backfill after sync"). The placeholder rules: a like on it
  is valid and credits the topology author; a reply to it is valid; a withdrawal of it proceeds —
  withdrawal needs topology, not a body. `isLivePost` is the guard at every site that asks whether
  a post is live ("Resolution order for a post id"); an unknown parent is `Parent post not found`;
  a reply to a withdrawn post stays valid (ARCHITECTURE → Post structure).

### Withdrawal transactions

- **A withdrawal empties one post and leaves its subtree intact.** It is a karma
  **self-transfer** — all-karma inputs sharing one owner, exactly one karma
  output, total output equal to total input — carrying a `PostWithdrawCommit`
  payload (`postId`; TYPES_INTERFACE → Layout — PostWithdrawCommit). It rides
  `utxoTxIds` with every other transaction.
- ⛔ **This is not deletion and is never described as one.** The `postId`, the
  `parentRefs`, the post's record and its `block_topology` row all survive, so every descendant
  keeps its anchor. Any peer that archived the content before withdrawal can
  republish it; what the protocol guarantees is that honest nodes drop the bytes,
  that they stop propagating, and that the author's intent is attributable.
  **User-facing wording is "withdrawn by author", never "deleted".**
- ⛔ **`postWithdraw` is an IMPLICATION, never a biconditional**: a withdrawal
  emits no observable output, so its right side is an
  ordinary conserving self-transfer which must stay legal. `postWithdraw` present
  ⟹ the shape above **and** `inputKarma.owner` is the post's recorded author
  (→ Block Topology) **and** `verifyPostWithdrawCommitDomains(tx.postWithdraw)` passes.
- **Authorship is the transaction's own** — the payload sits inside the
  `computeTxId` preimage, so no separate `authorId` or signature exists.
- ⛔ **The maturity bind: a post confirmed in the applying block is NOT withdrawable.**
  The post's recorded confirmation height (→ Block Topology) must be **strictly less** than the applying height.
  Producer-independent and decidable from committed state alone, and it forbids nothing
  legitimate — an author who changes their mind waits one block. Reachable through the
  ordinary API, so the intent route enforces the same rule at submit.
- ⛔ **A withdrawn post cannot be liked.** `isLivePost` is
  `x !== null && x.withdrawnAtHeight === null`, and every consumer narrows
  through it — including the like arm at block application, which is a consensus
  path.
- ⛔ **A post may be withdrawn once.** The marker already being set, or a second
  withdrawal of the same post earlier in the same block, rejects the block. The
  state that would refuse the second is written by the settlement, which runs
  after, so an in-block set is required.
- **The store keeps the row and empties it**: `content` to `NULL`,
  `withdrawn_at_height` to the applying height. ⚠ **`content IS NULL` alone means
  *placeholder*** — a body not yet backfilled — so the marker is what the three
  body queries (`getMissingBodies`, `getPlaceholdersAt`, `setPostBody`) read to
  tell the two apart. Without it a withdrawn post re-enters the backfill queue and
  a peer still holding the bytes refills it.
- **The route submits, validates and broadcasts like every sibling** —
  `POST /posts/:id/withdraw`, then `validateTx`, `admitTx`, `net.broadcastTx`.
  **A withdrawal submitted to a node that never mines reaches consensus.**

### The withdrawal phase

- **One phase applies every withdrawal's DAG effect a block carries**, after the transaction apply
  loop and before the settlement transaction is built. It moves no value: a post's price was paid
  by the post transaction (ARCHITECTURE → The post price), and there is no lock to settle.
- ⛔ **It runs AFTER the loop, and that is load-bearing.** The like arm rejects a like on a
  withdrawn post, so a phase running before the loop would make a block carrying like(P) and
  withdraw(P) invalid — two unrelated users' individually valid transactions that no producer
  could combine into one block. After the loop the like arm sees a live post and the pair is
  valid, with no producer-side filter.
- **Withdrawals apply in committed transaction order.** The order is kept for the phase's
  legibility, not for the outcome — the pass refunds and burns nothing.
- **What the pass does is stated where its transaction is**: Withdrawal transactions (the row
  emptied, `withdrawn_at_height` set).

### Bond transition rules

- **A bond is never spent, only settled.** Creation, the probation clock and
  forfeiture are all block application's, so no
  transition admits a bond into a user transaction and no signature reaches it.
  So the bond is closed by construction rather than by a rule: there
  is no shape in which any party — inviter or invitee — can direct a
  bond's value anywhere.
- **The bond's value only ever reaches `bond.inviterId` or the pool.**
  Settlement returns the vested part to the inviter and the remainder to the
  pool. No path pays a bond to the invitee.
- **Settlement happens once, at or past the deadline, and reads only likes.**
  `IdentityRecord.invitedAtBlock + INVITE_PROBATION_BLOCKS` is the height a
  bond becomes eligible; the settlement takes at most
  `MAX_BOND_SETTLEMENTS_PER_BLOCK` eligible bonds per block, ascending
  `(invitedAtBlock, box id)`, and a bond still waiting settles against the
  counter as it stands in the block that takes it (`TYPES_INTERFACE` →
  Settlement caps). The vested amount is
  `min(floor(IdentityRecord.lifetimeLikesReceived / INVITE_BOND_VEST_PER_LIKES), bond.value)`,
  and the remainder
  burns regardless of what the invitee did otherwise. No karma balance is
  read, at that height or any other — the earlier spend-time predicate
  measured what an invitee *held*, which the invite's own mint satisfied
  before they had done anything.
- **The probation clock starts at the grant.** `invitedAtBlock` is written by
  block application when the settlement grants the invitee, which is the same
  event that creates the record — one height, recorded once, read by the
  settlement sweep.
- **Forfeiture needs no conservation exception.** A bond is destroyed by
  settlement, which is block application, and the gate governs
  transactions. The `BondBox` zero-output exception this section once
  required is not needed and must not be added.
- **An invite and a bond are paired by `inviteePublicKey`, and nothing
  else is needed.** A key is invited at most once, so it identifies
  exactly one live pair — no box id, no output index, no provenance walk.
  A bond is created once, and the pairing it is born with is the pairing
  it dies with.
- ⛔ **An invite may only name a key that is not already an account**, and
  *"is an account"* means **holds an `IdentityRecord`** — not "was
  invited before". Invite creation is where this is enforced, rather than
  the claim, so a second inviter's bond is never locked against an invite
  that could not have been claimed.

  **The weaker "never invited" reading drains the pool.** An established
  account that simply had not been invited — every genesis committee
  member — could be named: the settlement grants it the bond's value out
  of the pool, and the bond then vests in full against likes that key had
  *already* earned, so the whole stake returns to the inviter at the
  deadline. The inviter's cost is a probation-length lock and nothing
  else, and the pool is down a grant that bought no new account.

  Record existence is the right test because **every path that puts karma in a
  key's hands writes one** — the invite grant creates the record at the claim, and
  genesis writes the system identity's explicitly (§Populating the record). A key
  with no record has never held karma, so it has never posted and never been liked — which
  is also what makes the claim the record-*creating* event for every
  legal invitee, and `lifetimeLikesReceived` necessarily `0` at that
  point. Being barred costs an uninvited party one key generation, since
  the identity carries nothing.
- ⛔ **Only a root or a member creates a bond, and a member's invites are a budget.** The
  invite-create arm reads the inviter's record at apply: a root (`memberSinceBlock > 0`,
  `memberBar = 0`, `invitedAtBlock = 0` — `ARCHITECTURE → Roots`) passes unconditionally; a member
  passes iff
  `⌊memberVouches / D(N)⌋ − invitesUsed ≥ 1`, with `D(N)` from the network record of pre-body
  state (→ Membership pass); a resident is refused. Applying the transaction increments
  `invitesUsed` on the inviter's record, carrying every other field through, and nothing ever
  decrements it — a spent invite is never revoked (`ARCHITECTURE → The invite budget`). Two
  invites by one member in one block read the record as the first left it, so the second needs
  the second slot.
- ⛔ **A root's grant confers membership.** In the settlement's grant step, when `bond.inviterId`
  names a root — as the inviter's record stands when the settlement grants, like the budget check
  above — the invitee's record is written with `memberSinceBlock` = the grant height and
  `memberBar = 0`: a member for life (`ARCHITECTURE → Earned, standing, and well-founded by age`),
  and not a root, because `invitedAtBlock` = the grant height as for every invitee. A member's
  invitee is written as a resident, `memberSinceBlock = 0` and `memberBar = 0`. The grant step
  records the invitee's absence as its pre-block state and adds it to the membership pass's touched
  set before the write, and the pass counts the conferral (→ Membership pass, case 4). Two invitees
  of one root in one block are granted in ascending invitee order and take the same age.
- **Engine inputs these rules need:** the invite-create arm reads
  `getIdentityRecord` for the uniqueness check and for the inviter's standing, and the network
  record for `D`; block application
  gains a settlement sweep keyed on `invitedAtBlock` —
  `getBondsSettlingAt`'s shape — and its grant step reads the inviter's record for the conferral.
  The arm's one karma-sum read is the spend rule's (→ Karma transition rules), and it needs
  no settle height.
- ⛔ **A bond leaves the floor.** A bond is a karma spend like every other that is not a post: what
  remains of the inviter's effective karma covers it and `KARMA_MINIMUM` beside it (→ Karma
  transition rules). A root's invites, which no budget counts, are bounded by this and nothing
  else.

### Karma transition rules

⛔ **The set of box types this arm admits as outputs is the TRANSITION set, and it is not the set
`totalKarma` sums** — see "Three karma sets, and none derives from another" under Status.
`karma_price` is in it — a post's price is a karma output of the post transaction — and in the
conservation set, and **not** in the supply set: it is karma on its way out of circulation. ⚠ **A
karma-bearing type may belong to neither**, so "which list?" is the wrong question: ask both
independently. A single shared list is what would put a box holding the maximum representable karma
inside the network's reported supply.

- **All karma inputs must share one owner.** The engine pins every karma
  *output* to `inputs[0].owner` and calls the violation "Karma cannot be
  transferred", and `validateTx` step 4 only requires a common `boxType` — so
  without this rule `[karmaA(10), karmaB(10)] → karmaA(20)` would validate:
  conservation holds, every output matches `inputs[0].owner`, and
  `checkAuthorization` gets the owner signature it wants from each of A and B.
  **B's karma would become A's.** Consensual, but karma is non-transferable
  *by rule* — a consensual transfer is still a transfer, and it prices off-chain.
- An owner's own box beside their income box is the legitimate two-input case
  (→ "An identity holds at most two karma boxes", below). The faucet's invite (`tools/faucet`,
  `karma → karma + bond`) is unaffected: every karma input it spends is its own.
- **Credits are deliberately exempt.** They are tradeable, so multi-owner
  credit inputs are an ordinary multi-party payment, not a leak.
- ⛔ **A karma output carries at least `1n`, and the change output is optional**
  (`TYPES_INTERFACE` → Box value domain: zero means no box). A spend whose karma
  inputs total exactly its cost — a like from a single 1-karma box, a thread from
  a 5-karma box, an invite or a vouch from a box of exactly its stake — emits no karma
  output at all, and the like shape is then the marker alone. No pin needs a
  karma output to name the owner: `bond.inviterId`, `vouch.voucherId` and the
  lock's `owner` bind to the karma **input's** owner, and the signature is that
  owner's. A withdrawal keeps its single karma output — its inputs are
  at least `1n`, so it is.
- ⛔ **A like is another's act.** The like arm refuses a `likeTarget` whose recorded
  author (→ Block Topology) is the karma inputs' owner — one check beside the marker's author check, so
  admission and block application refuse a self-like at the same site and no like of one's
  own post reaches `lifetimeLikesReceived` or `memberLikes` (ARCHITECTURE → Likes).

> ## ⛔ THE LIKE ACCRUAL MARKER IS AN EXEMPTION FROM THE RULE ABOVE, AND IT MUST NOT BEHAVE LIKE ONE
>
> A `LikeAccrualBox` is a **karma-bearing output earmarked for someone other than the input's owner**
> — precisely the shape *"Karma cannot be transferred"* exists to refuse. It is admitted because a
> like's cost must land somewhere nameable (`ARCHITECTURE` → The conservation axiom), and the marker
> is the only such exemption in the design.
>
> ⛔ **THE PIN IS THE WHOLE OF ITS SAFETY, AND NOTHING ANNOUNCES A VIOLATION FOR FREE.** An
> imbalance is self-announcing — conservation fires on it unconditionally. The marker **balances**,
> so no imbalance ever flags a malformed one, and the shape holds only because a rule states it and
> a test exercises it.
>
> **Both directions are required, and the second has no predecessor:**
>
> 1. `likeTarget` present ⟺ exactly one `LikeAccrualBox` output of exactly `LIKE_KARMA_COST` whose
>    `author` is the target post's recorded author (→ Block Topology); and `post` present with a
>    parent ⟺ exactly one of exactly `REPLY_AUTHOR_SHARE` whose `author` is the parent's, resolved
>    the same way (→ Post transactions);
> 2. **a `LikeAccrualBox` output present ⟺ exactly one of `likeTarget` present or `post` present with
>    a parent**, and the marker names the author that transaction pays, at that transaction's amount.
>
> ⚠ **Without (2) this is the `voucherId` defect above, in a new box.**
> `myKarma(K) → myKarma(K−n) + LikeAccrualBox(n, author=Bob)` **conserves**, carries no `likeTarget`,
> and pays Bob at settlement — *"a karma transfer with no invite — the property the whole invite/bond
> mechanism protects."* Same class, same severity, and it arrives with the type rather than later.
>
> ⛔ **No user transition admits a `LikeAccrualBox` as an INPUT.** Only the settlement transaction
> consumes one, so `author` is attribution and never authorization — the standing `BondBox` and
> `KarmaPriceBox` already have.
>
> ⚠ **The author is the one the post's confirmation recorded, never `dag_posts.author`** (→ Block Topology) — the
> rule §Likes already states, and the marker inherits it. A placeholder row carries a zeroed author, so a marker
> built from the wrong source would earmark karma to the zero key.

⛔ **An identity holds at most two karma boxes** — its **own box**, unmarked, and its **income box**,
marked `income` (`TYPES_INTERFACE → KarmaBox`) — at every block boundary. Three rules of the karma arm
hold a user transaction to it, on every row of the transition table:

1. **At most one karma output.** A spend returns its change in one box or in none.
2. **No karma output carries the mark.** An income box is the settlement's to make
   (→ The settlement transaction → "The income leg pays each owner once"). `jsonToTx` carries an
   output's `income` key through as it stands, so the key is refused and never dropped on the way
   in: the closed schema of a user transaction's karma output holds no `income` key (→ Output
   shape), and an output carrying it — `true` or `false` — answers `unexpected key 'income'` on
   the HTTP path as on the relay's and in a block, ahead of this rule.
3. **Every unmarked karma box the owner holds is among the inputs.** That is the owner's own box, or
   nothing: the income box may ride beside the own box, and is the only input of an owner who holds no
   own box.

The rest is block application's. The settlement emits at most one marked box per owner and consumes
the one it replaces; decay's squaring consumes both of an owner's boxes and emits one own box
(→ Karma decay); the invite grant and genesis make an own box for an identity that holds none. So
neither count passes one — by induction over blocks, from a genesis that satisfies it.

**Rule 3 is what keeps the own box single.** Without it an owner spends the income box alone, and the
change is a second own box — one more each time the settlement pays them.

**Nobody but the owner makes rule 3 refuse a waiting transaction.** An own box appears only by the
owner's own transaction, by the decay their own spend triggers, or by their invite. A payout lands in
the income box, which a spend naming the own box alone does not read. **A spend that names the income
box is the one a payout can outrun:** the settlement that pays the owner replaces that box, and the
spend's input is then a spent box.

**Every reader of an owner's karma relies on the bound.** The owner's range holds two boxes at most, so
the pre-body captures, a spend's valuation, decay's squaring and the cost gate's single-transaction
run each read two boxes per owner (`CONSENSUS_INTERFACE → The block's cost`).

⛔ **A karma spend is covered by effective karma, over the block's body as a whole.** A karma
transaction's **spend** is the summed value of its outputs that are not karma boxes — a thread's or a
burn's `karma_price`, a like's marker, a reply's price box and marker, a bond, a vouch stake.
Conservation makes it the karma inputs less the change; a consolidation, a claim and a withdrawal
spend nothing. What **remains** of the owner's effective karma where the transaction stands is

```
remaining = held − owed
held      = the summed value of the owner's unspent karma boxes — own and income — as the transactions ahead of this one have left them
owed      = face − effectiveKarma(face, record, height, decayCfg)    // face and record: the owner's, at pre-body state
```

and a transaction that spends is refused unless `remaining` covers it, by the measure the next lead
states. `owed` is the decay the owner owes at this height — what the block's settlement burns from an
identity whose karma the body moves and does not spend (→ Karma decay). It is read once, from the
state the block began with: a post ahead in the body advances the activity clock (→ Populating the
record), and a valuation read after it would find the owner fresh. Within a body the only karma that
reaches an owner's boxes is its own change — every settlement output follows the body — so `held`
falls by each transaction's spend and the bound is cumulative: an identity's spends in one block
total at most its effective karma at pre-body state, however many transactions carry them and
however small each is.

⛔ **Only a post spends the floor.** A thread or a reply — a transaction carrying `post` — is
admitted while `remaining ≥ spend`. Every other spend — a like, an invite, a vouch cast, a name
burn — is admitted while `remaining − spend ≥ KARMA_MINIMUM` (`decayCfg.karmaMinimum`): it leaves
the floor standing. The rule binds every identity, stale or not, so one holding `KARMA_MINIMUM` or
less posts and does nothing else with its karma
(`ARCHITECTURE → Karma decay → "The floor is the way back"`). A transaction that spends nothing is
not judged.

**Engine inputs the rule needs:** `getKarmaValue(owner)` answers `held` and
`getKarmaOwed(owner, height)` answers `owed` — on both paths through `consensus`'
`karmaOwed(face, record, height, decayCfg)`, the one implementation of the formula above. Block application answers `held` over the overlay —
the body as applied so far — and `owed` from its pre-body captures: the karma boxes and the record
of every identity the body touches, as the view holds them before the block writes
(`CONSENSUS_INTERFACE → Applying a block`). Admission answers `owed` from the confirmed state, for
`tip + 1`, and `held` as the confirmed sum less the spend of every pooled karma transaction of the
owner (`MEMPOOL_INTERFACE → Correctness gates`, `pendingKarmaSpend`): the pool's karma entries ahead
of a transaction are the body's transactions ahead of it (`MEMPOOL_INTERFACE → Ordering`), so
admission judges a transaction, at `tip + 1`, as a block at that height carrying the pool does. Both
are inputs of `validateTx`, in the deps of the HTTP routes and of the relay alike.

**`getOwnKarmaBoxIds(owner)` answers rule 3** of "An identity holds at most two karma boxes" — the
ids of the unmarked karma boxes the owner holds in the state the transaction is judged against. Block
application answers over the overlay, the body as applied so far, so a second spend in one body names
the first's change. Admission — the HTTP routes and the relay alike — answers over the pending view: confirmed
boxes and pooled transactions' outputs, less every box a pooled transaction spends
(`MEMPOOL_INTERFACE → getBoxWithPending`), so the own box of an owner with a pooled spend is that
spend's change, and an owner whose pooled spend returned no change holds none.

### Vouch transition rules

- **The voucher's karma balance is at least `VOUCH_MIN_BALANCE` at cast** — what remains of their
  effective karma (→ Karma transition rules), summed across their karma boxes, not the value of any
  single one. It is the floor every spend but a post leaves standing, and the stake:
  `KARMA_MINIMUM + VOUCH_KARMA_AMOUNT`. Enforced at block application like every other
  rule in this list, so it travels with the transaction rather than guarding one node's front
  door. The service layer applies the same threshold before pooling, which is a courtesy: a vouch
  that would be refused at apply is refused earlier, and refusing it earlier changes no verdict.
- **The stake is pinned at cast: `VouchBox.value == VOUCH_KARMA_AMOUNT`.**
  A vouch is one vote and always stakes exactly 1 karma (user decision,
  2026-08-07); conservation and `checkOutputValues`, which permits `0n`,
  bound the value no further.
- **`voucherId` is pinned at cast: it must equal the karma input's owner.**
  A `vouch` input's authorization requires a signature by the box's own
  `voucherId`, so a VouchBox carrying a *foreign* one is authorized by that
  foreign key:
  A stakes their own karma, B unvouches it, and the escrow matures to B.
  That is a karma transfer with no invite — the property the whole
  invite/bond mechanism protects.
- **The escrow records the actual staked value**, never the constant, and the
  settlement returns exactly that. With the cast pin the two always agree —
  recording the real value is what makes the round trip conservation-
  structural rather than true by coincidence.
- **A vouch cast is invalid while any unspent escrow names the voucher** —
  `hasActiveVouchEscrow`, keyed on the voucher alone because the escrow
  carries no target. This is what rate-limits **re-vouching** even though
  **stopping** is instant: the escrow stands until the settlement at
  `releaseAtBlock` spends it, and a new cast is barred while it stands, so the
  cycle rate is capped at one vouch per cooldown window however briefly each
  vouch is held — and the gate clears on its own, the settlement's spend being
  what `hasActiveVouchEscrow` stops seeing. Without the gate a voucher cycles
  cast → withdraw → cast and accumulates escrows at 1 karma each — cheap
  UTXO-set bloat.
- **The cast height is pinned inside a window.** `createdAtBlock` may not
  exceed the carrying height (step 6, universal) and may not lag it by more
  than `VOUCH_CAST_HEIGHT_WINDOW` (5) blocks. The escrow's release derives
  from this field, so a client free to understate it would shorten its own
  cooldown — **the derivation is only as honest as the field it reads.** A
  window rather than an exact pin keeps a pooled cast valid across a few
  blocks; the shortening it admits is bounded by the window's width.
  ⛔ **`VOUCH_CAST_HEIGHT_WINDOW` is protocol-level, the same on every
  network** — never a `NetworkProfile` field.
- **The cooldown runs from the cast**:
  `releaseAtBlock == vouch.createdAtBlock + vouchCooldownBlocks`, an exact
  pin. Deriving from the unvouch height instead restarts the cooldown at
  withdrawal, so holding an endorsement longer costs more lockup — backwards
  for a mechanic whose value is commitment. Exactness is legal here where the
  cast needs a window, because this derivation reads the consumed box alone
  and never the carrying height — the pin leaves an unvouch valid in every
  block. A vouch held longer than one cooldown yields an escrow born past its
  release height; the next block's settlement returns it — the commitment was
  served during the endorsement.
- **The escrow is committed state, and nothing node-local remembers
  anything.** It sits in the UTXO set and therefore in the `stateRoot`, so a
  node holds the obligation itself rather than a root it cannot interpret.
  The return is a settlement leg (§The settlement transaction): at most
  `MAX_ESCROW_RETURNS_PER_BLOCK` of the unspent escrows with `releaseAtBlock <=
  height`, read from pre-body state in ascending `(releaseAtBlock, box id)`, are
  inputs of the block's settlement, each one's value a karma output to its
  `owner`. No user transaction spends an escrow — `vouch_escrow` is block
  application's, like `bond`.
- ⛔ **Only a member casts.** The arm evaluates `member(voucher)` on the voucher's record as it
  stands at apply (→ Membership pass); a resident's cast is refused. A resident's endorsement of
  anyone is their likes.
- ⛔ **The target holds an `IdentityRecord`.** The `+1` below is a record write, and a record is
  the invite bar (→ Bond transition rules): a vouch naming an uninvited key would create its
  record and bar that key from ever being invited — one stranger's 1-karma stake locking anyone
  out. The arm admits no bare 32 bytes as a target.
- ⛔ **No self-vouch, at consensus.** A vouch toward oneself would be one counted endorsement
  toward the voucher's own bar and invite budget, so `vouch.targetId ≠ vouch.voucherId` is the
  arm's rule.
- ⛔ **One live vouch per `(voucher, target)` pair.** Distinct endorsers are the whole point of
  the bar, and a duplicate would count one twice; a cast is refused while an unspent `vouch` box
  carries the same pair. The pair-scoped cooldown — no re-vouch of the same target while its
  escrow stands — is the escrow gate above and stands beside this.
- ⛔ **The counter has two writers and one predicate.** `IdentityRecord.memberVouches` on the
  target counts the live vouches naming it that are *counted* — `counted(v → m) ⟺
  m.memberSinceBlock = 0 ∨ v.memberSinceBlock < m.memberSinceBlock`, two immutable ages
  (`ARCHITECTURE → Membership`). The cast's apply adds one iff counted; the consumption of a
  `vouch` box subtracts one iff counted — whichever transaction consumes it, the user's unvouch
  or the settlement's lapse leg — through one function that every consuming path calls. Fork
  rollback restores the record through the journal's `replaced` value, never by a second
  arithmetic step. Because the target's age is written only by the membership pass, after the
  transaction loop, and a voucher's age is strictly below any block it casts in, the predicate
  gives one answer for a box's whole life.
- **An unvouch consumes exactly one VouchBox and produces exactly one
  escrow**, enforced in `checkTransitions` — consuming several stakes in one
  transaction has no meaning in the design, so it is inexpressible rather
  than handled, the same reasoning as the bond settlement's single-input
  bound. There is no cap on a voucher's live vouches; the escrow gate above is
  what rate-limits re-vouching after any withdrawal.
- **An unvouch reads no membership, and a vouch box is consumed once.** A lapsed
  voucher withdraws their own vouch as a member does; where the settlement's
  lapse leg lists that vouch in the same block, the leg leaves it out
  (→ The settlement transaction, "The lapse leg leaves out a vouch the body
  spends").

### Username transition rules

The name is a box (`TYPES_INTERFACE → UsernameBox`); these are the rules the two arms above enforce and
the state they read and write (→ Username records):

- **The claim** reads two records and writes two. Valid iff the name record for `canonical(name)` is
  absent and the holder record for the output's `owner` is absent — the absent holder record *is*
  "available, holding none". Apply writes the name record (the box id) and the holder record
  `{ claimAvailable: 0, boxId }`, and inserts the store row. **Having karma is proven by the input**: the
  claim spends karma the owner holds and returns it as change, so no balance read exists and a fresh
  invitee qualifies from the grant.
- **The burn** consumes the name box and pays. Valid iff the `username` input's `owner` is the karma
  inputs' owner — the box is soulbound, no other key spends it — exactly one `KarmaPriceBox` of exactly
  `USERNAME_BURN_PRICE` is output, and no `username` box is. Apply removes the name record and the
  holder record — the absent meaning: claim restored, holding none — and deletes the store row. The
  price box leaves with the block's settlement as a post's does (→ The settlement transaction).
- **Nothing else consumes or outputs a `username` box.** No transfer: a `username` output whose
  `owner` is not the karma inputs' owner is refused by the claim arm, and a `username` input in any
  shape but the burn's is refused by step 9. A sale is a later unit (`ARCHITECTURE → Deferred to future
  protocol versions`).
- **Within a block, the first claim of a canonical name wins.** A block applies its transactions in
  body order against the evolving state, so a second claim of the same name — or a second claim by
  the same identity — fails its absence check and **the block is invalid**, as a double spend is. The
  creator never builds one: admission refuses the second claim (`MEMPOOL_INTERFACE → Correctness
  gates`, `hasPendingClaim` and `hasPendingClaimBy`).
- **The holder record carries a bit this unit never sets.** Its value is `claimAvailable ‖ opt(boxId)`;
  this unit writes only `{ 0, boxId }` and removes the record at a burn. The bit is laid out now so the
  marketplace unit, which writes `{ 1, boxId }` (bought while the claim stood) and `{ 0, none }` (sold,
  no free claim), moves no leaf layout — a leaf layout change after leaves exist is a committed-byte
  move (`ARCHITECTURE → Deploy gate`).

### Backer transition rules

A stake is a box (`TYPES_INTERFACE → BackerStakeBox`), seeded at genesis and never created by a user
transaction; the unstake is its one transition and the marker (→ BackerUnstakeBox) its one product
(`ARCHITECTURE → The backer pool`):

- **Exactly one stake input, and the owner signs.** `AUTHORIZATION` for `backer_stake` is the owner's key,
  the karma row's requirement; a second stake input is refused by the arm — one stake per owner, one
  transition per stake.
- **Weight is conserved by the arm, not by step 7.** `value` is the structural `0n` on the stake, the marker
  and the successor — the arm refuses any other, as the claim arm refuses a username's — so conservation sees
  `0 == 0`; the arm pins `marker.weight + (successor?.weight ?? 0n) == input.weight`, both weights at least
  `1n`: zero weight means no box, the value-domain rule one field over. Both outputs name the input's `owner`;
  a foreign owner on either is refused.
- **A partial unstake retires at least `BACKER_UNSTAKE_MIN_PCT` of the stake**: `marker.weight × 100 ≥
  input.weight × BACKER_UNSTAKE_MIN_PCT`. An unstake is a karma-class pool entry that pays nothing
  (`MEMPOOL_INTERFACE → Eviction`), so without a floor a stake of `w` is `w` free transactions; with it a stake
  drains in at most `⌈ln w / ln(100 / (100 − BACKER_UNSTAKE_MIN_PCT))⌉` partial unstakes, and a full unstake
  always passes.
- **Counts no actor** toward the inclusion bonus (`MINING_INTERFACE → Coinbase Application`): its input is
  not a karma box, and `actorOf` answers null with no arm of its own.
- **Apply writes boxes and nothing else.** No identity record moves — `lastActivityBlock` is a post's
  (→ Populating the record) — and no clock starts. The marker leaves with the block's settlement, which pays
  the release from pre-body state (→ The settlement transaction).
- **Nothing else touches the three types.** A `backer_stake` output on a transaction whose input is not a
  `backer_stake` box is refused by that input's arm (the karma arm's allowlist, the credit arm's `credit`/`fee`
  pair); `backer_pool` is a protocol output no user transaction may emit (→ Output shape); a `backer_unstake`
  or `backer_pool` input is `BLOCK_APPLICATION_ONLY`. Genesis is the only creator of a stake (→ The genesis
  state root is checked fail-stop), the settlement the only spender of the marker and the pool.
- **A second unstake of one stake box is the pending-spend conflict** every transaction meets at admission
  (409); a partial unstake's successor is spendable the block after it lands, like any output.

### Membership pass

Membership is a predicate on the identity record — `member(m) ⟺ memberSinceBlock > 0 ∧
memberVouches ≥ memberBar` (`ARCHITECTURE → Membership`) — and the pass is the bookkeeping that
sets the two immutable fields at an earned set, counts a conferred one where the settlement's grant
step wrote them (→ Bond transition rules), and keeps the network record's `N` equal to the number
of identities the predicate holds for. **It moves no value.**

**Where it runs.** Block application's end-of-block order is pinned: the transaction loop → the
settlement transaction → the like counters → **the membership pass** → the decay clocks (→
Per-block like settlement). The pass therefore sees every `memberVouches` write of the block —
casts in the loop, consumptions in the loop and in the settlement's lapse leg — and every
`memberLikes` write.

**What it reads.** `N`, `D(N) = max(1, icbrt(k · N))` and `Y(N) = MEMBER_LIKES_MULTIPLIER · D(N)`
from the network record of **pre-body** state — one read, so two crossings in one block face the
same bar, and the same on both sides (→ "Every state-derived quantity is derived from pre-body
state"). `k` is the profile's `membershipBarMultiplier`; `icbrt` and `membershipBar` are
`@dagsocial/types` exports (TYPES_INTERFACE → Membership), the one implementation every reader of
`D` calls.

**Over whom.** The identities the block touched — every vouch target whose box was cast or
consumed this block, every author whose `memberLikes` rose, every invitee the settlement granted —
in ascending identity hex. For each, `member(m)` is evaluated on the record as it stood before the
block's writes and as it stands after them. **A record the block first wrote has no pre-block
state, and the pass reads none:** the grant step records the absence before its write, and
`member` is false on an absence — never evaluated on the record the grant left, which would read a
conferred member as one that was already there:

1. `memberSinceBlock = 0`, and now `memberVouches ≥ D(N)` and `memberLikes ≥ Y(N)` → **set**:
   `memberSinceBlock = height`, `memberBar = D(N)`, every other field carried through; `N + 1`.
2. `memberSinceBlock > 0 ∧ memberBar > 0`, a member before the block and not after → **lapse**:
   `N − 1`, and nothing else is written — the predicate is the state, and it turned false at the
   consuming transaction's apply.
3. `memberSinceBlock > 0 ∧ memberBar > 0`, not a member before and a member after →
   **re-qualified**: `N + 1`. The age and the bar are untouched.
4. `memberSinceBlock > 0 ∧ memberBar = 0`, and not a member before the block → **conferred**:
   `N + 1`, and nothing is written — the settlement's grant step wrote the age and the bar, because
   the bond's inviter is a root (→ Bond transition rules). A root cannot reach this case: its
   record is seeded at genesis, and it is a member before every block; with bar 0 neither can lapse.

`N` is written once, at the end, through `putNetworkRecord`; every record write goes through
`putIdentityRecord`. Both are journalled, so a reverted block restores every record and the
network record exactly (→ Block Journal).

**The same-block cases, stated.** A cast and its target's set in one block: the cast applies in
the loop with `m.memberSinceBlock = 0`, so it is counted, and the set writes an age strictly
above the voucher's — a voucher was a member at apply, so its own age is at most `height − 1`,
or the genesis mint height for a root — so `counted` is unchanged after the set. A voucher's own
set and its cast in one block cannot occur: the cast requires `member(voucher)` at apply, before
the pass. Two sets in one block take the same age and do not count for each other from then on,
and neither has ever counted toward the other: a non-member cannot cast. A root's age is the
genesis mint height; a non-root's record is first written by a settlement grant at that height
or later and can be vouched only from the following block's body, so every set height is strictly
above every root's age. A root's invitee is granted with the age `height` and is a member from the
next block's body on: it can be vouched only from then, as any invitee, and its own cast needs
`member(voucher)` at apply, which holds from that block; two invitees of one root granted in one
block take the same age and never count for each other, as two sets in one block do not.

**The cascade is one generation per block, and the pass is why.** A lapse in this block's pass
makes the lapsed member's vouches eligible for the lapse leg of the **next** block's settlement
(→ The settlement transaction), which consumes them and lowers younger members' counts, whose
lapse that block's pass records; the following settlement withdraws theirs. A counted vouch
always runs old → young, so the cascade terminates and never reaches a root.

### Karma decay (virtual, squared on touch or payment)

Decay is a **valuation over committed state**, applied at every
karma-sufficiency read; face values move only when a block's body touches the
identity or its settlement pays it, and then only through that block's settlement transaction
(`ARCHITECTURE` → Karma decay is the model's one statement). The derivation
produces one per-identity leg shape — consume the identity's
post-body karma boxes, re-emit effective to the owner and the remainder to the
pool — with the trigger being **touch or payment**, never a per-block walk. See
`decay.ts`. The read API reports the same valuation: `GET /karma/:userId` carries it as
`effective` (→ UTXO queries).

**The leg is two inputs at most and one output.** An identity holds an own box and an income box and
no third (→ Karma transition rules → "An identity holds at most two karma boxes"); the squaring
consumes both as the body leaves them and emits one own box, unmarked, of the effective value — which
is valued over the two together. **An identity paid in the block that squares it** ends the block
with that own box and a new income box: the squaring took the old one, so the income leg names no
input for it (→ The settlement transaction → "The income leg pays each owner once").

**The valuation function and its two helpers are `@dagsocial/types`'** — `effectiveKarma`, `owedPeriods`,
`decaySettledThrough`, `DecayCfg` and `decayCfgFor` (`TYPES_INTERFACE → Identity record and karma valuation`) — and `decay.ts`
holds the execution: `karmaOwed`, `deriveKarmaDecay`, `commitDecayClocks`, the deps, the leg. `loadConfig` builds its `DecayCfg`
through `decayCfgFor(profile)`, and the sites that pass a cfg on pass the one it built. **One implementation**: the
settlement's decay, the spend rule's `owed` (`karmaOwed`, the face less it), the read API and a light client
reproducing `effective` from a proven face total and a proven record call the same function, and an inline copy
anywhere is the mirror defect class.

The clock is the `IdentityRecord` (Store Interface → Identity Records):

```
clockStart     = max(lastActivityBlock + staleThresholdBlocks, lastDecayBlock)
owedPeriods    = floor( (height − clockStart) / interval )
effective      = owedPeriods > 0 ? clamp(faceTotal − owedPeriods · decayAmount) : faceTotal   // never below min(faceTotal, KARMA_MINIMUM)
settledThrough = clockStart + owedPeriods · interval   // what a squaring at `height` writes as lastDecayBlock
```

**Decay starts at the grace window's end, and from nothing.** An identity last active at `A` owes nothing through
`A + staleThresholdBlocks`, and its first period at `A + staleThresholdBlocks + interval`: the window costs nothing,
and every interval after it costs `decayAmount` — never the window's worth at once (on testnet and mainnet, nothing
for 28 days, then 5 a day; user, 2026-10-17).
Once a squaring has settled past the window's end, `lastDecayBlock` is the start. Staleness needs no predicate of its
own: `owedPeriods > 0` holds only past the window, on every record, `EMPTY_IDENTITY_RECORD` included.

**A squaring writes the height it settles through, never its own height.** A squaring at `h` charges `owedPeriods`
whole periods and writes `lastDecayBlock = settledThrough` — so the part of a period that has run at `h` stays owed and
the next squaring counts it. Writing `h` would forgive that part at every squaring, and an owner timing their own spends
just short of each second period's end would pay one period in two.

**A block squares every identity it touches or pays.** The squared set is the owners whose karma boxes the body's
transactions consume, and the owners the settlement's income leg pays — a like or reply payout to an author, the
vested part of a settling bond to its inviter, a returning escrow to its owner (→ The settlement transaction → "The
income leg pays each owner once") — each owner once, over the karma boxes the body leaves them, read pre-body as every
state-derived quantity is. **A paid owner is squared before the payment lands**: a squaring that burns consumes their
income box with their own box, and the income leg pays them into a new income box (→ "An identity paid in the block
that squares it" above); one that burns nothing is the clock write alone, and the income leg consumes their income box
as it does anyone's. Either way what a block pays a stale identity owes nothing for the time before it — only the part
of a period already running at the block, as every squaring leaves it (→ "A squaring writes the height it settles
through, never its own height").
The set is known before the body applies — the payouts follow from the body's markers and the carry boxes, the vests
and the escrows from the capped pre-body reads — and producer and applier derive it with one function
(`CONSENSUS_INTERFACE → The settlement build`).

**The floor forgives what it stops.** Every squaring of an identity whose `owedPeriods > 0` writes `lastDecayBlock =
settledThrough`, whatever the floor let it burn: the full `owedPeriods · decayAmount`, a burn the floor cuts short, or
nothing at all — an identity at or below its floor, an owner holding no karma box. The periods past the floor are
settled, never carried, so an identity owes nothing for its time at the floor, and karma that reaches it later is
valued from the block it lands in (user, 2026-10-28). **A squaring that burns nothing is a clock write and no leg**:
the settlement names none of its boxes.

**The clock reads the record.** `lastActivityBlock` is the height of the owner's most recent post transaction — a
thread or a reply (§Populating the record) — so the window is "no post within `staleThresholdBlocks`".

**`owedPeriods` changes, deliberately — one accepted exception to D10.** The old
code measures from the **oldest** non-decay box (falling back to the youngest
when all are decay-burn). The record measures from the **most recent** activity.

The two were held equivalent on the premise that forced
consolidation means one karma box per owner so oldest == newest. **That premise
is false:** what the settlement pays an owner lands in their income box, beside
their own box (→ Karma transition rules) — so two unspent non-decay
karma boxes at different heights is ordinary, and the two formulas then
disagree. Measured: a burn of 45 under the old rule, 30
under the new.

The new behaviour is the intended one — "time since you were last active" is
what a decay clock means, and measuring from the oldest surviving box is an
artifact of reading box ages rather than a clock. **User-accepted 2026-08-05**,
taken deliberately pre-network rather than discovered later. Pinned by
`test/fixtures/decay-divergence.json`.

The record is populated at the producing paths: `lastActivityBlock` on the
owner's own post transaction — **no other spend is activity, and received value (a
like payout, a vesting return, a settlement re-emit) is not either; nothing but a
post resets the clock** — and `lastDecayBlock` when a squaring fires, to the height it settles through.

---

## Box Identity and Mint Provenance

Every box id derives from its creating transaction (`TYPES_INTERFACE.md` → BoxId), and almost
every box block application creates is an output of the block's settlement transaction — a real
transaction whose outputs take ordinary transaction-derived ids. **Exactly one producer class
creates boxes with no transaction behind them**, and only it derives a synthetic id per mint
*event*:

- **genesis seeding** (`store/system.ts`) — the store is seeded before any block exists.

```
mintTxId = blake2b512( MINT_ID_DOMAIN ‖ lp(genesisProof) ‖ vlqU(height) ‖ enum8(reason) ‖ lp(subject) )[0:32]
boxId    = blake2b512( BOX_ID_DOMAIN ‖ boxRecordBytes(candidate, mintTxId, index) )[0:32]
```

Box derivation is then identical to the user-transaction path — one derivation,
not two.

**Every mint id opens with the chain's genesis proof.** `genesisProof` is the profile's `genesisProofPayload`,
decoded — the bytes the proof box holds. `seedGenesisState` reads it off the profile once and hands it to every
mint site, and `mintTxIdFor` is the one place it reaches the derivation (`TYPES_INTERFACE → Mint identity`).
**Two chains share a genesis box only if they share a payload**, so a transaction signed on one names inputs
no other holds: every user transaction spends a box (`validateTx` step 1), and every box descends from a
genesis mint.

### The subject encoding rule

> **Every per-reason `subject` encoding MUST be fixed-length or
> self-delimiting** — and the reason is the subject's own INTERNAL structure, not
> its boundary. `computeMintTxId` writes `lp(subject)`, so one whole subject can
> never be confused with another; what `lp` cannot do is separate the **parts** of
> a multi-part subject, which it wraps as one opaque run — were any part of one
> variable-width, two different part-tuples could concatenate to the same bytes
> and collide inside one reason. Every subject in the table below is a single
> fixed-width field, so the rule holds by construction today; it binds any future
> multi-part subject.
>
> *Across* reasons uniqueness holds unconditionally, because `enum8(reason)` is a
> single distinguishing byte ahead of the subject. `@dagsocial/types` cannot
> enforce the within-reason half: it takes `subject: Uint8Array` and the caller
> owns the bytes. **This contract is the other half of that guarantee.**

Two byte-form rules, both inherited from `TYPES_INTERFACE.md` → Pinned byte
forms, so a mirror implementation derives the same ids:

- a value typed as a **hex string** (`PostId`, `TxId`) enters as the UTF-8 bytes
  of its hex text, never as decoded bytes;
- a value typed as **`Uint8Array`** (`UserId`, pubkeys) enters as its raw bytes.

### Reason and subject table

| `reason` | Subject | Encoding | Bytes | Site |
|----------|---------|----------|-------|------|
| `genesis` | which genesis box | `u32BE(k)`: `0` = faucet karma stake, `1` = faucet credits, `2` = genesis proof, `3` = emission, `4` = karma pool, `5` = backer pool | 4 | genesis seeding — `ensureSystemKarmaBox` / `ensureFaucetCreditBox` / `ensureGenesisProofBox` / `ensureEmissionBox` / `ensureKarmaPoolBox` / `ensureBackerPoolBox`. Selectors `0` and `1` exist only where the profile names a faucet identity; `2`–`4` on every network; `5` where the backer table is non-empty (`ARCHITECTURE → Genesis`) |
| `genesis-committee` | the committee member | raw | 32 | genesis seeding — `seedGenesisCommittee`, one karma box per `genesisCommitteeKeys` entry, drawn out of the pool |
| `genesis-backer` | the backer | raw | 32 | genesis seeding — one `BackerStakeBox` per `backerTable` row, the row's key as the subject (`TYPES_INTERFACE → BackerStakeBox`). A backer who is also a committee member holds two boxes under two reasons, so the two synthetic ids never meet |

**Three reasons, and the set is closed by the one producer class.** A settlement output needs
no reason — it has a transaction — so a new reason enters only with a new genesis box or a new
conserving-in-place direct producer, of which there are none. Tags are `@dagsocial/types`' (`MINT_REASON`); this table
deliberately does not repeat them. **Reasons retired before mainnet are deleted outright —
numbers and names both free, no reservation list** (user, 2026-08-19); a **live** tag is never
renumbered (TYPES_INTERFACE → Primitives).

**Why `(height, reason, subject)` cannot repeat, per row.** Genesis seeding runs once, on an empty store; each
`genesis` selector names exactly one box, a committee key appears at most once in
`genesisCommitteeKeys`, and a backer key at most once in `backerTable` — the seeder refuses a duplicate before
the root is compared. `genesisProof` is one value for the whole seeding, so it separates chains and no two
mints of one.

⛔ **One `genesis` selector names ONE box.** N boxes under one `k` would derive one synthetic
txId, one `computeBoxId` preimage, and the second insert violates `UNIQUE(tx_id, output_index)`
— which is why committee seeding is keyed on the **member**, the shape any per-recipient mint
takes. A 32-byte subject under `genesis` itself would also be injective (`lp(4)` and `lp(32)`
differ in their first byte) and is still wrong: the row says 4 bytes, and a
correct-but-undescribed encoding fails no test and rots on its own schedule — the defect class
this table exists to prevent.

**No reason increases karma supply.** Supply is fixed at genesis: the `genesis` rows are its
creation and `genesis-committee` grants are drawn out of the pool in the same seeding. Everything that moves value
after genesis is either a user transaction or the block's settlement transaction
(`ARCHITECTURE` → UTXO conservation), and neither needs a mint reason: their outputs carry
ordinary transaction ids.

⛔ **Value movement is never a call site's discipline.** The one operation that moves karma —
the settlement transaction — names source and destination in one operation and fails closed:
a settlement that does not conserve is a rejected block. Every path that touches the pool, the
emission box or the treasury is the settlement's, and no path conserves inside itself outside
it. **The property is the primitive's, not its callers'** — the same standing `consumeBox`'s
liveness check has.

⚠ **The conservation invariant holds at every height and between every pair of transactions
inside a block:** `sum(every karma-bearing box) + pool` is constant from genesis
(`ARCHITECTURE` → UTXO conservation; `test/services/conservation-axiom.test.ts` asserts it
across an applied chain). ⚠ **It is a DIFFERENT sum from `getTotalKarma`**, which reports
circulation and excludes the pool deliberately; asserting either against the other is an
error.

Three rules about subjects that are decided, not open:

- **Distinct recipients-at-height need distinct `(reason, subject)` pairs.** No live instance
  shares a height and a subject across two reasons; the rule binds the next producer class.
- ⛔ **Prefix-freeness of reason strings does not hold, and nothing rests on it.** `genesis` is a
  proper prefix of `genesis-committee`. **The reason reaches the preimage as `enum8(reason)` —
  one byte from a closed table — never as its string**, so cross-reason injectivity is
  structural and the strings carry none of it. The types test pins the loss deliberately, with
  `genesis-committee` as the named witness, beside the distinct-txId assertion that demonstrates
  the tag carrying injectivity.
- **Every "covers every `MintReason`" list is keyed on the type**
  (`Readonly<Record<MintReason, …>>` / `satisfies`), so an omission is a compile error. A list
  of "every X" that is not derived from X's type is a manual copy of a type definition and
  drifts silently — a test *named* for coverage is the most dangerous form, because the name is
  what stops anyone checking. When a contract says a property is pinned "over the whole" of
  something, that is a claim about a *type*; verify the test is keyed on one.

Every encoding above is **fixed-length**, so the rule holds by construction
rather than by inspection.

⚠ **`genesis` deliberately does not use ASCII tags** (`system-karma` and the like). Those are
variable-length and neither self-delimiting nor fixed — merely *prefix-free*, which happens to
suffice for a small set but is not a property the rule can check per encoding. A `u32BE`
selector satisfies the rule outright, and adding a genesis box costs one integer, not a
re-examination of prefix-freeness — which is exactly what the emission box's selector `3` and
the pool's `4` cost.

### `index` is always 0 for mints

Each mint event emits exactly one box, so its `index` is `0`. Genesis seeding is one event
per selector and one per committee member. The `index` field exists so mint and transaction derivation
share one code path.

### Which producers attach provenance, and which deliberately do not

A box gets provenance **where it is stored**, not where it is first constructed.

- **Mint sites** derive a synthetic txId from their `MintContext` and the chain's genesis proof,
  and use `index` 0.
- **The apply path** materialises transaction outputs through the single
  `materializeOutput(box, txId, index)` rule — both the mempool path
  (`validateTx`) and the block-embedded path go through it, so there is one
  materialisation rule rather than two chances to place the keys differently.
- **Builders that predict an output's id for the client** — `invites.ts`'s
  `bondBoxId` — materialise through the same helper, because the predicted id is
  acted on by clients and must match what block application later derives.
- **Builders that only hand a transaction to the mempool** — `routes/utxo.ts`,
  and every external client (the web client, the faucet) — attach
  **nothing**. They insert no box; `UtxoTransaction.outputs` is
  `BoxCandidate[]`, which has no provenance keys to carry. Their boxes get
  provenance when block application materialises them.

`u32BE` is **exported from `@dagsocial/types`** (phase G1) and
`mint-provenance.ts` imports it; it previously kept a local mirror, and a silent
divergence between the two would have moved mint txIds — and therefore box ids —
with nothing to catch it, while this contract's own subject table mandates the
encoding. One implementation feeds both derivations.

### Phase G checklist — LANDED (phases G1–G3b)

Obligations accumulated across phases B–D and were stated where they were found,
which is right for context and wrong for not missing any. All nine are done;
kept here as the record of what closed, and where the reasoning lives.

**Format tightening**

1. ✅ `computeBoxId` **is** `computeCandidateBoxId(box, box.txId, box.index)`, and
   `TX_ID_DOMAIN` is applied to `computeTxId` — including in the demo UI, in the
   same commit. There is now exactly **one** implementation of each: node's
   `utxo-engine.ts` carried a second `computeTxId` (its own cbor-x `Encoder`,
   the id-only strip in its **sixth** location) which produced the hash
   *signatures were verified against*; applying the domain tag to types alone
   would have left builders signing a tagged id while the engine verified an
   untagged one. Deleted in G3b.
2. ✅ `txId`/`index` required on `BoxBase`; `UtxoTransaction.outputs` is
   `AnyBoxCandidate[]` (`TYPES_INTERFACE.md` → BoxId for why that is not the
   base `BoxCandidate`). `id` stays optional, deliberately — same reference.
3. ✅ Phase G deleted `createdAtBlock` and `lastTouchBlock` from the box protocol.
   `lastTouchBlock` and its `last_touch_block` column are gone for good: no reader
   anywhere, only the INSERT that wrote it. ⚠ **`createdAtBlock` RETURNED, and only
   its deletion was reversed.** It is a box field again — creator-declared content in
   the shared prefix, restored once the decay clock stopped reading it, which is what
   made a client-declared height untenable in the first place (`ARCHITECTURE` →
   Ergo-Adopted Invariants carries the reversal and its premise; `TYPES_INTERFACE` →
   "createdAtBlock is a box field, and it is CREATOR-DECLARED" carries the rule, and
   the obligation every deriving rule owes). The `created_at_block` **column** stays,
   filled from the box's own field.
4. ✅ `utxo_boxes.tx_id` / `output_index` are `NOT NULL`, in the same commit as
   the box-field deletions. That grouping earned itself twice over: it avoided
   editing ~190 fixtures twice, **and** NOT NULL turned out to be the only thing
   that fails loudly. `TextEncoder` encodes `undefined` as zero bytes and `u32BE`
   maps it to the sentinel, so a box with missing provenance derives a stable
   *wrong* id rather than throwing — invisible in the one phase where every
   golden legitimately moves. `box-provenance.test.ts`'s nullable-pinning cases
   were deleted, not repaired.
4b. ✅ The store schema counter moved 0 → 1. **The counter no longer exists** —
   see § No store schema version, and none is owed.

**Correctness debts that only became enforceable here**

5. ✅ **Canonical key ordering in both encoders**, plus the demo UI's. Retires
   hazards 1b and 1c. `post_lock`'s producer-vs-`rowToBox` divergence is fixed
   **by the sort, not by reordering that site** — a producer can no longer get
   key order wrong because it no longer chooses it.
6. ✅ Attach-provenance-before-deriving-the-id is now testable, and tested:
   `computeBoxId` observes `txId`/`index`, so the two orders are no longer
   byte-identical.
7. ✅ `insertBox` fills the `created_at_block` **column** from the box's own
   `createdAtBlock`; the **activity clock** is block application's, taking the
   open journal's height when a karma-spending user transaction applies — two
   heights answering two questions (§Populating the record). Outside a journal —
   genesis and bootstrap — there is no clock to advance.

**Blockers, both cleared before G3**

8. ✅ `settlePruneUtxo` mint reasons (G2).
9. ✅ `u32BE` exported from `@dagsocial/types` (G1).

### What G3 changed that was NOT on this list

**A bond names no box at all.** A box id in a **content** field is circular under
the provenance derivation: the id derives from the creating `txId`, and a content
field sits inside the bytes `computeTxId` hashes. Measured: no fixed point exists.
The no-circularity argument for provenance-derived ids covers *provenance* fields —
they sit outside the bytes `computeTxId` hashes — and does not reach a content field.

The pairing needs no reference of either kind. **An address may be invited only
once**, so `inviteePublicKey` — which the invite and the bond both carry, pinned
equal at creation — names exactly one live pair. That is what an id or an index
was for, obtained from a field the boxes need anyway. It also makes a bond that
names *someone else's* invite inexpressible, which the index form achieved
structurally and the original id form did not achieve at all.

**The demo UI predicts no id for invites** — with nothing to reference, there is
nothing to predict. The unlike path still genuinely predicts, and is the only flow
that does.

### A frozen golden cannot defend a property

Found by G3b's mutation battery and general beyond this spec. Dropping
`TX_ID_DOMAIN` was killed only by three frozen-constant assertions. A golden
catches a removal **only because the golden was regenerated after the change**,
so the assertion is "this id equals this number" and the natural response to it
failing is to update the number — which is exactly what a phase that legitimately
moves every golden invites.

**A property needs an assertion that does not depend on the current output.** The
working shape is an *independent recompute*: write the preimage out from the
contract text and compare, rather than calling the function under test. Applied
to the domain tags in `types/test/utxo.test.ts`, alongside distinctness and
prefix-freeness over the tag set.

### Discriminants are semantic, never positional

A mint's identity MUST NOT derive from its position in the journal, the block,
or any iteration order. Position-derived identity would put ordering back into
*identity* — worse than an unsorted AVL feed (ARCHITECTURE → AVL+ State Root),
because a feed is sorted at one boundary, whereas an order-dependent id is
baked into committed state and unrecoverable.

**Adding a mint reason** therefore requires three things in one unit: the ASCII
tag added to `MintReason` in types, a fixed-length or self-delimiting subject
encoding added to the table above, and an argument at the call site that
`(height, reason, subject)` cannot repeat.

---

## Ordering Block Creator Contract

`startBlockCreator()` / `stopBlockCreator()` / `rebuildTemplate()` /
`createOrderingBlock()` / `getCurrentTemplate()` / `clearTemplate()` /
`submitMinedBlock(powNonce, height)`

### The settlement transaction

**One per block, covering both ledgers, and it is the LAST entry in `utxoTxIds`** — that is the
whole of how it is identified (`@dagsocial/validation` refuses a body with no last entry;
what the settlement contains is consensus and is this section's). It is the **only** spender of
the karma pool, the emission box, the treasury box and the backer pool box, and the only consumer of fee
boxes and unstake markers.

| | |
|---|---|
| **Consumes, in this order** | the emission box (when this height releases) · the treasury box (when this block accrues to it) · the backer pool box (on every block inside the accrual window, and on every block whose body carries an unstake — MINING_INTERFACE → The backer pool) · every `BackerUnstakeBox` the body's transactions created, in committed transaction order · every `LikeAccrualBox` marker the block's like and reply transactions emitted, in committed transaction order · every `KarmaPriceBox` the block's transactions created — a post's price or a burn's (→ Username transition rules) — in committed transaction order · the carry box of every author the block credits, ascending author hex · **at most `MAX_BOND_SETTLEMENTS_PER_BLOCK`** `BondBox`es whose invitee's `invitedAtBlock` is at or before `height − inviteProbationBlocks` in pre-body state, ascending `(invitedAtBlock, box id)` · **at most `MAX_ESCROW_RETURNS_PER_BLOCK`** `VouchEscrowBox`es at or past their `releaseAtBlock` in pre-body state, ascending `(releaseAtBlock, box id)` · **at most `MAX_LAPSE_WITHDRAWALS_PER_BLOCK`** `VouchBox`es whose `voucherId` is not a member in pre-body state, voucher by voucher and each voucher's in target order, less those the body spends · the karma boxes decay charges — two at most per owner · the income box of every owner the block pays, ascending owner hex, less a box the body spends or decay charges · the karma pool box (when this block draws or returns) · every `FeeBox` the body's transactions created, in committed transaction order |
| **Emits, in this order** | the successors of the four protocol boxes — emission, treasury, backer pool, karma pool · the invite grants, each the invitee's own box · the carry successor of every author the block credits, ascending author hex · one `VouchEscrowBox` per lapse withdrawal — the vouch's value, `owner` its voucher, `releaseAtBlock = vouch.createdAtBlock + vouchCooldownBlocks` · decay replacements, each the owner's own box · one income box per owner the block pays, ascending owner hex — the like payout, the vested part of each bond settling to them and each escrow returning to them, summed onto the income box consumed · one credit release per `BackerUnstakeBox` whose release is positive, in committed transaction order — `value` the release, `owner` the marker's, no lock, `createdAtBlock` the height · the coinbase's single credit output |

⛔ **A leg the body does not drive is capped, and the remainder waits.** Bonds, escrows and
lapsed vouches are read from chain state, so no producer can shrink them by selecting a
smaller body; each takes at most its cap per block in the stated total order — the order key is
unique, so every verifier takes the same items — and a candidate stays eligible **at or past** its
height until a block consumes it. A consumed candidate leaves the queue by being spent — there
is no cursor to store. **One candidate has a second spender**: a `vouch` box is its voucher's to
unvouch (→ Vouch transition rules), and the lapse leg leaves out a listed vouch the body spends
(→ "The lapse leg leaves out a vouch the body spends"); a bond and an escrow are block
application's alone. ⚠ **The three caps and the empty-body settlement are the liveness
relation** (`TYPES_INTERFACE` → Size caps): whatever the chain state holds, the settlement of an
empty body fits `MAX_SETTLEMENT_BYTES`, so a block exists at every height.

⚠ **The backer leg reads PRE-BODY state and the body's markers, and its arithmetic is
`MINING_INTERFACE → The backer pool`.** The pool box is captured before the apply loop on both sides, like
the escrows and decay; the unstake list is `body.unstakes`, filled by `contributeToBody` from every
`backer_unstake` output in committed order — the producer's `predictSettlementBody` and the applier's §11a
read the same outputs. Each marker is an input; each positive release a derived credit output with no lock;
the pool successor a derived output beside the emission's and the treasury's. The leg is body-driven, so it
needs no cap: the producer keeps it inside `MAX_SETTLEMENT_BYTES` by selection, and
`settlementMarginalBytes` reserves one input and one credit output per marker — the output unconditionally,
since a release's sign is not readable from the transaction's bytes.

⛔ **The two orders are consensus.** `derive()` builds the input list and the output list leg by leg in exactly these sequences, and a verifier recomputes both and compares the block's settlement to them position by position — the input list whole, the derived outputs element-wise; the coinbase is constrained, never derived (→ "Determinism is this mechanism's whole risk", the derived / producer-chosen table, where output ordering is a derived field). A leg moved is every settlement's bytes moved, on both sides identically. `consensus/test/settlement-leg-order.test.ts` pins both sequences with one fixture that fires every leg at once.

**The settlement declares the block's era.** `derive()` stamps `protocolVersion:
protocolVersionAt(schedule, height)`, and the verifier refuses a settlement declaring any other — the
envelope check every embedded transaction passes at the block's height (`verifyTxProtocolVersion`), and
the settlement's own comparison. The byte probe that prices a settlement stamps the same era, so a version
wide enough to widen the VLQ is measured rather than assumed.

⚠ **The escrow leg reads PRE-BODY state, and returns at or past `releaseAtBlock`, not at it.**
The settlement of height `h` consumes **at most `MAX_ESCROW_RETURNS_PER_BLOCK`** of the unspent
`VouchEscrowBox`es with `releaseAtBlock <= h` that exist in the state the block builds on, ascending
`(releaseAtBlock, box id)` — the rest stay eligible (`TYPES_INTERFACE` → Settlement caps) — and emits
each one's value to its `owner`
as karma — emitting nothing for a value of zero, like every karma leg, so a
zero-value escrow is consumed without an output (unreachable on a valid chain: the cast pins every
stake at `VOUCH_KARMA_AMOUNT`). The body can *create* an escrow — an unvouch of a vouch held longer
than one cooldown yields one already past release — and that escrow is not in pre-body state, so it
returns at `h + 1`; `<=` is what makes the leg total rather than height-exact. The list is captured
before the apply loop on both sides, like decay (below), and handed to the derivation — a store read
taken at the check, after the body applied, would see the body's own escrow on one side only. No
user transaction spends an escrow (`BLOCK_APPLICATION_ONLY`).

⚠ **The lapse leg reads PRE-BODY state too, and its predicate is the record's.** The settlement
of height `h` consumes **at most `MAX_LAPSE_WITHDRAWALS_PER_BLOCK`** of the unspent `vouch` boxes
whose `voucherId` is a lapsed member — an identity record with `memberSinceBlock > 0` that fails
`member(voucher)`, `memberSinceBlock > 0 ∧ memberVouches ≥ memberBar` (`isLapsedMember`, `CONSENSUS_INTERFACE → What
it holds`) — in the state the block builds on, **voucher by voucher, each voucher's vouches in target
order** — the tree's `lapsed` and `vouchPair` walks (`CONSENSUS_INTERFACE → The tree view`), so the leg reads no more
of the tree than its limit takes, and a voucher's place in the order is its key's — and emits for each one a
`VouchEscrowBox` of the vouch's value to the voucher with `releaseAtBlock = vouch.createdAtBlock +
vouchCooldownBlocks`: the unvouch shape exactly (→ Vouch transition rules), so the stake returns by the escrow leg and
the escrow bars a recast as the voucher's own withdrawal would. The leg defers a withdrawal by blocks at most, never
denies one (`TYPES_INTERFACE → Settlement caps`). A member who lapses in this block's body is withdrawn from `h + 1`
on; a voucher who re-qualifies before the leg reaches a box keeps it; a candidate stays eligible until a block
consumes it or its voucher re-qualifies, and the predicate is derivable from state, so no cursor
is stored. Each consumption subtracts one from the target's `memberVouches` iff counted, through
the same function the unvouch uses, and the membership pass of the same block records the lapses
that follow (→ Membership pass). The list is captured before the apply loop on both sides, like
the escrows and decay.

⛔ **The lapse leg leaves out a vouch the body spends.** The leg's list is the capture above — the
first `MAX_LAPSE_WITHDRAWALS_PER_BLOCK` lapsed vouches of pre-body state, in that order — **less
every vouch a body transaction names as an input**: its voucher's own unvouch, the one user
transaction that spends a `vouch` box, which reads no membership and so is a lapsed voucher's to
sign as it is a member's (→ Vouch transition rules). The unvouch emits the escrow the leg would
have — the vouch's value, to its voucher, `releaseAtBlock = vouch.createdAtBlock +
vouchCooldownBlocks` — and subtracts the target's count through the same function, so the voucher
holds an escrow of one value, owner and release height whichever consumes the vouch. **No further
candidate is read in its place**: the vouch leaves the queue through the body, so the queue drains
no slower, and the capture reads what it reads under any body. The list is a function of the
capture and the body's input ids alone — it reads no state — and both sides take it from one
function (`CONSENSUS_INTERFACE → The settlement build`); in `applyBlock` its answer is the one
list the derivation and the membership pass's touched identities read. A settlement naming a
vouch the body spent, or omitting a listed vouch the body left, is refused by the comparison of
its input list with the derived one.

⛔ **The income leg pays each owner once.** What a block pays an owner is one sum:

```
income(owner) = the like payout to them as author                       (→ Per-block like settlement)
              + the vested part of every bond settling to them as inviter
              + the value of every escrow returning to them as owner
```

For every owner whose `income` is positive, in ascending owner hex, the settlement consumes the owner's
income box when one stands and emits one karma box marked `income` (`TYPES_INTERFACE → KarmaBox`) —
`value` the consumed box's plus `income(owner)`, `createdAtBlock` the height. A block changes an
owner's income box at most once, and being paid adds no box to an owner's range (→ Karma transition
rules → "An identity holds at most two karma boxes").

**"When one stands" is the pre-body box, less what the block takes first.** The leg reads the owner's
karma boxes from pre-body state, as every state-derived quantity is read, and leaves the income box
out when a transaction of the body names it as an input — the owner spent it — or when decay's
squaring of that owner consumes it (→ Karma decay). The owner is then paid into a new income box, and
the settlement names no input for them. Producer and applier take the answer from one wiring
(`CONSENSUS_INTERFACE → The settlement build`). **Every owner this leg pays is in the block's squared set**
(→ Karma decay → "A block squares every identity it touches or pays"), so an owner who owes decay is squared
before the leg pays them.

**The leg is bounded by the body and by the caps.** A like payout needs a marker the body made, and
vested bonds and returned escrows are capped per block. Each paid owner costs the settlement one input
and one output, whatever they hold, and one squaring more where they owe decay — two inputs and one output
at most (`CONSENSUS_INTERFACE → The settlement build`).

**The invite grant and decay's replacement are own boxes, unmarked.** An invitee holds no karma box
before the grant, and the squaring's output stands in for the boxes it consumed.

⛔ **`CoinbaseOutput` is not a block-body concept.** Coinbase outputs are outputs of this
transaction; the block body has no `coinbaseOutputs` field and `utxoTxRoot` has no `'coinbase'`
leaf class (TYPES_INTERFACE → Ordering block).

✅ **"Every protocol effect" admits no exception.** Every box block application creates is an
output of the settlement transaction; no direct block-application transfer exists.

#### Why exactly one

The pool's id changes every time it is spent, so two transactions naming it conflict — and unlike an
ordinary contended box **the loser is not deferred but permanently invalid.** One protocol spend per
block gives zero contention. A transaction may carry as many outputs as it needs, so **the one-spend
rule bounds nothing** about how many invites, likes or sweeps a block holds. **What does bound them
is the settlement's own size**: `MAX_SETTLEMENT_BYTES` (`TYPES_INTERFACE` → Size caps) weighs the
whole transaction, so a block carries as many likes as their marker inputs fit beside its other
legs — the producer keeps the body-driven legs inside it by selection (`MEMPOOL_INTERFACE` → The
fill budget is bytes; `getPendingEntries` is a count), and the three capped legs above keep the
state-driven ones inside it whatever the producer selects.

#### ⛔ Its marker inputs are DERIVED, not serialized

The rule is *"this transaction consumes every marker box the block's transactions emitted, in
committed transaction order."*

- ✅ **Its serialized size is proportional to distinct AUTHORS, never to LIKES.** An author may
  receive any number of likes in one block, so listing marker ids would put a per-like cost on the
  body a second time.
- ✅ **The enumeration order is already fixed by `utxoTxIds`** and needs no sort and no rule of its
  own — which is what makes the determinism obligation below tractable rather than merely stated.
- ⚠ **The cost: the settlement is not validatable from its own bytes.** A validator reconstructs the
  input set from the rest of the body before checking conservation. That is a field read on a pass it
  already makes, **once per block**.

#### ⛔ Determinism is this mechanism's whole risk — but it is determinism of the VERDICT, not of the bytes

⛔ **"EVERY NODE DERIVES A BYTE-IDENTICAL SETTLEMENT" IS IMPOSSIBLE AND THIS SECTION SAID IT.
Corrected 2026-08-18.** The coinbase payout key comes from `?miner=<hex(32)>` on the template
request (`MINING_INTERFACE` → Mining API) — **it is producer-chosen and reaches the body only as an
output of the settlement itself.** A verifier cannot know which key the producer picked, so it
cannot reconstruct the settlement independently and compare bytes.

⛔ **THE PROPERTY THAT ACTUALLY BINDS: every node reaches the same VERDICT on the settlement the
block carries.** That is what keeps `utxoTxRoot` and `stateRoot` from forking, and it is weaker than
byte-identity in exactly one place and no more.

**So every field of the settlement is one of two things, and the enumeration is the rule:**

| Kind | Obligation |
|---|---|
| **derived** — pool successor value, emission successor, the set of markers consumed, each slice's value, output ordering | **recomputed identically by every verifier.** A mismatch is a rejected block |
| **producer-chosen** — the coinbase payout key | **read from the settlement and constrained by a stated rule.** Never re-derived, because there is nothing to derive it from |

⛔ **NO FIELD MAY BE NEITHER.** A field that is not recomputed and not constrained is a field a
producer may set freely, and the block still validates — which is how a settlement smuggles value
past a gate that looks exhaustive.

⚠ **Construction must still be a pure function of the block's other transactions, the consumed
protocol boxes, and the producer-chosen inputs it names** — no local state, no wall clock, and no
iteration order the block does not already fix. **Adding a producer-chosen field is what needs a
rule; adding a derived one needs only that the derivation be stated.**

##### ⛔ A derived quantity has TWO kinds of input, and the second needs a stated state version

| Input | Agreed how |
|---|---|
| **block content** — the transactions, their outputs, the markers they emit | both sides read the same bytes; no ambiguity is possible |
| **chain state** — karma boxes, identity records, bonds, escrows | ⛔ **only if both sides read the SAME VERSION of it** |

⛔ **EVERY STATE-DERIVED QUANTITY IS DERIVED FROM PRE-BODY STATE — the chain tip the block builds
on, before its own apply loop runs.** The producer must fix the settlement's bytes **before** it can
apply the body, because the settlement is *in* that body. So pre-body state is the only state
producer and verifier can both read and agree on. **A derivation taken after the apply loop is a
different function on the two sides.**

⚠ **It fails on the ordinary case, not an exotic one.** Posting advances `lastActivityBlock`
when the post transaction applies, so an identity that is decay-eligible **before** the loop is fresh
**after** it. A producer deriving post-body says "no decay" and a verifier deriving pre-body says
"decay" — or the reverse — and **the block never validates.** The identity does not have to do
anything unusual: it has to post in the block that decays it.

⚠ **The liveness cost is real, deterministic, and not a fork.** A block whose body spends a karma box
the settlement's plan also names is **invalid** — the settlement lists an already-consumed input.
Every node reaches that verdict identically, so it costs a block rather than splitting the chain, and
a producer's own speculative apply reaches the same verdict and declines to build it. ⛔ **State the
bound wherever this is implemented**: decay fires once per interval per identity, so the exclusion
lasts at most until the decay lands.

⛔ **Any store query feeding a derivation needs a total order, stated.** `getKarmaOwners` had no
`ORDER BY` — SQLite's return order is not a rule, and a derivation that iterates it is a fork with no
compiler signal. **Ascending owner, ascending box id, or the block's committed transaction order.
Nothing else.**

##### ⛔ "HAS AN `ORDER BY`" IS THE WRONG TEST. "IS THE ORDERING KEY UNIQUE" IS THE RIGHT ONE

**A partial order passes every check anyone would run and forks anyway.** It reads as ordered, it
greps as ordered, and it leaves ties resolved by whatever the engine returns.

> ⚠ **Measured 2026-08-18.** `getKarmaBoxes` was `ORDER BY value DESC` — an order, and not a total
> one. **Two karma boxes of equal value for one owner have no defined relative order**, and decay
> lists exactly those ids as settlement inputs, which the `TxId` hashes **in order**. ⛔ **Equal
> values are ordinary, not exotic**: two faucet grants, or a payout that happens to match an existing
> balance.

✅ **The fix appends a unique tiebreaker rather than replacing the semantic order** — `ORDER BY value
DESC, id`. The coin-selection preference survives and the tie is decided. **Replacing a meaningful
order with `id` alone would trade a fork for a behaviour change.**

⚠ **A single-row read needs it too, and for a different reason.** A `.get()` with neither
`ORDER BY` nor `LIMIT` takes whatever comes first; where one row per key is the invariant, the
order changes nothing **while the invariant holds**. ⛔ **Its job is to bound what happens when the invariant is violated upstream:
with an order, a duplicate yields the same wrong box on every node — a defect. Without one, it yields
different boxes on different nodes — a fork.** Ordering is what keeps someone else's bug from
becoming a chain split.

⚠ **A query that reaches no derivation needs none of this.** Boolean predicates, `COUNT`s, API
listings and mempool reads are unaffected — **the obligation follows the consumer, not the query**,
so this is checked per call site rather than by sweeping for missing `ORDER BY`.

⛔ **A node-local table as the derivation source is exactly what this forbids.** A
block-application effect must be derivable from **block content**; an effect keyed on a local
table is a fork, not a refactor. That is the load-bearing reason marker boxes exist rather than
a tidiness argument.

⚠ **Four ordering sources are permitted and no fifth is**: the block's committed transaction order,
ascending box id, ascending height, and the tree's key order — a range read's walk, which orders the lapses by
`(voucher, target)` (`CONSENSUS_INTERFACE → The tree view`). Anything read from the tree or a table needs a stated
total order or it is not one.

#### ⛔ It is the LAST entry in `utxoTxIds`, and that is how it is identified

**The settlement is the final transaction of the body. A block whose last transaction is not a
well-formed settlement is invalid, and a block carrying a settlement anywhere else is invalid.**

⛔ **Identity has to be POSITIONAL, because every other answer needs state.** "The transaction that
spends the pool" requires knowing which box is the pool; "the one flagged as settlement" adds a
consensus field a producer could set on two transactions. Position is already committed —
`utxoTxIds` order is normative and `computeUtxoTxRoot` lays its leaves in it — so **structural
validation can find the settlement with no UTXO set at all**, which is what lets `exactly one` be
checked before any state is loaded.

✅ **Last is also the only position it could occupy.** It depends on the block's content, so the
producer builds it after the fill; it consumes markers the other transactions emit, so it must apply
after them. Construction order, apply order and wire position are one fact rather than three that
have to agree.

⚠ **"Exactly one" is a structural claim and belongs to `@dagsocial/validation`; what the settlement
*contains* is consensus and belongs here.** A body with zero settlements, or with a settlement that
is not last, is refused without reading a single box.

#### Construction ordering

1. It depends on the block's **content**, not only on its inputs, so it is built last and validated
   last. The apply loop satisfies input dependencies by position — the body is in dependency order
   (→ Block finalization); this is a different kind and needs its own rule.
2. Only the producer can build it, since only they know the block's contents — the position the
   coinbase already occupies.
3. ⚠ **The producer's byte budget must absorb a body-dependent tail.** The reservation that seeds the
   fill with the largest possible coinbase no longer bounds it. ✅ **The existing trim loop
   generalises** — trimming a transaction takes its settlement contribution with it, and the tree is
   smaller after every trim (`MEMPOOL_INTERFACE` → The fill budget is bytes; `getPendingEntries` is a
   count → "Popping is monotone") — **provided the settlement is rebuilt on each iteration** rather
   than measured once.

### Triggers

**Production is difficulty-regulated: a block appears when a miner solves one.** The creator holds a
template rather than scheduling anything, and there is no timer.

- **Startup** — `startBlockCreator()` builds the first template.
- **The tip moved** — `rebuildTemplate()`, after this node's own block finalizes, after a peer's block
  applies, and once after a reorg commits.

**The template is voided at the commit that moves the tip, and nowhere else.** The first act once a
block's transaction has committed — or, for the blocks a reorg applies, once the reorg's has — is
`clearTemplate()`; the rest of what follows the commit runs after it, and `rebuildTemplate()` among
it (→ "What follows the commit is the commit's"). A throw between the two leaves no template, never
one built on the tip the commit replaced. **A refused block moves no tip and leaves the template as it
stood** — a refusal of any class, and a reorg that rolls back: the store, the prover and the pool are
back on the state the template was built from, so a solve under way stays submittable.

⚠ **The void and the rebuild stand down while nested in a transaction** (`!getDb().inTransaction`).
`reorg` calls `applyOrderingBlock` inside its own transaction, where the applied block is not the tip
yet and a template built from it would describe a chain a failed reorg rolls back; `reorg` voids the
template and rebuilds it once, after committing.

⚠ **`rebuildTemplate()` is miner-only, and the guard is `if (!config) return`.** `startBlockCreator` is
the only assignment of the creator's module-level config and runs on a miner node alone, so an
unassigned config *is* a server-role node: it applies blocks and builds no templates.

### Block creation (mempool-based)

1. *(Expiry is block application's: the pool a build reads holds no entry the tip has passed —
   `MEMPOOL_INTERFACE → followAppliedBlock`. Numbering kept so later step references stay stable.)*
2. Read the pool — every entry through `iteratePendingEntries`, karma class first
   (MEMPOOL_INTERFACE → Ordering); the read removes nothing. **A withdrawal is one of those
   entries**, selected like any other transaction and competing for the same body budget
3.–5. *(Retired with sub-blocks: there is no batch linking and nothing to decode
    separately — every pending entry is a standalone `utxo_tx`.
    Numbering kept so later step references stay stable.)*
6.–11. *(Retired by P2-D. Standalone-like sidecar attachment (old step 6), like
    collection, like dedup and the epoch-boundary check are gone — likes are ordinary
    mempool UTXO transactions, so they flow through step 7 like any other tx; dedup is
    the like-record's existence, enforced at apply; there is no epoch.)*
7. UTXO entries → `utxoTxIds` in pool order (posts and likes included — no sidecar diversion).
    The fill skips an entry that depends on what its body does not hold (`MEMPOOL_INTERFACE →
    Block Creator Integration`), so every input resolves in the confirmed set or to an earlier
    transaction of the body, and the byte-budget trim pops from the end, so the body satisfies the
    ordering rule the applier enforces (→ Block finalization)
8. *(Retired with sub-blocks — folded into step 7.)*
12. Always produce a block, whatever its coinbase comes to. An empty block below
    the emission terminus carries that height's emission; above it
    (`MINING_INTERFACE → Emission Schedule`) an empty block's income is zero, so it
    carries **no coinbase outputs at all** — no output may hold `value === 0`.
    ⚠ **One exception, and only one: a body its own mutation
    phase rejects.** See step 15b — the creator evicts the rows of the
    transactions the body's screen refuses (every row, where it refuses no pooled one) and builds again from
    what remains, until it holds a template or a
    body carrying no row is rejected (`MINING_INTERFACE → Template and submit`).
    Mining over a body the node itself will not apply wastes PoW on a block
    that cannot be accepted anywhere.
13. Track the rowids the template carries for cleanup
14. Build coinbase outputs — the **miner's slice only**. The treasury's accrues to the
    `TreasuryBox` and the released emission comes out of the `EmissionBox`; both
    successors are derived here too, and neither rides in the block
15. Set the template's `powTargetBits` to the schedule over the tip header and its `createdAt` to
    `max(now, tip.createdAt + 1)` (`MINING_INTERFACE → Difficulty Schedule`, `→ Header timestamp
    rules`); a height-1 template carries the anchor's bits
15b. Compute `stateRoot` — the **post-block** digest (see "Post-block
    stateRoot" below). Never the creator's current (pre-block) digest. A
    `body-rejected` speculation evicts the rows of the transactions the body's screen refuses — the
    body's rows (step 13), where it refuses no pooled one — and returns to step 1; a rejected body that
    carried no row is terminal, and the build ends holding no template (`MINING_INTERFACE → Template and submit`).
16. Build block template (powNonce=0, empty signature). Its `utxoTxRoot` is `computeUtxoTxRoot(tree)`
    over the finished body — every transaction's id, then every transaction's bytes, the settlement
    last in each (`TYPES_INTERFACE → Ordering block`)
17. **Internal mode:** mine PoW, sign the header hash (`blockHash(header)`), finalize
18. **External mode:** store template for `GET /mining/template`,
    return null (block finalized when miner submits via `submitMinedBlock`)

### Block finalization

**A mined block is applied through the pipeline's intake**, as every block is: its header is admitted, the block
bound and applied as a block in hand that extends the applied tip (→ Fork choice decides on verified headers → "A
block in hand extends the applied tip") — one synchronous item, the node's own block raising neither a penalty nor the
window's `S` — and `submitMinedBlock` answers the verdict the item returns, handing a corrupt-state error out of it to
`failStopIfCorruptChain`.

1. Store block in `block_ordering` table
2. Broadcast ordering block to peers
3. Confirm the block's posts (`confirmPost` with height and committed position, ids from
   its post transactions); a post with no row — its packet never reached this node — is
   first inserted from its commit as a placeholder (`insertPost(postId, txId, commit, null)`), and
   its body is backfilled by id (Store Interface → Posts DAG, "Backfill after sync")
4. Apply UTXO transactions — the settlement, as the last entry in `utxoTxIds`,
   applies here like every other, and its outputs are where the coinbase's
   credits, the protocol-box successors and every pool-touching effect land.
   The decode pass runs first and carries its own rule —
   see "Embedded transactions: a mismatch rejects the block": a tx whose bytes
   cannot be proven to be the id declared beside them rejects the block before
   this step sees a queue. **Then every signature the body carries is checked as one
   batch** (`CONSENSUS_INTERFACE → Applying a block`): a failing batch rejects the block
   before any transaction applies. Then **one pass over the body, in committed order**: for
   each embedded UTXO tx, every input must resolve in the confirmed UTXO set as it
   stands at that point — the pre-block set plus the outputs of this block's earlier
   transactions, minus the inputs they consumed — then **fully re-validate with
   `validateTx`** (authorization, transitions, conservation — not just liveness),
   then apply (`applyTx`). A block producer is untrusted (permissionless PoW), so
   nothing is assumed verified. **If a tx fails validation, the entire block is
   rejected** and nothing is applied — a valid block must not contain an invalid tx.
   This runs on every apply path (local finalization, gossip receipt, reorg).

   **The body is in dependency order, and that is a consensus rule.** A transaction
   that spends an output of another transaction in the same block follows it. An
   input that resolves neither in the confirmed set nor to an earlier transaction of
   the block — a forward reference, a box an earlier transaction already consumed, a
   box that never existed — **rejects the block**, the same verdict a failed
   re-validation reaches. The rule carries no number, so it is not a parameter two
   nodes could set differently: every node walks the same body once, in the order the
   block commits, from the same prior state, and reaches the same verdict. Partial
   application is not an outcome: a block whose `utxoTxIds` names a transaction its
   own application dropped commits a `stateRoot` that does not reflect its own
   transaction set. Apply order is committed order — the settlement's fee-box inputs,
   the journal's `appliedUtxoTxs` and every per-transaction collection list the body's
   order, and there is no second order to reconcile.

   **A produced body satisfies it by construction.** The fill skips an entry an input
   of which is neither in the confirmed set nor an output of an entry it already
   selected (`MEMPOOL_INTERFACE → Block Creator Integration`), and the byte-budget trim
   pops from the end (→ Block creation). No produced body lists a consumer ahead of its
   producer; a child whose predecessor left the pool unconfirmed leaves with it
   (`MEMPOOL_INTERFACE → What takes an entry out of the pool`).
5. Sweep the template's rows by rowid — `removeEntry` where the block applied, whose own application already let
   the pool follow it (`MEMPOOL_INTERFACE → followAppliedBlock`), and `removeUnconfirmed`, with their dependents,
   where it was refused (`MEMPOOL_INTERFACE → Block Creator Integration`).
   ⚠ **This runs even when the block was rejected**, and that is deliberate,
   not an oversight: whatever made the body invalid is still pooled, so
   leaving it would rebuild the same rejected block every interval and stall
   the chain — expiry cannot save it, since expiry keys on a height
   that stops advancing when production stops. Step 15b's `body rejected`
   outcome evicts for the same reason — the rows its screen refuses.
6. Reset pending counter and template

### Mining modes

| Mode | Block creator | Block finalization | Template endpoint |
|------|--------------|-------------------|-------------------|
| `internal` (default) | Timer + trigger | PoW solved internally | N/A (routes unmounted) |
| `external` | Timer + trigger | Via `submitMinedBlock` | `GET /mining/template` (bearer-authed) |

In external mode, the block creator builds a template with `powNonce=0` and
stores it. External miners poll the template endpoint, solve PoW, and submit
via `POST /mining/submit`. The node verifies PoW, signs, and finalizes.

### Post-block stateRoot

`header.stateRoot` commits to the UTXO state **after** this block is applied
(ARCHITECTURE → AVL+ State Root). PoW covers the header, so the producer must
know that digest **before** mining — it cannot be filled in afterwards.

**It is obtained by running this block's own body through the same code the
apply path runs**, never by a second implementation of the state transition:

1. Save the in-memory prover's `root` and `height`.
2. Run `applyBlock` over a **recording** tree view on the prover (→ AVL+ State Root, "The rules read the tree, and
   nothing else"; → The block proof) with the candidate block — the mutation phase (see "Apply funnel: validation and
   mutation phases") at the candidate's height. It writes nothing.
3. Derive `treeWritesOf`'s writes over the same view, check the block's cost (`CONSENSUS_INTERFACE → The block's
   cost`), perform the writes and read the digest, exactly as apply does; take the inner prover's proof
   (`generateProof()`), whose `hash32` is `adProofsRoot`; then put the saved pair back with `restoreRoot`, whatever the
   outcome — immediate, because the library never mutates a node, so no template rebuilds the tree from storage
   (`prover.rollback` resolves every label from SQLite).
4. Use the computed digest as `header.stateRoot` and the proof's digest as `header.adProofsRoot`, then mine.

**The run starts at a proof-cycle boundary** — after a checkpoint, a rollback or a proof, as every caller's does — so
the pair `restoreRoot` puts back is the whole of the prover's state: it discards the run's recorded directions and
modified nodes and leaves nothing of an earlier cycle to lose.

The speculative run writes nothing to the store — no block, no effect, no
journal — and performs no `clearTemplate` and no prover checkpoint.

**The speculation has three outcomes** (the code returns them as a discriminated
union so no caller can conflate them):

| Outcome | Meaning | Creator's obligation |
|---|---|---|
| computed | the post-block digest and the proof's | mine over them |
| **over budget** | the body's cost is over `MAX_BLOCK_COST` — `applyBlock`'s own refusal saying so, or `checkBlockCost`'s | **trim the selection and build again** (`MINING_INTERFACE → Template and submit → "Packing to the budget"`); nothing is evicted |
| **body rejected** | the mutation phase rejected this body | **produce nothing, evict the entries its screen refuses — every included entry, where it refuses no pooled one — and build again** |

**A node applies and produces over its prover, and has no other way to** — the rules read the tree and nothing else
(→ AVL+ State Root). Production creates the prover at startup, before the genesis seed. A producer that finds none
produces nothing and evicts nothing; an apply funnel that finds none throws, which its catch turns into a refusal kept
off the mark (→ Fork choice decides on verified headers → "What is remembered, and what is not") — a local fault
either way, never a block without a root check and never a header carrying `EMPTY_STATE_ROOT`.

**Body rejected is fatal to production, and the eviction is not optional.**
Mining over a body this node's own mutation phase refuses produces a block
nothing will accept. Producing nothing while *leaving the entries pooled*
is worse still: the creator rebuilds the identical body every interval, and
`MEMPOOL_EXPIRY_BLOCKS` can never rescue it because expiry keys on a chain
height that stops advancing the moment the node stops producing — a permanent
silent stall. Eviction-on-rejection is the same semantics the finalize path
already applies to a rejected block, and it is load-bearing for exactly this
reason. An unexpected throw during speculation counts as **body rejected**: the apply
funnel's totality doctrine treats the same throw as a block rejection, so a body
that crashes speculation is one no node will apply.

**The eviction takes what the body's own transactions refuse.** The creator screens the rejected body
(`CONSENSUS_INTERFACE → Screening a body`) and evicts the rows of the transactions the screen refuses, each
judged against the state the ones before it leave; one screen finds every such transaction, so a build's work
does not grow with their number. A body the screen refuses no pooled transaction of — the settlement, the signature
batch or a throw refused it — is evicted whole and logged as internal (`MINING_INTERFACE → Template and submit`).

**External mining.** The template's `stateRoot` is computed at template-build
time and the block is submitted later. This stays sound because any block that
moves the tip voids the template at its commit (→ Triggers), so a template
whose pre-state has moved can no longer be submitted. `submitMinedBlock`
therefore depends on template invalidation for **state-root** correctness, not
merely for height correctness. A block that is refused moves no pre-state, and
the template it leaves standing is still the tip's.

### Coinbase emission (Ergo-style linear decay)

```
if height <= CREDIT_FIXED_RATE_BLOCKS (1,051,200):
    reward = CREDIT_INITIAL_REWARD (100)
else:
    epochs = floor((height - CREDIT_FIXED_RATE_BLOCKS - 1) / CREDIT_EPOCH_BLOCKS) + 1
    reward = max(CREDIT_INITIAL_REWARD - epochs * CREDIT_REWARD_REDUCTION, 0)
```

Emission terminates: block 7,401,600 is the last that pays, and the reward is 0 above it.
The schedule and its totals are `MINING_INTERFACE → Emission Schedule`.

Coinbase outputs are locked for `CREDIT_MINER_REWARD_DELAY` (1440) blocks — 24h at 60s.
The coinbase is split per MINING_INTERFACE → Coinbase Application → The slices, and carries
the **miner's slice alone**. The treasury's share accrues to the `TreasuryBox` and the unearned
inclusion bonus stays in the `EmissionBox` — neither is redirected to the miner, who would
otherwise recover their own forfeit, and neither is a coinbase output on any network.

**Emission is released from a box, not minted.** Genesis holds a carried total in an
`EmissionBox` (TYPES_INTERFACE → EmissionBox) and each block spends it to a successor holding
`value − min(computeBlockReward(height), value) + unearned`, so what remains to be emitted is state
an observer reads. **The box exists at every height whatever its value**, because a forfeited bonus
must always have somewhere to land; above exhaustion it releases nothing until one arrives.

> ✅ **The lock is enforced at spend: `SPEND_TIMING`'s `credit` entry** (§Spend timing). A
> transaction naming a locked box as an input is refused at `validateTx` step 3, on every path a
> transaction takes — pool entry, gossip relay, and block finalization's re-validation all inherit
> the one site. Checked against the input box itself, so a node holding the `stateRoot` holds
> everything the refusal reads.
>
> **Each block's coinbase credit is its own box.** It is an output of the block's settlement
> transaction: one box per block, carrying its own lock — the coinbase-keeps-its-own-box shape
> Bitcoin and Ergo use. A miner's successive rewards unlock on their own schedules, so enforcing
> one lock never freezes another block's reward.

### Difficulty schedule

`powTargetBits` is the ASERT schedule over the chain's own headers (`MINING_INTERFACE → Difficulty
Schedule`, the normative rule), enforced at apply on every path: the funnel evaluates
`asertTargetBits` over the **stored parent** it already fetched for the chain-link check and rejects a
block whose header target differs; a height-1 block's bits must equal the anchor's. Beside it the
funnel applies the two header timestamp rules (`MINING_INTERFACE → Header timestamp rules`): the order
rule against the stored parent, and the future bound against this node's clock, read through a seam a
test can set. **A future-bound refusal is an acceptance verdict, not a consensus one** — the block is
neither penalised nor marked in `refused_headers`, and the sync path re-delivers it inside the bound.
The schedule's parameters come from the profile through `Config` (→ Configuration); block 1's stamp,
`t_a`, is the stored `ordering_blocks.created_at` at height 1 — nothing new is stored, and a reorg
needs no undo entry, because a target is a function of headers a reverted chain no longer has. There
is **no wall-clock retargeting**: no node reads a clock to compute a target.

### Per-block like settlement

Runs at the end of **every** block's mutation phase, through the block's settlement
transaction. The quantities are **committed, not transported**: the markers ride the block as
outputs of its like transactions, so a producer/verifier disagreement is impossible — the
settlement reads what the block itself carries (compare the retired `EpochTallyResults`, which
had to be carried and compared).

**During embedded-tx application**, each like transaction (the `likeTarget` biconditional
shape, validated by the engine):

1. Re-checks at apply: target confirmed and **live** at this height (likes on withdrawn
   posts rejected by stated rule; a placeholder — body not held — **is** live, `isLivePost`
   decides); the author is **the post record's** (`CONSENSUS_INTERFACE → StateView`), never
   `dag_posts.author`, and not the liker — the karma inputs' owner (→ Karma transition
   rules); like-record `(liker, targetPostId)` absent — else the tx is
   invalid and the block is rejected
2. Writes the like-record via `insertLikeRecord` (journalled side-record)
3. Applies the transaction's outputs like any other — the `LikeAccrualBox` marker among
   them — and counts the like per author for the end-of-phase steps, and, where the liker
   satisfies `member(liker)` on the liker's record as it stands at apply (→ Membership pass),
   per author for the member-like count as well

**At end of mutation phase, after all embedded txs** (order pinned: embedded txs →
the settlement transaction → the like counters → the membership pass → decay clocks):

4. **Author settlement — outputs of the settlement transaction.** For each author with
   likes this block, in ascending author-hex order, the settlement consumes their `n`
   markers — likes received and replies to their posts alike, in committed transaction order —
   and their carry box holding `r`, and emits:
   ```
   markers×n + carry(r) → income(author)(+q·(x−1)) + pool(+q) + carry(r′)
       total = n + r,   q = ⌊total / x⌋,   r′ = total mod x,   x = LIKES_PER_KARMA_PAYOUT
   ```
   **The payout `q·(x−1)` is a term of the author's income**, and reaches them through the
   settlement's income leg — one marked karma box per owner, holding whatever else the block
   pays them and what their income box already held (→ The settlement transaction → "The income
   leg pays each owner once"). The carry box holds the remainder under `x` and nothing else.
   The likers funded the payout — on this path the pool is a **SINK and never a
   source**; per `x` likes the author receives `x−1` and 1 leaves circulation for good
   (**to the pool, never the treasury** — §Likes settles that, and routing it to the
   treasury would be redistribution wearing deflation's name). **The box is the carry** —
   no counter field exists; a holder cannot distinguish "destroyed" from "returned to a
   pool nothing can spend", and the accounting identity is what conservation checks.
   `IdentityRecord.lifetimeLikesReceived` is bumped in the bookkeeping step after the
   settlement, and only ever adds; `memberLikes` is bumped beside it by the member-like count,
   and only ever adds. All integer arithmetic; a float intermediate is a
   consensus fork.
**Determinism:** iteration orders are pinned (author hex, post id), and the settlement's
marker inputs follow committed transaction order — every order is one the block fixes.
All arithmetic `bigint`/integer — a float intermediate is a consensus fork.

**A like and a settlement of the same post SHARE a block.** A block may carry a like on post `P`
together with a withdrawal of `P`. The withdrawal phase runs
**after** the transaction loop, so the like arm finds `P` live, the like applies and counts, and
the phase then empties it. ⛔ **The two transactions come from two unrelated users and
each is independently valid**, so any rule rejecting the pair would make a block a producer
cannot assemble out of transactions it was handed. **The outcome does not depend on how the
producer orders them in the body** — the DAG effect is a phase, not a per-transaction step.

⚠ **A like on a post withdrawn in an EARLIER block still rejects the block.** `isLivePost` is
false for a withdrawn post, and that rule is stated, not emergent (ARCHITECTURE → Likes).

**Blocks with no likes** run neither loop — no record writes, no like leg in the
settlement. An author's carry box sits unchanged (and in the `stateRoot`,
because every box is) until their next liked block.

---

## Store Interface

Storage backends implement this interface. SQLite is the backend.
Fresh schema — no migration.

**No store function is a consensus input**: the rules read the tree (→ AVL+ State Root, "The rules read the tree, and nothing else"). A store read answers the API, the pool's
admission and the shadow run; where it is the store's answer to a rule's read, its row says which.

### Database lifecycle

| Function | Signature | Description |
|----------|-----------|-------------|
| `initDb(path)` | `(string) => void` | Initialize backend, run migrations, enable WAL |
| `getDb()` | `() => Database` | Return better-sqlite3 handle, throw if not initialized |
| `closeDb()` | `() => void` | Graceful shutdown |

**A statement is prepared once per database handle.** Each handle carries a cache of its prepared statements keyed
by their text (`store/db.ts`'s `prepared`), and every store read and write — the `store/` modules, `/status`'s figures
among them, `state/avl-storage.ts` and genesis seeding's reads — takes its statement from it rather than compiling one
per call: a compile costs 8.5 µs on a point read and 33 µs on
the karma page (measured 2026-10-21, better-sqlite3 11), paid on every call that prepares. **One cached statement
serves every caller of its text, so each use sets the statement's integer mode** — `safeIntegers(true)` or
`safeIntegers(false)` — and none inherits the last caller's. The cache is keyed by the handle, so the handle the next
`initDb` opens starts with none; `closeDb` drops the closed handle's. Kept out of it: a statement whose text is built
from its argument count — an `IN (?, …)` list — prepared on its call, and `initDb`'s own migration statements, which
run once a handle.

### Posts DAG

| Function | Signature |
|----------|-----------|
| `insertPost(postId, txId, commit, content)` | `(PostId, TxId, PostCommit, string \| null) => void` — `txId` the creating transaction's, written to `tx_id` by all three writers (the submit route, a relayed packet, block application); status = pending when admitted with its packet, the body present; `null` when block application inserts a placeholder from the commit; the id comes from the creating transaction |
| `setPostBody(postId, content)` | `(string, string) => boolean` — fills a placeholder's body after the caller verified it against the row's `content_hash` (`verifyPostBody`); `false` if no row or the body is already held (no-op) |
| `getPost(id)` | `(string) => StoredPost \| null` — "Resolution order for a post id" |
| `getMissingBodies()` | `() => { id, contentHash }[]` — every placeholder row (`content IS NULL`, not withdrawn), newest first (`block_height` desc, `block_index` desc); what the body puller takes up at start ("Backfill after sync"). Over `dag_posts (block_height, block_index) WHERE content IS NULL AND withdrawn_at_height IS NULL`, the index that holds the placeholders alone |
| `getPlaceholdersAt(height)` | `(number) => { id, contentHash }[]` — the placeholder rows a block at `height` confirmed, read for every applied block to join the puller's schedule ("Backfill after sync"); a range of the same placeholder index, never a scan of the table |
| `queryPostsPage({ author?, roots?, limit, after? })` | `({ author?: Uint8Array, roots?: boolean } & Page<PostKey>) => { rows: StoredPost[], next: PostKey \| null, pending: StoredPost[], pendingCount: number }` — `rows` one page of the committed rows (placeholders and withdrawn rows included), newest first in committed order, strictly after `after`; `pending` the live pending rows, the author's when `author` is given, newest arrival first (`rowid` descending), cut to `limit`; `pendingCount` over all of them; with `roots`, `rows`, `pending` and `pendingCount` are over rows with no parent (`parentRefs: []`) alone, the keyset walking that set |
| `confirmPost(postId, blockHeight, blockIndex)` | `(string, number, number) => void` — height and committed position |
| `unconfirmPost(postId)` | `(string) => void` — for fork rollbacks; clears height and position, keeps the body |
| `deletePendingPost(postId)` | `(string) => void` — the pending row of a post transaction that left the pool unconfirmed (Post transactions → the pending-row rule) |
| `getAncestorsNearest(postId, limit)` | `(string, number) => { rows: StoredPost[], count: number }` — the nearest `limit` ancestors, oldest first, walking the parent chain upward from the post; `count` is the chain's whole depth. **The chain ends at the root** — every ancestor keeps its `dag_posts` row, withdrawn or not — so `count` never exceeds what `rows` can carry; one recursive CTE over `dag_parent_refs`, one lookup per level |
| `getSubtreePage(postId, page)` | `(string, Page<PostKey>) => { rows: StoredPost[], next: PostKey \| null, count: number, pending: StoredPost[], pendingCount: number }` — `rows` one page of the subtree's committed rows (the recursive CTE, stated once) in committed order, `(block_height, block_index)` ascending, strictly after `after`; `count` over the whole subtree, pending included; `pending` the subtree's pending rows, newest arrival first, cut to `limit`; `pendingCount` over all of them. The CTE enumerates the subtree — O(subtree) on the `dag_parent_refs (parent_id)` index — and the page is `limit + 1` rows of that enumeration: the one page read whose cost is the set's, not the page's |
| `getDescendantCount(postId)` | `(string) => number` — the whole subtree's row count, pending included, withdrawn rows included: the statement `getSubtreePage` reads its `count` through, stated once; feeds `PostJson.descendantCount` |

> **`StoredPost` is the DAG `Post` with `content: string | null`, `contentHash`, and a required
> `status: PostStatus`** (`'pending' | 'confirmed'`), exported from
> `store/posts.ts` and re-exported from `store/index.ts`. It exists because **`status` is
> node-local state and must not enter `Post`** — `Post` is the DAG type, `PostCommit` the
> consensus type that travels on the wire.
>
> ⚠ **The field is required, not optional, and that is the whole mechanism.** While `postToJson`
> declared `Post & { status?: string }`, a bare `Post` type-checked and `?? 'unknown'` read as a
> verdict rather than an absence — every response served `"unknown"` and nothing complained. A
> required field makes a caller with no status fail to compile instead.

> **`Page<K>` is `{ limit: number, after?: K }`**, already clamped and parsed by the route (HTTP
> API → "Every list a view returns is a page"); `K` is the list's key — `PostKey = { blockHeight,
> blockIndex }` for the post lists, `BoxKey = { value: bigint, id: string }` for karma and credit
> boxes, the box id for bonds and vouches. A page read returns `{ rows, next, count }` — `rows` the
> first `limit` rows of the list's total order strictly after `after`, `next` the last row's key iff
> a row follows it (the statement runs `LIMIT limit + 1`), `count` over the whole set — and its
> predicate is the whole-set read's, stated once as a fragment the `SUM`, the `COUNT` and the page
> share: a second `WHERE` naming the same set is the mirror class the `getKarmaValue` row names.
>
> **A page read touches `limit + 1` entries of one index that serves both its predicate and its
> order.** The post lists range on a row-value comparison — `(block_height, block_index) < (?, ?)`
> on the feed, `>` on a subtree — over `dag_posts (block_height, block_index) WHERE status =
> 'confirmed'`, the author-filtered feed over its `author`-led twin; the karma and credit pages
> mix directions (`value DESC, id`), so with `after` they are two ranges of
> `utxo_boxes (owner, box_type, value DESC, id) WHERE spent_at_block IS NULL` — the equal-value
> tail and the lesser values — concatenated in list order, **at most `2 · (limit + 1)` entries**;
> their pending view (`pending=1`) is that read twice, merged in list order — over the owner's
> confirmed entries, and the same two ranges of `mempool_outputs (owner, box_type, value DESC, box_id)`
> — each entry probed on `mempool_inputs`' key, so past its answered entries it touches one more for
> each of the owner's boxes a pooled entry spends, which the pool's cap bounds (`MEMPOOL_INTERFACE →
> getBoxesPageWithPending`);
> the bond, vouch and escrow pages range by `id` on the partial expression indexes keyed by the
> bond's `inviterId`, the vouch's `targetId`, the vouch's `voucherId` and the escrow's `owner`
> (`json_extract(extra_data, …)`); the pending window of
> `queryPostsPage` and its count read `dag_posts (status) WHERE status = 'pending'` — `limit` entries
> of the pending index in `rowid` order, never a scan of the table. The `SUM` and `COUNT`
> behind a view are scans of the owner's entries in the index its page reads — the pending view's,
> in both of its indexes, each entry probed as its page's are. `getSubtreePage` and
> `getDescendantCount` are the stated exceptions: the CTE enumerates the subtree on
> `dag_parent_refs (parent_id)`, so each is O(subtree) — the count is one walk per row it is read
> for, proportional to the replies under that row, and never a join back to `dag_posts` after the
> walk, the form that scans the table once per row. Nothing else
> in the repo measures cost (`ARCHITECTURE → Design Principles`), so one test per read pins its
> plan to its index and its range.
>
> **A read the node runs per request or per block touches what it answers.** The pages are one case;
> the rest are point reads and bounded ranges, each on an index that serves its predicate: the pool's
> pending view and conflict gate, on the entries' input and output tables, the view by owner on the
> output table's owner index (`MEMPOOL_INTERFACE → Schema`); a vouch's escrow check and its live-pair check at admission, on the escrow-owner and the
> voucher indexes; the ownerless singletons — the emission, treasury, karma-pool, backer-pool and
> genesis-proof boxes — read with `owner IS NULL`, so the owner index answers each by its `(NULL,
> box_type)` prefix (→ "`getGenesisProofBox` orders its `LIMIT 1`"); the producer's rent selection, on
> `utxo_boxes (created_at_block) WHERE box_type = 'credit' AND spent_at_block IS NULL`; a block's
> placeholders, on the placeholder index; the header prune's and the mark's probes of `best_chain`, on
> its `hash` index; and the prune's deletes of `staged_blocks` and `refused_headers` below a height,
> on their `height` indexes (→ Header tree; → Refused headers). **The stated exceptions:** the two
> subtree reads above; `/status`'s aggregates, read once per applied tip (→ Status); the reads that
> run once a process — genesis seeding, the tree's bootstrap (`getUnspentBoxes`,
> `getAllIdentityRecords`), the puller's start (`getMissingBodies`) and the peer table's load; the
> proof retention's sizing pass, at most `PROOF_RETENTION_BLOCKS` rows (→ The block proof); the
> store's answers to `StateView`, which the shadow run alone reads; and the pool's reads its cap
> bounds (the class count, the expiry purge, the fee-rate order — `MEMPOOL_INTERFACE → Eviction`).
> Measured 2026-10-21, each read as a scan and on its index:
>
> | Read | Runs | As a scan | On its index |
> |---|---|---|---|
> | the voucher's vouch page / the escrow page | per request | 397 / 371 ms | 0.04 ms |
> | `hasActiveVouchEscrow` | each vouch's admission | 13 ms | 0.008 ms |
> | an ownerless singleton (`GET /backers`) | per request | 13 ms | 0.014 ms |
> | the rent selection, `limit` 64 | each template | 109 ms | 0.17 ms |
> | `getPlaceholdersAt` | each applied block | 12 ms | 0.009 ms |
> | `pruneHeadersBelow` | each block | 33 ms | 0.05 ms |
> | the pending view by owner (`pending=1`): the page at `limit` 100 / its `COUNT` / the `SUM` | per request | 4.18 / 1.90 / 1.96 ms | 3.62 / 1.63 / 1.66 ms |
>
> — at 500 000 boxes half spent, 200 000 posts and 60 000 heights; the pending view's row at an owner of
> 5 000 credit boxes and a pool of 10 000 entries, 100 of them paying the owner (measured 2026-10-22), its
> confirmed half on the owner index in both columns, so its columns are the pool's half scanned and on
> `idx_mempool_outputs_owner`. An index costs each write of a row
> it holds one entry: the voucher, escrow-owner and rent indexes take a box write from 4.0 µs to
> 4.5 µs (an insert and the spend of half, 200 000 boxes). One test per read pins its plan, as for the
> pages.

**`dag_posts` columns:** `id`, `tx_id` (hex, NOT NULL — the creating transaction's id), `content_hash` (hex, NOT NULL), `content` (**nullable** — `NULL` is
the placeholder), `author`, `parent_refs`, `protocol_version`, `type`, `status`, `block_height`,
`block_index`. There is no `raw_cbor`: a body is stored only after `verifyPostBody` accepted it
against `content_hash`, so the column is the authority and nothing re-verifies it. There is no
`getPostRaw`: a body is read through `getPost`, and no path deletes a row — a withdrawal empties one
(→ Withdrawal transactions).

**Backfill after sync.** A placeholder's body is pulled by id through `requestPostBodies` (NET_INTERFACE → Pull
Requests) by the node's one body puller, whatever net's sync phase — net runs no pull of its own. A placeholder joins
the puller's schedule once the transaction that created it has committed — its block's, or the reorg's that applied
that block — so a reorg that rolls back registers none (→ "What follows the commit is the commit's"); at start, every
placeholder row the store holds joins it (`getMissingBodies`). The schedule is **in block height: the first request
at joining, retries after 1, 2, 4, … blocks, capped at 256**, so an unserved body costs a bounded trickle and never a
loop; the block's relaying peer is asked first, then the connected peers in turn. **One pass runs at a time**, from
the block-applied hook: it takes every entry due at the tip and asks each peer for its share in one call — net splits a
call into requests of at most `MAX_INV_IDS`; a block applied while a pass runs is taken by the pass after it, never by
a second pass beside it, so an entry is asked once at each of its due heights and never again while its request is
open. **An entry whose row is no longer a
placeholder leaves at its turn, unasked** — its body stored by any path, the post withdrawn, or the row deleted
with the pending transaction that held it. A received body is verified and stored through `setPostBody`; `emitPostReceived(postId, peerId, via:
'pull')`.

**A serving reader is asked for what has been due.** The puller asks the serving readers (NET_INTERFACE → Readers →
"A reader is never asked for chain data") for the entries a pass has made due before: an entry reaches readers once its
schedule has advanced, whether a node peer was asked for it and left it unanswered or no node peer was connected to ask.
Two triggers. **Each pass**, after its asks to node peers, sends the due entries that were due before and that its node
peers left unanswered to every serving reader, one call each, and asks no reader when none is left — one peer per due
height would reach the twentieth reader after 2²⁰ blocks. **A serving reader's arrival** (NET_INTERFACE → Readers →
"A reader's arrival has a hook of its own") asks that reader once for every scheduled entry that has been due — a page
is online for minutes, and an entry on its 256-block interval would rarely be due while it is — on a path of its own
that writes no entry's schedule and runs in the puller's one-at-a-time order, never beside a pass; a reader the hook
names that does not serve is asked nothing. A text a reader sends is verified and stored as a node peer's is,
`emitPostReceived(postId, readerPeerId, via: 'pull')`; one that does not verify is the reader's `Misbehavior` penalty
(NET_INTERFACE → ModifierResponse). An entry's first due pass goes to node peers alone, so a node in a cold sync — every
post since its tip a placeholder — asks readers only for what the relaying peer left unanswered.

### Like-records

**Table:** `like_records (target_post_id TEXT NOT NULL, liker_id BLOB NOT NULL,
applied_at_block INTEGER NOT NULL, PRIMARY KEY (target_post_id, liker_id))`. Written
**only** at block application (never by an HTTP route — the retired free-like tier's
`dag_likes` rows were route-written, which is what made the old epoch mint a DAG-index
read inside consensus). The table answers the views and admission's duplicate gate; **the record a rule reads is the
tree's** — `like ‖ postId ‖ liker`, a marker under the state root (`CONSENSUS_INTERFACE → StateView`;
`TYPES_INTERFACE → Layout — tree records`), written from the same effects in the same block. The
`dag_likes` table is **dropped**.

**The topology row's `parent_refs` column is the record, and nothing indexes it**: no consensus path
walks a subtree over topology (the thread's subtree is `dag_parent_refs`', Store Interface → Posts DAG).

| Function | Signature |
|----------|-----------|
| `insertLikeRecord(targetPostId, likerId, blockHeight)` | `(PostId, UserId, number) => void` — **block application only**; records a `likeRecordInsertions` journal side-record; throws on the primary key — the structural dedup |
| `hasLikeRecord(targetPostId, likerId)` | `(PostId, UserId) => boolean` |
| `getLikeRecordCount(postId)` | `(PostId) => number` — lifetime likes on a live post; feeds API `likeCount` |
| `deleteLikeRecord(targetPostId, likerId)` | `(PostId, UserId) => void` — fork-rollback inverse (never records) |

### UTXO

| Function | Signature |
|----------|-----------|
| `getBox(boxId)` | `(string) => AnyBox \| null` |
| `getUnspentBoxes()` | `() => AnyBox[]` — all unspent boxes (for AVL bootstrapping), `ORDER BY created_at_block` with ties in no stated order; `bootstrapAvlProver` sorts them canonically, so no reader depends on the tie order |
| `getKarmaBox(owner)` | `(Uint8Array) => KarmaBox \| null` — one live karma box of the owner, `LIMIT 1` with no `ORDER BY`: an existence read — genesis seeding's, and the funnel's move of net's relay gate after a commit (→ Post transactions) — and never a rule's (`CONSENSUS_INTERFACE → StateView` holds no single-box karma read) |
| `getKarmaOwners()` | `() => string[]` — every identity holding a live karma box, as hex, in no stated order: what net's relay-gate set is seeded from at startup and re-seeded from once a reorg commits (→ Post transactions); a set, so no order reaches anything |
| `getKarmaBoxes(owner)` | `(Uint8Array) => KarmaBox[]` — multi-box listing: full boxes, keyed on `id` |
| `getBackerStakeBox(owner)` | `(UserId) => BackerStakeBox \| null` — the identity's live stake, at most one (→ Backer transition rules) |
| `getBackerPoolBox()` | `() => BackerPoolBox \| null` — the one live pool box, `owner IS NULL … ORDER BY id LIMIT 1` like the emission, treasury and karma-pool reads, so the owner index answers it (→ "A read the node runs per request or per block touches what it answers"); null on a network whose table is empty. `GET /backers` reads it on every request. The store's answer to the settlement's backer-leg read (§The settlement transaction), for the API and the shadow run; the rules read the tree's (→ AVL+ State Root, "The rules read the tree, and nothing else") |
| `getKarmaBoxesPage(owner, page)` | `(Uint8Array, Page<BoxKey>) => { rows: KarmaBox[], next: BoxKey \| null, count: number }` — the view's page of the set `getKarmaBoxes` reads, `ORDER BY value DESC, id` strictly after `after` (two index ranges — `value = ? AND id > ?`, then `value < ?` — concatenated in that order), over the same `KARMA_UNSPENT_WHERE` fragment; never a consensus input — every balance check reads the whole set through `getKarmaBoxes` / `getKarmaValue` |
| `getKarmaValue(owner)` | `(Uint8Array) => bigint` — **summed** value of every unspent karma box: admission reads it for the karma spend rule — `held` is this sum less the pool's pending spends (→ Karma transition rules) — and the services for their courtesy checks; the rules read the tree's (→ AVL+ State Root, "The rules read the tree, and nothing else"). It must sum, never read one box: `getKarmaBox` is `LIMIT 1` with no `ORDER BY`, so a single-box read makes the verdict a function of SQLite's physical row order. Kept as one store function rather than a closure per deps literal, because a consensus-critical read reproduced at each call site is the mirror pattern that produced `computeTxIdLocal` and the copied `u32BE`. The predicate is the `KARMA_UNSPENT_WHERE` fragment that `getKarmaTotal`, the `COUNT` and the page share — the set is named once; the sum is computed here, in process |
| `getKarmaTotal(owner)` | `(Uint8Array) => bigint` — the view's total: `COALESCE(SUM(value), 0)` over `KARMA_UNSPENT_WHERE`, an index scan of the owner's unspent entries; `/karma/:userId`'s `total`. Never a consensus input, and equal to `getKarmaValue` on every owner (a test pins it) |
| `getCreditBoxes(owner)` | `(Uint8Array) => CreditBox[]` — multi-box, `ORDER BY value DESC, id` — a total order, so element `[0]` is a deterministic read; there is deliberately **no single-box credit accessor** (an unordered `LIMIT 1` names an arbitrary row) |
| `getCreditBoxesPage(owner, page)` | `(Uint8Array, Page<BoxKey>) => { rows: CreditBox[], next: BoxKey \| null, count: number }` — the view's page of the set `getCreditBoxes` reads, the same order and clause, over the `CREDIT_UNSPENT_WHERE` fragment |
| `getCreditValue(owner)` | `(Uint8Array) => bigint` — summed value of every unspent credit box: `COALESCE(SUM(value), 0)` over `CREDIT_UNSPENT_WHERE`, the fragment `getCreditBoxes` and the page share; a view read (`/credits/:userId`'s `total`), not a consensus input |
| `getRentEligibleCreditBoxes(height, period, limit)` | `(number, number, number) => { box: CreditBox, txId, index }[]` — the producer's rent selection: unspent credit boxes created before `height − period`, oldest first (`created_at_block` ascending), at most `limit`, read for every template (→ Storage rent is a transition requiring no signature). A range of `utxo_boxes (created_at_block) WHERE box_type = 'credit' AND spent_at_block IS NULL`: `limit` entries, never the credit set |
| `getBondsInvitedAt(maxInvitedAt, limit)` | `(number, number) => BondBox[]` — bonds whose invitee's record carries `invitedAtBlock` **at or before** `maxInvitedAt`, **ascending `(invitedAtBlock, box id)`**, capped at `limit` — the settlement's carry-forward bond leg. The caller subtracts `INVITE_PROBATION_BLOCKS` from the settle height, so the store stays free of network parameters. ⛔ **The query MUST require `invitedAtBlock > 0`**: `0` is every never-invited identity, so at the single height where `settleHeight == INVITE_PROBATION_BLOCKS` the argument is `0` and an unguarded match sweeps the whole table |
| `getBondBoxesPage(inviterId, page)` | `(UserId, Page<string>) => { rows: BondBox[], next: string \| null, count: number }` — the inviter's **unspent** bonds (`spent_at_block IS NULL`), ascending `id` strictly after `after` (`id > ?`); `count` over the whole set |
| `getVouchesForTargetPage(targetId, page)` | `(UserId, Page<string>) => { rows: VouchBox[], next: string \| null, count: number }` — the identity's unspent vouch boxes (`store/vouch-queries.ts`), ascending `id` strictly after `after`, the rows selected in the page statement; `count` over the whole set, read through `getVouchCountForTarget` |
| `getVouchCountForTarget(targetId)` | `(UserId) => number` — the unspent vouch boxes whose target is the identity, `COUNT(*)` over `VOUCH_TARGET_WHERE` on `idx_utxo_boxes_vouch_target`; feeds the page's `count` |
| `getVouchesForVoucherPage(voucherId, page)` | `(UserId, Page<string>) => { rows: VouchBox[], next: string \| null, count: number }` — the identity's own unspent vouch boxes, ascending `id` strictly after `after`; `count` over the whole set. Over `utxo_boxes (json_extract(extra_data, '$.voucherId'), id) WHERE box_type = 'vouch' AND spent_at_block IS NULL`, the target index's twin |
| `getVouchBoxes(voucherId, targetId)` | `(UserId, UserId) => VouchBox[]` — every live vouch box for the pair, ascending `id`; `getVouchBox` answers the first — the `StateView` read, used for existence (`CONSENSUS_INTERFACE → StateView`) |
| `getLikeAccrualBoxes(author)` | `(UserId) => LikeAccrualBox[]` — every live `like_accrual` box naming the author, ascending `id`: the carry box and the block's markers alike, told apart by the settlement's carry lookup, which composes over this read (`CONSENSUS_INTERFACE → StateView`) |
| `insertBox(box)` | `(AnyBox) => void` — writes the provenance columns, and nothing else — the journal and net's karma membership follow the block's effects (→ Block Journal, → Post transactions) |
| `consumeBox(boxId, consumedAtBlock)` | `(string, number) => void` — mark a **live** box spent. ⛔ **Throws `BoxNotLiveError` when no live row matched.** The `UPDATE` carries `AND spent_at_block IS NULL` and checks the row count, so a spend of a box the store does not hold live fails loudly instead of updating nothing. ⚠ **Not a `CorruptChainStateError`** — a caller naming a box the store does not hold live is a rejection, not a reason to stop the node. It does nothing else |
| `unconsumeBox(boxId)` | `(string) => void` — un-mark spent (fork-rollback inverse; never records) |
| `deleteBox(boxId)` | `(string) => void` — (fork-rollback inverse; never records) |

(P2-D deleted the like-box readers — `getLockedLikeBoxes`, `getUnspentLikeBoxes`,
`getUnprocessedLockedLikeBoxes`, `getPostTotalLikes` — and `markLikeBoxesTallied`, the
epoch's sentinel-spend choke point. Like counts come from `getLikeRecordCount`.)

#### Box provenance columns

`utxo_boxes` carries each box's creating-transaction provenance, because
`BoxBase` does (`TYPES_INTERFACE.md` → BoxId):

| Column | Type | Meaning |
|--------|------|---------|
| `tx_id` | `TEXT` | Creating transaction — real, or synthetic (→ "Box Identity and Mint Provenance") |
| `output_index` | `INTEGER` | u32 position within that transaction's outputs |

`rowToBox` restores both onto every box it reconstructs; `insertBox` writes
them. `id TEXT PRIMARY KEY` stays and **becomes sound at phase G**: two
byte-identical boxes in one block currently collide on it (a plain `INSERT`
throws and the totality catch rejects the whole block), which provenance-derived
ids make structurally impossible. Do not paper over the window with
`INSERT OR REPLACE` — that would silently drop a box.

`UNIQUE(tx_id, output_index)` is required. A `(txId, index)` pair names exactly
one box by construction, so no valid block can trip it; the constraint turns a
derivation bug into a loud failure rather than silent state corruption.

**Migration window (phases B–F):** both columns are nullable, and the unique
index tolerates that because SQLite treats NULLs as distinct — producers do not
set provenance until phase C. **Phase G makes them `NOT NULL`.**

#### `created_at_block` is a store column, never a consensus input

The **column** is a denormalisation of the box's own `createdAtBlock`, written at
insert from the field the creator declared and signed (§Populating the record).
It is honest because the field it copies is committed — not because the store
observed anything.

> ⚠ **Consensus code MUST NEVER read `created_at_block`.** It is not committed
> in the `stateRoot`, so a node bootstrapping from an AVL snapshot cannot
> reconstruct it. A consensus read would be an undetectable divergence surface:
> two nodes agreeing on every committed byte could still disagree. No assertion
> can enforce this — it is a contract and code-review rule.

Legitimate readers are `getUnspentBoxes` ordering and display.
**`getUnspentBoxes` feeding `bootstrapAvlProver` is not a counterexample:** the
bootstrap sorts by boxId at the prover boundary, so the SQL order never
reaches the tree. That sort is what makes this column safe to keep.

Consensus reads its heights elsewhere — locks from `lockedUntilBlock`, bond
probation and the decay clock both from the identity record below, and a creation
height from the **box field** (`TYPES_INTERFACE` → "createdAtBlock is a box field,
and it is CREATOR-DECLARED"), which the `stateRoot` commits and this column only
mirrors.

### Identity Records

The second committed entity alongside boxes: the per-identity decay clock. It may
read neither height that meets `insertBox` — a box's `createdAtBlock` is
creator-declared, so a backdated box would backdate its owner's clock, and the
`created_at_block` column is uncommitted. So the clock lives in committed state.

**The type `IdentityRecord` and the record's tree key `identityKey` are `@dagsocial/types`'** (`TYPES_INTERFACE →
Identity record and karma valuation`, `→ The tree keys`), as the layout is (`TYPES_INTERFACE → Layout — IdentityRecord`), so that a light
client derives the key it asks a proof for and decodes the value it is served with the code the node runs. This section
holds what is the store's: the table, its functions, the writers, the lifecycle, and what the fields mean.

```
IdentityRecord {
  lastActivityBlock: number     // u32 — starts at the claim height that creates the record; advanced when block application applies the owner's post transaction, thread or reply
  lastDecayBlock: number        // u32 — the height decay is settled through; a squaring writes it (→ Karma decay)
  invitedAtBlock: number        // u32 — height the invite grant applied; 0 = never invited
  lifetimeLikesReceived: bigint // likes this identity has ever received; never decremented
  memberSinceBlock: number      // u32 — 0 = never a member; else the height the bar was first met, or a root's grant conferred it — the AGE, never reset; a root's is the genesis mint height
  memberBar: number             // u32 — D(N) at first set, never reset; 0 on a root and on a root's invitee
  memberVouches: number         // u32 — live counted vouches naming this identity
  memberLikes: bigint           // likes received from members; never decremented
  invitesUsed: number           // u32 — bonds this identity has created; never decremented
}
member(m) ⟺ memberSinceBlock > 0 ∧ memberVouches ≥ memberBar        — derived, stored nowhere
root(m)   ⟺ memberSinceBlock > 0 ∧ memberBar = 0 ∧ invitedAtBlock = 0 — derived, stored nowhere (ARCHITECTURE → Roots)
```

⛔ **The outstanding like accrual is deliberately NOT a field here.** The carry sits in a
`LikeAccrualBox` — **the box IS the carry** (ARCHITECTURE → Likes) — and a record field
beside it would be two representations of one quantity, free to disagree. The carry reaches
the `stateRoot` either way, because every box does.

**The record's existence is the invite bar; `invitedAtBlock` is the probation
clock and nothing else.** An invite may only name a key holding no record at all,
so the field decides one thing: the paired bond settles at
`invitedAtBlock + INVITE_PROBATION_BLOCKS`. A bond therefore carries no probation
fields of its own.

⚠ **`0` is a reachable value here, not a safe sentinel.** Every identity that
received karma without being invited carries it — the genesis committee and the seeded faucet
identity, the roots, which is what makes it the clause that separates a root from a root's invitee
(ARCHITECTURE → Roots) — so *"never invited"* and *"invited at block 0"* are not
distinguishable by the value alone. **Any sweep keyed on this field must exclude
`0` explicitly**, and there is exactly one height where it matters: when
`settleHeight == INVITE_PROBATION_BLOCKS`, the target `invitedAtBlock` is `0` and
an unguarded query matches every never-invited identity in the table.

**`lifetimeLikesReceived` is monotonic, and that is the point.** Per-block like
settlement increments it; **nothing decrements it.** Deriving the
count by joining live posts instead would let a third party burn someone else's
bond: Alice invites Bob, Bob replies in Carol's thread and earns likes, Bob
withdraws the reply, and Alice's stake forfeits. That is precisely what *"you may
destroy your own stake, never someone else's"* forbids. Likes carry economic weight, so they
fall under it.

**Five fields hold standing** (`ARCHITECTURE → Membership`): `memberSinceBlock` is the age — `0`
never a member, else the height the bar was first met or a root's grant conferred it, written once
and never reset; `memberBar` is `D(N)` at that moment, `0` on a root and on a root's invitee;
`memberVouches` counts the live counted
vouches naming the identity; `memberLikes` counts likes received from members; `invitesUsed`
counts the bonds the identity has created. `member(m)` is evaluated from them and stored nowhere.

⛔ **Seven fields on this record can be silently destroyed by a careless writer.**
The record is a full-row upsert and the type forces every field *present*, so a
writer passing `0` compiles and passes typecheck while erasing a probation clock,
a like history or a membership. **Every writer other than the one that owns a field carries the
stored value through unchanged** — `invitedAtBlock` and `lastActivityBlock`'s
**epoch** are owned by the grant path (the grant write initializes the activity
clock to the grant height; advancement is block application's — §Populating the record),
`lifetimeLikesReceived` by the lifetime-counter bookkeeping, `memberSinceBlock` and `memberBar`
by the membership pass at first set or by the settlement's grant step for a root's invitee
(→ Bond transition rules) — each once, never again — `memberVouches` by the vouch counter's
one function (cast `+1`, consumption `−1`, each iff counted — → Vouch transition rules),
`memberLikes` by the like counters beside `lifetimeLikesReceived`, `invitesUsed` by the
invite-create apply.

**Tree key** — `identityKey(identityId)`: the tag `0x02`, then the raw `identityId` (`TYPES_INTERFACE → The tree
keys`). An `identityId` is 32 *attacker-chosen* bytes (a public key), and the key's first byte — not a hash — is what
keeps a record apart from every box key and every other entity kind, whatever the id.

**Table:** `identity_records (identity_id BLOB PRIMARY KEY, last_activity_block
INTEGER NOT NULL, last_decay_block INTEGER NOT NULL, invited_at_block INTEGER
NOT NULL DEFAULT 0, lifetime_likes_received INTEGER NOT NULL DEFAULT 0,
member_since_block INTEGER NOT NULL DEFAULT 0, member_bar INTEGER NOT NULL DEFAULT 0,
member_vouches INTEGER NOT NULL DEFAULT 0, member_likes INTEGER NOT NULL DEFAULT 0,
invites_used INTEGER NOT NULL DEFAULT 0)`. The
SQL table keys on the raw 32 bytes; the tree key is derived. Both are total
functions of the identity, so the two representations cannot drift.

#### Layout — IdentityRecord

**The layout is `TYPES_INTERFACE → Layout — IdentityRecord`**, and its encoder `identityRecordBytes` /
`identityRecordFromBytes` of `@dagsocial/types`, so that a light client decodes a proven record with the code the node
runs; every record kind's codec is `types`' (`TYPES_INTERFACE → Layout — tree records`).

The tree value is `identityRecordBytes(record)` — no wrapper, no tag of this package's own: the tag is field 1 of the
layout, as `enum8(boxType)` is field 1 of a box record, and the four-part boundary check applies on the read
(`TYPES_INTERFACE → The boundary check`). Every field is always written, zero included; the domains and the
encodable-versus-storable gap on `lifetimeLikesReceived` are stated with the layout.

| Function | Signature |
|----------|-----------|
| `getIdentityRecord(identityId)` | `(UserId) => IdentityRecord \| null` |
| `putIdentityRecord(identityId, record)` | `(UserId, IdentityRecord) => void` — upsert. The journal entry and the row it replaces are the effects' writer's (→ Block Journal) |
| `deleteIdentityRecord(identityId)` | `(UserId) => void` — fork-rollback inverse only; never records |

**Lifecycle:** created on first karma receipt, on the first like received (the
lifetime-counter write), or at genesis seeding for a root; **never deleted** in normal
operation — only by rollback. Deleting at zero balance would keep the tree
smaller but would require revert to resurrect records with their exact prior
values; unbounded-but-simple is the deliberate choice at this stage.

**Key type is `UserId`. There is no separate identity type, and there should not
be one.** Spec G D5 originally called for a branded `IdentityId` alias over the
same 32 Ed25519 public-key bytes, on the reasoning that it would make future key
rotation a one-definition change rather than a re-keying of committed state.
That does not hold: box `owner`, `likerId`, `inviterId` and `voucherId` are the
same pubkey and all typed `UserId`, so if rotation ever lands, box *ownership*
has to move to the stable identity as well — otherwise karma stays owned by a
retired key. The two types would move together, not diverge, and the seam cannot
be exercised on the decay record alone. Branding buys safety only between things
that are structurally identical but semantically different; these are
semantically the same thing, so it buys nothing and costs a cast at every
boundary. **D5 is withdrawn** (spec corrected 2026-08-05).

The record's tree key is unaffected — its tag keeps it apart from the box keys, a distinct concern from how the
bytes are typed.

#### Populating the record

- **`lastActivityBlock`** — advanced by **block application**, to the block's
  height, when a post transaction applies — a transaction carrying a `post`
  commit, thread or reply: its karma inputs share one owner, the post's author
  (→ Post transactions), and that owner's record is written through
  `putIdentityRecord` after the transaction's box writes, so reverse replay
  restores it before the boxes it followed. **Whether or not the transaction
  leaves a karma output** — a post paid from an exact balance is activity. No
  other user transaction advances it: a like, an invite, a vouch cast or unvouch,
  a username claim or burn, a withdrawal, a bare consolidation and every credit
  transaction leave it where it stands. The settlement's consumption of karma
  boxes (the decay leg) and every settlement output — grants, payouts, vests,
  returns, refunds, decay re-emits — leave it untouched: they apply outside the
  user-transaction loop.
- **`lastDecayBlock`** — written only by a squaring of that owner, to the height it settles decay through
  (→ Karma decay), which is at most the squaring's own height.
- **`invitedAtBlock`** — written only by block application when an invite grant
  applies (the settlement's grant leg); every other writer carries it through.
- **`lifetimeLikesReceived`** — bumped only by the lifetime-counter bookkeeping
  after the settlement, for every author who received likes in the block; only
  ever adds.
- **`memberSinceBlock`, `memberBar`** — written once and never again: by the membership pass at
  first set (→ Membership pass), or by the settlement's grant step for a root's invitee
  (→ Bond transition rules); a root's at genesis seeding.
- **`memberVouches`** — the vouch counter's one function: `+1` at a counted cast's apply, `−1` at
  a counted vouch box's consumption, by the unvouch or the settlement's lapse leg (→ Vouch
  transition rules).
- **`memberLikes`** — bumped beside `lifetimeLikesReceived` by the like counters, by the likes
  whose liker was a member at apply; only ever adds.
- **`invitesUsed`** — `+1` at the invite-create arm's apply; only ever adds.

**Two heights, and they answer different questions.**

⛔ **The `created_at_block` COLUMN takes the box's own `createdAtBlock`** — the height its creator
declared and signed, which `canonicalBoxBytes` encodes and the box id covers. The column is a
denormalisation of a committed field, not an independent observation.

⛔ **The ACTIVITY CLOCK takes the applying block's height** — `applyBlock`'s, the height this block
is settling at. It must not read any box's `createdAtBlock`: the clock records *when the chain saw activity*,
and a creator-declared value is not that. **A backdated box would otherwise backdate its owner's
decay clock**, which is the one place the loose creator-declared bound would become exploitable.

The clock moves only inside `applyBlock` — block application is the one writer that knows the height
a block settles at.

**A missing record means maximally stale, never "skip this owner".** The
fallback is `{lastActivityBlock: 0, lastDecayBlock: 0}`. Both total options are
defensible in isolation and they fail in **opposite directions**, which is why
the choice belongs here rather than in whoever writes the code: over-charging an
identity by a fraction of an interval is recoverable and visible, whereas
silently exempting one from decay forever is an unbounded economic hole and
looks like nothing at all. Choose the recoverable failure.

With genesis writing its own record (below), this path should be unreachable —
but "should be unreachable" is exactly the condition under which a silent
exemption would never be noticed.

**Genesis is the one box created outside block application.** `ensureSystemKarmaBox`
runs at startup and outside block application, so nothing writes the system
identity's record. It
must be given one explicitly at `genesisHeight`, **not** left to a
default-to-zero: `genesisHeight` is `1` (`currentHeight > 0 ? currentHeight : 1`),
and a `{0, 0}` default makes the system identity go stale exactly one block
earlier than the old code did. With `threshold = 100`, the old predicate goes
stale at height 101 (`1 > 101 − 100` is false); `lastActivityBlock = 0` goes
stale at 100.

**`bootstrapAvlProver` MUST feed identity records, not only boxes.** It
currently walks `getUnspentBoxes` alone. Records reach the tree through the
journal during block application, so from phase D onward a node that restarts
with empty AVL storage would rebuild a tree containing **no records at all** and
compute a different `stateRoot` than one that stayed up — the same
restart-triggered fork class as 1a and 1c, introduced by populating the record.
Records are fed in the same canonical order as boxes (lexicographic by hex key).
A bootstrapped tree and a live tree must agree once records exist, and that
needs a test.

> ⚠ **SUPERSEDED (2026-08-07) — rebuilding the tree from the UTXO set is unreachable and
> unsound, and the requirement above is retired. Re-verified 2026-08-11.** The requirement
> was the right fix for the tree it described; the mechanism itself does not survive scrutiny.
>
> ⚠ **The function is retained, not deleted.** `bootstrapAvlProver` lives in
> `node/src/state/avl-prover.ts` with exactly one production caller, `seedGenesisState`, which feeds
> the fixed genesis set — boxes and identity records, via `getAllIdentityRecords` — into the EMPTY
> tree: the one full-set feed with no history to lose (AVL+ State Root → "AVL+ tree shape is
> history-dependent"). `src/index.ts` has no rebuild-from-UTXO-set path. This marker read "is being
> removed" — a *decision*, stated in the future tense, which then never got a follow-up.
> **Superseded describes the requirement; it does not describe the tree.**
>
> - **Unreachable.** The trigger is `storage.version() === null`, and under
>   `@ergots/avltree` 0.4.0 the `PersistentBatchAVLProver` constructor writes
>   the empty-tree version to empty storage — so the condition is statically
>   false after `createAvlProver()`. Almost certainly a regression from the
>   0.4.0 migration (`7c8fbe5`), unnoticed because nothing exercised the path.
> - **Unsound even if revived.** AVL+ tree *shape* is history-dependent, so a
>   tree rebuilt by re-inserting a set does not generally have the digest of a
>   tree grown incrementally to the same content. Measured: identical 7-box
>   content agreed on the digest in **6 of 10 rounds** (content lookups agreed
>   10/10). A rebuilt node would therefore fork against a node that never
>   restarted — the failure the rebuild exists to prevent.
>
> **The sound restart path is the persisted tree**, which the constructor
> loads and which is what every normal restart already uses. Replay from the
> journal would also be sound and is not built.
>
> **Operational consequence: AVL storage must never be wiped independently of
> the chain.** There is no recovery path that reconstructs a matching tree
> from boxes. Wiping both together is the only supported reset.

### Network record

The third committed entity: one record holding the member count `N` (`ARCHITECTURE →
Membership`), which feeds `D(N)` and therefore validity, so it must be committed and O(1) to read.

```
NetworkRecord {
  memberCount: number           // u32 — the number of identities for which member(m) holds
}
```

**Tree key** — `networkKey()`: the tag `0x03` alone, zero-padded (`TYPES_INTERFACE → The tree keys`). **Value** —
`u8` **`0x81`** ‖ `vlqU(memberCount)`, `types`' codec (`TYPES_INTERFACE → Layout — tree records`): the high bit says
"not a box", as `0x80` does (→ Entity kinds). `boxFromRecordBytes` refuses the tag as it refuses `0x80`; the proof
endpoint serves it as `kind: 'network'`.

**Written** by the membership pass alone, once per block that changes `N`, through
`putNetworkRecord` — journalled on `putIdentityRecord`'s pattern (→ Block Journal): the value it
replaces is captured, the put recorded, rollback exact. **Seeded** at genesis with the root count,
inside the seeding transaction, and fed to the empty tree with the boxes and the identity records
(→ The genesis state root is checked fail-stop); every `genesisStateRoot` covers it.

**Table:** `network_record (id INTEGER PRIMARY KEY CHECK (id = 1), member_count INTEGER NOT
NULL)` — one row, present from seeding on.

| Function | Signature |
|----------|-----------|
| `getNetworkRecord()` | `() => NetworkRecord` — the one row; throws where none exists, which is a store that was never seeded |
| `putNetworkRecord(record)` | `(NetworkRecord) => void` — upsert. The journal entry and the row it replaces are the effects' writer's (→ Block Journal) |

*Alternative considered:* a `memberCount` field on the karma pool box. Rejected — the pool box
is "no owner, no trailing fields" by contract and a population count is not a value.

### Username records

The fourth and fifth committed entities: one record per held name and one per holding identity
(`ARCHITECTURE → Usernames`; the arms → Username transition rules).

```
NameRecord {                     // keyed by the name's canonical form
  boxId: string                  // hex — the live username box
  claimedAtBlock: number         // the height of the block whose claim created it
}

HolderRecord {                   // keyed by the identity
  claimAvailable: boolean        // the free claim stands
  boxId: string | null           // hex — the identity's name box, or none
}
```

**Tree keys** — `nameKey(canonical(name))` and `holderKey(identityId)` (`TYPES_INTERFACE → The tree keys`);
`canonical(name)` is the byte-wise ASCII lowercase (`TYPES_INTERFACE → Content limits`). **Values** —
`u8` **`0x82`** ‖ `b32(boxId)` ‖ `vlqU(claimedAtBlock)` for the name record, and `u8` **`0x83`** ‖
`u8(claimAvailable)` ‖ `opt(b32(boxId))` for the holder record, both `types`' codecs (`TYPES_INTERFACE → Layout —
tree records`): the high bit says "not a box" as `0x80` and `0x81` do (→ Entity kinds); `boxFromRecordBytes` refuses
both tags; the proof endpoint serves them as `kind: 'username'` and `kind: 'holder'`.

**An absent holder record means `{ claimAvailable: true, boxId: null }`, and a record equal to that
meaning is never written** — a burn removes the record rather than writing the absent state, so absence
has one encoding.

**Written** by block application alone — the claim and the burn arms. **`applyBlock` emits both
mutations** (`CONSENSUS_INTERFACE → BlockEffects`): a claim writes the name record and the holder record
`{ claimAvailable: false, boxId }` for its owner, a burn removes both; the node writes them through
`putUsername` and `deleteUsername` and journals each with the value it replaces, rollback exact (→ Block
Journal). Nothing seeds them; the genesis state holds none, and every existing `stateRoot` is what it was.

**Table:** `usernames (name_lower TEXT PRIMARY KEY, name TEXT NOT NULL, owner TEXT NOT NULL UNIQUE,
box_id TEXT NOT NULL, claimed_at_block INTEGER NOT NULL)`, created `IF NOT EXISTS` as every table is, so
a store written before it existed gains it at the next start. The holder record's two facts are the
row: `boxId` is the row's, and `claimAvailable` is **derived at read time** — `false` iff a row's `owner`
is the identity. The marketplace unit's `{ 1, boxId }` state will need a column of its own then, not
now.

| Function | Signature |
|----------|-----------|
| `getUsername(nameLower)` | `(string) => UsernameRow \| null` — the row for a canonical name |
| `getUsernameByOwner(owner)` | `(UserId) => UsernameRow \| null` — the identity's name, at most one |
| `putUsername(row)` | `(UsernameRow) => void` — the claim's write |
| `deleteUsername(nameLower)` | `(string) => void` — the burn's write |
| `countUsernames()` | `() => number` — `/status`'s `usernameCount` |

`UsernameRow { nameLower, name, owner, boxId, claimedAtBlock }` — `name` as typed, `nameLower` its
canonical form.

### Vouch escrows

**There is no vouch-cooldown store machinery.** An unvouched stake waits in a
`VouchEscrowBox` — an ordinary box in the UTXO set and therefore in the
`stateRoot` — created as the unvouch transaction's output and consumed by the
settlement of the first block at or past `releaseAtBlock` (§The settlement
transaction). The escrow's create and spend are box mutations in the block's
effects like any other box's (→ Block Journal); no bespoke side-records exist.

| Function | Signature |
|----------|-----------|
| `hasActiveVouchEscrow(voucherId)` | `(UserId) => boolean` — true while any unspent `vouch_escrow` box names the voucher as `owner`, one probe of the escrow-owner index `utxo_boxes (json_extract(extra_data, '$.owner'), id) WHERE box_type = 'vouch_escrow' AND spent_at_block IS NULL`. The pool's admission reads it for the cast gate (§Vouch transition rules); the rules read the tree's (→ AVL+ State Root, "The rules read the tree, and nothing else") |
| `getVouchEscrowsFor(voucherId)` | `(UserId) => VouchEscrowBox[]` — every unspent escrow naming the voucher as `owner`, ascending box id, on the escrow-owner index. The store's answer to the `StateView` read, for the shadow run (`CONSENSUS_INTERFACE → StateView`) |
| `getVouchEscrowsForPage(voucherId, page)` | `(UserId, Page<string>) => { rows: VouchEscrowBox[], next: string \| null, count: number }` — the API's cooldown page (`GET /vouches?voucher=X&cooldowns=1`): the same set, ascending `id` strictly after `after`, on the escrow-owner index; `count` over the whole set |
| `getVouchEscrowsReleasableAt(height, limit)` | `(number, number) => VouchEscrowBox[]` — every unspent `vouch_escrow` with `releaseAtBlock <= height`, **ascending `(releaseAtBlock, box id)`**, capped at `limit`. The store's answer to the settlement's escrow-leg read (§The settlement transaction), for the shadow run; the rules read the tree's (→ AVL+ State Root, "The rules read the tree, and nothing else") |
| `getLapsedVouches(limit)` | `(number) => VouchBox[]` — the unspent `vouch` boxes whose `voucherId`'s identity record is a lapsed member (`memberSinceBlock > 0` and failing `member(voucher)` — `isLapsedMember`, `CONSENSUS_INTERFACE → What it holds`), **ascending box id**, at most `limit`. The store's answer to the settlement's lapse-leg read, in its own order — the shadow run compares it with the tree's as a set; the rules read the tree's, voucher by voucher (§The settlement transaction) |

⛔ **A block-application effect keyed on node-local SQL that no committed root
covers is a fork waiting to happen** (§the settlement transaction's determinism
obligation). The escrow being a box is what satisfies that here: every rule
that reads it reads committed state.

### Block Topology

| Function | Signature |
|----------|-----------|
| `insertBlockTopology(postId, parentRefs, author, blockHeight)` | `(string, string[], string, number) => void` |
| `getSubtreeTopology(rootPostId)` | `(string) => Set<string>` |
| `getTopologyAuthor(postId)` | `(string) => string \| null` |
| `rollbackBlockTopology(blockHeight)` | `(number) => void` |

`block_topology` rows record `(post_id, parent_refs, author, block_height)` —
all sourced from the confirming block's post transactions (consensus data, never
from local DAG content). `author` is the creating transaction's signer;
`getTopologyAuthor` returns `null` for posts no applied
block has confirmed. Idempotent insert (first block to confirm a postId wins);
`rollbackBlockTopology` removes a reverted height's rows wholesale.

**A post's confirmation records its author and its height twice, from the same effects**: in the post record under the
state root — `post ‖ postId`, holding the author, the height and the standing (`TYPES_INTERFACE → Layout — tree
records`) — and in this table. **Block application reads the record, through the tree view**
(`CONSENSUS_INTERFACE → StateView`); admission and the views read the table (→ AVL+ State Root, "The SQLite tables
are written from the same effects and answer the API only"). A post's *recorded* author and height are that pair's:
one write feeds both, so the two cannot disagree.

### Mempool

| Function | Signature | Description |
|----------|-----------|-------------|
| `insertUtxoTx(tx, txId, expiresAtHeight)` | `(UtxoTransaction, TxId, number) => number` | Queue UTXO tx under the id its caller computed, returns rowid |
| `getPendingEntries(limit)` | `(number) => PoolEntry[]` | FIFO-ordered pending entries |
| `getBoxWithPending(boxId)` | `(string) => AnyBox \| null` | The pending view — confirmed ∪ pending outputs − pending inputs, three point reads on the pool's input and output tables and the confirmed set; submission's `getBox`, never block application's (MEMPOOL_INTERFACE → getBoxWithPending; → Block finalization) |
| `getBoxesPageWithPending(owner, boxType, page)` | `(Uint8Array, 'karma' \| 'credit', Page<BoxKey>) => { rows: (KarmaBox \| CreditBox)[], next: BoxKey \| null, count: number }` | The same view asked by owner, one page in `value DESC, id` strictly after `after`: the owner's confirmed boxes of that type no pooled entry spends, beside the pooled outputs of that type to the owner no pooled entry spends — the listings' `pending=1` (→ UTXO queries; MEMPOOL_INTERFACE → getBoxesPageWithPending) |
| `getBoxTotalWithPending(owner, boxType)` | `(Uint8Array, 'karma' \| 'credit') => bigint` | `COALESCE(SUM(value), 0)` over the set the page reads — `total` under `pending=1` |
| `getHeldEntry(txId)` | `(string) => { expiresAtHeight: number, txBytes: Uint8Array } \| null` | The pool's entry for one transaction id, one point read — admission's first question (MEMPOOL_INTERFACE → getHeldEntry) |
| `followAppliedBlock(height, appliedTxIds, spentBoxIds)` | `(number, readonly string[], readonly string[]) => number` | The pool's part of every applied block, inside its write: the confirmed entries by `tx_id`, then every entry the block's spends, its expiry or its ceiling leave no place for, with their dependents (MEMPOOL_INTERFACE → followAppliedBlock) |
| `purgeExpired(currentHeight)` | `(number) => number` | `followAppliedBlock`'s expiry half — the entries past their expiry or their ceiling, with their dependents (MEMPOOL_INTERFACE → purgeExpired) |
| `removeUnconfirmed(rowids)` | `(readonly number[]) => number` | Every unconfirmed exit: the entries, their dependents down the chain, each post entry's pending row (MEMPOOL_INTERFACE → removeUnconfirmed) |
| `removeUnreturned(reverted)` | `(readonly { txId: string, tx: UtxoTransaction }[]) => number` | A switch's leftovers: each reverted transaction neither pooled nor applied again takes its post's pending row and every pooled entry spending its outputs or replying to its post, down the chain (MEMPOOL_INTERFACE → removeUnreturned) |
| `hasPendingLike(targetPostId, likerId)` | `(string, string) => boolean` | SQL EXISTS over gate metadata — unbounded |
| `countPendingInvites(inviterId)` | `(string) => number` | SQL COUNT over gate metadata — the count admission holds a member's bonds to (MEMPOOL_INTERFACE → Correctness gates) |
| `hasPendingInvitee(inviteeId)` | `(string) => boolean` | SQL EXISTS over `invite_invitee` — one pending bond per invitee |
| `hasPendingVouch(voucherId, targetId)` | `(string, string) => boolean` | SQL EXISTS over gate metadata — the pending mirror of one live vouch per `(voucher, target)` pair (§Vouches) |
| `hasPendingClaim(nameLower)` | `(string) => boolean` | SQL EXISTS over `username_lower` — the pending mirror of one live name per canonical form (→ Username transition rules) |
| `hasPendingClaimBy(claimantId)` | `(string) => boolean` | SQL EXISTS over `username_claimant` — the pending mirror of one name per identity |
| `hasPendingWithdraw(postId)` | `(string) => boolean` | SQL EXISTS over `withdraw_post` — one pending withdrawal per post |
| `removeEntry(rowid)` | `(number) => void` | Remove confirmed entry by rowid — the sweep of a mined block that applied |
| `setMempoolCap(n)` | `(number) => void` | Set the pool bound; `index.ts` calls it once at startup with `config.maxMempoolEntries` (`MEMPOOL_INTERFACE → setMempoolCap`) |

All insert functions throw a typed `MempoolFullError` at `MAX_MEMPOOL_ENTRIES`
(default 10000). Three callers, three behaviors: routes map it to 503; gossip
relay handlers drop the entry and log; **reorg re-insertion**
(`services/fork-resolution.ts`, returning reverted txs to the
pool) also drops-and-logs — it runs inside the chain-switch SQLite transaction,
so an escaping error would roll back the reorg and strand the node on the
lighter chain, turning mempool pressure into a consensus-liveness failure.
Full semantics in `MEMPOOL_INTERFACE.md`.

`PoolEntry`:
```
{
  rowid: number
  entryType: "utxo_tx"
  utxoTxBytes: Uint8Array | null
  expiresAtHeight: number
  createdAt: string
}
```

See `MEMPOOL_INTERFACE.md` for the full mempool contract.

### Ordering blocks

| Function | Signature |
|----------|-----------|
| `createOrderingBlock(block, interlinks)` | `(OrderingBlock, string[]) => void` — `interlinks` is the vector the header committed to, stored `encodeInterlinks`'d in the `interlinks` column |
| `getOrderingBlock(height)` | `(number) => OrderingBlock \| null` — the whole row decoded, body included: `GET /blocks/:height`'s read. A reader that needs a header reads `getHeaderAt` |
| `getCurrentHeight()` | `() => number` |
| `getOrderingBlockHash(height)` | `(number) => string \| null` — the stored `block_hash` column, no row decode |
| `getHeightByBlockHash(hash)` | `(string) => number \| null` — indexed point lookup on the same column |
| `getInterlinks(height)` | `(number) => string[] \| null` — the stored vector, decoded; `null` for no row; a row that will not decode is `UnreadableStoredBlockError` |
| `getHeaderAt(height)` | `(number) => BlockHeader \| null` — the row's `header_bytes` decoded and nothing else; `null` for no row; a header that will not decode is `UnreadableStoredBlockError`. The `GetHeaders` serve arm's read (Sync handlers) |
| `deleteOrderingBlock(height)` | `(number) => void` — for fork rollback |

**Who reads the `block_hash` column, and who deliberately does not.**
`getOrderingBlockHash` is the read behind net's providers — the claim's tip hash and the header-standing
check — serving (`GET /blocks/current`), and the pipeline's comparison of the applied chain with the best chain
(Fork choice decides on verified headers → "The switch."): each
wants the insert-time hash and none needs the row decoded. The apply path's
chain-link check and the block creator's previous-block hash read the previous
header through `getHeaderAt` — `header_bytes` alone, never the body — and
**recompute from the decoded header instead, and must keep doing so**: the
recompute is the corrupt-header tripwire (`UnhashableStoredHeaderError` — a
column read returns the insert-time hash over a header row that has since
rotted), and `verifyBlockChainLink` recomputes internally in any case.

**The `interlinks` column is a cache of the header chain, never journaled.** `I(h)` is a function of
the headers below `h` (`TYPES_INTERFACE` → Interlink vector), so the column can always be rebuilt from
`header_bytes`. It is written by `createOrderingBlock` with the vector the funnel verified, and read by the
funnel for the next block's check and by the block creator for the template — the pipeline reads the
header tree's own copy (→ Header tree); `deleteOrderingBlock` drops it with the row, so a reorg needs no undo entry for it.
Declared in the base `CREATE TABLE`, not the ALTER pass — no store predates it.

### Refused headers

The chain-selection memory (`Fork choice decides on verified headers` → "A body-stage refusal marks the header"):
one row per block the pipeline applied — by extension or inside a switch — and the funnel refused with a
`'consensus'` verdict. Net's block validator reads it through the header-standing provider and Ignores a marked
header (NET_INTERFACE → Stage 1 → "A header this node knows is Ignored").

```sql
CREATE TABLE refused_headers (
    hash        TEXT PRIMARY KEY,   -- blockHash of the rejected block's header
    height      INTEGER NOT NULL,   -- its height
    refused_at  INTEGER NOT NULL    -- our tip height when it was refused
);
CREATE INDEX idx_refused_headers_height ON refused_headers(height);
```

| Function | Signature |
|----------|-----------|
| `insertRefusedHeader(hash, height, refusedAt)` | `(string, number, number) => void` — idempotent on `hash` |
| `anyRefusedHeader(hashes)` | `(string[]) => boolean` — true iff any hash is marked |
| `purgeRefusedHeaders(belowHeight)` | `(number) => void` — called beside `purgeOldJournals`, same bound: `height − maxReorgDepth` |

**One row suffices for every descendant.** Marking removes the header from the header tree with every
descendant (Store Interface → Header tree), and admission refuses the marked hash (Fork choice decides on
verified headers, admission's first check), so a descendant's parent is never held again and the
descendant is never admitted. **The purge is safe for the same reason:** a refused height below
`tip − maxReorgDepth` is below the reach floor, where no branch can fork.

**A mark names a header and is a verdict on its body, because the two are one.** The row is written
only on a refusal that rests on bytes the header's hash commits — a block the pipeline bound to its
header before staging it (→ Fork choice decides on verified headers → "A served block is bound to its header
before it is kept"), which the funnel then refuses `'consensus'` only on a check of the header alone or a
rule over a body its root has bound (→ "The funnel answers with a class") — and a header's hash
commits every byte of its body
(`TYPES_INTERFACE → Ordering block`).

**The mark is written outside the reorg transaction**, after it has rolled back — a write inside it
would roll back with it. It persists across restarts and is removed only by the purge; a deploy's
database wipe removes it with everything else.

### Header tree

The pipeline's three tables. **The pipeline is their one writer**, and each is additive — a new table moves
no existing byte and no existing verdict (ARCHITECTURE → Deploy gate).

```sql
CREATE TABLE block_headers (
    hash         TEXT PRIMARY KEY,   -- blockHash(header)
    height       INTEGER NOT NULL,
    prev_hash    TEXT NOT NULL,      -- the parent's hash; GENESIS_PREV_BLOCK_HASH at height 1
    header_bytes BLOB NOT NULL,      -- encodeHeader
    interlinks   BLOB NOT NULL,      -- encodeInterlinks of the vector this header commits to
    chain_work   BLOB NOT NULL,      -- cumulative work through this header, 40 bytes big-endian
    path_t_a     INTEGER NOT NULL    -- createdAt of block 1 on this header's path
);
CREATE INDEX idx_block_headers_prev   ON block_headers(prev_hash);
CREATE INDEX idx_block_headers_height ON block_headers(height);
CREATE INDEX idx_block_headers_work   ON block_headers(chain_work);

CREATE TABLE best_chain (
    height  INTEGER PRIMARY KEY,
    hash    TEXT NOT NULL              -- a block_headers row
);
CREATE UNIQUE INDEX idx_best_chain_hash ON best_chain(hash);

CREATE TABLE staged_blocks (
    hash        TEXT PRIMARY KEY,      -- the header hash: a best_chain entry, or the applied tip's child in hand
    height      INTEGER NOT NULL,
    block_bytes BLOB NOT NULL,         -- encodeOrderingBlock
    from_peer   TEXT NOT NULL          -- the peer that delivered it, the one a body-stage refusal penalises
);
CREATE INDEX idx_staged_blocks_height ON staged_blocks(height);
```

**`chain_work` is fixed-width so the column orders**, and its index reads the heaviest rows first. Forty bytes, big-endian: a header's height is a safe
integer (below 2⁵³) and one header's work is at most 2²⁵⁶ (`VALIDATION_INTERFACE → blockWork / cumulativeWork`),
so a path's sum stays below 2³⁰⁹.

**`best_chain` is read by hash as well as by height**, and `idx_best_chain_hash` serves it: the prune keeps the rows a
`best_chain` entry names (`hash NOT IN (SELECT hash FROM best_chain)`), and the mark's removal deletes a subtree's
entries by hash — each a probe of the index, where without it each reads the whole chain, and the prune runs every
block (→ Store Interface → "A read the node runs per request or per block touches what it answers"). Unique, because
a header stands at one height.

**A header row is written once.** A row is never updated: a switch rewrites `best_chain`, and a header leaves
only by the mark's removal of its subtree or by the prune below the reach floor (Fork choice decides on verified
headers → "Pruning"). **The applied chain's headers are rows too**, so one point read answers "known? parent?
work?" for every header; `ordering_blocks` stays the applied blocks, and its one writer stays
`createOrderingBlock`.

**A staged block is bytes this node bound**, never bytes as delivered: the pipeline writes a block only after
it passed the binding (Fork choice decides on verified headers → "A served block is bound to its header before
it is kept"), and a staged row that will not decode is local corruption, fail-stop like a stored block's.

| Function | Signature |
|----------|-----------|
| `insertHeader(row)` | `(HeaderRow) => void` — admission's store; one row per hash, written once |
| `getHeaderRow(hash)` | `(string) => HeaderRow \| null` — point read on `hash`, `header_bytes` and `interlinks` decoded |
| `getBestTip()` | `() => HeaderRow \| null` — the top `best_chain` entry's row; `null` before the first header |
| `getBestHashAt(height)` | `(number) => string \| null` — point read on `best_chain` |
| `rewriteBestChain(forkHeight, hashes)` | `(number, string[]) => void` — the switch of the index: entries above `forkHeight` replaced by `hashes`, and the `staged_blocks` rows of the hashes that leave the index deleted, in one transaction |
| `headersHeavierThan(work)` | `(bigint) => HeaderRow[]` — the rows whose `chain_work` exceeds `work`, heaviest first, over `idx_block_headers_work`: the choice of the best chain after a mark, asked with the work of what remains of the best chain, so it answers only side rows heavier than the incumbent (Fork choice decides on verified headers → "The best chain is the heaviest reachable branch.") |
| `removeHeaderSubtree(hash)` | `(string) => void` — the mark's removal: the row, every descendant, their `best_chain` entries and `staged_blocks` rows, in one transaction |
| `pruneHeadersBelow(height)` | `(number) => void` — rows off the best chain below `height`, with their staged blocks; called beside `purgeOldJournals` |
| `stageBlock(hash, height, bytes, fromPeer)` | `(string, number, Uint8Array, string) => void` |
| `getStagedBlock(hash)` | `(string) => { block: OrderingBlock; fromPeer: string } \| null` — the row decoded; a row that will not decode is `UnreadableStoredBlockError` |
| `hasStagedBlock(hash)` | `(string) => boolean` — point read, no decode: whether an id is staged, for `wantedBlocks` and the switch's wait |
| `unstageBlock(hash)` | `(string) => void` |

### Nipopow reader

The three reads `@dagsocial/nipopow`'s `PopowHeaderReader` is implemented over
(`NIPOPOW_INTERFACE` → proveWithReader), all on the applied chain — a proof is a function of it,
and the header tree's headers ahead of it are not read:

| Function | Signature |
|----------|-----------|
| `getPopowHeaderByHash(hash)` | `(string) => PoPowHeader \| null` — the `block_hash` point lookup, then the row's `header_bytes` and `interlinks` decoded |
| `getPopowHeaderAtHeight(height)` | `(number) => PoPowHeader \| null` — the same row by height; the level-0 sweep reads its span through it, one height at a time |
| `getLastHeaders(n)` | `(number) => BlockHeader[]` — `ORDER BY height DESC LIMIT n`, returned ascending; `n ≤ MAX_NIPOPOW_PARAM` |

The list read carries its `LIMIT`, and the limit is the caller's bounded `k`. Each read decodes
through the guarded read the sync serve uses: a stored row that will not decode is local corruption
and fail-stops (`failStopIfCorruptChain`), never a refusal the requester is blamed for.

### Block Journal

The journal is the single source of truth for undoing a block; it and the AVL
feed are both derived from the block's effects (ARCHITECTURE → "Block application journal";
`CONSENSUS_INTERFACE → BlockEffects`). One CBOR-encoded
row per applied block, purged below `height − maxReorgDepth` (the profile's reorg horizon —
TYPES_INTERFACE → Chain reorganisation).

**Types are node-owned** (`src/store/journal.ts`); `@dagsocial/types` exports
no journal types.

```
BoxMutation {
  kind: 'box'
  op: 'insert' | 'remove'
  boxId: string                    // hex
  box?: AnyBox                     // full box — present iff op === 'insert'
}

RecordMutation {                   // identity records
  kind: 'record'
  key: string                      // hex — identityKey(identityId), the record's tree key
  identityId: UserId               // the raw 32 bytes, so rollback can address the SQL row
  record: IdentityRecord           // the value written
  replaced?: IdentityRecord        // prior value — absent iff the key did not exist
}

NetworkMutation {                  // the network record — the member count
  kind: 'network'
  memberCount: number              // the value written
  replaced: NetworkRecord          // the prior value — always present: the record exists from seeding on
}

UsernameMutation {                 // the name record — tree key nameKey(nameLower)
  kind: 'username'
  nameLower: string
  row: UsernameRow | null          // the row written; null on a burn — the record is removed
  replaced?: UsernameRow           // prior row — absent iff the key did not exist
}

HolderMutation {                   // the holder record — tree key holderKey(owner)
  kind: 'holder'
  owner: UserId
  record: HolderRecord | null      // the value written; null on a burn — the record is removed
  replaced?: HolderRecord          // prior value — absent iff the key did not exist
}

JournalMutation = BoxMutation | RecordMutation | NetworkMutation | UsernameMutation | HolderMutation

BlockJournal {
  blockHeight: number
  mutations: JournalMutation[]     // ordered, application order — state rollback
  confirmedPostIds: string[]       // inverse: unconfirmPost — not a mempool key
  appliedUtxoTxs: Array<{ txId: string, txBytes: Uint8Array }>  // mempool re-insertion only
  likeRecordInsertions: Array<{ targetPostId: string, likerId: UserId }>
                                   // inverse: deleteLikeRecord
  withdrawnPosts: Array<{ id: string, content: string | null }>
                                   // withdrawal's emptied dag_posts rows — inverse: restore the
                                   // content and clear withdrawn_at_height. ⛔ `content` is
                                   // `string | null` because a post may be withdrawn while it is
                                   // still a PLACEHOLDER, and the inverse of that is a row with
                                   // null content AND a clear marker. A withdrawal MUTATES a row
                                   // rather than deleting it
}
```
The field names are the `journal_cbor` keys: the journal is the node's local format, with no
migration path — a store written under a different key set is a different store.

**The tree's writes are not the journal's.** `treeWritesOf` derives them from the same effects (`CONSENSUS_INTERFACE
→ The tree writes`) — the index entries, post and like records included — so the journal carries no entry of the
tree's own, and a revert restores the tree by its checkpointed version, never by replaying the journal into it.

**One log, not parallel arrays.** `mutations` is a discriminated union over **every committed entity**, in
application order, which a revert replays in reverse — one log keeps that order total across kinds, where sibling
arrays would lose it. A committed entity whose effect reaches no tree write is silently absent from the `stateRoot`,
and **no test can catch that** — the producer and the verifier omit it identically, so they agree on a digest over
incomplete state; `treeWritesOf` switches on the effect's `kind` exhaustively, so an entity kind added without its
tree writes is a TypeScript error, not a drift.

The typed side-records below (`confirmedPostIds`, `likeRecord*`, …) stay
separate arrays because they are **not** in the `stateRoot` — they are node-local
bookkeeping with an exact inverse. `kind: 'record'` is the first entry that is
both journaled *and* committed, and that is the whole distinction.

**Built from the block's effects.** The journal is a function of `applyBlock`'s
effects (`CONSENSUS_INTERFACE → BlockEffects`) and of the store the effects are
written into. The node writes the effects in their order and builds the journal
as it writes: each mutation becomes its entry, and a record, network, name or
holder write captures the row it replaces from the store just before it writes —
so a key written twice in one block journals twice, the first entry's
`replaced` the pre-block value, which is what reverse replay restores. A name
mutation and the holder mutation after it are the one `usernames` row they
describe (→ Username records): both replaced rows are read before the one write
that moves them, and each journals as its own entry.
`confirmedPostIds` is the ids of the effects' `posts`; `appliedUtxoTxs` is their
`appliedTxs`; `likeRecordInsertions` is their `likeRecords`; `withdrawnPosts`
pairs each withdrawn id with the content the store holds for it before the
withdrawal's write. **No store primitive records**, and services and call sites
MUST NOT maintain parallel mutation bookkeeping — one list, written and
journalled from the same pass, keeps the store, the journal and the tree
from drifting apart. The rollback inverses — `deleteBox`,
`unconsumeBox`, `deleteIdentityRecord`, `deleteLikeRecord` — are plain writes
like every other.

| Function | Signature |
|----------|-----------|
| `insertBlockJournal(journal)` | `(BlockJournal) => void` |
| `getBlockJournal(height)` | `(number) => BlockJournal \| null` — `null` for no row; a row that will not decode is `UnreadableStoredBlockError` |
| `getLowestJournalHeight()` | `() => number \| null` — the lowest height a journal is kept for, an indexed point read; `null` for none |
| `deleteBlockJournal(height)` | `(number) => void` |
| `purgeOldJournals(belowHeight)` | `(number) => void` |

**Rollback (`revertBlock`).** A
journal absent for a height at or above the lowest one kept is `MissingJournalError` —
fail-stop, never a refused reorg ("What the funnel's totality catch is FOR").
Replays `mutations` in reverse order — `box`/`insert` → `deleteBox(boxId)`,
`box`/`remove` → `unconsumeBox(boxId)`, `record` → `putIdentityRecord` with
`replaced` when present, otherwise `deleteIdentityRecord`, `network` →
`putNetworkRecord(replaced)` — then the
side-record inverses, then
`rollbackBlockTopology`, block + journal deletion, **and the height's AVL
version rows** (`SqliteAvlStorage.deleteVersionAtHeight`). The version rows
are per-block derived state exactly like the block and journal rows: left
behind, `versionAtOrBeforeHeight` resolves rolled-back state (proof endpoint
included), and re-applying a block at the height — a reorg back to a
previously-reverted chain — finds a row already standing at its height, which
`update` refuses as `DuplicateStateVersionError` (→ AVL+ State Root).
Apply-then-revert MUST restore the exact pre-block UTXO set and AVL digest
for every mutation class: the settlement transaction's every leg (coinbase
credits, protocol-box successors, invite grants, like markers and carry,
decay replacements, fee-box consumption), like-record inserts, withdrawals (rows restored
exactly), user txs, **identity records** and the network record. Reorg
re-insertion reads `appliedUtxoTxs` (txBytes) alone, **lowest reverted height first and each
block's transactions in their applied order** — the order that re-pools a dependent chain
predecessor first, which the fill preserves and the ordering rule at apply requires (→ Block
finalization) — and **a withdrawal is one of those
transactions**, so it needs no second channel; `confirmedPostIds` is not a mempool key. Once the new chain is
applied, the switch tells a reverted transaction the new chain carries from one it leaves behind by the `txId`s of the
`appliedUtxoTxs` its own applies journalled (MEMPOOL_INTERFACE → removeUnreturned); a height among them with no
journal is `MissingJournalError`, fail-stop as a reverted height's is — the switch's own apply wrote it in the same
transaction.

Reverse order is what makes a record written **more than once in one block**
revert correctly (activity bump then decay, at the same height): each inverse
undoes one write, and the last one replayed is the *first* write's `replaced` —
the true pre-block value. Do not "optimise" this into a per-key single restore
that keeps the last `replaced`; that restores an intra-block intermediate.

**Breaking:** this shape replaces the former dual representation
(`consumedBoxIds`/`createdBoxIds` alongside typed arrays). Fresh DB required
(already mandated by P0's box-value change).

### AVL+ State Root

The `packages/node/src/state/` module provides an authenticated dictionary over **everything the rules read** using
AVL+ trees — the boxes, the records, the posts and likes and the index entries derived from them (see "Entity kinds"
below; `CONSENSUS_INTERFACE → The tree layout`).

**The rules read the tree, and nothing else.** Block application, the speculative run and the block creator hand
`applyBlock` `treeStateView` over a session on this node's prover (`CONSENSUS_INTERFACE → The tree view`), and write
the tree through `treeWritesOf` (`CONSENSUS_INTERFACE → The tree writes`). **The session reads with the prover's
unrecorded neighbour lookup** (`@dagsocial/avltree`'s `unauthenticatedLookupWithNeighbors`) — every reader's
session but block application's and the speculative run's, whose lookups are recorded into the block's proof
(→ The block proof), and the range route's, whose page is the proof it answers — its `null` neighbour mapped to the sentinel (`CONSENSUS_INTERFACE → The tree session`); a write the prover refuses is
`DivergedStateTreeError` and a read that contradicts itself `InconsistentStateTreeError`, both fail-stop (→ "What the
funnel's totality catch is FOR"). **The SQLite tables are written from the same effects and answer the API only**; no
consensus path reads them, so a table and the tree cannot disagree about what a rule saw. `storeStateView` — the
tables' answers to `StateView` — has one caller, the shadow run (`packages/node/shadow/`), which compares it with
the tree view read by read.

- **avl-storage:** Persistent AVL+ tree, stateRoot computed at each block
  application and included in block headers
- **avl-prover:** Generates inclusion/exclusion proofs for any key
- **avl-endpoint:** `GET /api/v1/proof/:key?atHeight=N` — serves proofs to light clients. `:key` is a tree key,
  130 lowercase hex (`TYPES_INTERFACE → The tree keys`). It answers `{ key, atHeight, stateRoot, proof, kind, value }`:
  `stateRoot` the digest of the version the proof is made against, hex; `proof` the lookup proof's bytes, base64;
  `kind` the entity kind the key resolves to — `box`, `record`, `network`, `username`, `holder`, `post`, `like` or
  `index` (the index marker, a vouch pair and a cast count) (→ Entity kinds) — and `value` the node's decoding of it,
  both `null` where the key is absent and the proof is one of exclusion. `atHeight` must name a height of the proof window the store holds a version of (→ "A height of the proof window
  with no kept root is served from the store"), else 404 `{ error: 'height not
  available' }`; without it the proof is against the tip, which always answers; 400 for a key that is not 130 lowercase hex or
  is one of the tree's two sentinels — all `00`, all `ff`, keys no entry has (`CONSENSUS_INTERFACE → The tree
  session`) — and for an `atHeight` that is not decimal digits; an `atHeight` of any length that names no height
  of the proof window is the 404. **`kind` and `value` are
  the node's reading and a light client trusts neither**: it verifies the proof against a `stateRoot` it verified under proof-of-work and decodes the value the
  proof carries (`WEB_INTERFACE → The extension → "The verified figures"`)
- **avl-endpoint, the range route:** `GET /api/v1/range/:kind/:owner?atHeight=N&from=K&limit=L` — one page of what a
  key holds of one kind, with its proof. `:kind` is one of `CONSENSUS_INTERFACE → The holdings page`'s five; `:owner`
  is 64 lowercase hex; `from`, where given, is a tree key of 130 lowercase hex inside that kind's range for the owner; `limit` is an
  integer from 1, served at `RANGE_PAGE_MAX` (256) where it is above it or absent. It answers `{ kind, owner, atHeight,
  stateRoot, from, limit, proof }` — `from` the key the page began at or `null`, `limit` the limit served, `stateRoot`
  and `proof` as the single-key route's — and **no decoded value: the proof is the answer.** The node performs
  `holdingsPage` over a recording session on its prover and answers the proof of exactly those lookups; a light client
  reads the page by running `holdingsPage` over `verifierSession` on it, and learns from the proof whether the range
  ended. `atHeight` is the single-key route's, the tip where absent; 400 for a kind outside the five, an owner, a
  `from` or a `limit` of another shape, and a `from` outside the range; 404 `{ error: 'height not available' }` for a
  height outside the proof window or one the store holds no version of (→ "A height of the proof window with no kept
  root is served from the store")
- **Config:** `MAX_PROOF_HISTORY` (the store's versions, kept for a reorg's walk), `PROOF_WINDOW_BLOCKS` (the
  heights the proof routes answer, and the most roots kept in memory) and `PROOF_WINDOW_NODES` (the nodes those
  roots may hold beyond the tree). The check below
  is not configurable — no variable disables it
- **Verification:** apply computes the post-mutation digest and rejects the
  block unless it equals `header.stateRoot`, on every node — no node applies a block
  without its prover (→ Post-block stateRoot). Both sides are post-block and both perform `treeWritesOf`'s
  writes in their consensus order (`CONSENSUS_INTERFACE → The tree writes`) — so a mismatch means genuine state
  divergence, not a representation difference. A rejected block leaves the prover restored by
  the funnel's single rollback point
- ⛔ **AVL+ tree shape is history-dependent.** A tree rebuilt by re-inserting a full state set
  forks against one grown incrementally to the same content, so AVL storage is never wiped
  independently of the chain and a startup rebuild is not a recovery path. `bootstrapAvlProver`
  has exactly one production caller, `seedGenesisState`, over the empty genesis tree — the one
  case with no history to lose
- ⛔ **AVL storage shares nodes across versions; a row is a node's lifetime.** A node's label is the
  hash of its content and its children's labels, so an unchanged subtree carries the same label in
  every version and is stored **once per lifetime**: `avl_tree_nodes` is
  `label, node_data, first_seen_height, orphaned_at_height NULL` with `(label, first_seen_height)`
  the primary key, and `avl_tree_versions` one row per applied block, the version being the digest
  (root label ‖ tree height) and **`height` UNIQUE by index** — `idx_avl_tree_versions_height`,
  created beside the node-table indexes on every open, fresh or existing. One row per height is
  what the write path keeps (`update` inserts one inside the apply's transaction; a fork revert's
  `deleteVersionAtHeight` removes the height's inside the reorg's, before any re-apply; and
  `bootstrapAvlProver` deletes the version at its own height before its checkpoint — on a fresh store
  the empty tree's row `createAvlProver` writes at height 0, so seeding at genesis leaves one row
  there); the index is what refuses a second, and
  `version()` and `versionAtOrBeforeHeight` — `ORDER BY height DESC LIMIT 1` — read a total order
  by that constraint (→ "HAS AN `ORDER BY`" IS THE WRONG TEST. "IS THE ORDERING KEY UNIQUE" IS THE
  RIGHT ONE). A row already standing at the height `update` is asked to checkpoint is a store whose
  version history has run ahead of its chain: `update` checks before it inserts and raises
  `DuplicateStateVersionError`, a `CorruptChainStateError` and fail-stop like
  `MissingStateVersionError`, its mirror; the index is the backstop under that check. **`update` at
  height `h` first orphans the previous cycle's nodes the
  tree no longer holds** — the prover reports them (`removedNodes()`, valid inside `update` because
  `generateProofAndUpdateStorage` runs update before the proof; a reported label with no live row is
  tolerated) — setting `orphaned_at_height = h` on the label's live row; **then it walks the new tree
  from the root, stops at any label that has a live row (that subtree is shared), and writes every
  other node as a new lifetime** (`first_seen_height = h`). A live ancestor therefore has live
  descendants, and a subtree that recurs after its rows were orphaned gets fresh rows rather than a
  revived one. The cost is the changed paths, never the tree. **`rollback(version)` resolves the tree
  from the version's root label**, reading for each label the row alive at the version's height —
  `first_seen_height <= H` and `orphaned_at_height` NULL or `> H` — and a label with no such row is
  local corruption that fails closed. **`pruneVersionsBefore(cutoff)`** deletes the version rows below
  the cutoff and every row with `orphaned_at_height <= cutoff`: such a row was referenced by versions
  below its orphan height only, all of them gone. **`deleteVersionAtHeight(h)`** (a fork revert)
  deletes the rows with `first_seen_height = h` and clears `orphaned_at_height` where it equals `h`,
  so the version below reads exactly as it did. The store's steady size is the live tree plus the
  rows the retained versions replaced — proportional to changed paths per block times
  `MAX_PROOF_HISTORY`, not to the tree times the history.
  **A store carrying the per-version layout** (`avl_tree_nodes` keyed by `(version, label)`, every
  node copied into every version) **is converted in place at `initDb`, once**: one row per label
  keeps the node bytes unchanged, `first_seen_height` is the lowest height whose version holds the
  label and `orphaned_at_height` the height after the highest, NULL when the newest version holds
  it; the retained versions must be contiguous heights or the conversion refuses. A label absent
  from heights in between resolves the same, because resolution starts from each version's root. No
  node byte and no label changes, so every version's root is exactly what it was and nothing is
  rebuilt (→ "AVL+ tree shape is history-dependent").
- ⛔ **A box block application SPENDS must already be in the tree, and THE TREE IS ASKED.** The node performs
  `treeWritesOf`'s writes — `seedTreeWrites`' at genesis, through `bootstrapAvlProver` — with `performOneOperation`
  and reads its verdict at every write that can refuse one — `Remove` or `Update` of an absent key, `Insert` of a present one — throwing
  `DivergedStateTreeError` on a refusal; the first refusal stops the block. `InsertOrUpdate` is total and carries no
  verdict to read. The genesis state satisfies the rule by construction: `bootstrapAvlProver` runs over
  `getUnspentBoxes()`, the records and the network record at height 0, before any block — seed a box *after* it, other
  than through the store-and-tree helper below, and block 1 removes a key that was never inserted.

  ⛔ **A refusal is a FAIL-STOP, not a block rejection, and that is the half a later reader must
  not "correct".** A block's writes are derived from its own view of the tree, so a refusal says the tree contradicts
  itself rather than that a peer sent something wrong (→ "What the funnel's totality catch is FOR"). A tree that
  refuses one block's write refuses the *next* block's identically, so rejecting would reject forever while staying
  up.

  ⚠ **A single-node ROOT COMPARISON cannot catch this class.** Producer and verifier are the same
  process, so both compute the same wrong root and it matches. **What is assertable is the throw**;
  a test that seeds a divergence and compares digests passes for the wrong reason.

  ⛔ **A FIXTURE'S SEED ORDERING IS LOAD-BEARING IN BOTH DIRECTIONS, and no count of suites states
  it.** Committed state enters the store first and the tree is built from it second — the order
  `seedGenesisState` runs in, and the one `test/helpers.ts`'s `activateProverOverStore` exists to
  own; state a fixture adds after that goes through `seedCommittedState`, which writes the store and the tree
  together. A box seeded *behind* the bootstrap any other way is absent from the tree, so the first block spending it
  is refused; a seed already *ahead* of it must not be moved back. **The two mistakes are different populations of
  suite and they overlap** — one file can hold both — which is why the rule names the ordering
  rather than a number of files.

  ⚠ **A fixture running the real `seedGenesisState` cannot use that helper and cannot hand-seed a
  box at all.** The seeder does this same ordering itself, and a hand-seeded box fits neither side:
  after it the tree never receives the box; before it the box joins the genesis feed, which is that
  same `getUnspentBoxes()` read, and `assertGenesisRoot` refuses the pinned root inside the seeding
  transaction. Such a fixture mines **coinbase-only** blocks, which still move state off genesis by
  releasing the emission box.
- **Effects-fed:** a block's writes are `treeWritesOf` over its effects (`CONSENSUS_INTERFACE → BlockEffects`) and its
  own view of the tree (`CONSENSUS_INTERFACE → The tree writes`) — a box the block creates and spends nets out, a key
  written twice takes its last value, and the index entries follow their boxes. One derivation serves the apply path
  and the speculative run; it switches on the effect's `kind` exhaustively (→ "One log, not parallel arrays")
- **Canonically ordered:** the writes' order is `consensus`' — every `Remove`, then every `Insert`, every
  `Update`, every `InsertOrUpdate`, each by key bytewise, no key taking two writes in one block (`CONSENSUS_INTERFACE →
  The tree writes`) — and the node performs them in the order they come; genesis's are `seedTreeWrites`', all
  `Insert`s in key order
- **Rejection-safe:** the apply funnel saves the prover's root and height before the block and puts them back with
  `restoreRoot` on **every** rejection path — explicit rejection, the cost's refusal, a `stateRoot` or `adProofsRoot`
  mismatch, and the totality catch — which also ends the block's proof cycle, so a refused block's recorded reads never
  reach the next block's proof; the apply transaction's rollback takes back the storage rows. ⚠ **The fail-stop is where restoring stops mattering, and
  the two paths reach that differently.** The funnel's corrupt-state arm
  restores before re-throwing; `computePostBlockStateRoot` calls the boundary
  inside its `catch`, and `process.exit(1)` does not unwind, so its `finally`
  restore never runs. Both are correct — nothing reads the tree after the exit
- **Reorg-abort-safe:** `reorg()` holds the prover's root, its tree height and the kept roots, by reference,
  before reverting anything; if applying the new chain fails mid-way, the reorg transaction
  rolls the DB (including AVL storage rows) back wholesale, and the reorg's
  catch puts the root and the kept roots back (→ "A proof at an older height restores a kept root") — the per-block
  funnel restore only covers the failing block, not the applied prefix
- **A reorg applies exactly the branch it is handed, or nothing.** `reorg(forkHeight, hashes)` reverts above
  `forkHeight` and applies, in order, the staged block of each hash — the shortest heavier prefix the pipeline
  chose (`Fork choice decides on verified headers` → "The switch.", below). Every staged block was bound to its
  header before it was kept, so each block applied is the one its stored header commits to; a hash with no staged
  row at its read is `MissingStagedBlockError`. The criterion is **work**, compared over headers that have passed the header-level rules; no height
  comparison stands in for it, so a retarget changes the schedule the verifier is handed and nothing
  about this rule.

#### Entity kinds

The tree holds every entity kind the rules read, **each keyed by its tag** (`TYPES_INTERFACE → The tree keys`):
**boxes** (`box ‖ boxId`), **identity records** (`identity ‖ identityId`; see Store Interface → Identity Records),
**the network record** (`network`; see Store Interface → Network record), the **name** and **holder** records
(`name ‖ nameLower`, `holder ‖ owner`; both Store Interface → Username records), and the **post** and **like** records
and the **index entries** derived from the boxes (`CONSENSUS_INTERFACE → The tree layout`). The tag keeps the kinds
apart; no key is a hash. Three things follow, and all three are consensus-critical.

**1. The value bytes must be self-describing.** The first byte is the
discriminator; `boxFromRecordBytes` MUST reject a non-box tag rather than mis-decode
it (`TYPES_INTERFACE → Layout — tree records`), and a kind-dispatching decoder is what any value-reading caller uses.

⚠ **The box discriminator is `enum8(boxType)` from `TYPES_INTERFACE` →
Layout — Boxes — NOT a second numbering owned by this package. Decided
2026-08-10.** The record tag stays `0x80`, high bit set, and the network record's `0x81` sits beside it, so
"box" versus "not a box" is still a single bit test and the box-type space stays open.

| | Discriminator space |
|---|---|
| Box | `enum8(boxType)` — the numbering `BOX_TYPE_TAGS` exports (`TYPES_INTERFACE` → Layout — Boxes) |
| Identity record | `0x80` |
| Network record | `0x81` |
| Name record | `0x82` |
| Holder record | `0x83` |
| Post record | `0x84` |
| Like record | `0x85` |
| Index entry | `0x86` |
| Vouch-pair entry | `0x87` |
| Cast count | `0x88` |

**This replaces a second, disagreeing numbering that this package used to
carry** (`0x01` karma … `0x07` vouch, with `0x03` reserved). The two were
written at different times and nobody had put them side by side. They do not
differ by a constant: the **reserved slot sits in a different position** — AVL
reserved `0x03` between `credit` and `invite`, `enum8` reserves `3` between
`invite` and `bond` — so `invite` was `+2` while every other type was `+1`.

The collision surfaced when the AVL value moved onto `boxRecordBytes`, which
**begins with `enum8(boxType)`**: prefixing the old tag would have written the
box type **twice, in two disagreeing numberings, in adjacent bytes**. Found by
the Phase 5 executor, who was told the tag scheme must not move and correctly
refused to hand-compose around it. **The instruction was wrong** — it protected
a *discipline* ("a retired type's tag is never reused") by pinning specific
*numbers*, and the discipline survives intact on one numbering that already
reserves `3`. Two numberings for one concept was never load-bearing; it was an
artifact of two encoders written months apart.

Safe to renumber because this phase moves the `stateRoot` regardless and the
standing deploy gate mandates a wiped AVL store with a fresh chain — there is no
history whose bytes must still parse. **That is a one-time window, not a
standing licence.** `enum8`'s numbering is the committed one.

⚠ **Tag `3` carries `genesis_proof` and is no longer reserved.** The reassignment
is governed by the three conditions in `TYPES_INTERFACE` → Primitives — no
surviving history carries the tag, every other tag keeps its number, and the
retired *name* `like` stays reserved — not by precedent from this paragraph.
**Renumbering an assigned tag remains forbidden**; reassigning a reserved number
and renumbering an assigned one are different operations, and only the first is
available.

**1a. The tree value carries provenance, and an absent key is not an
`undefined` key.** A box's tree value **is** `boxRecordBytes` — the content bytes
(`enum8(boxType)` first) with `txId` and `index` appended (TYPES_INTERFACE →
Layout — Boxes). The provenance stays in the value, and must, because "a box id
is a total function of the stored box" is only *checkable from a proof* if the
proof's value carries everything the derivation consumes. The key already
commits to them, through the box id it carries; the redundancy is what lets a light client verify honesty
rather than trust it.

> ✅ **The exact-key-set hazard is retired by the positional layout.** The
> writer reads only the fields it declares — a present-but-`undefined` key is
> unrepresentable, and `writeOpt` gives an absent optional exactly one encoding
> (`boxRecordBytes`' positional writer). The record of the
> cbor-era hazard it replaces: cbor-x distinguished an absent key from a
> present-but-`undefined` one — a key set to `undefined` encoded as `f7` *and*
> incremented the fixed two-byte map header (measured: `{value, guard}` →
> `b90002…`, the same object plus `txId: undefined, index: undefined` →
> `b90004…f7…f7`) — so a box reconstructed by `rowToBox` with explicit
> `undefined` provenance serialized to different bytes than the same box built
> by a producer without those keys, and a node that **restarted** and
> re-bootstrapped its prover from `getUnspentBoxes` would have computed a
> different `stateRoot` than one that stayed up: a restart-triggered consensus
> fork, from nothing but an object shape. Box **ids** were never exposed to the
> hazard — `canonicalBoxBytes` reads no `id`, `txId` or `index` at all.

**1b. Key ORDER is consensus-visible too — and was violated when found.** Found
by the phase B1 session, verified and extended by main; ✅ **resolved below**.
Neither encoder then canonicalised map key order: cbor-x emitted keys in JS
insertion order, so `{value, guard, owner}` and `{owner, value, guard}`
produced different bytes. This was **wider than 1a** — it reached
`canonicalBoxBytes`, and therefore box **ids**, not only the AVL value; key
order was the other half of what cbor-x framing's non-canonicality cost.

The implicit convention was that `rowToBox` mirrors each producer's field
order. It held for karma, credit, like, invite and bond — checked, including
the demo UI, which built client-side box types in `rowToBox`'s order. **It did
not hold for `post_lock`:**

| Source | Order after `serializeBox` stripped `id`/`boxType` (cbor-era) |
|--------|--------------------------------------------------|
| `block-creator.ts` remainder box | `value, originalValue, createdAtBlock, owner, guard` |
| `rowToBox` / demo UI | `value, createdAtBlock, originalValue, owner, guard` |

Measured: identical length, different bytes (`…6d6f726967696e616c56616c7565…` vs
`…6e637265617465644174426c6f636b…`). Two consequences:

- **Latent fork.** A partial post-lock unlock inserts the remainder box in
  producer order; `bootstrapAvlProver` later re-serialises it in `rowToBox`
  order. Bootstrap only runs when AVL storage is empty while the UTXO set is
  populated — which is exactly the documented "wipe the AVL SQLite store"
  deploy step. Wiping the store *without* also wiping the chain silently
  changes the `stateRoot`. Currently unreachable only because the deploy gate
  mandates both.
- **It breaks Spec G's central promise.** `stored.id === computeBoxId(stored)`
  is supposed to become structural at phase G. Under order sensitivity it does
  not: re-deriving an id from a `rowToBox`-reconstructed `post_lock` yields a
  different id than the producer computed. Provenance does not fix this — only
  a canonical field order does.

> **Resolution: canonical key ordering is a phase G obligation.** Both encoders
> must impose an order rather than inherit the caller's — lexicographic key sort
> is the simplest total rule. Phase G is already the one phase where ids
> legitimately move and every id-asserting test updates together, so folding it
> in costs no extra churn; doing it earlier moves ids twice.

> ✅ **RESOLVED — closed in phase G3b 2026-08-06, and closed *harder* since. Re-verified
> 2026-08-11.** The hazard was that a producer chose CBOR map key order, making field order
> consensus-visible. G3b fixed it with a `sortKeys` pass on both encoders.
>
> ⚠ **That description is now stale: `sortKeys` has ZERO call sites.** The positional migration
> superseded it — a positional layout has fixed field order, so the whole class is retired **by
> construction rather than by a sort**, and a stray extra key on a box object is unrepresentable
> because the encoder reads only the fields it declares. `types/src/utxo.ts` states this at
> `canonicalBoxBytes`. **`post_lock`'s producer-vs-`rowToBox` divergence is closed by the
> layout, not by the sort and not by reordering that site.**
>
> This is the second marker in Phase 9 found describing a fix that a later phase replaced with a
> stronger one (see `WIRE_INTERFACE` §VLQ). **A `RESOLVED` records that the hazard is gone; it
> does not promise the named mechanism is still the one holding.**
>
> ⚠ **The paragraph above previously ended with an interim rule that is now actively
> harmful and has been removed:** *"Until then, producers and `rowToBox` MUST agree on
> field order, and `post_lock` is a known outstanding violation."* That mandated a
> hand-maintained coupling between distant call sites which the sort exists to make
> unnecessary — following it would re-introduce exactly what G3b removed. It survived
> because G3b landed **one day after** this section was written, and the phase-G checklist
> elsewhere in this file was ticked while this section was not. **A reader consulting the
> detailed hazard section got "live fork, apply this discipline"; a reader consulting the
> checklist got "done."** Both read as authoritative.
>
> **Header key order is a separate matter and is NOT closed by this** — `encodeHeader` is
> still an unsorted `toBuffer(h)`. It holds today only because the store persists the
> producer's exact bytes and `decodeHeader` preserves their order on the way back. See
> §Ordering Block Creator.

**1c. Key order is attacker-controlled on transaction outputs.** Found by the
phase C3 session — 1b's hazard weaponised rather than accidental.

> ✅ **Retired by the positional layout, like 1b.** An output's key positions do
> not exist on the wire or in any preimage: `canonicalBoxBytes` writes the
> declared field table in its own order and reads no `id`/`txId`/`index`, so
> there is no position for an attacker's planted key to survive into. The
> record of the cbor-era hazard: outputs arrived as client-supplied CBOR maps,
> a client could plant `txId` and `index` keys *at arbitrary positions*
> **without changing the txId it signed** (the signature does not constrain
> what it does not cover), and a node that materialised the output by assigning
> provenance **in place** kept the attacker's positions where `rowToBox`
> appends them last — different key order, different AVL value bytes, a
> **restart-triggered `stateRoot` fork the attacker chose when to trigger**,
> for the cost of reordering two keys in a transaction they were sending
> anyway.

**`materializeOutput` remains the single materialisation rule for transaction
outputs** — strip `id`/`txId`/`index`, then append the real provenance — and
both the UTXO engine and the apply path go through it: the shape discipline
keeps every materialised box one object shape regardless of what a decoded
value carried, and one rule rather than two is one chance rather than two to
get it wrong.

**2. The proof endpoint must not throw on a record, and must say which kind it
served.** `GET /api/v1/proof/:key` decodes whatever value the key resolves to; a record-shaped value would throw under
a box-only decoder, and a client can ask for any key of the tree.

The response carries **`kind: 'box' | 'record' | 'network' | 'username' | 'holder' | 'post' | 'like' | 'index' |
null`**, read from the value's first byte (→ 1). This is required, not
cosmetic: the proof verifies the value bytes whichever kind they are, so without
an explicit discriminant a light client would verify a valid proof and then read
a record as a box with every field `undefined` — treating committed state as a
malformed box. That is strictly worse than the throw it replaced, because it
fails silently and *with* a valid proof. `null` distinguishes an absent key (a
valid exclusion proof) from "present, and not a box".

**A proof at an older height restores a kept root.** The node keeps, by reference, the root and the tree height of
each of the last `PROOF_WINDOW_BLOCKS` blocks it applied (`local`, default 64), fewer while they hold more than
`PROOF_WINDOW_NODES` nodes (`local`, default 250 000): the library never mutates a node, so a kept root shares every
unchanged node with the live tree, and the kept roots hold beyond that tree what the blocks above the lowest of them
replaced. **The count is the store's**: a block's is the number of nodes the prover reports removed at its checkpoint,
the ones `update` orphans (→ "AVL storage shares nodes across versions; a row is a node's lifetime"), recorded with
its root; the roots' is the sum over every kept height but the lowest. The node drops the lowest kept root while that
sum is above `PROOF_WINDOW_NODES`, so what the roots hold is bounded by a setting, whatever a producer packs a block
with; the tip's root holds nothing the tree does not, and the bound never drops it. Both proof routes
answer `atHeight` by restoring that root, performing their lookups, generating the proof and restoring the live root,
inside one synchronous call, as the speculative run restores its own (→ Post-block stateRoot). **The live root is
restored and the route's cycle closed on every path, a throw included**: a page that throws midway leaves none of its
recorded lookups for a block's proof to open with (→ The block proof). **A tree that contradicts itself under a
route's read is local corruption** — `InconsistentStateTreeError`, fail-stop, as under the cost gate (→ "What the
funnel's totality catch is FOR") — never a 500 the node stays up behind; any other throw under a route answers 500
and leaves the node as it was. **No proof path calls `rollback`** — which re-reads the
whole tree from the store; a height with no kept root is answered as the next rule has it. A root is kept once its block has applied and dropped when its block is reverted; **a
refused block leaves the kept roots exactly as they were, whatever height it claims** — the height in a refused
header is its producer's word. **Every kept root is a root of the one tree the node holds in memory**: a tree resolved
from the store shares no node with the roots kept before it, and a node keeping both would hold the tree twice. So
**a reorg restores the fork point's kept root by reference where the node keeps the root of the store's version at
that height** — the same tree `rollback(version)` resolves, without the store's re-read — and resolves that version
from the store only where it does not, a fork below every kept root or a node since restarted, dropping every kept
root as it does; **a reorg that aborts puts back, by reference, the root and the kept roots it began with**, as the
apply funnel puts back a refused block's. **After a restart the node holds its
tip's root alone** and gains one a block: no height below the tip it restarted at is kept by it again, so a
light client's `suffixHead` — `k − 1` blocks behind its tip (`CONSTANTS → Client defaults`) — is answered from the
store until that many blocks have applied, and for as long as `PROOF_WINDOW_NODES` holds the kept roots fewer than `k`
deep.

**A height of the proof window with no kept root is served from the store.** The proof window is the tip and the
`PROOF_WINDOW_BLOCKS − 1` heights below it; both proof routes answer `atHeight` at every height of it the store holds
a version of, whatever the node's uptime and whatever its blocks replaced. Where the root of that height is kept, the
route restores it by reference. Where it is not, the route reads the version the store lists at exactly that height —
never the one at or before it — and runs its lookups over that version's tree with its nodes loaded on first access
(`AVLTREE_INTERFACE → Nodes loaded on first access`): each node is the row of its label alive at that height, a row
first seen at or below it and orphaned above it or never (→ "AVL storage shares nodes across versions; a row is a
node's lifetime"), the rows `rollback` resolves a version from and by the one statement. The route restores that
root, performs its lookups, generates the proof and restores the live root exactly as over a kept root, and the proof
and the `stateRoot` it answers are, byte for byte, the ones a kept root of that height answers. **Nothing of a
store-served tree is kept**: it is no kept root, it joins none, and no node it loaded outlives the call. **A label
with no row alive at a height the store lists a version of, or with two, is local corruption** —
`InconsistentAvlNodeRowsError`, fail-stop, as a tree that contradicts itself under a route's read is, never a 404 and
never a 500 the node stays up behind — **whichever reader meets it**: a route's load, or `rollback` resolving a
version for a reorg whose fork point is not kept, where it is never an abort that leaves the node on the chain it
had. **404
`{ error: 'height not available' }` is a height outside the proof window, or one of it the store holds no version
of** — a chain shorter than the window. `MAX_PROOF_HISTORY` is the versions the store keeps for a reorg's walk and
bounds the proof window from above (→ Configuration).

**The proof routes' cost, so the exposure is a number** — measured 2026-10-02 with `packages/node/bench/` (the
store on a SQLite file, both routes on an Express app, Node 22, pinned to performance cores of the i9-14900HX) over
a tree seeded at 10⁶ leaves and grown to 1.44·10⁶ by the blocks applied. A single-key proof is one path: about 920
bytes, about 1 ms. A page looks up at most `1 + 2 · RANGE_PAGE_MAX` keys: a full page is about 110 KB of proof —
146 KB as the JSON answer — and 17–20 ms, the same at the tip and at a root kept 60 blocks back, restored by
reference. A key's 21 700 boxes are 85 pages and 9.4 MB, a second and a half of the node's time at that rate, and
nothing of a route outlives its call: the heap and the array buffers read the same before and after. Both routes
are unauthenticated reads that do real work per call, as `GET /nipopow/proof` is (→ Nipopow prover); a call is
bounded by the page, and no route is rate limited.

**What a store-served height costs** — measured 2026-10-07 with the same bench, unpinned, over 10⁶ leaves seeded and
70 blocks of 3 156 sends, each height answered both ways in one run. A single key reads 43 rows and takes about
0.5–0.7 ms from the store, under 2 ms as the route's answer. A full page reads 3 100–3 250 rows — the lookups' paths
and their siblings, a row a node — and takes 61–68 ms from the store against 13 ms over the kept root of the same
height; as the route's answer, 95–99 ms against 46 ms in the series beside
it and 17–22 ms in the run's first. The proofs are the same bytes, and a height 60 blocks back
costs what one 19 back costs. A key's 21 700 boxes are 85 pages and 272 000 rows, five to nine seconds of the node's
time. Nothing outlives a call: after 100 store-served pages the heap reads 4 MiB higher and the array buffers the
same. **A route is one synchronous call, so a store-served page holds the node's one thread for its whole time**:
about 15 such pages a second occupy it, against about 75 over kept roots.

**A page call in that process now and then took 1.4–2.1 s**, two or three adjacent calls at a time — five times across
the run's timed page series, some 900 calls. It is not the store: the rows read were the usual count and their reads 25–170 ms of the call.
It struck wherever the call allocated — through the route over kept roots and store-served ones alike, and
store-served in process — and never the kept root in process, in 200 calls. The process held 6.4 GiB of heap, 2.3
of it the 63 full-block roots the bench keeps with no node bound, where the default bound keeps about 155 MiB; a
minor collection of about 1.75 s was observed inside two of the calls, and no collection inside the others.

**It is the first scavenge after a full collection, and a node's default bound does not spare it.** The bench keeps
its prover's roots under `BENCH_PROOF_WINDOW_NODES` when it is set and under the ring's capacity alone when it is
blank, as in the 2026-10-07 run, and prints every height it measures at as its distance from the tip. Measured
2026-11-14 with `BENCH_PROOF_WINDOW_NODES=250000` — the default `PROOF_WINDOW_NODES`, so three full-block roots, 15
MiB beside a 2.9 GiB heap — pinned to performance cores whose sibling threads were idle: in one run with the store on
disk and one with it on tmpfs, about 1% of the pages served from the store or through Express took 0.3–1.5 s, in
clusters of two or three adjacent calls, and none of the 400 in-process pages over a kept root, the call that
allocates least. The disk is not it — tmpfs changed nothing — nor the kernel's reclaim or compaction, whose counters
barely moved. In two further runs, profiled from inside the bench's process, each stall is one unbroken stretch of the
collector, and V8's own trace in the second matches each with a scavenge that paused 1.1–2.1 s, 1.4–2.3 s after a full
collection whose marking ran in the background and whose own pause was 22–170 ms; V8's traced phases account for
0.25–0.54 s of each such pause, and the scavenges after it took their usual 20–70 ms. What the untraced time waits on
is not established. The bench's GC observer reports some of these pauses as a minor collection and misses others, so a
slow call's `gc=0` there is no evidence that no collection ran. The old generation held about 3 GiB, nearly all of it
the 10⁶-leaf tree, so a node holding such a tree meets the same pause whatever its bound.

**What the kept roots hold, in bytes** — the 2026-10-07 run. A node counted costs about 650 bytes — 570 of heap and 85 of array buffers, which V8's heap
limit does not count — so the default `PROOF_WINDOW_NODES` bounds the kept roots near 155 MiB, whatever the blocks
carry. A block of 3 156 credit sends over that tree replaces about 114 000 nodes, 71 MiB a kept root: 64 such roots
hold 4.4 GiB, and the default keeps 3 of them; under blocks a hundredth that size — 2 300 nodes, 1.4 MiB a root — it
keeps all 64, as it does while a block replaces under about 3 900 nodes. **The count is of labels, the memory of
objects**: a node a block rebuilds to the label it had — two objects, one label — is held and not counted, one node
in 90 000 under mixed writes and a path's length for a write that leaves a leaf's bytes as they were — the one such
write found in the rules is a vouch cast and withdrawn for one target in one block. **Where a reorg's fork point is no
longer kept, the resolve from the store re-reads the tree**: 51 s for 1.45·10⁶ leaves, and a second tree built while
the first is still held — 1.2 GiB of heap and 0.3 GiB of array buffers, about 565 bytes a node, which is what the
tree itself costs.

**3. A block's writes never touch one key twice, and for boxes that rests on provenance, not on height.** That box ids
commit to `createdAtBlock` does not establish it: two boxes built at one height with one content would still collide.
The argument from `(candidate, txId, index)` is what holds:

- *Removes vs inserts.* A key in the remove group was in the tree before this
  block; a key in the insert group is created by it. Under provenance-derived
  ids a box id is a function of `(candidate, txId, index)`, so two boxes share
  an id only if they share all three — i.e. the same transaction applied at two
  heights. A real tx cannot be: its inputs are consumed on first application.
  **That step depends on every user tx having at least one input**, which the
  UTXO engine enforces by rejecting empty-input txs; a zero-input user tx would
  be replayable and would break this argument, so that rejection is load-bearing
  for identity, not just for value. A synthetic mint tx cannot be either:
  `mintTxId` commits to the height. A box the block creates and spends nets out
  in `treeWritesOf`. So a block never removes and inserts one box key.
- *Every kind against every other.* Disjoint by tag, not by luck — every key opens with its kind's tag
  (`TYPES_INTERFACE → The tree keys`), so no box key equals a record key or an index entry whatever the bytes
  after it, and an attacker-chosen public key cannot reach another kind's key.

**The operation each write takes, and how a block's writes to one key net to one, are `consensus`'s**
(`CONSENSUS_INTERFACE → The tree writes`): a record written twice keeps its last value, and **a removable record the
block creates and removes nets out, as a box does** — the key takes no write, so the tree is never asked to `Remove` a
key it does not hold. The node performs what
`treeWritesOf` answers, in its order, and derives none of it; the journal keeps every write, because a revert needs
the first one's `replaced`.

### The block proof

**Every node regenerates a block's proof from its own execution, and refuses a block whose `adProofsRoot` differs.**
Block application reads through a **recording** session — the prover's `performLookupWithNeighbors`, its `null`
neighbours the sentinels and a `{ success: false }` local corruption (`InconsistentStateTreeError`) — so the prover's
cycle for the block is exactly the operations `CONSENSUS_INTERFACE → The block proof` lists. The checkpoint's
`generateProofAndUpdateStorage` answers that proof; apply compares its `hash32` with `header.adProofsRoot`, and a
mismatch is a consensus rejection that marks, the funnel's single rollback point restoring the store and the prover.
A block over the budget (`CONSENSUS_INTERFACE → The block's cost`) is refused the same way, checked before its writes
are performed.

**Only block application and the speculative run record into a block's proof.** The creator's settlement build,
admission (`MEMPOOL_INTERFACE → The cost gate`) and every view use the unrecorded session, and `karmaOwnersOf` reads the
block view's memo alone: a recorded lookup left in the prover's cycle would enter the next block's proof, and this
node's proof would differ from every peer's. **A proof route records in a cycle of its own** — its lookups, then
`generateProof()`, inside one synchronous call (→ AVL+ State Root) — so nothing of a route's is in the cycle when a
block's begins.

**The proof is stored with its block and served by height.** `block_proofs (height INTEGER PRIMARY KEY, proof BLOB NOT
NULL)`, written in the apply transaction, deleted with its block on a revert. `GET /blocks/:height/proof` answers the
bytes as `application/octet-stream` — **the one route that is not JSON**: a proof of 10 MB would be 20 MB as hex,
and a browser takes the bytes as they come.

**Two settings bound the proofs a node keeps, and the tighter wins.** After each applied block, apply prunes the proofs
below `tip − PROOF_RETENTION_BLOCKS` (`local`, default 10 080 — a week at 60 s), then the oldest while the proofs kept
exceed `PROOF_RETENTION_BYTES` (`local`, default 2 GiB); both are settings, not consensus. **The tip's proof is kept
whatever either says.** A prune sizes a proof by its stored length and never loads its bytes to measure it. The byte
cap's arithmetic: a week of blocks at the largest proof measured, 10.45 MB — a block of sends over a 6·10⁶-leaf tree
(`CONSENSUS_INTERFACE → Cost`) — is 105 GB; 2 GiB holds a week of proofs averaging about 210 KB, or about 200 of the
largest.

### No store schema version, and none is owed

**A node does not version its own database and does not refuse to start against an old one.**
There is no `schema_version` key, no counter compiled into the binary, and nothing reads a
store's age to decide whether to run.

⚠ **`store/db.ts` does hold four functions named `migrate*`, and they are not what this section
denies.** They run unconditionally on every `initDb`, in a fixed order, each deciding for itself
whether it has work by inspecting the shape it would change — no version, no sentinel keys, no
ordering contract, nothing to skip and nothing to resume. What does not exist is a **versioned**
migration path: a stored number that selects which passes to run. That is the thing a launched
chain will need and the thing there is no point building before one exists.

The mechanism has no regime in which it is both correct and useful (user, 2026-08-13):

- **Before launch**, a store is wiped whenever a committed encoding moves, which is often. A
  gate that fires only when the wipe was skipped is redundant with a wipe that is happening
  anyway.
- **After launch**, the chain cannot be nuked at all. A node returning from an outage across an
  upgrade needs its store *migrated*, and a version gate would refuse to start it while
  prescribing the one remedy that is unavailable. The gate is not merely useless there — it
  turns a recoverable node into a dead one.

⚠ **This is not a statement that store shape never changes.** It changes freely. What is stated
is that the *node* does not adjudicate it: before launch the operator wipes, and after launch a
migration path is a design problem to be solved when there is a chain worth migrating, not a
counter to be incremented in advance of one.

⚠ **Nothing else stands in for it, deliberately.** A store carrying data an encoding has moved
under produces a `stateRoot` mismatch at the first inbound block — late, and naming two digests
rather than the store. That is the accepted cost of the ruling above, not an oversight.

## Service Layer Architecture

Express route handlers are thin facades with zero business logic. Every
handler: validates input shape → delegates to a service → serializes the
result. An `if` that makes a domain decision belongs in the service, not
the handler.

**Service modules and their responsibilities:**

| Service | Responsibility | Does NOT own |
|---------|---------------|--------------|
| `post-service.ts` | Create, verify (sig, PoW, DAG linkage, content), store | Networking, block assembly |
| `feed-service.ts` | Query posts, paginate, assemble feed/thread views | Post creation |
| `verifier.ts` | Post verification (domains, parent refs, protocol, karma) | Network relay |
| `credits.ts` | Credit transfer validation and execution | UTXO engine internals |
| `invites.ts` | Invite lifecycle (create, commit, claim, cancel) | Bond box internals |
| `block-creator.ts` | Block creation, mining, template assembly | Post validation |
| `block-apply.ts` | Block application — the header checks, `applyBlock` over the block's tree view, its tree writes performed and checked against `stateRoot`, the effects written and journalled; `storeStateView` for the shadow run | Block creation, the rules and their order |
| `@dagsocial/consensus` | The rules' implementation — `applyBlock` (the mutation phase, whole), the transaction engine, the settlement and its build, decay, the coinbase split and the reward, the block's post readers (`CONSENSUS_INTERFACE → What it holds`) | Persistence, I/O, the header checks |
| `fork-resolution.ts` | Chain fork detection and reorg | Block creation |
| `genesis-state.ts` | Cold-start seeding of the height-0 state, and the root check over it | Which boxes exist (`store/system.ts`) |

**A write request runs in one order, cheapest first**, and a refusal at a step reaches no later one:

1. The edge (→ HTTP API → "A write request's transaction is checked whole before anything reads it") — linear in the
   request, no store read — and the route's own checks of the request against itself: a payload against the path's
   `:id`, a claim's name box, a post's body against its commitment (→ Post transactions).
2. The pool's word on the id — one point read (`MEMPOOL_INTERFACE → getHeldEntry`): a transaction the pool already
   holds is answered as held (below), and no later step runs.
3. The service's own checks — the diagnosis a client reads, store reads over a transaction the edge has bounded.
4. Admission (below) — `validateTx`, its signatures among it, each one the signature memo holds answered with no check
   (→ The signature memo); then `admitTx`'s correctness gates, its floor and the pool's own refusals, each a read
   (`MEMPOOL_INTERFACE → assertPoolAdmits`), ahead of the cost gate's speculative `applyBlock`
   (`MEMPOOL_INTERFACE → The cost gate`); then the pool.

**One function admits.** The pool's word on the id, the caller's own checks, `validateTx` at `tip + 1`, the pool entry's
expiry at `tip + 1 + MEMPOOL_EXPIRY_BLOCKS` and `admitTx` run as one function, in that order, which every write route
but `POST /posts` calls. Each caller passes its own checks, its own engine dependencies and the words its refusal opens
with, and gets back the transaction's id, its expiry and whether the pool already held it — for a held one, the pooled
entry's own expiry and bytes. A post is pooled with its pending row in one store transaction (→ Post transactions), so
`POST /posts` and the gossip relay, which carries posts, run the lookup first and the rest around that transaction
themselves. `admitTx` stays the seam above the store that the reorg path does not take
(`MEMPOOL_INTERFACE → Fee floor`), and **it runs the pool's correctness gates**
(`MEMPOOL_INTERFACE → Correctness gates`), so a refusal a pending entry answers is the same on every route and on the
relay.

**A transaction the pool already holds is answered as held.** Every write route answers it with its own success status
and body, as a first admission is answered: `txId`, the pooled entry's own `expiresAtHeight` — never a new one — and
each other field read off the transaction as before (`postId`, `bondBoxId`, `karmaReturnsAtBlock`, `name`). So a client
that lost its answer and sends the same transaction again learns that it is pending, and a 409 never answers a
transaction the pool holds. The route then publishes the pooled entry's bytes, as a first admission publishes
(`net.broadcastTx`) — a post with the body its request carried, which step 1 held to the commitment the id covers: a
peer that holds the transaction does not admit it and penalises nobody
(`NET_INTERFACE → Stage 2 → "A Stage 2 refusal records nothing"`), and one that missed it pools it. **Never the
request's bytes**: the id leaves the signatures out, and a held answer has checked none of the request's
(`MEMPOOL_INTERFACE → getHeldEntry`). A held transaction writes nothing and emits no journal event — its post arrived
once (`JOURNAL_EVENTS → post_received`). **The gossip relay answers it `false`** — not admitted, so not forwarded
(`NET_INTERFACE → Forwarding Rule`) — and logs nothing (→ Relay handlers).

Queries serve the DAG tip. There is no validated watermark and nothing gates a
read behind one.

### The signature memo — a signature the rule accepted is not checked again

**The node remembers every signature `validation`'s rule has accepted, and answers it again without checking it.** An
entry is the triple a check takes — the signature, the message and the key — and the rule is a function of those three
byte strings and of nothing else (`VALIDATION_INTERFACE → Acceptance criterion`): no state, no height, no tip. An answer
once given is the answer at every tip and on every path, so remembering it moves no verdict. The memo's key is the
triple's bytes — the signature's 64, the key's 32, then the message. **Only those widths are looked up**: an entry
whose signature is not 64 bytes or whose key is not 32 goes to the rule, which refuses it, so two fixed widths stand
ahead of the one that varies, no two triples a lookup can meet share a key, and no hash stands between them.

**It remembers acceptances only.** A triple the rule refused is checked again each time it arrives; `validateTx` stops
at a transaction's first signer that fails, so a transaction sent again with a bad signature costs at most one check.

**A batch the rule accepted records every entry it held.** `verifyEd25519Batch` answers `true` exactly when every entry
passes `verifyEd25519`, but for the probability at most 2⁻¹²⁸ a batch carries
(`VALIDATION_INTERFACE → verifyEd25519Batch`), and that margin is all a recorded entry brings to a later single answer.

**A batch through the memo checks only the entries it does not hold.** The rest go to `verifyEd25519Batch` in their
order, and a batch the memo holds whole answers `true` with no check. The answer is the whole batch's, because every
entry left out passes `verifyEd25519`. An entry of other widths is never looked up, so it reaches the batch, whose shape
check refuses it.

**Its sites are four, each a check `validation`'s rule makes:**

- admission's `validateTx` on every write route and on `POST /posts` — `UtxoEngineDeps.verifySignature` is the memo's
  single check (`CONSENSUS_INTERFACE → The overlay`);
- net's Stage 1 — the node hands net `verifyTxSignatures` over the memo's batch
  (`VALIDATION_INTERFACE → verifyTxSignatures`; `NET_INTERFACE → Stage 1 → "A transaction's signatures are checked at
  Stage 1"`);
- `applyBlock`'s body check, through `ApplyContext`'s signature checks (`CONSENSUS_INTERFACE → ApplyContext`) — a block
  applied, the producer's speculation and the cost gate's candidate block (`MEMPOOL_INTERFACE → The cost gate`);
- `screenBody`'s single checks, through the same `ApplyContext`.

The relay's `validateTx` answers each required signature from the map Stage 1 verified (→ Relay handlers), and Stage 1
has answered that map through the memo. **So a node pays once for each signature it accepts**, at the first check
that meets it: the cost gate's candidate block, the block that later carries the transaction and every arrival of it
again answer from the memo while it holds them.

**Bounded, and a miss is a check, never another verdict.** The memo holds at most `SIGNATURE_MEMO_ENTRIES` triples,
and the one recorded first leaves first (`CONSTANTS → node`). A triple that has left is checked again when it returns,
so the bound weighs memory and nothing it drops moves an answer. The memo lives in the process's memory: a restart
begins it empty, and the store never holds it.

### The genesis state root is checked fail-stop, once, where it is built

`seedGenesisState` computes the height-0 AVL+ root over the boxes it seeded and compares it to
the profile's `genesisStateRoot`. Its set is the proof box and the `EmissionBox` on every
network, plus the system karma and faucet credit boxes on the faucet-bearing ones, the
committee's karma boxes, every root's identity record, the network record, and on a network whose backer
table is non-empty one `BackerStakeBox` per row and the `BackerPoolBox` (`ARCHITECTURE → Genesis`). **A
mismatch throws and the node does not start**
(`assertGenesisRoot`, exported so it is reachable without a boot). Refusal rather than a
warning follows `loadConfig`'s below-floor ordering target: proceeding silently means running a
chain that forks from every honest peer at height 1, discovered later and somewhere else.

**It is a seeding postcondition, not a boot invariant, and the two are not interchangeable.**
Seeding is keyed on the `genesis_committed` flag, so a node that has ever applied a block does
not re-seed and its prover holds the root of the height it stopped at — measured with a mined
block, not argued. A boot-time comparison against the genesis pin would therefore refuse every
node with a chain. The comparison means something only on the path that just built the state it
checks. Ergo checks its `genesisStateDigestHex` in the same place, at initialisation rather
than on every start.

**Inside the seeding transaction, not after it.** The throw rolls back the boxes, the identity
records, the network record, the tree rows and the flag together, so a divergent genesis is never
committed. Checked after the commit it would fail exactly once: the next start finds the flag set,
skips seeding, and runs on the divergent state with nothing left to check it.

**A refused seed puts the prover back by reference.** SQLite's rollback takes back the rows and reaches none of the
prover's in-memory tree, so `seedGenesisState` holds the prover's root and tree height before its transaction and, on
any throw, puts them back with `restoreRoot`, as the apply funnel does (→ AVL+ State Root); the kept roots are emptied
(→ "A proof at an older height restores a kept root"). The restore reads no row — the library never mutates a node,
so the held root is still the tree as it stood before the seed — and nothing in it can throw in place of the seed's own
error, which is the one the three-step exit below prints.

**The backer table is validated before the root is compared, inside the seeding transaction.** Keys unique
and ascending byte-wise, every `weight ≥ 1n`, their sum at most `backerSupply`, and `backerSupply > 0n` when
a row exists — each refusal names the row and the rule, so a bad module is refused as itself and never as a
root mismatch. Each row seeds one `BackerStakeBox` under its own synthetic mint provenance, the committee's
per-member pattern; the `BackerPoolBox` follows with `value 0n`, `staked` the summed weight, `accrual 0n`
(`TYPES_INTERFACE → BackerPoolBox`).

**The root count is checked after the pin, and outside the seeding transaction.** Seeding writes
a root record per committee key and for the faucet identity where one is seeded, and the network
record with their count (`ARCHITECTURE → Membership`); the genesis root is derived over all of it
and compared to the pin as above. **Then**, on the boot path, a node whose network record holds
`memberCount = 0` refuses to serve, with the three-step exit below — a chain with no root can
never set a member. The order is what keeps mainnet's `genesisStateRoot` derivable and pinnable
while its committee is still empty: the pin test seeds and reads the root; only a running node
trips.

⚠ **Two things this does NOT cover.** A store whose genesis is already committed is never
re-checked, so flipping `NETWORK_TYPE` against one is caught at the chain link when it meets
peers, not at boot (ARCHITECTURE → "How the network is committed"). And the pin moves whenever
the box bytes move — **C8 re-derives two of the three roots**, caught loudly here rather than
silently.

**`seedGenesisState` claims the committed flag under `BEGIN IMMEDIATE`.** The `genesis_committed`
read that decides whether to seed happens inside the write lock, never outside it. Two processes
opening one database file both observe an unset flag if either reads it before taking the lock, and
both proceed to seed a store only one of them can commit. The read outside the transaction is a
fast path — it keeps every start after the first from taking a write lock — and **no decision may
rest on it**.

**The genesis mint height is `GENESIS_HEIGHT`.** Seeding requires a store at height 0, so there is
no other height a genesis box could commit to; the seeders raise it to 1 for the mint txId, because
0 is not a height a block ever settles at. That clamp is one function (`store/system.ts` →
`genesisMintHeight`), and each of the eight mint sites takes its height through it.

**A refused genesis exits in three steps**: the message, then `closeDb()`, then a non-zero exit.
It is the only startup gate in `index.ts` with this shape, and closing the handle before exiting
is what keeps a refusal from leaving a `-wal` beside a store the operator is about to inspect.

**`getGenesisProofBox` orders its `LIMIT 1`.** Exactly one proof box is reachable — `OUTPUT_SHAPE`
excludes `genesis_proof` so no transaction mints one, and `assertEmptyBeforeGenesis` refuses to seed
over an existing one — but that is an argument about the rest of the tree, and an unordered
`LIMIT 1` names no row if it ever expires. **No index on `box_type`**: an index there would tax every
`insertBox` on the apply path, and the read needs none — like every ownerless singleton it names `owner IS NULL`, and
the owner index answers it by its `(NULL, box_type)` prefix (→ Store Interface → "A read the node runs per request or
per block touches what it answers").

### Fork choice decides on verified headers

**Every header and every block a peer delivers enters one pipeline, and the pipeline is the one place that
chooses a chain.** It admits headers into a tree of verified headers, keeps the best chain by verified work, binds
each delivered block to its header, and moves the applied chain — by extension along the best chain, by a block in
hand that extends the applied tip, or by a switch through `reorg`. Net's scheduler decides only whom to ask for what
(NET_INTERFACE → Sync State Machine); `reorg` carries out a decision the pipeline has made.

**The best chain decides what is fetched; the applied chain, what is extended and mined on.** The best chain is
the heaviest verified header chain (→ "The best chain is the heaviest reachable branch"), and every block the
pipeline names is one of its own (→ "The pipeline names the blocks it wants"). The applied chain is the chain of
blocks this node holds and applied: what it serves, what it claims to its peers (NET_INTERFACE → Sync State Machine
→ "A claim is the peer's applied tip, height and hash") and what its template builds on. The two are one chain
except while a branch heavier than the applied chain waits for its blocks, and then the applied chain goes on by
the blocks that do arrive (→ "A block in hand extends the applied tip"): a header whose block is withheld costs a
fetch that stays pending, never the node's extension, its gossip or its miner.

**One intake, one at a time.** Everything that can move the chain enters the intake as one item: a `Headers` page or a
`Blocks` answer the scheduler hands over (NET_INTERFACE → Sync Handler Registration), a gossiped block past Stage 1
(→ Relay handlers), this node's own mined block (→ Block finalization), and a hold of net's gate that raises `S`
(→ "The window"). An item runs to its end with nothing awaited — admission, binding, staging, the funnel and `reorg`
are synchronous — so no two items interleave, and nothing else applies a block: while an item runs the tip moves by
nothing else. What waits is bounded by the peers connected, never by what they send: the scheduler keeps one header
request and its block requests open per peer, and a gossiped block waits as **its relayer's pending block** — one per
peer id, a later block from the same peer replacing the earlier in the earlier's place in the order, a block already
pending for that peer dropped. A peer's disconnect removes its pending block, its presync and its memo entry. A block
whose header will not hash has no identity to be kept by: it is logged and dropped, with no penalty — net's Stage 1
refuses such a header before it is delivered.

**A pending block is tried again at the end of every item.** One whose parent the tree now holds leaves the pending
blocks and runs as its relayer's gossiped block runs — its header admitted, the block bound, and applied as a block in
hand when its parent is the applied tip (→ "A block in hand extends the applied tip") — its relayer the peer a refusal
penalises. A block that runs can be the parent of another, so the pass repeats until no pending block's parent is
held; each pending block runs at most once, so a pass is bounded by the peers connected. A block waits for its
parent, never for a particular message.

**The intake owns what it runs.** A corrupt-state error out of an item goes to `failStopIfCorruptChain`, and the
intake holds nothing after it. Any other error ends that item, logged with its stack, and the next item runs: no
item's promise reaches the process-level handler ("An unhandled rejection is logged, and the node keeps running").

**The header tree is every stored header.** Its rows are `block_headers` (Store Interface → Header tree): each
header with its parent's hash, the interlinks vector it commits to, its cumulative work (`chain_work`) and the stamp
of block 1 on its path (`path_t_a`); the applied chain's headers are rows of it. **Height 0 is a virtual root, no
row**: hash `GENESIS_PREV_BLOCK_HASH`, work 0, interlinks `[]`, `createdAt` and `t_a` null — the anchor
`verifyHeaderChain` takes at a fork from genesis (→ Fork resolution bottoms out at the genesis state). The chain view
knows the root (`knowsTip` answers `true` for its hash), so a peer with no chain, claiming height 0 and the root, is
settled on arrival (NET_INTERFACE → SyncInfo (code 2)).

**A header is admitted in four checks, each ending the header's admission where it refuses:**

1. **Its hash.** `blockHash(header)` null → refused, `misbehavior`. Held already → a no-op. Marked in
   `refused_headers` → refused, `misbehavior` (→ Refused headers).
2. **Its parent.** A parent neither the tree nor the peer's running branch holds (→ "A side branch is stored only
   once it is heavier"), in a gossiped block → the block waits as its relayer's pending block and the pipeline
   calls `net.needHeaders(relayer)` (NET_INTERFACE → Pipeline events); in a `Headers` page → the page is refused,
   `misbehavior` — net holds a page's first header to a locator hash or the root, and every locator hash is a tree
   row or the peer's running branch's last. **Height 1:** the parent is the virtual root, and where the profile pins `genesisId`
   the header's hash must equal it, else refused, `misbehavior`.
3. **The age rule.** The parent's height is at or above the reach floor (→ "The reach floor is the horizon, one
   rule for every fork point"); below it the header is refused with **no penalty** — a fork past the horizon is
   indistinguishable from an honest peer's.
4. **Verification.** `verifyHeaderChain([header], anchor, params, t_a, now, schedule)` (VALIDATION_INTERFACE →
   verifyHeaderChain), the anchor built from the tree parent — `prevBlockHash` its hash, its `height`, `interlinks`
   = `updateInterlinks(parent.interlinks, parent.hash, level(parent, anchorBits))` (`[]` at the root), its
   `createdAt` — and `t_a` the parent's `path_t_a` (null at the root, where the header supplies its own); the
   profile's `RetargetParams`, this node's clock and the era table beside them. A refusal is classified: **reason
   `'clock'`** → not stored, no penalty, no memo — a verdict of this node's clock, and the scheduler asks again
   inside the bound (`MINING_INTERFACE → Header timestamp rules`); **reason `'version'`** → refused, `transient`
   (NET_INTERFACE → Peer Penalty System); **every other reason** — `'time'`, `'link'`, `'target'`, `'pow'`,
   `'interlinks'` among them → refused, `misbehavior`.

A page runs the checks header by header, in order — its first header's parent held to the age rule and a header at
height 1 to `genesisId`, as a single header is — and is **taken whole or refused whole**: a refusal at any header
refuses the page, and a later request asks for its headers again. A header the tree holds already is a no-op; the
page's branch starts at the first header it does not hold, whose parent is the branch's base.

**An admitted header is stored when it extends the best chain.** Its `chain_work` is its parent's plus
`blockWork(powTargetBits)`. It is stored — a `block_headers` row — when its parent is the best chain's tip, or when
it is the header of a block in hand whose parent is the applied tip (→ "A block in hand extends the applied tip");
any other admitted header belongs to a side branch, and **a side branch reaches the tree through its passes alone**
(→ "A side branch is stored only once it is heavier"), whatever its work. A page whose first header's parent is the
best tip — every page a joiner is answered from the root, every continuation of the best chain — is stored as it is
admitted. A gossiped header on a side branch is scored, not stored, and its relayer is asked for the headers above
the branch's base (→ "One intake, one at a time"), so a branch that outweighs the best is won and stored by the pass
its peer's run drives.

**The best chain is the heaviest reachable branch.** It ends at the stored header with the most `chain_work` whose
branch is reachable (→ "The reach floor is the horizon, one rule for every fork point"); **a tie keeps the applied
chain**, and otherwise the incumbent. Its index is `best_chain`, rewritten from the fork point up whenever it
switches. It is chosen again whenever a mark removes a header from under it (→ "A body-stage refusal marks the
header."): the heaviest stored header whose branch is reachable, among the rows heavier than what remains of the best
chain — a read the `chain_work` index answers in order; none reachable keeps what remains. It is chosen again
whenever an apply moves the applied tip off it (→ "A block in hand extends the applied tip"): the applied chain when
its tip's `chain_work` is at least the best tip's; else the best chain as it stands, while its fork point with the
applied chain is at or above the reach floor — a walk down `best_chain` from the applied tip's height, bounded by the
floor; else the heaviest stored header heavier than the applied tip whose branch is reachable, read in order as
after a mark; else the applied chain. Every move of it, and of the applied tip, is reported to net
(`net.chainMoved()`, NET_INTERFACE → Pipeline events). **No block is fetched along a best chain whose tip's
`chain_work` is below the profile's `minimumChainWork`** (TYPES_INTERFACE → Network profiles): below it the pipeline
names no block, and goes on admitting headers.

**The best chain is never lighter than the applied chain, and leaves it only while heavier.** The applied tip is a
stored header on a reachable branch, a tie keeps the applied chain, and the applied tip moves only along the best
chain or by an apply after which the best chain is chosen again. So whenever the best chain does not contain the
applied tip, a prefix of it above the fork point is heavier than the applied tip (→ "The switch"), and after every
item the best chain is reachable.

**The best chain's index is rewritten from where the new branch meets it.** A branch's base can be any stored
header — a row a switch left behind, a row a pass stored before its crossing, a row of the applied chain off the best
— so a switch of the best chain to a branch rewrites `best_chain` from the first header on the branch's path, the
base or below it, that is a `best_chain` entry (the root when none is), with every header of the path above it: the
index is always one chain, each entry the child of the one below it.

**The reach floor is the horizon, one rule for every fork point.** A branch is reachable when its fork point `f`
with the applied chain satisfies

```
f ≥ max(appliedTip − maxReorgDepth, lowestJournal − 1)
```

`lowestJournal` the lowest height a block journal is kept for (`getLowestJournalHeight()`; `appliedTip + 1` when
none is kept): at most `maxReorgDepth` blocks reverted, and none below a kept journal. `purgeOldJournals` keeps
`block_height ≥ tip − maxReorgDepth`, so the first term is always inside what the journals hold; the second binds
after a switch to a heavier, shorter chain, which leaves the journals short of `tip − maxReorgDepth` because the
tip fell below the one the purge last ran against. **A switch reaches as deep as the journals do, and no deeper.**
The age rule holds a header's parent to the floor, the best chain is chosen among branches that meet it, and a
revert asked below it is `MissingJournalError` (→ "What the funnel's totality catch is FOR"). A joiner keeps every
journal down to height 1 while its tip stands at or below `maxReorgDepth`, so for it every branch is reachable, a
fork at the root included.

**A side branch is stored only once it is heavier.** The schedule makes a lagging branch cheap: ASERT eases it by
`2^(lag / RETARGET_HALFLIFE_BLOCKS)` (`MINING_INTERFACE → Difficulty Schedule`), so a branch forking inside
testnet's horizon is at most `2^(240/288) ≈ 1.8×` easier per header than the chain it competes with, while one
forking deeper drops to the floor — and a joiner's reach floor admits it. Storing every admitted header would let
floor-priced headers fill a joiner's tree, so a branch is scored first and stored once it wins:

- **Pass 1 scores.** The branch's headers are admitted (checks 1–4) against the anchor the previous header left and
  stored nowhere. Kept per peer: the branch's base `f` — the stored header, or the root, its first header names as
  parent — its running work, its continuation anchor, and **the hash at the last height of every page scored**:
  32 bytes per page of up to 400 headers, each a commitment to everything below it, since every header commits to its
  parent's hash. The scheduler continues the branch by putting its last scored hash first in that peer's locator
  (NET_INTERFACE → `GetHeaders` / `GetBlocks` responses).
- **The stop rules.** The branch's work exceeds the best tip's `chain_work` (strictly greater; a tie keeps the
  incumbent) → **won**. The peer's claimed tip reached with work not greater → **lighter**: the memo is written
  (below). A refusal → as at admission. **The walk needs no cap**: every scored header passed `'target'`, so it
  carries at least the floor's work and the branch's sum passes any finite best within
  `⌈bestWorkAbove_f / floorWork⌉ + 1` headers — and a branch is bounded by its own length, which cost its author
  real PoW. Memory per branch: 32 bytes per 400 headers and the anchor.
- **Pass 2 stores.** A branch that wins inside the page it started in is stored from the page in hand. A branch that
  wins later is fetched again from `f`: the intake answers the winning page `'again'` (NET_INTERFACE → Sync State
  Machine → "One header request per peer, every peer at once."), the peer's locator names `f` — then the last header
  stored — first, and each page continues from the last header stored, every recorded height it reaches hashing to
  what pass 1 recorded there, before it is stored; each page short of the last recorded height is answered `'again'`.
  The best chain switches at the header whose cumulative work exceeds the best tip's; pages before it store rows
  that are not best. A mismatch refuses the branch, penalises the peer `transient` — an honest peer can reorg between
  the passes — and stores nothing further.
- **One branch per peer** at a time. A page whose first header's parent is the branch's last scored header — or, in
  pass 2, its last stored one — continues it, toward the claim it is delivered with; any other page from that
  peer starts its own branch in the running one's place.

**Re-scoring is memoised.** A branch scored lighter is remembered against its peer's claim: the memo keeps `{ peer → the claimed hash its
branch was scored lighter at }`, written only by pass 1's lighter stop rule — never by a `'clock'` refusal or an
abort — and **cleared whenever the best chain moves**, every verdict's baseline being gone; an entry leaves with its
peer, so the memo holds at most one entry per connected peer. The chain view answers it to net (`knowsTip(peerId,
hash)`, NET_INTERFACE → Sync Handler Registration), so a lighter peer is not asked again until its claim changes.

**Pruning.** A header off the best chain whose height is below the reach floor can never be reached again: it is
deleted at each apply, beside `purgeOldJournals`, with any `staged_blocks` row under it, and a running branch whose
base falls below the floor is dropped. Best-chain headers are kept, and an applied header off the best chain stands
above the best chain's fork point with the applied chain — at or above the floor (→ "The best chain is never lighter
than the applied chain, and leaves it only while heavier") — so the applied chain's headers stay rows.

**The pipeline names the blocks it wants.** The chain view's `wantedBlocks()` (NET_INTERFACE → Sync Handler
Registration): the best chain's ids above the applied tip that are neither applied nor staged, each with its height,
in height order —
when extending, those at most `BLOCK_FETCH_WINDOW` above the applied tip and at most the window's edge, `S +
maxReorgDepth` (→ "The window"); for a switch, the branch's whole shortest heavier prefix, which neither bound cuts. None while the best tip's
`chain_work` is below `minimumChainWork`.

**A served block is bound to its header before it is kept.** A delivered block — pulled or gossiped — is kept only
when its header is a stored row on the best chain, or a stored row whose parent is the applied tip (→ "A block in
hand extends the applied tip"), and then only once it passes, in this order,
`verifyOrderingBlockStructure`, `verifyUtxoTxRoot` and `verifyValidatorSignature` (`VALIDATION_INTERFACE →
verifyUtxoTxRoot`). The first that fails refuses the block, penalises the peer that delivered it `misbehavior`,
and **marks nothing**: every block a node applied passed all three in the funnel, so a block that fails one is held
by no node that applied this chain, and **nothing here judges the header** — a body that is not the header's and a
signature that does not verify say nothing of it. A block whose header is stored off the best chain, its parent not
the applied tip, is dropped with no penalty — if its chain becomes best, its id is wanted and asked again. A pulled
block whose header the tree does not hold answers no id the pipeline named: refused, `misbehavior`. A gossiped
block's header is admitted first (above).

**A bound block is staged, and applied from staging.** It is written to `staged_blocks` with the peer that
delivered it (Store Interface → Header tree); a row leaves when its block applies, when its header leaves the best
chain, or when pruned, and a block staged off the best chain as the applied tip's child leaves in the item that
staged it — applied, or dropped by an abort or a mark. **A switch holds one block in memory at a time**: `reorg` is
one synchronous transaction and reads the branch's staged blocks one at a time inside it.

**Extension.** When the block at `appliedTip + 1` on the best chain is staged — and the window allows it (→ "The
window") — it goes through the funnel's classified entry (`applyOrderingBlockVerdict`, → "The funnel answers with a
class") and leaves staging; then the next, up the chain.

**A block in hand extends the applied tip.** A block delivered whole whose parent is the applied tip — gossiped,
this node's mined block, or a pulled block whose header the tree holds — is applied in the item that delivers it,
whether or not its header extends the best chain, while the window allows extension (→ "The window") and **the best
tip stands at most `maxReorgDepth` heights above the applied tip**. Its header is admitted (checks 1–4) and stored,
the block bound and staged, and the funnel's classified entry applies it; then the best chain is chosen again (→
"The best chain is the heaviest reachable branch"). So a block arriving at a height whose best-chain block is
withheld moves the applied tip, and a tie leaves the best chain the applied one. **The height bound keeps such a
block priced near the chain it competes with**: a header within `maxReorgDepth` heights of the best tip, stamped no
later than the future bound allows, is at most `2^(maxReorgDepth / RETARGET_HALFLIFE_BLOCKS)` easier per header
than the chain it competes with — the easing a side branch inside the horizon gets (→ "A side branch is stored only
once it is heavier"). A tip further behind has no such bound: a block stamped now on a tip far below the present
stands far behind the schedule, so its children's target falls to the floor (`MINING_INTERFACE → Difficulty
Schedule`), and enough of them, applied, would leave the heavier chain below the reach floor — so a node more than
`maxReorgDepth` heights behind its best tip, a joiner or a node back from offline, extends along the best chain
alone. With the window or the height bound shut, a block in hand off the best chain is not kept: a gossiped one's
header is a side branch's — scored, its relayer asked for headers — and a mined one does not bind. A page's header
is never stored this way: a page carries no block.

**A withheld block costs a pending fetch.** Its id stays wanted and is asked as net's omission rule allows
(NET_INTERFACE → Sync Integrity), and the applied chain moves by every block in hand. Two cases wait for work
instead. A node no block reaches in hand — no relayer, no miner — behind a branch strictly heavier than its applied
chain whose blocks are withheld waits until the honest chain out-works it: a page is compared with the best tip,
never with the applied tip, because a branch heavier than an applied tip far below the best — a joiner's — is cheap
(→ "A side branch is stored only once it is heavier"). And a withheld branch held more than `maxReorgDepth` heights
above the applied tip shuts the height bound, so the node's applied chain stops until the branch's blocks arrive — a
lead that takes more work than the honest chain does over the horizon, or a miner working while the network is
stalled.

**The window.** Blocks apply by extension — along the best chain, or as a block in hand — only while
`appliedTip < S + maxReorgDepth`, `S` the best chain's height at the last hold of net's gate (`gateHeld()`,
NET_INTERFACE → Sync State Machine → "The gate bounds how far blocks apply"), and `S = 0` at process start. A hold
that raises `S` is an item (→ "One intake, one at a time"), and it ends with the pending blocks tried again, extension
and the switch: a block staged at the window's edge applies at the hold that opens the window, not at the next
delivery, which at the tip may never come. When the gate holds, the best chain is at least as heavy as every chain the
peers net counts have offered — with one honest peer among them, the honest chain or a heavier one; until then at most
`maxReorgDepth` blocks are applied above `S`, so a fork at or above `S` stays reachable.
**A switch is not held by the window**: it moves to a branch already heavier than the best, so the branch was
compared; the tip it leaves may stand above `S + maxReorgDepth`, and extension then waits for the next hold.

**The switch.** When the best chain forks from the applied chain at `f` below the applied tip, it is heavier than
the applied chain (→ "The best chain is never lighter than the applied chain, and leaves it only while heavier"), and
the switch waits until the branch's **shortest heavier prefix** is staged — the fewest blocks above `f` whose
`chain_work` exceeds the applied tip's, exact because every header's work is a tree row. Then `reorg(f, blocks)`,
atomic: every block of ours above `f` reverted, one journal each, the AVL prover rolled to
`versionAtOrBeforeHeight(f)`, and each staged block through the funnel's classified entry. A **consensus** refusal
throws `ReorgBlockRejectedError { height, hash }` after the transaction has rolled back and the prover is restored;
an **acceptance** refusal (the future bound, re-run against this node's clock at apply), a **local** one (the
funnel's catch of an unexpected throw) or an **unbound** one (a block that is not its header's, which the binding
leaves none of) throws `ReorgAbortedError { height, hash, class }` after the same rollback — the switch is abandoned
and our chain kept. After a switch the rest of the branch applies as extension. **What a switch stages is bounded by
work**: at most `⌈ourWorkAbove_f / floorWork⌉ + 1` blocks, every staged block's header having passed `'target'`,
and our applied work above `f` spanning at most `maxReorgDepth` blocks — on disk, kilobytes a block in practice,
`MAX_ORDERING_BLOCK_BYTES` at the cap.

**A body-stage refusal marks the header.** The funnel's `'consensus'` refusal of a block applied by extension, or a
`ReorgBlockRejectedError` out of a switch, is a verdict on bytes the header's hash commits: the binding let through
no block that is not its header's. **After** the rollback, the hash is written to `refused_headers` in its own write
(Store Interface → Refused headers), the peer that delivered the block — read from its staging row — is penalised
`misbehavior`, and the header leaves the tree with every descendant (`block_headers`, `best_chain`,
`staged_blocks`), so the best chain is chosen again. A mark written inside the reorg transaction would roll back
with it. **An abort marks nothing**, penalises nobody and writes no memo — an `'acceptance'`, `'local'` or
`'unbound'` refusal is logged, and the block is staged again on its next delivery: a clock refusal is a verdict of
this node's clock, a local fault is not attributable to the peer, and a mark is only as right as the node that
wrote it.

**What is remembered, and what is not.** Header-stage refusals — admission's four checks, a page's shape — are cheap
to re-check and are remembered nowhere: the peer is penalised and the headers are gone; a `'clock'` refusal is not
even penalised, being a verdict of this node's clock, and the paragraph's rule below is why it must never mark. A
body-stage rejection is the expensive case and the one remembered: verified headers over an invalid body. **It is
remembered against the header because the body is the header's**: the binding let through no block whose body is
not the one its header's root commits, so a rejection in the funnel is of bytes under the hash — a transaction that
will not decode, an id its bytes do not produce, a failed signature batch, a refused settlement, a `stateRoot`
mismatch. **The mark records a consensus rejection and nothing else** — a rejection that depends on local
configuration or policy must not mark, because a persisted mark is only as right as the node that wrote it; the
schedule is checked at admission precisely so that a wrong-profile node never reaches the funnel with such a block.
No check in the funnel is configuration-gated: the `stateRoot` comparison runs on every node, so a root mismatch is
a consensus rejection and marks. Two arms of the funnel are not verdicts on the chain, and the abort keeps both off
the mark: the future bound, an acceptance rule re-run against this node's clock at apply, and the catch that
converts an unexpected throw into a refusal. Every other rejection in the funnel is consensus-determined outright.

**Apply stays the authority.** Extension and `reorg` run every block through `applyOrderingBlockVerdict`, so the
header-level rules run twice — once at admission, once in the funnel. The funnel is unchanged and remains the
single consensus gate (`Ordering block apply-time authorization`).

### Fork resolution bottoms out at the genesis state

**The virtual root IS a common ancestor**, at depth = our height. A branch whose first header is at height 1 forks
from the root, and two chains that share no block share it. Heights still start at 1, so height 0 holds no block
and no hash — what it holds is the genesis *state*, which every node on a network shares byte for byte because the
section above makes any other one fail-stop. There is nothing for a peer to lie about: a height-1 header has its
`prevBlockHash` checked against `GENESIS_PREV_BLOCK_HASH` (TYPES_INTERFACE → Genesis parent hash) at admission, and
its hash against `genesisId` where the profile pins one — the sentinel is the root's hash and the anchor a fork at 0
hands `verifyHeaderChain` — and the block's both again before it can be stored, on every path into the store; what
makes "every path" true is stated on `createOrderingBlock` in `node/src/store/ordering.ts`: one writer, called from
`applyBlockBody` downstream of the chain-link gate in the same function. Both callers of `applyOrderingBlock` — the
pipeline's extension and `reorg` — go through it.

**The horizon is the profile's `maxReorgDepth`** (TYPES_INTERFACE → Chain reorganisation), and how far back a switch
may go is bounded by it because journal retention is the real floor under revert depth — `revertBlock` throws
without a journal. A fork at the root is reachable only while the applied tip is at or below the horizon **and the
journals reach height 1** (Fork choice decides on verified headers → "The reach floor is the horizon, one rule for
every fork point"): a tip that has only risen keeps every journal down to height 1 for as long as it stands at or
below the horizon, and one that dropped there from above it does not.

**Downstream of a `0`,** `reorg` reverts every block, rolls the prover to
`versionAtOrBeforeHeight(0)` — the genesis version, and the genesis one only because
`bootstrapAvlProver` deletes the empty tree's height-0 version before writing its own — and re-applies from a
`currentHeight` of 0, which is the chain-link check's genesis branch. Verified end to end
rather than reasoned about; `test/services/fork-resolution.test.ts` pins the round trip against
the pinned root.

---

## Nipopow prover

`GET /nipopow/proof/:m/:k` (HTTP API → Nipopow) answers `proveWithReader(reader, { m, k })`
(`NIPOPOW_INTERFACE` → proveWithReader) with `reader` the three store reads above (Store Interface →
Nipopow reader). The route parses and bounds `m` and `k` (400), maps `chain-too-short` to 404, and
serves the encoded proof; `missing-popow-header` cannot occur on a canonical chain the funnel wrote
— it is a store that has lost a row the walk needs, and it reaches the fail-stop boundary like any
other corrupt-chain read.

**Cost, so the exposure is a number:** a proof is O(m · M + S + k) point reads, `M` the height of the
tip's vector (~log₂ of the chain height) and `S` the level-0 sweep (`NIPOPOW_INTERFACE` → proveWithReader). Measured
2026-10-15 by counting the reader's calls over a million-block chain mined at its anchor's target: at `m = k = 6`,
250 reads and a 219 KB response; at the caps (`m = k = 128`), 3 525 reads and 3.1 MB. A chain mined below its
anchor's target sweeps more heights — about `21m` at testnet's floor (`NIPOPOW_INTERFACE` → Constants), some 2 400
reads and 3.8 MB more at the caps, so about 7 MB. No O(N) walk exists in the path. This is one of the node's three unauthenticated reads that do real work per
call (the two proof routes are the others, → AVL+ State Root); the node has no rate limiting anywhere, and this route
adds none — a single call is bounded by `MAX_NIPOPOW_PARAM`, and a limiter is a decision across
every route, not this one's.

**The route caches its answer.** It keeps the encoded proof for each of the last `NIPOPOW_PROOF_CACHE_ENTRIES`
`(m, k)` pairs asked, keyed by the tip's block hash with `m` and `k` — a proof is a function of the canonical chain,
and the tip's hash names that chain — and a request at a new tip empties it. Every client asking the client defaults
(`CONSTANTS → Client defaults`) at one tip costs one build; a request that misses builds as an uncached one does.

**What a served proof proves, and what the client trusts it for,** is `NIPOPOW_INTERFACE` → The
trust model. The client checks the node's state proofs (`GET /api/v1/proof/:key?atHeight`, `GET
/api/v1/range/:kind/:owner?atHeight`) against
the `stateRoot` of the proof's `suffixHead` — a header under the client's own verified PoW — so the
two proof systems compose without the client trusting the node for either.

## Admin Listener

A second Express server on `127.0.0.1:ADMIN_PORT` (default 3001). Never
binds to a non-loopback address — a non-loopback bind logs a WARN at
startup. It sends no CORS header on any answer (→ Cross-origin requests).

**The admin listener's start line names the address and port it bound.** Once it listens it prints `Admin listener
on <address>:<port>`, read from the bound server, so under `ADMIN_PORT=0` the line names the port the system chose —
the port a process that spawned the node reads it by (`TEST_STATE_INTERFACE → Loading a state`).

**Every value is in-memory; `/health` and `/stats` never query the database.** The admin router is a
reader of two things: the node's **metrics** (`node/src/metrics.ts` — one module, written at four seams,
below) and two `NetNode` reads (`getConnectedPeers()`, `syncPhase()` — NET_INTERFACE → API).

**Endpoints:**

`GET /health` — always 200. Response shape:
```json
{
  "status": "ok",
  "dag_tip_height": 12345,
  "peers_connected": 8,
  "last_post_received_ms_ago": 234,
  "syncing": false,
  "sync_phase": "synced",
  "uptime_seconds": 84200,
  "protocol_version": 1,
  "protocol_version_schedule": [{ "version": 1, "from_height": 0 }],
  "apiVersion": "1.0",
  "journalEventsVersion": "1.0"
}
```

| Field | Is | Written |
|---|---|---|
| `dag_tip_height` | the applied chain tip — the height of the last block `applyOrderingBlock` applied, or the tip a reorg left | pushed at every successful apply and at the end of a reorg (`noteTip(height)`), and `net.tipApplied(height)` is called at the same seam (NET_INTERFACE → API); `0` before the first |
| `peers_connected` | `net.getConnectedPeers().length` — Active peers | read at request time |
| `last_post_received_ms_ago` | milliseconds since the last `post_received` journal event, any source; **`null`** until the first | the `emitPostReceived` wrapper stamps the time |
| `syncing` | `net.syncPhase()` is `'syncing'` — the chain is not yet usable as current | read at request time |
| `sync_phase` | `net.syncPhase()` verbatim — `'idle' \| 'syncing' \| 'synced'` (NET_INTERFACE → Sync State Machine). | read at request time |
| `uptime_seconds` | seconds since process start | — |
| `protocol_version` | the era at `dag_tip_height + 1` — `protocolVersionAt(schedule, tip + 1)`, the version a client must sign (`ARCHITECTURE → Protocol Versioning`) | read at request time |
| `protocol_version_schedule` | the profile's `protocolVersionSchedule`, each era as `{ version, from_height }` | static |
| `apiVersion`, `journalEventsVersion` | `"1.0"` | static |

`GET /stats` — cumulative counters since process start (`since`, epoch seconds):
```json
{
  "since": 1751400000,
  "statsVersion": "1.0",
  "counters": {
    "posts_received_total": 5432,
    "posts_validated_total": 5430,
    "post_bodies_pulled_total": 17,
    "pow_verifications_total": 6100,
    "pow_verification_failures_total": 2,
    "http_requests_total": 12000,
    "relayed_txs_input_missing_total": 3
  }
}
```

| Counter | Counts |
|---|---|
| `posts_received_total` | `post_received` journal events, any source (JOURNAL_EVENTS → post_received) |
| `posts_validated_total` | `post_validated` journal events |
| `post_bodies_pulled_total` | `post_received` journal events whose `via` is `"pull"` — bodies backfilled by id (JOURNAL_EVENTS → post_received). |
| `pow_verifications_total` | every `verifyOrderingBlockPoW` the node runs on **received** work — net's relay check (through the validators object node supplies to `NetNode`) and block application's — never the miner's check of its own template |
| `pow_verification_failures_total` | those of the above that returned `false` |
| `http_requests_total` | every request the **public** app receives (an express middleware ahead of the routes); the admin app's own requests are not counted |
| `relayed_txs_input_missing_total` | every relayed transaction `onTx` refuses for a missing input — `validateTx`'s *Input box not found or already spent* over the pending view (→ Net Integration → Relay handlers (mempool-based) → "A relayed transaction refused for a missing input is counted, not logged") |

**The seam.** Counters count journal events where an event exists — the `journal.ts` wrapper is the one
place an event is emitted (JOURNAL_EVENTS), so it is the one place its counter moves; the tip, the PoW
outcomes, the HTTP requests and the relay's missing inputs have no event and are noted at their single sites. Counters are
process-lifetime, never persisted: a restart resets them and `since`.

**Not served, by ruling (user, 2026-08-22):** `validated_height` and `indexed_height` — the node owns one
height, the applied tip — and `peer_messages_in_total`, `peer_messages_out_total`, `peer_bytes_in_total`,
`peer_bytes_out_total`, `unknown_message_types_total` — `@dagsocial/net` keeps no traffic accounting, and
none is added.

---

## Configuration

**`MAX_PROOF_HISTORY` may not sit below the profile's `maxReorgDepth`, and `loadConfig` refuses at load
rather than clamping.** `checkpointProver` prunes AVL versions below `height - maxProofHistory` while
a switch reaches back `maxReorgDepth` and can fork at height 0 (Fork choice decides on verified headers →
"The reach floor is the horizon, one rule for every fork point"), so a smaller retention window would
prune inside the horizon a switch still reaches. The profile's own `maxReorgDepth` must be a
positive safe integer — refused at load, never clamped. A `MAX_PROOF_HISTORY` that names no whole number never
reaches the comparison: the reader refuses it first (→ "Every whole-number setting is read by one reader, and a set
value it refuses stops the node at load"). With
the floor held at load, `reorg` finding no version at or before a fork height the reach floor admits
is `MissingStateVersionError` — a row the store lost, fail-stop ("What the funnel's totality catch is
FOR"), never a quiet abort that leaves the node on the lighter chain.

**`PROOF_WINDOW_BLOCKS` may not sit above `MAX_PROOF_HISTORY`, and `loadConfig` refuses at load rather than
clamping.** The proof routes answer every height of the proof window from the store where no root is kept (→ AVL+
State Root → "A height of the proof window with no kept root is served from the store"), and the store prunes
versions below `height - maxProofHistory`: a window reaching past that names heights the node cannot answer.

**The difficulty band is refused at load too, never clamped.** `loadConfig` refuses a profile whose
`orderingBlockPowTargetFloorBits` sits below `ORDERING_BLOCK_POW_TARGET_FLOOR`, whose anchor
`orderingBlockPowTargetBits` lies outside `[floor, ceiling]`, whose ceiling exceeds 65536, or whose
`orderingBlockIdealMs` is not positive (`TYPES_INTERFACE → Network profiles`). `Config` carries the
four as the schedule's `RetargetParams` — `halflifeMs = RETARGET_HALFLIFE_BLOCKS · orderingBlockIdealMs`
derived here — for the funnel, the creator and the pipeline's admission (→ Difficulty schedule).

All config via environment variables with defaults. **Every whole-number setting is read by one reader, and a set
value it refuses stops the node at load.** `loadConfig` reads `PORT`, `ADMIN_PORT`, `BLOCK_BODY_BUDGET_BYTES`,
`MAX_MEMPOOL_ENTRIES`, `MAX_PEERS`, `MAX_READERS`, `MIN_PEERS`, `PEER_DB_CAP`, `OUTBOUND_REDIAL_COOLDOWN_MS`,
`PENALTY_SCORE_THRESHOLD`, `TEMPORAL_BAN_DURATION_MS`, `PENALTY_DECAY_INTERVAL_MS`, `SYNC_REQUEST_TIMEOUT_MS`,
`MAX_PROOF_HISTORY`, `PROOF_RETENTION_BLOCKS`, `PROOF_RETENTION_BYTES`, `PROOF_WINDOW_BLOCKS` and `PROOF_WINDOW_NODES`
through it: decimal digits and nothing else, a safe integer, at or above the setting's floor — 1 for
`BLOCK_BODY_BUDGET_BYTES`, `MAX_PEERS`, `PENALTY_DECAY_INTERVAL_MS` and `SYNC_REQUEST_TIMEOUT_MS`, whose zero names
nothing a node runs on (a node is a peer of a network: one that takes no peers is no node of it), and 0 for every
other — and a port at most 65 535. An unset
setting takes its default; a set one the reader refuses stops the node at startup naming the setting, never with a
default in its place: a value the node cannot read is a policy nobody chose — `parseInt` answers `NaN` for `abc`,
under which no peer is ever banned (`PENALTY_SCORE_THRESHOLD`) or every stream read throws (`SYNC_REQUEST_TIMEOUT_MS`),
and 2 for `2.5`. The rules above stand on what the reader returns, and `BLOCK_BODY_BUDGET_BYTES` is clamped to
`MAX_BLOCK_BODY_BYTES` after it. **The configuration is loaded once a process** — `config.ts`'s exported `config` —
and `index.ts` reads that one; the net settings reach `NetNode` from it (NET_INTERFACE → Config).

**Every variable carries a `Class`. The class is normative, not descriptive.**

| Class | Meaning | Rule |
|---|---|---|
| `consensus` | Changing it diverges committed state or block validity | **MUST NOT be readable from the environment.** Two nodes differing on any one of these partition permanently. These belong in `@dagsocial/types` as constants |
| ~~`consensus-check`~~ | **retired** — no variable carries it. `VERIFY_STATE_ROOT`, the one that did, is removed: a switch that disables a node's own verification of a consensus rule is a way to apply what every other node rejects | none is admitted |
| `advertised` | Reported to clients; the verifier enforces a compile-time constant instead | Changing it changes what the node *claims*, not what it *accepts* |
| `network-identity` | Selects the network — **and with it every consensus parameter, the wire magic, and the genesis** | Not a within-network parameter; nodes on different values are different networks. **Exactly one variable carries this class** |
| `local` | Genuinely a node's own choice — producer behaviour, resource ceilings | Free to vary |
| `operational` | Paths, ports, keys, addresses | Free to vary |

⚠ **An unclassed variable is the defect this convention exists for.** Nothing else in the tree states
which variables an operator may safely change, so one left unclassed reads as freely tunable whatever
its actual reach.

> ✅ **RESOLVED — P2-A removed all ten from the environment** (PR #8, `4670ae5`). They did not
> become better-documented environment variables; they stopped being configuration. **Five**
> are now fields of the **network profile** and **five** are plain universal constants in
> `@dagsocial/types`. Verified 2026-08-07, **re-verified 2026-08-11 by testing each of the
> eleven names for a `process.env` read in `packages/node/src`: zero hits.** The rows below are struck through and kept as a record, so an
> operator carrying an old env file can see what happened to each one — **all ten are now
> silently ignored if set.** See `ARCHITECTURE §Network Identity` and
> `TYPES_INTERFACE §Network profiles`.
>
> All ten are closed: the tree's key width is `TREE_KEY_LENGTH`, a `@dagsocial/types` export
> (TYPES_INTERFACE → State format) that `config.ts` imports.

**Where each consensus value went:**

| Value | Destination | Why |
|---|---|---|
| `ORDERING_BLOCK_POW_TARGET_BITS` | **profile** | Difficulty differs per network |
| `KARMA_DECAY_INTERVAL_BLOCKS` | **profile** | Timescale differs per network |
| `KARMA_STALE_THRESHOLD_BLOCKS` | **profile** | Timescale differs per network |
| `TREASURY_PUBKEY` | **deleted outright** | The treasury is a box no key can spend, so there is no key to place anywhere |
| `KARMA_DECAY_AMOUNT` | universal constant | Economics. Devnet decays *often*, not *harder* |
| `KARMA_MINIMUM` | universal constant | Economics |
| `COINBASE_TREASURY_PCT`, `COINBASE_MINER_FLOOR_PCT`, `COINBASE_BACKER_PCT`, `COINBASE_BONUS_PCT`, `INCLUSION_BONUS_K` | universal constant | Economics — the coinbase split |
| `CREDIT_INITIAL_REWARD` | universal constant | Economics |
| `TREE_KEY_LENGTH` | universal constant | Format. No network has a reason to differ |

| Variable | Class | Default | Description |
|----------|-------|---------|-------------|
| `NETWORK_TYPE` | `network-identity` | `testnet` | **The profile selector — `mainnet` \| `testnet` \| `devnet`.** The only environment variable that may change a consensus parameter, and it changes every one of them together. An unrecognised value **throws at startup** rather than defaulting. ⚠ **It no longer gates a faucet** — whether a network seeds a faucet identity is `faucetPublicKey`'s presence in the profile, which reaches `genesisStateRoot`; `isFaucetNetwork` is deleted |
| ~~`AVL_KEY_LENGTH`~~ | **removed** | ~~`32`~~ | AVL tree key length — **sets the shape of every `stateRoot`** (`avl-prover.ts`). No environment read: the width is `TREE_KEY_LENGTH`, a `@dagsocial/types` export (TYPES_INTERFACE → State format) that `config.ts` imports and plumbs through `Config.avlKeyLength` |
| ~~`KARMA_DECAY_AMOUNT`~~ | **removed** | ~~`5`~~ | → universal constant `KARMA_DECAY_AMOUNT` (`@dagsocial/types`). Devnet decays *often*, not *harder* |
| ~~`KARMA_DECAY_INTERVAL_BLOCKS`~~ | **removed** | ~~`720`~~ | → profile field `karmaDecayIntervalBlocks`. Value corrected to `1440` by P2-A (60s blocks) |
| ~~`KARMA_STALE_THRESHOLD_BLOCKS`~~ | **removed** | ~~`20160`~~ | → profile field `karmaStaleThresholdBlocks`. Value corrected to `40320` by P2-A (60s blocks) |
| ~~`KARMA_MINIMUM`~~ | **removed** | ~~`10`~~ | → universal constant `KARMA_MINIMUM` (`@dagsocial/types`) |
| ~~`ORDERING_BLOCK_POW_TARGET_BITS`~~ | **removed** | ~~`12`~~ | → profile field `orderingBlockPowTargetBits`, the ASERT schedule's anchor; the schedule itself is universal (`MINING_INTERFACE → Difficulty Schedule`) |
| ~~`CREDIT_TREASURY_PCT`~~ | **removed** | ~~`10`~~ | → universal constant `COINBASE_TREASURY_PCT` (`@dagsocial/types`). The **env key** keeps this name; only the constant renamed, so a rename sweep that rewrites the string here changes what `config.test.ts` guards |
| ~~`TREASURY_PUBKEY`~~ | **removed** | ~~`""`~~ | Gone entirely, with no destination. The treasury's share accrues to a `TreasuryBox` that block application holds no release path for, so no key names it — see MINING_INTERFACE → Coinbase Application |
| ~~`CREDIT_INITIAL_REWARD`~~ | **removed** | ~~`10000000000`~~ | → universal constant `CREDIT_INITIAL_REWARD` (`@dagsocial/types`), which `block-creator.ts` imports directly. |
| ~~`VERIFY_STATE_ROOT`~~ | **removed** | ~~`true`~~ | Gone, with no destination: the `stateRoot` check at apply is unconditional on every node (→ AVL+ State Root). It is the sole backstop against the `computeTxId`-collision class, where two distinct block bodies share a header, and no variable may switch it off |
| ~~`NETWORK_MODE`~~ | **renamed** | ~~`testnet`~~ | → `NETWORK_TYPE`. The name changes because the meaning does: it selected a faucet flag, it now selects the whole consensus parameter table |
| ~~`MAX_SUB_BLOCKS_PER_BLOCK`~~ | **replaced** | ~~`1000`~~ | → `BLOCK_BODY_BUDGET_BYTES`. A count, named for a structure that no longer exists, capping every entry type at once. Its "CONSENSUS GAP" note is closed by `MAX_BLOCK_BODY_BYTES` (`TYPES_INTERFACE` → Size caps), which is enforced in structure validation |
| `BLOCK_BODY_BUDGET_BYTES` | `local` | `MAX_BLOCK_BODY_BYTES` | Body bytes this node fills blocks **it produces** to. Genuinely local: a miner may publish smaller blocks. **Clamped to `MAX_BLOCK_BODY_BYTES`** — a node cannot raise its own consensus bound, and a value above it would build blocks every peer rejects |
| ~~`ORDERING_BLOCK_MIN_SUB_BLOCKS`~~ | **removed** | ~~`1`~~ | Sub-block arrival no longer triggers production |
| ~~`ORDERING_BLOCK_INTERVAL_MS`~~ | **removed** | ~~`60000`~~ | There is no producer timer. Block cadence is set by the ordering-block PoW target |
| `MAX_MEMPOOL_ENTRIES` | `local` | `10000` | Mempool capacity |
| `MIN_FEE_RATE_PER_BYTE` | `local` | `MIN_FEE_RATE_PER_BYTE` (`0n`) | Relay fee floor in base units per in-block byte — admission policy, not consensus (MEMPOOL_INTERFACE → Fee floor) |
| `MAX_PEERS` | `local` | `50` | Max connected libp2p peers |
| `MAX_READERS` | `local` | `64` | The readers — browsers and other clients that serve no chain — held at once, never counted in `MAX_PEERS` — semantics `NET_INTERFACE → Readers`. A held reader costs 1.15 MiB of the node's memory and 0.03 % of a core over TCP, 0.75 MiB and 0.04 % over WebRTC-direct (measured 2026-11-04 on Node 24, 1 to 100 readers, the slope); the testnet boxes have 961 MB with about 475 MB available and one core, so 64 readers hold some 73 MiB at the dearer figure, under a sixth of it, and some 2.5 % of the core |
| `MIN_PEERS` | `local` | `3` | Outbound fill floor — semantics `NET_INTERFACE → Config` |
| `PEER_DB_CAP` | `local` | `1000` | Soft cap on PeerDb entries — semantics `NET_INTERFACE → Config` |
| `OUTBOUND_REDIAL_COOLDOWN_MS` | `local` | `60000` | Redial cooldown per failed outbound target — semantics `NET_INTERFACE → Config` |
| `PENALTY_SCORE_THRESHOLD` | `local` | `500` | Accrued-penalty score that trips a temporal ban — semantics `NET_INTERFACE → Peer Penalty System` |
| `TEMPORAL_BAN_DURATION_MS` | `local` | `3600000` | Temporal ban length — semantics `NET_INTERFACE → Peer Penalty System` |
| `PENALTY_DECAY_INTERVAL_MS` | `local` | `120000` | Decay interval: an accrued penalty score sheds one misbehavior's points per interval, pro rata to the time elapsed — semantics `NET_INTERFACE → Accrual and decay` |
| `SYNC_REQUEST_TIMEOUT_MS` | `local` | `10000` | Abort timeout on one sync request — semantics `NET_INTERFACE → Config` |
| `MAX_PROOF_HISTORY` | `local` | `1440` | AVL versions the store keeps for a switch's revert, never below the profile's `maxReorgDepth` nor below `PROOF_WINDOW_BLOCKS` (→ AVL+ State Root) |
| `PROOF_WINDOW_BLOCKS` | `local` | `64` | the last blocks its proof routes answer `atHeight` at, by a kept root or from the store, and the most roots the node keeps in memory; never above `MAX_PROOF_HISTORY`; below a light client's `k` (20) the node proves it no settled height (→ AVL+ State Root) |
| `PROOF_WINDOW_NODES` | `local` | `250000` | the most nodes the kept roots hold beyond the tree at the tip, the lowest root dropped first and the tip's never; it decides how many heights of the proof window answer by reference, never which answer (→ AVL+ State Root) |
| `PROOF_RETENTION_BLOCKS` | `local` | `10080` | blocks whose proofs are kept for `GET /blocks/:height/proof` — a week at 60 s (→ The block proof) |
| `PROOF_RETENTION_BYTES` | `local` | `2147483648` | the most bytes of proofs kept for `GET /blocks/:height/proof`, the oldest pruned first and the tip's always kept — 2 GiB (→ The block proof) |
| `PORT` | `operational` | `3000` | HTTP listen port |
| `ADMIN_PORT` | `operational` | `3001` | Admin listener port |
| `ADMIN_BIND_ADDRESS` | `operational` | `127.0.0.1` | Admin listener bind address. ⚠ The admin listener is **unauthenticated**; binding it off loopback exposes it |
| `DB_PATH` | `operational` | `dagsocial.db` | SQLite database path |
| `NODE_KEY_PATH` | `operational` | `DB_PATH` with its extension replaced by `.key` — `dagsocial.db` → `dagsocial.key`; a name with no extension takes `.key` appended | The node key's file, read or written by `loadNodeKey` (`NET_INTERFACE → The node key`). A set empty value is refused at load; a file `loadNodeKey` refuses stops the node at startup, naming the path |
| `NODE_ROLE` | `operational` | `server` | `server` (applies peer blocks) or `miner` (produces blocks) |
| ~~`MINING_MODE`~~ | **removed** | ~~`internal`~~ | The node has no in-process solver. A miner node serves templates; that is the only production model |
| `MINING_SECRET` | `operational` | `""` | Mining auth secret — **required when `NODE_ROLE=miner`**; startup asserts it is set |
| `BOOTSTRAP_PEERS` | `operational` | the profile's `bootstrapPeers` — testnet notis.fun's address under its node's peer id, mainnet and devnet none (`TYPES_INTERFACE → Network profiles`) | Comma-separated libp2p multiaddrs; a set variable **replaces** the profile's list, it does not add to it |
| `LISTEN_ADDRS` | `operational` | `/ip4/0.0.0.0/tcp/0` | libp2p listen addresses |
| `WEB_SHELL_PATH` | `operational` | `""` | Path of the web client's `index.html`; empty means `GET /shell/:id` answers 404 (→ Link previews) |
| `MESH_ROLE` | `operational` | unset | `public` or `private`; unset, the node runs no mesh (`MESH_INTERFACE → NAT → "A node's role is its operator's setting"`). Independent of `NODE_ROLE` |
| `MESH_LISTEN` | `operational` | `""` | Comma-separated mesh listen multiaddrs, refused with a DNS component; a `public` node's must hold a `/webrtc-direct` address |
| `MESH_ANNOUNCE` | `operational` | `""` | Comma-separated multiaddrs a `public` node announces in place of its listen addresses, refused with a DNS component |
| `MESH_STUN` | `operational` | the IP of the first WebRTC-direct listen address, at `STUN_PORT` | A `public` node's STUN server, `<ip>:<port>` or `off`; refused on a `private` node (`MESH_INTERFACE → NAT`) |
| `MESH_STUN_SERVERS` | `operational` | `""` | A `private` node's ICE servers, comma-separated `stun:<ip>:<port>`; a hostname refused |
| `MESH_WSS` | `operational` | `""` | `<ip>:<port>` of a `public` node's opt-in secure WebSocket (`MESH_INTERFACE → The IP certificate`); requires `MESH_ACME_DIRECTORY` |
| `MESH_ACME_DIRECTORY` | `operational` | `""` | The ACME directory URL the IP certificate is obtained from |
| `MESH_ACME_CHALLENGE_PORT` | `operational` | `80` | The port the node answers the `http-01` challenge on — behind the operator's own server where that server holds port 80 |
| `FIPS_PUBLIC` | `operational` | `off` | `on` or `off`; `on` links the mesh node to the public FIPS mesh (`MESH_INTERFACE → FIPS → "A node peers with the public FIPS mesh when its operator turns it on"`); refused without `MESH_ROLE` |
| `FIPS_PUBLIC_PEERS` | `operational` | the built-in list (`MESH_INTERFACE → FIPS → "The built-in list is the public test nodes"`) | Comma-separated `<npub>@<host>[:<port>]`, the port `FIPS_UDP_DEFAULT_PORT` where none is named and a bracketed IPv6 host as `MESH_STUN` reads one; replaces the built-in list; at most `FIPS_PUBLIC_PEERS_MAX` entries; refused unless `FIPS_PUBLIC=on` |
| `FIPS_UDP_LISTEN` | `operational` | `""` | `<ip>:<port>` or `[<ip6>]:<port>` the node accepts public FIPS links on (`MESH_INTERFACE → FIPS → "A node may accept public links"`); unset, it links with no address it did not dial; refused unless `FIPS_PUBLIC=on` |
| `FIPS_IPV6` | `operational` | `off` | `on` or `off`; `on` makes the mesh node an IPv6 host at its mesh address (`MESH_INTERFACE → FIPS → "A node is an IPv6 host on the mesh when its operator turns it on"`); refused without `MESH_ROLE` and on any platform but Linux; refused where `MESH_LISTEN`, `MESH_STUN` or `FIPS_UDP_LISTEN` binds UDP port `FIPS_IPV6_WEBRTC_PORT` on any address, the message naming the setting and its value (`MESH_INTERFACE → FIPS → "The node listens for WebRTC-direct at its mesh address and announces it nowhere"`); apart from `FIPS_PUBLIC` |

**The key file is named for the store.** Nodes whose stores share a directory — a mesh of test nodes, `node-1.db`
beside `node-2.db` — hold a key each with no setting of their own, and a wipe that removes the store's files,
`dagsocial.db*`, leaves its key.

**The node names its key at start.** Its start line prints the node key's peer id and its 64-hex spelling, for an
operator to hand to whoever lists the node.

**The mesh state directory is named for the store**, as the key file is: `DB_PATH` with its extension replaced by
`.mesh` — `dagsocial.db` → `dagsocial.mesh` — holding the WebRTC-direct certificate's datastore, the ACME account and
certificate (`NET_INTERFACE → The mesh`), and the node's FIPS key, `fips.key` (`MESH_INTERFACE → FIPS → "A node's FIPS
key persists"`). A wipe that removes `dagsocial.db*` leaves it, and with it the addresses a
node list names.

**The node's mesh endpoint forwards to its own public listener**: `httpBase` answers `http://127.0.0.1:<port>`, the
port the public listener bound — `PORT`, or the one the system gave a `PORT` of 0 — read off the bound socket, never
`ADMIN_PORT`'s listener, and no setting names another (`MESH_INTERFACE → The node endpoint`). It answers `null` until
the listener has bound: `net` starts first, and a request over the mesh in that window is answered as a refused
upstream's is.

**A mesh node prints its identity line** once its addresses are announced and at every change of them: one JSON line,
`{ "notisId", "peerId", "multiaddrs", "localAddrs" }` — the addresses a node list carries and, for a private node, the
local WebRTC-direct addresses its operator hands over (`MESH_INTERFACE → Discovery → "A node added by hand"`).

> ⚠ **Every "at 60 seconds" duration annotation is nominal in the short run and exact in the long
> run.** The block time is an *emergent* property of the target and hashrate — there is no producer
> timer — and the ASERT schedule tracks it toward `orderingBlockIdealMs` with an absolute anchor, so
> the interval wanders within a halflife's response and never accumulates drift; a block-denominated
> duration is therefore right on average and approximate over any short window
> (`MINING_INTERFACE → Difficulty Schedule`).

---

## The packaged node — its user, its file modes, its tree and its runtime

**The packaged services run as root, unsandboxed, by choice.** `dagsocial-node.service` and
`dagsocial-faucet.service` carry no `User=`, `Group=` or sandbox directive, and the `.deb`'s postinst owns
`/var/lib/dagsocial` as root. The choice rests on how testnet is hosted: each host runs the node — one host the
faucet beside it — and nothing else, and holds no private data.

**File modes are the operator's.** The `.deb` ships `/etc/dagsocial/node.env` and `/etc/dagsocial/faucet.env` at
the build's default mode; it ships no `faucet.key`, and its postinst names 0600 for the one the operator copies in.
It ships no node key either: the node writes its own on first start, the one file it writes with a mode of its own
(`NET_INTERFACE → The node key`).
The reference miner unit, `packages/node/scripts/dagsocial-miner.service`, runs the `.deb`'s
`/opt/dagsocial/scripts/miner.mjs` and carries `NODE_URL`, `MINING_SECRET` and `MINER_KEY_PATH` as
`Environment=` lines for the operator to fill, each a placeholder — the unit names no one's key.
`gen-miner-key.mjs` writes the miner key with the process's default mode; the tarball's `run-miner.sh` and the
Windows installer's `launch-miner.cmd` pass the file it writes as `MINER_KEY_PATH`, so their miners consolidate
(`MINING_INTERFACE → Consolidation`).

**The packages carry the node as one bundle, beside the native modules it loads.** `scripts/bundle-node.mjs` builds
the one tree the `.deb`, the tarball and the Windows installer carry, from the workspace's built `dist/` directories
and its installed dependencies — the patched ones (`patches/`) as patched:

- `dist/node.js` — the node: its entry and every module it imports, as one ES module.
- `dist/miner-consolidate.js` — the consolidation `scripts/miner.mjs` loads with a key file, bundled the same way
  (`MINING_INTERFACE → Consolidation`).
- `dist/access-point.js` — the access-point tool (→ The access-point tool), bundled the same way.
- `dist/faucet.js` — the faucet, bundled the same way; in the `.deb` alone, the one package with a faucet unit.
- `scripts/miner.mjs` and `scripts/gen-miner-key.mjs`, as written; they import Node built-ins alone.
- `node_modules/` — the three native modules the bundles load and do not carry, `better-sqlite3`, `node-datachannel`
  and `cbor-extract`, each with the packages it loads, at the lockfile's versions and with the build platform's binary
  alone; `cbor-extract` keeps one package per platform, which holds that platform's glibc and musl builds.
- `package.json`, which names the tree's `.js` files ES modules; the repository's `LICENSE`; and
  `THIRD-PARTY-LICENSES`.

Nothing else rides: no member's `src` or tests, no contract, no source map or declaration file, no other platform's
binary. The web client ships as its own zip (→ The node serves no client); the mesh suite, the mesh stage and the
light client's command line run from a checkout.

**A bundle imports nothing the tree does not carry.** The build refuses a bundle that imports any module but a Node
built-in and the three native modules or that takes a file from outside the repository, and a tree that lacks a
package one of the three loads or that loads one from outside the tree.

**The tree carries the licence of everything it carries.** `THIRD-PARTY-LICENSES` holds, for each package a bundle
includes, its name, its version and its licence files — or, where it ships none, the licence its `package.json` names
— and after the packages, once each, the standard text of every licence those `package.json`s name, from the copies
under `scripts/licenses/`; a name with no copy there fails the build. A native module keeps its own licence file in
its directory.

**A package build runs the node it built.** Each build starts the tree's `dist/node.js` once, on devnet with a fresh
store and no seeds — under the build host's Node, the Windows build under the `node.exe` it carries — and fails
unless the node answers `GET /blocks/current`.

**The `.deb` and the tarball run the system's Node; the Windows installer carries its own.** The `.deb` depends on
`nodejs (>= 24)`, `socat`, `iproute2`, `systemd` — its postinst runs `systemctl` and it ships units alone — and the C and
C++ runtime libraries its native modules link, at the versions `dpkg-shlibdeps` reads from them when the package is
built; it suggests `iw`, `network-manager`, `dnsmasq-base` and `nftables`, the access-point tool's (→ The access-point
tool), which apt leaves out unless asked — a recommendation apt would install by default, putting NetworkManager on
every server. It installs with `apt install ./dagsocial-node_<version>_<arch>.deb`, which installs what it depends on;
`dpkg -i` leaves it unconfigured where any is missing. Node 24 comes from NodeSource's repository, Debian's own `nodejs`
being older. The tarball's `run.sh` and `run-miner.sh` run the `node` on the `PATH`, and stop with one line
naming its version where it is older than 24. The Windows installer carries `node.exe`:
`scripts/windows/build-bundle.ps1` downloads the build host's Node version from `https://nodejs.org/dist/` over HTTPS
and checks no checksum — the official source is trusted as served.

**The IPv6 host runs `socat` and `ip`, and needs `CAP_NET_ADMIN`.** `FIPS_IPV6=on` (`MESH_INTERFACE → FIPS → "A node is
an IPv6 host on the mesh when its operator turns it on"`) has the node make a TUN device with iproute2's `ip` and run
`socat` on it under util-linux's `setpriv`, which Debian marks Essential (MESH_INTERFACE → FIPS → "A TUN device `socat`
holds carries the packets"); the root unit holds the capability (→ "The packaged services run as root, unsandboxed, by
choice"). The packets the mesh delivers reach the kernel through `notis0`, where the host's firewall judges them as any
input: a firewall that drops input by default admits UDP `FIPS_IPV6_WEBRTC_PORT` in on `notis0`, and the `.deb`'s
`node.env` says so beside `FIPS_IPV6`. The tarball names neither `socat` nor `ip` — its node, with the setting on and no `socat`, runs
without the IPv6 host (`MESH_INTERFACE → FIPS → "A failed IPv6 host never stops the node"`) — and the Windows installer
carries neither, the setting refused there.

**The Linux packages are built for x64 and for arm64, each on a machine of its own architecture.** The release workflow,
`.github/workflows/release.yml`, builds the tarball and the `.deb` once on an x64 Linux runner and once on an arm64 one;
each package carries its build machine's native binaries and starts its node there (→ "A package build runs the node it
built"). Each file names its architecture — the tarball by Node's name, `notis-node-<version>-linux-<x64|arm64>.tar.gz`,
the `.deb` by Debian's, `dagsocial-node_<version>_<amd64|arm64>.deb`, which its control file's `Architecture` field
carries. The web zip and the extension zips are built once, on the x64 runner; the Windows installer is built for x64
alone.

---

## The access-point tool — a box's Wi-Fi network that carries the mesh and nothing else

**The tool is opt-in.** The `.deb` installs `/usr/bin/dagsocial-access-point`, which runs `dist/access-point.js` on the
system's Node; the package's install and upgrade never run it, so a box that never runs it is unchanged by the package.
It runs as root alone — any other user is refused — with three commands: `setup`, `status` and `remove`. Each step it
takes is one an operator can take by hand, and the documentation names each.

**`setup` turns a box into an access point, in order**, printing each step as it takes it:

1. **The node's mesh role.** A node with no `MESH_ROLE` becomes `private`; a `private` node keeps its role and its
   `MESH_LISTEN`, the access point's WebRTC-direct address added where the list names none the access point reaches —
   on the first UDP port from 9733 up that no listen in the list uses, of any transport, and that is not
   `FIPS_IPV6_WEBRTC_PORT` (MESH_INTERFACE → FIPS → "The node listens for WebRTC-direct at its mesh address and
   announces it nowhere"); a `public` node is refused, saying why — a public node lists no local addresses (→ Configuration → "A mesh node
   prints its identity line").
2. **The radio.** `iw` must list a client link and an access point in one interface combination; a radio that does
   not is refused, saying so.
3. **The channel.** With an uplink, the access point runs on the uplink's channel — one radio offers one channel to
   both. On a channel flagged for radar detection, where no access point starts, the uplink's profile is moved to the
   2.4 GHz band where its network offers one there, and `setup` stops, saying why, where it does not. With no uplink,
   the tool picks a 2.4 GHz channel no radar flag holds.
4. **The interface.** `uap0` is made from the uplink's interface at every boot, before NetworkManager starts.
5. **The network.** A NetworkManager profile, `dagsocial-ap`, runs the access point on `uap0` at `10.78.79.1/24` —
   the address every box answers at (`MESH_INTERFACE → Discovery → "A node the access point answers"`), outside the
   ranges tools and hotspots take by default; where the uplink's own network overlaps `10.78.79.0/24`, `setup` stops
   before its first change, saying why — connecting at boot: named `Notis` and open, unless the operator gives `--name` or `--password` (WPA2). NetworkManager
   registers an interface it did not make on its own time — it lists `uap0` before it can activate it — so `setup` brings
   the profile up once `uap0` is out of `unavailable`, waiting `20` s at most, and takes the profile NetworkManager
   brought up by itself as up.
6. **Addresses, and no names.** A dnsmasq instance of the tool's own, bound to `uap0` alone — never the box's
   loopback, which dnsmasq takes by itself unless told not to — hands out addresses — naming the box as the router and
   the DNS server — and answers **every name at once with a refusal**: a client reaches the box by its address alone,
   and a device's own lookups fail at once instead of waiting out a resolver. NetworkManager's `ipv4.method shared` is never used: it forwards to the internet.
7. **Nothing past the box.** `ip_forward` is left as it is, and with it off the box forwards nothing: the kernel
   answers a packet for any other address as unreachable, so a device on the access point learns within seconds that
   nothing beyond it answers — a TCP dial past the box fails in under 2 s. One nftables table, `inet dagsocial_ap`,
   holds the rest: from `uap0` the box accepts DHCP, DNS, TCP 80 addressed to `10.78.79.1` — redirected to the node's
   `PORT`; port 80 at any other address is never redirected — and the node's WebRTC-direct UDP port, and rejects the
   rest; and it rejects every packet forwarded from `uap0` with an ICMP unreachable, should anything turn forwarding
   on.

   **The box routes no IP; its node carries FIPS.** A device on the access point reaches every Notis node over FIPS
   through the box's node, and any node on the public FIPS mesh once the mesh peers with it (`MESH_INTERFACE → FIPS →
   "A node peers with the public FIPS mesh when its operator turns it on"`) — the internet only through someone else's
   FIPS exit node, never through the box, which is no exit.
8. **The node restarts** on its new `node.env`.

**The tool's record.** Every change `setup` makes — the uplink profile's band as it was, `node.env` as it was, each file
written, each unit enabled, the profile added — is written to `/etc/dagsocial/access-point/record.json` as it is
made, so a `setup` that stopped half way is undone as far as it went. A `setup` on a box already set up changes
nothing, and one on a box whose record holds a `setup` that stopped half way refuses, saying to run `remove` first. **`remove` undoes what the record holds, in reverse, and nothing else**, warning first that stopping the
access point drops the uplink for a few seconds on a radio that carries both. **The uplink's profile is set back through
NetworkManager**, its settings as they were: where netplan writes the profile, NetworkManager rewrites the profile's
netplan file on any change and adds its own bookkeeping to it — a timestamp — so the file's settings return and its
bytes do not; the tool writes no file NetworkManager owns. **`status` reads each step back.** The
tool's files live outside the package's tree, and `node.env` is the package's conffile, so an upgrade keeps them.

---

## Net Integration

The node creates a `NetNode` from `@dagsocial/net` during startup and registers
Stage 2 handlers for inbound gossip messages. Startup order:

```
1. initDb()
2. Create NetNode with config + validators
3. Register Stage 2 handlers (onOrderingBlock, onTx)
4. Register sync handlers (setPipeline, setChainView, setHeadersHandler, setHeaderProvider, setChainHeightProvider, setBlockIdProvider, setHeightByBlockIdProvider) BEFORE net.start()
5. await net.start()          // connect to bootstrap, subscribe to topics — a throw stops the node
6. startHttpServer()          // begin accepting API requests
7. startBlockCreator()         // begin producing ordering blocks
```

Net starts before HTTP — the network layer is ready before the API accepts
requests. If bootstrap peers are unreachable, the node still starts (gossip
will connect as peers become available). **A `net.start()` that throws stops the node**: the error is logged
and the process exits non-zero, before the HTTP server listens or the block creator starts — an address libp2p
cannot listen on, a configuration it refuses. A node is a peer of a network, and one without networking would
serve reads that never move and, as a miner, hold its window shut, since the window rises only through net's sync
(`MINING_INTERFACE → The window gate`). Sync handlers are registered
before `net.start()`: until `setChainView` is called the scheduler asks no peer anything, and a serve arm with no
provider answers zero bytes (NET_INTERFACE → Sync Handler Registration).

> ⚠ **AHEAD OF CODE (2026-11-29).** The SIGTERM and SIGINT handlers start `net.stop()` and exit before it resolves: the lead below leads `packages/node/src/index.ts` (AU1, the mesh listener's port).

**The node stops its networking before it exits.** On SIGTERM or SIGINT the node stops its block creator and both HTTP
listeners, waits for `net.stop()` to settle — however long it takes, the service manager's stop timeout the one bound
(systemd's `TimeoutStopSec`, 90 s unless set) — then closes the store and exits 0; a `net.stop()` that rejects is logged
and the exit follows, and a close that throws is logged and the node exits 1 — the exit follows whatever the teardown
does. A teardown cut short leaves behind what net made outside the process — the IPv6 host's TUN device (MESH_INTERFACE
→ FIPS → "A TUN device `socat` holds carries the packets"). A second signal while it waits exits at once, non-zero.

Route handlers call `net.broadcastTx()` — and the block creator
`net.broadcastOrderingBlock()` — after local processing to propagate new objects
to peers. Broadcast calls are fire-and-forget — failures are logged but do
not fail the API request.

### Relay handlers (mempool-based)

- **`onTx(tx, content, fromPeerId)`**: asks the pool for the transaction's id first — a held one answers `false` and
  logs nothing (→ Service Layer Architecture → "A transaction the pool already holds is answered as held") — then
  validates (read-only, `validateTx`) against the pending view, as the routes do (MEMPOOL_INTERFACE →
  getBoxWithPending → "A relayed transaction is judged against the pending view, as a submitted one is"), so a child
  whose parent this node pools is admitted and relayed on → inserts into mempool via `admitTx`, whose correctness gates
  refuse as every route's do; for a post transaction the packet's body — already verified against
  `tx.post.contentHash` by net's topic validator — is stored as the pending row in the same store transaction as the
  admission (Post transactions → the packet is the unit), and `emitPostReceived(postId, fromPeerId, via: 'packet')` fires. **It
  answers whether it admitted the transaction**, and net forwards it then and only then
  (NET_INTERFACE → Forwarding Rule): every refusal — the rules', a full pool, an input a pending entry spends, a policy
  refusal — answers `false` and penalises nobody (NET_INTERFACE → Stage 2 → "A Stage 2 refusal records nothing").
  **A pooled spender's conflict is the pool's refusal**: the pending view throws `PendingSpendConflictError` where
  `validateTx` reads an input a pooled entry spends (MEMPOOL_INTERFACE → getBoxWithPending), and the handler answers it
  as it answers the conflict gate's — one line, `false` — never as a throw out of the handler. **A relayed
  transaction refused for a missing input is counted, not logged**: `validateTx`'s *Input box not found or already
  spent* — the answer to a copy of a transaction a block already carried, and to a child whose parent this node does
  not pool — answers `false`, writes no line, and adds one to `relayed_txs_input_missing_total` (→ Admin Listener).
  Every other refusal but the held one logs one line naming its reason. **Its
  `validateTx` answers each required signature from net's Stage 1**, which verified every entry of the map over the
  transaction's id (NET_INTERFACE → Stage 1 → "A transaction's signatures are checked at Stage 1"): a required signer's
  check is `true` exactly when the signature is the map's own entry for that key and the message is the transaction's id
  (CONSENSUS_INTERFACE → The overlay).
- **`onOrderingBlock(block, fromPeerId)`**: Stage 1 (net) → the pipeline's intake, `fromPeerId` the
  relayer (Fork choice decides on verified headers → "One intake, one at a time"): the block's header is
  admitted — already held → no-op; **marked refused (→ Refused headers) → refused, nothing applied**; a
  parent the tree lacks → the block waits and the relayer is asked for headers — and the block is bound
  and staged when its header is on the best chain, or its parent is the applied tip (Fork choice decides
  on verified headers → "A block in hand extends the applied tip"); extension then applies it through
  `applyOrderingBlockVerdict` → confirms posts → the pool follows the block
  (`MEMPOOL_INTERFACE → What takes an entry out of the pool`); **a
  `'consensus'` refusal marks the header** in `refused_headers`, after the rollback and in its own
  write, and an `'unbound'`, `'acceptance'` or `'local'` refusal marks nothing (→ "The funnel answers
  with a class"). The pull path enters the **same** intake through net's `setPipeline` (Sync handlers),
  and a switch applies through `reorg` inside it. The authoritative consensus checks — including
  **validator-signature verification** — are enforced *inside* `applyOrderingBlock` (see
  "Ordering block apply-time authorization" below), so every path ends at the same gate. Both
  registrations — this one and `setPipeline`'s — hand the intake's `CorruptChainStateError` to
  `failStopIfCorruptChain`: the apply funnel re-throws it, and the registration is its outer frame
  ("What the funnel's totality catch is FOR").

### Ordering block apply-time authorization

`applyOrderingBlock` is the single funnel every apply path — gossip receipt,
pull-sync, and reorg — passes through, so consensus authorization is enforced
there rather than at any one entry point.

**Structure validation in the apply funnel.** Before any field of the block is
read, `applyOrderingBlock` rejects the block unless
`verifyOrderingBlockStructure(block)` (from `@dagsocial/validation`) returns
valid. Previously this ran *only* in the gossip topic validator
(`net/src/gossip.ts`), so the pull-sync path — which decodes wire bytes and
calls the apply handler directly — reached consensus code with fields of
arbitrary type.
Enforcing it in the funnel makes the guarantee path-independent, as the PoW
target, coinbase maturity and the validator signature are (→ Ordering block
apply-time authorization).

> ✅ **RESOLVED — verified 2026-08-10. Closed by Phase 3b's positional codecs, at all three
> layers this marker names.** Everything below the next two paragraphs is kept as the record of a
> real, measured defect and reads in the past tense.
>
> **Why it cannot recur.** `decodeStruct` (`types/src/codec.ts:578-624`) runs a four-part boundary
> check on every struct: schema projection — unknown keys are unrepresentable, a positional layout
> has no names to carry them; `isExhausted`, so trailing bytes reject rather than pad; and a
> **re-encode and byte-compare** against the input. Two distinct byte strings therefore cannot
> decode to one block — whichever is not its own canonical encoding dies at step 3. The measured
> artifact, 891 bytes against 932 both hashing to `161602de…`, is unreachable by construction.
>
> **All three named layers, re-verified 2026-08-11.** *Inbound:* every path decodes —
> `decodeOrderingBlock` in `net/src/gossip.ts` (both the topic validator and the `deliver` arm)
> and the framed sync path. *Persist:* `node/src/store/ordering.ts` re-encodes from the decoded
> value into three BLOBs — peer bytes are never stored. *Re-propagate:* `net/src/gossip.ts`
> re-encodes through `encodeOrderingBlock`. **Phase 9 retired the `AHEAD OF CODE` marker below**;
> its two factual corrections are kept there.
>
> ⚠ **One pin in this list had rotted:** `net/src/sync-codec.ts:358` now lands on a closing brace.
> The sync arms are `lpItemsCodec('legacyBlocksResponse', …)` and `('legacyHeadersResponse', …)`.
> Symbols replace the numbers throughout this paragraph.
>
> ---
>
> **The record — this was VIOLATED, measured end-to-end on the production inbound path
> 2026-08-08, not theorised. The ordering block had no closed key set at any layer, and unknown
> keys were PERSISTED and RE-PROPAGATED.** No `⚠`: it is closed by the `RESOLVED` above, and a
> `⚠` here would read as open work in the middle of a resolution note.
>
> An ordering block carrying arbitrary extra keys (`stumpIds`, `attackerJunk`)
> survives `decodeOrderingBlock`; `verifyOrderingBlockStructure` **accepts** it,
> because it checks the presence and type of *known* fields and never asks
> whether unknown ones exist; and `blockHash` is **byte-identical** to the clean
> block —
> `161602de2304b514a9e3cbc71bb1ce0a604d95c2f26f090def94d085f6a500a3` — while
> the encodings differ, 891 bytes against 932. **Two distinct CBOR byte strings
> carrying one block hash.**
>
> The mechanism: all six codecs in `types/src/serialization.ts` are bare
> `cbor-x` `encode`/`decode` plus a cast — no schema, no key filter — so
> `header`, `subBlockTree`, `utxoTxTree`, `post`, `stump` and `subBlock` all
> round-trip keys they do not declare. `blockHash` covers the **header alone**,
> so body junk rides free beneath the committed Merkle roots. (Header-level junk
> *does* change the hash, and therefore fails PoW and signature checks — the gap
> is the body.)
>
> **It is not confined to transit.** `createOrderingBlock` (then at
> `node/src/store/ordering.ts:45`) re-encodes from the *parsed struct*, so
> retained junk is written into `subblock_tree_cbor` — a column the table then
> carried — on disk and re-propagated when the block is served. Two honest
> nodes can therefore hold byte-different blobs for the same block at the same
> height, with no way to tell which is canonical, and an attacker can inflate
> stored bytes with payload that validates.
>
> **This is exactly the property the tx envelope gate closed one layer up** —
> see "Transaction envelope shape": the key set is closed *because*
> `computeTxId` hashes only known fields, making an extra key free malleability.
> The block layer has no equivalent gate.
>
> **Scope when fixed: a validation TIGHTENING, not a format break.** Honest
> bytes do not move — no id derivation, no Merkle preimage, no CBOR shape
> changes — so this lands independently and cheaply, exactly as the envelope
> gate did, and does **not** need to ride the P2-C format-break bundle. It gets
> expensive only once a second node exists.
>
> The lineage already solved this and the research is on record (see "Output
> shape — the closed per-boxType schema"): **the serializer is the validator** —
> closed positional formats, no maps anywhere, parse-time strictness, and
> serializer-enforced rules explicitly non-soft-forkable. CBOR maps are open by
> default, which is why this class keeps recurring here and cannot recur there.

> ✅ **RESOLVED — the resolution of the marker above has SHIPPED. Verified 2026-08-11.** This read
> `AHEAD OF CODE` until Phase 9; the positional bundle is merged, so the codecs **are** positional
> (see TYPES_INTERFACE → Serialization) rather than becoming so. It takes the lineage's answer
> literally: closed formats, no maps, parse-time strictness.
>
> **The two corrections below are the point of this note and are kept.** They are factual
> findings about the defect, not predictions, and they outlive the migration that closed it. Both
> measured 2026-08-09:
>
> 1. **Its header claim is wrong.** "Header-level junk *does* change the hash, and therefore fails
>    PoW and signature checks" holds only for tampering in transit. A malicious validator mines and
>    signs *with* the junk present — `computePowHash` spreads the header, so unknown keys survive
>    into the preimage. Measured: header junk moves the hash and the block is still accepted. It is
>    unbounded header bloat, not malleability.
> 2. **It understates the reach.** Junk *inside* a Merkle-committed `subBlockEntry` also rides free,
>    because the `subBlockRoot` leaf preimage is a three-field projection
>    (`{postId, parentRefs, author}`), so committing the entry does not commit the entry object.

**`subBlockRefs` is deleted from the block — done in Phase 3b, verified 2026-08-11 — and the
structure it rode is gone whole.** `OrderingBlock` in `types/src/block.ts` carries `header`,
`utxoTxTree` and `validatorSignature`; the JSON routes derive `postIds` from the block's
post-bearing transactions (`postIdsOf`).

> ⚠ **This sentence read "(AHEAD OF CODE)" in a parenthetical rather than a marker**, so a sweep
> keyed on the `> ⚠ **NAME**` shape could not see it — the second such hiding place found in
> Phase 9, after a table cell in `ARCHITECTURE.md`. It was the only remaining one in `contracts/`.

It was never covered by any
commitment — `computeSubBlockRoot` builds leaves from `subBlockEntries` and `pruneEntries` only —
and the verifier checked its *length* against `subBlockEntries` and nothing else. Measured: a block
whose refs name entirely different post ids is accepted with an unchanged `subBlockRoot` and an
unchanged `blockHash`, and its element types were never checked at all.

That mattered because the field drove state mutation on two paths:

- `removeSubBlockEntries(...)` → `DELETE FROM mempool WHERE entry_type = 'subblock' AND subblock_id
  IN (…)`, unguarded, committing with the accepted block — a mempool-eviction primitive that drops
  unconfirmed sub-blocks network-wide without confirming them.
- the journal's `confirmedPostIds`, replayed on reorg as `unconfirmPost(id)`.

The defect was an **asymmetry**: apply confirmed from the committed entry list while rollback
un-confirmed from `subBlockRefs` (uncommitted) — the inverse keyed on a different list than the
forward operation. Both directions now key on one list: the block's post ids, derived from its
post-bearing transactions (`postIdsOf`) — recorded at apply (`recordConfirmedPosts`) and
replayed on reorg as `unconfirmPost(id)`.

**Embedded transactions: a mismatch rejects the block** (register row C4).

> **The proof obligation.** The block's tx loop must **prove** that every declared `utxoTxId` is the
> id of the bytes carried beside it. An arm that cannot complete that proof rejects the block. This
> is stated as a property, not as a list of arms, because the list has already gone short once: the
> spec enumerated three arms the day after a fourth landed. A guard added to this loop later inherits
> the verdict without needing a ruling of its own.

The arms as of 2026-08-10 — missing CBOR, decode failure, envelope failure, **out-of-domain output**
(the D6 check below, which is an arm of this loop and not a separate rule), and
`computeTxId(tx) !== txId` — therefore no longer `continue`. Skipping is not an option: the root
commits the id and the bytes side by side (`TYPES_INTERFACE → Ordering block`), and an id leaf that
is not the id of the bytes beside it is **a transaction the block claims and does not carry** —
which a Merkle path over that leaf would prove.

The envelope arm reaches the same verdict by the obligation rather than by a separate argument: it
runs before `computeTxId`, so a failure there means the proof was never attempted. Folding it in
costs no liveness, and that is measured rather than reasoned — 2026-08-10, 13 envelope-valid
transactions covering all six box types, **all nine `FieldType` values then defined** (`u64` at `0n` and above
2⁵³, `bytes32`, `bytes0or32` at length 0, `hex32`, `heightOrTransfer` at `-1`, `uint`, `u32`,
multibyte `string`, explicit `false`) and empty `signatures`/`inputs`/`outputs`, round-tripped
`encodeTx` → `decodeTx` under cbor-x 1.6.4 with
`computeTxId`, own-key set, prototypes and `instanceof Uint8Array` all unchanged. **The blind spot:
that measurement covers the honest path only**, and it assumes a producer's bytes come from
`encodeTx` — established by grepping the `utxo_tx_cbor` column (its name then; `utxo_tx_bytes` today) rather than the function name, which
has exactly one INSERT writer. Bytes an attacker crafts are what the arm is for.

**A body is not swappable under an unchanged header.** `utxoTxRoot` commits every id and every
transaction's bytes, so a body altered after its producer hashed it has another root and is refused
as not its header's before this loop reads it (`VALIDATION_INTERFACE → verifyUtxoTxRoot`). What
reaches the loop is the body the producer committed, and an arm's rejection is a verdict on the
block as produced.

**Input liveness is covered by the ordering rule, not left open.** A transaction whose input does not
resolve — in the confirmed set or to an earlier transaction of the block — rejects the block, the same
verdict a byte mismatch reaches (→ Block finalization → "The body is in dependency order, and that is
a consensus rule"). Every node walks the same body once, in committed order, from the same prior
state, so every node reaches the same verdict. If input liveness ever stops being decidable from
local state alone, this is what has to be re-derived.

> ⚠ **Rejection is of BYTES, not of the block hash — for every byte the hash does not fix.** A block
> as it is delivered is a header, a body and a signature. The header's hash commits one body
> (`TYPES_INTERFACE → Ordering block`) and says nothing of which body, or which `validatorSignature`,
> arrived beside it. A node that refuses a delivered block because its body is not its header's
> (`VALIDATION_INTERFACE → verifyUtxoTxRoot`), because its shape is not a block's, or because its
> signature does not verify MUST remain willing to accept the header's own block under the same hash
> from another peer: it writes nothing keyed on the hash. Caching "block `abc…` is invalid" for such
> a refusal would hand an attacker who races the honest producer a permanent per-height censorship
> primitive against that node.
>
> **One record is keyed on a block hash, and it is written only for a block that is its header's** —
> the pipeline's mark (→ Refused headers), behind the binding's three checks (→ Fork choice decides on
> verified headers → "A served block is bound to its header before it is kept"). The funnel itself keeps
> no verdict by hash: it has **two** call sites — the pipeline's extension (gossiped, pulled and mined
> blocks alike) and `reorg`, which reads the classified verdict and throws on it — and neither memoizes.
> Net's bans are keyed on peer id or address, and the scheduler asks for blocks by the ids the pipeline
> names: a refused block is never staged or stored, so its id stays wanted and is asked for again. The rule carries a **regression test**: a
> body that is not its header's is refused under hash `H`, and the header's own body under that same
> `H` then applies.

**The output domain check.** `computeTxId` runs in that same loop behind `checkTxEnvelope` only, and
`checkTxEnvelope` deliberately does not type output entries, so an out-of-domain output field reaches
a throwing writer (TYPES_INTERFACE → Totality, the one stated exception). This call site MUST
therefore establish the output domain before hashing, so a bad value produces a stated rejection
rather than an exception absorbed by the funnel's totality handler.

**It does that by calling `checkOutputShape`, not by growing a second check.** That schema already
pins exactly the domains consensus accepts — `u64` as a bigint in `[0, BOX_VALUE_BOUND)`
(TYPES_INTERFACE → "Box value domain": narrower than the writer's `[0, 2⁶⁴)`, because the store is
signed), `uint`/`u32` as safe non-negative integers excluding `-0` — and it is already total on
any JS value. A narrower check written for this call site would be a second spelling of one schema,
which is the fork surface this contract rejects everywhere else. **The obligation is the whole
schema, not the `bigint` alone**: the spec names the `value` field because that is where it was
found, and any 64-hex field written by `writeHexNOrThrow` reaches a throwing writer by the
identical route.

⚠ **The example this paragraph used to give — `post_lock.targetPostId` — no longer exists.** The
field was deleted when post ids became provenance-derived, because a lock naming an id derived
from its own creating transaction is unbuildable (→ `TYPES_INTERFACE` → PostLockBox). **The
obligation is unchanged and is not weakened by losing its illustration**; `post.parentRefs`
reaches the same writer by the same route and is the live instance.

**Apply funnel: validation and mutation phases.** Block application is three
phases, and the middle one is `@dagsocial/consensus`'s `applyBlock`
(`CONSENSUS_INTERFACE → Applying a block`) — the state transition as one
function, run without the header being final. That is what lets the block
creator compute a post-block `stateRoot` through this same code instead of a
parallel implementation. The split is structural, not a mode flag: there
is no "skip the checks" parameter on the apply path.

| Phase | Contents | Runs in speculative computation? |
|-------|----------|----------------------------------|
| **Validation** | chain-link, interlink root, genesis pin, header timestamps, protocol version, PoW target + PoW, validator signature, the body's root (`VALIDATION_INTERFACE → verifyUtxoTxRoot`), block storage | No — the header does not exist yet |
| **Mutation** | `applyBlock` over the block's tree view (→ AVL+ State Root, "The rules read the tree, and nothing else"): post confirmation, topology, the body's signatures as one batch, the embedded transactions, the withdrawals, the settlement, the grants, the like counters, the membership pass, the decay clocks — answering the block's effects or a reason | Yes — the same call, over the same view, at the candidate's height |
| **Commit** | the block's cost checked, `treeWritesOf`'s writes performed + `stateRoot` verification, then the effects written to the store, the journal built from them and persisted, the prover checkpointed — its proof `adProofsRoot`'s check — and the proof stored | No — the speculative run checks the cost, performs the writes, reads the digest and the proof's and restores the prover's root; it writes nothing to the store |

**No effect is written before the block's verdict is known.** The mutation phase
reads the tree and writes nothing, the `stateRoot` is compared before any
effect is persisted, and the writes that follow are the effects in their order
(→ Block Journal). A body-level rejection (embedded-tx
re-validation, the withdrawal phase's binds, the settlement) answers the same
reason on both paths. Any check that depends on the finalized header belongs in
the validation phase.

**What follows the commit is the commit's.** Once the funnel's transaction has committed, and was not
nested in a reorg's, the funnel voids the template (→ Triggers), moves net's relay gate (→ Post
transactions → "The set moves after a commit, never inside a transaction"), emits `post_indexed` for
each post the block first stored, in body order (`JOURNAL_EVENTS → post_indexed`), logs the block as
applied, rebuilds the template, and reports the tip (→ Admin Listener; `NET_INTERFACE → API`). Nested,
it does none of these: its applied verdict names the posts, and once the reorg's transaction commits,
`reorg` voids the template, re-seeds the relay gate, then for each block it applied, in order, emits
`post_indexed` for the posts that verdict named, logs the block as applied and registers its
placeholders with the body puller (→ Store Interface → Posts DAG, "Backfill after sync"), then
reports the tip and rebuilds the template. **A block the funnel refuses, of any class, and a reorg that
rolls back leave every one of these as it stood** — no event, no line logging a block as applied, no
placeholder whose row rolled back, and the template not voided. The kept root is the one record made
per applied block, nested or not, and a reorg that rolls back restores the ring (→ "A proof at an
older height restores a kept root").

**The funnel is total.** `applyOrderingBlock` MUST NOT propagate an exception
for any input. A block that causes an unexpected throw is a block the node
rejects: the surrounding transaction rolls back, the AVL prover is restored
to its pre-block digest (the funnel
snapshots the digest before the body runs — SQLite rollback does not reach
the prover's in-memory state), and the function returns `false`, exactly as
for an explicit rejection, with the error logged server-side. This is the
ARCHITECTURE invariant "no method panics on untrusted input" applied at the
consensus boundary, and it is load-bearing rather than
defensive: the gossip callback is `async` and its promise is discarded by the
net layer, so a propagated throw becomes an unhandled rejection, which the
process survives
("An unhandled rejection is logged, and the node keeps running", below)
with the prover's in-memory state wherever the throw left it —
SQLite's rollback does not reach it — and every later block judged against
that state. Structure validation closes the known instance; totality bounds
every future one.

**An unhandled rejection is logged, and the node keeps running.** One process-level handler
receives every promise rejection nothing else handled. A `CorruptChainStateError` — any subclass — is
fail-stop there as at every boundary ("What the funnel's totality catch is FOR"); any other reason is
logged with its stack and the process runs on. An uncaught synchronous exception has no handler:
Node's default stands and the process exits. The handler is a backstop and not a boundary — a path
that can reject is handled where it is launched, as the pipeline's intake owns each item's
promise (Fork choice decides on verified headers → "The intake owns what it runs") — so a rejection that reaches it is a defect of the path it
came from.

**The funnel answers with a class.** `applyOrderingBlockVerdict(block)` is the funnel's body: it
answers `{ applied: true, indexed }` or `{ applied: false, class }`. `indexed` is the posts the block
first stored, in body order, each `{ postId, parentRefCount }` — emitted by the funnel itself when its
transaction was the outermost, and by `reorg` once its own commits when it was nested (→ "What follows
the commit is the commit's"). `class` is one of `'unbound'` (the block is not its header's:
`verifyOrderingBlockStructure`, `verifyValidatorSignature` or `verifyUtxoTxRoot` refused it, and no
verdict on the bytes the header's hash commits was reached), `'consensus'` (every other explicit
rejection — a check of the header alone, or a rule over a body its root has bound),
`'acceptance'` (the future bound — `MINING_INTERFACE → Header timestamp rules`) or `'local'` (the
catch above, with the error's text). `applyOrderingBlock(block)` is its boolean
projection, `verdict.applied`, for a caller that needs only whether a block applied; the pipeline
reads the class — at extension, and through `reorg` inside a switch — and marks a header on
`'consensus'` alone (→ Fork choice decides on verified headers → "A body-stage refusal marks the
header"). Both entries are total, and the `CorruptChainStateError` re-throw is the one exception of both.

**Validator signature.** Before applying any state, the block is rejected
unless `verifyValidatorSignature(block.header, block.validatorSignature)` (from
`@dagsocial/validation`) returns `true`. This binds block-production attribution
(coinbase-output ownership, genesis credit distribution) to the holder of
`validatorId`'s private key: solving the PoW no longer lets a producer forge a
block under another validator's identity. The check is pure and deterministic —
it recomputes `blockHash(block.header)` and verifies the raw Ed25519 signature
against `block.header.validatorId` — so every node reaches the same verdict. It
sits alongside the scheduled PoW-target, timestamp and coinbase-maturity checks
already enforced in this funnel, and precedes any mutation so a bad-signature
block rolls back to a no-op.

**Interlink root.** The block is rejected unless `header.interlinkRoot ===
interlinkRoot(updateInterlinks(I(parent), parentHash, level(parent, anchorBits)))` — `I(parent)` from
the store's `interlinks` column (Store Interface → Ordering blocks), `parentHash` the recomputed
`blockHash` of the stored parent header (the corrupt-header tripwire, not the column read),
`level(parent, anchorBits)` from `@dagsocial/validation` measured against the profile's anchor target
(`VALIDATION_INTERFACE → level`) — a parent with no level leaves the vector unchanged; at height 1 the
expected vector is `[]`. Pure and deterministic, so every node
reaches the same verdict, and the vector it verified is what `createOrderingBlock` stores. The same
rule runs over a peer's segment in `verifyHeaderChain` before fork choice scores it (`TYPES_INTERFACE`
→ Interlink vector).

**Genesis pin.** When the profile's `genesisId` is non-empty, the height-1 chain-link also requires
`blockHash(header) === genesisId` — a block 1 that builds on `GENESIS_PREV_BLOCK_HASH` but is not the
pinned one is rejected like any chain-link failure. An empty `genesisId` (devnet always; mainnet until
its block 1 exists — testnet's is pinned, `TYPES_INTERFACE → Network profiles`) leaves the height-1 check
as the sentinel compare alone
(`TYPES_INTERFACE` → Network profiles).

**Post authorship + withdrawal authorship.** A post transaction carries the
**whole post** in `utxoTxs` plus the author's signature over the `TxId`, so
authorship is verified, not claimed (`TYPES_INTERFACE` → "Withdrawal authorship is checkable without DAG content,
through the body itself");
there is no separate authorship entry for a producer to fill or a node to
cross-check. Enforcement has two legs, both inside the `applyOrderingBlock`
funnel:

1. **Topology recording (confirm-time).** Topology rows are written from the
   block's verified post transactions: `insertBlockTopology(postId, parentRefs,
   author, height)` with `author` the creating transaction's signer and
   `parentRefs` the signed transaction's own. The recorded author (→ Block Topology) is the
   consensus authority for withdrawal authorization, never `dag_posts.author`.
2. **Withdrawal authorship binding (transaction-time).** The withdrawal transition arm REJECTS the
   transaction unless `getTopologyAuthor(postWithdraw.postId)` returns a non-null author equal
   to `inputKarma.owner`, so a block carrying it is rejected with it. The lookup reads only consensus-recorded data, so the
   verdict is identical on every node — including one that synced from
   ordering blocks alone and holds no DAG content. A post no applied block has
   confirmed has no topology author and is therefore not withdrawable. ⛔ **The payload carries no `authorId`
   and no signature of its own** — the transaction's signature over `txId` covers it and the
   karma input's owner is the author, so there is one authority and nothing to reconcile.

### Sync handlers (pull-path)

- **`setPipeline(intake)`**: the pipeline's intake, net's way in for every `Headers` page and `Blocks` answer
  (NET_INTERFACE → Sync Handler Registration; Fork choice decides on verified headers → "One intake, one at a
  time") — the same intake gossip uses (Relay handlers, above). `deliverHeaders` resolves `'taken'` for a page the
  pipeline took whole, `'again'` for one it took while re-fetching a branch it scored heavier (Fork choice decides
  on verified headers → "A side branch is stored only once it is heavier."), and `'refused'` for one it refused,
  having penalised the peer through `net.penalizePeer` where the refusal is the peer's. The
  registration hands the intake's `CorruptChainStateError` to `failStopIfCorruptChain`, exactly as the gossip
  registration does — `net` contains a handler throw to one logged message, and that frame must never be the
  outer one for a corrupt-state error
- **`setChainView(view)`**: the header tree as net's scheduler reads it — `locatorFor`, `knowsTip`,
  `wantedBlocks`, `fullyApplied`, `gateHeld` (NET_INTERFACE → Sync Handler Registration). Each answer is a point
  read of `block_headers` / `best_chain` / `staged_blocks` or the pipeline's in-memory state — a locator is at
  most `MAX_LOCATOR_HASHES` point reads; `wantedBlocks` at most `BLOCK_FETCH_WINDOW` heights when extending, and
  for a switch the walk to the fork point, bounded by the reach floor, and the shortest heavier prefix, bounded by
  work (Fork choice decides on verified headers → "The switch.") — and the reads that decode a stored row are handed
  over wrapped in `failStopIfCorruptChain`. `gateHeld()` sets the window's `S`, and a hold that raises it runs as an
  intake item (Fork choice decides on verified headers → "The window")
- **`setHeadersHandler(getBlock)`**: the provider `net` reads stored blocks through — the blocks a
  served `GetBlocks` carries. The
  provider node hands over wraps the store read in `failStopIfCorruptChain`: a stored row that will
  not decode stops the node ("What the funnel's totality catch is FOR") rather than failing every
  served query as the peer's fault inside `net`'s contained catches. `GET /blocks/:height`
  is given the same wrapped read; `GET /blocks/current` reads the `block_hash` column instead and
  answers over a rotted row rather than halting ("Who reads the block_hash column, and who
  deliberately does not")
- **`setHeaderProvider(getHeaderAt)`**: the header stored at a height, `header_bytes` decoded and no
  body read — what a served `GetHeaders` reads, up to `MAX_CHAIN_RESPONSE_ITEMS` heights a request
  (NET_INTERFACE → Sync Handler Registration). Wrapped in `failStopIfCorruptChain` like the block
  provider: a stored header that will not decode stops the node rather than failing the query as the
  peer's fault
- **`setChainHeightProvider(getCurrentHeight)`**: the applied tip height `net` claims and clamps its serve
  arms to — the store's `MAX(height)`, the same read the block creator and the pipeline take, handed over
  unwrapped: it decodes no row, so there is nothing for `failStopIfCorruptChain` to promote. `net`
  reads it once per handshake, `SyncInfo` and served chain query in place of a walk through the
  headers provider (NET_INTERFACE → Sync Handler Registration)
- **`tipApplied(height)`**: called beside `noteTip` at every successful apply and at the end of a
  reorg — the seam net's boundary sweep runs off (NET_INTERFACE → API). `NetConfig` receives the
  profile's `protocolVersionSchedule` the way it receives `magic`
- **`setBlockIdProvider(getOrderingBlockHash)`**: the block id at a height — the store's
  `block_hash` column, written by `createOrderingBlock` from the node's own decoded header at the
  table's single INSERT — behind `SyncInfo`'s tip hash.
  Handed over unwrapped: a column read decodes no row, so there is nothing for
  `failStopIfCorruptChain` to promote
- **`setHeightByBlockIdProvider(getHeightByBlockHash)`**: the height holding a block id — an indexed
  point lookup on the same column — behind a `GetHeaders` locator's match and a `GetBlocks` request's
  resolution (NET_INTERFACE → Sync Handler Registration). Unwrapped for the same reason
- **`setScheduledTargetProvider(scheduledPowTargetBits)`**: the target the schedule requires of a
  gossiped header, for net's stage-1 refusal of a mis-scheduled block whose parent the header tree holds
  (NET_INTERFACE → Stage 1). Height 1 answers the anchor's bits (`config.orderingBlockPowTargetBits`);
  otherwise the tree's row for `header.prevBlockHash` is read, and when it stands at `header.height − 1`
  the schedule over that header and its `path_t_a` — the funnel's own evaluation (→ Difficulty
  schedule) — is answered; every other case answers `null`. The row decode is a store read, so the
  provider is handed over **wrapped** in `failStopIfCorruptChain` like `setHeadersHandler`'s: a stored
  row that will not decode stops the node rather than banning the relayer as "malformed" inside the
  validator's catch. `NetConfig` receives the profile's `orderingBlockPowTargetFloorBits` the way it
  receives `magic` and the era table
- **`setHeaderStandingProvider(headerStanding)`**: `'held'` when the `block_hash` column at `height`
  equals `hash`, `'refused'` when `refused_headers` holds `hash`, `null` otherwise — net's stage-1
  check of a header this node knows (NET_INTERFACE → Stage 1 → "A header this node knows is
  Ignored"). Handed over unwrapped: two point reads decode no row, so there is nothing for
  `failStopIfCorruptChain` to promote, and any throw reaches net, which logs it and Ignores the
  message (NET_INTERFACE → Stage 1 → "A fault of this node's is no peer's").

A block carries its posts whole in `utxoTxs`, so there is no content-sweep and
no per-post serve path. `onPeerActive` is wired to peer-readiness
(`notePeerMet`), not to any sweep.

---

## Preconditions
- Node.js ≥ 24
- `@dagsocial/types`, `@dagsocial/validation`, and `@dagsocial/net` packages
  built and importable
- `better-sqlite3`'s binding: the N-API prebuild the package ships for the platform and architecture
  (`prebuilds/<platform>-<arch>.node`, one binary for every Node release). **No install builds it** — the
  workspace approves no build script for it, and the packaging scripts approve none, so no compiler is
  needed on any build host
- Write access to `DB_PATH` directory
- Port available at `PORT` and libp2p listen address available

## Postconditions
- HTTP server listening on `:PORT`
- Fresh SQLite database created at `DB_PATH` with full schema including
  `mempool` table
- libp2p NetNode running with configured transports and subscribed to gossip
  topics
- Connected to bootstrap peers and meshed on all subscribed topics
- Ordering block creator running (difficulty-regulated production, internal
  or external mining)
- Ordering blocks and UTXO transactions broadcast to peers
  after local creation
- UTXO engine initialized with split validate/revalidate/apply API

## Invariants
- Secret keys never in API responses
- A body is stored only after `verifyPostBody` accepted it against the row's `content_hash`;
  `content` is the authority and `NULL` is the placeholder — there is no second copy of a body
  anywhere in the store
- `post.id` is computed server-side — client-submitted IDs are ignored
- Content rules (`verifyPostBody`) are enforced at every body entry — packet, pull response,
  `POST /posts` — and in no transaction check
- A pending row exists iff its transaction is in the pool, or the post is confirmed
- Once a withdrawal block's journal is dropped below the reorg horizon (`maxReorgDepth`), no `dag_posts` row and no
  journal row holds the post's content (ARCHITECTURE → Withdrawal)
- Protocol version checked at verification, against the era scheduled at the object's height
- Consumers call the Store interface, never the backend directly
- UTXO transactions are atomic — all boxes consumed/created in one commit
- Karma decay is virtual — sufficiency reads value through `effectiveKarma`; the
  settlement squares touched identities at block application (`ARCHITECTURE` →
  Karma decay)
- Like deduplication is the like-record's existence at block application —
  `hasLikeRecord` refuses the duplicate (relay admission mirrors it), and the
  `like_records` primary key is the structural backstop
- All state mutations flow through mempool → ordering block inclusion →
  block application. Zero direct `consumeBox`/`insertBox` calls in HTTP routes.
- Mutating routes return `{ status: "pending", txId, expiresAtHeight }` —
  state is not applied until the enclosing ordering block is finalized.
- Every mutation of a **committed entity** during block application — boxes and
  records alike — is listed exactly once, in `applyBlock`'s effects, in
  application order; the store's writes and the block journal are built from
  that one list; rollback replays inverses in reverse order; the tree's writes derive
  from the same list (`CONSENSUS_INTERFACE → The tree writes`).
- **Consensus code never reads the `created_at_block` column.** It is not in
  the `stateRoot`, so a node bootstrapping from an AVL snapshot cannot
  reconstruct it. Unenforceable by test — contract and review only.
- A box id is a total function of the stored box: `stored.id ===
  computeBoxId(stored)` for every box in the UTXO set (Spec G; holds from
  phase G, when the derivation switches).
