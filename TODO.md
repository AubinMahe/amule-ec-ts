# TODO

## Tags, declared but not decoded

Below this point is the result of a full audit (2026-08-31) of every `ECTagNames.ts` entry against its actual C++ usage - see
`amule-cpp-sync.md`'s "Blind spot" note for why this needed a dedicated pass rather than relying on the regular sync method. Not
every gap found is listed individually: some are grouped by the `amule-ec-ts` class whose decode they'd extend, since fixing one
typically means fixing the sibling fields alongside it in the same `fromTag()`.

Ruled out as _not_ gaps, so a future audit doesn't re-flag them: `EC_TAG_CLIENT_MOD`, `EC_TAG_CLIENT_CURRENTLYUNUSED1`,
`EC_TAG_CLIENT_A4AF_FILES`, `EC_TAG_PARTFILE_SIZE_XFER_UP` (zero references anywhere in the current C++ `.cpp`/`.h` sources - dead
protocol surface, nothing to decode); `EC_TAG_CLIENT_WAIT_TIME`/`_XFER_TIME`/`_QUEUE_TIME`/`_LAST_TIME` (their only C++ references
are commented-out `AddTag()` calls in `ECSpecialCoreTags.cpp` - never actually emitted); `EC_TAG_VERSION_ID` (auth-handshake-only,
snapshot-build compatibility check - this library correctly never sends it, sending it at all gets a release-build daemon to reject
the connection); `EC_TAG_PREFS_STATISTICS` (the one preferences section `Preferences.ts` deliberately never implements, per its own
doc).

The pass above only checked tags with _zero_ usage. A second pass covers the other 345: each classified as either genuinely read
(including via a helper not matched by a simple `child*()`/`find*()` call - `has()`/`flag()` for `Preferences.ts`/capability
negotiation, `ipFromTag()`, a `switch`/`case` branch), or used only to build a _request_ tag with no read of any reply. That pass
found three request-only gaps - `EC_TAG_KNOWNFILE_COMMENT`/`_RATING` (`SharedFile.comment`/`.rating`), `EC_TAG_FRIEND_FRIENDSLOT`
(`FriendInfo.friendSlot`) and `EC_TAG_PARTFILE_CAT` (`DownloadFile.category`) - all three now decoded.

### `EC_TAG_CAN_SEARCH_PROGRESS_UNION` / `EC_TAG_CAN_PARTIAL_SEARCH`

The capability constant is already declared in `ECTagNames.ts` (0x0020) but never negotiated at auth nor consumed. Once negotiated,
every `EC_OP_SEARCH_PROGRESS` reply switches to a union shape (one entry per open search, keyed by `EC_TAG_SEARCH_ID`, regardless of
whether the request named an id) instead of today's single-search reply - naming ids only narrows which searches come back, it
doesn't opt back into the old shape. A caller with N open search tabs could then poll all of them in one request instead of N, but
this is real API design work, not a mechanical decode: negotiate opt-in (like `multiSearch`/`notify`, not unconditionally, since
default-on would silently change every existing `SearchSession.progress()` reply's shape), and add a new dedicated method rather
than repurposing `progress()` - deserves its own PR, not folded into an unrelated batch.

`EC_TAG_CAN_PARTIAL_SEARCH` (0x001d) is the same family of capability, one opcode over: it gates `EC_OP_SEARCH_RESULTS` switching to
a union across every open search (`Get_EC_Response_Search_Results_Union`, skipping unchanged results and reporting removals via
`EC_TAG_FILE_REMOVED` tombstones), but only when combined with `multiSearch` _and_ `EC_DETAIL_INC_UPDATE` - a polling mode
`SearchSession.fetch()` doesn't use either (it addresses one search by `EC_TAG_SEARCH_ID`, not the union). Only relevant together
with the item above, if the union-polling model this library doesn't implement is ever built - not two separate tasks.

- **Priority**: Low
- **Effort**: High

### EC session encryption and SRP-6a authentication (Implemented)

Implemented in `src/ECSRP.ts` and `src/ECAEADCipher.ts` with zero third-party dependencies using Node.js `>=22` native `node:crypto`
and `BigInt` arithmetic. The handshake offers modern SRP-6a and AEAD encryption by default, with automatic fallback to legacy MD5
challenge/response for older daemons (and opt-in `requireEncryption: true`).

Upstream activated mandatory end-to-end encryption of the EC session (X25519 / AEAD) and SRP-6a verifier authentication
(#2032-#2035, `827e60270`). Legacy challenge/response authentication via MD5 hash and plaintext sessions are completely retired; a
daemon built from master rejects unencrypted pre-SRP clients with `EC_OP_AUTH_FAIL` ("An EC client of version 3.3.0 or later is
required."). The legacy `EC_TAG_PASSWD_SALT` and AEAD confirmation tags (`EC_TAG_AEAD_CLIENT_CONFIRM`/`_SERVER_CONFIRM`) are
retired, replaced by `EC_TAG_SRP_A`, `EC_TAG_SRP_B`, `EC_TAG_SRP_PROFILE` (scrypt N=32768, r=8, p=1), `EC_TAG_SRP_SALT`,
`EC_TAG_SRP_CREDENTIAL`, `EC_TAG_SRP_M1`, and `EC_TAG_SRP_M2`. Reference implementations: `docs/EC_Protocol.md`, `docs/EC_SRP.md`,
`src/libs/ec/cpp/ECSRPConfig.{h,cpp}`, and the standalone Python reference peer `unittests/tests/ECWire.py` / `ECSRPVector.py`.

- **Status**: Completed

### Opcodes and capabilities added upstream since 2026-09-20 sync (Implemented)

- `EC_OP_GET_KAD_LOOKUPS` (`0x69`, #1741): user-triggered bounded Kad lookup diagnostics snapshot. Gated on server capability
  `EC_TAG_CAN_KAD_LOOKUPS` (`0x002A`). Implemented in `src/KadLookups.ts` and `Kad.getLookups()`.
- `EC_OP_KNOWNFILE_DELETE` (`0x6A`, #1950): deletes a completed shared file or completed transfer from disk. Requires
  `EC_TAG_KNOWNFILE` (MD4), `EC_TAG_ECID`, `EC_TAG_KNOWNFILE_PATH`, and `EC_TAG_PARTFILE_NAME`. Implemented in
  `SharedFiles.deleteCompletedFile()`, gated on `remoteCapabilities.deleteComplete` (`0x002B`).
- `EC_SEARCH_ALL` (`0x05`, #1670): combined simultaneous eD2k+Kad search. Gated on server capability `EC_TAG_CAN_SEARCH_ALL`
  (`0x0029`). Returns split network source counts via `EC_TAG_SEARCHFILE_ED2K_SOURCES` (`0x0718`) and `_KAD_SOURCES` (`0x0719`),
  with per-network active status via `EC_TAG_SEARCH_KAD_ACTIVE` (`0x0717`) and `EC_TAG_SEARCH_ED2K_ACTIVE` (`0x071A`).
- `EC_TAG_CAN_CHAT_PEER_HASH` (`0x0028`) / `EC_TAG_CHAT_PEER_HASH` (`0x0908`, #1551): chat session addressing by stable peer MD4
  hash for peers that cannot be addressed by `GUI_ID(ip, port)`. Implemented in `Chat.sendToPeerHash()`.
- Chat CAPTCHA challenges (#1829, #2089): `EC_TAG_CHAT_MESSAGE_KIND` (`0x0909`), `EC_TAG_CHAT_CAPTCHA_IMAGE` (`0x090A`),
  `EC_TAG_CHAT_CAPTCHA_STATUS` (`0x090B`), `EC_TAG_CHAT_CAPTCHA_ID` (`0x090C`). Implemented in `ChatMessage` and `ChatSession`.
- Shared file verification results (#1691, #1948): `EC_TAG_KNOWNFILE_VERIFY_DATE` (`0x041D`), `_VERIFY_CORRUPT_MD4` (`0x041E`),
  `_VERIFY_CORRUPT_AICH` (`0x041F`). Decoded in `SharedFile`.
- Live metrics and stats: `EC_TAG_NETWORKS_ENABLED` (`0x002C`), `EC_TAG_STATS_SESSION_SENT_BYTES` (`0x021F`),
  `_SESSION_RECEIVED_BYTES` (`0x0220`), `_ACTIVE_CONNECTIONS` (`0x0221`), `_UPTIME_SECONDS` (`0x0222`), `_UP_OVERHEAD`,
  `_DOWN_OVERHEAD`, `_BANNED_COUNT`, `_TOTAL_SENT_BYTES`, `_TOTAL_RECEIVED_BYTES`, `_SHARED_FILE_COUNT` in `Status.ts`, and
  `EC_TAG_PARTFILE_SPEED_SMOOTHED` (`0x0324`) in `Downloads.ts`.
- Complete enum parity in `ECTagNames.ts`: all 55 missing tags ported from `ECCodes.abstract`.

- **Status**: Completed

### `Status.ts` - undecoded `EC_OP_STATS`/`EC_OP_GET_CONNSTATE` fields

All present in the same replies `Status.fetch()` already parses, just not read yet:

- `EC_TAG_STATS_UP_OVERHEAD`/`_DOWN_OVERHEAD` - protocol overhead rate (bytes/s), distinct from the raw transfer speeds already
  decoded.
- `EC_TAG_STATS_BANNED_COUNT` - currently banned peer count.
- `EC_TAG_STATS_TOTAL_SENT_BYTES`/`_TOTAL_RECEIVED_BYTES` - lifetime totals (distinct from session speeds).
- `EC_TAG_STATS_SHARED_FILE_COUNT` - count of locally shared files.
- `EC_TAG_STATS_KAD_FIREWALLED_UDP`/`_KAD_INDEXED_SOURCES`/`_KAD_INDEXED_KEYWORDS`/`_KAD_INDEXED_NOTES`/`_KAD_INDEXED_LOAD`/
  `_KAD_IP_ADDRESS`/`_KAD_IN_LAN_MODE` - Kad-node-specific diagnostics, only meaningful while Kad is connected.
- `EC_TAG_STATS_BUDDY_STATUS`/`_BUDDY_IP`/`_BUDDY_PORT` - this daemon's own Kad "buddy" (firewall-relay peer) state.
- `EC_TAG_GENERAL_VERSION_CHECK_LATEST`/`_TIMESTAMP`/`_OUTDATED` - the _result_ of a version check, present only once one has
  completed (`ENABLE_VERSION_CHECK` builds). `Daemon.checkVersion()` only triggers a check; this is the read side, currently missing
  entirely - a caller has no way to learn the outcome over EC at all right now.
- `EC_TAG_CLIENT_ID` - this daemon's own ed2k client ID (`theApp->GetID()`), a child of `EC_TAG_CONNSTATE` like `ed2kId`/
  `hasLowId`/`kadConnected` already decoded there - distinct from `EC_TAG_ED2K_ID` (`Status.ed2kId`), needs confirming against the
  C++ source what exactly it identifies before deciding a field name.
- `EC_TAG_KAD_ID` - this node's own 128-bit Kad ID, also a child of `EC_TAG_CONNSTATE`, only present while Kad is running.

- **Priority**: Low
- **Effort**: Medium

### `Status.ts` - incremental log channel piggybacked on stats polling

`EC_TAG_STATS_LOGGER_MESSAGE` rides on the same `EC_OP_STATS` reply `Status.fetch()` already parses: a parent tag (present only when
new lines exist) whose children are the daemon's log lines accumulated since the last poll, capped at 5000 entries per message. This
is a _different_ mechanism from `Log.fetch()` (`EC_OP_GET_LOG`, the whole accumulated log on demand) - an incremental tail delivered
for free on every stats poll, currently not read at all. Confirmed webapi uses exactly this channel for its own incremental log
streaming (`Refresher.cpp`/`RefresherTick.cpp`).

- **Priority**: Low
- **Effort**: Low

### `Downloads.ts` (`DownloadFile`) - undecoded `EC_TAG_PARTFILE_*` fields

All added unconditionally in `CEC_PartFile_Tag`, alongside `stopped`/`isA4AFAuto` already decoded there - same "present at every
detail level" shape:

- `EC_TAG_PARTFILE_SOURCE_COUNT_NOT_CURRENT`/`_SOURCE_COUNT_A4AF` - source counts by category, alongside `sources`/`sourcesXfer`
  already decoded.
- `EC_TAG_PARTFILE_LAST_SEEN_COMP` - when a complete copy of this file was last seen among sources.
- `EC_TAG_PARTFILE_LAST_RECV` - last time any data was received for this file.
- `EC_TAG_PARTFILE_DOWNLOAD_ACTIVE` - cumulative active-download time.
- `EC_TAG_PARTFILE_AVAILABLE_PARTS` - count of parts with at least one source (distinct from `partAvailability`'s per-part detail).
- `EC_TAG_PARTFILE_HASHED_PART_COUNT` - this download's own hash-verification progress (`SharedFile` already decodes the
  `EC_TAG_KNOWNFILE_` sibling of this for shared files; the partfile-only tag is a different value, "Verify Local Data" gates differ
  for an in-progress download).
- `EC_TAG_PARTFILE_LOST_CORRUPTION`/`_GAINED_COMPRESSION`/`_SAVED_ICH` - ICH (Intelligent Corruption Handling) stats: bytes lost to
  corruption, bytes saved by compression, packets saved by ICH.
- `EC_TAG_PARTFILE_A4AF_SOURCES` - a container tag (own data empty, children are the file's other "also available for" hashes) -
  needs its own parse function, not a scalar `childInt`/`childString`.
- `EC_TAG_PARTFILE_ED2K_LINK` - the daemon's own pre-built ed2k link for this file, string.
- `EC_TAG_PARTFILE_SHARED` - whether this partfile is also currently shared (bool).

- **Priority**: Low
- **Effort**: Medium

### `Downloads.ts`/`SharedFiles.ts` - undecoded `EC_TAG_KNOWNFILE_*` fields (shared by `DownloadFile` and `SharedFile`)

Added in the common `CEC_SharedFile_Tag` base both classes' `fromTag()` already reads other fields from:

- `EC_TAG_KNOWNFILE_REQ_COUNT` - upload requests since this session started (distinct from `SharedFile.requestsTotal`, the all-time
  count already decoded).
- `EC_TAG_KNOWNFILE_ACCEPT_COUNT`/`_ACCEPT_COUNT_ALL` - accepted-upload counts, session/all-time.
- `EC_TAG_KNOWNFILE_XFERRED` - bytes transferred this session (distinct from `SharedFile.uploadedTotal`, the all-time figure).
- `EC_TAG_KNOWNFILE_AICH_MASTERHASH` - the file's AICH master hash, when known.
- `EC_TAG_KNOWNFILE_COMPLETE_SOURCES`/`_COMPLETE_SOURCES_LOW`/`_COMPLETE_SOURCES_HIGH` - complete-source counts (the low/high pair
  encode a value above `uint16` range split across two tags - confirmed against `webapi/Refresher.cpp`'s own reconstruction).
- `EC_TAG_KNOWNFILE_ON_QUEUE` - how many clients currently have this file queued for upload.
- `EC_TAG_KNOWNFILE_FILENAME` - the full on-disk path (distinct from `EC_TAG_KNOWNFILE_PATH`/`.path`, already decoded, which is just
  the directory - confirmed against `PartFile.h`'s own doc comment on the two).

- **Priority**: Low
- **Effort**: Medium

### `Update.ts` (`ClientUpdate`) - undecoded `EC_TAG_CLIENT_*` fields

All added at the `EC_DETAIL_INC_UPDATE` level `Update.fetch()` already requests, alongside `isFriend`/`scoreRatio` already decoded
there:

- `EC_TAG_CLIENT_OLD_REMOTE_QUEUE_RANK` - the remote queue rank before its last change, alongside `remoteQueueRank` already decoded.
- `EC_TAG_CLIENT_REQUEST_FILE` - ECID of the file this client is requesting from us (distinct from `UploadClient.uploadFileEcid`,
  which lives on the separate `Uploads.fetch()` shape).
- `EC_TAG_CLIENT_REMOTE_FILENAME` - the filename as this client itself calls it.
- `EC_TAG_CLIENT_DISABLE_VIEW_SHARED` - whether this client has disabled letting others browse its shared files.
- `EC_TAG_CLIENT_MOD_VERSION` - the client's mod name/version string.
- `EC_TAG_CLIENT_OS_INFO` - the client's reported OS string.
- `EC_TAG_CLIENT_AVAILABLE_PARTS` - count of parts this client can offer for its requested file.
- `EC_TAG_CLIENT_PART_STATUS`/`_UPLOAD_PART_STATUS` - per-part availability bitmaps, download-side and upload-side respectively (an
  absent/empty tag is a documented shorthand for "client has every part" - see `webapi/Refresher.cpp`'s own comment on this).
- `EC_TAG_CLIENT_NEXT_REQUESTED_PART`/`_LAST_DOWNLOADING_PART` - which part this client will request next / was last seen
  downloading.

- **Priority**: Low
- **Effort**: Medium

### `Search.ts` (`SearchResult`) - undecoded `EC_TAG_SEARCHFILE_*` fields

- `EC_TAG_SEARCHFILE_CLIENT_ID`/`_CLIENT_PORT` - the result's own source client, for direct sourcing without a further lookup.
- `EC_TAG_SEARCHFILE_DIRECTORY` - the directory this result lives in on its source.
- `EC_TAG_SEARCH_BROWSE_STATUS` - a browse ("View Files") search's own richer lifecycle discriminator (browsing/finished/failed),
  reported alongside the normal `_LIFECYCLE_STATE`/`_PERCENT` `SearchSession.progress()` already decodes. Needs checking whether
  `ECSearchLifecycleState`'s existing states already cover this for a browse session (`Friends. browseSharedFiles()`'s result) or
  whether real information is lost by not reading it separately - not confirmed either way yet.

- **Priority**: Low
- **Effort**: Low

## Hardening

Result of a robustness review of the library against hostile or faulty peers, and against misuse that could harm `amuled` or another
TS client (2026-09-19). What is broken today is in `ISSUES.md`; below is what does not exist yet. Three defects found by the same
review (a throwing `notification` listener stopping the read loop, a decode error leaving the connection half-alive, `reconnect()`
not destroying the previous socket) were fixed instead of listed, see CHANGELOG.md's 2.30.1 entry, and so was outbound input
validation (NUL in strings, request size, `http:`/`https:` only for the URLs the daemon fetches), see CHANGELOG.md's 2.31.0 entry,
and so was the pairing of requests with replies (atomic `request()` with a timeout), see CHANGELOG.md's 2.32.0 entry, the handling
of a failed authentication (socket closed, no endless reconnection on a refused password), see CHANGELOG.md's 2.33.0 entry, the
receive-side limits plus a decoder fuzz test, see CHANGELOG.md's 3.1.0 entry, refusing a non-loopback `host` without an explicit
opt-in, `AlternateNamesCache` hardening, read-only mode, and request pacing, see CHANGELOG.md's `[Unreleased]` section. Every entry
from this review is now fixed.

Priorities assumed the worst case for a package published on npm rather than any one deployment: the daemon may be reached over a
network and be hostile or impersonated, the session can be intercepted, callers may forward untrusted input, and peers of the
ed2k/Kad network control much of the data coming back.

### TypeScript above 6.0: lift the Dependabot ignore once typescript-eslint follows

`typescript` is pinned to `~6.0.3` and `.github/dependabot.yml` ignores its minor and major updates, because `typescript-eslint`
(8.70.0 at the time of writing) accepts `typescript` below 6.1.0 only: with TypeScript 7 `npm ci` fails with ERESOLVE, and forcing
it would run the type-aware lint rules on a TypeScript their parser does not support. Nothing will announce that this has changed.
When a new `typescript-eslint` comes (Dependabot proposes them in the grouped development-dependencies pull request), check what it
accepts with `npm view typescript-eslint peerDependencies.typescript`; once the range covers a newer TypeScript, remove the
`typescript` rule from `.github/dependabot.yml` and raise the range in `package.json`.

- **Priority**: Low
- **Effort**: Low

## Upstream C++ sync gaps

Generated by `scripts/amule-cpp-sync.mjs` on 2026-12-16 comparing C++ `origin/master` (`109fe1b4b`) against `amule-ec-ts` v4.3.3
(`72b895d`), baseline `0beaff37c` (2026-11-17, 357 commits). Only items not already tracked elsewhere in `TODO.md` are listed below.

**`git pull` / `amuled` rebuild safe without changes to `amule-ec-ts`: YES** (6 non-blocking follow-up(s) listed below).

### High-priority follow-ups (behavior changes & live verification)

- [ ] `dc4c47a71` (2026-12-10) feat(logging): replace verbose logging with a runtime log level (#2819) — add
      `EC_TAG_CORETW_LOG_LEVEL` (replaces/extends `EC_TAG_CORETW_VERBOSE`).
- [ ] Run a live smoke test against rebuilt `amuled` (`109fe1b4b`) covering SRP-6a/AEAD auth, file-list detail levels, categories,
      and preferences (`dc4c47a71`, `ce87e002c`, `f43a60d22`, `be21708e6`, `43c73ab14`, `09ee78a64`).

- **Priority**: High
- **Effort**: Low

### Medium-priority follow-ups (guards, optional extensions & blind spots)

- [ ] `ce87e002c` (2026-12-12) feat(webapi): let POST /shared_reload look again at one shared folder (#2839) — touches
      `EC_OP_FAILED`, `EC_TAG_SHAREDDIR`, `EC_TAG_STRING`.
- [ ] `f43a60d22` (2026-12-12) fix(ec): reject unsupported detail levels in file-list requests (#2773) — touches `EC_OP_FAILED`,
      `EC_OP_GET_DLOAD_QUEUE`, `EC_OP_GET_SHARED_FILES`, `EC_OP_GET_UPDATE`, `EC_OP_SHARED_FILES`, `EC_TAG_DETAIL_LEVEL`, ....
- [ ] `be21708e6` (2026-12-08) feat(prefs): refuse an IPv6 bind address, say when it keeps IPv6 off (#2776).
- [ ] `43c73ab14` (2026-12-08) fix(ec): refuse categories past the GUI's limit of 99 (#2766) — touches `EC_OP_FAILED`,
      `EC_TAG_CATEGORY_PATH`, `EC_TAG_STRING`.
- [ ] `09ee78a64` (2026-11-20) fix(ec): isolate filtered file polls from removal tracking (#2575) — touches `EC_OP_DLOAD_QUEUE`,
      `EC_OP_GET_SHARED_FILES`, `EC_OP_SHARED_FILES`, `EC_TAG_FILE_REMOVED`, `EC_TAG_KNOWNFILE`, `EC_TAG_PARTFILE`.
- [ ] Decode reply-side tags in `Search.ts` currently written only in requests (10, emitted by `src/ExternalConn.cpp`):
      `EC_TAG_SEARCH_MIN_SIZE` (0x0703), `EC_TAG_SEARCH_MAX_SIZE` (0x0704), `EC_TAG_SEARCH_FILE_TYPE` (0x0705),
      `EC_TAG_SEARCH_EXTENSION` (0x0706), `EC_TAG_SEARCH_AVAILABILITY` (0x0707), `EC_TAG_SEARCH_MIN_LENGTH` (0x071C),
      `EC_TAG_SEARCH_CODEC` (0x071D), `EC_TAG_SEARCH_TITLE` (0x071E), `EC_TAG_SEARCH_ALBUM` (0x071F), `EC_TAG_SEARCH_ARTIST`
      (0x0720).

- **Priority**: Medium
- **Effort**: Low

### Low-priority follow-ups (additive protocol enum entries)

- [ ] **Status.ts / ConnState** (2): `EC_TAG_IPV6_STATE` (0x0037), `EC_TAG_IPV6_PUBLIC_IP` (0x0038).
- [ ] **Update.ts / Clients** (3): `EC_TAG_CLIENT_NEXT_ASK_AT` (0x0636), `EC_TAG_CLIENT_CONNECTION_ROUTE` (0x0637),
      `EC_TAG_CLIENT_USER_IPV6` (0x0638).
- [ ] **Preferences.ts** (4): `EC_TAG_GENERAL_PCP_AVAILABLE` (0x120A), `EC_TAG_GENERAL_NATT_UTP_AVAILABLE` (0x120B),
      `EC_TAG_GENERAL_NATT_QUIC_AVAILABLE` (0x120C), `EC_TAG_CONN_NATT_PREFERRED_TRANSPORT` (0x131D).
- [ ] **Kad.ts (Buddy diagnostics)** (24): `EC_TAG_KAD_BUDDY_OWN_RENDEZVOUS_RECEIVED` (0x2243),
      `EC_TAG_KAD_BUDDY_OWN_RENDEZVOUS_MALFORMED` (0x2244), `EC_TAG_KAD_BUDDY_OWN_RENDEZVOUS_NO_SHARED_TRANSPORT` (0x2245),
      `EC_TAG_KAD_BUDDY_OWN_RENDEZVOUS_ACCEPTED` (0x2246), `EC_TAG_KAD_BUDDY_OWN_RENDEZVOUS_CONNECTED` (0x2247),
      `EC_TAG_KAD_BUDDY_OWN_REQUESTED_RENDEZVOUS_STARTED` (0x2248), `EC_TAG_KAD_BUDDY_OWN_REQUESTED_RENDEZVOUS_SENT` (0x2249),
      `EC_TAG_KAD_BUDDY_OWN_REQUESTED_RENDEZVOUS_PUNCHED` (0x224A), `EC_TAG_KAD_BUDDY_OWN_REQUESTED_RENDEZVOUS_FALLBACK_DIALS`
      (0x224B), `EC_TAG_KAD_BUDDY_OWN_REQUESTED_RENDEZVOUS_CONNECTED` (0x224C),
      `EC_TAG_KAD_BUDDY_OWN_REQUESTED_RENDEZVOUS_TIMED_OUT` (0x224D), `EC_TAG_KAD_BUDDY_OWN_REQUESTED_RENDEZVOUS_NO_RENDEZVOUS`
      (0x224E), `EC_TAG_KAD_BUDDY_NATT_DIRECT_SERVED_RECEIVED` (0x224F), `EC_TAG_KAD_BUDDY_NATT_DIRECT_SERVED_NO_SHARED_TRANSPORT`
      (0x2250), `EC_TAG_KAD_BUDDY_NATT_DIRECT_SERVED_ACCEPTED` (0x2251), `EC_TAG_KAD_BUDDY_NATT_DIRECT_SERVED_CONNECTED` (0x2252),
      `EC_TAG_KAD_BUDDY_NATT_DIRECT_REQUESTED_STARTED` (0x2253), `EC_TAG_KAD_BUDDY_NATT_DIRECT_REQUESTED_SENT` (0x2254),
      `EC_TAG_KAD_BUDDY_NATT_DIRECT_REQUESTED_PUNCHED` (0x2255), `EC_TAG_KAD_BUDDY_NATT_DIRECT_REQUESTED_FALLBACK_DIALS` (0x2256),
      `EC_TAG_KAD_BUDDY_NATT_DIRECT_REQUESTED_CONNECTED` (0x2257), `EC_TAG_KAD_BUDDY_NATT_DIRECT_REQUESTED_TIMED_OUT` (0x2258),
      `EC_TAG_KAD_BUDDY_OWN_REQUESTED_RENDEZVOUS_FAILED` (0x2259), `EC_TAG_KAD_BUDDY_NATT_DIRECT_REQUESTED_FAILED` (0x225A).

- **Priority**: Low
- **Effort**: Medium

### Low-priority follow-ups (declared tags active in C++ but unused in `amule-ec-ts`)

- [ ] **ECConnection.ts / Auth** (1): `EC_TAG_CAN_CHAT` (0x0016).
- [ ] **Status.ts** (3): `EC_TAG_STATS_KAD_DISTRIBUTION` (0x021E), `EC_TAG_STATS_BUDDY_SERVED` (0x0225),
      `EC_TAG_STATS_BUDDY_SERVED_LIMIT` (0x0226).
- [ ] **Servers.ts** (1): `EC_TAG_SERVER_UPDATE_BUSY` (0x0513).
- [ ] **Update.ts / Clients** (2): `EC_TAG_CLIENT_CONTACT_ROUTE` (0x0634), `EC_TAG_CLIENT_FROM_MASK` (0x0635).
- [ ] **Search.ts** (2): `EC_TAG_SEARCH_STATUS` (0x0708), `EC_TAG_SEARCH_REF` (0x070F).
- [ ] **Preferences.ts** (20): `EC_TAG_CONN_ADDRESS_FAMILIES` (0x131A), `EC_TAG_CONN_ADVERTISE_IPV6` (0x131B),
      `EC_TAG_CONN_ADVERTISE_IPV6_MODE` (0x131C), `EC_TAG_MSGFILTER_ADVANCED` (0x140A), `EC_TAG_MSGFILTER_CAPTCHA` (0x140B),
      `EC_TAG_EXTERNALCONN_ENABLED` (0x150C), `EC_TAG_EXTERNALCONN_ADDRESS` (0x150D), `EC_TAG_EXTERNALCONN_INTERFACE` (0x150E),
      `EC_TAG_EXTERNALCONN_PORT` (0x150F), `EC_TAG_EXTERNALCONN_UPNP` (0x1510), `EC_TAG_EXTERNALCONN_REQUIRE_ENCRYPTION` (0x1511),
      `EC_TAG_EXTERNALCONN_PASSWD_SET` (0x1512), `EC_TAG_EXTERNALCONN_PASSWD` (0x1513), `EC_TAG_SERVERS_URL_LIST` (0x1704),
      `EC_TAG_SERVERS_ED2K_ACCELERATED_PUBLICATION` (0x170D), `EC_TAG_FILES_SHARED_REVERIFY_DAYS` (0x1816),
      `EC_TAG_FILES_MEDIA_METADATA_AVAILABLE` (0x1817), `EC_TAG_DIRECTORIES_ALLOWED_ROOTS` (0x1A09), `EC_TAG_KADEMLIA_PROTOCOL10`
      (0x1E02), `EC_TAG_KADEMLIA_STRICT_AICH_PUBLISHERS` (0x1E03).
- [ ] **Kad.ts (Buddy diagnostics)** (48): `EC_TAG_KAD_BUDDY` (0x2200), `EC_TAG_KAD_BUDDY_PENDING` (0x2201),
      `EC_TAG_KAD_BUDDY_SERVING_REQUESTS` (0x2210), `EC_TAG_KAD_BUDDY_SERVING_OFFERED` (0x2211),
      `EC_TAG_KAD_BUDDY_SERVING_REFUSED_FIREWALLED` (0x2212), `EC_TAG_KAD_BUDDY_SERVING_REFUSED_FULL` (0x2213),
      `EC_TAG_KAD_BUDDY_SERVING_REFUSED_CONFLICT` (0x2214), `EC_TAG_KAD_BUDDY_SERVING_RATE_LIMITED` (0x2215),
      `EC_TAG_KAD_BUDDY_SERVING_OFFERS_EXPIRED` (0x2216), `EC_TAG_KAD_BUDDY_SERVING_OFFERS_SUPERSEDED` (0x2217),
      `EC_TAG_KAD_BUDDY_SERVING_STARTED` (0x2218), `EC_TAG_KAD_BUDDY_SERVING_RELEASED_EXTRA` (0x2219),
      `EC_TAG_KAD_BUDDY_SERVING_ENDED` (0x221A), `EC_TAG_KAD_BUDDY_SERVING_TIMED_OUT` (0x221B), `EC_TAG_KAD_BUDDY_SERVING_SECONDS`
      (0x221C), `EC_TAG_KAD_BUDDY_SERVING_CALLBACKS` (0x2220), `EC_TAG_KAD_BUDDY_SERVING_CALLBACK_BYTES` (0x2221),
      `EC_TAG_KAD_BUDDY_SERVING_CALLBACKS_NO_BUDDY` (0x2222), `EC_TAG_KAD_BUDDY_SERVING_CALLBACKS_MISMATCHED` (0x2223),
      `EC_TAG_KAD_BUDDY_SERVING_CALLBACKS_RATE_LIMITED` (0x2224), `EC_TAG_KAD_BUDDY_SERVING_REASKS` (0x2225),
      `EC_TAG_KAD_BUDDY_SERVING_REASK_BYTES` (0x2226), `EC_TAG_KAD_BUDDY_SERVING_REASKS_NO_BUDDY` (0x2227),
      `EC_TAG_KAD_BUDDY_SERVING_REASKS_MISMATCHED` (0x2228), `EC_TAG_KAD_BUDDY_SERVING_REASKS_MALFORMED` (0x2229),
      `EC_TAG_KAD_BUDDY_SERVING_RELAY_BYTES_PEAK` (0x222A), `EC_TAG_KAD_BUDDY_SERVING_CALLBACK_REQUESTS_PEAK` (0x222B),
      `EC_TAG_KAD_BUDDY_SERVING_OFFERS_DUPLICATE` (0x222C), `EC_TAG_KAD_BUDDY_SERVING_OFFERS_EVICTED` (0x222D),
      `EC_TAG_KAD_BUDDY_SERVING_REFUSED_SAME_IP` (0x222E), `EC_TAG_KAD_BUDDY_SERVING_REQUESTS_NATT` (0x222F),
      `EC_TAG_KAD_BUDDY_OWN_SEARCHES` (0x2230), `EC_TAG_KAD_BUDDY_OWN_REQUESTS` (0x2231), `EC_TAG_KAD_BUDDY_OWN_REQUESTS_SKIPPED`
      (0x2232), `EC_TAG_KAD_BUDDY_OWN_OFFERS` (0x2233), `EC_TAG_KAD_BUDDY_OWN_CONNECT_ATTEMPTS` (0x2234),
      `EC_TAG_KAD_BUDDY_OWN_CONNECT_FAILURES` (0x2235), `EC_TAG_KAD_BUDDY_OWN_CONNECTED` (0x2236), `EC_TAG_KAD_BUDDY_OWN_ENDED`
      (0x2237), `EC_TAG_KAD_BUDDY_OWN_TIMED_OUT` (0x2238), `EC_TAG_KAD_BUDDY_OWN_SECONDS` (0x2239), `EC_TAG_KAD_BUDDY_OWN_CALLBACKS`
      (0x223A), `EC_TAG_KAD_BUDDY_OWN_REASKS` (0x223B), `EC_TAG_KAD_BUDDY_OWN_NEEDED_SECONDS` (0x223C),
      `EC_TAG_KAD_BUDDY_OWN_MISSING_SECONDS` (0x223D), `EC_TAG_KAD_BUDDY_SERVING_CALLBACKS_OVER_BUDGET` (0x2240),
      `EC_TAG_KAD_BUDDY_SERVING_REASKS_OVER_BUDGET` (0x2241), `EC_TAG_KAD_BUDDY_OWN_SEARCHES_HELD` (0x2242).

- **Priority**: Low
- **Effort**: Medium

### Low-priority upstream additive commits since last sync

- `1bcc7b03d` (2026-12-12) perf(ec): keep the per-connection tag cache in one flat vector per object (#2847)
- `6cc225c91` (2026-12-12) feat(gui): show the startup splash while amulegui loads the file list (#2846)
- `94a747118` (2026-12-12) fix(gui): let amulegui wait for a slow first update (#2842)
- `d4ec5d8ef` (2026-12-10) feat(logging): give real problems in status-bar log lines a WARN or ERROR severity (#2815)
- `42652d4c4` (2026-12-07) feat(natt): tell a requester its NAT-T request will not be served (#2762)
- `f93bb0704` (2026-12-03) feat(ipv6): show why our IPv6 address is or is not advertised (#2717)
- `a9d94c9c9` (2026-12-01) feat(natt): ask a Kad type 6 source directly for a NAT-T rendezvous (#2690)
- `010d4d752` (2026-12-01) feat(natt): choose the preferred NAT-T transport in every UI (#2694)
- `36e303187` (2026-11-30) feat(natt): serve a direct NAT-T request to our type 6 record (#2674)
- `b1053c372` (2026-11-28) fix(natt): report the Kad buddy rendezvous and when an attempt ends (#2664)
- `305090938` (2026-11-27) feat(natt): ask a Kad source's buddy for a rendezvous when nothing else reaches it (#2643)
- `159e0c066` (2026-11-26) feat(natt): punch a requester our Kad buddy forwards a rendezvous for (#2628)
- `ecda5ff29` (2026-11-23) fix(kad): report UDP as firewalled until the test result is verified (#2599)
- `62c79f2a6` (2026-11-23) feat(ec): show a peer's IPv6 address in amulegui and amuleapi (#2598)
- `562b568e4` (2026-11-23) feat(pcp): open an inbound IPv6 pinhole through PCP (#2556)
- `aeaa01cfb` (2026-11-19) feat(clients): show how each connection was made, keep A4AF origins per file (#2561)
- `8c8011a24` (2026-11-18) fix(download): keep sources after a corrupt part, budget requests per peer, show the next ask (#2551)

- **Priority**: Low
- **Effort**: Low

## How to create a PR for a new release

1. **Create and switch to a dedicated working branch**:

   ```bash
   git switch -c <branch-name>
   ```

1. **Bump version, document changes, and lint**:

   ```bash
   npm version patch --no-git-tag-version    # or minor / major
   code CHANGELOG.md                         # document changes under the new version header
   npm run lint:fix                          # auto-fix linting and formatting across markdown and code
   ```

1. **Commit and push branch to origin**:

   ```bash
   git add --all
   git commit -m "<commit message>"
   git push -u origin HEAD
   ```

1. **Create PR and monitor CI checks**:

   ```bash
   gh pr create --fill
   gh pr checks --watch
   ```

1. **Merge the PR** (squash commits, delete local/remote branch, and return to synced `master`):

   ```bash
   gh pr merge --squash --delete-branch
   ```

1. **Tag the release on master**:

   ```bash
   git tag v<new-version>
   git push origin v<new-version>
   ```

## How to publish on npm

Publishing to npm uses GitHub Actions with OIDC and Sigstore provenance (no long-lived secrets in repository), combined with npm
_staged publishing_ requiring two-factor authentication (2FA) to approve:

1. **Prerequisites**: Ensure the release is tagged, pushed to origin, and matches `package.json`:

   ```bash
   npm run check-versions -- vX.Y.Z
   git push origin vX.Y.Z
   ```

1. **Trigger the publish workflow** on the tag (`vX.Y.Z`, branches are refused):

   ```bash
   gh workflow run publish.yml --ref vX.Y.Z
   ```

   Or on GitHub: Actions -> "Publish to npm" -> "Run workflow" -> select tag

1. **Monitor the workflow**:

   ```bash
   gh run list --workflow=publish.yml --limit 1
   gh run watch
   ```

1. **Approve the staged release** (requires 2FA / WebAuthn key):

   ```bash
   npm stage list
   npm stage approve <stage-id>
   ```

   **Or via Web**: Navigate to [npmjs.com Staged Packages](https://www.npmjs.com/settings/aubin_mahe/staged-packages) and click
   **Approve**.
