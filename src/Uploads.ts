import { debuglog } from "node:util";
import type { ECConnection } from "./ECConnection.js";
import type { ECFetchable } from "./ECFetchable.js";
import { ECPacket } from "./ECPacket.js";
import { ECOpcode } from "./ECOpcode.js";
import { ECTagNames } from "./ECTagNames.js";
import { ECDetailLevel } from "./ECDetailLevel.js";
import type { ECTag } from "./ECTags.js";
import { ECUInt8Tag, ECUInt32Tag, ECHash16Tag, ECStringTag } from "./ECTags.js";
import { ipFromUint32 } from "./Update.js";

const debug = debuglog("amule-ec:uploads");

/**
 * A client's `EC_TAG_CLIENT_SOFTWARE` value - the ed2k protocol's client-software identifier.
 */
export enum ECClientSoftware {
   SO_EMULE = 0,
   SO_CDONKEY = 1,
   SO_LXMULE = 2,
   SO_AMULE = 3,
   SO_SHAREAZA = 4,
   SO_EMULEPLUS = 5,
   SO_HYDRANODE = 6,
   SO_NEW2_MLDONKEY = 0x0a,
   SO_LPHANT = 0x14,
   SO_NEW2_SHAREAZA = 0x28,
   SO_EDONKEYHYBRID = 0x32,
   SO_EDONKEY = 0x33,
   SO_MLDONKEY = 0x34,
   SO_OLDEMULE = 0x35,
   SO_UNKNOWN = 0x36,
   SO_NEW_SHAREAZA = 0x44,
   SO_NEW_MLDONKEY = 0x98,
   SO_COMPAT_UNK = 0xff,
}

/**
 * A peer's decoded eMuleAI vendor capability bits (`EC_TAG_CLIENT_MOD_CAPABILITIES`, the wire form
 * of `CT_MOD_MISCOPTIONS`) - confirmed against `PeerCapabilities.h`'s `CPeerCapabilities`: already
 * masked to the five defined bits server-side, so no reserved/unknown bit ever reaches here. An
 * absent tag and an all-zero one mean the same thing upstream (eMuleAI omits the handshake tag
 * entirely when its word is zero, and so does a daemon predating this tag) - decoded the same way
 * here, as every flag false, rather than `undefined`.
 */
export class ClientModCapabilities {
   public constructor(
      /**
       * Extended source exchange with variable source info.
       */
      public readonly extendedSourceExchange: boolean,
      /**
       * Legacy uTP NAT traversal (simple UDP traversal through NATs).
       */
      public readonly natTraversal: boolean,
      public readonly ipv6: boolean,
      /**
       * Vendor buddy-info pull.
       */
      public readonly buddyInfoPull: boolean,
      /**
       * QUIC NAT-T data transport.
       */
      public readonly natTraversalQuic: boolean,
   ) {}
}

const MOD_MISCOPT_EXTENDED_XS = 0x01n;
const MOD_MISCOPT_NAT_TRAVERSAL = 0x02n;
const MOD_MISCOPT_IPV6 = 0x04n;
const MOD_MISCOPT_SERVING_BUDDY_PULL = 0x08n;
const MOD_MISCOPT_NAT_TRAVERSAL_QUIC = 0x10n;

/**
 * Decodes a raw `EC_TAG_CLIENT_MOD_CAPABILITIES` word into its five named flags. Takes the bits
 * rather than the tag itself so a caller that must tell "absent" apart from "present and zero"
 * (an `EC_OP_GET_UPDATE` diff - see `Update.ts`'s `ClientUpdate`) can do that check first; one that
 * doesn't need the distinction (`Uploads.fetch()`'s full snapshot) can default to `0n` inline.
 */
export function parseClientModCapabilities(bits: bigint): ClientModCapabilities {
   return new ClientModCapabilities(
      (bits & MOD_MISCOPT_EXTENDED_XS) !== 0n,
      (bits & MOD_MISCOPT_NAT_TRAVERSAL) !== 0n,
      (bits & MOD_MISCOPT_IPV6) !== 0n,
      (bits & MOD_MISCOPT_SERVING_BUDDY_PULL) !== 0n,
      (bits & MOD_MISCOPT_NAT_TRAVERSAL_QUIC) !== 0n,
   );
}

/**
 * One EC_TAG_CLIENT entry from an EC_OP_ULOAD_QUEUE reply.
 *
 * EC_TAG_CLIENT's own data is the client's internal
 * ECID (`CECTag(EC_TAG_CLIENT, client->ECID())`), not its user hash - the
 * hash and the other properties used below are children, added
 * unconditionally before the `detail_level == EC_DETAIL_UPDATE`
 * early-return (via `AddDiffTag`, which only omits a tag when called with a
 * non-null `CValueMap` - Uploads.fetch() never passes one, only the
 * `EC_OP_GET_UPDATE` incremental-poll path does), so they are all present at
 * the EC_DETAIL_CMD level requested by Uploads.fetch(). The uploaded file's
 * name (EC_TAG_PARTFILE_NAME) and its ECID's own presence
 * (EC_TAG_CLIENT_UPLOAD_FILE, see `uploadFileEcid`'s doc) are the two
 * exceptions decoded here with different rules.
 */
export class UploadClient {
   public readonly hash: string;
   public readonly name: string;
   public readonly software: bigint;
   /**
    * Version-only string the daemon composes itself (e.g. "v0.50a", never the software name -
    * see `softwareText` for that) - EC_TAG_CLIENT_SOFT_VER_STR, the same source
    * ClientUpdate.softwareVersion (Update.ts) reads for EC_OP_GET_UPDATE.
    */
   public readonly softwareVersion: string;
   public readonly speedUp: bigint;
   public readonly sessionUp: bigint;
   public readonly totalUp: bigint;
   public readonly uploadState: bigint;
   public readonly fileName: string | undefined;
   /**
    * The client's internal ECID - EC_TAG_CLIENT's own data (see class doc).
    */
   public readonly ecid: bigint;
   /**
    * The uploaded file's own internal ECID - EC_TAG_CLIENT_UPLOAD_FILE's own data, `0n` when the
    * client has no upload file assigned (`client->GetUploadFile()` is null). Confirmed against
    * `ECSpecialCoreTags.cpp:485-491`: unlike `hash` (the client's user hash), the file itself is
    * only ever identified here by ECID, not by hash - correlate against `SharedFile.ecid`
    * (`SharedFiles.files`) to resolve the hash needed by `SharedFiles.searchKadNotes()`. Added
    * unconditionally too, but from the branch *after* the early-return (either the file's real
    * ECID or the explicit `0` sentinel) rather than the block above it.
    */
   public readonly uploadFileEcid: bigint;
   /**
    * The peer's IPv4 address - `EC_TAG_CLIENT_USER_IP`, added unconditionally in the same block as
    * `name`/`hash`. `"0.0.0.0"` when the daemon holds none, which is also what an IPv6-only peer
    * reads as. With `userPort`, what `Chat.sendToAddress()` takes to open a conversation.
    */
   public readonly userIp: string;
   /**
    * The peer's TCP port - `EC_TAG_CLIENT_USER_PORT`, see `userIp`.
    */
   public readonly userPort: bigint;
   /**
    * Whether this client holds the upload slot reserved for a friend - `EC_TAG_CLIENT_FRIEND_SLOT`
    * (`client->GetFriendSlot()`), distinct from friends-list membership
    * (`EC_TAG_CLIENT_IS_FRIEND`, decoded as `ClientUpdate.isFriend` in `Update.ts`, not exposed
    * here). Confirmed against `CEC_UpDownClient_Tag` in `ECSpecialCoreTags.cpp`: added
    * unconditionally, alongside every other field read above, so it's present at the same
    * `EC_DETAIL_CMD` level `Uploads.fetch()` already requests.
    */
   public readonly friendSlot: boolean;
   /**
    * Whether the daemon holds a live, actually-connected socket to this peer right now
    * (`EC_TAG_CLIENT_CONNECTED`, `client->IsConnected()`) - distinct from this client merely
    * existing in the upload queue, which only means contact was attempted, possibly against a peer
    * that can never be reached. Absent on a daemon predating this tag, decoded as `false` then -
    * indistinguishable from "not connected" either way, since neither carries a live socket.
    */
   public readonly connected: boolean;
   /**
    * The peer's eMuleAI vendor capabilities (`EC_TAG_CLIENT_MOD_CAPABILITIES`) - see
    * ClientModCapabilities's doc.
    */
   public readonly modCapabilities: ClientModCapabilities;
   /**
    * Unix timestamp (seconds) when a queued peer entered the upload queue, `0n`
    * when not queued - `EC_TAG_CLIENT_UPLOAD_WAIT_STARTED_AT`.
    */
   public readonly uploadWaitStartedAt: bigint | undefined;
   /**
    * Unix timestamp (seconds) of a queued peer's last upload request (re-ask), `0n`
    * when none - `EC_TAG_CLIENT_LAST_UPLOAD_REQUEST_AT`.
    */
   public readonly lastUploadRequestAt: bigint | undefined;
   /**
    * Failed connection or callback attempts on this peer's upload turns since its
    * last re-ask - `EC_TAG_CLIENT_UPLOAD_TURN_FAILURES`.
    */
   public readonly uploadTurnFailures: number | undefined;

   public constructor(tag: ECTag) {
      const hashTag = tag.findChild(ECTagNames.EC_TAG_CLIENT_HASH);
      this.hash = hashTag instanceof ECHash16Tag ? Buffer.from(hashTag.value).toString("hex") : "(unknown hash)";
      this.name = tag.childString(ECTagNames.EC_TAG_CLIENT_NAME) ?? "(unknown name)";
      this.software = tag.childInt(ECTagNames.EC_TAG_CLIENT_SOFTWARE) ?? 0n;
      this.softwareVersion = tag.childString(ECTagNames.EC_TAG_CLIENT_SOFT_VER_STR) ?? "";
      this.speedUp = tag.childInt(ECTagNames.EC_TAG_CLIENT_UP_SPEED) ?? 0n;
      this.sessionUp = tag.childInt(ECTagNames.EC_TAG_CLIENT_UPLOAD_SESSION) ?? 0n;
      this.totalUp = tag.childInt(ECTagNames.EC_TAG_CLIENT_UPLOAD_TOTAL) ?? 0n;
      this.uploadState = tag.childInt(ECTagNames.EC_TAG_CLIENT_UPLOAD_STATE) ?? 0n;
      this.fileName = tag.childString(ECTagNames.EC_TAG_PARTFILE_NAME);
      this.ecid = tag.intValue ?? 0n;
      this.uploadFileEcid = tag.childInt(ECTagNames.EC_TAG_CLIENT_UPLOAD_FILE) ?? 0n;
      this.userIp = ipFromUint32(tag.childInt(ECTagNames.EC_TAG_CLIENT_USER_IP) ?? 0n);
      this.userPort = tag.childInt(ECTagNames.EC_TAG_CLIENT_USER_PORT) ?? 0n;
      this.friendSlot = (tag.childInt(ECTagNames.EC_TAG_CLIENT_FRIEND_SLOT) ?? 0n) !== 0n;
      this.connected = (tag.childInt(ECTagNames.EC_TAG_CLIENT_CONNECTED) ?? 0n) !== 0n;
      this.modCapabilities = parseClientModCapabilities(tag.childInt(ECTagNames.EC_TAG_CLIENT_MOD_CAPABILITIES) ?? 0n);
      this.uploadWaitStartedAt = tag.childInt(ECTagNames.EC_TAG_CLIENT_UPLOAD_WAIT_STARTED_AT);
      this.lastUploadRequestAt = tag.childInt(ECTagNames.EC_TAG_CLIENT_LAST_UPLOAD_REQUEST_AT);
      const failures = tag.childInt(ECTagNames.EC_TAG_CLIENT_UPLOAD_TURN_FAILURES);
      this.uploadTurnFailures = failures === undefined ? undefined : Number(failures);
   }

   /**
    * Human-readable software name, mirroring `GetSoftName()`.
    * Unlike `softwareVersion` (the version-only EC_TAG_CLIENT_SOFT_VER_STR string, e.g. "v0.50a"),
    * the daemon never sends this name as text over EC - only the raw `software` code - so it is
    * decoded client-side from `ECClientSoftware`.
    */
   public get softwareText(): string {
      const software: ECClientSoftware = Number(this.software);
      switch (software) {
         case ECClientSoftware.SO_OLDEMULE:
         case ECClientSoftware.SO_EMULE:
            return "eMule";
         case ECClientSoftware.SO_CDONKEY:
            return "cDonkey";
         case ECClientSoftware.SO_LXMULE:
            return "(l/x)Mule";
         case ECClientSoftware.SO_AMULE:
            return "aMule";
         case ECClientSoftware.SO_SHAREAZA:
         case ECClientSoftware.SO_NEW_SHAREAZA:
         case ECClientSoftware.SO_NEW2_SHAREAZA:
            return "Shareaza";
         case ECClientSoftware.SO_EMULEPLUS:
            return "eMule+";
         case ECClientSoftware.SO_HYDRANODE:
            return "HydraNode";
         case ECClientSoftware.SO_MLDONKEY:
            return "Old MLDonkey";
         case ECClientSoftware.SO_NEW_MLDONKEY:
         case ECClientSoftware.SO_NEW2_MLDONKEY:
            return "New MLDonkey";
         case ECClientSoftware.SO_LPHANT:
            return "lphant";
         case ECClientSoftware.SO_EDONKEYHYBRID:
            return "eDonkeyHybrid";
         case ECClientSoftware.SO_EDONKEY:
            return "eDonkey";
         case ECClientSoftware.SO_UNKNOWN:
            return "Unknown";
         case ECClientSoftware.SO_COMPAT_UNK:
            return "eMule Compatible";
         default:
            return "";
      }
   }
}

/**
 * The upload queue, as returned by EC_OP_GET_ULOAD_QUEUE / EC_OP_ULOAD_QUEUE.
 */
export class Uploads implements ECFetchable {
   public clients: readonly UploadClient[] = [];

   public constructor(public readonly connection: ECConnection) {}

   public async fetch(): Promise<void> {
      const request = new ECPacket(ECOpcode.EC_OP_GET_ULOAD_QUEUE);
      request.add(new ECUInt8Tag(ECTagNames.EC_TAG_DETAIL_LEVEL, ECDetailLevel.EC_DETAIL_CMD));
      const reply = await this.connection.request(request);
      if (reply.opcode !== ECOpcode.EC_OP_ULOAD_QUEUE) {
         throw new Error(`Expected EC_OP_ULOAD_QUEUE, received opcode 0x${reply.opcode.toString(16)}.`);
      }
      this.clients = reply.tags
         .filter((tag) => {
            const name: ECTagNames = tag.name;
            return name === ECTagNames.EC_TAG_CLIENT;
         })
         .map((tag) => new UploadClient(tag));
      debug("fetch: %d client(s)", this.clients.length);
   }

   /**
    * Moves an uploading client to another of the daemon's downloads -
    * EC_OP_CLIENT_SWAP_TO_ANOTHER_FILE.
    *
    * Confirmed against ExternalConn.cpp's EC_OP_CLIENT_SWAP_TO_ANOTHER_FILE case: the
    * request carries two top-level tags, EC_TAG_CLIENT (the client's ECID,
    * plain uint32 - same tag name UploadClient.ecid reads, but as its own
    * data here rather than a child) and EC_TAG_PARTFILE (the target
    * download's MD4 hash, own data - same shape Downloads' PARTFILE_*
    * commands use). Silently no-ops if either doesn't resolve; always
    * replies EC_OP_NOOP.
    */
   public async swapClientToAnotherFile(clientEcid: bigint, fileHash: string): Promise<void> {
      const request = new ECPacket(ECOpcode.EC_OP_CLIENT_SWAP_TO_ANOTHER_FILE);
      request.add(new ECUInt32Tag(ECTagNames.EC_TAG_CLIENT, Number(clientEcid)));
      request.add(new ECHash16Tag(ECTagNames.EC_TAG_PARTFILE, new Uint8Array(Buffer.from(fileHash, "hex"))));
      const reply = await this.connection.request(request);
      if (reply.opcode !== ECOpcode.EC_OP_NOOP) {
         throw new Error(`Expected EC_OP_NOOP, received opcode 0x${reply.opcode.toString(16)}.`);
      }
      debug("swapClientToAnotherFile: clientEcid=%s, fileHash=%s", clientEcid, fileHash);
   }

   /**
    * Bans a connected client for uploads - EC_OP_CLIENT_BAN.
    *
    * Added in aMule 3.3.0 (#2901). Requires server capability `EC_TAG_CAN_CLIENT_BAN`
    * (advertised in `remoteCapabilities.clientBan`). Ends any active upload slot held by
    * the client before banning it. Replies `EC_OP_NOOP` on success (including if already
    * banned) or `EC_OP_FAILED` + `EC_TAG_STRING` when no live client matches `clientEcid`.
    */
   public async banClient(clientEcid: bigint): Promise<void> {
      await this.setClientBan(clientEcid, true);
   }

   /**
    * Lifts an upload ban on a connected client - EC_OP_CLIENT_UNBAN.
    *
    * Added in aMule 3.3.0 (#2901). Requires server capability `EC_TAG_CAN_CLIENT_BAN`
    * (advertised in `remoteCapabilities.clientBan`). Leaves a currently uploading client
    * untouched if not banned. Replies `EC_OP_NOOP` on success or `EC_OP_FAILED` +
    * `EC_TAG_STRING` when no live client matches `clientEcid`.
    */
   public async unbanClient(clientEcid: bigint): Promise<void> {
      await this.setClientBan(clientEcid, false);
   }

   private async setClientBan(clientEcid: bigint, ban: boolean): Promise<void> {
      const opcode = ban ? ECOpcode.EC_OP_CLIENT_BAN : ECOpcode.EC_OP_CLIENT_UNBAN;
      const opName = ban ? "EC_OP_CLIENT_BAN" : "EC_OP_CLIENT_UNBAN";
      if (!this.connection.remoteCapabilities.clientBan) {
         throw new Error(`Server does not support ${opName} (EC_TAG_CAN_CLIENT_BAN not advertised).`);
      }
      const request = new ECPacket(opcode);
      request.add(new ECUInt32Tag(ECTagNames.EC_TAG_CLIENT, Number(clientEcid)));
      const reply = await this.connection.request(request);
      if (reply.opcode === ECOpcode.EC_OP_FAILED) {
         const reasonTag = reply.find(ECTagNames.EC_TAG_STRING);
         const fallback = ban ? `Failed to ban client ${clientEcid}.` : `Failed to unban client ${clientEcid}.`;
         const reason = reasonTag instanceof ECStringTag ? reasonTag.value : fallback;
         throw new Error(reason);
      }
      if (reply.opcode !== ECOpcode.EC_OP_NOOP) {
         throw new Error(`Expected EC_OP_NOOP, received opcode 0x${reply.opcode.toString(16)}.`);
      }
      debug("%s: clientEcid=%s", ban ? "banClient" : "unbanClient", clientEcid);
   }
}
