import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as ec from "../src/index.js";
import { createFakeConnection, expectRejection } from "./testUtils.js";

/**
 * Packs uint32 values as a big-endian byte blob, matching EC_TAG_STATSGRAPH_DATA/_DATA_CONN's own
 * data.
 */
function packUInt32BE(values: readonly number[]): Uint8Array {
   const buffer = Buffer.alloc(values.length * 4);
   values.forEach((value, i) => {
      buffer.writeUInt32BE(value, i * 4);
   });
   return new Uint8Array(buffer);
}

describe("StatsGraphs.fetch", () => {
   it("sends no request tags by default and succeeds with an empty options object", async () => {
      const fake = createFakeConnection();
      const statsGraphs = new ec.StatsGraphs(fake.connection);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_STATSGRAPHS);
      fake.queueReply(reply);

      await statsGraphs.fetch();

      assert.equal(fake.sent[0]?.opcode, ec.ECOpcode.EC_OP_GET_STATSGRAPHS);
      assert.equal(fake.sent[0]?.tags.length, 0);
      assert.equal(statsGraphs.points.length, 0);
   });

   it("sends LAST (double)/SCALE/WIDTH (uint16) only when given", async () => {
      const fake = createFakeConnection();
      const statsGraphs = new ec.StatsGraphs(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_STATSGRAPHS));

      await statsGraphs.fetch({ last: 1735689600.5, scale: 1, width: 32 });

      const lastTag = fake.sent[0]?.find(ec.ECTagNames.EC_TAG_STATSGRAPH_LAST);
      assert.ok(lastTag instanceof ec.ECDoubleTag);
      assert.equal(lastTag.value, 1735689600.5);
      assert.equal(fake.sent[0]?.find(ec.ECTagNames.EC_TAG_STATSGRAPH_SCALE)?.intValue, 1n);
      assert.equal(fake.sent[0]?.find(ec.ECTagNames.EC_TAG_STATSGRAPH_WIDTH)?.intValue, 32n);
   });

   it("decodes EC_TAG_STATSGRAPH_DATA into points, and EC_TAG_STATSGRAPH_DATA_CONN's matching fields", async () => {
      const fake = createFakeConnection();
      const statsGraphs = new ec.StatsGraphs(fake.connection);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_STATSGRAPHS);
      reply.add(new ec.ECCustomTag(ec.ECTagNames.EC_TAG_STATSGRAPH_DATA, packUInt32BE([1024, 2048, 5, 10, 4096, 8192, 7, 20])));
      reply.add(new ec.ECCustomTag(ec.ECTagNames.EC_TAG_STATSGRAPH_DATA_CONN, packUInt32BE([2, 3, 4, 6])));
      fake.queueReply(reply);

      await statsGraphs.fetch();

      assert.equal(statsGraphs.points.length, 2);
      assert.deepEqual(statsGraphs.points[0], new ec.StatsGraphPoint(1024n, 2048n, 5n, 10n, 2n, 3n));
      assert.deepEqual(statsGraphs.points[1], new ec.StatsGraphPoint(4096n, 8192n, 7n, 20n, 4n, 6n));
   });

   it("leaves uploadingClients/downloadingClients undefined when EC_TAG_STATSGRAPH_DATA_CONN is absent", async () => {
      const fake = createFakeConnection();
      const statsGraphs = new ec.StatsGraphs(fake.connection);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_STATSGRAPHS);
      reply.add(new ec.ECCustomTag(ec.ECTagNames.EC_TAG_STATSGRAPH_DATA, packUInt32BE([1024, 2048, 5, 10])));
      fake.queueReply(reply);

      await statsGraphs.fetch();

      assert.equal(statsGraphs.points.length, 1);

      assert.equal(statsGraphs.points[0]?.uploadingClients, undefined);
      assert.equal(statsGraphs.points[0]?.downloadingClients, undefined);
   });

   it("decodes session totals (uint64 + double), the echoed LAST timestamp, and DEPTH", async () => {
      const fake = createFakeConnection();
      const statsGraphs = new ec.StatsGraphs(fake.connection);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_STATSGRAPHS);
      reply.add(new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_STATSGRAPH_SESSION_DL, 123456789n));
      reply.add(new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_STATSGRAPH_SESSION_UL, 987654321n));
      reply.add(new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_STATSGRAPH_SESSION_KAD, 42n));
      reply.add(new ec.ECDoubleTag(ec.ECTagNames.EC_TAG_STATSGRAPH_SESSION_TIMESPAN, 3600.25));
      reply.add(new ec.ECDoubleTag(ec.ECTagNames.EC_TAG_STATSGRAPH_LAST, 1735689600.5));
      reply.add(new ec.ECUInt16Tag(ec.ECTagNames.EC_TAG_STATSGRAPH_DEPTH, 288));
      fake.queueReply(reply);

      await statsGraphs.fetch();

      assert.equal(statsGraphs.sessionDownloaded, 123456789n);
      assert.equal(statsGraphs.sessionUploaded, 987654321n);
      assert.equal(statsGraphs.sessionKadNodes, 42n);
      assert.equal(statsGraphs.sessionTimespan, 3600.25);
      assert.equal(statsGraphs.last, 1735689600.5);
      assert.equal(statsGraphs.depth, 288n);
   });

   it("leaves depth undefined when EC_TAG_STATSGRAPH_DEPTH is absent (older daemon)", async () => {
      const fake = createFakeConnection();
      const statsGraphs = new ec.StatsGraphs(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_STATSGRAPHS));

      await statsGraphs.fetch();

      assert.equal(statsGraphs.depth, undefined);
   });

   it("resolves with an empty points array (no throw) on EC_OP_FAILED - 'no points for graph' is routine", async () => {
      const fake = createFakeConnection();
      const statsGraphs = new ec.StatsGraphs(fake.connection);
      const failure = new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED);
      failure.add(new ec.ECStringTag(ec.ECTagNames.EC_TAG_STRING, "No points for graph."));
      fake.queueReply(failure);

      await statsGraphs.fetch({ last: 1735689600 });

      assert.equal(statsGraphs.points.length, 0);
   });

   it("throws on any other unexpected opcode", async () => {
      const fake = createFakeConnection();
      const statsGraphs = new ec.StatsGraphs(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));

      await expectRejection(statsGraphs.fetch(), /EC_OP_STATSGRAPHS/);
   });
});
