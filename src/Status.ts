import { debuglog } from "node:util";
import type { ECConnection } from "./ECConnection.js";
import type { ECFetchable } from "./ECFetchable.js";
import { ECPacket } from "./ECPacket.js";
import { ECOpcode } from "./ECOpcode.js";
import { ECTagNames } from "./ECTagNames.js";
import { ECDetailLevel } from "./ECDetailLevel.js";
import type { ECTag } from "./ECTags.js";
import { ECCustomTag, ECUInt8Tag, ECIPv4Tag, ECStringTag } from "./ECTags.js";
import { ipFromUint32 } from "./Update.js";
import { parseKadBuddyStats, type KadBuddyStats } from "./KadBuddyStats.js";

const debug = debuglog("amule-ec:status");

/**
 * IDs at/above this threshold are eD2k "High ID" (reachable directly); below it, "Low ID" (behind a firewall/NAT). Confirmed against https://github.com/amule-org/amule/blob/master/src/NetworkFunctions.h#L122.
 */
const HIGHEST_LOWID_ED2K_KAD = 16_777_216n;

/**
 * IPv6 advertising state emitted in `EC_TAG_IPV6_STATE` (0x0037) on
 * `EC_TAG_CONNSTATE` by `ENABLE_IPV6` cores - confirmed against
 * `EIPv6AdvertisingState` in `src/IPv6AdvertisingState.h` (aMule #2717).
 */
export enum ECIPv6AdvertisingState {
   IPV4_ONLY = 0,
   PROXY_ENABLED = 1,
   LISTENER_IPV4_ONLY = 2,
   NO_GLOBAL_IP = 3,
   NEVER = 4,
   CONTRADICTED = 5,
   PROBE_FAILED = 6,
   VERIFIED_BY_SERVER = 7,
   VERIFIED_BY_INBOUND_CONNECTION = 8,
   WAITING_FOR_PROBE = 9,
   UNVERIFIED = 10,
   ALWAYS_PROBE_FAILED = 11,
   ALWAYS = 12,
}

/**
 * Kad buddy connection state emitted in `EC_TAG_STATS_BUDDY_STATUS` (0x0214)
 * while Kad is connected - confirmed against `enum buddyState` in
 * `src/ClientList.h`.
 */
export enum ECBuddyStatus {
   DISCONNECTED = 0,
   CONNECTING = 1,
   CONNECTED = 2,
}

/**
 * Optional flags for `Status.fetch()`.
 */
export interface StatusFetchOptions {
   /**
    * Request the Kad contact-distribution histogram (`EC_TAG_STATS_KAD_DISTRIBUTION`,
    * #1743) on `EC_OP_STAT_REQ`. Off by default so normal polls stay compact.
    */
   includeKadDistribution?: boolean;
}

/**
 * Live snapshot of the daemon's status, combining two distinct EC
 * exchanges:
 *  - EC_OP_STAT_REQ / EC_OP_STATS: transfer rates and network-wide counts.
 *    Confirmed against Get_EC_Response_StatRequest
 *    (https://github.com/amule-org/amule/blob/master/src/ExternalConn.cpp#L839, EC_DETAIL_CMD
 *    case at line 871): the EC_TAG_STATS_* tags sit directly at the
 *    packet's top level (no wrapper tag, unlike EC_TAG_PARTFILE).
 *  - EC_OP_GET_CONNSTATE / EC_OP_MISC_DATA: connection state, current
 *    server, and ID. Confirmed against the EC_OP_GET_CONNSTATE case
 *    (ExternalConn.cpp:2364) and CEC_ConnState_Tag
 *    (ECSpecialCoreTags.cpp:140): a single EC_TAG_CONNSTATE tag whose own
 *    data is a bitmask (0x01 ED2K connected, 0x02 ED2K connecting, 0x04 Kad
 *    connected, 0x08 Kad firewalled, 0x10 Kad running), with EC_TAG_ED2K_ID
 *    and EC_TAG_SERVER (itself carrying EC_TAG_SERVER_NAME at EC_DETAIL_CMD,
 *    per CEC_Server_Tag's constructor at ECSpecialCoreTags.cpp:98) as
 *    children.
 *
 * fetch() issues both requests and merges them into this instance. The
 * connection-status-changed push notification (ECStatusMsgSource::
 * GetNextPacket, ExternalConn.cpp:3102) reuses the EC_OP_STATS opcode but
 * carries only an EC_TAG_CONNSTATE tag, built at EC_DETAIL_UPDATE - one
 * level below EC_DETAIL_CMD, so its EC_TAG_SERVER child (if any) stops at
 * ping/failed-count and never includes the server name (see
 * CEC_Server_Tag's switch, ECSpecialCoreTags.cpp:56-97). applyNotification()
 * only ever touches the connState-derived fields for that reason - it
 * leaves whatever fetch() last found for uploadSpeed/downloadSpeed/etc.
 * (and serverName) alone rather than blanking them out.
 */
export class Status implements ECFetchable {
   public uploadSpeed: bigint | undefined;
   public downloadSpeed: bigint | undefined;
   public uploadSpeedLimit: bigint | undefined;
   public downloadSpeedLimit: bigint | undefined;
   public uploadQueueLength: bigint | undefined;
   public totalSourceCount: bigint | undefined;
   public ed2kUsers: bigint | undefined;
   public kadUsers: bigint | undefined;
   public ed2kFiles: bigint | undefined;
   public kadFiles: bigint | undefined;
   public kadNodes: bigint | undefined;
   public ed2kConnected: boolean | undefined;
   public ed2kConnecting: boolean | undefined;
   public kadConnected: boolean | undefined;
   public kadFirewalled: boolean | undefined;
   public kadRunning: boolean | undefined;
   /**
    * The eD2k ID assigned by the connected server, if any (see class doc).
    */
   public ed2kId: bigint | undefined;
   /**
    * Effective network client ID (`EC_TAG_CLIENT_ID`, `CamuleApp::GetID()`):
    * Kad's public IP (LSB-first) when Kad is connected and open, otherwise the
    * eD2k server-assigned ID when connected, `1n` when Kad is connected and
    * firewalled, or `0n` when disconnected from both networks.
    */
   public clientId: bigint | undefined;
   /**
    * This node's 128-bit Kad ID as a 32-character lowercase hexadecimal string
    * (`EC_TAG_KAD_ID`), present only while Kad is running.
    */
   public kadId: string | undefined;
   /**
    * Unix timestamp (seconds) of when the current eD2k connection was established - only sent
    * while actually connected.
    */
   public ed2kConnectedSince: bigint | undefined;
   /**
    * Unix timestamp (seconds) of when Kad became connected - only sent while actually connected.
    */
   public kadConnectedSince: bigint | undefined;
   /**
    * True = Low ID (firewalled/NAT'd), false = High ID. Undefined when not connected to a server.
    */
   public hasLowId: boolean | undefined;
   /**
    * Name of the currently connected eD2k server, when available (see class doc).
    */
   public serverName: string | undefined;
   /**
    * IP address of the currently connected eD2k server, when available
    * (see class doc). EC_TAG_SERVER's own data is an EC_IPv4_t (IP +
    * port), not a wrapper around EC_TAG_SERVER_IP/EC_TAG_SERVER_PORT
    * children - confirmed against CEC_Server_Tag's status-report
    * constructor,
    * https://github.com/amule-org/amule/blob/master/src/ECSpecialCoreTags.cpp#L50
    * (`CECTag(EC_TAG_SERVER, EC_IPv4_t(server->GetIP(), server->GetPort()))`);
    * the separate IP/PORT child tags are only used by the other
    * CEC_Server_Tag constructor (preferences editing), not this one.
    */
   public serverIp: string | undefined;
   /**
    * Port of the currently connected eD2k server, alongside serverIp (see its doc).
    */
   public serverPort: number | undefined;
   /**
    * Free disk space (bytes) on the Temp/Incoming directories -
    * EC_TAG_STATS_TEMP_FREE_SPACE/EC_TAG_STATS_INCOMING_FREE_SPACE. Only
    * sent at EC_DETAIL_FULL, which fetch()'s stats request now uses.
    */
   public tempFreeSpace: bigint | undefined;
   public incomingFreeSpace: bigint | undefined;
   /**
    * CPU time in milliseconds consumed by the daemon process -
    * EC_TAG_STATS_CPU_MILLISECONDS. Added in aMule 3.3.0 (#2311).
    */
   public cpuMilliseconds: bigint | undefined;
   /**
    * Resident memory (RSS) in bytes used by the daemon process -
    * EC_TAG_STATS_RESIDENT_MEMORY_BYTES. Added in aMule 3.3.0 (#2311).
    */
   public residentMemoryBytes: bigint | undefined;
   /**
    * Number of active connections - EC_TAG_STATS_ACTIVE_CONNECTIONS.
    */
   public activeConnections: bigint | undefined;
   /**
    * Daemon uptime in seconds - EC_TAG_STATS_UPTIME_SECONDS.
    */
   public uptimeSeconds: bigint | undefined;
   /**
    * Session upload total in bytes - EC_TAG_STATS_SESSION_SENT_BYTES.
    */
   public sessionSentBytes: bigint | undefined;
   /**
    * Session download total in bytes - EC_TAG_STATS_SESSION_RECEIVED_BYTES.
    */
   public sessionReceivedBytes: bigint | undefined;
   /**
    * Lifetime upload total in bytes - EC_TAG_STATS_TOTAL_SENT_BYTES.
    */
   public totalSentBytes: bigint | undefined;
   /**
    * Lifetime download total in bytes - EC_TAG_STATS_TOTAL_RECEIVED_BYTES.
    */
   public totalReceivedBytes: bigint | undefined;
   /**
    * Upload protocol overhead rate in bytes/s - EC_TAG_STATS_UP_OVERHEAD.
    */
   public upOverhead: bigint | undefined;
   /**
    * Download protocol overhead rate in bytes/s - EC_TAG_STATS_DOWN_OVERHEAD.
    */
   public downOverhead: bigint | undefined;
   /**
    * Currently banned peer count - EC_TAG_STATS_BANNED_COUNT.
    */
   public bannedCount: bigint | undefined;
   /**
    * Number of locally shared files - EC_TAG_STATS_SHARED_FILE_COUNT.
    */
   public sharedFileCount: bigint | undefined;
   /**
    * Configured network enablement in preferences (bit 0 = ED2K, bit 1 = Kad) -
    * EC_TAG_NETWORKS_ENABLED.
    */
   public networksEnabled: { ed2k: boolean; kad: boolean } | undefined;
   /**
    * IPv6 advertising state - EC_TAG_IPV6_STATE (0x0037, #2717), present on
    * `ENABLE_IPV6` cores.
    */
   public ipv6State: ECIPv6AdvertisingState | undefined;
   /**
    * Chosen public IPv6 address as text (empty string when none) -
    * EC_TAG_IPV6_PUBLIC_IP (0x0038, #2717).
    */
   public ipv6PublicIp: string | undefined;
   /**
    * Firewalled Kad nodes currently served as buddy -
    * EC_TAG_STATS_BUDDY_SERVED (0x0225, #2457).
    */
   public buddyServed: bigint | undefined;
   /**
    * Configured maximum firewalled Kad nodes served as buddy -
    * EC_TAG_STATS_BUDDY_SERVED_LIMIT (0x0226, #2457).
    */
   public buddyServedLimit: bigint | undefined;
   /**
    * Raw wire-encoded Kad contact distribution histogram -
    * EC_TAG_STATS_KAD_DISTRIBUTION (0x021e, #1743), present when requested via
    * `fetch({ includeKadDistribution: true })`.
    */
   public kadDistribution: Uint8Array | undefined;
   /**
    * Whether Kad UDP is firewalled (`EC_TAG_STATS_KAD_FIREWALLED_UDP`),
    * present only while Kad is connected.
    */
   public kadFirewalledUdp: boolean | undefined;
   /**
    * Number of Kad indexed sources (`EC_TAG_STATS_KAD_INDEXED_SOURCES`),
    * present once the local Kad index is ready.
    */
   public kadIndexedSources: bigint | undefined;
   /**
    * Number of Kad indexed keywords (`EC_TAG_STATS_KAD_INDEXED_KEYWORDS`),
    * present once the local Kad index is ready.
    */
   public kadIndexedKeywords: bigint | undefined;
   /**
    * Number of Kad indexed notes (`EC_TAG_STATS_KAD_INDEXED_NOTES`),
    * present once the local Kad index is ready.
    */
   public kadIndexedNotes: bigint | undefined;
   /**
    * Kad indexed load counter (`EC_TAG_STATS_KAD_INDEXED_LOAD`),
    * present once the local Kad index is ready.
    */
   public kadIndexedLoad: bigint | undefined;
   /**
    * Public IPv4 address reported by Kad (`EC_TAG_STATS_KAD_IP_ADDRESS`),
    * present only while Kad is connected. On the wire `ExternalConn.cpp`
    * byte-swaps Kad's host-order IP into LSB-first order (matching `ipFromUint32`).
    */
   public kadIpAddress: string | undefined;
   /**
    * Whether Kad is running in LAN mode (`EC_TAG_STATS_KAD_IN_LAN_MODE`),
    * present only while Kad is connected.
    */
   public kadInLanMode: boolean | undefined;
   /**
    * Daemon's own Kad buddy state (`EC_TAG_STATS_BUDDY_STATUS`),
    * present only while Kad is connected.
    */
   public buddyStatus: ECBuddyStatus | undefined;
   /**
    * Daemon's Kad buddy IPv4 address (`EC_TAG_STATS_BUDDY_IP`, `"0.0.0.0"`
    * when no buddy is attached), present only while Kad is connected.
    */
   public buddyIp: string | undefined;
   /**
    * Daemon's Kad buddy UDP port (`EC_TAG_STATS_BUDDY_PORT`, `0` when no buddy
    * is attached), present only while Kad is connected.
    */
   public buddyPort: number | undefined;
   /**
    * Latest upstream aMule version string reported by the last completed
    * version check (`EC_TAG_GENERAL_VERSION_CHECK_LATEST`), present only once
    * a check has completed on `ENABLE_VERSION_CHECK` builds.
    */
   public versionCheckLatest: string | undefined;
   /**
    * Unix timestamp (seconds) of the last completed version check
    * (`EC_TAG_GENERAL_VERSION_CHECK_TIMESTAMP`).
    */
   public versionCheckTimestamp: bigint | undefined;
   /**
    * Whether the daemon is outdated according to the last completed version
    * check (`EC_TAG_GENERAL_VERSION_CHECK_OUTDATED` empty presence marker).
    * `undefined` until a version check has completed.
    */
   public versionCheckOutdated: boolean | undefined;
   /**
    * Incremental log lines drained from the daemon's per-connection
    * `CLoggerAccess` cursor on the last `fetch()` (`EC_TAG_STATS_LOGGER_MESSAGE`,
    * up to 5000 `EC_TAG_STRING` children per poll). Empty when no new lines were
    * emitted since the previous poll.
    *
    * Each entry carries the raw wire string from `amuled`, which may start with
    * a single-character severity prefix (`' '` normal, `'!'` critical/status,
    * `'.'` debug - see `ECLogToText` in `src/LogText.h`).
    */
   public loggerMessages: readonly string[] = [];
   /**
    * Kad Buddy & NAT-T rendezvous diagnostic counters (`EC_TAG_KAD_BUDDY`, `0x2200`),
    * present when emitted on `EC_OP_STATS`.
    */
   public kadBuddyStats: KadBuddyStats | undefined;

   public constructor(public readonly connection: ECConnection) {}

   /**
    * Sends EC_OP_STAT_REQ and EC_OP_GET_CONNSTATE and merges both into this snapshot.
    */
   public async fetch(options?: StatusFetchOptions): Promise<void> {
      const statsRequest = new ECPacket(ECOpcode.EC_OP_STAT_REQ);
      // EC_DETAIL_FULL, not _CMD: the free-space tags below are only added
      // at EC_DETAIL_FULL/EC_DETAIL_INC_UPDATE server-side (falls through to
      // the same UL/DL-speed-etc. block _CMD/_WEB use on their own - see
      // Get_EC_Response_StatRequest, ExternalConn.cpp), so _CMD alone would
      // never carry them.
      statsRequest.add(new ECUInt8Tag(ECTagNames.EC_TAG_DETAIL_LEVEL, ECDetailLevel.EC_DETAIL_FULL));
      if (options?.includeKadDistribution) {
         statsRequest.add(new ECCustomTag(ECTagNames.EC_TAG_STATS_KAD_DISTRIBUTION, new Uint8Array()));
      }
      const statsReply = await this.connection.request(statsRequest);
      if (statsReply.opcode !== ECOpcode.EC_OP_STATS) {
         throw new Error(`Expected EC_OP_STATS, received opcode 0x${statsReply.opcode.toString(16)}.`);
      }
      const connStateRequest = new ECPacket(ECOpcode.EC_OP_GET_CONNSTATE);
      connStateRequest.add(new ECUInt8Tag(ECTagNames.EC_TAG_DETAIL_LEVEL, ECDetailLevel.EC_DETAIL_CMD));
      const connStateReply = await this.connection.request(connStateRequest);
      if (connStateReply.opcode !== ECOpcode.EC_OP_MISC_DATA) {
         throw new Error(`Expected EC_OP_MISC_DATA, received opcode 0x${connStateReply.opcode.toString(16)}.`);
      }
      this.applySnapshot(statsReply, connStateReply.find(ECTagNames.EC_TAG_CONNSTATE));
      debug(
         "fetch: ed2kConnected=%s, kadConnected=%s, downloadSpeed=%s",
         this.ed2kConnected,
         this.kadConnected,
         this.downloadSpeed,
      );
   }

   /**
    * Interprets a server-pushed notification packet (see ECConnection's
    * "notification" event) as a connection-status change, merging it into
    * this snapshot in place - returns whether the packet was one (most
    * EC_OP_STATS traffic is a fetch() reply, not this - see class doc).
    */
   public applyNotification(packet: ECPacket): boolean {
      if (packet.opcode !== ECOpcode.EC_OP_STATS) {
         return false;
      }
      const connStateTag = packet.find(ECTagNames.EC_TAG_CONNSTATE);
      if (!connStateTag) {
         return false;
      }
      this.applySnapshot(undefined, connStateTag);
      debug("applyNotification: ed2kConnected=%s, kadConnected=%s", this.ed2kConnected, this.kadConnected);
      return true;
   }

   /**
    * Fills in whatever of `statsPacket`/`connStateTag` is present, leaving
    * the rest of this snapshot untouched - see class doc on why
    * applyNotification() only ever supplies connStateTag.
    */
   private applySnapshot(statsPacket: ECPacket | undefined, connStateTag: ECTag | undefined): void {
      if (statsPacket) {
         this.applyStats(statsPacket);
      }
      if (connStateTag) {
         this.applyConnState(connStateTag);
      }
   }

   private applyStats(statsPacket: ECPacket): void {
      this.uploadSpeed = statsPacket.find(ECTagNames.EC_TAG_STATS_UL_SPEED)?.intValue;
      this.downloadSpeed = statsPacket.find(ECTagNames.EC_TAG_STATS_DL_SPEED)?.intValue;
      this.uploadSpeedLimit = statsPacket.find(ECTagNames.EC_TAG_STATS_UL_SPEED_LIMIT)?.intValue;
      this.downloadSpeedLimit = statsPacket.find(ECTagNames.EC_TAG_STATS_DL_SPEED_LIMIT)?.intValue;
      this.uploadQueueLength = statsPacket.find(ECTagNames.EC_TAG_STATS_UL_QUEUE_LEN)?.intValue;
      this.totalSourceCount = statsPacket.find(ECTagNames.EC_TAG_STATS_TOTAL_SRC_COUNT)?.intValue;
      this.ed2kUsers = statsPacket.find(ECTagNames.EC_TAG_STATS_ED2K_USERS)?.intValue;
      this.kadUsers = statsPacket.find(ECTagNames.EC_TAG_STATS_KAD_USERS)?.intValue;
      this.ed2kFiles = statsPacket.find(ECTagNames.EC_TAG_STATS_ED2K_FILES)?.intValue;
      this.kadFiles = statsPacket.find(ECTagNames.EC_TAG_STATS_KAD_FILES)?.intValue;
      this.kadNodes = statsPacket.find(ECTagNames.EC_TAG_STATS_KAD_NODES)?.intValue;
      this.tempFreeSpace = statsPacket.find(ECTagNames.EC_TAG_STATS_TEMP_FREE_SPACE)?.intValue;
      this.incomingFreeSpace = statsPacket.find(ECTagNames.EC_TAG_STATS_INCOMING_FREE_SPACE)?.intValue;
      this.cpuMilliseconds = statsPacket.find(ECTagNames.EC_TAG_STATS_CPU_MILLISECONDS)?.intValue;
      this.residentMemoryBytes = statsPacket.find(ECTagNames.EC_TAG_STATS_RESIDENT_MEMORY_BYTES)?.intValue;
      this.activeConnections = statsPacket.find(ECTagNames.EC_TAG_STATS_ACTIVE_CONNECTIONS)?.intValue;
      this.uptimeSeconds = statsPacket.find(ECTagNames.EC_TAG_STATS_UPTIME_SECONDS)?.intValue;
      this.sessionSentBytes = statsPacket.find(ECTagNames.EC_TAG_STATS_SESSION_SENT_BYTES)?.intValue;
      this.sessionReceivedBytes = statsPacket.find(ECTagNames.EC_TAG_STATS_SESSION_RECEIVED_BYTES)?.intValue;
      this.totalSentBytes = statsPacket.find(ECTagNames.EC_TAG_STATS_TOTAL_SENT_BYTES)?.intValue;
      this.totalReceivedBytes = statsPacket.find(ECTagNames.EC_TAG_STATS_TOTAL_RECEIVED_BYTES)?.intValue;
      this.upOverhead = statsPacket.find(ECTagNames.EC_TAG_STATS_UP_OVERHEAD)?.intValue;
      this.downOverhead = statsPacket.find(ECTagNames.EC_TAG_STATS_DOWN_OVERHEAD)?.intValue;
      this.bannedCount = statsPacket.find(ECTagNames.EC_TAG_STATS_BANNED_COUNT)?.intValue;
      this.sharedFileCount = statsPacket.find(ECTagNames.EC_TAG_STATS_SHARED_FILE_COUNT)?.intValue;
      this.buddyServed = statsPacket.find(ECTagNames.EC_TAG_STATS_BUDDY_SERVED)?.intValue;
      this.buddyServedLimit = statsPacket.find(ECTagNames.EC_TAG_STATS_BUDDY_SERVED_LIMIT)?.intValue;
      this.kadDistribution = statsPacket.find(ECTagNames.EC_TAG_STATS_KAD_DISTRIBUTION)?.bytesValue;
      const loggerTag = statsPacket.find(ECTagNames.EC_TAG_STATS_LOGGER_MESSAGE);
      this.loggerMessages = loggerTag
         ? loggerTag.children
              .filter((child): child is ECStringTag => {
                 const name: ECTagNames = child.name;
                 return name === ECTagNames.EC_TAG_STRING && child instanceof ECStringTag;
              })
              .map((child) => child.value)
         : [];
      this.kadBuddyStats = parseKadBuddyStats(statsPacket.find(ECTagNames.EC_TAG_KAD_BUDDY));
      this.applyKadAndVersionStats(statsPacket);
   }

   private applyKadAndVersionStats(statsPacket: ECPacket): void {
      const kadFirewalledUdpRaw = statsPacket.find(ECTagNames.EC_TAG_STATS_KAD_FIREWALLED_UDP)?.intValue;
      this.kadFirewalledUdp = kadFirewalledUdpRaw !== undefined ? kadFirewalledUdpRaw !== 0n : undefined;
      this.kadIndexedSources = statsPacket.find(ECTagNames.EC_TAG_STATS_KAD_INDEXED_SOURCES)?.intValue;
      this.kadIndexedKeywords = statsPacket.find(ECTagNames.EC_TAG_STATS_KAD_INDEXED_KEYWORDS)?.intValue;
      this.kadIndexedNotes = statsPacket.find(ECTagNames.EC_TAG_STATS_KAD_INDEXED_NOTES)?.intValue;
      this.kadIndexedLoad = statsPacket.find(ECTagNames.EC_TAG_STATS_KAD_INDEXED_LOAD)?.intValue;
      const kadIpRaw = statsPacket.find(ECTagNames.EC_TAG_STATS_KAD_IP_ADDRESS)?.intValue;
      this.kadIpAddress = kadIpRaw !== undefined ? ipFromUint32(kadIpRaw) : undefined;
      const kadInLanModeRaw = statsPacket.find(ECTagNames.EC_TAG_STATS_KAD_IN_LAN_MODE)?.intValue;
      this.kadInLanMode = kadInLanModeRaw !== undefined ? kadInLanModeRaw !== 0n : undefined;
      const buddyStatusRaw = statsPacket.find(ECTagNames.EC_TAG_STATS_BUDDY_STATUS)?.intValue;
      this.buddyStatus = buddyStatusRaw !== undefined ? Number(buddyStatusRaw) : undefined;
      const buddyIpRaw = statsPacket.find(ECTagNames.EC_TAG_STATS_BUDDY_IP)?.intValue;
      this.buddyIp = buddyIpRaw !== undefined ? ipFromUint32(buddyIpRaw) : undefined;
      const buddyPortRaw = statsPacket.find(ECTagNames.EC_TAG_STATS_BUDDY_PORT)?.intValue;
      this.buddyPort = buddyPortRaw !== undefined ? Number(buddyPortRaw) : undefined;
      const versionCheckLatestTag = statsPacket.find(ECTagNames.EC_TAG_GENERAL_VERSION_CHECK_LATEST);
      const versionCheckOutdatedTag = statsPacket.find(ECTagNames.EC_TAG_GENERAL_VERSION_CHECK_OUTDATED);
      this.versionCheckLatest = versionCheckLatestTag?.stringValue;
      this.versionCheckTimestamp = statsPacket.find(ECTagNames.EC_TAG_GENERAL_VERSION_CHECK_TIMESTAMP)?.intValue;
      this.versionCheckOutdated =
         versionCheckLatestTag !== undefined || versionCheckOutdatedTag !== undefined
            ? versionCheckOutdatedTag !== undefined
            : undefined;
   }

   private applyConnState(connStateTag: ECTag): void {
      const bitmask = connStateTag.intValue ?? 0n;
      this.ed2kConnected = (bitmask & 0x01n) !== 0n;
      this.ed2kConnecting = (bitmask & 0x02n) !== 0n;
      this.kadConnected = (bitmask & 0x04n) !== 0n;
      this.kadFirewalled = (bitmask & 0x08n) !== 0n;
      this.kadRunning = (bitmask & 0x10n) !== 0n;
      const networksTag = connStateTag.findChild(ECTagNames.EC_TAG_NETWORKS_ENABLED);
      if (networksTag?.intValue !== undefined) {
         const nMask = networksTag.intValue;
         this.networksEnabled = {
            ed2k: (nMask & 0x01n) !== 0n,
            kad: (nMask & 0x02n) !== 0n,
         };
      }
      this.ed2kId = connStateTag.findChild(ECTagNames.EC_TAG_ED2K_ID)?.intValue;
      this.hasLowId = this.ed2kId !== undefined ? this.ed2kId < HIGHEST_LOWID_ED2K_KAD : undefined;
      this.clientId = connStateTag.findChild(ECTagNames.EC_TAG_CLIENT_ID)?.intValue;
      const kadIdRaw = connStateTag.findChild(ECTagNames.EC_TAG_KAD_ID)?.intValue;
      this.kadId = kadIdRaw !== undefined ? kadIdRaw.toString(16).padStart(32, "0") : undefined;
      this.ed2kConnectedSince = connStateTag.findChild(ECTagNames.EC_TAG_ED2K_CONNECTED_SINCE)?.intValue;
      this.kadConnectedSince = connStateTag.findChild(ECTagNames.EC_TAG_KAD_CONNECTED_SINCE)?.intValue;
      const ipv6StateRaw = connStateTag.findChild(ECTagNames.EC_TAG_IPV6_STATE)?.intValue;
      this.ipv6State = ipv6StateRaw !== undefined ? Number(ipv6StateRaw) : undefined;
      this.ipv6PublicIp = connStateTag.childString(ECTagNames.EC_TAG_IPV6_PUBLIC_IP);
      const serverTag = connStateTag.findChild(ECTagNames.EC_TAG_SERVER);
      if (serverTag) {
         this.serverName = serverTag.childString(ECTagNames.EC_TAG_SERVER_NAME);
         this.serverIp = serverTag instanceof ECIPv4Tag ? serverTag.address.join(".") : undefined;
         this.serverPort = serverTag instanceof ECIPv4Tag ? serverTag.port : undefined;
      }
   }
}
