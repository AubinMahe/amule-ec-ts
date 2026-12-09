import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as ec from "../src/index.js";
import { createFakeConnection, expectRejection } from "./testUtils.js";

describe("IPFilter.reload", () => {
   it("sends EC_OP_IPFILTER_RELOAD with no tags and succeeds on EC_OP_NOOP", async () => {
      const fake = createFakeConnection();
      const ipFilter = new ec.IPFilter(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));

      await ipFilter.reload();

      assert.equal(fake.sent[0]?.opcode, ec.ECOpcode.EC_OP_IPFILTER_RELOAD);
      assert.equal(fake.sent[0]?.tags.length, 0);
   });

   it("throws a generic error on any unexpected opcode", async () => {
      const fake = createFakeConnection();
      const ipFilter = new ec.IPFilter(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));

      await expectRejection(ipFilter.reload(), /EC_OP_NOOP/);
   });
});

describe("IPFilter.updateFromUrl", () => {
   it("sends the URL as a single EC_TAG_STRING tag and succeeds on EC_OP_NOOP", async () => {
      const fake = createFakeConnection();
      const ipFilter = new ec.IPFilter(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));

      await ipFilter.updateFromUrl("http://example.com/ipfilter.dat");

      assert.equal(fake.sent[0]?.opcode, ec.ECOpcode.EC_OP_IPFILTER_UPDATE);
      const urlTag = fake.sent[0]?.find(ec.ECTagNames.EC_TAG_STRING);
      assert.equal((urlTag as ec.ECStringTag).value, "http://example.com/ipfilter.dat");
   });

   it("defaults to an empty string (daemon falls back to its configured URL) when omitted", async () => {
      const fake = createFakeConnection();
      const ipFilter = new ec.IPFilter(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));

      await ipFilter.updateFromUrl();

      const urlTag = fake.sent[0]?.find(ec.ECTagNames.EC_TAG_STRING);
      assert.equal((urlTag as ec.ECStringTag).value, "");
   });

   it("throws a generic error on any unexpected opcode", async () => {
      const fake = createFakeConnection();
      const ipFilter = new ec.IPFilter(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));

      await expectRejection(ipFilter.updateFromUrl(), /EC_OP_NOOP/);
   });

   it("rejects anything but an http: or https: URL, without sending a request", async () => {
      const fake = createFakeConnection();
      const ipFilter = new ec.IPFilter(fake.connection);

      for (const url of [
         "file:///etc/passwd",
         "ftp://example.com/ipfilter.dat",
         "javascript:alert(1)",
         "not a url",
         "//example.com/x",
      ]) {
         await expectRejection(ipFilter.updateFromUrl(url), /Invalid URL/);
      }

      assert.equal(fake.sent.length, 0);
   });

   it("accepts an https: URL", async () => {
      const fake = createFakeConnection();
      const ipFilter = new ec.IPFilter(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));

      await ipFilter.updateFromUrl("https://example.com/ipfilter.dat");

      assert.equal(fake.sent.length, 1);
   });
});
