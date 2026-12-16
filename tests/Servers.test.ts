import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as ec from "../src/index.js";
import { createFakeConnection, expectRejection } from "./testUtils.js";

function serverTag(
   address: number[],
   port: number,
   fields: {
      name?: string;
      ping?: number;
      users?: number;
      usersMax?: number;
      files?: number;
      priority?: ec.ServerPriority;
      isStatic?: boolean;
      filesSoft?: number;
      filesHard?: number;
      tcpFlags?: number;
      udpFlags?: number;
   } = {},
): ec.ECTag {
   const children: ec.ECTag[] = [];
   if (fields.name !== undefined) {
      children.push(new ec.ECStringTag(ec.ECTagNames.EC_TAG_SERVER_NAME, fields.name));
   }
   if (fields.ping !== undefined) {
      children.push(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_SERVER_PING, fields.ping));
   }
   if (fields.users !== undefined) {
      children.push(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_SERVER_USERS, fields.users));
   }
   if (fields.usersMax !== undefined) {
      children.push(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_SERVER_USERS_MAX, fields.usersMax));
   }
   if (fields.files !== undefined) {
      children.push(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_SERVER_FILES, fields.files));
   }
   if (fields.priority !== undefined) {
      children.push(new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_SERVER_PRIO, fields.priority));
   }
   if (fields.isStatic !== undefined) {
      children.push(new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_SERVER_STATIC, fields.isStatic ? 1 : 0));
   }
   if (fields.filesSoft !== undefined) {
      children.push(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_SERVER_FILES_SOFT, fields.filesSoft));
   }
   if (fields.filesHard !== undefined) {
      children.push(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_SERVER_FILES_HARD, fields.filesHard));
   }
   if (fields.tcpFlags !== undefined) {
      children.push(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_SERVER_TCP_FLAGS, fields.tcpFlags));
   }
   if (fields.udpFlags !== undefined) {
      children.push(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_SERVER_UDP_FLAGS, fields.udpFlags));
   }
   return new ec.ECIPv4Tag(ec.ECTagNames.EC_TAG_SERVER, new Uint8Array(address), port, children);
}

describe("ServerInfo.fromTag", () => {
   it("reads ip/port from own data and name from EC_TAG_SERVER_NAME", () => {
      const info = ec.ServerInfo.fromTag(serverTag([192, 0, 2, 1], 4712, { name: "eMule Security" }));
      assert.equal(info?.ip, "192.0.2.1");
      assert.equal(info?.port, 4712);
      assert.equal(info?.name, "eMule Security");
      assert.equal(info?.ipPort, "192.0.2.1:4712");
   });

   it("returns undefined for a tag that isn't an IPV4 tag", () => {
      assert.equal(ec.ServerInfo.fromTag(new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_SERVER, 0)), undefined);
   });

   it("reads ping/users/usersMax/files from EC_DETAIL_FULL children when present", () => {
      const info = ec.ServerInfo.fromTag(
         serverTag([192, 0, 2, 1], 4712, {
            name: "eMule Security",
            ping: 42,
            users: 1234,
            usersMax: 9000,
            files: 5_000_000,
         }),
      );
      assert.equal(info?.ping, 42n);
      assert.equal(info?.users, 1234n);
      assert.equal(info?.usersMax, 9000n);
      assert.equal(info?.files, 5_000_000n);
   });

   it("leaves ping/users/usersMax/files undefined when the daemon omits them", () => {
      const info = ec.ServerInfo.fromTag(serverTag([192, 0, 2, 1], 4712, { name: "eMule Security" }));

      assert.equal(info?.ping, undefined);
      assert.equal(info?.users, undefined);
      assert.equal(info?.usersMax, undefined);
      assert.equal(info?.files, undefined);
   });

   it("reads priority/isStatic from EC_DETAIL_FULL children when present", () => {
      const info = ec.ServerInfo.fromTag(
         serverTag([192, 0, 2, 1], 4712, {
            name: "eMule Security",
            priority: ec.ServerPriority.SRV_PR_HIGH,
            isStatic: true,
         }),
      );
      assert.equal(info?.priority, ec.ServerPriority.SRV_PR_HIGH);
      assert.equal(info?.isStatic, true);
   });

   it("defaults priority/isStatic to SRV_PR_NORMAL/false when the daemon omits them (their own real default)", () => {
      const info = ec.ServerInfo.fromTag(serverTag([192, 0, 2, 1], 4712, { name: "eMule Security" }));
      assert.equal(info?.priority, ec.ServerPriority.SRV_PR_NORMAL);
      assert.equal(info?.isStatic, false);
   });

   it("decodes isStatic as false (not undefined) when EC_TAG_SERVER_STATIC is present but zero", () => {
      const info = ec.ServerInfo.fromTag(serverTag([192, 0, 2, 1], 4712, { name: "eMule Security", isStatic: false }));
      assert.equal(info?.isStatic, false);
   });

   it("reads filesSoft/filesHard/tcpFlags/udpFlags from EC_DETAIL_FULL children when present", () => {
      const info = ec.ServerInfo.fromTag(
         serverTag([192, 0, 2, 1], 4712, {
            name: "eMule Security",
            filesSoft: 300,
            filesHard: 600,
            tcpFlags: 0x01,
            udpFlags: 0x02,
         }),
      );
      assert.equal(info?.filesSoft, 300n);
      assert.equal(info?.filesHard, 600n);
      assert.equal(info?.tcpFlags, 1n);
      assert.equal(info?.udpFlags, 2n);
   });

   it("defaults filesSoft/filesHard/tcpFlags/udpFlags to 0n when the daemon omits them (their own real default)", () => {
      const info = ec.ServerInfo.fromTag(serverTag([192, 0, 2, 1], 4712, { name: "eMule Security" }));
      assert.equal(info?.filesSoft, 0n);
      assert.equal(info?.filesHard, 0n);
      assert.equal(info?.tcpFlags, 0n);
      assert.equal(info?.udpFlags, 0n);
   });

   it('defaults name to "" when EC_TAG_SERVER_NAME is absent', () => {
      const info = ec.ServerInfo.fromTag(serverTag([192, 0, 2, 1], 4712, {}));
      assert.equal(info?.name, "");
   });
});

describe("Servers.fetch", () => {
   it("requests EC_DETAIL_FULL and parses each EC_TAG_SERVER reply tag", async () => {
      const fake = createFakeConnection();
      const servers = new ec.Servers(fake.connection);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_SERVER_LIST);
      reply.add(
         serverTag([192, 0, 2, 1], 4712, { name: "eMule Security", ping: 42, users: 1234, usersMax: 9000, files: 5_000_000 }),
      );
      reply.add(serverTag([198, 51, 100, 1], 4712, { name: "eMule Sunrise" }));
      fake.queueReply(reply);

      await servers.fetch();

      const [request] = fake.sent;
      assert.equal(request?.opcode, ec.ECOpcode.EC_OP_GET_SERVER_LIST);
      const detailLevel = request?.find(ec.ECTagNames.EC_TAG_DETAIL_LEVEL) as ec.ECUInt8Tag;
      assert.equal(detailLevel.value, BigInt(ec.ECDetailLevel.EC_DETAIL_FULL));
      assert.equal(servers.servers.length, 2);
      assert.deepEqual(
         servers.servers.map((s) => s.name),
         ["eMule Security", "eMule Sunrise"],
      );
      assert.equal(servers.servers[0]?.ping, 42n);
      assert.equal(servers.servers[0]?.users, 1234n);
      assert.equal(servers.servers[0]?.usersMax, 9000n);
      assert.equal(servers.servers[0]?.files, 5_000_000n);

      assert.equal(servers.servers[1]?.ping, undefined);
   });

   it("throws when the daemon replies with an unexpected opcode", async () => {
      const fake = createFakeConnection();
      const servers = new ec.Servers(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));

      await expectRejection(servers.fetch(), /EC_OP_SERVER_LIST/);
   });
});

describe("Servers.connect", () => {
   it('parses "ip:port" and sends it as an EC_TAG_SERVER IPV4 tag', async () => {
      const fake = createFakeConnection();
      const servers = new ec.Servers(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));

      await servers.connect("192.0.2.1:4712");

      assert.equal(fake.sent[0]?.opcode, ec.ECOpcode.EC_OP_SERVER_CONNECT);
      const tag = fake.sent[0]?.find(ec.ECTagNames.EC_TAG_SERVER) as ec.ECIPv4Tag;
      assert.deepEqual(Array.from(tag.address), [192, 0, 2, 1]);
      assert.equal(tag.port, 4712);
   });

   it("throws the daemon's reason when the server isn't found", async () => {
      const fake = createFakeConnection();
      const servers = new ec.Servers(fake.connection);
      const failure = new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED);
      failure.add(new ec.ECStringTag(ec.ECTagNames.EC_TAG_STRING, "server not found"));
      fake.queueReply(failure);

      await expectRejection(servers.connect("192.0.2.1:4712"), /server not found/);
   });
});

describe("Servers.remove", () => {
   it('parses "ip:port" and sends it as an EC_TAG_SERVER IPV4 tag', async () => {
      const fake = createFakeConnection();
      const servers = new ec.Servers(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));

      await servers.remove("192.0.2.1:4712");

      assert.equal(fake.sent[0]?.opcode, ec.ECOpcode.EC_OP_SERVER_REMOVE);
      const tag = fake.sent[0]?.find(ec.ECTagNames.EC_TAG_SERVER) as ec.ECIPv4Tag;
      assert.deepEqual(Array.from(tag.address), [192, 0, 2, 1]);
      assert.equal(tag.port, 4712);
   });

   it("throws the daemon's reason when the server isn't found", async () => {
      const fake = createFakeConnection();
      const servers = new ec.Servers(fake.connection);
      const failure = new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED);
      failure.add(new ec.ECStringTag(ec.ECTagNames.EC_TAG_STRING, "server not found"));
      fake.queueReply(failure);

      await expectRejection(servers.remove("192.0.2.1:4712"), /server not found/);
   });
});

describe("Servers.add", () => {
   it("sends the address/name as top-level EC_TAG_SERVER_ADDRESS/EC_TAG_SERVER_NAME string tags", async () => {
      const fake = createFakeConnection();
      const servers = new ec.Servers(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));

      await servers.add("192.0.2.1:4712", "Test Server");

      assert.equal(fake.sent[0]?.opcode, ec.ECOpcode.EC_OP_SERVER_ADD);
      const addressTag = fake.sent[0]?.find(ec.ECTagNames.EC_TAG_SERVER_ADDRESS);
      assert.equal((addressTag as ec.ECStringTag).value, "192.0.2.1:4712");
      const nameTag = fake.sent[0]?.find(ec.ECTagNames.EC_TAG_SERVER_NAME);
      assert.equal((nameTag as ec.ECStringTag).value, "Test Server");
   });

   it("defaults the name to an empty string when omitted", async () => {
      const fake = createFakeConnection();
      const servers = new ec.Servers(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));

      await servers.add("192.0.2.1:4712");

      const nameTag = fake.sent[0]?.find(ec.ECTagNames.EC_TAG_SERVER_NAME);
      assert.equal((nameTag as ec.ECStringTag).value, "");
   });

   it("throws a generic reason on EC_OP_FAILED", async () => {
      const fake = createFakeConnection();
      const servers = new ec.Servers(fake.connection);
      const failure = new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED);
      failure.add(new ec.ECStringTag(ec.ECTagNames.EC_TAG_STRING, "Server not added"));
      fake.queueReply(failure);

      await expectRejection(servers.add("192.0.2.1:4712"), /Server not added/);
   });
});

describe("Servers.updateFromUrl", () => {
   it("sends the URL as a single EC_TAG_SERVERS_UPDATE_URL tag and succeeds on EC_OP_NOOP", async () => {
      const fake = createFakeConnection();
      const servers = new ec.Servers(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));

      await servers.updateFromUrl("http://example.com/server.met");

      assert.equal(fake.sent[0]?.opcode, ec.ECOpcode.EC_OP_SERVER_UPDATE_FROM_URL);
      const urlTag = fake.sent[0]?.find(ec.ECTagNames.EC_TAG_SERVERS_UPDATE_URL);
      assert.equal((urlTag as ec.ECStringTag).value, "http://example.com/server.met");
   });

   it("throws a generic error on any unexpected opcode", async () => {
      const fake = createFakeConnection();
      const servers = new ec.Servers(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));

      await expectRejection(servers.updateFromUrl("http://example.com/server.met"), /EC_OP_NOOP/);
   });

   it("throws ServerUpdateBusyError when EC_OP_FAILED carries EC_TAG_SERVER_UPDATE_BUSY (#1923)", async () => {
      const fake = createFakeConnection();
      const servers = new ec.Servers(fake.connection);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED);
      reply.add(new ec.ECStringTag(ec.ECTagNames.EC_TAG_STRING, "Already downloading server.met"));
      reply.add(new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_SERVER_UPDATE_BUSY, 1));
      fake.queueReply(reply);

      await assert.rejects(
         () => servers.updateFromUrl("http://example.com/server.met"),
         (err: unknown) => err instanceof ec.ServerUpdateBusyError && err.busy && err.message.includes("Already downloading"),
      );
   });

   it("throws the daemon's reason on non-busy EC_OP_FAILED", async () => {
      const fake = createFakeConnection();
      const servers = new ec.Servers(fake.connection);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED);
      reply.add(new ec.ECStringTag(ec.ECTagNames.EC_TAG_STRING, "Invalid URL"));
      fake.queueReply(reply);

      await expectRejection(servers.updateFromUrl("http://example.com/server.met"), /Invalid URL/);
   });

   it("rejects anything but an http: or https: URL, without sending a request", async () => {
      const fake = createFakeConnection();
      const servers = new ec.Servers(fake.connection);

      for (const url of [
         "file:///etc/passwd",
         "ftp://example.com/server.met",
         "javascript:alert(1)",
         "not a url",
         "//example.com/x",
      ]) {
         await expectRejection(servers.updateFromUrl(url), /Invalid URL/);
      }

      assert.equal(fake.sent.length, 0);
   });

   it("accepts an https: URL", async () => {
      const fake = createFakeConnection();
      const servers = new ec.Servers(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));

      await servers.updateFromUrl("https://example.com/server.met");

      assert.equal(fake.sent.length, 1);
   });
});

describe("Servers.disconnect", () => {
   it("sends no request tags and succeeds on EC_OP_NOOP", async () => {
      const fake = createFakeConnection();
      const servers = new ec.Servers(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));

      await servers.disconnect();

      assert.equal(fake.sent[0]?.opcode, ec.ECOpcode.EC_OP_SERVER_DISCONNECT);
      assert.equal(fake.sent[0]?.tags.length, 0);
   });

   it("throws a generic error on any unexpected opcode", async () => {
      const fake = createFakeConnection();
      const servers = new ec.Servers(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));

      await expectRejection(servers.disconnect(), /EC_OP_NOOP/);
   });
});

describe("Servers.setStatic", () => {
   it("sends the ECID as a plain EC_TAG_SERVER uint32 (not an IPv4 tag), with EC_TAG_SERVER_STATIC as a sibling top-level tag, not a child", async () => {
      const fake = createFakeConnection();
      const servers = new ec.Servers(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));

      await servers.setStatic(7n, true);

      assert.equal(fake.sent[0]?.opcode, ec.ECOpcode.EC_OP_SERVER_SET_STATIC_PRIO);
      const serverTag = fake.sent[0]?.find(ec.ECTagNames.EC_TAG_SERVER);
      assert.ok(serverTag instanceof ec.ECUInt32Tag);
      assert.equal(serverTag?.intValue, 7n);

      assert.equal(serverTag?.findChild(ec.ECTagNames.EC_TAG_SERVER_STATIC), undefined);
      assert.equal(fake.sent[0]?.find(ec.ECTagNames.EC_TAG_SERVER_STATIC)?.intValue, 1n);

      assert.equal(fake.sent[0]?.find(ec.ECTagNames.EC_TAG_SERVER_PRIO), undefined);
   });

   it("throws a generic error on any unexpected opcode", async () => {
      const fake = createFakeConnection();
      const servers = new ec.Servers(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));

      await expectRejection(servers.setStatic(7n, false), /EC_OP_NOOP/);
   });
});

describe("Servers.setPriority", () => {
   it("sends the ECID as a plain EC_TAG_SERVER uint32 (not an IPv4 tag), with EC_TAG_SERVER_PRIO as a sibling top-level tag, not a child", async () => {
      const fake = createFakeConnection();
      const servers = new ec.Servers(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));

      await servers.setPriority(7n, ec.ServerPriority.SRV_PR_HIGH);

      assert.equal(fake.sent[0]?.opcode, ec.ECOpcode.EC_OP_SERVER_SET_STATIC_PRIO);
      const serverTag = fake.sent[0]?.find(ec.ECTagNames.EC_TAG_SERVER);
      assert.ok(serverTag instanceof ec.ECUInt32Tag);
      assert.equal(serverTag?.intValue, 7n);

      assert.equal(serverTag?.findChild(ec.ECTagNames.EC_TAG_SERVER_PRIO), undefined);
      assert.equal(fake.sent[0]?.find(ec.ECTagNames.EC_TAG_SERVER_PRIO)?.intValue, BigInt(ec.ServerPriority.SRV_PR_HIGH));

      assert.equal(fake.sent[0]?.find(ec.ECTagNames.EC_TAG_SERVER_STATIC), undefined);
   });

   it("throws a generic error on any unexpected opcode", async () => {
      const fake = createFakeConnection();
      const servers = new ec.Servers(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));

      await expectRejection(servers.setPriority(7n, ec.ServerPriority.SRV_PR_LOW), /EC_OP_NOOP/);
   });
});

describe("ServerLog.fetch", () => {
   it("splits the single newline-separated EC_TAG_STRING into trimmed, non-empty lines", async () => {
      const fake = createFakeConnection();
      const log = new ec.ServerLog(fake.connection);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_SERVERINFO);
      reply.add(new ec.ECStringTag(ec.ECTagNames.EC_TAG_STRING, "line one\nline two\n\n"));
      fake.queueReply(reply);

      await log.fetch();

      assert.equal(fake.sent[0]?.opcode, ec.ECOpcode.EC_OP_GET_SERVERINFO);
      assert.deepEqual(log.lines, ["line one", "line two"]);
   });

   it("throws when the daemon replies with an unexpected opcode", async () => {
      const fake = createFakeConnection();
      const log = new ec.ServerLog(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));

      await expectRejection(log.fetch(), /EC_OP_SERVERINFO/);
   });
});

describe("ServerLog.reset", () => {
   it("sends EC_OP_CLEAR_SERVERINFO with no tags and succeeds on EC_OP_NOOP", async () => {
      const fake = createFakeConnection();
      const log = new ec.ServerLog(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));

      await log.reset();

      assert.equal(fake.sent[0]?.opcode, ec.ECOpcode.EC_OP_CLEAR_SERVERINFO);
      assert.equal(fake.sent[0]?.tags.length, 0);
   });

   it("throws when the daemon replies with anything other than EC_OP_NOOP", async () => {
      const fake = createFakeConnection();
      const log = new ec.ServerLog(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));

      await expectRejection(log.reset(), /EC_OP_NOOP/);
   });
});
