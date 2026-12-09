import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as ec from "../src/index.js";
import { createFakeConnection, expectRejection, hexHash } from "./testUtils.js";

/**
 * Builds a synthetic EC_TAG_CLIENT entry as ClientHistoryEntry reads it - own data is the user
 * hash, not an ECID.
 */
function clientHistoryTag(fields: {
   hash: string;
   uploadTotal?: bigint;
   downloadTotal?: bigint;
   lastSeen?: number;
   firstSeen?: number;
   sessions?: number;
   name?: string;
   scoreRatio?: number;
}): ec.ECTag {
   const children: ec.ECTag[] = [];
   if (fields.uploadTotal !== undefined) {
      children.push(new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_CLIENT_UPLOAD_TOTAL, fields.uploadTotal));
   }
   if (fields.downloadTotal !== undefined) {
      children.push(new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_CLIENT_DOWNLOAD_TOTAL, fields.downloadTotal));
   }
   if (fields.lastSeen !== undefined) {
      children.push(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_CLIENT_LAST_SEEN, fields.lastSeen));
   }
   if (fields.firstSeen !== undefined) {
      children.push(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_CLIENT_FIRST_SEEN, fields.firstSeen));
   }
   if (fields.sessions !== undefined) {
      children.push(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_CLIENT_SESSIONS, fields.sessions));
   }
   if (fields.scoreRatio !== undefined) {
      children.push(new ec.ECDoubleTag(ec.ECTagNames.EC_TAG_CLIENT_SCORE_RATIO, fields.scoreRatio));
   }
   if (fields.name !== undefined) {
      children.push(new ec.ECStringTag(ec.ECTagNames.EC_TAG_CLIENT_NAME, fields.name));
   }
   return new ec.ECHash16Tag(ec.ECTagNames.EC_TAG_CLIENT, new Uint8Array(Buffer.from(fields.hash, "hex")), children);
}

describe("ClientHistory.fetch", () => {
   it("throws when the daemon never confirmed EC_TAG_CAN_CLIENT_HISTORY, without sending anything", async () => {
      const fake = createFakeConnection();
      const history = new ec.ClientHistory(fake.connection);

      await expectRejection(history.fetch(), /EC_TAG_CAN_CLIENT_HISTORY/);
      assert.equal(fake.sent.length, 0);
   });

   it("sends no request tags and parses each EC_TAG_CLIENT entry, keyed by user hash", async () => {
      const fake = createFakeConnection();
      fake.connection.remoteCapabilities.clientHistory = true;
      const history = new ec.ClientHistory(fake.connection);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_CLIENT_HISTORY);
      reply.add(
         clientHistoryTag({
            hash: hexHash("a"),
            uploadTotal: 1_000_000n,
            downloadTotal: 2_000_000n,
            lastSeen: 1_735_689_600,
         }),
      );
      fake.queueReply(reply);

      await history.fetch();

      assert.equal(fake.sent[0]?.opcode, ec.ECOpcode.EC_OP_GET_CLIENT_HISTORY);
      assert.equal(fake.sent[0]?.tags.length, 0);
      assert.equal(history.entries.length, 1);
      assert.equal(history.entries[0]?.hash, hexHash("a"));
      assert.equal(history.entries[0]?.uploadTotal, 1_000_000n);
      assert.equal(history.entries[0]?.downloadTotal, 2_000_000n);
      assert.equal(history.entries[0]?.lastSeen, 1_735_689_600n);
   });

   it("decodes scoreRatio when the daemon sends it, undefined on one predating upstream's #1479", async () => {
      const fake = createFakeConnection();
      fake.connection.remoteCapabilities.clientHistory = true;
      const history = new ec.ClientHistory(fake.connection);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_CLIENT_HISTORY);
      reply.add(clientHistoryTag({ hash: hexHash("a"), scoreRatio: 2.5 }));
      reply.add(clientHistoryTag({ hash: hexHash("b") }));
      fake.queueReply(reply);

      await history.fetch();

      assert.equal(history.entries[0]?.scoreRatio, 2.5);

      assert.equal(history.entries[1]?.scoreRatio, undefined);
   });

   it("decodes the metadata trailer (firstSeen/sessions/name) when present, undefined when absent", async () => {
      const fake = createFakeConnection();
      fake.connection.remoteCapabilities.clientHistory = true;
      const history = new ec.ClientHistory(fake.connection);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_CLIENT_HISTORY);
      reply.add(
         clientHistoryTag({ hash: hexHash("a"), lastSeen: 1_735_689_600, firstSeen: 1_700_000_000, sessions: 12, name: "Bob" }),
      );
      reply.add(clientHistoryTag({ hash: hexHash("b"), lastSeen: 1_735_689_600 }));
      fake.queueReply(reply);

      await history.fetch();

      assert.equal(history.entries[0]?.firstSeen, 1_700_000_000n);
      assert.equal(history.entries[0]?.sessions, 12n);
      assert.equal(history.entries[0]?.name, "Bob");

      assert.equal(history.entries[1]?.firstSeen, undefined);
      assert.equal(history.entries[1]?.sessions, undefined);
      assert.equal(history.entries[1]?.name, undefined);
   });

   it("defaults uploadTotal/downloadTotal to 0n when absent (unconditional on the wire, unlike the metadata trailer)", async () => {
      const fake = createFakeConnection();
      fake.connection.remoteCapabilities.clientHistory = true;
      const history = new ec.ClientHistory(fake.connection);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_CLIENT_HISTORY);
      reply.add(clientHistoryTag({ hash: hexHash("a") }));
      fake.queueReply(reply);

      await history.fetch();

      assert.equal(history.entries[0]?.uploadTotal, 0n);
      assert.equal(history.entries[0]?.downloadTotal, 0n);
      assert.equal(history.entries[0]?.lastSeen, 0n);
   });

   it("throws when the daemon replies with an unexpected opcode", async () => {
      const fake = createFakeConnection();
      fake.connection.remoteCapabilities.clientHistory = true;
      const history = new ec.ClientHistory(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));

      await expectRejection(history.fetch(), /EC_OP_CLIENT_HISTORY/);
   });
});
