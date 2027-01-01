import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as ec from "../src/index.js";
import { createFakeConnection, expectRejection } from "./testUtils.js";

describe("Categories.create", () => {
   it("sends title/path/comment/color/prio as EC_TAG_CATEGORY children and succeeds on EC_OP_NOOP", async () => {
      const fake = createFakeConnection();
      const categories = new ec.Categories(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));

      await categories.create("Videos", "/videos", "my videos", 0xff0000, 3);

      assert.equal(fake.sent[0]?.opcode, ec.ECOpcode.EC_OP_CREATE_CATEGORY);
      const catTag = fake.sent[0]?.find(ec.ECTagNames.EC_TAG_CATEGORY);
      assert.ok(catTag instanceof ec.ECUInt32Tag);
      assert.equal((catTag?.findChild(ec.ECTagNames.EC_TAG_CATEGORY_TITLE) as ec.ECStringTag).value, "Videos");
      assert.equal((catTag?.findChild(ec.ECTagNames.EC_TAG_CATEGORY_PATH) as ec.ECStringTag).value, "/videos");
      assert.equal((catTag?.findChild(ec.ECTagNames.EC_TAG_CATEGORY_COMMENT) as ec.ECStringTag).value, "my videos");
      assert.equal(catTag?.findChild(ec.ECTagNames.EC_TAG_CATEGORY_COLOR)?.intValue, 0xff0000n);
      assert.equal(catTag?.findChild(ec.ECTagNames.EC_TAG_CATEGORY_PRIO)?.intValue, 3n);
   });

   it("defaults comment/color/prio when omitted", async () => {
      const fake = createFakeConnection();
      const categories = new ec.Categories(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));

      await categories.create("Videos", "/videos");

      const catTag = fake.sent[0]?.find(ec.ECTagNames.EC_TAG_CATEGORY);
      assert.equal((catTag?.findChild(ec.ECTagNames.EC_TAG_CATEGORY_COMMENT) as ec.ECStringTag).value, "");
      assert.equal(catTag?.findChild(ec.ECTagNames.EC_TAG_CATEGORY_COLOR)?.intValue, 0n);
      assert.equal(catTag?.findChild(ec.ECTagNames.EC_TAG_CATEGORY_PRIO)?.intValue, 0n);
   });

   it("throws an error assembled from EC_TAG_CATEGORY/EC_TAG_CATEGORY_PATH on EC_OP_FAILED (invalid/uncreatable path)", async () => {
      const fake = createFakeConnection();
      const categories = new ec.Categories(fake.connection);
      const failure = new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED);
      failure.add(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_CATEGORY, 1));
      failure.add(new ec.ECStringTag(ec.ECTagNames.EC_TAG_CATEGORY_PATH, "/home/user/Incoming"));
      fake.queueReply(failure);

      await expectRejection(categories.create("Videos", "/videos"), /index #1.*using "\/home\/user\/Incoming" instead/);
   });

   it("throws the daemon's reason on EC_OP_FAILED when the category limit is reached (#2766/#3051)", async () => {
      const fake = createFakeConnection();
      const categories = new ec.Categories(fake.connection);
      const failure = new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED);
      failure.add(new ec.ECStringTag(ec.ECTagNames.EC_TAG_STRING, "Only 2000 categories are supported."));
      fake.queueReply(failure);

      await expectRejection(categories.create("Cat2000", "/cat2000"), /Only 2000 categories are supported/);
   });
});

describe("Categories.update", () => {
   it("sends the index as EC_TAG_CATEGORY's own data", async () => {
      const fake = createFakeConnection();
      const categories = new ec.Categories(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));

      await categories.update(2, "Videos", "/videos", "updated", 1, 2);

      assert.equal(fake.sent[0]?.opcode, ec.ECOpcode.EC_OP_UPDATE_CATEGORY);
      const catTag = fake.sent[0]?.find(ec.ECTagNames.EC_TAG_CATEGORY);
      assert.equal(catTag?.intValue, 2n);
   });

   it("throws an error on EC_OP_FAILED (invalid/uncreatable path), reporting the previous path kept in place", async () => {
      const fake = createFakeConnection();
      const categories = new ec.Categories(fake.connection);
      const failure = new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED);
      failure.add(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_CATEGORY, 2));
      failure.add(new ec.ECStringTag(ec.ECTagNames.EC_TAG_CATEGORY_PATH, "/old/music/path"));
      fake.queueReply(failure);

      await expectRejection(categories.update(2, "Music", "/music"), /index #2.*using "\/old\/music\/path" instead/);
   });

   it("throws the daemon's own reason on EC_OP_FAILED (out-of-range index, amule-org/amule#1228)", async () => {
      const fake = createFakeConnection();
      const categories = new ec.Categories(fake.connection);
      const failure = new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED);
      failure.add(new ec.ECStringTag(ec.ECTagNames.EC_TAG_STRING, "No such category."));
      fake.queueReply(failure);

      await expectRejection(categories.update(99, "Music", "/music"), /No such category\./);
   });
});

describe("Categories.delete", () => {
   it("sends the index as a single EC_TAG_CATEGORY tag with no children", async () => {
      const fake = createFakeConnection();
      const categories = new ec.Categories(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));

      await categories.delete(2);

      assert.equal(fake.sent[0]?.opcode, ec.ECOpcode.EC_OP_DELETE_CATEGORY);
      const catTag = fake.sent[0]?.find(ec.ECTagNames.EC_TAG_CATEGORY);
      assert.equal(catTag?.intValue, 2n);
      assert.equal(catTag?.children.length, 0);
   });

   it("resolves on EC_OP_NOOP (an actual deletion)", async () => {
      const fake = createFakeConnection();
      const categories = new ec.Categories(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));

      await categories.delete(2);

      assert.equal(fake.sent[0]?.opcode, ec.ECOpcode.EC_OP_DELETE_CATEGORY);
   });

   it("throws the daemon's own reason on EC_OP_FAILED (amule-org/amule#1232: out-of-range index, index 0, or a malformed request)", async () => {
      const fake = createFakeConnection();
      const categories = new ec.Categories(fake.connection);
      const failure = new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED);
      failure.add(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_CATEGORY, 99));
      failure.add(new ec.ECStringTag(ec.ECTagNames.EC_TAG_STRING, "No such category."));
      fake.queueReply(failure);

      await expectRejection(categories.delete(99), /No such category\./);
   });
});
