import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as ec from "../src/index.js";
import { createFakeConnection, expectRejection, hexHash } from "./testUtils.js";

/**
 * Builds a synthetic EC_TAG_CHAT_MESSAGE tag, as ChatMessage.fromTag() reads it.
 */
function messageTag(id: number, direction: ec.ChatDirection, timestamp: number, text: string): ec.ECTag {
   return new ec.ECStringTag(ec.ECTagNames.EC_TAG_CHAT_MESSAGE, text, [
      new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_CHAT_MSG_ID, id),
      new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_CHAT_DIRECTION, direction),
      new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_CHAT_TIMESTAMP, timestamp),
   ]);
}

/**
 * Builds a synthetic EC_TAG_CHAT_SESSION tag, as ChatSession.fromTag() reads it.
 */
function sessionTag(fields: {
   clientId: bigint;
   peerName?: string;
   clientEcid?: number;
   friendEcid?: number;
   messages?: ec.ECTag[];
}): ec.ECTag {
   const children: ec.ECTag[] = [];
   if (fields.peerName !== undefined) {
      children.push(new ec.ECStringTag(ec.ECTagNames.EC_TAG_CHAT_PEER_NAME, fields.peerName));
   }
   if (fields.clientEcid !== undefined) {
      children.push(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_CLIENT, fields.clientEcid));
   }
   if (fields.friendEcid !== undefined) {
      children.push(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_FRIEND, fields.friendEcid));
   }
   children.push(...(fields.messages ?? []));
   return new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_CHAT_SESSION, fields.clientId, children);
}

function withChatCapability(fake: ReturnType<typeof createFakeConnection>): void {
   fake.connection.remoteCapabilities.chatSessions = true;
}

describe("ChatMessage.fromTag", () => {
   it("reads id/direction/timestamp/text", () => {
      const message = ec.ChatMessage.fromTag(messageTag(5, ec.ChatDirection.OUT, 1_700_000_000, "hello"));
      assert.equal(message.id, 5n);
      assert.equal(message.direction, ec.ChatDirection.OUT);
      assert.equal(message.timestamp, 1_700_000_000n);
      assert.equal(message.text, "hello");
   });
});

describe("ChatSession.fromTag", () => {
   it("reads clientId/peerName/clientEcid/friendEcid and decodes each message", () => {
      const session = ec.ChatSession.fromTag(
         sessionTag({
            clientId: 123456789n,
            peerName: "Alice",
            clientEcid: 7,
            friendEcid: 3,
            messages: [messageTag(1, ec.ChatDirection.IN, 100, "hi")],
         }),
      );
      assert.equal(session.clientId, 123456789n);
      assert.equal(session.peerName, "Alice");
      assert.equal(session.clientEcid, 7n);
      assert.equal(session.friendEcid, 3n);
      assert.equal(session.messages.length, 1);
      assert.equal(session.messages[0]?.text, "hi");
   });

   it("leaves clientEcid/friendEcid undefined when absent, messages empty", () => {
      const session = ec.ChatSession.fromTag(sessionTag({ clientId: 1n }));

      assert.equal(session.clientEcid, undefined);

      assert.equal(session.friendEcid, undefined);
      assert.deepEqual(session.messages, []);
   });
});

describe("Chat.fetch", () => {
   it("throws when the daemon never confirmed EC_TAG_CAN_CHAT_SESSIONS, without sending anything", async () => {
      const fake = createFakeConnection();
      const chat = new ec.Chat(fake.connection);

      await expectRejection(chat.fetch(), /EC_TAG_CAN_CHAT_SESSIONS/);
      assert.equal(fake.sent.length, 0);
   });

   it("sends no cursor tag on the first call, decodes each EC_TAG_CHAT_SESSION", async () => {
      const fake = createFakeConnection();
      withChatCapability(fake);
      const chat = new ec.Chat(fake.connection);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_CHAT_SESSIONS);
      reply.add(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_CHAT_MSG_ID, 10));
      reply.add(sessionTag({ clientId: 1n, peerName: "Alice", messages: [messageTag(1, ec.ChatDirection.IN, 100, "hi")] }));
      fake.queueReply(reply);

      await chat.fetch();

      assert.equal(fake.sent[0]?.opcode, ec.ECOpcode.EC_OP_GET_CHAT_SESSIONS);
      assert.equal(fake.sent[0]?.tags.length, 0);
      assert.equal(chat.sessions.length, 1);
      assert.equal(chat.sessions[0]?.peerName, "Alice");
      assert.equal(chat.sessions[0]?.messages.length, 1);
   });

   it("sends the resume cursor on a later call, and merges new messages onto a known session", async () => {
      const fake = createFakeConnection();
      withChatCapability(fake);
      const chat = new ec.Chat(fake.connection);
      const first = new ec.ECPacket(ec.ECOpcode.EC_OP_CHAT_SESSIONS);
      first.add(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_CHAT_MSG_ID, 1));
      first.add(sessionTag({ clientId: 1n, peerName: "Alice", messages: [messageTag(1, ec.ChatDirection.IN, 100, "hi")] }));
      fake.queueReply(first);
      await chat.fetch();

      const second = new ec.ECPacket(ec.ECOpcode.EC_OP_CHAT_SESSIONS);
      second.add(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_CHAT_MSG_ID, 2));
      second.add(sessionTag({ clientId: 1n, peerName: "Alice", messages: [messageTag(2, ec.ChatDirection.OUT, 200, "hey")] }));
      fake.queueReply(second);
      await chat.fetch();

      assert.equal(fake.sent[1]?.find(ec.ECTagNames.EC_TAG_CHAT_MSG_ID)?.intValue, 1n);
      assert.equal(chat.sessions.length, 1);
      assert.deepEqual(
         chat.sessions[0]?.messages.map((m) => m.text),
         ["hi", "hey"],
      );
   });

   it("drops a session missing from a later reply (closed elsewhere)", async () => {
      const fake = createFakeConnection();
      withChatCapability(fake);
      const chat = new ec.Chat(fake.connection);
      const first = new ec.ECPacket(ec.ECOpcode.EC_OP_CHAT_SESSIONS);
      first.add(sessionTag({ clientId: 1n, peerName: "Alice" }));
      fake.queueReply(first);
      await chat.fetch();

      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_CHAT_SESSIONS));
      await chat.fetch();

      assert.equal(chat.sessions.length, 0);
   });

   it("throws when the daemon replies with an unexpected opcode", async () => {
      const fake = createFakeConnection();
      withChatCapability(fake);
      const chat = new ec.Chat(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));

      await expectRejection(chat.fetch(), /EC_OP_CHAT_SESSIONS/);
   });
});

describe("Chat.fetchHistory", () => {
   it("sends the client id as EC_TAG_CHAT_CLIENT_ID and merges the backfilled session", async () => {
      const fake = createFakeConnection();
      withChatCapability(fake);
      const chat = new ec.Chat(fake.connection);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_CHAT_MESSAGES);
      reply.add(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_CHAT_MSG_ID, 5));
      reply.add(sessionTag({ clientId: 42n, peerName: "Bob", messages: [messageTag(5, ec.ChatDirection.IN, 500, "old")] }));
      fake.queueReply(reply);

      await chat.fetchHistory(42n);

      assert.equal(fake.sent[0]?.opcode, ec.ECOpcode.EC_OP_GET_CHAT_MESSAGES);
      const idTag = fake.sent[0]?.find(ec.ECTagNames.EC_TAG_CHAT_CLIENT_ID);
      assert.equal(idTag?.intValue, 42n);
      assert.equal(chat.sessions.length, 1);
      assert.equal(chat.sessions[0]?.messages[0]?.text, "old");
   });

   it("sends the optional cursor as EC_TAG_CHAT_MSG_ID", async () => {
      const fake = createFakeConnection();
      withChatCapability(fake);
      const chat = new ec.Chat(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_CHAT_MESSAGES));

      await chat.fetchHistory(42n, 3n);

      assert.equal(fake.sent[0]?.find(ec.ECTagNames.EC_TAG_CHAT_MSG_ID)?.intValue, 3n);
   });

   it("merges older backfilled messages ahead of newer ones already known, sorted by id", async () => {
      const fake = createFakeConnection();
      withChatCapability(fake);
      const chat = new ec.Chat(fake.connection);
      const polled = new ec.ECPacket(ec.ECOpcode.EC_OP_CHAT_SESSIONS);
      polled.add(sessionTag({ clientId: 1n, messages: [messageTag(10, ec.ChatDirection.IN, 1000, "newer")] }));
      fake.queueReply(polled);
      await chat.fetch();

      const backfill = new ec.ECPacket(ec.ECOpcode.EC_OP_CHAT_MESSAGES);
      backfill.add(sessionTag({ clientId: 1n, messages: [messageTag(1, ec.ChatDirection.IN, 100, "older")] }));
      fake.queueReply(backfill);
      await chat.fetchHistory(1n);

      assert.deepEqual(
         chat.sessions[0]?.messages.map((m) => m.text),
         ["older", "newer"],
      );
   });

   it("throws the daemon's reason on EC_OP_FAILED", async () => {
      const fake = createFakeConnection();
      withChatCapability(fake);
      const chat = new ec.Chat(fake.connection);
      const failure = new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED);
      failure.add(new ec.ECStringTag(ec.ECTagNames.EC_TAG_STRING, "No such chat session"));
      fake.queueReply(failure);

      await expectRejection(chat.fetchHistory(42n), /No such chat session/);
   });
});

describe("Chat.sendToSession/sendToAddress", () => {
   it("sendToSession sends EC_TAG_CHAT + EC_TAG_CHAT_CLIENT_ID and returns the resolved id", async () => {
      const fake = createFakeConnection();
      withChatCapability(fake);
      const chat = new ec.Chat(fake.connection);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP);
      reply.add(new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_CHAT_CLIENT_ID, 99n));
      fake.queueReply(reply);

      const resolved = await chat.sendToSession(99n, "hi");

      assert.equal(fake.sent[0]?.opcode, ec.ECOpcode.EC_OP_CHAT_SEND);
      assert.equal(fake.sent[0]?.find(ec.ECTagNames.EC_TAG_CHAT)?.stringValue, "hi");
      assert.equal(fake.sent[0]?.find(ec.ECTagNames.EC_TAG_CHAT_CLIENT_ID)?.intValue, 99n);
      assert.equal(resolved, 99n);
   });

   it("sendToAddress sends EC_TAG_CHAT_CLIENT_ID = (ip << 16) + port, ip in the daemon's low-byte-first order", async () => {
      const fake = createFakeConnection();
      withChatCapability(fake);
      const chat = new ec.Chat(fake.connection);
      const expected = (0x0100007fn << 16n) + 4662n;
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP);
      reply.add(new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_CHAT_CLIENT_ID, expected));
      fake.queueReply(reply);

      const resolved = await chat.sendToAddress("127.0.0.1", 4662, "hi");

      assert.equal(fake.sent[0]?.opcode, ec.ECOpcode.EC_OP_CHAT_SEND);
      assert.equal(fake.sent[0]?.find(ec.ECTagNames.EC_TAG_CHAT_CLIENT_ID)?.intValue, expected);

      assert.equal(fake.sent[0]?.find(ec.ECTagNames.EC_TAG_CLIENT), undefined);

      assert.equal(fake.sent[0]?.find(ec.ECTagNames.EC_TAG_FRIEND), undefined);
      assert.equal(resolved, expected);
   });

   it("sendToAddress refuses an invalid address or port before sending anything", async () => {
      const fake = createFakeConnection();
      withChatCapability(fake);
      const chat = new ec.Chat(fake.connection);

      await expectRejection(chat.sendToAddress("not-an-ip", 4662, "hi"), /Invalid IPv4 address/);
      await expectRejection(chat.sendToAddress("127.0.0.1", 0, "hi"), /Invalid port/);
      await expectRejection(chat.sendToAddress("127.0.0.1", 65536, "hi"), /Invalid port/);
      assert.equal(fake.sent.length, 0);
   });

   it("throws the daemon's reason on EC_OP_FAILED (empty text or unknown target)", async () => {
      const fake = createFakeConnection();
      withChatCapability(fake);
      const chat = new ec.Chat(fake.connection);
      const failure = new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED);
      failure.add(new ec.ECStringTag(ec.ECTagNames.EC_TAG_STRING, "Unknown chat target"));
      fake.queueReply(failure);

      await expectRejection(chat.sendToAddress("127.0.0.1", 4662, "hi"), /Unknown chat target/);
   });
});

describe("Chat.closeSession", () => {
   it("sends EC_TAG_CHAT_CLIENT_ID and succeeds on EC_OP_NOOP, without touching sessions", async () => {
      const fake = createFakeConnection();
      withChatCapability(fake);
      const chat = new ec.Chat(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));

      await chat.closeSession(42n);

      assert.equal(fake.sent[0]?.opcode, ec.ECOpcode.EC_OP_CHAT_CLOSE_SESSION);
      assert.equal(fake.sent[0]?.find(ec.ECTagNames.EC_TAG_CHAT_CLIENT_ID)?.intValue, 42n);
      assert.deepEqual(chat.sessions, []);
   });

   it("throws the daemon's reason on EC_OP_FAILED", async () => {
      const fake = createFakeConnection();
      withChatCapability(fake);
      const chat = new ec.Chat(fake.connection);
      const failure = new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED);
      failure.add(new ec.ECStringTag(ec.ECTagNames.EC_TAG_STRING, "No such chat session"));
      fake.queueReply(failure);

      await expectRejection(chat.closeSession(42n), /No such chat session/);
   });
});

describe("Chat.sendToPeerHash and CAPTCHA", () => {
   it("sends EC_TAG_CHAT_PEER_HASH and optional EC_TAG_CHAT_CAPTCHA_ID", async () => {
      const fake = createFakeConnection();
      withChatCapability(fake);
      const chat = new ec.Chat(fake.connection);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP);
      reply.add(new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_CHAT_CLIENT_ID, 12345n));
      fake.queueReply(reply);

      const resolved = await chat.sendToPeerHash(hexHash("b"), "solution123", 99);

      assert.equal(fake.sent[0]?.opcode, ec.ECOpcode.EC_OP_CHAT_SEND);
      assert.ok(fake.sent[0]?.find(ec.ECTagNames.EC_TAG_CHAT_PEER_HASH) instanceof ec.ECHash16Tag);
      assert.equal(fake.sent[0]?.find(ec.ECTagNames.EC_TAG_CHAT_CAPTCHA_ID)?.intValue, 99n);
      assert.equal(resolved, 12345n);
   });

   it("decodes CAPTCHA challenge and result on ChatMessage", () => {
      const msgTag = new ec.ECCustomTag(ec.ECTagNames.EC_TAG_CHAT_MESSAGE, new Uint8Array(), [
         new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_CHAT_MSG_ID, 1n),
         new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_CHAT_DIRECTION, ec.ChatDirection.IN),
         new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_CHAT_TIMESTAMP, 1000),
         new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_CHAT_MESSAGE_KIND, ec.ChatMessageKind.CAPTCHA_CHALLENGE),
         new ec.ECStringTag(ec.ECTagNames.EC_TAG_CHAT_CAPTCHA_IMAGE, "base64image"),
         new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_CHAT_CAPTCHA_STATUS, 0),
      ]);
      const msg = ec.ChatMessage.fromTag(msgTag);

      assert.equal(msg.kind, ec.ChatMessageKind.CAPTCHA_CHALLENGE);
      assert.equal(msg.captchaImage, "base64image");
      assert.equal(msg.captchaStatus, 0);
   });
});
