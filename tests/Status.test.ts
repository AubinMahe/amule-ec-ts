import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as ec from "../src/index.js";
import { createFakeConnection, expectRejection } from "./testUtils.js";

function statsReply(): ec.ECPacket {
   const packet = new ec.ECPacket(ec.ECOpcode.EC_OP_STATS);
   packet.add(new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_STATS_UL_SPEED, 1_000n));
   packet.add(new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_STATS_DL_SPEED, 2_000n));
   packet.add(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_STATS_UL_SPEED_LIMIT, 50_000));
   packet.add(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_STATS_DL_SPEED_LIMIT, 200_000));
   packet.add(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_STATS_UL_QUEUE_LEN, 12));
   packet.add(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_STATS_TOTAL_SRC_COUNT, 345));
   packet.add(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_STATS_ED2K_USERS, 10_000));
   packet.add(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_STATS_KAD_USERS, 20_000));
   packet.add(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_STATS_ED2K_FILES, 30_000));
   packet.add(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_STATS_KAD_FILES, 40_000));
   packet.add(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_STATS_KAD_NODES, 500));
   packet.add(new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_STATS_TEMP_FREE_SPACE, 500_000_000n));
   packet.add(new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_STATS_INCOMING_FREE_SPACE, 300_000_000n));
   packet.add(new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_STATS_CPU_MILLISECONDS, 12_345n));
   packet.add(new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_STATS_RESIDENT_MEMORY_BYTES, 67_890_000n));
   packet.add(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_STATS_ACTIVE_CONNECTIONS, 42));
   packet.add(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_STATS_UPTIME_SECONDS, 3_600));
   packet.add(new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_STATS_SESSION_SENT_BYTES, 1_111_111n));
   packet.add(new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_STATS_SESSION_RECEIVED_BYTES, 2_222_222n));
   return packet;
}

/**
 * bitmask: 0x01 ed2k connected, 0x10 kad running.
 */
function connStateTag(options: {
   bitmask: number;
   ed2kId?: number;
   serverName?: string;
   ed2kConnectedSince?: number;
   kadConnectedSince?: number;
   networksEnabled?: number;
}): ec.ECTag {
   const children: ec.ECTag[] = [];
   if (options.networksEnabled !== undefined) {
      children.push(new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_NETWORKS_ENABLED, options.networksEnabled));
   }
   if (options.ed2kId !== undefined) {
      children.push(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_ED2K_ID, options.ed2kId));
   }
   if (options.serverName !== undefined) {
      children.push(
         new ec.ECIPv4Tag(ec.ECTagNames.EC_TAG_SERVER, new Uint8Array([192, 0, 2, 1]), 4712, [
            new ec.ECStringTag(ec.ECTagNames.EC_TAG_SERVER_NAME, options.serverName),
         ]),
      );
   }
   if (options.ed2kConnectedSince !== undefined) {
      children.push(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_ED2K_CONNECTED_SINCE, options.ed2kConnectedSince));
   }
   if (options.kadConnectedSince !== undefined) {
      children.push(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_KAD_CONNECTED_SINCE, options.kadConnectedSince));
   }
   return new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_CONNSTATE, options.bitmask, children);
}

function connStateReply(tag: ec.ECTag): ec.ECPacket {
   const packet = new ec.ECPacket(ec.ECOpcode.EC_OP_MISC_DATA);
   packet.add(tag);
   return packet;
}

describe("Status.fetch", () => {
   it("merges EC_OP_STATS and EC_OP_GET_CONNSTATE into one snapshot", async () => {
      const fake = createFakeConnection();
      const status = new ec.Status(fake.connection);
      fake.queueReply(statsReply());
      fake.queueReply(
         connStateReply(
            connStateTag({
               bitmask: 0x11,
               ed2kId: 999_999,
               serverName: "eMule Security",
               ed2kConnectedSince: 1_735_689_600,
               kadConnectedSince: 1_735_689_700,
               networksEnabled: 0x03,
            }),
         ),
      );

      await status.fetch();

      assert.equal(fake.sent.length, 2);
      assert.equal(fake.sent[0]?.opcode, ec.ECOpcode.EC_OP_STAT_REQ);
      assert.equal(fake.sent[0]?.find(ec.ECTagNames.EC_TAG_DETAIL_LEVEL)?.intValue, BigInt(ec.ECDetailLevel.EC_DETAIL_FULL));
      assert.equal(fake.sent[1]?.opcode, ec.ECOpcode.EC_OP_GET_CONNSTATE);
      assert.equal(status.uploadSpeed, 1_000n);
      assert.equal(status.downloadSpeed, 2_000n);
      assert.equal(status.ed2kConnected, true);
      assert.equal(status.kadRunning, true);
      assert.equal(status.kadConnected, false);
      assert.equal(status.ed2kId, 999_999n);
      // Below the "High ID" threshold (16_777_216) => Low ID.
      assert.equal(status.hasLowId, true);
      assert.equal(status.serverName, "eMule Security");
      assert.equal(status.serverIp, "192.0.2.1");
      assert.equal(status.serverPort, 4712);
      assert.equal(status.ed2kConnectedSince, 1_735_689_600n);
      assert.equal(status.kadConnectedSince, 1_735_689_700n);
      assert.equal(status.tempFreeSpace, 500_000_000n);
      assert.equal(status.incomingFreeSpace, 300_000_000n);
      assert.equal(status.cpuMilliseconds, 12_345n);
      assert.equal(status.residentMemoryBytes, 67_890_000n);
      assert.equal(status.activeConnections, 42n);
      assert.equal(status.uptimeSeconds, 3_600n);
      assert.equal(status.uploadSpeedLimit, 50_000n);
      assert.equal(status.downloadSpeedLimit, 200_000n);
      assert.equal(status.uploadQueueLength, 12n);
      assert.equal(status.totalSourceCount, 345n);
      assert.equal(status.ed2kUsers, 10_000n);
      assert.equal(status.kadUsers, 20_000n);
      assert.equal(status.ed2kFiles, 30_000n);
      assert.equal(status.kadFiles, 40_000n);
      assert.equal(status.kadNodes, 500n);
      assert.equal(status.sessionSentBytes, 1_111_111n);
      assert.equal(status.sessionReceivedBytes, 2_222_222n);
      assert.deepEqual(status.networksEnabled, { ed2k: true, kad: true });
   });

   it("decodes IPv6 advertising state, buddy served stats, and optional Kad distribution", async () => {
      const fake = createFakeConnection();
      const status = new ec.Status(fake.connection);
      const stats = statsReply();
      stats.add(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_STATS_BUDDY_SERVED, 3));
      stats.add(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_STATS_BUDDY_SERVED_LIMIT, 8));
      stats.add(new ec.ECCustomTag(ec.ECTagNames.EC_TAG_STATS_KAD_DISTRIBUTION, new Uint8Array([1, 2, 3, 4])));
      fake.queueReply(stats);
      fake.queueReply(
         connStateReply(
            new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_CONNSTATE, 0x15, [
               new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_IPV6_STATE, ec.ECIPv6AdvertisingState.VERIFIED_BY_SERVER),
               new ec.ECStringTag(ec.ECTagNames.EC_TAG_IPV6_PUBLIC_IP, "2001:db8::42"),
            ]),
         ),
      );

      await status.fetch({ includeKadDistribution: true });

      assert.notEqual(fake.sent[0]?.find(ec.ECTagNames.EC_TAG_STATS_KAD_DISTRIBUTION), undefined);
      assert.equal(status.ipv6State, ec.ECIPv6AdvertisingState.VERIFIED_BY_SERVER);
      assert.equal(status.ipv6PublicIp, "2001:db8::42");
      assert.equal(status.buddyServed, 3n);
      assert.equal(status.buddyServedLimit, 8n);
      assert.deepEqual(status.kadDistribution, new Uint8Array([1, 2, 3, 4]));
   });

   it("decodes overhead, banned count, lifetime totals, and shared file count", async () => {
      const fake = createFakeConnection();
      const status = new ec.Status(fake.connection);
      const stats = statsReply();
      stats.add(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_STATS_UP_OVERHEAD, 1_234));
      stats.add(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_STATS_DOWN_OVERHEAD, 5_678));
      stats.add(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_STATS_BANNED_COUNT, 7));
      stats.add(new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_STATS_TOTAL_SENT_BYTES, 9_876_543_210n));
      stats.add(new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_STATS_TOTAL_RECEIVED_BYTES, 12_345_678_901n));
      stats.add(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_STATS_SHARED_FILE_COUNT, 321));
      fake.queueReply(stats);
      fake.queueReply(connStateReply(connStateTag({ bitmask: 0x01 })));

      await status.fetch();

      assert.equal(status.upOverhead, 1_234n);
      assert.equal(status.downOverhead, 5_678n);
      assert.equal(status.bannedCount, 7n);
      assert.equal(status.totalSentBytes, 9_876_543_210n);
      assert.equal(status.totalReceivedBytes, 12_345_678_901n);
      assert.equal(status.sharedFileCount, 321n);
   });

   it("decodes Kad diagnostics, buddy state, clientId, and 128-bit kadId when present", async () => {
      const fake = createFakeConnection();
      const status = new ec.Status(fake.connection);
      const stats = statsReply();
      stats.add(new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_STATS_KAD_FIREWALLED_UDP, 1));
      stats.add(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_STATS_KAD_INDEXED_SOURCES, 111));
      stats.add(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_STATS_KAD_INDEXED_KEYWORDS, 222));
      stats.add(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_STATS_KAD_INDEXED_NOTES, 333));
      stats.add(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_STATS_KAD_INDEXED_LOAD, 444));
      stats.add(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_STATS_KAD_IP_ADDRESS, ec.packIPv4ToUint32("203.0.113.42")));
      stats.add(new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_STATS_KAD_IN_LAN_MODE, 0));
      stats.add(new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_STATS_BUDDY_STATUS, ec.ECBuddyStatus.CONNECTED));
      stats.add(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_STATS_BUDDY_IP, ec.packIPv4ToUint32("198.51.100.7")));
      stats.add(new ec.ECUInt16Tag(ec.ECTagNames.EC_TAG_STATS_BUDDY_PORT, 4672));
      fake.queueReply(stats);
      // Leading zero nibble in 128-bit Kad ID to verify 32-char lowercase hex padding.
      const rawKadId = 0x00112233445566778899aabbccddeeffn;
      fake.queueReply(
         connStateReply(
            new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_CONNSTATE, 0x15, [
               new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_ED2K_ID, 500_000),
               new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_CLIENT_ID, ec.packIPv4ToUint32("203.0.113.42")),
               new ec.ECUInt128Tag(ec.ECTagNames.EC_TAG_KAD_ID, rawKadId),
            ]),
         ),
      );

      await status.fetch();

      assert.equal(status.kadFirewalledUdp, true);
      assert.equal(status.kadIndexedSources, 111n);
      assert.equal(status.kadIndexedKeywords, 222n);
      assert.equal(status.kadIndexedNotes, 333n);
      assert.equal(status.kadIndexedLoad, 444n);
      assert.equal(status.kadIpAddress, "203.0.113.42");
      assert.equal(status.kadInLanMode, false);
      assert.equal(status.buddyStatus, ec.ECBuddyStatus.CONNECTED);
      assert.equal(status.buddyIp, "198.51.100.7");
      assert.equal(status.buddyPort, 4672);
      assert.equal(status.ed2kId, 500_000n);
      assert.equal(status.clientId, BigInt(ec.packIPv4ToUint32("203.0.113.42")));
      assert.equal(status.kadId, "00112233445566778899aabbccddeeff");
   });

   it("leaves Kad diagnostics, buddy fields, version check, and kadId undefined when absent", async () => {
      const fake = createFakeConnection();
      const status = new ec.Status(fake.connection);
      fake.queueReply(statsReply());
      fake.queueReply(
         connStateReply(
            new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_CONNSTATE, 0x00, [new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_CLIENT_ID, 0)]),
         ),
      );

      await status.fetch();

      assert.equal(status.upOverhead, undefined);
      assert.equal(status.downOverhead, undefined);
      assert.equal(status.bannedCount, undefined);
      assert.equal(status.totalSentBytes, undefined);
      assert.equal(status.totalReceivedBytes, undefined);
      assert.equal(status.sharedFileCount, undefined);
      assert.equal(status.kadFirewalledUdp, undefined);
      assert.equal(status.kadIndexedSources, undefined);
      assert.equal(status.kadIndexedKeywords, undefined);
      assert.equal(status.kadIndexedNotes, undefined);
      assert.equal(status.kadIndexedLoad, undefined);
      assert.equal(status.kadIpAddress, undefined);
      assert.equal(status.kadInLanMode, undefined);
      assert.equal(status.buddyStatus, undefined);
      assert.equal(status.buddyIp, undefined);
      assert.equal(status.buddyPort, undefined);
      assert.equal(status.versionCheckLatest, undefined);
      assert.equal(status.versionCheckTimestamp, undefined);
      assert.equal(status.versionCheckOutdated, undefined);
      assert.equal(status.clientId, 0n);
      assert.equal(status.kadId, undefined);
   });

   it("decodes buddy disconnected state (0.0.0.0:0) and Kad LAN mode true", async () => {
      const fake = createFakeConnection();
      const status = new ec.Status(fake.connection);
      const stats = statsReply();
      stats.add(new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_STATS_KAD_FIREWALLED_UDP, 0));
      stats.add(new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_STATS_KAD_IN_LAN_MODE, 1));
      stats.add(new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_STATS_BUDDY_STATUS, ec.ECBuddyStatus.DISCONNECTED));
      stats.add(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_STATS_BUDDY_IP, 0));
      stats.add(new ec.ECUInt16Tag(ec.ECTagNames.EC_TAG_STATS_BUDDY_PORT, 0));
      fake.queueReply(stats);
      fake.queueReply(connStateReply(connStateTag({ bitmask: 0x14 })));

      await status.fetch();

      assert.equal(status.kadFirewalledUdp, false);
      assert.equal(status.kadInLanMode, true);
      assert.equal(status.buddyStatus, ec.ECBuddyStatus.DISCONNECTED);
      assert.equal(status.buddyIp, "0.0.0.0");
      assert.equal(status.buddyPort, 0);
   });

   it("decodes version check result when up-to-date and when outdated", async () => {
      const fake = createFakeConnection();
      const status = new ec.Status(fake.connection);

      const upToDateStats = statsReply();
      upToDateStats.add(new ec.ECStringTag(ec.ECTagNames.EC_TAG_GENERAL_VERSION_CHECK_LATEST, "3.3.0"));
      upToDateStats.add(new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_GENERAL_VERSION_CHECK_TIMESTAMP, 1_760_000_000n));
      fake.queueReply(upToDateStats);
      fake.queueReply(connStateReply(connStateTag({ bitmask: 0x01 })));
      await status.fetch();

      assert.equal(status.versionCheckLatest, "3.3.0");
      assert.equal(status.versionCheckTimestamp, 1_760_000_000n);
      assert.equal(status.versionCheckOutdated, false);

      const outdatedStats = statsReply();
      outdatedStats.add(new ec.ECStringTag(ec.ECTagNames.EC_TAG_GENERAL_VERSION_CHECK_LATEST, "3.4.0"));
      outdatedStats.add(new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_GENERAL_VERSION_CHECK_TIMESTAMP, 1_760_003_600n));
      outdatedStats.add(new ec.ECCustomTag(ec.ECTagNames.EC_TAG_GENERAL_VERSION_CHECK_OUTDATED, new Uint8Array()));
      fake.queueReply(outdatedStats);
      fake.queueReply(connStateReply(connStateTag({ bitmask: 0x01 })));
      await status.fetch();

      assert.equal(status.versionCheckLatest, "3.4.0");
      assert.equal(status.versionCheckTimestamp, 1_760_003_600n);
      assert.equal(status.versionCheckOutdated, true);
   });

   it("throws when the EC_OP_STAT_REQ reply has an unexpected opcode", async () => {
      const fake = createFakeConnection();
      const status = new ec.Status(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));

      await expectRejection(status.fetch(), /EC_OP_STATS/);
   });

   it("throws when the EC_OP_GET_CONNSTATE reply has an unexpected opcode", async () => {
      const fake = createFakeConnection();
      const status = new ec.Status(fake.connection);
      fake.queueReply(statsReply());
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));

      await expectRejection(status.fetch(), /EC_OP_MISC_DATA/);
   });
});

describe("Status.applyNotification", () => {
   it("applies an EC_OP_STATS push carrying only EC_TAG_CONNSTATE, leaving prior speeds untouched", async () => {
      const fake = createFakeConnection();
      const status = new ec.Status(fake.connection);
      fake.queueReply(statsReply());
      fake.queueReply(connStateReply(connStateTag({ bitmask: 0x01 })));
      await status.fetch();

      const notification = new ec.ECPacket(ec.ECOpcode.EC_OP_STATS);
      notification.add(connStateTag({ bitmask: 0x04 }));
      const applied = status.applyNotification(notification);

      assert.equal(applied, true);
      assert.equal(status.kadConnected, true);
      assert.equal(status.ed2kConnected, false);
      // fetch()'s stats snapshot must survive a connState-only notification.
      assert.equal(status.uploadSpeed, 1_000n);
   });

   it("updates clientId and kadId from a connState notification without clobbering stats fields", async () => {
      const fake = createFakeConnection();
      const status = new ec.Status(fake.connection);
      const stats = statsReply();
      stats.add(new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_STATS_BUDDY_STATUS, ec.ECBuddyStatus.CONNECTING));
      stats.add(new ec.ECStringTag(ec.ECTagNames.EC_TAG_GENERAL_VERSION_CHECK_LATEST, "3.3.0"));
      fake.queueReply(stats);
      fake.queueReply(connStateReply(connStateTag({ bitmask: 0x01 })));
      await status.fetch();

      const notification = new ec.ECPacket(ec.ECOpcode.EC_OP_STATS);
      notification.add(
         new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_CONNSTATE, 0x14, [
            new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_CLIENT_ID, 1),
            new ec.ECUInt128Tag(ec.ECTagNames.EC_TAG_KAD_ID, 0xabcdef0123456789abcdef0123456789n),
         ]),
      );

      assert.equal(status.applyNotification(notification), true);
      assert.equal(status.clientId, 1n);
      assert.equal(status.kadId, "abcdef0123456789abcdef0123456789");
      assert.equal(status.buddyStatus, ec.ECBuddyStatus.CONNECTING);
      assert.equal(status.versionCheckLatest, "3.3.0");
   });

   it("returns false for any opcode other than EC_OP_STATS", () => {
      const status = new ec.Status(createFakeConnection().connection);
      assert.equal(status.applyNotification(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP)), false);
   });

   it("returns false when the EC_OP_STATS packet carries no EC_TAG_CONNSTATE", () => {
      const status = new ec.Status(createFakeConnection().connection);
      assert.equal(status.applyNotification(new ec.ECPacket(ec.ECOpcode.EC_OP_STATS)), false);
   });
});

describe("Status.loggerMessages", () => {
   it("decodes EC_TAG_STATS_LOGGER_MESSAGE children in order and resets to [] when absent on next poll", async () => {
      const fake = createFakeConnection();
      const status = new ec.Status(fake.connection);
      assert.deepEqual(status.loggerMessages, []);

      const statsWithLogs = statsReply();
      statsWithLogs.add(
         new ec.ECCustomTag(ec.ECTagNames.EC_TAG_STATS_LOGGER_MESSAGE, new Uint8Array(), [
            new ec.ECStringTag(ec.ECTagNames.EC_TAG_STRING, " Connected to server"),
            new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_DETAIL_LEVEL, 0),
            new ec.ECStringTag(ec.ECTagNames.EC_TAG_STRING, "!LowID warning"),
            new ec.ECStringTag(ec.ECTagNames.EC_TAG_STRING, ".debug trace"),
         ]),
      );
      fake.queueReply(statsWithLogs);
      fake.queueReply(connStateReply(connStateTag({ bitmask: 0x01 })));
      await status.fetch();

      assert.deepEqual(status.loggerMessages, [" Connected to server", "!LowID warning", ".debug trace"]);

      // A connState-only notification must not clobber the last stats poll's loggerMessages.
      const notification = new ec.ECPacket(ec.ECOpcode.EC_OP_STATS);
      notification.add(connStateTag({ bitmask: 0x05 }));
      assert.equal(status.applyNotification(notification), true);
      assert.deepEqual(status.loggerMessages, [" Connected to server", "!LowID warning", ".debug trace"]);

      // Next stats poll with no EC_TAG_STATS_LOGGER_MESSAGE resets loggerMessages to [].
      fake.queueReply(statsReply());
      fake.queueReply(connStateReply(connStateTag({ bitmask: 0x05 })));
      await status.fetch();

      assert.deepEqual(status.loggerMessages, []);
   });
});

describe("Status.kadBuddyStats", () => {
   it("decodes EC_TAG_KAD_BUDDY serving, own, rendezvous, and direct NAT-T counters", async () => {
      const fake = createFakeConnection();
      const status = new ec.Status(fake.connection);

      const stats = statsReply();
      stats.add(
         new ec.ECCustomTag(ec.ECTagNames.EC_TAG_KAD_BUDDY, new Uint8Array(), [
            new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_KAD_BUDDY_PENDING, 2),
            new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_KAD_BUDDY_SERVING_REQUESTS, 10n),
            new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_KAD_BUDDY_SERVING_CALLBACK_BYTES, 4096n),
            new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_KAD_BUDDY_SERVING_CALLBACK_REQUESTS_PEAK, 7n),
            new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_KAD_BUDDY_OWN_SEARCHES, 3n),
            new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_KAD_BUDDY_OWN_RENDEZVOUS_ACCEPTED, 4n),
            new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_KAD_BUDDY_OWN_REQUESTED_RENDEZVOUS_FAILED, 1n),
            new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_KAD_BUDDY_OWN_NEEDED_SECONDS, 120n),
            new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_KAD_BUDDY_NATT_DIRECT_SERVED_RECEIVED, 5n),
            new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_KAD_BUDDY_NATT_DIRECT_REQUESTED_CONNECTED, 2n),
         ]),
      );
      fake.queueReply(stats);
      fake.queueReply(connStateReply(connStateTag({ bitmask: 0x14 })));
      await status.fetch();

      assert.equal(status.kadBuddyStats?.pending, 2n);
      assert.equal(status.kadBuddyStats?.serving.requests, 10n);
      assert.equal(status.kadBuddyStats?.serving.callbackBytes, 4096n);
      assert.equal(status.kadBuddyStats?.serving.callbackRequestsPeak, 7n);
      assert.equal(status.kadBuddyStats?.own.searches, 3n);
      assert.equal(status.kadBuddyStats?.own.rendezvous.accepted, 4n);
      assert.equal(status.kadBuddyStats?.own.requestedRendezvous.failed, 1n);
      assert.equal(status.kadBuddyStats?.own.neededSeconds, 120n);
      assert.equal(status.kadBuddyStats?.nattDirect?.served.received, 5n);
      assert.equal(status.kadBuddyStats?.nattDirect?.requested.connected, 2n);

      // Absent EC_TAG_KAD_BUDDY resets kadBuddyStats to undefined.
      fake.queueReply(statsReply());
      fake.queueReply(connStateReply(connStateTag({ bitmask: 0x14 })));
      await status.fetch();
      assert.equal(status.kadBuddyStats, undefined);
   });

   it("leaves nattDirect undefined and defaults counters to 0n when EC_TAG_KAD_BUDDY has no children", async () => {
      const fake = createFakeConnection();
      const status = new ec.Status(fake.connection);

      const stats = statsReply();
      stats.add(new ec.ECCustomTag(ec.ECTagNames.EC_TAG_KAD_BUDDY, new Uint8Array()));
      fake.queueReply(stats);
      fake.queueReply(connStateReply(connStateTag({ bitmask: 0x14 })));
      await status.fetch();

      assert.equal(status.kadBuddyStats?.pending, 0n);
      assert.equal(status.kadBuddyStats?.serving.requests, 0n);
      assert.equal(status.kadBuddyStats?.own.searches, 0n);
      assert.equal(status.kadBuddyStats?.nattDirect, undefined);
   });
});
