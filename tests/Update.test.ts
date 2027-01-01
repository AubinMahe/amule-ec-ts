import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as ec from "../src/index.js";
import { createFakeConnection, expectRejection } from "./testUtils.js";

describe("Update.fetch", () => {
   it("throws when the daemon never confirmed EC_TAG_CAN_PARTIAL_UPDATE, without sending anything", async () => {
      const fake = createFakeConnection();
      const update = new ec.Update(fake.connection);

      await expectRejection(update.fetch(), /EC_TAG_CAN_PARTIAL_UPDATE/);
      assert.equal(fake.sent.length, 0);
   });

   it("sends EC_OP_GET_UPDATE with EC_TAG_DETAIL_LEVEL=EC_DETAIL_INC_UPDATE", async () => {
      const fake = createFakeConnection();
      fake.connection.remoteCapabilities.partialUpdate = true;
      const update = new ec.Update(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_SHARED_FILES));

      await update.fetch();

      assert.equal(fake.sent[0]?.opcode, ec.ECOpcode.EC_OP_GET_UPDATE);
      const detailTag = fake.sent[0]?.find(ec.ECTagNames.EC_TAG_DETAIL_LEVEL);
      assert.equal(detailTag?.intValue, BigInt(ec.ECDetailLevel.EC_DETAIL_INC_UPDATE));
   });

   it("throws a generic error on any unexpected opcode", async () => {
      const fake = createFakeConnection();
      fake.connection.remoteCapabilities.partialUpdate = true;
      const update = new ec.Update(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));

      await expectRejection(update.fetch(), /EC_OP_SHARED_FILES/);
   });

   it("parses top-level EC_TAG_KNOWNFILE/EC_TAG_PARTFILE into sharedFiles/downloads", async () => {
      const fake = createFakeConnection();
      fake.connection.remoteCapabilities.partialUpdate = true;
      const update = new ec.Update(fake.connection);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_SHARED_FILES);
      reply.add(
         new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_KNOWNFILE, 1, [
            new ec.ECStringTag(ec.ECTagNames.EC_TAG_PARTFILE_NAME, "shared.iso"),
         ]),
      );
      reply.add(
         new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_PARTFILE, 2, [
            new ec.ECStringTag(ec.ECTagNames.EC_TAG_PARTFILE_NAME, "download.iso"),
         ]),
      );
      fake.queueReply(reply);

      await update.fetch();

      assert.equal(update.sharedFiles.length, 1);
      assert.equal(update.sharedFiles[0]?.name, "shared.iso");
      assert.equal(update.downloads.length, 1);
      assert.equal(update.downloads[0]?.name, "download.iso");
   });

   it("EC_TAG_FILE_REMOVED drops the ECID from both sharedFiles and downloads", async () => {
      const fake = createFakeConnection();
      fake.connection.remoteCapabilities.partialUpdate = true;
      const update = new ec.Update(fake.connection);
      const firstReply = new ec.ECPacket(ec.ECOpcode.EC_OP_SHARED_FILES);
      firstReply.add(
         new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_KNOWNFILE, 1, [
            new ec.ECStringTag(ec.ECTagNames.EC_TAG_PARTFILE_NAME, "shared.iso"),
         ]),
      );
      fake.queueReply(firstReply);
      await update.fetch();
      assert.equal(update.sharedFiles.length, 1);

      const secondReply = new ec.ECPacket(ec.ECOpcode.EC_OP_SHARED_FILES);
      secondReply.add(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_FILE_REMOVED, 1));
      fake.queueReply(secondReply);
      await update.fetch();

      assert.equal(update.sharedFiles.length, 0);
   });

   it("parses the EC_TAG_CLIENT container's children into clients, decoding the anti-host-order user IP", async () => {
      const fake = createFakeConnection();
      fake.connection.remoteCapabilities.partialUpdate = true;
      const update = new ec.Update(fake.connection);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_SHARED_FILES);
      reply.add(
         new ec.ECCustomTag(ec.ECTagNames.EC_TAG_CLIENT, new Uint8Array(), [
            new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_CLIENT, 42, [
               new ec.ECStringTag(ec.ECTagNames.EC_TAG_CLIENT_NAME, "peer1"),
               // packIPv4ToUint32 uses the same "anti-host order" (LSB = first
               // octet) as this field's wire encoding - see ipFromUint32's doc.
               new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_CLIENT_USER_IP, ec.packIPv4ToUint32("192.0.2.1")),
               new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_CLIENT_EXT_PROTOCOL, 1),
            ]),
         ]),
      );
      fake.queueReply(reply);

      await update.fetch();

      assert.equal(update.clients.length, 1);
      assert.partialDeepStrictEqual(update.clients[0], {
         ecid: 42n,
         name: "peer1",
         userIp: "192.0.2.1",
         extProtocol: true,
      });
   });

   it("decodes a client's connected flag and eMuleAI mod capabilities", async () => {
      const fake = createFakeConnection();
      fake.connection.remoteCapabilities.partialUpdate = true;
      const update = new ec.Update(fake.connection);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_SHARED_FILES);
      reply.add(
         new ec.ECCustomTag(ec.ECTagNames.EC_TAG_CLIENT, new Uint8Array(), [
            new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_CLIENT, 42, [
               new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_CLIENT_CONNECTED, 1),
               new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_CLIENT_MOD_CAPABILITIES, 0b00100),
            ]),
         ]),
      );
      fake.queueReply(reply);

      await update.fetch();

      assert.equal(update.clients[0]?.connected, true);
      assert.equal(update.clients[0]?.modCapabilities?.ipv6, true);
      assert.equal(update.clients[0]?.modCapabilities?.natTraversal, false);
   });

   it("parses the EC_TAG_SERVER container's children into servers, keyed by ECID", async () => {
      const fake = createFakeConnection();
      fake.connection.remoteCapabilities.partialUpdate = true;
      const update = new ec.Update(fake.connection);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_SHARED_FILES);
      reply.add(
         new ec.ECCustomTag(ec.ECTagNames.EC_TAG_SERVER, new Uint8Array(), [
            new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_SERVER, 7, [
               new ec.ECStringTag(ec.ECTagNames.EC_TAG_SERVER_NAME, "eMule Security"),
               new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_SERVER_IP, ec.packIPv4ToUint32("192.0.2.1")),
               new ec.ECUInt16Tag(ec.ECTagNames.EC_TAG_SERVER_PORT, 4661),
            ]),
         ]),
      );
      fake.queueReply(reply);

      await update.fetch();

      assert.equal(update.servers.length, 1);
      assert.partialDeepStrictEqual(update.servers[0], {
         ecid: 7n,
         name: "eMule Security",
         ip: "192.0.2.1",
         port: 4661n,
      });
   });

   it("parses the EC_TAG_FRIEND container's children into friends", async () => {
      const fake = createFakeConnection();
      fake.connection.remoteCapabilities.partialUpdate = true;
      const update = new ec.Update(fake.connection);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_SHARED_FILES);
      reply.add(
         new ec.ECCustomTag(ec.ECTagNames.EC_TAG_FRIEND, new Uint8Array(), [
            new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_FRIEND, 5, [
               new ec.ECStringTag(ec.ECTagNames.EC_TAG_FRIEND_NAME, "Alice"),
               new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_FRIEND_CLIENT, 0),
            ]),
         ]),
      );
      fake.queueReply(reply);

      await update.fetch();

      assert.equal(update.friends.length, 1);
      assert.partialDeepStrictEqual(update.friends[0], {
         ecid: 5n,
         name: "Alice",
         linkedClientEcid: 0n,
      });
   });

   it("decodes a friend's connected flag, echoed from its linked client", async () => {
      const fake = createFakeConnection();
      fake.connection.remoteCapabilities.partialUpdate = true;
      const update = new ec.Update(fake.connection);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_SHARED_FILES);
      reply.add(
         new ec.ECCustomTag(ec.ECTagNames.EC_TAG_FRIEND, new Uint8Array(), [
            new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_FRIEND, 5, [
               new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_FRIEND_CLIENT, 9),
               new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_CLIENT_CONNECTED, 1),
            ]),
         ]),
      );
      fake.queueReply(reply);

      await update.fetch();

      assert.equal(update.friends[0]?.connected, true);
   });

   it("merges a later partial poll onto the previous snapshot instead of discarding unmentioned fields", async () => {
      const fake = createFakeConnection();
      fake.connection.remoteCapabilities.partialUpdate = true;
      const update = new ec.Update(fake.connection);

      const firstReply = new ec.ECPacket(ec.ECOpcode.EC_OP_SHARED_FILES);
      firstReply.add(
         new ec.ECCustomTag(ec.ECTagNames.EC_TAG_CLIENT, new Uint8Array(), [
            new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_CLIENT, 42, [
               new ec.ECStringTag(ec.ECTagNames.EC_TAG_CLIENT_NAME, "peer1"),
               new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_CLIENT_UP_SPEED, 100),
            ]),
         ]),
      );
      fake.queueReply(firstReply);
      await update.fetch();

      // Second poll only reports the changed field (upSpeed) - name is
      // unchanged since last cycle and so is omitted by the daemon.
      const secondReply = new ec.ECPacket(ec.ECOpcode.EC_OP_SHARED_FILES);
      secondReply.add(
         new ec.ECCustomTag(ec.ECTagNames.EC_TAG_CLIENT, new Uint8Array(), [
            new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_CLIENT, 42, [new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_CLIENT_UP_SPEED, 200)]),
         ]),
      );
      fake.queueReply(secondReply);
      await update.fetch();

      assert.equal(update.clients.length, 1);
      assert.equal(update.clients[0]?.name, "peer1");
      assert.equal(update.clients[0]?.uploadSpeed, 200n);
   });

   it("keeps a client's previous modCapabilities/connected when a later poll omits them (unchanged)", async () => {
      const fake = createFakeConnection();
      fake.connection.remoteCapabilities.partialUpdate = true;
      const update = new ec.Update(fake.connection);

      const firstReply = new ec.ECPacket(ec.ECOpcode.EC_OP_SHARED_FILES);
      firstReply.add(
         new ec.ECCustomTag(ec.ECTagNames.EC_TAG_CLIENT, new Uint8Array(), [
            new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_CLIENT, 42, [
               new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_CLIENT_CONNECTED, 1),
               new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_CLIENT_MOD_CAPABILITIES, 0b00001),
            ]),
         ]),
      );
      fake.queueReply(firstReply);
      await update.fetch();

      // Second poll only reports an unrelated field - connected/modCapabilities are unchanged
      // since last cycle and so are omitted by the daemon.
      const secondReply = new ec.ECPacket(ec.ECOpcode.EC_OP_SHARED_FILES);
      secondReply.add(
         new ec.ECCustomTag(ec.ECTagNames.EC_TAG_CLIENT, new Uint8Array(), [
            new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_CLIENT, 42, [new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_CLIENT_UP_SPEED, 200)]),
         ]),
      );
      fake.queueReply(secondReply);
      await update.fetch();

      assert.equal(update.clients[0]?.connected, true);
      assert.equal(update.clients[0]?.modCapabilities?.extendedSourceExchange, true);
   });

   it("merges a later partial poll onto the previous server snapshot instead of discarding unmentioned fields", async () => {
      const fake = createFakeConnection();
      fake.connection.remoteCapabilities.partialUpdate = true;
      const update = new ec.Update(fake.connection);

      const firstReply = new ec.ECPacket(ec.ECOpcode.EC_OP_SHARED_FILES);
      firstReply.add(
         new ec.ECCustomTag(ec.ECTagNames.EC_TAG_SERVER, new Uint8Array(), [
            new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_SERVER, 7, [
               new ec.ECStringTag(ec.ECTagNames.EC_TAG_SERVER_NAME, "eMule Security"),
               new ec.ECUInt16Tag(ec.ECTagNames.EC_TAG_SERVER_PORT, 4661),
            ]),
         ]),
      );
      fake.queueReply(firstReply);
      await update.fetch();

      // Second poll only reports the changed field (port) - name is
      // unchanged since last cycle and so is omitted by the daemon.
      const secondReply = new ec.ECPacket(ec.ECOpcode.EC_OP_SHARED_FILES);
      secondReply.add(
         new ec.ECCustomTag(ec.ECTagNames.EC_TAG_SERVER, new Uint8Array(), [
            new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_SERVER, 7, [new ec.ECUInt16Tag(ec.ECTagNames.EC_TAG_SERVER_PORT, 4662)]),
         ]),
      );
      fake.queueReply(secondReply);
      await update.fetch();

      assert.equal(update.servers.length, 1);
      assert.equal(update.servers[0]?.name, "eMule Security");
      assert.equal(update.servers[0]?.port, 4662n);
   });

   it("merges a later partial poll onto the previous friend snapshot instead of discarding unmentioned fields", async () => {
      const fake = createFakeConnection();
      fake.connection.remoteCapabilities.partialUpdate = true;
      const update = new ec.Update(fake.connection);

      const firstReply = new ec.ECPacket(ec.ECOpcode.EC_OP_SHARED_FILES);
      firstReply.add(
         new ec.ECCustomTag(ec.ECTagNames.EC_TAG_FRIEND, new Uint8Array(), [
            new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_FRIEND, 5, [
               new ec.ECStringTag(ec.ECTagNames.EC_TAG_FRIEND_NAME, "Alice"),
               new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_FRIEND_CLIENT, 0),
            ]),
         ]),
      );
      fake.queueReply(firstReply);
      await update.fetch();

      // Second poll only reports the changed field (linkedClientEcid, Alice
      // just came online) - name is unchanged since last cycle and so is
      // omitted by the daemon.
      const secondReply = new ec.ECPacket(ec.ECOpcode.EC_OP_SHARED_FILES);
      secondReply.add(
         new ec.ECCustomTag(ec.ECTagNames.EC_TAG_FRIEND, new Uint8Array(), [
            new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_FRIEND, 5, [new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_FRIEND_CLIENT, 99)]),
         ]),
      );
      fake.queueReply(secondReply);
      await update.fetch();

      assert.equal(update.friends.length, 1);
      assert.equal(update.friends[0]?.name, "Alice");
      assert.equal(update.friends[0]?.linkedClientEcid, 99n);
   });

   it("decodes and merges client IPv6, routing, origin mask, and nextAskAt fields (#2495/#2551/#2561/#2598)", async () => {
      const fake = createFakeConnection();
      fake.connection.remoteCapabilities.partialUpdate = true;
      const update = new ec.Update(fake.connection);

      const firstReply = new ec.ECPacket(ec.ECOpcode.EC_OP_SHARED_FILES);
      firstReply.add(
         new ec.ECCustomTag(ec.ECTagNames.EC_TAG_CLIENT, new Uint8Array(), [
            new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_CLIENT, 77, [
               new ec.ECStringTag(ec.ECTagNames.EC_TAG_CLIENT_USER_IPV6, "2001:db8::77"),
               new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_CLIENT_FROM_MASK, 0x05),
               new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_CLIENT_CONTACT_ROUTE, 0x12),
               new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_CLIENT_CONNECTION_ROUTE, 0x51),
               new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_CLIENT_NEXT_ASK_AT, 1_765_000_000n),
            ]),
         ]),
      );
      fake.queueReply(firstReply);
      await update.fetch();

      const first = update.clients[0];
      assert.equal(first?.userIpv6, "2001:db8::77");
      assert.equal(first?.sourceOriginMask, 0x05);
      assert.equal(first?.contactRoute, 0x12);
      assert.equal(first?.connectionRoute, 0x51);
      assert.equal(first?.nextAskAt, 1_765_000_000n);

      // Partial incremental update changing only nextAskAt preserves the rest
      const secondReply = new ec.ECPacket(ec.ECOpcode.EC_OP_SHARED_FILES);
      secondReply.add(
         new ec.ECCustomTag(ec.ECTagNames.EC_TAG_CLIENT, new Uint8Array(), [
            new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_CLIENT, 77, [
               new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_CLIENT_NEXT_ASK_AT, 1_765_000_600n),
            ]),
         ]),
      );
      fake.queueReply(secondReply);
      await update.fetch();

      const merged = update.clients[0];
      assert.equal(merged?.userIpv6, "2001:db8::77");
      assert.equal(merged?.sourceOriginMask, 0x05);
      assert.equal(merged?.contactRoute, 0x12);
      assert.equal(merged?.connectionRoute, 0x51);
      assert.equal(merged?.nextAskAt, 1_765_000_600n);
   });

   it("decodes and merges upload queue timing and turn failure fields (#3061)", async () => {
      const fake = createFakeConnection();
      fake.connection.remoteCapabilities.partialUpdate = true;
      const update = new ec.Update(fake.connection);

      const firstReply = new ec.ECPacket(ec.ECOpcode.EC_OP_SHARED_FILES);
      firstReply.add(
         new ec.ECCustomTag(ec.ECTagNames.EC_TAG_CLIENT, new Uint8Array(), [
            new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_CLIENT, 88, [
               new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_CLIENT_UPLOAD_WAIT_STARTED_AT, 1_767_000_100n),
               new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_CLIENT_LAST_UPLOAD_REQUEST_AT, 1_767_000_500n),
               new ec.ECUInt16Tag(ec.ECTagNames.EC_TAG_CLIENT_UPLOAD_TURN_FAILURES, 2),
            ]),
         ]),
      );
      fake.queueReply(firstReply);
      await update.fetch();

      const first = update.clients[0];
      assert.equal(first?.uploadWaitStartedAt, 1_767_000_100n);
      assert.equal(first?.lastUploadRequestAt, 1_767_000_500n);
      assert.equal(first?.uploadTurnFailures, 2);

      // Incremental update changing only uploadTurnFailures preserves timestamps.
      const secondReply = new ec.ECPacket(ec.ECOpcode.EC_OP_SHARED_FILES);
      secondReply.add(
         new ec.ECCustomTag(ec.ECTagNames.EC_TAG_CLIENT, new Uint8Array(), [
            new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_CLIENT, 88, [
               new ec.ECUInt16Tag(ec.ECTagNames.EC_TAG_CLIENT_UPLOAD_TURN_FAILURES, 3),
            ]),
         ]),
      );
      fake.queueReply(secondReply);
      await update.fetch();

      const merged = update.clients[0];
      assert.equal(merged?.uploadWaitStartedAt, 1_767_000_100n);
      assert.equal(merged?.lastUploadRequestAt, 1_767_000_500n);
      assert.equal(merged?.uploadTurnFailures, 3);
   });

   it("loops EC_OP_GET_UPDATE while EC_TAG_UPDATE_MORE is present and merges all pages (#2927)", async () => {
      const fake = createFakeConnection();
      fake.connection.remoteCapabilities.partialUpdate = true;
      const update = new ec.Update(fake.connection);

      const page1 = new ec.ECPacket(ec.ECOpcode.EC_OP_SHARED_FILES);
      page1.add(
         new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_PARTFILE, 10, [
            new ec.ECStringTag(ec.ECTagNames.EC_TAG_PARTFILE_NAME, "dl-one.mkv"),
         ]),
      );
      page1.add(new ec.ECCustomTag(ec.ECTagNames.EC_TAG_UPDATE_MORE, new Uint8Array()));

      const page2 = new ec.ECPacket(ec.ECOpcode.EC_OP_SHARED_FILES);
      page2.add(
         new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_KNOWNFILE, 20, [
            new ec.ECStringTag(ec.ECTagNames.EC_TAG_PARTFILE_NAME, "shared-one.mkv"),
         ]),
      );
      page2.add(
         new ec.ECCustomTag(ec.ECTagNames.EC_TAG_CLIENT, new Uint8Array(), [
            new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_CLIENT, 30, [new ec.ECStringTag(ec.ECTagNames.EC_TAG_CLIENT_NAME, "PeerA")]),
         ]),
      );

      fake.queueReply(page1);
      fake.queueReply(page2);

      await update.fetch();

      assert.equal(fake.sent.length, 2);
      assert.equal(update.downloads.length, 1);
      assert.equal(update.downloads[0]?.name, "dl-one.mkv");
      assert.equal(update.sharedFiles.length, 1);
      assert.equal(update.sharedFiles[0]?.name, "shared-one.mkv");
      assert.equal(update.clients.length, 1);
      assert.equal(update.clients[0]?.name, "PeerA");
   });
});
