import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as ec from "../src/index.js";
import { createFakeConnection, expectRejection } from "./testUtils.js";

describe("Log.fetch", () => {
   it("splits the single newline-separated EC_TAG_STRING into trimmed, non-empty lines", async () => {
      const fake = createFakeConnection();
      const log = new ec.Log(fake.connection);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_LOG);
      reply.add(new ec.ECStringTag(ec.ECTagNames.EC_TAG_STRING, "  line one  \n\nline two\n"));
      fake.queueReply(reply);

      await log.fetch();

      assert.equal(fake.sent[0]?.opcode, ec.ECOpcode.EC_OP_GET_LOG);
      assert.equal(fake.sent[0]?.tags.length, 0);
      assert.deepEqual(log.lines, ["line one", "line two"]);
   });

   it("throws when the daemon replies with an unexpected opcode", async () => {
      const fake = createFakeConnection();
      const log = new ec.Log(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));

      await expectRejection(log.fetch(), /EC_OP_LOG/);
   });
});

describe("Log.reset", () => {
   it("sends EC_OP_RESET_LOG with no tags and succeeds on EC_OP_NOOP", async () => {
      const fake = createFakeConnection();
      const log = new ec.Log(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));

      await log.reset();

      assert.equal(fake.sent[0]?.opcode, ec.ECOpcode.EC_OP_RESET_LOG);
   });

   it("throws when the daemon replies with anything other than EC_OP_NOOP", async () => {
      const fake = createFakeConnection();
      const log = new ec.Log(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));

      await expectRejection(log.reset(), /EC_OP_NOOP/);
   });
});

describe("Log.addLine", () => {
   it("sends the text as EC_TAG_STRING with no EC_TAG_LOG_TO_STATUS by default", async () => {
      const fake = createFakeConnection();
      const log = new ec.Log(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));

      await log.addLine("hello");

      assert.equal(fake.sent[0]?.opcode, ec.ECOpcode.EC_OP_ADDLOGLINE);
      assert.equal((fake.sent[0]?.find(ec.ECTagNames.EC_TAG_STRING) as ec.ECStringTag).value, "hello");

      assert.equal(fake.sent[0]?.find(ec.ECTagNames.EC_TAG_LOG_TO_STATUS), undefined);
   });

   it("adds a bare presence-only EC_TAG_LOG_TO_STATUS tag when toStatus is true", async () => {
      const fake = createFakeConnection();
      const log = new ec.Log(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));

      await log.addLine("hello", true);

      assert.ok(fake.sent[0]?.find(ec.ECTagNames.EC_TAG_LOG_TO_STATUS) instanceof ec.ECCustomTag);
   });

   it("throws a generic error on any unexpected opcode", async () => {
      const fake = createFakeConnection();
      const log = new ec.Log(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));

      await expectRejection(log.addLine("hello"), /EC_OP_NOOP/);
   });
});

describe("Log.fetchLast", () => {
   it("sends no request tags and returns the trimmed single line from an EC_OP_LOG reply", async () => {
      const fake = createFakeConnection();
      const log = new ec.Log(fake.connection);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_LOG);
      reply.add(new ec.ECStringTag(ec.ECTagNames.EC_TAG_STRING, "  last line  "));
      fake.queueReply(reply);

      const last = await log.fetchLast();

      assert.equal(fake.sent[0]?.opcode, ec.ECOpcode.EC_OP_GET_LAST_LOG_ENTRY);
      assert.equal(fake.sent[0]?.tags.length, 0);
      assert.equal(last, "last line");
   });

   it("does not touch the cached .lines from a prior fetch()", async () => {
      const fake = createFakeConnection();
      const log = new ec.Log(fake.connection);
      const fetchReply = new ec.ECPacket(ec.ECOpcode.EC_OP_LOG);
      fetchReply.add(new ec.ECStringTag(ec.ECTagNames.EC_TAG_STRING, "line one\nline two"));
      fake.queueReply(fetchReply);
      await log.fetch();

      const lastReply = new ec.ECPacket(ec.ECOpcode.EC_OP_LOG);
      lastReply.add(new ec.ECStringTag(ec.ECTagNames.EC_TAG_STRING, "line two"));
      fake.queueReply(lastReply);
      await log.fetchLast();

      assert.deepEqual(log.lines, ["line one", "line two"]);
   });

   it("returns undefined for an empty log", async () => {
      const fake = createFakeConnection();
      const log = new ec.Log(fake.connection);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_LOG);
      reply.add(new ec.ECStringTag(ec.ECTagNames.EC_TAG_STRING, ""));
      fake.queueReply(reply);

      assert.equal(await log.fetchLast(), undefined);
   });

   it("throws when the daemon replies with an unexpected opcode", async () => {
      const fake = createFakeConnection();
      const log = new ec.Log(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));

      await expectRejection(log.fetchLast(), /EC_OP_LOG/);
   });
});

describe("DebugLog.fetch", () => {
   it("splits the single newline-separated EC_TAG_STRING into trimmed, non-empty lines", async () => {
      const fake = createFakeConnection();
      const log = new ec.DebugLog(fake.connection);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_DEBUGLOG);
      reply.add(new ec.ECStringTag(ec.ECTagNames.EC_TAG_STRING, "debug one\ndebug two\n"));
      fake.queueReply(reply);

      await log.fetch();

      assert.equal(fake.sent[0]?.opcode, ec.ECOpcode.EC_OP_GET_DEBUGLOG);
      assert.deepEqual(log.lines, ["debug one", "debug two"]);
   });

   it("throws when the daemon replies with an unexpected opcode", async () => {
      const fake = createFakeConnection();
      const log = new ec.DebugLog(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));

      await expectRejection(log.fetch(), /EC_OP_DEBUGLOG/);
   });
});

describe("DebugLog.reset", () => {
   it("sends EC_OP_RESET_DEBUGLOG with no tags and succeeds on EC_OP_NOOP", async () => {
      const fake = createFakeConnection();
      const log = new ec.DebugLog(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));

      await log.reset();

      assert.equal(fake.sent[0]?.opcode, ec.ECOpcode.EC_OP_RESET_DEBUGLOG);
   });

   it("throws when the daemon replies with anything other than EC_OP_NOOP", async () => {
      const fake = createFakeConnection();
      const log = new ec.DebugLog(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));

      await expectRejection(log.reset(), /EC_OP_NOOP/);
   });
});

describe("DebugLog.addLine", () => {
   it("sends the text as EC_TAG_STRING and succeeds on EC_OP_NOOP", async () => {
      const fake = createFakeConnection();
      const log = new ec.DebugLog(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));

      await log.addLine("debug hello");

      assert.equal(fake.sent[0]?.opcode, ec.ECOpcode.EC_OP_ADDDEBUGLOGLINE);
      assert.equal((fake.sent[0]?.find(ec.ECTagNames.EC_TAG_STRING) as ec.ECStringTag).value, "debug hello");
   });

   it("throws a generic error on any unexpected opcode", async () => {
      const fake = createFakeConnection();
      const log = new ec.DebugLog(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));

      await expectRejection(log.addLine("debug hello"), /EC_OP_NOOP/);
   });
});
