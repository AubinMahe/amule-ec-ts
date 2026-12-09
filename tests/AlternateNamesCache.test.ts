import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as ec from "../src/index.js";

describe("AlternateNamesCache", () => {
   let dir: string;
   let file: string;

   beforeEach(async () => {
      dir = await fs.mkdtemp(path.join(os.tmpdir(), "amule-ec-alt-names-"));
      // Nested under `dir` rather than directly in it - also exercises persist()'s
      // mkdir(recursive).
      file = path.join(dir, "sub", "names.json");
   });

   afterEach(async () => {
      await fs.rm(dir, { recursive: true, force: true });
   });

   it("get() reads empty before anything is loaded/added", () => {
      const cache = new ec.AlternateNamesCache(file);
      assert.deepEqual(cache.get("Movie.mkv"), []);
   });

   it("add() merges and dedups, excluding the name itself", async () => {
      const cache = new ec.AlternateNamesCache(file);
      await cache.add("Movie.mkv", ["Movie.avi", "Movie.mkv", "Movie.avi", "Movie.release.mkv"]);
      assert.deepEqual(
         cache
            .get("Movie.mkv")
            .slice()
            .sort((a, b) => a.localeCompare(b)),
         ["Movie.avi", "Movie.release.mkv"],
      );
   });

   it("add() with an empty list is a no-op - no file is created", async () => {
      const cache = new ec.AlternateNamesCache(file);
      await cache.add("Movie.mkv", []);
      const exists = await fs.access(file).then(
         () => true,
         () => false,
      );
      assert.equal(exists, false);
   });

   it("persists across instances pointing at the same path", async () => {
      const first = new ec.AlternateNamesCache(file);
      await first.add("Movie.mkv", ["Movie.avi"]);

      const second = new ec.AlternateNamesCache(file);
      await second.init(Number.MAX_SAFE_INTEGER); // load without purging - see init()'s doc
      assert.deepEqual(second.get("Movie.mkv"), ["Movie.avi"]);
   });

   it("remove() drops the entry; a no-op, no throw, if the name isn't cached", async () => {
      const cache = new ec.AlternateNamesCache(file);
      await cache.add("Movie.mkv", ["Movie.avi"]);
      await cache.remove("Movie.mkv");
      assert.deepEqual(cache.get("Movie.mkv"), []);

      await cache.remove("Never.mkv");
   });

   it("init() on a file that doesn't exist yet starts empty, not an error", async () => {
      const cache = new ec.AlternateNamesCache(file);
      await cache.init(1_000);
      assert.deepEqual(cache.get("Anything.mkv"), []);
   });

   it("init() purges entries not touched within maxAgeMs, keeps the rest", async () => {
      const old = new Date(Date.now() - 100_000).toISOString();
      const recent = new Date().toISOString();
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(
         file,
         JSON.stringify({
            "Old.mkv": { names: ["old-alt.mkv"], lastUpdated: old },
            "Recent.mkv": { names: ["recent-alt.mkv"], lastUpdated: recent },
         }),
         "utf8",
      );

      const cache = new ec.AlternateNamesCache(file);
      await cache.init(50_000); // 50s max age: "old" (100s ago) is purged, "recent" survives

      assert.deepEqual(cache.get("Old.mkv"), []);
      assert.deepEqual(cache.get("Recent.mkv"), ["recent-alt.mkv"]);
   });

   it("flush() waits for a fire-and-forget add() issued just before it", async () => {
      const cache = new ec.AlternateNamesCache(file);
      // Not awaited - mirrors Downloads.ts's cacheAltNamesIfEligible(), a fire-and-forget populate.
      void cache.add("Movie.mkv", ["Movie.avi"]);
      await cache.flush();
      assert.deepEqual(cache.get("Movie.mkv"), ["Movie.avi"]);
   });

   it("serializes concurrent add() calls onto the same file without losing data", async () => {
      const cache = new ec.AlternateNamesCache(file);
      await Promise.all([
         cache.add("Movie.mkv", ["Alt1.mkv"]),
         cache.add("Movie.mkv", ["Alt2.mkv"]),
         cache.add("OtherFile.mkv", ["OtherAlt.mkv"]),
      ]);
      assert.deepEqual(
         cache
            .get("Movie.mkv")
            .slice()
            .sort((a, b) => a.localeCompare(b)),
         ["Alt1.mkv", "Alt2.mkv"],
      );
      assert.deepEqual(cache.get("OtherFile.mkv"), ["OtherAlt.mkv"]);

      // A fresh instance reloading from disk sees the same result - proves it was actually
      // persisted.
      const reloaded = new ec.AlternateNamesCache(file);
      await reloaded.init(Number.MAX_SAFE_INTEGER);
      assert.deepEqual(
         reloaded
            .get("Movie.mkv")
            .slice()
            .sort((a, b) => a.localeCompare(b)),
         ["Alt1.mkv", "Alt2.mkv"],
      );
   });

   it("persists with mode 0o600, and no temporary file is left behind", async () => {
      const cache = new ec.AlternateNamesCache(file);
      await cache.add("Movie.mkv", ["Movie.avi"]);

      const stats = await fs.stat(file);
      assert.equal(stats.mode & 0o777, 0o600);
      const siblings = await fs.readdir(path.dirname(file));
      assert.deepEqual(siblings, [path.basename(file)]);
   });

   it("refuses a name past maxNameLength outright - no entry, no file", async () => {
      const cache = new ec.AlternateNamesCache(file, undefined, undefined, 10);
      await cache.add("A".repeat(20), ["short"]);

      assert.deepEqual(cache.get("A".repeat(20)), []);
      const exists = await fs.access(file).then(
         () => true,
         () => false,
      );
      assert.equal(exists, false);
   });

   it("drops an individual alt name past maxNameLength, keeping the others", async () => {
      const cache = new ec.AlternateNamesCache(file, undefined, undefined, 10);
      await cache.add("Movie.mkv", ["short", "way-too-long-a-name.mkv"]);

      assert.deepEqual(cache.get("Movie.mkv"), ["short"]);
   });

   it("caps the number of names per entry, keeping the ones already known", async () => {
      const cache = new ec.AlternateNamesCache(file, undefined, 2);
      await cache.add("Movie.mkv", ["Alt1.mkv", "Alt2.mkv", "Alt3.mkv"]);
      await cache.add("Movie.mkv", ["Alt4.mkv"]);

      assert.deepEqual(
         cache
            .get("Movie.mkv")
            .slice()
            .sort((a, b) => a.localeCompare(b)),
         ["Alt1.mkv", "Alt2.mkv"],
      );
   });

   it("evicts the least-recently-updated entry to make room for a new one past maxEntries", async () => {
      const older = new Date(Date.now() - 100_000).toISOString();
      const newer = new Date(Date.now() - 50_000).toISOString();
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(
         file,
         JSON.stringify({
            "Older.mkv": { names: ["older-alt.mkv"], lastUpdated: older },
            "Newer.mkv": { names: ["newer-alt.mkv"], lastUpdated: newer },
         }),
         "utf8",
      );

      const cache = new ec.AlternateNamesCache(file, 2);
      await cache.add("Brand-new.mkv", ["brand-new-alt.mkv"]);

      assert.deepEqual(cache.get("Older.mkv"), []);
      assert.deepEqual(cache.get("Newer.mkv"), ["newer-alt.mkv"]);
      assert.deepEqual(cache.get("Brand-new.mkv"), ["brand-new-alt.mkv"]);
   });

   it("does not evict anything when updating an already-known entry, even past maxEntries", async () => {
      const cache = new ec.AlternateNamesCache(file, 1);
      await cache.add("Movie.mkv", ["Alt1.mkv"]);
      await cache.add("Movie.mkv", ["Alt2.mkv"]);

      assert.deepEqual(
         cache
            .get("Movie.mkv")
            .slice()
            .sort((a, b) => a.localeCompare(b)),
         ["Alt1.mkv", "Alt2.mkv"],
      );
   });

   it("treats a file that fails to parse as JSON as empty, backing it up to <path>.corrupt", async () => {
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, "{ not valid json", "utf8");

      const cache = new ec.AlternateNamesCache(file);
      await cache.init(Number.MAX_SAFE_INTEGER);

      assert.deepEqual(cache.get("Anything.mkv"), []);
      assert.equal(await fs.readFile(`${file}.corrupt`, "utf8"), "{ not valid json");
   });

   it("treats a file whose top level isn't an object as empty, backing it up too", async () => {
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, JSON.stringify(["not", "an", "object"]), "utf8");

      const cache = new ec.AlternateNamesCache(file);
      await cache.init(Number.MAX_SAFE_INTEGER);

      assert.deepEqual(cache.get("Anything.mkv"), []);
      const backedUp = JSON.parse(await fs.readFile(`${file}.corrupt`, "utf8")) as unknown;
      assert.deepEqual(backedUp, ["not", "an", "object"]);
   });

   it("drops only the malformed entries of an otherwise well-formed file, without backing anything up", async () => {
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(
         file,
         JSON.stringify({
            "Good.mkv": { names: ["good-alt.mkv"], lastUpdated: new Date().toISOString() },
            "BadNames.mkv": { names: "not-an-array", lastUpdated: new Date().toISOString() },
            "BadDate.mkv": { names: ["x"], lastUpdated: "not-a-date" },
            "NotAnObject.mkv": "just a string",
         }),
         "utf8",
      );

      const cache = new ec.AlternateNamesCache(file);
      await cache.init(Number.MAX_SAFE_INTEGER);

      assert.deepEqual(cache.get("Good.mkv"), ["good-alt.mkv"]);
      assert.deepEqual(cache.get("BadNames.mkv"), []);
      assert.deepEqual(cache.get("BadDate.mkv"), []);
      assert.deepEqual(cache.get("NotAnObject.mkv"), []);
      const exists = await fs.access(`${file}.corrupt`).then(
         () => true,
         () => false,
      );
      assert.equal(exists, false);
   });
});
