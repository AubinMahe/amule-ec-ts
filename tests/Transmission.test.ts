import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as ec from "../src/index.js";

describe("TransmissionHeader", () => {
   it("round-trips flags and bodyLength through encode()/decode()", () => {
      const flags = ec.ECFlags.create(true, false, true);
      const header = new ec.TransmissionHeader(flags, 12_345);
      const decoded = ec.TransmissionHeader.decode(header.encode());
      assert.equal(decoded.flags, flags);
      assert.equal(decoded.bodyLength, 12_345);
   });

   it("computes packetLength as SIZE + bodyLength", () => {
      const header = new ec.TransmissionHeader(ec.ECFlags.create(), 100);
      assert.equal(header.packetLength, ec.TransmissionHeader.SIZE + 100);
   });

   it("exposes compressed/utf8Numbers/largeTagCount from the flags it was built with", () => {
      const header = new ec.TransmissionHeader(ec.ECFlags.create(true, true, true, true), 0);
      assert.equal(header.compressed, true);
      assert.equal(header.utf8Numbers, true);
      assert.equal(header.largeTagCount, true);
      assert.equal(header.encrypted, true);
   });

   it("reports false for every capability when none were requested", () => {
      const header = new ec.TransmissionHeader(ec.ECFlags.create(), 0);
      assert.equal(header.compressed, false);
      assert.equal(header.utf8Numbers, false);
      assert.equal(header.largeTagCount, false);
      assert.equal(header.encrypted, false);
   });

   it("rejects a buffer shorter than SIZE", () => {
      const tooShort = Buffer.alloc(ec.TransmissionHeader.SIZE - 1);
      assert.throws(() => ec.TransmissionHeader.decode(tooShort), RangeError);
   });

   it("rejects flags without a valid protocol marker (delegates to ECFlags.validate)", () => {
      assert.throws(() => new ec.TransmissionHeader(0, 0), /Invalid EC protocol marker\./);
   });

   it("rejects a non-integer bodyLength", () => {
      assert.throws(() => new ec.TransmissionHeader(ec.ECFlags.create(), 1.5), TypeError);
   });

   it("rejects a negative bodyLength", () => {
      assert.throws(() => new ec.TransmissionHeader(ec.ECFlags.create(), -1), RangeError);
   });

   it("rejects a bodyLength beyond 2^32-1", () => {
      assert.throws(() => new ec.TransmissionHeader(ec.ECFlags.create(), 0x1_0000_0000), RangeError);
   });
});
