import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as ec from "../src/index.js";
import { createFakeConnection, expectRejection, hexHash } from "./testUtils.js";

/**
 * The EC_TAG_CLIENT_USER_IP/_PORT children of `uploadClientTag()`, split out to keep it readable.
 */
function addressChildren(fields: { userIp?: number; userPort?: number }): ec.ECTag[] {
   const children: ec.ECTag[] = [];
   if (fields.userIp !== undefined) {
      children.push(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_CLIENT_USER_IP, fields.userIp));
   }
   if (fields.userPort !== undefined) {
      children.push(new ec.ECUInt16Tag(ec.ECTagNames.EC_TAG_CLIENT_USER_PORT, fields.userPort));
   }
   return children;
}

/**
 * Builds a synthetic EC_TAG_CLIENT tag, as UploadClient's constructor reads it.
 */
function uploadClientTag(fields: {
   ecid: number;
   hash?: string;
   name?: string;
   fileName?: string;
   speedUp?: bigint;
   sessionUp?: bigint;
   software?: ec.ECClientSoftware;
   softwareVersion?: string;
   uploadFileEcid?: number;
   friendSlot?: boolean;
   connected?: boolean;
   modCapabilities?: number;
   userIp?: number;
   userPort?: number;
   uploadWaitStartedAt?: bigint;
   lastUploadRequestAt?: bigint;
   uploadTurnFailures?: number;
}): ec.ECTag {
   const children: ec.ECTag[] = [];
   if (fields.hash !== undefined) {
      children.push(new ec.ECHash16Tag(ec.ECTagNames.EC_TAG_CLIENT_HASH, new Uint8Array(Buffer.from(fields.hash, "hex"))));
   }
   if (fields.name !== undefined) {
      children.push(new ec.ECStringTag(ec.ECTagNames.EC_TAG_CLIENT_NAME, fields.name));
   }
   if (fields.fileName !== undefined) {
      children.push(new ec.ECStringTag(ec.ECTagNames.EC_TAG_PARTFILE_NAME, fields.fileName));
   }
   if (fields.speedUp !== undefined) {
      children.push(new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_CLIENT_UP_SPEED, fields.speedUp));
   }
   if (fields.sessionUp !== undefined) {
      children.push(new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_CLIENT_UPLOAD_SESSION, fields.sessionUp));
   }
   if (fields.software !== undefined) {
      children.push(new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_CLIENT_SOFTWARE, fields.software));
   }
   if (fields.softwareVersion !== undefined) {
      children.push(new ec.ECStringTag(ec.ECTagNames.EC_TAG_CLIENT_SOFT_VER_STR, fields.softwareVersion));
   }
   if (fields.uploadFileEcid !== undefined) {
      children.push(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_CLIENT_UPLOAD_FILE, fields.uploadFileEcid));
   }
   if (fields.friendSlot !== undefined) {
      children.push(new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_CLIENT_FRIEND_SLOT, fields.friendSlot ? 1 : 0));
   }
   if (fields.connected !== undefined) {
      children.push(new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_CLIENT_CONNECTED, fields.connected ? 1 : 0));
   }
   children.push(...addressChildren(fields));
   children.push(...uploadQueueChildren(fields));
   if (fields.modCapabilities !== undefined) {
      children.push(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_CLIENT_MOD_CAPABILITIES, fields.modCapabilities));
   }
   return new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_CLIENT, fields.ecid, children);
}

function uploadQueueChildren(fields: {
   uploadWaitStartedAt?: bigint;
   lastUploadRequestAt?: bigint;
   uploadTurnFailures?: number;
}): ec.ECTag[] {
   const children: ec.ECTag[] = [];
   if (fields.uploadWaitStartedAt !== undefined) {
      children.push(new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_CLIENT_UPLOAD_WAIT_STARTED_AT, fields.uploadWaitStartedAt));
   }
   if (fields.lastUploadRequestAt !== undefined) {
      children.push(new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_CLIENT_LAST_UPLOAD_REQUEST_AT, fields.lastUploadRequestAt));
   }
   if (fields.uploadTurnFailures !== undefined) {
      children.push(new ec.ECUInt16Tag(ec.ECTagNames.EC_TAG_CLIENT_UPLOAD_TURN_FAILURES, fields.uploadTurnFailures));
   }
   return children;
}

describe("UploadClient", () => {
   it("reads hash/name/fileName/ecid from the tag", () => {
      const client = new ec.UploadClient(uploadClientTag({ ecid: 7, hash: hexHash("a"), name: "peer", fileName: "movie.avi" }));
      assert.equal(client.ecid, 7n);
      assert.equal(client.hash, hexHash("a"));
      assert.equal(client.name, "peer");
      assert.equal(client.fileName, "movie.avi");
   });

   it("falls back to placeholder text when hash/name are missing", () => {
      const client = new ec.UploadClient(uploadClientTag({ ecid: 1 }));
      assert.equal(client.hash, "(unknown hash)");
      assert.equal(client.name, "(unknown name)");

      assert.equal(client.fileName, undefined);
   });

   it("reads software/softwareVersion from the tag", () => {
      const client = new ec.UploadClient(
         uploadClientTag({ ecid: 1, software: ec.ECClientSoftware.SO_EMULE, softwareVersion: "v0.50a" }),
      );
      assert.equal(client.software, BigInt(ec.ECClientSoftware.SO_EMULE));
      assert.equal(client.softwareVersion, "v0.50a");
   });

   it("reads uploadFileEcid from the tag", () => {
      const client = new ec.UploadClient(uploadClientTag({ ecid: 1, uploadFileEcid: 42 }));
      assert.equal(client.uploadFileEcid, 42n);
   });

   it("uploadFileEcid is 0n when the client has no upload file assigned", () => {
      const client = new ec.UploadClient(uploadClientTag({ ecid: 1, uploadFileEcid: 0 }));
      assert.equal(client.uploadFileEcid, 0n);
   });

   it("reads friendSlot true/false when present", () => {
      const holder = new ec.UploadClient(uploadClientTag({ ecid: 1, friendSlot: true }));
      const other = new ec.UploadClient(uploadClientTag({ ecid: 1, friendSlot: false }));
      assert.equal(holder.friendSlot, true);
      assert.equal(other.friendSlot, false);
   });

   it("friendSlot defaults to false when the tag is absent (unconditional on the wire)", () => {
      const client = new ec.UploadClient(uploadClientTag({ ecid: 1 }));
      assert.equal(client.friendSlot, false);
   });

   it("reads userIp (low-byte-first, as on the wire) and userPort", () => {
      const client = new ec.UploadClient(uploadClientTag({ ecid: 1, userIp: 0x0100007f, userPort: 4662 }));
      assert.equal(client.userIp, "127.0.0.1");
      assert.equal(client.userPort, 4662n);
   });

   it("userIp/userPort default to 0.0.0.0 and 0 when the tags are absent", () => {
      const client = new ec.UploadClient(uploadClientTag({ ecid: 1 }));
      assert.equal(client.userIp, "0.0.0.0");
      assert.equal(client.userPort, 0n);
   });

   it("reads connected true/false when present", () => {
      const online = new ec.UploadClient(uploadClientTag({ ecid: 1, connected: true }));
      const offline = new ec.UploadClient(uploadClientTag({ ecid: 1, connected: false }));
      assert.equal(online.connected, true);
      assert.equal(offline.connected, false);
   });

   it("connected defaults to false when the tag is absent (daemon predates it)", () => {
      const client = new ec.UploadClient(uploadClientTag({ ecid: 1 }));
      assert.equal(client.connected, false);
   });

   it("reads modCapabilities' five flags from the bitfield", () => {
      const client = new ec.UploadClient(uploadClientTag({ ecid: 1, modCapabilities: 0b10101 }));
      assert.equal(client.modCapabilities.extendedSourceExchange, true);
      assert.equal(client.modCapabilities.natTraversal, false);
      assert.equal(client.modCapabilities.ipv6, true);
      assert.equal(client.modCapabilities.buddyInfoPull, false);
      assert.equal(client.modCapabilities.natTraversalQuic, true);
   });

   it("modCapabilities is all-false when the tag is absent (daemon predates it, or peer claims nothing)", () => {
      const client = new ec.UploadClient(uploadClientTag({ ecid: 1 }));
      assert.equal(client.modCapabilities.extendedSourceExchange, false);
      assert.equal(client.modCapabilities.natTraversal, false);
      assert.equal(client.modCapabilities.ipv6, false);
      assert.equal(client.modCapabilities.buddyInfoPull, false);
      assert.equal(client.modCapabilities.natTraversalQuic, false);
   });

   it("reads upload queue timing and turn failure fields when present (#3061)", () => {
      const client = new ec.UploadClient(
         uploadClientTag({
            ecid: 1,
            uploadWaitStartedAt: 1_767_000_100n,
            lastUploadRequestAt: 1_767_000_500n,
            uploadTurnFailures: 4,
         }),
      );
      assert.equal(client.uploadWaitStartedAt, 1_767_000_100n);
      assert.equal(client.lastUploadRequestAt, 1_767_000_500n);
      assert.equal(client.uploadTurnFailures, 4);
   });

   it("leaves upload queue timing and turn failure fields undefined when absent (older daemon)", () => {
      const client = new ec.UploadClient(uploadClientTag({ ecid: 1 }));
      assert.equal(client.uploadWaitStartedAt, undefined);
      assert.equal(client.lastUploadRequestAt, undefined);
      assert.equal(client.uploadTurnFailures, undefined);
   });

   describe("softwareText", () => {
      it('defaults to SO_EMULE/"eMule" when the software field is absent (unconditional on the wire)', () => {
         const client = new ec.UploadClient(uploadClientTag({ ecid: 1 }));
         assert.equal(client.softwareText, "eMule");
      });

      // Confirmed against GetSoftName() (DataToText.cpp#L104-L142) - one case per name it returns,
      // aliases included (SO_OLDEMULE -> "eMule", SO_NEW_SHAREAZA/SO_NEW2_SHAREAZA -> "Shareaza",
      // ...).
      const cases: [ec.ECClientSoftware, string][] = [
         [ec.ECClientSoftware.SO_EMULE, "eMule"],
         [ec.ECClientSoftware.SO_OLDEMULE, "eMule"],
         [ec.ECClientSoftware.SO_CDONKEY, "cDonkey"],
         [ec.ECClientSoftware.SO_LXMULE, "(l/x)Mule"],
         [ec.ECClientSoftware.SO_AMULE, "aMule"],
         [ec.ECClientSoftware.SO_SHAREAZA, "Shareaza"],
         [ec.ECClientSoftware.SO_NEW_SHAREAZA, "Shareaza"],
         [ec.ECClientSoftware.SO_NEW2_SHAREAZA, "Shareaza"],
         [ec.ECClientSoftware.SO_EMULEPLUS, "eMule+"],
         [ec.ECClientSoftware.SO_HYDRANODE, "HydraNode"],
         [ec.ECClientSoftware.SO_MLDONKEY, "Old MLDonkey"],
         [ec.ECClientSoftware.SO_NEW_MLDONKEY, "New MLDonkey"],
         [ec.ECClientSoftware.SO_NEW2_MLDONKEY, "New MLDonkey"],
         [ec.ECClientSoftware.SO_LPHANT, "lphant"],
         [ec.ECClientSoftware.SO_EDONKEYHYBRID, "eDonkeyHybrid"],
         [ec.ECClientSoftware.SO_EDONKEY, "eDonkey"],
         [ec.ECClientSoftware.SO_UNKNOWN, "Unknown"],
         [ec.ECClientSoftware.SO_COMPAT_UNK, "eMule Compatible"],
      ];
      for (const [software, expected] of cases) {
         it(`decodes ${ec.ECClientSoftware[software]} as "${expected}"`, () => {
            const client = new ec.UploadClient(uploadClientTag({ ecid: 1, software }));
            assert.equal(client.softwareText, expected);
         });
      }
   });
});

describe("Uploads.fetch", () => {
   it("requests EC_DETAIL_CMD and parses each EC_TAG_CLIENT reply tag", async () => {
      const fake = createFakeConnection();
      const uploads = new ec.Uploads(fake.connection);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_ULOAD_QUEUE);
      reply.add(uploadClientTag({ ecid: 1, name: "alice" }));
      reply.add(uploadClientTag({ ecid: 2, name: "bob" }));
      fake.queueReply(reply);

      await uploads.fetch();

      assert.equal(fake.sent[0]?.opcode, ec.ECOpcode.EC_OP_GET_ULOAD_QUEUE);
      assert.equal(fake.sent[0]?.find(ec.ECTagNames.EC_TAG_DETAIL_LEVEL)?.intValue, BigInt(ec.ECDetailLevel.EC_DETAIL_CMD));
      assert.equal(uploads.clients.length, 2);
      assert.deepEqual(
         uploads.clients.map((c) => c.name),
         ["alice", "bob"],
      );
   });

   it("throws when the daemon replies with an unexpected opcode", async () => {
      const fake = createFakeConnection();
      const uploads = new ec.Uploads(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));

      await expectRejection(uploads.fetch(), /EC_OP_ULOAD_QUEUE/);
   });
});

describe("Uploads.swapClientToAnotherFile", () => {
   it("sends the client ECID as EC_TAG_CLIENT and the file hash as EC_TAG_PARTFILE", async () => {
      const fake = createFakeConnection();
      const uploads = new ec.Uploads(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));

      await uploads.swapClientToAnotherFile(7n, hexHash("a"));

      assert.equal(fake.sent[0]?.opcode, ec.ECOpcode.EC_OP_CLIENT_SWAP_TO_ANOTHER_FILE);
      const clientTag = fake.sent[0]?.find(ec.ECTagNames.EC_TAG_CLIENT);
      assert.equal(clientTag?.intValue, 7n);
      const fileTag = fake.sent[0]?.find(ec.ECTagNames.EC_TAG_PARTFILE);
      assert.equal(Buffer.from((fileTag as ec.ECHash16Tag).value).toString("hex"), hexHash("a"));
   });

   it("throws a generic error on any unexpected opcode", async () => {
      const fake = createFakeConnection();
      const uploads = new ec.Uploads(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));

      await expectRejection(uploads.swapClientToAnotherFile(7n, hexHash("a")), /EC_OP_NOOP/);
   });
});

describe("Uploads.banClient / unbanClient", () => {
   it("throws when remoteCapabilities.clientBan is false", async () => {
      const fake = createFakeConnection();
      const uploads = new ec.Uploads(fake.connection);

      await expectRejection(uploads.banClient(42n), /EC_OP_CLIENT_BAN/);
      await expectRejection(uploads.unbanClient(42n), /EC_OP_CLIENT_UNBAN/);
      assert.equal(fake.sent.length, 0);
   });

   it("sends EC_OP_CLIENT_BAN with EC_TAG_CLIENT and succeeds on EC_OP_NOOP", async () => {
      const fake = createFakeConnection();
      fake.connection.remoteCapabilities.clientBan = true;
      const uploads = new ec.Uploads(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));

      await uploads.banClient(42n);

      assert.equal(fake.sent[0]?.opcode, ec.ECOpcode.EC_OP_CLIENT_BAN);
      assert.equal(fake.sent[0]?.find(ec.ECTagNames.EC_TAG_CLIENT)?.intValue, 42n);
   });

   it("sends EC_OP_CLIENT_UNBAN with EC_TAG_CLIENT and succeeds on EC_OP_NOOP", async () => {
      const fake = createFakeConnection();
      fake.connection.remoteCapabilities.clientBan = true;
      const uploads = new ec.Uploads(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));

      await uploads.unbanClient(42n);

      assert.equal(fake.sent[0]?.opcode, ec.ECOpcode.EC_OP_CLIENT_UNBAN);
      assert.equal(fake.sent[0]?.find(ec.ECTagNames.EC_TAG_CLIENT)?.intValue, 42n);
   });

   it("throws on EC_OP_FAILED with the daemon reason or a fallback message", async () => {
      const fake = createFakeConnection();
      fake.connection.remoteCapabilities.clientBan = true;
      const uploads = new ec.Uploads(fake.connection);

      const failWithReason = new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED);
      failWithReason.add(new ec.ECStringTag(ec.ECTagNames.EC_TAG_STRING, "Client not found."));
      fake.queueReply(failWithReason);
      await expectRejection(uploads.banClient(99n), /Client not found\./);

      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));
      await expectRejection(uploads.unbanClient(99n), /Failed to unban client 99\./);
   });

   it("throws on any unexpected reply opcode", async () => {
      const fake = createFakeConnection();
      fake.connection.remoteCapabilities.clientBan = true;
      const uploads = new ec.Uploads(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_STATS));

      await expectRejection(uploads.banClient(42n), /EC_OP_NOOP/);
   });
});
