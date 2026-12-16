import { debuglog } from "node:util";
import type { ECConnection } from "./ECConnection.js";
import type { ECFetchable } from "./ECFetchable.js";
import { ECPacket } from "./ECPacket.js";
import { ECOpcode } from "./ECOpcode.js";
import { ECTagNames } from "./ECTagNames.js";
import { ECDetailLevel } from "./ECDetailLevel.js";
import type { ECTag } from "./ECTags.js";
import { ECUInt8Tag, ECUInt32Tag, ECIPv4Tag, ECStringTag } from "./ECTags.js";
import { assertEmptyOrHttpUrl } from "./ECValidation.js";

const debug = debuglog("amule-ec:servers");

/**
 * A server's EC_TAG_SERVER_PRIO value - confirmed against
 * https://github.com/amule-org/amule/blob/master/src/Server.h#L39-L41
 * (the SRV_PR_* #defines): non-monotonic - HIGH sits between NORMAL and
 * LOW numerically - unlike ECDownloadPriority's ordering, so this is its
 * own enum rather than reusing that one.
 */
export enum ServerPriority {
   SRV_PR_NORMAL = 0,
   SRV_PR_HIGH = 1,
   SRV_PR_LOW = 2,
}

/**
 * Thrown by `Servers.updateFromUrl()` when the daemon refuses the request
 * with `EC_OP_FAILED` carrying `EC_TAG_SERVER_UPDATE_BUSY` (0x0513, aMule
 * #1923) because a `server.met` download is already in progress.
 */
export class ServerUpdateBusyError extends Error {
   public readonly busy = true;

   public constructor(message: string) {
      super(message);
      this.name = "ServerUpdateBusyError";
   }
}

/**
 * One EC_TAG_SERVER entry from an EC_OP_SERVER_LIST reply.
 *
 * Confirmed against
 * https://github.com/amule-org/amule/blob/master/src/ECSpecialCoreTags.cpp#L48-L131
 * (CEC_Server_Tag's status-report constructor, the one Get_EC_Response
 * uses for EC_OP_GET_SERVER_LIST): the tag's own data is an EC_IPv4_t
 * (IP + port), not a wrapper. Which children are present depends on the
 * requested detail level - at EC_DETAIL_CMD only EC_TAG_SERVER_NAME (and
 * EC_TAG_SERVER_COUNTRY if IP2Country is enabled server-side) are added;
 * ping/users/usersMax/files/priority/isStatic/filesSoft/filesHard/tcpFlags/
 * udpFlags (among others not decoded here: failed, version, desc, country)
 * only appear from EC_DETAIL_WEB/FULL onward - see fetch()'s doc for why
 * this client requests EC_DETAIL_FULL. This constructor never receives a
 * `CValueMap` (that's the separate, `EC_DETAIL_INC_UPDATE`-only constructor
 * `ServerUpdate`, Update.ts, decodes), so every omission below reflects the
 * field's own real value, not a delta-tracking skip.
 *
 * name/ping/users/usersMax/files are each omitted whenever the underlying
 * value itself is empty/zero (`if ((tmpInt = server->GetPing()) != 0)`,
 * ECSpecialCoreTags.cpp:62-96) - for name this is unambiguous (no name
 * assigned), decoded as `""`; for ping/users/usersMax/files a real zero and
 * "never measured" are indistinguishable on the wire, so these stay
 * `undefined` rather than `0n` when absent. priority/isStatic/filesSoft/
 * filesHard/tcpFlags/udpFlags are also omitted only at their own real
 * default (`SRV_PR_NORMAL`/`false`/`0`/`0`/`0`/`0` respectively) - unlike
 * ping et al., these defaults are themselves meaningful domain values (a
 * server not explicitly prioritized/pinned/limited/flagged), confirmed by
 * the sibling valuemap constructor's own comment on
 * `EC_TAG_SERVER_FILES_SOFT`/`_HARD` (ECSpecialCoreTags.cpp:149-152, "Zero
 * here means it has not told us yet") - so these decode with that same
 * zero/false default instead of `undefined`.
 */
export class ServerInfo {
   public readonly ip: string;
   public readonly port: number;
   public readonly name: string;
   /**
    * Round-trip latency in milliseconds, if known.
    */
   public readonly ping: bigint | undefined;
   /**
    * Currently connected users, if known.
    */
   public readonly users: bigint | undefined;
   /**
    * Maximum user capacity, if known.
    */
   public readonly usersMax: bigint | undefined;
   /**
    * Shared files indexed by this server, if known.
    */
   public readonly files: bigint | undefined;
   /**
    * This server's own priority - see Servers.setPriority() to change it.
    */
   public readonly priority: ServerPriority;
   /**
    * Whether this server is pinned ("static") - see Servers.setStatic() to change it.
    */
   public readonly isStatic: boolean;
   /**
    * Per-user shared-file publishing soft/hard limits this server advertises, `0n` meaning "not
    * told us yet" (aMule's own sentinel for this, not this library's).
    */
   public readonly filesSoft: bigint;
   public readonly filesHard: bigint;
   /**
    * Wire capability flag bitmasks - diagnostics, hidden by default in the reference GUI too.
    */
   public readonly tcpFlags: bigint;
   public readonly udpFlags: bigint;

   private constructor(fields: {
      ip: string;
      port: number;
      name: string;
      ping: bigint | undefined;
      users: bigint | undefined;
      usersMax: bigint | undefined;
      files: bigint | undefined;
      priority: ServerPriority;
      isStatic: boolean;
      filesSoft: bigint;
      filesHard: bigint;
      tcpFlags: bigint;
      udpFlags: bigint;
   }) {
      this.ip = fields.ip;
      this.port = fields.port;
      this.name = fields.name;
      this.ping = fields.ping;
      this.users = fields.users;
      this.usersMax = fields.usersMax;
      this.files = fields.files;
      this.priority = fields.priority;
      this.isStatic = fields.isStatic;
      this.filesSoft = fields.filesSoft;
      this.filesHard = fields.filesHard;
      this.tcpFlags = fields.tcpFlags;
      this.udpFlags = fields.udpFlags;
   }

   /**
    * "ip:port", the wire format aMule's own tools (amulecmd's "show servers") use to identify a
    * server.
    */
   public get ipPort(): string {
      return `${this.ip}:${this.port}`;
   }

   public static fromTag(tag: ECTag): ServerInfo | undefined {
      if (!(tag instanceof ECIPv4Tag)) {
         return undefined;
      }
      return new ServerInfo({
         ip: tag.address.join("."),
         port: tag.port,
         name: tag.childString(ECTagNames.EC_TAG_SERVER_NAME) ?? "",
         ping: tag.childInt(ECTagNames.EC_TAG_SERVER_PING),
         users: tag.childInt(ECTagNames.EC_TAG_SERVER_USERS),
         usersMax: tag.childInt(ECTagNames.EC_TAG_SERVER_USERS_MAX),
         files: tag.childInt(ECTagNames.EC_TAG_SERVER_FILES),
         priority: Number(tag.childInt(ECTagNames.EC_TAG_SERVER_PRIO) ?? 0n),
         isStatic: (tag.childInt(ECTagNames.EC_TAG_SERVER_STATIC) ?? 0n) !== 0n,
         filesSoft: tag.childInt(ECTagNames.EC_TAG_SERVER_FILES_SOFT) ?? 0n,
         filesHard: tag.childInt(ECTagNames.EC_TAG_SERVER_FILES_HARD) ?? 0n,
         tcpFlags: tag.childInt(ECTagNames.EC_TAG_SERVER_TCP_FLAGS) ?? 0n,
         udpFlags: tag.childInt(ECTagNames.EC_TAG_SERVER_UDP_FLAGS) ?? 0n,
      });
   }
}

/**
 * The known server list, as returned by EC_OP_GET_SERVER_LIST / EC_OP_SERVER_LIST.
 */
export class Servers implements ECFetchable {
   public servers: readonly ServerInfo[] = [];

   public constructor(public readonly connection: ECConnection) {}

   /**
    * Requests EC_DETAIL_FULL (rather than EC_DETAIL_CMD) so the daemon
    * includes ping/users/usersMax/files on each EC_TAG_SERVER - see
    * ServerInfo's own doc comment for exactly which detail level adds
    * which fields (CEC_Server_Tag, ECSpecialCoreTags.cpp:48-113).
    */
   public async fetch(): Promise<void> {
      const request = new ECPacket(ECOpcode.EC_OP_GET_SERVER_LIST);
      request.add(new ECUInt8Tag(ECTagNames.EC_TAG_DETAIL_LEVEL, ECDetailLevel.EC_DETAIL_FULL));
      const reply = await this.connection.request(request);
      if (reply.opcode !== ECOpcode.EC_OP_SERVER_LIST) {
         throw new Error(`Expected EC_OP_SERVER_LIST, received opcode 0x${reply.opcode.toString(16)}.`);
      }
      this.servers = reply.tags
         .filter((tag) => {
            const name: ECTagNames = tag.name;
            return name === ECTagNames.EC_TAG_SERVER;
         })
         .map((tag) => ServerInfo.fromTag(tag))
         .filter((server): server is ServerInfo => server !== undefined);
      debug("fetch: %d server(s)", this.servers.length);
   }

   /**
    * Connects the daemon to a specific server, identified the same way
    * ServerInfo.ipPort formats one - EC_OP_SERVER_CONNECT.
    *
    * Confirmed against Get_EC_Response_Server
    * (https://github.com/amule-org/amule/blob/master/src/ExternalConn.cpp#L1508-L1548): the
    * request's EC_TAG_SERVER tag carries the target as its own EC_IPv4_t
    * data (IP + port) - the same shape ServerInfo.fromTag() decodes, not
    * a coincidence, since the daemon looks the server up by that exact
    * IP:port (`GetServerByIPTCP`). Replies EC_OP_NOOP on success,
    * EC_OP_FAILED (with an EC_TAG_STRING reason, e.g. "server not found")
    * if no server in the daemon's own list matches.
    */
   public async connect(ipPort: string): Promise<void> {
      const [ip, portText] = ipPort.split(":");
      const address = new Uint8Array((ip ?? "").split(".").map(Number));
      const port = Number(portText);
      const request = new ECPacket(ECOpcode.EC_OP_SERVER_CONNECT);
      request.add(new ECIPv4Tag(ECTagNames.EC_TAG_SERVER, address, port));
      const reply = await this.connection.request(request);
      if (reply.opcode === ECOpcode.EC_OP_FAILED) {
         const reasonTag = reply.find(ECTagNames.EC_TAG_STRING);
         const reason = reasonTag instanceof ECStringTag ? reasonTag.value : `Failed to connect to ${ipPort}.`;
         throw new Error(reason);
      }
      if (reply.opcode !== ECOpcode.EC_OP_NOOP) {
         throw new Error(`Expected EC_OP_NOOP, received opcode 0x${reply.opcode.toString(16)}.`);
      }
      debug("connect: %s", ipPort);
   }

   /**
    * Removes a server from the daemon's known server list, identified the
    * same way ServerInfo.ipPort formats one - EC_OP_SERVER_REMOVE.
    *
    * Confirmed against Get_EC_Response_Server (same function connect()
    * dispatches EC_OP_SERVER_CONNECT into,
    * https://github.com/amule-org/amule/blob/master/src/ExternalConn.cpp#L1993-L2027): identical
    * request shape to connect() (EC_TAG_SERVER carries an EC_IPv4_t), and
    * the "server not found" EC_OP_FAILED case is actually the function's
    * own early lookup failure (triggered before the opcode-specific switch
    * even runs) - the EC_OP_SERVER_REMOVE case's own "need to define server
    * to be removed" message is unreachable here, since this wrapper always
    * sends an EC_TAG_SERVER tag.
    */
   public async remove(ipPort: string): Promise<void> {
      const [ip, portText] = ipPort.split(":");
      const address = new Uint8Array((ip ?? "").split(".").map(Number));
      const port = Number(portText);
      const request = new ECPacket(ECOpcode.EC_OP_SERVER_REMOVE);
      request.add(new ECIPv4Tag(ECTagNames.EC_TAG_SERVER, address, port));
      const reply = await this.connection.request(request);
      if (reply.opcode === ECOpcode.EC_OP_FAILED) {
         const reasonTag = reply.find(ECTagNames.EC_TAG_STRING);
         const reason = reasonTag instanceof ECStringTag ? reasonTag.value : `Failed to remove ${ipPort}.`;
         throw new Error(reason);
      }
      if (reply.opcode !== ECOpcode.EC_OP_NOOP) {
         throw new Error(`Expected EC_OP_NOOP, received opcode 0x${reply.opcode.toString(16)}.`);
      }
      debug("remove: %s", ipPort);
   }

   /**
    * Adds a server to the daemon's known server list - EC_OP_SERVER_ADD.
    *
    * Confirmed against Get_EC_Response_Server_Add
    * (https://github.com/amule-org/amule/blob/master/src/ExternalConn.cpp#L1967-L1992): unlike
    * every other server op, the target is NOT an EC_TAG_SERVER/EC_IPv4_t -
    * it's two top-level string tags, EC_TAG_SERVER_ADDRESS ("ip:port", split
    * server-side on ':') and EC_TAG_SERVER_NAME (falls back to the address
    * itself when empty). Replies EC_OP_NOOP on success, EC_OP_FAILED with a
    * generic "Server not added" reason (no specifics - e.g. a malformed
    * address or a duplicate both land here) otherwise.
    */
   public async add(ipPort: string, name = ""): Promise<void> {
      const request = new ECPacket(ECOpcode.EC_OP_SERVER_ADD);
      request.add(new ECStringTag(ECTagNames.EC_TAG_SERVER_ADDRESS, ipPort));
      request.add(new ECStringTag(ECTagNames.EC_TAG_SERVER_NAME, name));
      const reply = await this.connection.request(request);
      if (reply.opcode === ECOpcode.EC_OP_FAILED) {
         const reasonTag = reply.find(ECTagNames.EC_TAG_STRING);
         const reason = reasonTag instanceof ECStringTag ? reasonTag.value : `Failed to add ${ipPort}.`;
         throw new Error(reason);
      }
      if (reply.opcode !== ECOpcode.EC_OP_NOOP) {
         throw new Error(`Expected EC_OP_NOOP, received opcode 0x${reply.opcode.toString(16)}.`);
      }
      debug("add: ipPort=%s, name=%s", ipPort, name);
   }

   /**
    * Updates the known server list from a server.met URL -
    * EC_OP_SERVER_UPDATE_FROM_URL.
    *
    * Confirmed against ExternalConn.cpp's EC_OP_SERVER_UPDATE_FROM_URL case
    * (https://github.com/amule-org/amule/blob/master/src/ExternalConn.cpp#L3409-L3417) and
    * amule-remote-gui.cpp's UpdateServerMetFromURL()
    * (https://github.com/amule-org/amule/blob/master/src/amule-remote-gui.cpp#L1612-L1618): the
    * request carries the URL as a single EC_TAG_SERVERS_UPDATE_URL string
    * tag - a different tag name than addLink()'s/Kad.updateNodesFromUrl()'s
    * plain EC_TAG_STRING, despite the same "just a URL" shape. Fetching and
    * merging the list happens asynchronously server-side; this call always
    * replies EC_OP_NOOP immediately, with no indication of whether the
    * fetch itself later succeeds.
    */
   public async updateFromUrl(url: string): Promise<void> {
      assertEmptyOrHttpUrl(url);
      const request = new ECPacket(ECOpcode.EC_OP_SERVER_UPDATE_FROM_URL);
      request.add(new ECStringTag(ECTagNames.EC_TAG_SERVERS_UPDATE_URL, url));
      const reply = await this.connection.request(request);
      if (reply.opcode === ECOpcode.EC_OP_FAILED) {
         const reason = reply.find(ECTagNames.EC_TAG_STRING)?.stringValue;
         const busyTag = reply.find(ECTagNames.EC_TAG_SERVER_UPDATE_BUSY);
         if (busyTag !== undefined && busyTag.intValue !== 0n) {
            throw new ServerUpdateBusyError(reason ?? "Server list update already in progress.");
         }
         if (reason !== undefined) {
            throw new Error(reason);
         }
      }
      if (reply.opcode !== ECOpcode.EC_OP_NOOP) {
         throw new Error(`Expected EC_OP_NOOP, received opcode 0x${reply.opcode.toString(16)}.`);
      }
      debug("updateFromUrl: %s", url);
   }

   /**
    * Disconnects from the current ed2k server - EC_OP_SERVER_DISCONNECT.
    *
    * Confirmed against Get_EC_Response_Server's EC_OP_SERVER_DISCONNECT
    * case (https://github.com/amule-org/amule/blob/master/src/ExternalConn.cpp#L1995-L2044,
    * the same function connect() dispatches EC_OP_SERVER_CONNECT into) and
    * TextClient.cpp's "disconnect ed2k" command (CMD_ID_DISCONNECT_ED2K,
    * TextClient.cpp:340-341): no request tags - this case never reads the
    * function's optional EC_TAG_SERVER lookup. Always replies EC_OP_NOOP.
    */
   public async disconnect(): Promise<void> {
      const request = new ECPacket(ECOpcode.EC_OP_SERVER_DISCONNECT);
      const reply = await this.connection.request(request);
      if (reply.opcode !== ECOpcode.EC_OP_NOOP) {
         throw new Error(`Expected EC_OP_NOOP, received opcode 0x${reply.opcode.toString(16)}.`);
      }
      debug("disconnect");
   }

   /**
    * Pins or unpins a known server ("static"), by ECID - EC_OP_SERVER_SET_STATIC_PRIO with
    * EC_TAG_SERVER and EC_TAG_SERVER_STATIC as two **sibling top-level tags** on the request, not
    * one nested inside the other. See setPriority() for the sibling call that sets priority
    * instead.
    *
    * Confirmed against ExternalConn.cpp's EC_OP_SERVER_SET_STATIC_PRIO case
    * (https://github.com/amule-org/amule/blob/master/src/ExternalConn.cpp#L3420-L3434)
    * and amule-remote-gui.cpp's SetStaticServer()/SetServerPrio()
    * (https://github.com/amule-org/amule/blob/master/src/amule-remote-gui.cpp#L1619-L1642):
    * the daemon's own opcode technically accepts either or both tags in a single packet, but every
    * caller upstream - and every caller of this wrapper - only ever changes one property at a
    * time, so setStatic()/setPriority() mirror that rather than exposing a combined-write option
    * nothing uses. The request's EC_TAG_SERVER tag carries the target's ECID as a **plain uint32**
    * here - unlike connect()'s EC_TAG_SERVER, which carries an IP:port (ECIPv4Tag). Same tag name,
    * different wire type depending on the opcode - see Kad.ts's packBootstrapIp() doc for the same
    * class of gotcha. Always replies EC_OP_NOOP, even if the ECID doesn't resolve to a known
    * server - no failure case exists.
    *
    * **The sibling-vs-nested distinction is load-bearing, not stylistic**: the daemon's handler
    * calls `request->GetTagByName(EC_TAG_SERVER_STATIC)`/`GetTagByName(EC_TAG_SERVER_PRIO)`
    * directly on the request packet (`ExternalConn.cpp`), and `CECTag::GetTagByName()`
    * (`ECTag.cpp`) only scans its own direct children, never recursing into a tag nested inside
    * another child - confirmed by reading both. An earlier version of this method added
    * EC_TAG_SERVER_STATIC/EC_TAG_SERVER_PRIO as a **child of EC_TAG_SERVER** instead of a sibling
    * of it: `EC_TAG_SERVER` itself was still found (so the ECID resolved and `GetServerByECID()`
    * succeeded), but the nested static/prio tag was invisible to that top-level scan, so the
    * daemon's `if (staticTag)`/`if (prioTag)` guard was always false and the actual
    * `SetStaticServer()`/`SetServerPrio()` call never ran - silently, since EC_OP_NOOP comes back
    * either way. Found 2026-09-07 by comparing against a live daemon: the official remote GUI
    * (using the sibling layout above) could change a server's priority/static flag, this library's
    * previous nested-tag version could not, despite an identical-looking successful reply.
    */
   public async setStatic(ecid: bigint, isStatic: boolean): Promise<void> {
      const request = new ECPacket(ECOpcode.EC_OP_SERVER_SET_STATIC_PRIO);
      request.add(new ECUInt32Tag(ECTagNames.EC_TAG_SERVER, Number(ecid)));
      request.add(new ECUInt8Tag(ECTagNames.EC_TAG_SERVER_STATIC, isStatic ? 1 : 0));
      const reply = await this.connection.request(request);
      if (reply.opcode !== ECOpcode.EC_OP_NOOP) {
         throw new Error(`Expected EC_OP_NOOP, received opcode 0x${reply.opcode.toString(16)}.`);
      }
      debug("setStatic: ecid=%s, static=%s", ecid, isStatic);
   }

   /**
    * Sets a known server's priority, by ECID - EC_OP_SERVER_SET_STATIC_PRIO with EC_TAG_SERVER and
    * EC_TAG_SERVER_PRIO as sibling top-level tags. See setStatic() for the shared wire-format
    * notes, including why sibling (not nested) placement is required.
    */
   public async setPriority(ecid: bigint, prio: ServerPriority): Promise<void> {
      const request = new ECPacket(ECOpcode.EC_OP_SERVER_SET_STATIC_PRIO);
      request.add(new ECUInt32Tag(ECTagNames.EC_TAG_SERVER, Number(ecid)));
      request.add(new ECUInt8Tag(ECTagNames.EC_TAG_SERVER_PRIO, prio));
      const reply = await this.connection.request(request);
      if (reply.opcode !== ECOpcode.EC_OP_NOOP) {
         throw new Error(`Expected EC_OP_NOOP, received opcode 0x${reply.opcode.toString(16)}.`);
      }
      debug("setPriority: ecid=%s, prio=%s", ecid, ServerPriority[prio]);
   }
}

/**
 * The daemon's cumulative ed2k-connection log, as returned by
 * EC_OP_GET_SERVERINFO / EC_OP_SERVERINFO - not per-server detail (see
 * Servers.fetch() for that), despite the name.
 */
export class ServerLog implements ECFetchable {
   public lines: readonly string[] = [];

   public constructor(public readonly connection: ECConnection) {}

   /**
    * Confirmed against ExternalConn.cpp's EC_OP_GET_SERVERINFO case
    * (https://github.com/amule-org/amule/blob/master/src/ExternalConn.cpp#L3719-L3721,
    * `response->AddTag(CECTag(EC_TAG_STRING, theApp->GetServerLog(false)));`)
    * and amule-remote-gui.cpp's own comment on the reply
    * (https://github.com/amule-org/amule/blob/master/src/amule-remote-gui.cpp#L1088,
    * "amuled answers EC_OP_GET_SERVERINFO with one EC_TAG_STRING carrying
    * the full cumulative server_msg buffer") - same shape as Log.fetch():
    * one EC_TAG_STRING, newline-separated, not one tag per line. No
    * amulecmd equivalent exists (GUI/API-only, like CLEAR_COMPLETED). No
    * request tag is needed.
    */
   public async fetch(): Promise<void> {
      const request = new ECPacket(ECOpcode.EC_OP_GET_SERVERINFO);
      const reply = await this.connection.request(request);
      if (reply.opcode !== ECOpcode.EC_OP_SERVERINFO) {
         throw new Error(`Expected EC_OP_SERVERINFO, received opcode 0x${reply.opcode.toString(16)}.`);
      }
      const textTag = reply.find(ECTagNames.EC_TAG_STRING);
      const text = textTag instanceof ECStringTag ? textTag.value : "";
      this.lines = text
         .split(/\r?\n/)
         .map((line) => line.trim())
         .filter((line) => line.length > 0);
      debug("fetch: %d line(s)", this.lines.length);
   }

   /**
    * Clears the server log - EC_OP_CLEAR_SERVERINFO.
    *
    * Confirmed against ExternalConn.cpp's EC_OP_CLEAR_SERVERINFO case
    * (https://github.com/amule-org/amule/blob/master/src/ExternalConn.cpp#L3730-L3733)
    * and amule-remote-gui.cpp's GetServerLog(reset=true)
    * (https://github.com/amule-org/amule/blob/master/src/amule-remote-gui.cpp#L1063-L1073,
    * "Mirror the GetLog reset path"): no request tag needed, no amulecmd
    * equivalent. Always replies EC_OP_NOOP - exact mirror of Log.reset().
    */
   public async reset(): Promise<void> {
      const request = new ECPacket(ECOpcode.EC_OP_CLEAR_SERVERINFO);
      const reply = await this.connection.request(request);
      if (reply.opcode !== ECOpcode.EC_OP_NOOP) {
         throw new Error(`Expected EC_OP_NOOP, received opcode 0x${reply.opcode.toString(16)}.`);
      }
      debug("reset: server log cleared");
   }
}
