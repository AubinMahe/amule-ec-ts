import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as ec from "../src/index.js";
import { createFakeConnection, expectRejection } from "./testUtils.js";

function statsReply(): ec.ECPacket {
   const packet = new ec.ECPacket(ec.ECOpcode.EC_OP_STATS);
   packet.add(new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_STATS_UL_SPEED, 1_000n));
   packet.add(new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_STATS_DL_SPEED, 2_000n));
   packet.add(new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_STATS_TEMP_FREE_SPACE, 500_000_000n));
   packet.add(new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_STATS_INCOMING_FREE_SPACE, 300_000_000n));
   packet.add(new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_STATS_CPU_MILLISECONDS, 12_345n));
   packet.add(new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_STATS_RESIDENT_MEMORY_BYTES, 67_890_000n));
   packet.add(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_STATS_ACTIVE_CONNECTIONS, 42));
   packet.add(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_STATS_UPTIME_SECONDS, 3_600));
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
}): ec.ECTag {
   const children: ec.ECTag[] = [];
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

   it("returns false for any opcode other than EC_OP_STATS", () => {
      const status = new ec.Status(createFakeConnection().connection);
      assert.equal(status.applyNotification(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP)), false);
   });

   it("returns false when the EC_OP_STATS packet carries no EC_TAG_CONNSTATE", () => {
      const status = new ec.Status(createFakeConnection().connection);
      assert.equal(status.applyNotification(new ec.ECPacket(ec.ECOpcode.EC_OP_STATS)), false);
   });
});
