import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as ec from "../src/index.js";

const caps = new ec.ECCapabilities();

function roundTrip(tag: ec.ECTag): ec.ECTag {
   const encoded = tag.encode(caps);
   const decoder = new ec.ECTagDecoder(encoded, caps);
   return decoder.readTag();
}

describe("ECTag encode/decode round-trip", () => {
   it("round-trips a leaf UINT8 tag with no children", () => {
      const tag = new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_DETAIL_LEVEL, ec.ECDetailLevel.EC_DETAIL_CMD);
      const decoded = roundTrip(tag);
      assert.ok(decoded instanceof ec.ECUInt8Tag);
      assert.equal(decoded.name, ec.ECTagNames.EC_TAG_DETAIL_LEVEL);
      assert.equal(decoded.intValue, BigInt(ec.ECDetailLevel.EC_DETAIL_CMD));
   });

   it("round-trips a leaf STRING tag, including non-ASCII UTF-8 (e.g. a search keyword)", () => {
      const tag = new ec.ECStringTag(ec.ECTagNames.EC_TAG_SEARCH_NAME, "Astérix");
      const decoded = roundTrip(tag);
      assert.ok(decoded instanceof ec.ECStringTag);
      assert.equal(decoded.value, "Astérix");
   });

   it("round-trips a leaf HASH16 tag", () => {
      const hash = new Uint8Array(16).map((_, i) => i);
      const tag = new ec.ECHash16Tag(ec.ECTagNames.EC_TAG_PARTFILE, hash);
      const decoded = roundTrip(tag);
      assert.ok(decoded instanceof ec.ECHash16Tag);
      assert.deepEqual(Buffer.from(decoded.value), Buffer.from(hash));
   });

   it("round-trips an IPV4 tag (address + port as own data)", () => {
      const tag = new ec.ECIPv4Tag(ec.ECTagNames.EC_TAG_SERVER, new Uint8Array([1, 2, 3, 4]), 4712);
      const decoded = roundTrip(tag) as ec.ECIPv4Tag;
      assert.deepEqual(Array.from(decoded.address), [1, 2, 3, 4]);
      assert.equal(decoded.port, 4712);
   });

   it("round-trips a leaf DOUBLE tag, readable via doubleValue/childDouble", () => {
      const tag = new ec.ECDoubleTag(ec.ECTagNames.EC_TAG_STATSGRAPH_LAST, 1735689600.5);
      const decoded = roundTrip(tag);
      assert.ok(decoded instanceof ec.ECDoubleTag);
      assert.equal(decoded.doubleValue, 1735689600.5);
      const parent = new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_DETAIL_LEVEL, 0, [tag]);
      assert.equal(parent.childDouble(ec.ECTagNames.EC_TAG_STATSGRAPH_LAST), 1735689600.5);
   });

   it(
      "round-trips a tag that carries BOTH own data and children - " +
         "regression test for the TAGLEN bug that closed the EC connection " +
         "the first time a search was run",
      () => {
         // Mirrors ec/Search.ts's EC_TAG_SEARCH_TYPE composite request tag:
         // own data is an integer, with string children. This is the first
         // tag shape in the whole client that ever combined non-empty own
         // data with children - the one that exposed encode()'s TAGLEN
         // wrongly including the child-count field's own byte size (see
         // ECTags.ts's encode() doc for the full story: the daemon silently
         // closed the connection rather than reply with EC_OP_FAILED).
         const tag = new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_SEARCH_TYPE, 1, [
            new ec.ECStringTag(ec.ECTagNames.EC_TAG_SEARCH_NAME, "Astérix"),
            new ec.ECStringTag(ec.ECTagNames.EC_TAG_SEARCH_FILE_TYPE, "Video"),
         ]);
         const decoded = roundTrip(tag);
         assert.equal(decoded.intValue, 1n);
         assert.equal(decoded.children.length, 2);
         const [nameChild, fileTypeChild] = decoded.children;
         assert.ok(nameChild instanceof ec.ECStringTag);
         assert.equal(nameChild.value, "Astérix");
         assert.ok(fileTypeChild instanceof ec.ECStringTag);
         assert.equal(fileTypeChild.value, "Video");
      },
   );

   it(
      "round-trips a packet with a composite tag followed by a sibling tag - " +
         "catches TAGLEN corruption that misaligns whatever comes next, which " +
         "is the actual failure mode a single tag's own round-trip can miss",
      () => {
         const packet = new ec.ECPacket(ec.ECOpcode.EC_OP_SEARCH_START);
         packet.add(
            new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_SEARCH_TYPE, 1, [
               new ec.ECStringTag(ec.ECTagNames.EC_TAG_SEARCH_NAME, "Astérix"),
               new ec.ECStringTag(ec.ECTagNames.EC_TAG_SEARCH_FILE_TYPE, "Video"),
            ]),
         );
         packet.add(new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_DETAIL_LEVEL, 2));
         const encoded = packet.encode(caps);
         const decoded = ec.ECPacket.decode(encoded, caps);
         assert.equal(decoded.tags.length, 2);
         assert.equal(decoded.tags[0]?.children.length, 2);
         assert.ok(decoded.tags[1] instanceof ec.ECUInt8Tag);
         assert.equal(decoded.tags[1]?.intValue, 2n);
      },
   );
});

describe("ECStringTag encoding", () => {
   const capabilities = new ec.ECCapabilities();

   it("refuses a string containing a NUL character, which the daemon would read as its end", () => {
      const tag = new ec.ECStringTag(ec.ECTagNames.EC_TAG_STRING, "before\0after");

      assert.throws(
         () => tag.encode(capabilities),
         (err: unknown): boolean => err instanceof RangeError && err.message.includes("NUL"),
      );
   });

   it("still encodes an ordinary string, terminated by a single NUL", () => {
      const tag = new ec.ECStringTag(ec.ECTagNames.EC_TAG_STRING, "abc");

      assert.equal(tag.encode(capabilities).at(-1), 0);
   });
});

describe("packIPv4ToUint32", () => {
   it("packs a dotted-quad address low-byte-first (octet a in the low byte)", () => {
      assert.equal(ec.packIPv4ToUint32("192.0.2.1"), 0x010200c0);
   });

   it("rejects an address with the wrong number of octets", () => {
      assert.throws(
         () => ec.packIPv4ToUint32("1.2.3"),
         (err: unknown): boolean => err instanceof RangeError && err.message.includes("Invalid IPv4 address"),
      );
   });

   it("rejects an out-of-range octet", () => {
      assert.throws(
         () => ec.packIPv4ToUint32("1.2.3.256"),
         (err: unknown): boolean => err instanceof RangeError && err.message.includes("Invalid IPv4 address"),
      );
   });
});
