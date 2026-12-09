import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as ec from "../src/index.js";

describe("ECFlags.create", () => {
   it("with no arguments, sets only the protocol marker", () => {
      const flags = ec.ECFlags.create();
      assert.equal(flags, ec.ECFlags.DEFAULT);
      assert.equal(ec.ECFlags.isCompressed(flags), false);
      assert.equal(ec.ECFlags.usesUtf8Numbers(flags), false);
      assert.equal(ec.ECFlags.usesLargeTagCount(flags), false);
   });

   it("sets exactly the requested bits, alongside the marker", () => {
      const flags = ec.ECFlags.create(true, true, true);
      assert.equal(ec.ECFlags.isCompressed(flags), true);
      assert.equal(ec.ECFlags.usesUtf8Numbers(flags), true);
      assert.equal(ec.ECFlags.usesLargeTagCount(flags), true);
      assert.equal(ec.ECFlags.hasValidMarker(flags), true);
   });

   it("toggles bits independently of one another", () => {
      const flags = ec.ECFlags.create(true, false, true);
      assert.equal(ec.ECFlags.isCompressed(flags), true);
      assert.equal(ec.ECFlags.usesUtf8Numbers(flags), false);
      assert.equal(ec.ECFlags.usesLargeTagCount(flags), true);
   });
});

describe("ECFlags enable/disable helpers", () => {
   it("enableCompression/disableCompression round-trip without touching other bits", () => {
      const base = ec.ECFlags.create(false, true, true);
      const enabled = ec.ECFlags.enableCompression(base);
      assert.equal(ec.ECFlags.isCompressed(enabled), true);
      assert.equal(ec.ECFlags.usesUtf8Numbers(enabled), true);
      assert.equal(ec.ECFlags.usesLargeTagCount(enabled), true);
      const disabled = ec.ECFlags.disableCompression(enabled);
      assert.equal(ec.ECFlags.isCompressed(disabled), false);
      assert.equal(ec.ECFlags.usesUtf8Numbers(disabled), true);
      assert.equal(ec.ECFlags.usesLargeTagCount(disabled), true);
   });

   it("enableUtf8Numbers/disableUtf8Numbers round-trip", () => {
      const base = ec.ECFlags.create();
      const enabled = ec.ECFlags.enableUtf8Numbers(base);
      assert.equal(ec.ECFlags.usesUtf8Numbers(enabled), true);
      assert.equal(ec.ECFlags.usesUtf8Numbers(ec.ECFlags.disableUtf8Numbers(enabled)), false);
   });

   it("enableLargeTagCount/disableLargeTagCount round-trip", () => {
      const base = ec.ECFlags.create();
      const enabled = ec.ECFlags.enableLargeTagCount(base);
      assert.equal(ec.ECFlags.usesLargeTagCount(enabled), true);
      assert.equal(ec.ECFlags.usesLargeTagCount(ec.ECFlags.disableLargeTagCount(enabled)), false);
   });

   it("enableEncryption/disableEncryption round-trip", () => {
      const base = ec.ECFlags.create();
      assert.equal(ec.ECFlags.isEncrypted(base), false);
      const enabled = ec.ECFlags.enableEncryption(base);
      assert.equal(ec.ECFlags.isEncrypted(enabled), true);
      assert.equal(ec.ECFlags.isEncrypted(ec.ECFlags.disableEncryption(enabled)), false);
   });
});

describe("ECFlags.validate", () => {
   it("does not throw for a normally-constructed value", () => {
      assert.doesNotThrow(() => {
         ec.ECFlags.validate(ec.ECFlags.create(true, true, true));
      });
   });

   it("rejects a value with no protocol marker", () => {
      assert.throws(() => {
         ec.ECFlags.validate(0);
      }, /Invalid EC protocol marker\./);
   });

   it("rejects a value with reserved bits set", () => {
      const withReservedBit = ec.ECFlags.create() | (1 << 10);
      assert.equal(ec.ECFlags.hasValidMarker(withReservedBit), true);
      assert.throws(() => {
         ec.ECFlags.validate(withReservedBit);
      }, /Reserved EC flag bits are set\./);
   });
});
