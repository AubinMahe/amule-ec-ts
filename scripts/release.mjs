#!/usr/bin/env node
// End-to-end npm staged release helper:
//   1. Ensures the user is logged in to npm (`npm whoami` -> `npm login`).
//   2. Checks if `<name>@<version>` is already staged; if not, verifies versions,
//      dispatches `.github/workflows/publish.yml` on tag `v<version>` and watches it.
//   3. Polls `npm stage list` until the staged package finishes automated validation.
//   4. Runs `npm stage approve <stage-id>` interactively (YubiKey / 2FA).
//
// Usage:
//   npm run release               # uses version from package.json
//   npm run release -- v4.5.0     # explicit tag/version override

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const version = (process.argv[2] ?? pkg.version).replace(/^v/, "");
const tag = `v${version}`;

const POLL_INTERVAL_MS = 10_000;
const STAGE_TIMEOUT_MS = 10 * 60_000;
const WORKFLOW_LOOKUP_TIMEOUT_MS = 60_000;
const TERMINAL_FAILURE_STATUSES = new Set(["failed", "rejected", "expired", "cancelled", "canceled"]);

function runInteractive(cmd, args) {
   const res = spawnSync(cmd, args, { cwd: root, stdio: "inherit" });
   if (res.error) {
      throw res.error;
   }
   if (res.status !== 0) {
      process.exit(res.status ?? 1);
   }
}

function runCapture(cmd, args) {
   const res = spawnSync(cmd, args, { cwd: root, encoding: "utf8" });
   if (res.error) {
      throw res.error;
   }
   return res;
}

function ensureNpmLogin() {
   const who = runCapture("npm", ["whoami"]);
   if (who.status === 0) {
      console.log(`Logged in to npm as ${who.stdout.trim()}.`);
      return;
   }
   console.log("Not logged in to npm; launching `npm login`...");
   runInteractive("npm", ["login"]);
}

function parseStageListText(text) {
   const entries = [];
   let current = {};
   for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) {
         if (Object.keys(current).length > 0) {
            entries.push(current);
            current = {};
         }
         continue;
      }
      const sep = line.indexOf(":");
      if (sep === -1) {
         continue;
      }
      const key = line.slice(0, sep).trim().toLowerCase();
      const val = line.slice(sep + 1).trim();
      if (key === "id" && current.id) {
         entries.push(current);
         current = {};
      }
      if (key === "id") {
         current.id = val;
      } else if (key === "package name" || key === "package" || key === "name") {
         current.name = val;
      } else if (key === "version") {
         current.version = val;
      } else if (key === "status") {
         current.status = val.toLowerCase();
      }
   }
   if (Object.keys(current).length > 0) {
      entries.push(current);
   }
   return entries;
}

function normalizeJsonEntries(parsed) {
   const list = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.staged)
        ? parsed.staged
        : Array.isArray(parsed?.packages)
          ? parsed.packages
          : parsed && typeof parsed === "object" && parsed.id
            ? [parsed]
            : [];
   return list.map((item) => ({
      id: item.id ?? item.stageId ?? item.stage_id,
      name: item.packageName ?? item.package ?? item.name,
      version: item.version,
      status: typeof item.status === "string" ? item.status.toLowerCase() : undefined,
   }));
}

function listStaged() {
   const jsonRes = runCapture("npm", ["stage", "list", "--json"]);
   if (jsonRes.status === 0 && jsonRes.stdout.trim()) {
      try {
         return normalizeJsonEntries(JSON.parse(jsonRes.stdout));
      } catch {
         // Fall through to text output parsing.
      }
   }
   const textRes = runCapture("npm", ["stage", "list"]);
   if (textRes.status !== 0) {
      const details = (textRes.stderr || textRes.stdout || "").trim();
      throw new Error(`npm stage list failed (exit ${textRes.status}): ${details}`);
   }
   return parseStageListText(textRes.stdout);
}

function findStagedTarget() {
   const entries = listStaged();
   return entries.find((entry) => entry.name === pkg.name && entry.version === version);
}

async function triggerAndWatchWorkflow() {
   runInteractive("node", ["scripts/check-versions.mjs", tag]);

   const beforeMs = Date.now() - 5_000;
   console.log(`Triggering GitHub Actions publish.yml on ${tag}...`);
   runInteractive("gh", ["workflow", "run", "publish.yml", "--ref", tag]);

   const deadline = Date.now() + WORKFLOW_LOOKUP_TIMEOUT_MS;
   let runId;
   while (Date.now() < deadline) {
      const res = runCapture("gh", [
         "run",
         "list",
         "--workflow=publish.yml",
         "--limit",
         "5",
         "--json",
         "databaseId,headBranch,createdAt",
      ]);
      if (res.status === 0 && res.stdout.trim()) {
         const runs = JSON.parse(res.stdout);
         const match = runs.find((r) => r.headBranch === tag && Date.parse(r.createdAt) >= beforeMs);
         if (match) {
            runId = String(match.databaseId);
            break;
         }
      }
      await delay(3_000);
   }

   if (!runId) {
      throw new Error(`Could not find newly dispatched publish.yml run for ${tag} within ${WORKFLOW_LOOKUP_TIMEOUT_MS / 1000}s.`);
   }
   console.log(`Watching publish.yml run #${runId}...`);
   runInteractive("gh", ["run", "watch", runId, "--exit-status"]);
}

async function waitForReadyStage() {
   const deadline = Date.now() + STAGE_TIMEOUT_MS;
   let lastStatus;
   while (Date.now() < deadline) {
      const entry = findStagedTarget();
      if (entry) {
         if (entry.status !== lastStatus) {
            console.log(`Staged ${pkg.name}@${version} (${entry.id}): status=${entry.status ?? "unknown"}`);
            lastStatus = entry.status;
         }
         if (entry.status && TERMINAL_FAILURE_STATUSES.has(entry.status)) {
            throw new Error(`Staged release ${entry.id} entered terminal status "${entry.status}".`);
         }
         if (entry.status && entry.status !== "validating") {
            return entry;
         }
      } else if (lastStatus !== "missing") {
         console.log(`Waiting for ${pkg.name}@${version} to appear in \`npm stage list\`...`);
         lastStatus = "missing";
      }
      await delay(POLL_INTERVAL_MS);
   }
   throw new Error(`Timed out waiting for ${pkg.name}@${version} to become ready for approval.`);
}

async function main() {
   ensureNpmLogin();

   let staged = findStagedTarget();
   if (staged) {
      console.log(`Found existing staged release for ${pkg.name}@${version} (${staged.id}, status=${staged.status ?? "unknown"}).`);
   } else {
      await triggerAndWatchWorkflow();
   }

   staged = await waitForReadyStage();
   console.log(`Approving ${pkg.name}@${version} (${staged.id}) — complete 2FA / YubiKey prompt...`);
   runInteractive("npm", ["stage", "approve", staged.id]);
   console.log(`Successfully approved and published ${pkg.name}@${version}.`);
}

main().catch((err) => {
   console.error(err instanceof Error ? err.message : String(err));
   process.exit(1);
});
