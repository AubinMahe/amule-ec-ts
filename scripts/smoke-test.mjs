#!/usr/bin/env node
// Live smoke test suite for amule-ec-ts against a running amuled instance.
//
// Safe and read-only by default; pass --write to also run a reversible
// CoreTweaks logLevel round-trip test (restores original settings in finally).
//
// Usage:
//   npm run smoke-test
//   npm run smoke-test -- --write
//   node scripts/smoke-test.mjs [--host localhost] [--port 4712] [--password ... | --password-hash ...] [--write]

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import * as ec from "../dist/index.js";

function printUsage() {
   console.log(`Usage: node scripts/smoke-test.mjs [options]

Options:
  --host <host>           Daemon host (default: EC_HOST or localhost)
  --port <port>           Daemon EC port (default: EC_PORT, amule.conf, or 4712)
  --password <plain>      Plain EC password (default: EC_PASSWORD)
  --password-hash <md5>   MD5 hex password hash (default: EC_PASSWORD_HASH or ~/.aMule/amule.conf)
  --write                 Also run reversible write round-trip test (CoreTweaks logLevel)
  --require-encryption    Fail if the session is not AEAD-encrypted
  -h, --help              Show this help message`);
}

function md5Hex(plain) {
   return createHash("md5").update(plain, "utf8").digest("hex").toLowerCase();
}

function parseArgs(argv) {
   const opts = {
      host: process.env["EC_HOST"] ?? "localhost",
      port: process.env["EC_PORT"] ? Number(process.env["EC_PORT"]) : undefined,
      passwordHash: (process.env["EC_PASSWORD_HASH"] ?? process.env["AMULE_EC_PASSWORD_HASH"])?.toLowerCase(),
      write: false,
      requireEncryption: false,
   };
   if (!opts.passwordHash && process.env["EC_PASSWORD"] !== undefined) {
      opts.passwordHash = md5Hex(process.env["EC_PASSWORD"]);
   }

   for (let i = 0; i < argv.length; i++) {
      const arg = argv[i];
      if (arg === "-h" || arg === "--help") {
         printUsage();
         process.exit(0);
      } else if (arg === "--host" && argv[i + 1]) {
         opts.host = argv[++i];
      } else if (arg === "--port" && argv[i + 1]) {
         opts.port = Number(argv[++i]);
      } else if (arg === "--password" && argv[i + 1]) {
         opts.passwordHash = md5Hex(argv[++i]);
      } else if (arg === "--password-hash" && argv[i + 1]) {
         opts.passwordHash = argv[++i].toLowerCase();
      } else if (arg === "--write") {
         opts.write = true;
      } else if (arg === "--require-encryption") {
         opts.requireEncryption = true;
      } else {
         console.error(`Unknown argument: ${arg}`);
         printUsage();
         process.exit(2);
      }
   }
   return opts;
}

function readConfCredentials(opts) {
   let port = opts.port;
   let passwordHash = opts.passwordHash;
   let source = passwordHash ? "CLI/env" : undefined;

   const amuleConf = join(homedir(), ".aMule", "amule.conf");
   let amuleConfPasswordHash;
   try {
      const lines = readFileSync(amuleConf, "utf8").split(/\r?\n/);
      let inSection = false;
      for (const rawLine of lines) {
         const line = rawLine.trim();
         if (line.startsWith("[")) {
            inSection = line === "[ExternalConnect]";
            continue;
         }
         if (!inSection) continue;
         const portMatch = /^ECPort=(\d+)$/.exec(line);
         if (portMatch?.[1] && port === undefined) {
            port = Number(portMatch[1]);
         }
         const pwMatch = /^ECPassword=([0-9a-fA-F]{32})$/.exec(line);
         if (pwMatch?.[1] && !amuleConfPasswordHash) {
            amuleConfPasswordHash = pwMatch[1].toLowerCase();
         }
      }
   } catch {
      // Optional if provided via CLI/env
   }

   // Prefer ~/.aMule/remote.conf [EC]/PasswordMD5 (#2531) over legacy amule.conf ECPassword
   if (!passwordHash) {
      const remoteConf = join(homedir(), ".aMule", "remote.conf");
      try {
         const lines = readFileSync(remoteConf, "utf8").split(/\r?\n/);
         let inSection = false;
         for (const rawLine of lines) {
            const line = rawLine.trim();
            if (line.startsWith("[")) {
               inSection = line === "[EC]";
               continue;
            }
            if (!inSection) continue;
            const pwMatch = /^(?:PasswordMD5|Password)=([0-9a-fA-F]{32})$/.exec(line);
            if (pwMatch?.[1]) {
               passwordHash = pwMatch[1].toLowerCase();
               source = "~/.aMule/remote.conf";
               break;
            }
         }
      } catch {
         // Optional
      }
   }

   if (!passwordHash && amuleConfPasswordHash) {
      passwordHash = amuleConfPasswordHash;
      source = "~/.aMule/amule.conf";
   }

   if (!passwordHash) {
      throw new Error(
         "No EC password found. Provide --password / --password-hash, set EC_PASSWORD / EC_PASSWORD_HASH, " +
            "or configure [EC]/PasswordMD5 in ~/.aMule/remote.conf.",
      );
   }

   return { host: opts.host, port: port ?? 4712, passwordHash, source };
}

async function main() {
   const opts = parseArgs(process.argv.slice(2));
   const creds = readConfCredentials(opts);

   const results = [];
   async function check(name, fn) {
      const start = performance.now();
      try {
         const detail = await fn();
         const ms = Math.round(performance.now() - start);
         results.push({ name, status: "PASS", ms, detail });
         console.log(`  [PASS] ${name} (${ms} ms)${detail ? ` — ${detail}` : ""}`);
      } catch (err) {
         const ms = Math.round(performance.now() - start);
         const message = err instanceof Error ? err.message : String(err);
         results.push({ name, status: "FAIL", ms, detail: message });
         console.error(`  [FAIL] ${name} (${ms} ms) — ${message}`);
      }
   }

   function skip(name, reason) {
      results.push({ name, status: "SKIP", ms: 0, detail: reason });
      console.log(`  [SKIP] ${name} — ${reason}`);
   }

   console.log(`=== amule-ec-ts live smoke test (${creds.host}:${creds.port}, auth: ${creds.source}) ===`);

   let conn;
   try {
      await check("Connection & SRP-6a/AEAD handshake", async () => {
         conn = await ec.ECConnection.connect(creds.host, creds.port);
         conn.localCapabilities.multiSearch = true;
         conn.localCapabilities.chatSessions = true;
         conn.localCapabilities.chatPeerHash = true;
         conn.readOnly = !opts.write;
         conn.requireEncryption = opts.requireEncryption;
         await conn.authenticateWithHash(creds.passwordHash);
         const caps = conn.remoteCapabilities;
         const enc = conn.isEncrypted ? "AEAD encrypted" : "plaintext";
         return `${enc}, multiSearch=${caps.multiSearch}, kadLookups=${caps.kadLookups}, deleteComplete=${caps.deleteComplete}`;
      });

      if (!conn || results[0]?.status !== "PASS") {
         process.exitCode = 1;
         return;
      }

      const status = new ec.Status(conn);
      await check("Status.fetch() (EC_OP_STAT_REQ + EC_OP_GET_CONNSTATE)", async () => {
         await status.fetch();
         return `ed2kConnected=${status.ed2kConnected}, kadConnected=${status.kadConnected}, uptime=${status.uptimeSeconds ?? "n/a"}s`;
      });

      const downloads = new ec.Downloads(conn);
      await check("Downloads.fetch() (EC_DETAIL_CMD, #2773)", async () => {
         await downloads.fetch();
         return `${downloads.files.length} partfile(s)`;
      });

      const sharedFiles = new ec.SharedFiles(conn);
      await check("SharedFiles.fetch() (EC_DETAIL_CMD, #2773)", async () => {
         await sharedFiles.fetch();
         return `${sharedFiles.files.length} shared file(s)`;
      });

      const uploads = new ec.Uploads(conn);
      await check("Uploads.fetch() (EC_DETAIL_CMD)", async () => {
         await uploads.fetch();
         return `${uploads.clients.length} upload client(s)`;
      });

      const update = new ec.Update(conn);
      await check("Update.fetch() (EC_DETAIL_INC_UPDATE, #2773)", async () => {
         await update.fetch();
         return `clients=${update.clients.length}, servers=${update.servers.length}, friends=${update.friends.length}`;
      });

      const servers = new ec.Servers(conn);
      await check("Servers.fetch() (EC_DETAIL_FULL)", async () => {
         await servers.fetch();
         return `${servers.servers.length} server(s)`;
      });

      const preferences = new ec.Preferences(conn);
      await check("Preferences.listCategories() (#2766)", async () => {
         const cats = await preferences.listCategories();
         return `${cats.length} non-default categor(ies)`;
      });

      let initialCoreTweaks;
      await check("Preferences.getCoreTweaks() & ECLogLevel (#2819)", async () => {
         initialCoreTweaks = await preferences.getCoreTweaks();
         const levelText =
            initialCoreTweaks.logLevel !== undefined
               ? ec.ECLogLevel[initialCoreTweaks.logLevel]
               : "(absent/legacy)";
         return `logLevel=${levelText}, verbose=${initialCoreTweaks.verbose}, debugCategories=${initialCoreTweaks.debugCategories?.length ?? 0}`;
      });

      await check("Preferences.getGeneral() / getConnections() / getDirectories()", async () => {
         const gen = await preferences.getGeneral();
         const connPrefs = await preferences.getConnections();
         const dirs = await preferences.getDirectories();
         return `nick="${gen.userNick}", bind="${connPrefs.bindAddress}", sharedDirs=${dirs.sharedDirs.length}`;
      });

      const log = new ec.Log(conn);
      const statsTree = new ec.StatsTree(conn);
      await check("Log.fetch() + StatsTree.fetch()", async () => {
         await log.fetch();
         await statsTree.fetch();
         return `logLines=${log.lines.length}, treeChildren=${statsTree.root?.children.length ?? 0}`;
      });

      const kad = new ec.Kad(conn);
      if (conn.remoteCapabilities.kadLookups) {
         await check("Kad.getLookups()", async () => {
            const lookups = await kad.getLookups();
            return `${lookups.length} lookup(s)`;
         });
      } else {
         skip("Kad.getLookups()", "daemon does not advertise EC_TAG_CAN_KAD_LOOKUPS");
      }

      const chat = new ec.Chat(conn);
      if (conn.remoteCapabilities.chatSessions) {
         await check("Chat.fetch()", async () => {
            await chat.fetch();
            return `${chat.sessions.length} session(s)`;
         });
      } else {
         skip("Chat.fetch()", "daemon does not advertise EC_TAG_CAN_CHAT_SESSIONS");
      }

      if (opts.write && initialCoreTweaks) {
         if (initialCoreTweaks.logLevel === undefined) {
            skip("Preferences.setCoreTweaks() logLevel round-trip", "daemon did not report EC_TAG_CORETW_LOG_LEVEL");
         } else {
            await check("Preferences.setCoreTweaks() logLevel round-trip (#2819)", async () => {
               const original = initialCoreTweaks;
               const probeLevel =
                  original.logLevel === ec.ECLogLevel.WARN ? ec.ECLogLevel.INFO : ec.ECLogLevel.WARN;
               try {
                  await preferences.setCoreTweaks({ ...original, logLevel: probeLevel });
                  const after = await preferences.getCoreTweaks();
                  if (after.logLevel !== probeLevel) {
                     throw new Error(
                        `Expected logLevel=${ec.ECLogLevel[probeLevel]}, got ${after.logLevel !== undefined ? ec.ECLogLevel[after.logLevel] : "undefined"}`,
                     );
                  }
                  return `${ec.ECLogLevel[original.logLevel]} -> ${ec.ECLogLevel[probeLevel]} -> restored`;
               } finally {
                  await preferences.setCoreTweaks(original);
               }
            });
         }
      } else {
         skip("Preferences.setCoreTweaks() logLevel round-trip", "read-only mode (pass --write to enable)");
      }
   } finally {
      conn?.close();
   }

   const passed = results.filter((r) => r.status === "PASS").length;
   const failed = results.filter((r) => r.status === "FAIL").length;
   const skipped = results.filter((r) => r.status === "SKIP").length;
   console.log(`\nSummary: ${passed} passed, ${failed} failed, ${skipped} skipped.`);
   if (failed > 0) {
      process.exitCode = 1;
   }
}

main().catch((err) => {
   console.error(err instanceof Error ? err.message : String(err));
   process.exitCode = 1;
});
