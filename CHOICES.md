# Technical and design choices

This document records design decisions and why they were made - including ones considered and discarded. Unlike `TODO.md` (issues
still to address), this file isn't meant to shrink over time: it's a reference, not a task list.

## Chat: session store replaced the old receive-only queue

Until upstream's chat-parity work (#1053), `Chat.ts` only drained a per-connection queue of buffered _incoming_ messages
(`EC_OP_GET_CHAT_MESSAGES`/`EC_OP_CHAT_MESSAGES`) - there was no opcode to send one at all, confirmed by auditing the C++ source
(commit `6e3814e48`). That queue and both opcodes' old semantics are gone: the core now owns a persistent, session-based chat store
(`EC_OP_GET_CHAT_SESSIONS`/`EC_OP_CHAT_SESSIONS`, `EC_OP_CHAT_SEND`, `EC_OP_CHAT_CLOSE_SESSION`), and `EC_OP_GET_CHAT_MESSAGES` was
re-specified as a non-destructive backfill of one named session rather than removed - see `Chat.ts`'s class doc and
`amule-cpp-sync.md`'s 2026-08-31 entry for how this was discovered (a live regression against a daemon built from current master,
not a mechanical addition). `Chat.ts` was redesigned around this model rather than patched, since upstream removed the old shape
outright with no compatible middle ground.

Guarded on a genuine client opt-in (`EC_TAG_CAN_CHAT_SESSIONS`), unlike most other capability-gated features in this library (see
`ECCapabilities.chatSessions`'s doc) - upstream's own history includes a follow-up fix for exactly the hazard of reusing an
already-echoed capability tag for a new meaning, which is why this one gets its own number instead.

## Intentionally unused protocol tags

Two active upstream EC tags are deliberately neither negotiated nor sent by `amule-ec-ts` (and kept out of `TODO.md`):

- **`EC_TAG_CAN_CHAT` (`0x0016`)**: legacy chat capability from `amuleGUI` (receive-only queue). `amule-ec-ts` targets the modern
  session-based chat store via `EC_TAG_CAN_CHAT_SESSIONS` (`0x0027`) exclusively; negotiating `EC_TAG_CAN_CHAT` would risk confusing
  a daemon echoing the legacy flag with one supporting the session opcodes.
- **`EC_TAG_SEARCH_REF` (`0x070F`)**: client-side correlation token created for `amuleGUI`'s event-driven architecture (wxWidgets),
  where a search request yields back to the event loop before its reply arrives. In an `async`/`await` TypeScript client, each
  `Search.start()` call is already deterministically paired with its own reply by `ECConnection`'s FIFO request queue, so this tag
  is unnecessary (see `SearchSession`'s doc in `src/Search.ts`).

## Protocol/REPL coverage

`ECOpcode.ts` declares 96 opcodes. The library wraps all 96 of them; all 96 are covered by a unit test. Only 6 (the auth handshake +
`NOOP`) are exercised through the full wire-level fake TCP server (`tests/fakeEcServer.ts`, byte-for-byte
framing/compression/capabilities) - every other tested opcode goes through the lighter in-memory `FakeConnection` stub in
`testUtils.ts` (queued replies, no real socket). Extending the fake server past auth+`NOOP` was considered and rejected: live
`amuled` smoke tests are preferred over more wire-level test scaffolding for the remaining opcodes.

The REPL column below reflects the 92 opcodes reachable on a REPL command's golden (success) path - see the command list further
down. `N/A` marks the two opcodes (`AUTH_FAIL`, `FAILED`) that are inherently error-path-only replies - no REPL command could ever
deliberately target them on a success path.

|Op code (hex)|Name|Description|Supported|Tested|Simulated (fake server)|REPL|
|-|-|-|:-:|:-:|:-:|:-:|
|0x01|`NOOP`|No-op / generic success reply|✓|✓|✓|✓|
|0x02|`AUTH_REQ`|Auth handshake request (protocol version, client name)|✓|✓|✓|✓|
|0x03|`AUTH_FAIL`|Auth handshake rejected|✓|✓|✓|N/A|
|0x04|`AUTH_OK`|Auth handshake accepted|✓|✓|✓|✓|
|0x05|`FAILED`|Generic failure reply, with reason|✓|✓||N/A|
|0x06|`STRINGS`|Generic string-list reply|✓|✓||✓|
|0x07|`MISC_DATA`|Generic reply carrying no specific data|✓|✓||✓|
|0x08|`SHUTDOWN`|Shuts down the daemon|✓|✓||✓|
|0x09|`ADD_LINK`|Adds an ed2k link (download or server)|✓|✓||✓|
|0x0a|`STAT_REQ`|Requests global stats (speeds, sources...)|✓|✓||✓|
|0x0b|`GET_CONNSTATE`|Requests connection state (ed2k/Kad)|✓|✓||✓|
|0x0c|`STATS`|Stats reply / push notification|✓|✓||✓|
|0x0d|`GET_DLOAD_QUEUE`|Requests the download queue|✓|✓||✓|
|0x0e|`GET_ULOAD_QUEUE`|Requests the upload queue|✓|✓||✓|
|0x10|`GET_SHARED_FILES`|Requests the shared files list|✓|✓||✓|
|0x11|`SHARED_SET_PRIO`|Sets a shared file's upload priority|✓|✓||✓|
|0x16|`PARTFILE_SWAP_A4AF_THIS`|Swaps a source to this file ("also available for")|✓|✓||✓|
|0x17|`PARTFILE_SWAP_A4AF_THIS_AUTO`|Same, toggling the "auto swap" flag|✓|✓||✓|
|0x18|`PARTFILE_SWAP_A4AF_OTHERS`|Swaps this file's sources to other A4AF files|✓|✓||✓|
|0x19|`PARTFILE_PAUSE`|Pauses a download|✓|✓||✓|
|0x1a|`PARTFILE_RESUME`|Resumes a paused download|✓|✓||✓|
|0x1b|`PARTFILE_STOP`|Stops a download|✓|✓||✓|
|0x1c|`PARTFILE_PRIO_SET`|Sets a download's priority|✓|✓||✓|
|0x1d|`PARTFILE_DELETE`|Cancels/deletes a download|✓|✓||✓|
|0x1e|`PARTFILE_SET_CAT`|Assigns a download to a category|✓|✓||✓|
|0x1f|`DLOAD_QUEUE`|Download queue reply / push notification|✓|✓||✓|
|0x20|`ULOAD_QUEUE`|Upload queue reply / push notification|✓|✓||✓|
|0x22|`SHARED_FILES`|Shared files reply / push notification|✓|✓||✓|
|0x23|`SHAREDFILES_RELOAD`|Rescans the shared directories|✓|✓||✓|
|0x25|`RENAME_FILE`|Renames a partial/shared file|✓|✓||✓|
|0x26|`SEARCH_START`|Starts a search|✓|✓||✓|
|0x27|`SEARCH_STOP`|Stops the running search|✓|✓||✓|
|0x28|`SEARCH_RESULTS`|Fetches the current search results|✓|✓||✓|
|0x29|`SEARCH_PROGRESS`|Polls the search's lifecycle/progress|✓|✓||✓|
|0x2a|`DOWNLOAD_SEARCH_RESULT`|Downloads one or more search results, by hash|✓|✓||✓|
|0x2b|`IPFILTER_RELOAD`|Reloads the IP filter file|✓|✓||✓|
|0x2c|`GET_SERVER_LIST`|Requests the known server list|✓|✓||✓|
|0x2d|`SERVER_LIST`|Server list reply / push notification|✓|✓||✓|
|0x2e|`SERVER_DISCONNECT`|Disconnects from the current ed2k server|✓|✓||✓|
|0x2f|`SERVER_CONNECT`|Connects to a specific ed2k server|✓|✓||✓|
|0x30|`SERVER_REMOVE`|Removes a server from the known list|✓|✓||✓|
|0x31|`SERVER_ADD`|Adds a server to the known list|✓|✓||✓|
|0x32|`SERVER_UPDATE_FROM_URL`|Updates the server list from a server.met URL|✓|✓||✓|
|0x33|`ADDLOGLINE`|Appends a line to the daemon's log (client request, not a push notification)|✓|✓||✓|
|0x34|`ADDDEBUGLOGLINE`|Appends a line to the daemon's debug log (client request, not a push notification)|✓|✓||✓|
|0x35|`GET_LOG`|Requests the accumulated log|✓|✓||✓|
|0x36|`GET_DEBUGLOG`|Requests the accumulated debug log|✓|✓||✓|
|0x37|`GET_SERVERINFO`|Requests the daemon's cumulative ed2k-connection log (not per-server detail, despite the name)|✓|✓||✓|
|0x38|`LOG`|Log reply|✓|✓||✓|
|0x39|`DEBUGLOG`|Debug log reply|✓|✓||✓|
|0x3a|`SERVERINFO`|Reply carrying the ed2k-connection log|✓|✓||✓|
|0x3b|`RESET_LOG`|Clears the log|✓|✓||✓|
|0x3c|`RESET_DEBUGLOG`|Clears the debug log|✓|✓||✓|
|0x3d|`CLEAR_SERVERINFO`|Clears the ed2k-connection log|✓|✓||✓|
|0x3e|`GET_LAST_LOG_ENTRY`|Requests only the last log line|✓|✓||✓|
|0x3f|`GET_PREFERENCES`|Requests daemon preferences (all 14 sections except the never-implemented STATISTICS: General, Connections, MessageFilter, RemoteControls, OnlineSig, Servers, Files, Directories, Security, CoreTweaks, Kademlia, IP2Country, Categories)|✓|✓||✓|
|0x40|`SET_PREFERENCES`|Sets daemon preferences (same partial section coverage)|✓|✓||✓|
|0x41|`CREATE_CATEGORY`|Creates a download category|✓|✓||✓|
|0x42|`UPDATE_CATEGORY`|Updates a download category|✓|✓||✓|
|0x43|`DELETE_CATEGORY`|Deletes a download category|✓|✓||✓|
|0x44|`GET_STATSGRAPHS`|Requests historical stats graph data|✓|✓||✓|
|0x45|`STATSGRAPHS`|Stats graph data reply|✓|✓||✓|
|0x46|`GET_STATSTREE`|Requests the client-tree stats (STATTREE)|✓|✓||✓|
|0x47|`STATSTREE`|Client-tree stats reply|✓|✓||✓|
|0x48|`KAD_START`|Starts the Kademlia network|✓|✓||✓|
|0x49|`KAD_STOP`|Stops the Kademlia network|✓|✓||✓|
|0x4a|`CONNECT`|Connects to the ed2k/Kad networks|✓|✓||✓|
|0x4b|`DISCONNECT`|Disconnects from the ed2k/Kad networks|✓|✓||✓|
|0x4d|`KAD_UPDATE_FROM_URL`|Updates Kad nodes.dat from a URL|✓|✓||✓|
|0x4e|`KAD_BOOTSTRAP_FROM_IP`|Bootstraps Kad from a given IP|✓|✓||✓|
|0x4f|`AUTH_SALT`|Server's random salt for the password hash|✓|✓|✓|✓|
|0x50|`AUTH_PASSWD`|Client's salted password hash|✓|✓|✓|✓|
|0x51|`IPFILTER_UPDATE`|Updates the IP filter from its configured URL|✓|✓||✓|
|0x52|`GET_UPDATE`|amuleGUI's combined shared-files + partfile + clients + servers + friends incremental-update feed (INC_UPDATE) - not a software-update check|✓|✓||✓|
|0x53|`CLEAR_COMPLETED`|Clears completed downloads from the list|✓|✓||✓|
|0x54|`CLIENT_SWAP_TO_ANOTHER_FILE`|Moves an uploading client to another file|✓|✓||✓|
|0x55|`SHARED_FILE_SET_COMMENT`|Sets a shared file's comment/rating|✓|✓||✓|
|0x56|`SERVER_SET_STATIC_PRIO`|Sets a server's static priority|✓|✓||✓|
|0x57|`FRIEND`|Adds/removes a friend, sets friend-slot, browses a connected client's shared files ("View Files", requires multi-search)|✓|✓||✓|
|0x58|`VERSION_CHECK`|Triggers an on-demand check for a new aMule release (result relayed later via preferences/stats)|✓|✓||✓|
|0x59|`SHARED_FILE_SEARCH_KAD_NOTES`|Searches Kad notes for a shared file|✓|✓||✓|
|0x5a|`VERIFY_LOCAL_DATA`|Verifies a shared file's local data (hash check)|✓|✓||✓|
|0x5b|`GET_CHAT_MESSAGES`|Backfills one chat session's messages (non-destructive)|✓|✓||✓|
|0x5c|`CHAT_MESSAGES`|Reply to GET_CHAT_MESSAGES|✓|✓||✓|
|0x5d|`GET_SHARED_DIRS`|Requests the list of shared directories|✓|✓||✓|
|0x5e|`SET_SHARED_DIRS`|Sets the list of shared directories|✓|✓||✓|
|0x5f|`SEARCH_REQUEST_MORE`|Kad-only: re-asks already-queried peers for more results on a multi-search-addressed search|✓|✓||✓|
|0x60|`SEARCH_LIST`|Lists every search the daemon currently holds, from any source (not just this connection's)|✓|✓||✓|
|0x61|`GET_CLIENT_HISTORY`|Requests the daemon's known-clients history (credit store)|✓|✓|||
|0x62|`CLIENT_HISTORY`|Reply to GET_CLIENT_HISTORY|✓|✓|||
|0x63|`GET_CHAT_SESSIONS`|Polls the chat session store, with a resume cursor|✓|✓||✓|
|0x64|`CHAT_SESSIONS`|Reply to GET_CHAT_SESSIONS|✓|✓||✓|
|0x65|`CHAT_SEND`|Sends a chat message, addressed by session/client/friend id|✓|✓||✓|
|0x66|`CHAT_CLOSE_SESSION`|Closes a chat session globally|✓|✓||✓|
|0x67|`REFRESH_MEDIA_METADATA`|Re-extracts audio/video metadata for one shared file, or the whole share|✓|✓||✓|
|0x68|`PARTFILE_SET_A4AF_AUTO`|Sets (rather than flips) a download's A4AF-auto flag|✓|✓||✓|

The REPL (`tests/repl/`) drives all 19 feature classes:

- `Downloads`, `Uploads`, `SharedFiles`, `Status`, `StatsGraphs`, `Servers`, `Search`, `Log`, `Kad`, `ServerLog`, `Daemon`,
  `DebugLog`, `Friends`, `Chat`, `Categories`, `IPFilter`, `Preferences`, `Update` and `StatsTree`
- REPL commands : `show dl`, `show ul`, `show shared`, `show servers`, `show log`, `reset log`, `show log last`, `addlog <text>`,
  `show debug log`, `reset debug log`, `adddebuglog <text>`, `show server log`, `reset server log`, `show chat`,
  `chat send <session <client-id>|address <ip> <port>> <text>`, `chat close <client-id>`, `chat history <client-id> [cursor]`,
  `status`, `show statsgraphs`, `connect <ip:port>`, `connect`, `disconnect`, `server disconnect`,
  `server priority <ecid> [static|nostatic] [normal|high|low]`, `server remove <ip:port>`, `server add <ip:port> [name]`,
  `server update <url>`, `search <keywords>`, `search stop`, `search more [id]`, `show searches`, `download <hash>...`,
  `cancel <hash>`, `pause <hash>`, `resume <hash>`, `stop <hash>`,
  `priority <hash> <low|normal|high|veryhigh|verylow|auto|powershare>`, `addlink <ed2k-link>`, `swap <this|auto|others> <hash>`,
  `a4afauto <hash> <on|off>`, `setcat <hash> <category-index>`, `category create <title> <path> [comment] [color] [prio]`,
  `category update <index> <title> <path> [comment] [color] [prio]`, `category delete <index>`,
  `sharedprio <hash> <low|normal|high|veryhigh|verylow|auto|powershare>`, `show shareddirs`, `shareddir add <path> [recursive]`,
  `shareddir remove <path>`, `clear completed`, `kad start`, `kad stop`, `kad bootstrap <ip> <port>`, `kad update <url>`,
  `shutdown`, `checkversion`, `swapclient <client-ecid> <hash>`, `verify <hash>`, `sharedreload`, `rename <hash> <new-name>`,
  `ipfilter reload`, `ipfilter update [url]`, `friend add <ecid>`, `friend add <hash> <ip> <port> <name>`,
  `friend browse <client-ecid>`, `friend remove <ecid>`, `friend slot <ecid> <on|off>`, `comment <hash> <rating 0-5> <text>`,
  `kadnotes <hash>`, `refreshmedia [hash]`, `show prefs messagefilter`, `prefs messagefilter <on|off>`, `show prefs connections`,
  `prefs connections reconnect <on|off>`, `show prefs files`, `prefs files checkfreespace <on|off>`, `show prefs directories`,
  `prefs directories autorescan <on|off>`, `show prefs security`, `prefs security filterlan <on|off>`, `show prefs onlinesig`,
  `prefs onlinesig <on|off>`, `show prefs servers`, `prefs servers autoupdate <on|off>`, `show prefs kademlia`,
  `prefs kademlia seturl <url>`, `show prefs general`, `prefs general checknewversion <on|off>`, `show prefs remotecontrols`,
  `prefs remotecontrols gzip <on|off>`, `show prefs ip2country`, `prefs ip2country autoupdate <on|off>`, `show prefs coretweaks`,
  `prefs coretweaks verbose <on|off>`, `show categories`, `show update`, `show statstree`, `show statstree <key>`.

## Read-only mode is opcode-based, not request-aware

`ECConnection.readOnly`/`ECEngineStartOptions.readOnly` refuse every opcode outside a fixed allowlist
(`ECConnection.READ_ONLY_OPCODES`), classified once by reading every `public async` method of every service class and checking
whether it reports state or changes something on the daemon, a peer or the network. The check in `send()` only ever sees the opcode
a packet carries, not which method built it or what its tags ask for - the simplest choke point, since every outgoing packet passes
through `send()` regardless of which service or which `request()`/fire-and-forget call sent it.

This has one known consequence: `Friends.ts` sends every one of its methods - `addByEcid()`, `addByHash()`, `remove()`,
`setFriendSlot()`, and `browseSharedFiles()` - as the same opcode, `EC_OP_FRIEND`. The first four mutate the friend list;
`browseSharedFiles()` only starts a search and reports nothing that changes this daemon's own state, arguably as safe as
`Search.start()` (allowed nowhere in `READ_ONLY_OPCODES` either, for the same "starts something" reasoning, to be fair) or
`SharedFiles.getSharedDirs()`. Since the opcode is shared, `EC_OP_FRIEND` is classified by the riskiest thing it can do, and
`browseSharedFiles()` is refused in read-only mode along with the rest of `Friends.ts`. Making the check request-aware (inspecting
tags, not just the opcode) would fix this, at the cost of duplicating protocol-shape knowledge already encoded in each service class
into the safety layer - rejected as disproportionate to the one method it would unblock; revisit if a second such opcode-sharing
case turns up.

## EC session encryption and SRP-6a authentication (zero dependencies)

Upstream breaking change #2035 (`827e60270`) removed legacy MD5 challenge-response authentication and cleartext EC sessions in favor
of mandatory SRP-6a authentication (RFC 5054 3072-bit group, scrypt N=32768, r=8, p=1) and AEAD transport encryption (X25519,
HKDF-SHA256, AES-128-GCM or ChaCha20-Poly1305 with 64-bit nonces).

`amule-ec-ts` implements this full cryptographic stack using exclusively Node.js `>=22` native built-ins (`node:crypto` and native
`BigInt` modular arithmetic):

- Zero third-party npm dependencies.
- Modular exponentiation $base^{exp} \pmod N$ using native `BigInt` square-and-multiply, computing SRP-6a public keys and proofs in
  ~2 ms on modern hardware.
- Scrypt derivation via `crypto.scryptSync` with official aMule test vectors verified.
- Automatic backward compatibility: the client advertises SRP-6a and AEAD tags on `EC_OP_AUTH_REQ` by default, but seamlessly falls
  back to legacy MD5 challenge-response if connecting to an older `amuled` (< 3.3.0) that only offers `EC_TAG_PASSWD_SALT`. Users
  wishing to enforce strict encryption can pass `requireEncryption: true`.

## Bun compatibility via standard `node:*` APIs

`amule-ec-ts` supports Bun (`>=1.5`) using the exact same published `dist/` ESM artifact and standard `node:*` built-in modules as
Node.js - with no `Bun.*`-specific code paths and no separate `"bun": "./src/index.ts"` export condition.

- **Single artifact, zero divergence**: the protocol is I/O-bound (TCP to `amuled`), so wrapping `Bun.connect` or `Bun.deflateSync`
  would add maintenance cost for negligible gain. Shipping only compiled `dist/` also avoids exposing TypeScript `const enum`
  declarations to transpile-only loaders.
- **Capability-based AEAD cipher negotiation**: `EC_TAG_CAN_AEAD` is built dynamically from `crypto.getCiphers()` via
  `getSupportedAEADCiphers()` (`src/ECAEADCipher.ts`), mirroring aMule's own C++ client (`ECCrypt::SupportedCiphers()`). In aMule's
  EC protocol (`docs/EC_Protocol.md`), `AES-128-GCM` is mandatory and `ChaCha20-Poly1305` is optional. Querying runtime cipher
  support keeps Node's behavior unchanged (`[AES-128-GCM, ChaCha20-Poly1305]`) while ensuring Bun 1.5 - whose `node:crypto` does not
  yet expose `chacha20-poly1305` - advertises `[AES-128-GCM]` only and never negotiates a cipher it cannot seal.

## Comparison with amule-ec-node

[amule-ec-node](https://github.com/got3nks/amule-ec-node) (formerly `vetler/amule-ec-node`) is another independent JavaScript client
for the same EC protocol. `amule-ec-ts` was started without prior knowledge of it, after publishing 2.0.0; had it been found
earlier, building on that work rather than starting an independent implementation would likely have been the better call. With two
separate takes on the same protocol now existing, both codebases were reviewed against the aMule C++ source (re-verified on
2026-12-21 against `got3nks/amule-ec-node` v3.0.0 / `cf6ca280`) to maintain a factual feature comparison.

|Feature|aMule (C++)|amule-ec-node (JS)|amule-ec-ts (TS)|
|-|-|-|-|
|Connection & authentication (SRP-6a + legacy MD5 fallback)|✓|✓ (1)|✓ (1)|
|Session encryption (X25519 / AEAD)|✓|✓ (1)|✓ (1)|
|zlib packet compression|✓|✗|✓|
|Push / live notifications (`EC_TAG_CAN_NOTIFY`)|✓|✗|✓|
|Incremental & paged `EC_OP_GET_UPDATE`|✓|partial (2)|✓|
|Download queue|✓|✓|✓|
|Alternate source filenames (`EC_TAG_PARTFILE_SOURCE_NAMES`)|✓|✓|✓ (3)|
|Chunk / gap / requested-block / part-availability status|✓|✓ (4)|✓ (4)|
|Shared files & physical deletion (`EC_OP_KNOWNFILE_DELETE`)|✓|partial (5)|✓|
|Shared directories configuration (`EC_TAG_CAN_SHAREDDIRS_CONFIG`)|✓|✓ (6)|✓ (6)|
|Search (local / global / Kad / web / all) & multi-search|✓|partial (7)|✓|
|Grouped search results (`EC_TAG_SEARCH_PARENT`)|✓|✓|✓|
|Servers list management|✓|✓|✓|
|Categories (list / create / update / delete)|✓|✓|✓|
|Upload queue / connected clients & client ban/unban|✓|partial (8)|✓|
|Client history (`EC_OP_GET_CLIENT_HISTORY`)|✓|✗|✓|
|Kademlia control & diagnostics (start / stop / bootstrap / lookups / buddy stats)|✓|✗|✓|
|Friends (manage list / friend slot / browse shared files)|✓|partial (9)|✓|
|Chat sessions & messages|✓|✗|✓|
|Preferences (get / set)|✓|partial (10)|✓|
|Statistics / graphs / tree & incremental logger channel|✓|✓|✓|

(1) Upstream made SRP-6a authentication and AEAD session encryption mandatory in master (#2035). Both clients implement the full
SRP-6a + X25519/AEAD stack using Node.js native crypto with fallback for older `amuled` cores (`amule-ec-node` defaults to
`encryption: 'require'` and `allowLegacyAuth: false`; `amule-ec-ts` negotiates SRP-6a/AEAD by default with automatic legacy fallback
and `requireEncryption: true` opt-in).

(2) `amule-ec-node` negotiates `EC_TAG_CAN_PARTIAL_UPDATE`, but does not yet negotiate `EC_TAG_CAN_PAGED_UPDATE` / loop on
`EC_TAG_UPDATE_MORE` (#2927).

(3) The daemon delta-encodes this per EC connection - a name is only sent once, and that delta state turns out to be shared across
every request type touching the same file (download-queue fetch, shared-files fetch, incremental update alike), confirmed against
`ExternalConn.cpp`. `amule-ec-ts` hides this behind a per-connection cache (`PartFileSourceNames.ts`) so callers don't need to know
the protocol has this quirk at all.

(4) RLE-decoding then XOR-reconstructing against the previous state, matching aMule's own `RLE_Data::Realloc()` behavior
byte-for-byte. `amule-ec-ts` implements this the same way, in `PartFileStatus.ts`, independently confirmed against the same C++
source.

(5) `amule-ec-node` lists/renames/comments shared files, without `EC_OP_KNOWNFILE_DELETE`.

(6) Guarded behind a negotiated capability check - sending it unconditionally to a daemon predating this opcode was found, live, to
trip a `wxASSERT` in `ProcessRequest2`.

(7) `amule-ec-node` supports search start/progress/results/download, but does not negotiate `EC_TAG_CAN_MULTI_SEARCH` (callers must
serialize searches).

(8) `amule-ec-node` lists the upload queue / clients, without `EC_OP_CLIENT_BAN` / `EC_OP_CLIENT_UNBAN` (#2901).

(9) `amule-ec-node` uses `EC_OP_FRIEND` to browse a client's shared files (`requestClientSharedFiles` / `getClientSharedFiles`),
without friend-list management (add/remove/friend slot).

(10) `amule-ec-node` covers Connections, Categories, and Directory preferences; `amule-ec-ts` exposes all 13 active `EC_PREFS_*`
sections.
