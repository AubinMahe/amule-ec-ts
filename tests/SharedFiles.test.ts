import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as ec from "../src/index.js";
import { createFakeConnection, expectRejection, hexHash } from "./testUtils.js";

/**
 * Builds a synthetic EC_TAG_PARTFILE_COMMENTS container, as parseFileComments() reads it -
 * children evaluated by index, 4 per entry.
 */
function commentsTag(entries: readonly { userName: string; fileName: string; rating: number; comment: string }[]): ec.ECTag {
   const children: ec.ECTag[] = [];
   for (const entry of entries) {
      children.push(
         new ec.ECStringTag(ec.ECTagNames.EC_TAG_PARTFILE_COMMENTS, entry.userName),
         new ec.ECStringTag(ec.ECTagNames.EC_TAG_PARTFILE_COMMENTS, entry.fileName),
         new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_PARTFILE_COMMENTS, BigInt(entry.rating)),
         new ec.ECStringTag(ec.ECTagNames.EC_TAG_PARTFILE_COMMENTS, entry.comment),
      );
   }
   return new ec.ECCustomTag(ec.ECTagNames.EC_TAG_PARTFILE_COMMENTS, new Uint8Array(), children);
}

/**
 * Builds a synthetic EC_TAG_KNOWNFILE tag, as SharedFile.fromTag() reads it.
 */
function sharedFileTag(fields: {
   ecid: number;
   hash: string;
   name: string;
   comments?: ec.ECTag;
   kadCommentSearching?: boolean;
   path?: string;
}): ec.ECTag {
   const children: ec.ECTag[] = [
      new ec.ECHash16Tag(ec.ECTagNames.EC_TAG_PARTFILE_HASH, new Uint8Array(Buffer.from(fields.hash, "hex"))),
      new ec.ECStringTag(ec.ECTagNames.EC_TAG_PARTFILE_NAME, fields.name),
   ];
   if (fields.comments) {
      children.push(fields.comments);
   }
   if (fields.kadCommentSearching !== undefined) {
      children.push(new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_PARTFILE_KAD_COMMENT_SEARCHING, fields.kadCommentSearching ? 1n : 0n));
   }
   if (fields.path !== undefined) {
      children.push(new ec.ECStringTag(ec.ECTagNames.EC_TAG_KNOWNFILE_PATH, fields.path));
   }
   return new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_KNOWNFILE, fields.ecid, children);
}

/**
 * A removal push notification's shape: own data IS the hash, tag name is EC_TAG_PARTFILE (see
 * SharedFile's class doc).
 */
function sharedFileRemovalTag(hash: string): ec.ECTag {
   return new ec.ECHash16Tag(ec.ECTagNames.EC_TAG_PARTFILE, new Uint8Array(Buffer.from(hash, "hex")));
}

describe("parseFileComments", () => {
   it("decodes each 4-tag entry (userName/fileName/rating/comment) by index", () => {
      const tag = sharedFileTag({
         ecid: 1,
         hash: hexHash("a"),
         name: "one.avi",
         comments: commentsTag([
            { userName: "Alice", fileName: "one.avi", rating: ec.FileRating.EXCELLENT, comment: "Great!" },
            { userName: "Bob", fileName: "one (copy).avi", rating: ec.FileRating.POOR, comment: "Meh." },
         ]),
      });

      const comments = ec.parseFileComments(tag);

      assert.equal(comments?.length, 2);
      assert.deepEqual(comments?.[0], new ec.FileComment("Alice", "one.avi", ec.FileRating.EXCELLENT, "Great!"));
      assert.deepEqual(comments?.[1], new ec.FileComment("Bob", "one (copy).avi", ec.FileRating.POOR, "Meh."));
   });

   it("returns undefined when the file tag carries no EC_TAG_PARTFILE_COMMENTS container", () => {
      const tag = sharedFileTag({ ecid: 1, hash: hexHash("a"), name: "one.avi" });

      assert.equal(ec.parseFileComments(tag), undefined);
   });

   it("returns an empty array for a present-but-empty container", () => {
      const tag = sharedFileTag({ ecid: 1, hash: hexHash("a"), name: "one.avi", comments: commentsTag([]) });

      assert.deepEqual(ec.parseFileComments(tag), []);
   });
});

describe("parseKadCommentSearching", () => {
   it("decodes true/false when present", () => {
      const running = sharedFileTag({ ecid: 1, hash: hexHash("a"), name: "one.avi", kadCommentSearching: true });
      const idle = sharedFileTag({ ecid: 1, hash: hexHash("a"), name: "one.avi", kadCommentSearching: false });

      assert.equal(ec.parseKadCommentSearching(running), true);
      assert.equal(ec.parseKadCommentSearching(idle), false);
   });

   it("defaults to false when absent", () => {
      const tag = sharedFileTag({ ecid: 1, hash: hexHash("a"), name: "one.avi" });

      assert.equal(ec.parseKadCommentSearching(tag), false);
   });
});

describe("SharedFiles.fetch", () => {
   it("requests EC_DETAIL_CMD and parses each EC_TAG_KNOWNFILE reply tag", async () => {
      const fake = createFakeConnection();
      const sharedFiles = new ec.SharedFiles(fake.connection);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_SHARED_FILES);
      reply.add(sharedFileTag({ ecid: 1, hash: hexHash("a"), name: "one.avi" }));
      fake.queueReply(reply);

      await sharedFiles.fetch();

      assert.equal(fake.sent[0]?.opcode, ec.ECOpcode.EC_OP_GET_SHARED_FILES);
      assert.equal(sharedFiles.files.length, 1);
      assert.equal(sharedFiles.files[0]?.name, "one.avi");
   });

   it("throws when the daemon replies with an unexpected opcode", async () => {
      const fake = createFakeConnection();
      const sharedFiles = new ec.SharedFiles(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));

      await expectRejection(sharedFiles.fetch(), /EC_OP_SHARED_FILES/);
   });

   it("decodes comments/kadCommentSearching onto each file", async () => {
      const fake = createFakeConnection();
      const sharedFiles = new ec.SharedFiles(fake.connection);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_SHARED_FILES);
      reply.add(
         sharedFileTag({
            ecid: 1,
            hash: hexHash("a"),
            name: "one.avi",
            comments: commentsTag([{ userName: "Alice", fileName: "one.avi", rating: ec.FileRating.GOOD, comment: "Nice" }]),
            kadCommentSearching: true,
         }),
      );
      fake.queueReply(reply);

      await sharedFiles.fetch();

      assert.equal(sharedFiles.files[0]?.kadCommentSearching, true);
      assert.equal(sharedFiles.files[0]?.comments?.length, 1);
      assert.equal(sharedFiles.files[0]?.comments?.[0]?.userName, "Alice");
   });

   it("decodes EC_TAG_KNOWNFILE_PATH onto path, undefined when absent", async () => {
      const fake = createFakeConnection();
      const sharedFiles = new ec.SharedFiles(fake.connection);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_SHARED_FILES);
      reply.add(sharedFileTag({ ecid: 1, hash: hexHash("a"), name: "one.avi", path: "/home/user/Shared" }));
      reply.add(sharedFileTag({ ecid: 2, hash: hexHash("b"), name: "two.avi" }));
      fake.queueReply(reply);

      await sharedFiles.fetch();

      assert.equal(sharedFiles.files[0]?.path, "/home/user/Shared");

      assert.equal(sharedFiles.files[1]?.path, undefined);
   });
});

describe("SharedFiles.reload", () => {
   it("sends EC_OP_SHAREDFILES_RELOAD with no tags and succeeds on EC_OP_NOOP", async () => {
      const fake = createFakeConnection();
      const sharedFiles = new ec.SharedFiles(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));

      await sharedFiles.reload();

      assert.equal(fake.sent[0]?.opcode, ec.ECOpcode.EC_OP_SHAREDFILES_RELOAD);
      assert.equal(fake.sent[0]?.tags.length, 0);
   });

   it("sends EC_TAG_SHAREDDIR when folderPath is provided (#2839)", async () => {
      const fake = createFakeConnection();
      const sharedFiles = new ec.SharedFiles(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));

      await sharedFiles.reload("/media/music");

      assert.equal(fake.sent[0]?.opcode, ec.ECOpcode.EC_OP_SHAREDFILES_RELOAD);
      assert.equal(fake.sent[0]?.find(ec.ECTagNames.EC_TAG_SHAREDDIR)?.stringValue, "/media/music");
   });

   it("throws the daemon's reason on EC_OP_FAILED (folder not shared, #2839)", async () => {
      const fake = createFakeConnection();
      const sharedFiles = new ec.SharedFiles(fake.connection);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED);
      reply.add(new ec.ECStringTag(ec.ECTagNames.EC_TAG_STRING, "Folder is not shared."));
      fake.queueReply(reply);

      await expectRejection(sharedFiles.reload("/unshared"), /Folder is not shared/);
   });

   it("throws when the daemon replies with an unexpected opcode", async () => {
      const fake = createFakeConnection();
      const sharedFiles = new ec.SharedFiles(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_STRINGS));

      await expectRejection(sharedFiles.reload(), /EC_OP_NOOP/);
   });
});

describe("SharedFiles.setPriority", () => {
   it("sends the hash as EC_TAG_PARTFILE with an EC_TAG_PARTFILE_PRIO child", async () => {
      const fake = createFakeConnection();
      const sharedFiles = new ec.SharedFiles(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));

      await sharedFiles.setPriority(hexHash("a"), ec.ECDownloadPriority.PR_HIGH);

      assert.equal(fake.sent[0]?.opcode, ec.ECOpcode.EC_OP_SHARED_SET_PRIO);
      const hashTag = fake.sent[0]?.find(ec.ECTagNames.EC_TAG_PARTFILE);
      assert.equal(Buffer.from((hashTag as ec.ECHash16Tag).value).toString("hex"), hexHash("a"));
      const prioTag = hashTag?.findChild(ec.ECTagNames.EC_TAG_PARTFILE_PRIO);
      assert.equal(prioTag?.intValue, BigInt(ec.ECDownloadPriority.PR_HIGH));
   });

   it("throws a generic error on any unexpected opcode (no EC_OP_FAILED case exists)", async () => {
      const fake = createFakeConnection();
      const sharedFiles = new ec.SharedFiles(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));

      await expectRejection(sharedFiles.setPriority(hexHash("a"), ec.ECDownloadPriority.PR_HIGH), /EC_OP_NOOP/);
   });
});

describe("SharedFiles.refreshMediaMetadata", () => {
   it("sends the hash as a single EC_TAG_KNOWNFILE tag and succeeds on EC_OP_NOOP", async () => {
      const fake = createFakeConnection();
      const sharedFiles = new ec.SharedFiles(fake.connection);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP);
      reply.add(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_KNOWNFILE_MEDIA_QUEUED, 1));
      fake.queueReply(reply);

      await sharedFiles.refreshMediaMetadata(hexHash("a"));

      assert.equal(fake.sent[0]?.opcode, ec.ECOpcode.EC_OP_REFRESH_MEDIA_METADATA);
      const hashTag = fake.sent[0]?.find(ec.ECTagNames.EC_TAG_KNOWNFILE);
      assert.equal(Buffer.from((hashTag as ec.ECHash16Tag).value).toString("hex"), hexHash("a"));
   });

   it("throws the daemon's reason on EC_OP_FAILED (disabled in preferences, or ineligible file)", async () => {
      const fake = createFakeConnection();
      const sharedFiles = new ec.SharedFiles(fake.connection);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED);
      reply.add(new ec.ECStringTag(ec.ECTagNames.EC_TAG_STRING, "File is not eligible for media metadata extraction"));
      fake.queueReply(reply);

      await expectRejection(sharedFiles.refreshMediaMetadata(hexHash("a")), /not eligible/);
   });

   it("throws a generic error on any other unexpected opcode", async () => {
      const fake = createFakeConnection();
      const sharedFiles = new ec.SharedFiles(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_SHARED_FILES));

      await expectRejection(sharedFiles.refreshMediaMetadata(hexHash("a")), /EC_OP_NOOP/);
   });
});

describe("SharedFiles.refreshAllMediaMetadata", () => {
   it("sends EC_OP_REFRESH_MEDIA_METADATA with no tags and returns the queued count", async () => {
      const fake = createFakeConnection();
      const sharedFiles = new ec.SharedFiles(fake.connection);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP);
      reply.add(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_KNOWNFILE_MEDIA_QUEUED, 42));
      fake.queueReply(reply);

      const queued = await sharedFiles.refreshAllMediaMetadata();

      assert.equal(fake.sent[0]?.opcode, ec.ECOpcode.EC_OP_REFRESH_MEDIA_METADATA);
      assert.equal(fake.sent[0]?.tags.length, 0);
      assert.equal(queued, 42);
   });

   it("returns 0 when the reply carries no EC_TAG_KNOWNFILE_MEDIA_QUEUED tag", async () => {
      const fake = createFakeConnection();
      const sharedFiles = new ec.SharedFiles(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));

      const queued = await sharedFiles.refreshAllMediaMetadata();

      assert.equal(queued, 0);
   });

   it("throws the daemon's reason on EC_OP_FAILED (disabled in preferences)", async () => {
      const fake = createFakeConnection();
      const sharedFiles = new ec.SharedFiles(fake.connection);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED);
      reply.add(new ec.ECStringTag(ec.ECTagNames.EC_TAG_STRING, "Media metadata extraction is disabled in preferences"));
      fake.queueReply(reply);

      await expectRejection(sharedFiles.refreshAllMediaMetadata(), /disabled/);
   });
});

describe("SharedFiles.getSharedDirs", () => {
   it("throws when the daemon never confirmed EC_TAG_CAN_SHAREDDIRS_CONFIG, without sending anything", async () => {
      const fake = createFakeConnection();
      const sharedFiles = new ec.SharedFiles(fake.connection);

      await expectRejection(sharedFiles.getSharedDirs(), /EC_TAG_CAN_SHAREDDIRS_CONFIG/);
      assert.equal(fake.sent.length, 0);
   });

   it("parses each EC_TAG_SHAREDDIR into a SharedDir, decoding EC_TAG_SHAREDDIR_RECURSIVE", async () => {
      const fake = createFakeConnection();
      fake.connection.remoteCapabilities.sharedDirsConfig = true;
      const sharedFiles = new ec.SharedFiles(fake.connection);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_GET_SHARED_DIRS);
      reply.add(new ec.ECStringTag(ec.ECTagNames.EC_TAG_SHAREDDIR, "/incoming"));
      reply.add(
         new ec.ECStringTag(ec.ECTagNames.EC_TAG_SHAREDDIR, "/media", [
            new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_SHAREDDIR_RECURSIVE, 1),
         ]),
      );
      fake.queueReply(reply);

      const dirs = await sharedFiles.getSharedDirs();

      assert.equal(fake.sent[0]?.opcode, ec.ECOpcode.EC_OP_GET_SHARED_DIRS);
      assert.deepEqual(dirs, [new ec.SharedDir("/incoming", false), new ec.SharedDir("/media", true)]);
   });

   it("throws when the daemon replies with an unexpected opcode", async () => {
      const fake = createFakeConnection();
      fake.connection.remoteCapabilities.sharedDirsConfig = true;
      const sharedFiles = new ec.SharedFiles(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));

      await expectRejection(sharedFiles.getSharedDirs(), /EC_OP_GET_SHARED_DIRS/);
   });
});

describe("SharedFiles.setSharedDirs", () => {
   it("throws when the daemon never confirmed EC_TAG_CAN_SHAREDDIRS_CONFIG, without sending anything", async () => {
      const fake = createFakeConnection();
      const sharedFiles = new ec.SharedFiles(fake.connection);

      await expectRejection(sharedFiles.setSharedDirs([]), /EC_TAG_CAN_SHAREDDIRS_CONFIG/);
      assert.equal(fake.sent.length, 0);
   });

   it("sends one EC_TAG_SHAREDDIR per dir, with EC_TAG_SHAREDDIR_RECURSIVE only when recursive", async () => {
      const fake = createFakeConnection();
      fake.connection.remoteCapabilities.sharedDirsConfig = true;
      const sharedFiles = new ec.SharedFiles(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_SET_SHARED_DIRS));

      await sharedFiles.setSharedDirs([new ec.SharedDir("/incoming", false), new ec.SharedDir("/media", true)]);

      assert.equal(fake.sent[0]?.opcode, ec.ECOpcode.EC_OP_SET_SHARED_DIRS);
      const dirTags = fake.sent[0]?.tags.filter((tag) => {
         const name: ec.ECTagNames = tag.name;
         return name === ec.ECTagNames.EC_TAG_SHAREDDIR;
      });
      assert.equal(dirTags.length, 2);
      assert.equal((dirTags?.[0] as ec.ECStringTag).value, "/incoming");

      assert.equal(dirTags?.[0]?.findChild(ec.ECTagNames.EC_TAG_SHAREDDIR_RECURSIVE), undefined);
      assert.equal((dirTags?.[1] as ec.ECStringTag).value, "/media");
      assert.equal(dirTags?.[1]?.findChild(ec.ECTagNames.EC_TAG_SHAREDDIR_RECURSIVE)?.intValue, 1n);
   });

   it("parses EC_TAG_SHAREDDIR_REJECTED entries into SharedDirRejection, empty when none rejected", async () => {
      const fake = createFakeConnection();
      fake.connection.remoteCapabilities.sharedDirsConfig = true;
      const sharedFiles = new ec.SharedFiles(fake.connection);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_SET_SHARED_DIRS);
      const rejected = new ec.ECStringTag(ec.ECTagNames.EC_TAG_SHAREDDIR_REJECTED, "/nope", [
         new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_SHAREDDIR_ERROR, 1),
      ]);
      reply.add(rejected);
      fake.queueReply(reply);

      const rejections = await sharedFiles.setSharedDirs([new ec.SharedDir("/nope", false)]);

      assert.deepEqual(rejections, [new ec.SharedDirRejection("/nope", ec.SharedDirRejectReason.MISSING_OR_NOT_A_DIRECTORY)]);
   });

   it("throws when the daemon replies with an unexpected opcode", async () => {
      const fake = createFakeConnection();
      fake.connection.remoteCapabilities.sharedDirsConfig = true;
      const sharedFiles = new ec.SharedFiles(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));

      await expectRejection(sharedFiles.setSharedDirs([]), /EC_OP_SET_SHARED_DIRS/);
   });
});

describe("SharedFiles.setComment", () => {
   it("sends hash/comment/rating as EC_TAG_KNOWNFILE/_COMMENT/_RATING and succeeds on EC_OP_NOOP", async () => {
      const fake = createFakeConnection();
      const sharedFiles = new ec.SharedFiles(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));

      await sharedFiles.setComment(hexHash("a"), "Great file", ec.FileRating.EXCELLENT);

      assert.equal(fake.sent[0]?.opcode, ec.ECOpcode.EC_OP_SHARED_FILE_SET_COMMENT);
      const hashTag = fake.sent[0]?.find(ec.ECTagNames.EC_TAG_KNOWNFILE);
      assert.equal(Buffer.from((hashTag as ec.ECHash16Tag).value).toString("hex"), hexHash("a"));
      const commentTag = fake.sent[0]?.find(ec.ECTagNames.EC_TAG_KNOWNFILE_COMMENT);
      assert.equal((commentTag as ec.ECStringTag).value, "Great file");
      const ratingTag = fake.sent[0]?.find(ec.ECTagNames.EC_TAG_KNOWNFILE_RATING);
      assert.equal(ratingTag?.intValue, BigInt(ec.FileRating.EXCELLENT));
   });

   it("throws the daemon's reason on EC_OP_FAILED (e.g. rating outside 0..5, #2998)", async () => {
      const fake = createFakeConnection();
      const sharedFiles = new ec.SharedFiles(fake.connection);
      const failure = new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED);
      failure.add(new ec.ECStringTag(ec.ECTagNames.EC_TAG_STRING, "Rating must be between 0 and 5."));
      fake.queueReply(failure);

      await expectRejection(sharedFiles.setComment(hexHash("a"), "x", 6 as ec.FileRating), /Rating must be between 0 and 5\./);
   });

   it("throws a fallback message on EC_OP_FAILED without EC_TAG_STRING", async () => {
      const fake = createFakeConnection();
      const sharedFiles = new ec.SharedFiles(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));

      await expectRejection(sharedFiles.setComment(hexHash("a"), "x", ec.FileRating.NOT_RATED), /Failed to set comment/);
   });

   it("throws a generic error on any unexpected opcode", async () => {
      const fake = createFakeConnection();
      const sharedFiles = new ec.SharedFiles(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_STATS));

      await expectRejection(sharedFiles.setComment(hexHash("a"), "x", ec.FileRating.NOT_RATED), /EC_OP_NOOP/);
   });
});

describe("SharedFiles.searchKadNotes", () => {
   it("sends the hash as a single EC_TAG_KNOWNFILE tag and succeeds on EC_OP_NOOP", async () => {
      const fake = createFakeConnection();
      const sharedFiles = new ec.SharedFiles(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));

      await sharedFiles.searchKadNotes(hexHash("a"));

      assert.equal(fake.sent[0]?.opcode, ec.ECOpcode.EC_OP_SHARED_FILE_SEARCH_KAD_NOTES);
      const hashTag = fake.sent[0]?.find(ec.ECTagNames.EC_TAG_KNOWNFILE);
      assert.equal(Buffer.from((hashTag as ec.ECHash16Tag).value).toString("hex"), hexHash("a"));
   });

   it("throws a generic error on any unexpected opcode", async () => {
      const fake = createFakeConnection();
      const sharedFiles = new ec.SharedFiles(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));

      await expectRejection(sharedFiles.searchKadNotes(hexHash("a")), /EC_OP_NOOP/);
   });
});

describe("SharedFiles.verifyLocalData", () => {
   it("sends the hash as a single EC_TAG_KNOWNFILE tag and succeeds on EC_OP_NOOP", async () => {
      const fake = createFakeConnection();
      const sharedFiles = new ec.SharedFiles(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));

      await sharedFiles.verifyLocalData(hexHash("a"));

      assert.equal(fake.sent[0]?.opcode, ec.ECOpcode.EC_OP_VERIFY_LOCAL_DATA);
      const hashTag = fake.sent[0]?.find(ec.ECTagNames.EC_TAG_KNOWNFILE);
      assert.equal(Buffer.from((hashTag as ec.ECHash16Tag).value).toString("hex"), hexHash("a"));
   });

   it("throws a generic error on any unexpected opcode", async () => {
      const fake = createFakeConnection();
      const sharedFiles = new ec.SharedFiles(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));

      await expectRejection(sharedFiles.verifyLocalData(hexHash("a")), /EC_OP_NOOP/);
   });
});

describe("SharedFiles.parseNotification", () => {
   it("parses an EC_OP_SHARED_FILES packet carrying one EC_TAG_KNOWNFILE tag", () => {
      const packet = new ec.ECPacket(ec.ECOpcode.EC_OP_SHARED_FILES);
      packet.add(sharedFileTag({ ecid: 1, hash: hexHash("a"), name: "one.avi" }));

      assert.equal(ec.SharedFiles.parseNotification(packet)?.name, "one.avi");
   });

   it("also recognizes a removal notification's EC_TAG_PARTFILE shape", () => {
      const packet = new ec.ECPacket(ec.ECOpcode.EC_OP_SHARED_FILES);
      packet.add(sharedFileRemovalTag(hexHash("a")));

      const file = ec.SharedFiles.parseNotification(packet);
      assert.equal(file?.removed, true);
      assert.equal(file?.hash, hexHash("a"));
   });

   it("returns undefined for any other opcode", () => {
      assert.equal(ec.SharedFiles.parseNotification(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP)), undefined);
   });
});

describe("SharedFileTracker", () => {
   it("apply() tracks a new file and removes it on a matching removal notification", () => {
      const tracker = new ec.SharedFileTracker();
      const add = new ec.ECPacket(ec.ECOpcode.EC_OP_SHARED_FILES);
      add.add(sharedFileTag({ ecid: 1, hash: hexHash("a"), name: "one.avi" }));
      tracker.apply(add);
      assert.equal(tracker.files.length, 1);

      const remove = new ec.ECPacket(ec.ECOpcode.EC_OP_SHARED_FILES);
      remove.add(sharedFileRemovalTag(hexHash("a")));
      tracker.apply(remove);

      assert.equal(tracker.files.length, 0);
   });

   it("seed() replaces the tracked set from a SharedFiles instance's files", async () => {
      const fake = createFakeConnection();
      const sharedFiles = new ec.SharedFiles(fake.connection);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_SHARED_FILES);
      reply.add(sharedFileTag({ ecid: 1, hash: hexHash("a"), name: "one.avi" }));
      fake.queueReply(reply);
      await sharedFiles.fetch();

      const tracker = new ec.SharedFileTracker();
      tracker.seed(sharedFiles);

      assert.equal(tracker.files.length, 1);
      assert.equal(tracker.files[0]?.name, "one.avi");
   });

   it("apply() keeps previously known comments when a later push omits the container (kadCommentSearching, unconditional on the wire, reverts to its false default instead)", () => {
      const tracker = new ec.SharedFileTracker();
      const withComments = new ec.ECPacket(ec.ECOpcode.EC_OP_SHARED_FILES);
      withComments.add(
         sharedFileTag({
            ecid: 1,
            hash: hexHash("a"),
            name: "one.avi",
            comments: commentsTag([{ userName: "Alice", fileName: "one.avi", rating: ec.FileRating.GOOD, comment: "Nice" }]),
            kadCommentSearching: true,
         }),
      );
      tracker.apply(withComments);

      const dirtyPush = new ec.ECPacket(ec.ECOpcode.EC_OP_SHARED_FILES);
      dirtyPush.add(sharedFileTag({ ecid: 1, hash: hexHash("a"), name: "one.avi" }));
      tracker.apply(dirtyPush);

      assert.equal(tracker.files[0]?.kadCommentSearching, false);
      assert.equal(tracker.files[0]?.comments?.length, 1);
   });
});

describe("SharedFiles.deleteCompletedFile", () => {
   it("throws when remoteCapabilities.deleteComplete is false", async () => {
      const fake = createFakeConnection();
      const sharedFiles = new ec.SharedFiles(fake.connection);

      await expectRejection(
         sharedFiles.deleteCompletedFile({ hash: hexHash("a"), ecid: 1, path: "/incoming", name: "one.avi" }),
         /EC_OP_KNOWNFILE_DELETE/,
      );
   });

   it("sends EC_OP_KNOWNFILE_DELETE with 4 required tags and succeeds on EC_OP_NOOP", async () => {
      const fake = createFakeConnection();
      fake.connection.remoteCapabilities.deleteComplete = true;
      const sharedFiles = new ec.SharedFiles(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));

      await sharedFiles.deleteCompletedFile({ hash: hexHash("a"), ecid: 42, path: "/incoming", name: "one.avi" });

      assert.equal(fake.sent[0]?.opcode, ec.ECOpcode.EC_OP_KNOWNFILE_DELETE);
      assert.ok(fake.sent[0]?.find(ec.ECTagNames.EC_TAG_KNOWNFILE) instanceof ec.ECHash16Tag);
      assert.equal(fake.sent[0]?.find(ec.ECTagNames.EC_TAG_ECID)?.intValue, 42n);
      assert.equal(fake.sent[0]?.find(ec.ECTagNames.EC_TAG_KNOWNFILE_PATH)?.stringValue, "/incoming");
      assert.equal(fake.sent[0]?.find(ec.ECTagNames.EC_TAG_PARTFILE_NAME)?.stringValue, "one.avi");
   });

   it("throws on EC_OP_FAILED with the reason from the daemon", async () => {
      const fake = createFakeConnection();
      fake.connection.remoteCapabilities.deleteComplete = true;
      const sharedFiles = new ec.SharedFiles(fake.connection);
      const fail = new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED);
      fail.add(new ec.ECStringTag(ec.ECTagNames.EC_TAG_STRING, "Permission denied"));
      fake.queueReply(fail);

      await expectRejection(
         sharedFiles.deleteCompletedFile({ hash: hexHash("a"), ecid: 42, path: "/incoming", name: "one.avi" }),
         /Permission denied/,
      );
   });
});
