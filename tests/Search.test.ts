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

function searchResultTag(fields: {
   ecid: number;
   hash: string;
   name: string;
   sources?: bigint;
   comments?: ec.ECTag;
   kadCommentSearching?: boolean;
   parent?: number;
}): ec.ECTag {
   const children: ec.ECTag[] = [
      new ec.ECHash16Tag(ec.ECTagNames.EC_TAG_PARTFILE_HASH, new Uint8Array(Buffer.from(fields.hash, "hex"))),
      new ec.ECStringTag(ec.ECTagNames.EC_TAG_PARTFILE_NAME, fields.name),
      new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_PARTFILE_SOURCE_COUNT, fields.sources ?? 0n),
   ];
   if (fields.comments) {
      children.push(fields.comments);
   }
   if (fields.kadCommentSearching !== undefined) {
      children.push(new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_PARTFILE_KAD_COMMENT_SEARCHING, fields.kadCommentSearching ? 1n : 0n));
   }
   if (fields.parent !== undefined) {
      children.push(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_SEARCH_PARENT, fields.parent));
   }
   return new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_SEARCHFILE, fields.ecid, children);
}

describe("Search.start", () => {
   it("sends a composite EC_TAG_SEARCH_TYPE tag with the keywords/fileType as children, defaulting to GLOBAL", async () => {
      const fake = createFakeConnection();
      const search = new ec.Search(fake.connection);
      const success = new ec.ECPacket(ec.ECOpcode.EC_OP_STRINGS);
      success.add(new ec.ECStringTag(ec.ECTagNames.EC_TAG_STRING, "Search in progress."));
      fake.queueReply(success);

      const session = await search.start({ keywords: "Astérix", fileType: "Video" });

      assert.equal(fake.sent[0]?.opcode, ec.ECOpcode.EC_OP_SEARCH_START);
      const searchTag = fake.sent[0]?.tags[0];
      assert.equal(searchTag?.intValue, BigInt(ec.ECSearchType.GLOBAL));
      const nameChild = searchTag?.findChild(ec.ECTagNames.EC_TAG_SEARCH_NAME);
      const fileTypeChild = searchTag?.findChild(ec.ECTagNames.EC_TAG_SEARCH_FILE_TYPE);
      assert.equal((nameChild as ec.ECStringTag).value, "Astérix");
      assert.equal((fileTypeChild as ec.ECStringTag).value, "Video");
      assert.ok(session instanceof ec.SearchSession);
   });

   it("sends the requested EC_SEARCH_TYPE when provided (e.g. KAD)", async () => {
      const fake = createFakeConnection();
      const search = new ec.Search(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_STRINGS));

      await search.start({
         keywords: "cars",
         type: ec.ECSearchType.KAD,
         minBitrate: 192,
         minLengthSeconds: 180,
         codec: "mp3",
         title: "Life is a Highway",
         album: "Cars Soundtrack",
         artist: "Rascal Flatts",
      });

      const searchTag = fake.sent[0]?.tags[0];
      assert.equal(searchTag?.intValue, BigInt(ec.ECSearchType.KAD));
      assert.equal(searchTag?.childInt(ec.ECTagNames.EC_TAG_SEARCH_MIN_BITRATE), 192n);
      assert.equal(searchTag?.childInt(ec.ECTagNames.EC_TAG_SEARCH_MIN_LENGTH), 180n);
      assert.equal(searchTag?.childString(ec.ECTagNames.EC_TAG_SEARCH_CODEC), "mp3");
      assert.equal(searchTag?.childString(ec.ECTagNames.EC_TAG_SEARCH_TITLE), "Life is a Highway");
      assert.equal(searchTag?.childString(ec.ECTagNames.EC_TAG_SEARCH_ALBUM), "Cars Soundtrack");
      assert.equal(searchTag?.childString(ec.ECTagNames.EC_TAG_SEARCH_ARTIST), "Rascal Flatts");
   });

   it("omits SEARCH_FILE_TYPE's sibling optional fields when not provided", async () => {
      const fake = createFakeConnection();
      const search = new ec.Search(fake.connection);
      const success = new ec.ECPacket(ec.ECOpcode.EC_OP_STRINGS);
      fake.queueReply(success);

      await search.start({ keywords: "cars" });

      const searchTag = fake.sent[0]?.tags[0];
      assert.equal(searchTag?.children.length, 2);
   });

   it("returns a SearchSession with id=undefined when the reply carries no EC_TAG_SEARCH_ID (legacy/no multi-search)", async () => {
      const fake = createFakeConnection();
      const search = new ec.Search(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_STRINGS));

      const session = await search.start({ keywords: "cars" });

      assert.equal(session.id, undefined);
   });

   it("returns a SearchSession with the daemon-allocated id when the reply carries EC_TAG_SEARCH_ID (multi-search granted)", async () => {
      const fake = createFakeConnection();
      const search = new ec.Search(fake.connection);
      const success = new ec.ECPacket(ec.ECOpcode.EC_OP_STRINGS);
      success.add(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_SEARCH_ID, 42));
      fake.queueReply(success);

      const session = await search.start({ keywords: "cars" });

      assert.equal(session.id, 42n);
   });

   it("throws the daemon's reason on EC_OP_FAILED (e.g. a web search)", async () => {
      const fake = createFakeConnection();
      const search = new ec.Search(fake.connection);
      const failure = new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED);
      failure.add(new ec.ECStringTag(ec.ECTagNames.EC_TAG_STRING, "WebSearch from remote interface makes no sense."));
      fake.queueReply(failure);

      await expectRejection(search.start({ keywords: "x" }), /WebSearch/);
   });

   it("throws on any other unexpected opcode", async () => {
      const fake = createFakeConnection();
      const search = new ec.Search(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));

      await expectRejection(search.start({ keywords: "x" }), /EC_OP_STRINGS/);
   });
});

describe("SearchSession.stop", () => {
   it("sends EC_OP_SEARCH_STOP with no tags when id is undefined and succeeds on EC_OP_MISC_DATA", async () => {
      const fake = createFakeConnection();
      const session = new ec.SearchSession(fake.connection, undefined);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_MISC_DATA));

      await session.stop();

      assert.equal(fake.sent[0]?.opcode, ec.ECOpcode.EC_OP_SEARCH_STOP);
      assert.equal(fake.sent[0]?.tags.length, 0);
   });

   it("sends EC_TAG_SEARCH_ID when this session has an id", async () => {
      const fake = createFakeConnection();
      const session = new ec.SearchSession(fake.connection, 7n);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_MISC_DATA));

      await session.stop();

      const idTag = fake.sent[0]?.find(ec.ECTagNames.EC_TAG_SEARCH_ID);
      assert.equal(idTag?.intValue, 7n);
   });

   it("sends EC_TAG_SEARCH_CLOSE when close=true", async () => {
      const fake = createFakeConnection();
      const session = new ec.SearchSession(fake.connection, 7n);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_MISC_DATA));

      await session.stop(true);

      assert.equal(fake.sent[0]?.has(ec.ECTagNames.EC_TAG_SEARCH_CLOSE), true);
   });

   it("omits EC_TAG_SEARCH_CLOSE by default", async () => {
      const fake = createFakeConnection();
      const session = new ec.SearchSession(fake.connection, 7n);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_MISC_DATA));

      await session.stop();

      assert.equal(fake.sent[0]?.has(ec.ECTagNames.EC_TAG_SEARCH_CLOSE), false);
   });

   it("throws when the daemon replies with anything other than EC_OP_MISC_DATA", async () => {
      const fake = createFakeConnection();
      const session = new ec.SearchSession(fake.connection, undefined);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));

      await expectRejection(session.stop(), /EC_OP_MISC_DATA/);
   });
});

describe("SearchSession.progress", () => {
   it("reads lifecycle state/kind/percent/result count from the reply", async () => {
      const fake = createFakeConnection();
      const session = new ec.SearchSession(fake.connection, undefined);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_SEARCH_PROGRESS);
      reply.add(new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_SEARCH_LIFECYCLE_STATE, ec.ECSearchLifecycleState.RUNNING));
      reply.add(new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_SEARCH_LIFECYCLE_KIND, ec.ECSearchType.KAD));
      reply.add(new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_SEARCH_LIFECYCLE_PERCENT, 42));
      reply.add(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_SEARCH_RESULT_COUNT, 3));
      fake.queueReply(reply);

      const progress = await session.progress();

      assert.equal(fake.sent[0]?.opcode, ec.ECOpcode.EC_OP_SEARCH_PROGRESS);
      assert.deepEqual(progress, {
         state: ec.ECSearchLifecycleState.RUNNING,
         kind: ec.ECSearchType.KAD,
         percent: 42,
         resultCount: 3,
      });
   });

   it("sends EC_TAG_SEARCH_ID when this session has an id", async () => {
      const fake = createFakeConnection();
      const session = new ec.SearchSession(fake.connection, 7n);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_SEARCH_PROGRESS));

      await session.progress();

      const idTag = fake.sent[0]?.find(ec.ECTagNames.EC_TAG_SEARCH_ID);
      assert.equal(idTag?.intValue, 7n);
   });

   it("defaults every field to 0 when the reply carries none of them", async () => {
      const fake = createFakeConnection();
      const session = new ec.SearchSession(fake.connection, undefined);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_SEARCH_PROGRESS));

      const progress = await session.progress();

      assert.deepEqual(progress, { state: 0, kind: 0, percent: 0, resultCount: 0 });
   });

   it("throws when the reply carries EC_TAG_SEARCH_EXPIRED", async () => {
      const fake = createFakeConnection();
      const session = new ec.SearchSession(fake.connection, 7n);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_SEARCH_PROGRESS);
      reply.add(new ec.ECCustomTag(ec.ECTagNames.EC_TAG_SEARCH_EXPIRED, new Uint8Array()));
      fake.queueReply(reply);

      await expectRejection(session.progress(), /expired/);
   });

   it("throws when the daemon replies with an unexpected opcode", async () => {
      const fake = createFakeConnection();
      const session = new ec.SearchSession(fake.connection, undefined);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));

      await expectRejection(session.progress(), /EC_OP_SEARCH_PROGRESS/);
   });
});

describe("SearchSession.fetch", () => {
   it("requests with no detail-level tag (defaults to FULL), an empty EC_TAG_SEARCH_PARENT flag to opt into grouping, and parses each EC_TAG_SEARCHFILE reply tag", async () => {
      const fake = createFakeConnection();
      const session = new ec.SearchSession(fake.connection, undefined);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_SEARCH_RESULTS);
      reply.add(searchResultTag({ ecid: 1, hash: hexHash("a"), name: "Cars.avi", sources: 5n }));
      fake.queueReply(reply);

      await session.fetch();

      assert.equal(fake.sent[0]?.opcode, ec.ECOpcode.EC_OP_SEARCH_RESULTS);
      assert.equal(fake.sent[0]?.tags.length, 1);
      assert.equal(fake.sent[0]?.has(ec.ECTagNames.EC_TAG_SEARCH_PARENT), true);
      assert.equal(session.results.length, 1);
      assert.equal(session.results[0]?.name, "Cars.avi");
      assert.equal(session.results[0]?.sources, 5n);
   });

   it("sends EC_TAG_SEARCH_ID when this session has an id", async () => {
      const fake = createFakeConnection();
      const session = new ec.SearchSession(fake.connection, 7n);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_SEARCH_RESULTS));

      await session.fetch();

      const idTag = fake.sent[0]?.find(ec.ECTagNames.EC_TAG_SEARCH_ID);
      assert.equal(idTag?.intValue, 7n);
   });

   it("decodes comments/kadCommentSearching when present, defaulting to []/false when absent", async () => {
      const fake = createFakeConnection();
      const session = new ec.SearchSession(fake.connection, undefined);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_SEARCH_RESULTS);
      reply.add(
         searchResultTag({
            ecid: 1,
            hash: hexHash("a"),
            name: "Cars.avi",
            comments: commentsTag([{ userName: "Alice", fileName: "Cars.avi", rating: ec.FileRating.EXCELLENT, comment: "Great" }]),
            kadCommentSearching: true,
         }),
      );
      reply.add(searchResultTag({ ecid: 2, hash: hexHash("b"), name: "Trucks.avi" }));
      fake.queueReply(reply);

      await session.fetch();

      assert.equal(session.results[0]?.kadCommentSearching, true);
      assert.deepEqual(session.results[0]?.comments, [new ec.FileComment("Alice", "Cars.avi", ec.FileRating.EXCELLENT, "Great")]);
      assert.equal(session.results[1]?.kadCommentSearching, false);
      assert.deepEqual(session.results[1]?.comments, []);
   });

   it("decodes EC_TAG_SEARCH_PARENT onto parent, undefined for a top-level result", async () => {
      const fake = createFakeConnection();
      const session = new ec.SearchSession(fake.connection, undefined);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_SEARCH_RESULTS);
      reply.add(searchResultTag({ ecid: 1, hash: hexHash("a"), name: "Cars.avi" }));
      reply.add(searchResultTag({ ecid: 2, hash: hexHash("a"), name: "Cars (2).avi", parent: 1 }));
      fake.queueReply(reply);

      await session.fetch();

      assert.equal(session.results[0]?.parent, undefined);
      assert.equal(session.results[1]?.parent, 1n);
   });

   it("throws when the reply carries EC_TAG_SEARCH_EXPIRED", async () => {
      const fake = createFakeConnection();
      const session = new ec.SearchSession(fake.connection, 7n);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_SEARCH_RESULTS);
      reply.add(new ec.ECCustomTag(ec.ECTagNames.EC_TAG_SEARCH_EXPIRED, new Uint8Array()));
      fake.queueReply(reply);

      await expectRejection(session.fetch(), /expired/);
   });

   it("throws when the daemon replies with an unexpected opcode", async () => {
      const fake = createFakeConnection();
      const session = new ec.SearchSession(fake.connection, undefined);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));

      await expectRejection(session.fetch(), /EC_OP_SEARCH_RESULTS/);
   });
});

describe("Search.download", () => {
   it("sends one EC_TAG_PARTFILE hash tag per result, each with an EC_TAG_PARTFILE_CAT=0 child", async () => {
      const fake = createFakeConnection();
      const search = new ec.Search(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_STRINGS));

      await search.download([hexHash("a"), hexHash("b")]);

      assert.equal(fake.sent[0]?.opcode, ec.ECOpcode.EC_OP_DOWNLOAD_SEARCH_RESULT);
      assert.equal(fake.sent[0]?.tags.length, 2);
      const [first, second] = fake.sent[0]?.tags ?? [];
      assert.equal(Buffer.from((first as ec.ECHash16Tag).value).toString("hex"), hexHash("a"));
      assert.equal(Buffer.from((second as ec.ECHash16Tag).value).toString("hex"), hexHash("b"));
      const catTag = first?.findChild(ec.ECTagNames.EC_TAG_PARTFILE_CAT);
      assert.equal(catTag?.intValue, 0n);
   });

   it("throws when the daemon replies with an unexpected opcode", async () => {
      const fake = createFakeConnection();
      const search = new ec.Search(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));

      await expectRejection(search.download([hexHash("a")]), /EC_OP_STRINGS/);
   });

   it("adds an EC_TAG_SEARCHFILE child when an entry selects a grouped child by ecid", async () => {
      const fake = createFakeConnection();
      const search = new ec.Search(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_STRINGS));

      await search.download([{ hash: hexHash("a"), ecid: 99n }]);

      const [tag] = fake.sent[0]?.tags ?? [];
      assert.equal(Buffer.from((tag as ec.ECHash16Tag).value).toString("hex"), hexHash("a"));
      assert.equal(tag?.findChild(ec.ECTagNames.EC_TAG_SEARCHFILE)?.intValue, 99n);
      assert.equal(tag?.findChild(ec.ECTagNames.EC_TAG_PARTFILE_CAT)?.intValue, 0n);
   });
});

describe("Search.requestMore", () => {
   it("sends the search ID as EC_TAG_SEARCH_ID and succeeds on EC_OP_MISC_DATA", async () => {
      const fake = createFakeConnection();
      const search = new ec.Search(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_MISC_DATA));

      await search.requestMore(7n);

      assert.equal(fake.sent[0]?.opcode, ec.ECOpcode.EC_OP_SEARCH_REQUEST_MORE);
      assert.equal(fake.sent[0]?.find(ec.ECTagNames.EC_TAG_SEARCH_ID)?.intValue, 7n);
   });

   it("sends no request tags when the search ID is omitted", async () => {
      const fake = createFakeConnection();
      const search = new ec.Search(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_MISC_DATA));

      await search.requestMore();

      assert.equal(fake.sent[0]?.tags.length, 0);
   });

   it("decodes EC_TAG_SEARCH_MORE_REASKABLE true/false when present", async () => {
      const fake = createFakeConnection();
      const search = new ec.Search(fake.connection);
      const reaskable = new ec.ECPacket(ec.ECOpcode.EC_OP_MISC_DATA);
      reaskable.add(new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_SEARCH_MORE_REASKABLE, 1));
      fake.queueReply(reaskable);
      const exhausted = new ec.ECPacket(ec.ECOpcode.EC_OP_MISC_DATA);
      exhausted.add(new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_SEARCH_MORE_REASKABLE, 0));
      fake.queueReply(exhausted);

      assert.equal(await search.requestMore(7n), true);
      assert.equal(await search.requestMore(7n), false);
   });

   it("returns undefined when the reply carries no EC_TAG_SEARCH_MORE_REASKABLE tag (daemon predates it)", async () => {
      const fake = createFakeConnection();
      const search = new ec.Search(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_MISC_DATA));

      assert.equal(await search.requestMore(7n), undefined);
   });

   it("throws a generic error on any unexpected opcode", async () => {
      const fake = createFakeConnection();
      const search = new ec.Search(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));

      await expectRejection(search.requestMore(7n), /EC_OP_MISC_DATA/);
   });
});

describe("Search.list", () => {
   it("throws when the daemon never confirmed EC_TAG_CAN_SEARCH_LIST, without sending anything", async () => {
      const fake = createFakeConnection();
      const search = new ec.Search(fake.connection);

      await expectRejection(search.list(), /EC_TAG_CAN_SEARCH_LIST/);
      assert.equal(fake.sent.length, 0);
   });

   it("sends no request tags and parses each EC_TAG_SEARCH_ID entry", async () => {
      const fake = createFakeConnection();
      fake.connection.remoteCapabilities.searchList = true;
      const search = new ec.Search(fake.connection);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_SEARCH_LIST);
      reply.add(
         new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_SEARCH_ID, 1, [
            new ec.ECStringTag(ec.ECTagNames.EC_TAG_SEARCH_NAME, "Astérix"),
            new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_SEARCH_LIFECYCLE_KIND, ec.ECSearchType.KAD),
            new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_SEARCH_LIFECYCLE_STATE, ec.ECSearchLifecycleState.RUNNING),
         ]),
      );
      fake.queueReply(reply);

      const searches = await search.list();

      assert.equal(fake.sent[0]?.opcode, ec.ECOpcode.EC_OP_SEARCH_LIST);
      assert.equal(fake.sent[0]?.tags.length, 0);
      assert.deepEqual(searches, [
         new ec.KnownSearch(1n, "Astérix", ec.ECSearchType.KAD, ec.ECSearchLifecycleState.RUNNING, undefined),
      ]);
   });

   it("decodes a browse entry's EC_TAG_CLIENT into browsePeerEcid", async () => {
      const fake = createFakeConnection();
      fake.connection.remoteCapabilities.searchList = true;
      const search = new ec.Search(fake.connection);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_SEARCH_LIST);
      reply.add(
         new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_SEARCH_ID, 2, [
            new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_CLIENT, 42),
            new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_SEARCH_LIFECYCLE_KIND, ec.ECSearchType.BROWSE),
            new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_SEARCH_LIFECYCLE_STATE, ec.ECSearchLifecycleState.RUNNING),
         ]),
      );
      fake.queueReply(reply);

      const searches = await search.list();

      assert.equal(searches[0]?.kind, ec.ECSearchType.BROWSE);
      assert.equal(searches[0]?.browsePeerEcid, 42n);
      assert.equal(searches[0]?.params, undefined);
   });

   it("decodes echoed search filter tags onto KnownSearch.params", async () => {
      const fake = createFakeConnection();
      fake.connection.remoteCapabilities.searchList = true;
      const search = new ec.Search(fake.connection);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_SEARCH_LIST);
      reply.add(
         new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_SEARCH_ID, 3, [
            new ec.ECStringTag(ec.ECTagNames.EC_TAG_SEARCH_NAME, "jazz"),
            new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_SEARCH_LIFECYCLE_KIND, ec.ECSearchType.ALL),
            new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_SEARCH_LIFECYCLE_STATE, ec.ECSearchLifecycleState.FINISHED),
            new ec.ECStringTag(ec.ECTagNames.EC_TAG_SEARCH_FILE_TYPE, "Audio"),
            new ec.ECStringTag(ec.ECTagNames.EC_TAG_SEARCH_EXTENSION, "flac"),
            new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_SEARCH_MIN_SIZE, 1_000_000n),
            new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_SEARCH_MAX_SIZE, 50_000_000n),
            new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_SEARCH_AVAILABILITY, 2),
            new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_SEARCH_MIN_BITRATE, 320n),
            new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_SEARCH_MIN_LENGTH, 180n),
            new ec.ECStringTag(ec.ECTagNames.EC_TAG_SEARCH_CODEC, "flac"),
            new ec.ECStringTag(ec.ECTagNames.EC_TAG_SEARCH_TITLE, "Blue"),
            new ec.ECStringTag(ec.ECTagNames.EC_TAG_SEARCH_ALBUM, "Kind"),
            new ec.ECStringTag(ec.ECTagNames.EC_TAG_SEARCH_ARTIST, "Miles"),
            new ec.ECStringTag(ec.ECTagNames.EC_TAG_SEARCH_STATUS, "Kad: 12 results"),
         ]),
      );
      fake.queueReply(reply);

      const searches = await search.list();

      assert.equal(searches[0]?.statusText, "Kad: 12 results");
      assert.deepEqual(searches[0]?.params, {
         fileType: "Audio",
         extension: "flac",
         minSize: 1_000_000n,
         maxSize: 50_000_000n,
         availability: 2,
         minBitrate: 320,
         minLengthSeconds: 180,
         codec: "flac",
         title: "Blue",
         album: "Kind",
         artist: "Miles",
      });
   });

   it("resolves with an empty array when the daemon has nothing to list", async () => {
      const fake = createFakeConnection();
      fake.connection.remoteCapabilities.searchList = true;
      const search = new ec.Search(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_SEARCH_LIST));

      const searches = await search.list();

      assert.equal(searches.length, 0);
   });

   it("throws when the daemon replies with an unexpected opcode", async () => {
      const fake = createFakeConnection();
      fake.connection.remoteCapabilities.searchList = true;
      const search = new ec.Search(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));

      await expectRejection(search.list(), /EC_OP_SEARCH_LIST/);
   });
});

describe("SearchResult browse source fields & ECSearchProgress.browseStatus", () => {
   it("decodes EC_TAG_SEARCHFILE_CLIENT_ID, _CLIENT_PORT, and _DIRECTORY when present and leaves them undefined otherwise", () => {
      const browseHit = new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_SEARCHFILE, 10, [
         new ec.ECHash16Tag(ec.ECTagNames.EC_TAG_PARTFILE_HASH, new Uint8Array(Buffer.from(hexHash("b"), "hex"))),
         new ec.ECStringTag(ec.ECTagNames.EC_TAG_PARTFILE_NAME, "movie.mkv"),
         new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_SEARCHFILE_CLIENT_ID, 0x01020304),
         new ec.ECUInt16Tag(ec.ECTagNames.EC_TAG_SEARCHFILE_CLIENT_PORT, 4662),
         new ec.ECStringTag(ec.ECTagNames.EC_TAG_SEARCHFILE_DIRECTORY, "Films/2026"),
      ]);
      const parsed = new ec.SearchResult(browseHit);
      assert.equal(parsed.clientId, 0x01020304n);
      assert.equal(parsed.clientPort, 4662);
      assert.equal(parsed.directory, "Films/2026");

      const regularHit = new ec.SearchResult(searchResultTag({ ecid: 11, hash: hexHash("c"), name: "other.mkv" }));
      assert.equal(regularHit.clientId, undefined);
      assert.equal(regularHit.clientPort, undefined);
      assert.equal(regularHit.directory, undefined);
   });

   it("decodes EC_TAG_SEARCH_BROWSE_STATUS on browse progress and omits it on non-browse progress", async () => {
      const fake = createFakeConnection();
      const session = new ec.SearchSession(fake.connection, 7n);

      const browseFailed = new ec.ECPacket(ec.ECOpcode.EC_OP_SEARCH_PROGRESS);
      browseFailed.add(new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_SEARCH_LIFECYCLE_STATE, ec.ECSearchLifecycleState.FINISHED));
      browseFailed.add(new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_SEARCH_LIFECYCLE_KIND, ec.ECSearchType.BROWSE));
      browseFailed.add(new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_SEARCH_LIFECYCLE_PERCENT, 100));
      browseFailed.add(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_SEARCH_RESULT_COUNT, 0));
      browseFailed.add(new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_SEARCH_BROWSE_STATUS, ec.ECBrowseStatus.FAILED));
      fake.queueReply(browseFailed);

      const p1 = await session.progress();
      assert.equal(p1.state, ec.ECSearchLifecycleState.FINISHED);
      assert.equal(p1.browseStatus, ec.ECBrowseStatus.FAILED);

      const normalProgress = new ec.ECPacket(ec.ECOpcode.EC_OP_SEARCH_PROGRESS);
      normalProgress.add(new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_SEARCH_LIFECYCLE_STATE, ec.ECSearchLifecycleState.RUNNING));
      normalProgress.add(new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_SEARCH_LIFECYCLE_KIND, ec.ECSearchType.KAD));
      normalProgress.add(new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_SEARCH_LIFECYCLE_PERCENT, 50));
      normalProgress.add(new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_SEARCH_RESULT_COUNT, 5));
      fake.queueReply(normalProgress);

      const p2 = await session.progress();
      assert.equal(p2.browseStatus, undefined);
   });
});
