#!/usr/bin/env node
// Compares the C++ aMule server repository against the amule-ec-ts client using
// read-only git queries (git fetch, git show, git log, git diff, git grep) and
// optionally integrates untracked findings into TODO.md.
//
// Methodology follows amule-cpp-sync.md:
//   1. Mechanical enum diff (ECCodes.abstract / ECTagTypes.abstract vs src/*.ts)
//   2. Commit-by-commit EC protocol review since the last sync baseline
//   3. Systematic tag/opcode usage & blind-spot audit (unused & request-only tags)
//   4. Cross-check against TODO.md (with optional --update-todo)

import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const DEFAULT_TS_REPO = resolve(SCRIPT_DIR, "..");
const DEFAULT_AMULE_REPO = "/home/aubin/Dev/git/amule";
const AUTO_SECTION_HEADING = "## Upstream C++ sync gaps";

/**
 * Mapping between C++ .abstract enum sections and TypeScript enum/object files.
 */
const ENUM_MAPPINGS = [
   {
      abstractFile: "src/libs/ec/abstracts/ECCodes.abstract",
      sectionName: "ProtocolVersion",
      tsFile: "src/ECVersion.ts",
      tsType: "object",
      tsName: "ECVersion",
      cppToTsName: (name) => (name === "EC_CURRENT_PROTOCOL_VERSION" ? "PROTOCOL" : name),
      ignoreTs: new Set(["VERSION_ID", "CLIENT_NAME", "CLIENT_VERSION"]),
      ignoreCpp: new Set(),
   },
   {
      abstractFile: "src/libs/ec/abstracts/ECCodes.abstract",
      sectionName: "ECFlags",
      tsFile: "src/ECFlags.ts",
      tsType: "enum",
      tsName: "ECFlag",
      cppToTsName: (name) => name.replace(/^EC_FLAG_/, ""),
      ignoreTs: new Set(["PROTOCOL_MARKER"]),
      ignoreCpp: new Set(["EC_FLAG_UNKNOWN_MASK"]),
   },
   {
      abstractFile: "src/libs/ec/abstracts/ECCodes.abstract",
      sectionName: "ECOpCodes",
      tsFile: "src/ECOpcode.ts",
      tsType: "enum",
      tsName: "ECOpcode",
      cppToTsName: (name) => name,
      ignoreTs: new Set(),
      ignoreCpp: new Set(),
   },
   {
      abstractFile: "src/libs/ec/abstracts/ECCodes.abstract",
      sectionName: "ECTagNames",
      tsFile: "src/ECTagNames.ts",
      tsType: "enum",
      tsName: "ECTagNames",
      cppToTsName: (name) => name,
      ignoreTs: new Set(),
      ignoreCpp: new Set(),
   },
   {
      abstractFile: "src/libs/ec/abstracts/ECCodes.abstract",
      sectionName: "EC_DETAIL_LEVEL",
      tsFile: "src/ECDetailLevel.ts",
      tsType: "enum",
      tsName: "ECDetailLevel",
      cppToTsName: (name) => name,
      ignoreTs: new Set(),
      ignoreCpp: new Set(),
   },
   {
      abstractFile: "src/libs/ec/abstracts/ECCodes.abstract",
      sectionName: "EC_AUTH_FAIL_REASON",
      tsFile: "src/ECAuthFailReason.ts",
      tsType: "enum",
      tsName: "ECAuthFailReason",
      cppToTsName: (name) => name.replace(/^EC_AUTH_FAIL_/, ""),
      ignoreTs: new Set(),
      ignoreCpp: new Set(),
   },
   {
      abstractFile: "src/libs/ec/abstracts/ECCodes.abstract",
      sectionName: "EC_SEARCH_TYPE",
      tsFile: "src/Search.ts",
      tsType: "enum",
      tsName: "ECSearchType",
      cppToTsName: (name) => name.replace(/^EC_SEARCH_/, ""),
      ignoreTs: new Set(),
      ignoreCpp: new Set(),
   },
   {
      abstractFile: "src/libs/ec/abstracts/ECCodes.abstract",
      sectionName: "EC_STATTREE_NODE_VALUE_TYPE",
      tsFile: "src/StatsTree.ts",
      tsType: "enum",
      tsName: "ECStatValueType",
      cppToTsName: (name) => name.replace(/^EC_VALUE_/, ""),
      ignoreTs: new Set(),
      ignoreCpp: new Set(),
   },
   {
      abstractFile: "src/libs/ec/abstracts/ECCodes.abstract",
      sectionName: "EcPrefs",
      tsFile: "src/ECPreferencesSelection.ts",
      tsType: "enum",
      tsName: "ECPreferencesSelection",
      cppToTsName: (name) => name.replace(/^EC_PREFS_/, ""),
      ignoreTs: new Set(),
      ignoreCpp: new Set(),
   },
   {
      abstractFile: "src/libs/ec/abstracts/ECTagTypes.abstract",
      sectionName: "ECTagTypes",
      tsFile: "src/ECTagType.ts",
      tsType: "enum",
      tsName: "ECTagType",
      cppToTsName: (name) => name.replace(/^EC_TAGTYPE_/, ""),
      ignoreTs: new Set(),
      ignoreCpp: new Set(),
   },
];

function printUsage() {
   console.log(`Usage: node scripts/amule-cpp-sync.mjs [options]

Options:
  --amule <path>    Path to C++ amule git repo (default: ${DEFAULT_AMULE_REPO})
  --ts <path>       Path to amule-ec-ts git repo (default: ${DEFAULT_TS_REPO})
  --ref <git-ref>   Target git ref in amule repo (default: origin/master, fallback HEAD)
  --since <commit>  Baseline commit in amule repo (default: latest entry in amule-cpp-sync.md)
  --no-fetch        Do not run 'git fetch' on the amule repository
  --json            Output full report as JSON
  --update-todo     Integrate untracked conclusions into TODO.md
  -h, --help        Show this help message`);
}

function parseArgs(argv) {
   const opts = {
      amuleRepo: DEFAULT_AMULE_REPO,
      tsRepo: DEFAULT_TS_REPO,
      ref: null,
      since: null,
      fetch: true,
      json: false,
      updateTodo: false,
   };

   for (let i = 0; i < argv.length; i++) {
      const arg = argv[i];
      if (arg === "-h" || arg === "--help") {
         printUsage();
         process.exit(0);
      } else if (arg === "--amule" && argv[i + 1]) {
         opts.amuleRepo = resolve(argv[++i]);
      } else if (arg === "--ts" && argv[i + 1]) {
         opts.tsRepo = resolve(argv[++i]);
      } else if (arg === "--ref" && argv[i + 1]) {
         opts.ref = argv[++i];
      } else if (arg === "--since" && argv[i + 1]) {
         opts.since = argv[++i];
      } else if (arg === "--no-fetch") {
         opts.fetch = false;
      } else if (arg === "--json") {
         opts.json = true;
      } else if (arg === "--update-todo") {
         opts.updateTodo = true;
      } else {
         console.error(`Unknown argument: ${arg}`);
         printUsage();
         process.exit(2);
      }
   }
   return opts;
}

function git(repoDir, args, { allowFail = false } = {}) {
   try {
      return execFileSync("git", ["-C", repoDir, ...args], {
         encoding: "utf8",
         maxBuffer: 64 * 1024 * 1024,
         stdio: ["ignore", "pipe", "pipe"],
      });
   } catch (err) {
      if (allowFail) {
         return null;
      }
      const stderr = err.stderr ? String(err.stderr).trim() : err.message;
      throw new Error(`git -C ${repoDir} ${args.join(" ")} failed: ${stderr}`);
   }
}

function formatHex(val, width = 4) {
   return `0x${val.toString(16).toUpperCase().padStart(width, "0")}`;
}

/**
 * Extracts the latest baseline commit hash and date from amule-cpp-sync.md.
 */
function detectBaselineFromSyncDoc(tsRepo, amuleRepo) {
   const syncPath = join(tsRepo, "amule-cpp-sync.md");
   const content = readFileSync(syncPath, "utf8");
   const headingRegex = /^## (\d{4}-\d{2}-\d{2})\s*$/gm;
   let match;
   while ((match = headingRegex.exec(content)) !== null) {
      const date = match[1];
      const nextHeading = content.indexOf("\n## ", match.index + match[0].length);
      const section = content.slice(
         match.index,
         nextHeading === -1 ? content.length : nextHeading,
      );
      const firstLineBlock = section.slice(0, 600);
      const hashMatches = [...firstLineBlock.matchAll(/`([0-9a-f]{7,40})`/g)];
      for (const hm of hashMatches) {
         const candidate = hm[1];
         const verified = git(amuleRepo, ["rev-parse", "--verify", `${candidate}^{commit}`], {
            allowFail: true,
         });
         if (verified) {
            return { commit: verified.trim(), short: candidate, date };
         }
      }
   }
   return null;
}

/**
 * Parses all Enum sections from an aMule .abstract file.
 * Returns Map<sectionName, Map<entryName, { value: number, comment: string }>>.
 */
function parseAbstractFile(content) {
   const sections = new Map();
   const lines = content.split(/\r?\n/);
   let inContent = false;
   let isEnum = false;
   let sectionName = null;
   let currentMap = null;
   let pendingComments = [];

   for (const rawLine of lines) {
      const line = rawLine.trim();
      if (line === "[Section Content]") {
         inContent = true;
         isEnum = false;
         sectionName = null;
         currentMap = null;
         pendingComments = [];
         continue;
      }
      if (line === "[/Section]") {
         inContent = false;
         isEnum = false;
         sectionName = null;
         currentMap = null;
         pendingComments = [];
         continue;
      }
      if (!inContent) continue;

      if (line.startsWith("Type ")) {
         isEnum = line.slice(5).trim() === "Enum";
         continue;
      }
      if (line.startsWith("Name ")) {
         sectionName = line.slice(5).trim();
         if (isEnum) {
            currentMap = new Map();
            sections.set(sectionName, currentMap);
         }
         continue;
      }
      if (line.startsWith("DataType ")) {
         continue;
      }
      if (!isEnum || !currentMap) continue;

      if (line === "") {
         pendingComments = [];
         continue;
      }
      if (line.startsWith("#")) {
         const cleaned = line.replace(/^#+\s*/, "").trim();
         if (cleaned && !/^EC_(OP|TAG|PREFS)_UNUSED\b/.test(cleaned)) {
            pendingComments.push(cleaned);
         }
         continue;
      }

      const entryMatch = /^([A-Z][A-Z0-9_]*)\s+(0x[0-9a-fA-F]+|\d+)/.exec(line);
      if (entryMatch) {
         const name = entryMatch[1];
         const value = Number(entryMatch[2]);
         currentMap.set(name, {
            value,
            comment: pendingComments.join(" "),
         });
         pendingComments = [];
      }
   }
   return sections;
}

/**
 * Parses a TypeScript enum or const object literal from a file.
 * Returns Map<memberName, { value: number, legacyComment: boolean }>.
 */
function parseTsEnumOrObject(fileContent, type, name) {
   const entries = new Map();
   const startRegex =
      type === "enum"
         ? new RegExp(`export\\s+(?:const\\s+)?enum\\s+${name}\\s*\\{`)
         : new RegExp(`export\\s+const\\s+${name}\\s*=\\s*\\{`);
   const startMatch = startRegex.exec(fileContent);
   if (!startMatch) {
      throw new Error(`Could not find ${type} ${name}`);
   }

   let idx = startMatch.index + startMatch[0].length;
   let depth = 1;
   while (idx < fileContent.length && depth > 0) {
      const ch = fileContent[idx];
      if (ch === "{") depth++;
      else if (ch === "}") depth--;
      idx++;
   }
   const body = fileContent.slice(startMatch.index + startMatch[0].length, idx - 1);
   const lines = body.split(/\r?\n/);

   let prevComment = "";
   for (const rawLine of lines) {
      const line = rawLine.trim();
      if (line.startsWith("//") || line.startsWith("/*") || line.startsWith("*")) {
         prevComment += ` ${line}`;
         continue;
      }
      if (line === "") {
         prevComment = "";
         continue;
      }
      const sep = type === "enum" ? "=" : ":";
      const memberRegex = new RegExp(`^([A-Z][A-Z0-9_]*)\\s*${sep}\\s*(0x[0-9a-fA-F]+|\\d+)`);
      const m = memberRegex.exec(line);
      if (m) {
         const memberName = m[1];
         const value = Number(m[2]);
         const legacyComment = /\b(retired|legacy|removed|deprecated)\b/i.test(prevComment);
         entries.set(memberName, { value, legacyComment });
      }
      prevComment = "";
   }
   return entries;
}

/**
 * Pass 1: Mechanical diff of all .abstract enums vs TS enums and baseline.
 */
function runEnumDiff(amuleRepo, tsRepo, targetRef, baselineCommit) {
   const targetCache = new Map();
   const baselineCache = new Map();

   function loadAbstract(ref, file, cache) {
      const key = `${ref}:${file}`;
      if (!cache.has(key)) {
         const raw = git(amuleRepo, ["show", `${ref}:${file}`], { allowFail: true });
         cache.set(key, raw ? parseAbstractFile(raw) : new Map());
      }
      return cache.get(key);
   }

   const results = [];
   const allCppTags = new Map();
   const allCppOpcodes = new Map();
   const allTsTags = new Map();
   const allTsOpcodes = new Map();

   for (const mapping of ENUM_MAPPINGS) {
      const targetSections = loadAbstract(targetRef, mapping.abstractFile, targetCache);
      const baselineSections = baselineCommit
         ? loadAbstract(baselineCommit, mapping.abstractFile, baselineCache)
         : new Map();

      const cppMap = targetSections.get(mapping.sectionName) ?? new Map();
      const baseMap = baselineSections.get(mapping.sectionName) ?? new Map();
      const tsContent = readFileSync(join(tsRepo, mapping.tsFile), "utf8");
      const tsMap = parseTsEnumOrObject(tsContent, mapping.tsType, mapping.tsName);

      if (mapping.sectionName === "ECTagNames") {
         for (const [k, v] of cppMap) allCppTags.set(k, v);
         for (const [k, v] of tsMap) allTsTags.set(k, v);
      } else if (mapping.sectionName === "ECOpCodes") {
         for (const [k, v] of cppMap) allCppOpcodes.set(k, v);
         for (const [k, v] of tsMap) allTsOpcodes.set(k, v);
      }

      const missingInTs = [];
      const valueMismatches = [];
      const extraInTs = [];
      const addedSinceBaseline = [];
      const removedSinceBaseline = [];

      const mappedCppNames = new Set();
      for (const [cppName, cppEntry] of cppMap) {
         if (mapping.ignoreCpp.has(cppName)) continue;
         const tsName = mapping.cppToTsName(cppName);
         mappedCppNames.add(tsName);

         const inBaseline = baseMap.has(cppName);
         if (baselineCommit && !inBaseline) {
            addedSinceBaseline.push({
               name: cppName,
               value: cppEntry.value,
               comment: cppEntry.comment,
               inTs: tsMap.has(tsName),
            });
         }

         const tsEntry = tsMap.get(tsName);
         if (!tsEntry) {
            missingInTs.push({
               cppName,
               tsName,
               value: cppEntry.value,
               comment: cppEntry.comment,
               addedSinceBaseline: baselineCommit ? !inBaseline : null,
            });
         } else if (tsEntry.value !== cppEntry.value) {
            valueMismatches.push({
               cppName,
               tsName,
               cppValue: cppEntry.value,
               tsValue: tsEntry.value,
            });
         }
      }

      for (const [tsName, tsEntry] of tsMap) {
         if (mapping.ignoreTs.has(tsName)) continue;
         if (!mappedCppNames.has(tsName)) {
            extraInTs.push({
               tsName,
               value: tsEntry.value,
               legacyComment: tsEntry.legacyComment,
            });
         }
      }

      if (baselineCommit) {
         for (const [baseName, baseEntry] of baseMap) {
            if (mapping.ignoreCpp.has(baseName)) continue;
            if (!cppMap.has(baseName)) {
               removedSinceBaseline.push({
                  name: baseName,
                  value: baseEntry.value,
                  stillInTs: tsMap.has(mapping.cppToTsName(baseName)),
               });
            }
         }
      }

      results.push({
         sectionName: mapping.sectionName,
         tsFile: mapping.tsFile,
         cppCount: cppMap.size,
         tsCount: tsMap.size,
         missingInTs,
         valueMismatches,
         extraInTs,
         addedSinceBaseline,
         removedSinceBaseline,
      });
   }

   return { results, allCppTags, allCppOpcodes, allTsTags, allTsOpcodes };
}

/**
 * Strips C/C++ line comments and block comments from a single line or block.
 */
function isCommentOrBlankCppLine(line) {
   const t = line.trim();
   return (
      t === "" ||
      t.startsWith("//") ||
      t.startsWith("/*") ||
      t.startsWith("*") ||
      t.startsWith("*/") ||
      t.startsWith("#")
   );
}

/**
 * Pass 2: Commit-by-commit EC protocol review between baseline and targetRef.
 */
function runCommitReview(amuleRepo, baselineCommit, targetRef, tsUsage) {
   if (!baselineCommit) {
      return { totalCommits: 0, ecCommits: [] };
   }
   const range = `${baselineCommit}..${targetRef}`;
   const totalCommits = Number(
      git(amuleRepo, ["rev-list", "--count", range]).trim(),
   );

   const ecPaths = [
      "src/libs/ec/",
      "src/ExternalConn.cpp",
      "src/ExternalConn.h",
      "src/ECSpecialCoreTags.cpp",
      "src/ECSpecialCoreTags.h",
      "src/ECSpecialMuleTags.cpp",
      "docs/EC_Protocol.md",
      "docs/EC_SRP.md",
      "unittests/tests/ECWire.py",
      "unittests/tests/ECSRPVector.py",
   ];

   const byPathRaw = git(amuleRepo, [
      "log",
      "--no-merges",
      "--format=%H%x1f%cs%x1f%s",
      range,
      "--",
      ...ecPaths,
   ]);

   const byGrepRaw = git(amuleRepo, [
      "log",
      "--no-merges",
      "--format=%H%x1f%cs%x1f%s",
      "-G",
      "EC_(OP|TAG|FLAG|PREFS|SEARCH|AUTH_FAIL)_",
      range,
      "--",
      "src/",
      ":!src/webapi/",
   ]);

   const commitMap = new Map();
   for (const raw of [byPathRaw, byGrepRaw]) {
      for (const line of raw.split(/\r?\n/)) {
         if (!line.trim()) continue;
         const [hash, date, subject] = line.split("\x1f");
         if (!commitMap.has(hash)) {
            commitMap.set(hash, { hash, short: hash.slice(0, 9), date, subject });
         }
      }
   }

   const ecCommits = [];
   for (const commit of commitMap.values()) {
      const filesRaw = git(amuleRepo, [
         "diff-tree",
         "--no-commit-id",
         "--name-only",
         "-r",
         commit.hash,
      ]);
      const allFiles = filesRaw.split(/\r?\n/).filter(Boolean);
      const relevantFiles = allFiles.filter(
         (f) =>
            !f.startsWith("src/webapi/") &&
            !f.startsWith("po/") &&
            (f.startsWith("src/libs/ec/") ||
               f.startsWith("src/ExternalConn.") ||
               f.startsWith("src/ECSpecialCoreTags.") ||
               f.startsWith("docs/EC_") ||
               f.startsWith("unittests/tests/EC") ||
               f.startsWith("src/")),
      );

      // Focus diff inspection on EC core files + any src/ files mentioning EC_*
      const diffText = git(
         amuleRepo,
         ["show", "--format=", "--unified=0", commit.hash, "--", ...relevantFiles],
         { allowFail: true },
      ) ?? "";
      const commitBody = git(
         amuleRepo,
         ["show", "-s", "--format=%B", commit.hash],
         { allowFail: true },
      ) ?? "";

      const touchedTags = new Set();
      const touchedOpcodes = new Set();
      const addedSymbols = new Set();
      const addedCapabilityTags = new Set();
      const removedHandlerSymbols = new Set();
      const authFramingSignals = new Set();
      let hasNonCommentCodeChange = false;
      let addsAuthFailureReply = false;
      let addsHandlerFailureReply = false;
      let touchesAuthOrFraming = false;
      let currentFile = "";
      let touchesCoreEcFile = false;

      for (const line of diffText.split(/\r?\n/)) {
         if (line.startsWith("+++ b/")) {
            currentFile = line.slice(6);
            if (
               currentFile.startsWith("src/libs/ec/") ||
               currentFile.startsWith("src/ExternalConn.") ||
               currentFile.startsWith("src/ECSpecialCoreTags.") ||
               currentFile === "src/ECSpecialMuleTags.cpp"
            ) {
               touchesCoreEcFile = true;
            }
            if (/ECSocket\.|ECCrypt\.|ECSRP/.test(currentFile)) {
               touchesAuthOrFraming = true;
               authFramingSignals.add(currentFile);
            }
            continue;
         }
         if (
            (!line.startsWith("+") && !line.startsWith("-")) ||
            line.startsWith("+++") ||
            line.startsWith("---")
         ) {
            continue;
         }
         const isAdded = line.startsWith("+");
         const body = line.slice(1);
         const isDocFile = currentFile.endsWith(".md") || currentFile.startsWith("docs/");
         const isCoreOrAbstract =
            currentFile.startsWith("src/libs/ec/") ||
            currentFile.startsWith("src/ExternalConn.") ||
            currentFile.startsWith("src/ECSpecialCoreTags.") ||
            currentFile === "src/ECSpecialMuleTags.cpp";
         const isCoreCodeLine = !isDocFile && isCoreOrAbstract && !isCommentOrBlankCppLine(body);

         for (const m of body.matchAll(/\b(EC_TAG_[A-Z0-9_]*[A-Z0-9])\b/g)) {
            touchedTags.add(m[1]);
            if (isAdded) {
               addedSymbols.add(m[1]);
               if (isCoreCodeLine && m[1].startsWith("EC_TAG_CAN_")) {
                  addedCapabilityTags.add(m[1]);
               }
            }
            if (isCoreCodeLine && /^EC_TAG_(?:SRP_|AEAD_|AUTH_|PASSWD_)/.test(m[1])) {
               touchesAuthOrFraming = true;
               authFramingSignals.add(m[1]);
            }
         }
         for (const m of body.matchAll(/\b(EC_OP_[A-Z0-9_]*[A-Z0-9])\b/g)) {
            touchedOpcodes.add(m[1]);
            if (isAdded) addedSymbols.add(m[1]);
            if (isCoreCodeLine && /^EC_OP_AUTH_(?:REQ|SALT|PASSWD|FAIL)\b/.test(m[1])) {
               touchesAuthOrFraming = true;
               authFramingSignals.add(m[1]);
            }
         }

         if (isCoreCodeLine) {
            hasNonCommentCodeChange = true;
            if (isAdded && /\b(?:EC_OP_AUTH_FAIL|AuthFailure\s*\()/.test(body)) {
               addsAuthFailureReply = true;
            }
            if (isAdded && /\bEC_OP_FAILED\b/.test(body)) {
               addsHandlerFailureReply = true;
            }
            if (!isAdded) {
               const removedCase = /\bcase\s+(EC_(?:OP|TAG)_[A-Z0-9_]*[A-Z0-9])\b/.exec(body);
               if (removedCase) removedHandlerSymbols.add(removedCase[1]);
               const removedGet = /\bGetTagByName\s*\(\s*(EC_TAG_[A-Z0-9_]*[A-Z0-9])\b/.exec(body);
               if (removedGet) removedHandlerSymbols.add(removedGet[1]);
            }
         }
         if (
            !isDocFile &&
            !isCoreOrAbstract &&
            /\bEC_(OP|TAG|FLAG|PREFS|SEARCH|AUTH_FAIL)_/.test(body) &&
            !isCommentOrBlankCppLine(body)
         ) {
            hasNonCommentCodeChange = true;
         }
      }

      // Skip commits that only touched non-EC files (e.g. a comment mention in a GUI file)
      if (!touchesCoreEcFile && touchedTags.size === 0 && touchedOpcodes.size === 0) {
         continue;
      }

      const implementedSymbols = [];
      const unimplementedSymbols = [];
      for (const sym of [...touchedOpcodes, ...touchedTags]) {
         if (tsUsage.usedSymbols.has(sym)) {
            implementedSymbols.push(sym);
         } else {
            unimplementedSymbols.push(sym);
         }
      }

      // Symbols whose server handler branch was removed and NOT re-added in the same commit
      const droppedPortedHandlers = [...removedHandlerSymbols].filter(
         (sym) => tsUsage.usedSymbols.has(sym) && !addedSymbols.has(sym),
      );

      const prMatches = [...commit.subject.matchAll(/#(\d+)/g)].map((m) => `#${m[1]}`);
      const ecFiles = allFiles.filter(
         (f) =>
            f.startsWith("src/libs/ec/") ||
            f.startsWith("src/ExternalConn.") ||
            f.startsWith("src/ECSpecialCoreTags.") ||
            f === "src/ECSpecialMuleTags.cpp" ||
            f.startsWith("docs/EC_"),
      );

      const onlyClientSideEc =
         ecFiles.length > 0 &&
         ecFiles.every((f) => f.startsWith("src/libs/ec/cpp/RemoteConnect."));

      let category = "ec-change";
      if (!hasNonCommentCodeChange) {
         category = "doc-or-comment-only";
      } else if (onlyClientSideEc && touchedTags.size === 0 && touchedOpcodes.size === 0) {
         category = "client-side-ec";
      } else if (implementedSymbols.length > 0 && unimplementedSymbols.length === 0) {
         category = "behavior-change-on-ported";
      } else if (implementedSymbols.length > 0 && unimplementedSymbols.length > 0) {
         category = "mixed-ported-and-new";
      } else if (unimplementedSymbols.length > 0) {
         category = "new-or-unported-surface";
      }

      // Classify operational impact for git-pull safety & task prioritization
      const textLower = `${commit.subject}\n${commitBody}`.toLowerCase();
      const mentionsBreaking = /\b(breaking|retired|removed legacy|is required|no longer accepted)\b/.test(
         textLower,
      );
      const mentionsBackwardCompat =
         /\b(older client|older core|older daemon|backward|legacy|still sends|ignores it|optional|additive|fallback|deprecated)\b/.test(
            textLower,
         );
      const mentionsReplace = /\b(replace|replaces|replacing|deprecated)\b/.test(textLower);
      const mentionsGuardOrRefusal = /\b(refuse|reject|limit|ignore|ignoring|not shared|unsupported)\b/.test(
         textLower,
      );

      const addsFailureReply = addsAuthFailureReply || addsHandlerFailureReply;
      const authSignalList = [...authFramingSignals].sort();
      const capTagList = [...addedCapabilityTags].sort();
      const isPurelyNewSurface =
         category === "new-or-unported-surface" ||
         (unimplementedSymbols.length > 0 &&
            implementedSymbols.every(
               (sym) =>
                  sym === "EC_OP_NOOP" ||
                  sym === "EC_OP_FAILED" ||
                  sym === "EC_OP_AUTH_OK" ||
                  sym === "EC_TAG_STRING" ||
                  sym === "EC_TAG_CLIENT",
            ));

      let impact = "additive";
      let impactReason = "";
      if (category === "doc-or-comment-only" || category === "client-side-ec") {
         impact = "none";
         impactReason = category === "doc-or-comment-only" ? "documentation/comment-only change" : "C++ client-side EC only";
      } else if (droppedPortedHandlers.length > 0) {
         impact = "breaking";
         impactReason = `drops server handler for ported symbol(s): ${droppedPortedHandlers.join(", ")}`;
      } else if (touchesAuthOrFraming && (mentionsBreaking || addsAuthFailureReply)) {
         impact = "breaking";
         const triggers = [];
         if (addsAuthFailureReply) triggers.push("adds EC_OP_AUTH_FAIL / AuthFailure()");
         if (mentionsBreaking) triggers.push("commit message mentions breaking/retired/required change");
         impactReason = `auth/framing code modified (${authSignalList.join(", ")}) + ${triggers.join(" & ")}`;
      } else if (category === "mixed-ported-and-new" && mentionsReplace) {
         impact = "degraded-compat";
         impactReason = "replaces or deprecates ported symbols with new EC surface (fallback expected)";
      } else if (touchesAuthOrFraming) {
         impact = "guard-or-extension";
         impactReason = `non-breaking auth/framing change (${authSignalList.join(", ")})`;
      } else if (
         (addsHandlerFailureReply && !isPurelyNewSurface) ||
         (category === "behavior-change-on-ported" && mentionsGuardOrRefusal) ||
         (touchesCoreEcFile &&
            ecFiles.includes("src/ECSpecialMuleTags.cpp") &&
            mentionsGuardOrRefusal &&
            !unimplementedSymbols.length)
      ) {
         impact = "guard-or-extension";
         impactReason = addsHandlerFailureReply
            ? "adds EC_OP_FAILED guard on ported handler(s)"
            : "adds server-side validation/guard on ported protocol";
      } else if (category === "behavior-change-on-ported") {
         impact = mentionsBackwardCompat ? "additive" : "guard-or-extension";
         impactReason = mentionsBackwardCompat
            ? "backward-compatible behavior change on ported protocol"
            : "behavior change on ported protocol (verify compatibility)";
      } else if (capTagList.length > 0) {
         impact = "additive";
         impactReason = `optional capability advertised (${capTagList.join(", ")}); ignored by older clients`;
      } else {
         impact = "additive";
         impactReason = "additive EC surface (no impact on existing protocol)";
      }

      ecCommits.push({
         hash: commit.hash,
         short: commit.short,
         date: commit.date,
         subject: commit.subject,
         prs: prMatches,
         ecFiles,
         category,
         impact,
         impactReason,
         addsFailureReply,
         addsAuthFailureReply,
         addsHandlerFailureReply,
         touchesAuthOrFraming,
         authFramingSignals: authSignalList,
         droppedPortedHandlers,
         implementedSymbols: implementedSymbols.sort(),
         unimplementedSymbols: unimplementedSymbols.sort(),
      });
   }

   return { totalCommits, ecCommits };
}

/**
 * Classifies how every EC_OP_* and EC_TAG_* is used across amule-ec-ts/src/.
 */
function analyzeTsUsage(tsRepo, allTsTags, allTsOpcodes) {
   const srcDir = join(tsRepo, "src");
   const tsFiles = readdirSync(srcDir)
      .filter((f) => f.endsWith(".ts"))
      .sort();

   const tagRefs = new Map();
   const opRefs = new Map();
   for (const tag of allTsTags.keys()) {
      tagRefs.set(tag, { files: new Set(), readHits: 0, writeHits: 0, totalHits: 0 });
   }
   for (const op of allTsOpcodes.keys()) {
      opRefs.set(op, { files: new Set(), totalHits: 0 });
   }

   const writeOnlyPattern =
      /\b(?:new\s+EC\w*Tag|addTag|createTag|pushTag|buildTag|makeTag|addChild)\s*\(\s*ECTagNames\./;
   const readPattern =
      /\b(?:child\w*|find\w*|getTag\w*|has\w*|flag\w*|ipFromTag|decode\w*|read\w*|case\s+|===|!==|==|!=|\[\s*ECTagNames\.|includes\s*\(|Map\s*\(|Set\s*\(|fromTag)/;

   for (const file of tsFiles) {
      if (file === "ECTagNames.ts" || file === "ECOpcode.ts") continue;
      const content = readFileSync(join(srcDir, file), "utf8");
      const lines = content.split(/\r?\n/);

      for (let idx = 0; idx < lines.length; idx++) {
         const line = lines[idx];
         const trimmed = line.trim();
         if (
            trimmed.startsWith("//") ||
            trimmed.startsWith("*") ||
            trimmed.startsWith("/*")
         ) {
            continue;
         }

         for (const m of line.matchAll(/\bECTagNames\.(EC_TAG_[A-Z0-9_]+)\b/g)) {
            const tag = m[1];
            const info = tagRefs.get(tag);
            if (!info) continue;
            info.files.add(file);
            info.totalHits++;

            // Inspect a small window (previous line + current line) for read vs write
            const ctx = `${lines[idx - 1] ?? ""}\n${line}`;
            if (readPattern.test(ctx)) {
               info.readHits++;
            } else if (writeOnlyPattern.test(ctx)) {
               info.writeHits++;
            } else {
               // Conservative: table entries / helper args in Preferences.ts etc.
               // count as read unless clearly inside a tag constructor.
               info.readHits++;
            }
         }

         for (const m of line.matchAll(/\bECOpcode\.(EC_OP_[A-Z0-9_]+)\b/g)) {
            const op = m[1];
            const info = opRefs.get(op);
            if (!info) continue;
            info.files.add(file);
            info.totalHits++;
         }
      }
   }

   const usedSymbols = new Set();
   const unusedTags = [];
   const requestOnlyTags = [];
   const unusedOpcodes = [];

   for (const [tag, info] of tagRefs) {
      if (info.totalHits > 0) {
         usedSymbols.add(tag);
         if (info.readHits === 0 && info.writeHits > 0) {
            requestOnlyTags.push({
               name: tag,
               value: allTsTags.get(tag).value,
               files: [...info.files],
            });
         }
      } else {
         unusedTags.push({
            name: tag,
            value: allTsTags.get(tag).value,
            legacyComment: allTsTags.get(tag).legacyComment,
         });
      }
   }

   for (const [op, info] of opRefs) {
      if (info.totalHits > 0) {
         usedSymbols.add(op);
      } else {
         unusedOpcodes.push({
            name: op,
            value: allTsOpcodes.get(op).value,
         });
      }
   }

   return { usedSymbols, unusedTags, requestOnlyTags, unusedOpcodes, tagRefs, opRefs };
}

/**
 * Pass 3: Cross-reference C++ active usage of EC_TAG_* / EC_OP_* at targetRef.
 */
function analyzeCppUsage(amuleRepo, targetRef) {
   const grepRaw =
      git(
         amuleRepo,
         [
            "grep",
            "-n",
            "-E",
            "EC_(TAG|OP)_[A-Z0-9_]+",
            targetRef,
            "--",
            "src/",
            ":!src/libs/ec/abstracts/",
            ":!src/libs/ec/cpp/ECCodes.h",
            ":!src/libs/ec/cpp/ECCodes.cpp",
            ":!src/webapi/",
         ],
         { allowFail: true },
      ) ?? "";

   const cppSites = new Map();
   const emitPattern = /\b(?:AddTag|CECTag|CECIntTag|CECStringTag|CECMD4HashTag|CECIpv4Tag|CECDoubleTag|CECUInt128Tag|CECEmptyTag)\s*\(/;

   for (const line of grepRaw.split(/\r?\n/)) {
      if (!line) continue;
      // Format: <ref>:<file>:<lineno>:<text>
      const firstColon = line.indexOf(":");
      const secondColon = line.indexOf(":", firstColon + 1);
      const thirdColon = line.indexOf(":", secondColon + 1);
      if (thirdColon === -1) continue;

      const file = line.slice(firstColon + 1, secondColon);
      const text = line.slice(thirdColon + 1);
      if (isCommentOrBlankCppLine(text)) continue;

      // Strip inline // comment before matching
      const codeOnly = text.replace(/\/\/.*$/, "");
      const isServerSideFile =
         file === "src/ExternalConn.cpp" ||
         file === "src/ECSpecialCoreTags.cpp" ||
         file === "src/StatTree.cpp";
      const looksLikeEmit = isServerSideFile && emitPattern.test(codeOnly);

      for (const m of codeOnly.matchAll(/\b(EC_(?:TAG|OP)_[A-Z0-9_]+)\b/g)) {
         const sym = m[1];
         let entry = cppSites.get(sym);
         if (!entry) {
            entry = { totalHits: 0, files: new Set(), serverEmitHits: 0, serverEmitFiles: new Set() };
            cppSites.set(sym, entry);
         }
         entry.totalHits++;
         entry.files.add(file);
         if (looksLikeEmit) {
            entry.serverEmitHits++;
            entry.serverEmitFiles.add(file);
         }
      }
   }

   return cppSites;
}

/**
 * Extracts all EC_TAG_* / EC_OP_* names mentioned in TODO.md (excluding the
 * auto-generated section), including shorthand like EC_TAG_FOO_A/_B.
 */
function parseTrackedItemsFromTodo(todoContent, knownSymbols) {
   // Strip the auto-generated section so we know what is manually tracked
   const startIdx = todoContent.indexOf(AUTO_SECTION_HEADING);
   let manualContent = todoContent;
   if (startIdx !== -1) {
      const afterHeading = todoContent.indexOf("\n## ", startIdx + AUTO_SECTION_HEADING.length);
      manualContent =
         afterHeading === -1
            ? todoContent.slice(0, startIdx)
            : todoContent.slice(0, startIdx) + todoContent.slice(afterHeading + 1);
   }

   const trackedSymbols = new Set();
   const trackedCommits = new Set();
   const trackedPrs = new Set();

   // Match explicit symbols and shorthand chains across wrapped lines, e.g.
   // `EC_TAG_GENERAL_VERSION_CHECK_LATEST`/`_TIMESTAMP`/`_OUTDATED`
   const lines = manualContent.split(/\r?\n/);
   let lastFullTag = null;
   for (const line of lines) {
      if (line.trim() === "" || /^\s*[-*#]/.test(line)) {
         lastFullTag = null;
      }
      const tokenRegex = /`(EC_(?:TAG|OP|FLAG|PREFS|SEARCH|AUTH_FAIL)_[A-Z0-9_]+|_[A-Z0-9_]+)`/g;
      let m;
      while ((m = tokenRegex.exec(line)) !== null) {
         const tok = m[1];
         if (tok.startsWith("EC_")) {
            trackedSymbols.add(tok);
            lastFullTag = tok;
         } else if (tok.startsWith("_") && lastFullTag) {
            // Try progressively shorter underscore prefixes of lastFullTag
            // until one matches a known EC_* symbol.
            const parts = lastFullTag.split("_");
            for (let len = parts.length - 1; len >= 2; len--) {
               const candidate = parts.slice(0, len).join("_") + tok;
               if (knownSymbols.has(candidate)) {
                  trackedSymbols.add(candidate);
                  break;
               }
            }
         }
      }

      // Also catch bare EC_TAG_* / EC_OP_* outside backticks
      for (const bare of line.matchAll(/\b(EC_(?:TAG|OP|FLAG|PREFS|SEARCH|AUTH_FAIL)_[A-Z0-9_]+)\b/g)) {
         trackedSymbols.add(bare[1]);
      }

      // Commit hashes and PR numbers
      for (const cm of line.matchAll(/`([0-9a-f]{7,40})`/g)) {
         trackedCommits.add(cm[1].slice(0, 9));
      }
      for (const pr of line.matchAll(/#(\d{3,5})\b/g)) {
         trackedPrs.add(`#${pr[1]}`);
      }
   }

   return { trackedSymbols, trackedCommits, trackedPrs };
}

/**
 * Groups tag names by their logical amule-ec-ts target area.
 */
function classifyTagArea(tagName) {
   if (/^EC_TAG_(?:IPV6|NETWORKS|CONNSTATE|CLIENT_ID|KAD_ID|ED2K_)/.test(tagName)) return "Status.ts / ConnState";
   if (/^EC_TAG_STATS_/.test(tagName)) return "Status.ts";
   if (/^EC_TAG_PARTFILE_/.test(tagName)) return "Downloads.ts";
   if (/^EC_TAG_KNOWNFILE_/.test(tagName)) return "SharedFiles.ts / Downloads.ts";
   if (/^EC_TAG_CLIENT_/.test(tagName)) return "Update.ts / Clients";
   if (/^EC_TAG_SEARCH/.test(tagName)) return "Search.ts";
   if (/^EC_TAG_CHAT_/.test(tagName)) return "Chat.ts";
   if (/^EC_TAG_SERVER_/.test(tagName)) return "Servers.ts";
   if (/^EC_TAG_KAD_BUDDY(?:_|$)/.test(tagName)) return "Kad.ts (Buddy diagnostics)";
   if (/^EC_TAG_KAD_LOOKUP/.test(tagName)) return "KadLookups.ts";
   if (/^EC_TAG_(?:GENERAL|CONN|MSGFILTER|EXTERNALCONN|SERVERS|FILES|DIRECTORIES|CORETW|KADEMLIA|PREFS|SECURITY|ONLINESIG|IP2COUNTRY)_/.test(tagName)) {
      return "Preferences.ts";
   }
   if (/^EC_TAG_(?:CAN|SRP|AEAD|AUTH)_/.test(tagName)) return "ECConnection.ts / Auth";
   return "Other";
}

function groupByArea(items, getName = (x) => x.cppName ?? x.name) {
   const groups = new Map();
   for (const item of items) {
      const area = classifyTagArea(getName(item));
      if (!groups.has(area)) groups.set(area, []);
      groups.get(area).push(item);
   }
   return groups;
}

/**
 * Wraps a Markdown bullet line to <= 132 columns (matching project markdownlint MD013).
 */
function wrapParagraph(text, maxWidth = 132) {
   const words = text.split(/\s+/);
   const lines = [];
   let current = "";
   for (const word of words) {
      if (!current) {
         current = word;
      } else if (current.length + 1 + word.length <= maxWidth) {
         current += ` ${word}`;
      } else {
         lines.push(current);
         current = word;
      }
   }
   if (current) lines.push(current);
   return lines.join("\n");
}

function wrapBullet(text, indent = 0, maxWidth = 132) {
   const prefix = " ".repeat(indent) + "- ";
   const contPrefix = " ".repeat(indent + 2);
   const words = text.split(/\s+/);
   const lines = [];
   let current = prefix;

   for (const word of words) {
      if (current === prefix) {
         current += word;
      } else if (current.length + 1 + word.length <= maxWidth) {
         current += ` ${word}`;
      } else {
         lines.push(current);
         current = contPrefix + word;
      }
   }
   if (current.trim()) lines.push(current);
   return lines.join("\n");
}

/**
 * Assesses whether git pull + amuled rebuild is feasible without first modifying amule-ec-ts.
 */
function assessPullSafety(enumDiff, commitReview, tsUsage) {
   const blockers = [];
   const caveats = [];

   for (const sec of enumDiff) {
      for (const mm of sec.valueMismatches) {
         blockers.push({
            kind: "value-mismatch",
            ref: mm.cppName,
            reason: `Enum value mismatch for ${mm.cppName} in ${sec.tsFile}: C++=${formatHex(mm.cppValue)} vs TS=${formatHex(mm.tsValue)}.`,
         });
      }
      for (const rem of sec.removedSinceBaseline) {
         if (tsUsage.usedSymbols.has(rem.name)) {
            blockers.push({
               kind: "removed-used-symbol",
               ref: rem.name,
               reason: `${rem.name} (${formatHex(rem.value)}) was removed upstream since baseline while still actively used in amule-ec-ts.`,
            });
         }
      }
   }

   for (const c of commitReview.ecCommits) {
      if (c.impact === "breaking") {
         const details = c.impactReason || "breaking auth/framing change";
         blockers.push({
            kind: "breaking-commit",
            ref: c.short,
            reason: `${c.short} (${c.date}) ${c.subject} — ${details}.`,
         });
      } else if (c.impact === "degraded-compat") {
         caveats.push({
            kind: "degraded-compat",
            ref: c.short,
            reason: `${c.short} (${c.date}) ${c.subject} — ${c.impactReason || "backward-compatible fallback exists, but new functionality is not exposed yet"}.`,
         });
      } else if (c.impact === "guard-or-extension") {
         caveats.push({
            kind: "guard-or-extension",
            ref: c.short,
            reason: `${c.short} (${c.date}) ${c.subject} — ${c.impactReason || "new server-side guard or optional extension on ported protocol"}.`,
         });
      }
   }

   let status = "SAFE";
   let canPullWithoutChanges = true;
   let summary =
      "OUI : git pull et recompilation d'amuled sont faisables sans évolution préalable d'amule-ec-ts.";

   if (blockers.length > 0) {
      status = "BLOCKING";
      canPullWithoutChanges = false;
      summary =
         `NON : ${blockers.length} changement(s) bloquant(s) imposent une mise à jour d'amule-ec-ts ` +
         `avant de recompiler amuled.`;
   } else if (caveats.length > 0) {
      status = "SAFE_WITH_CAVEATS";
      canPullWithoutChanges = true;
      summary =
         `OUI (avec ${caveats.length} point(s) de suivi non bloquant(s)) : git pull et recompilation d'amuled ` +
         `sont faisables sans évolution préalable d'amule-ec-ts.`;
   }

   return { status, canPullWithoutChanges, blockers, caveats, summary };
}

function wrapCheckbox(text, indent = 0, maxWidth = 132) {
   const prefix = " ".repeat(indent) + "- [ ] ";
   const contPrefix = " ".repeat(indent + 6);
   const words = text.split(/\s+/);
   const lines = [];
   let current = prefix;

   for (const word of words) {
      if (current === prefix) {
         current += word;
      } else if (current.length + 1 + word.length <= maxWidth) {
         current += ` ${word}`;
      } else {
         lines.push(current);
         current = contPrefix + word;
      }
   }
   if (current.trim()) lines.push(current);
   return lines.join("\n");
}

/**
 * Builds the Markdown section for TODO.md containing prioritized untracked tasks.
 */
function buildTodoSection(report) {
   const { meta, pullSafety, untracked } = report;
   const lines = [];
   lines.push(AUTO_SECTION_HEADING);
   lines.push("");
   lines.push(
      wrapParagraph(
         `Generated by \`scripts/amule-cpp-sync.mjs\` on ${meta.generatedDate} comparing C++ \`${meta.targetRef}\` ` +
            `(\`${meta.targetShort}\`) against \`amule-ec-ts\` v${meta.tsVersion} (\`${meta.tsShort}\`), ` +
            `baseline \`${meta.baselineShort ?? "none"}\` (${meta.baselineDate ?? "n/a"}, ${meta.commitsSinceBaseline} commits). ` +
            `Only items not already tracked elsewhere in \`TODO.md\` are listed below.`,
      ),
   );
   lines.push("");
   const verdictLabel = pullSafety.canPullWithoutChanges
      ? "**`git pull` / `amuled` rebuild safe without changes to `amule-ec-ts`: YES**"
      : "**`git pull` / `amuled` rebuild safe without changes to `amule-ec-ts`: NO (blocking changes detected)**";
   const verdictDetail = pullSafety.canPullWithoutChanges
      ? pullSafety.caveats.length > 0
         ? `(${pullSafety.caveats.length} non-blocking follow-up(s) listed below).`
         : "(no blocking or degraded protocol changes detected)."
      : `(${pullSafety.blockers.length} blocker(s) listed under Critical below).`;
   lines.push(wrapParagraph(`${verdictLabel} ${verdictDetail}`));
   lines.push("");

   let hasAny = false;

   // 1. Critical / Blocking tasks
   const blockingCommits = untracked.ecCommitsToReview.filter((c) => c.impact === "breaking");
   if (
      pullSafety.blockers.length > 0 ||
      untracked.valueMismatches.length > 0 ||
      blockingCommits.length > 0
   ) {
      hasAny = true;
      lines.push("### Blocking before pulling and rebuilding `amuled`");
      lines.push("");
      for (const m of untracked.valueMismatches) {
         lines.push(
            wrapCheckbox(
               `Fix enum value mismatch for \`${m.cppName}\` in \`${m.tsFile}\`: C++ has \`${formatHex(m.cppValue)}\`, TS has \`${formatHex(m.tsValue)}\`.`,
            ),
         );
      }
      for (const b of pullSafety.blockers) {
         if (b.kind === "value-mismatch") continue;
         lines.push(wrapCheckbox(b.reason));
      }
      lines.push("");
      lines.push("- **Priority**: Critical");
      lines.push("- **Effort**: High");
      lines.push("");
   }

   // 2. High-priority tasks: replaced/degraded behavior + live smoke test when ported paths changed
   const highCommits = untracked.ecCommitsToReview.filter((c) => c.impact === "degraded-compat");
   const guardCommits = untracked.ecCommitsToReview.filter((c) => c.impact === "guard-or-extension");
   const newTagsByCommit = new Set();
   for (const c of [...highCommits, ...guardCommits]) {
      for (const sym of c.unimplementedSymbols) newTagsByCommit.add(sym);
   }

   if (highCommits.length > 0 || guardCommits.length > 0) {
      hasAny = true;
      lines.push("### High-priority follow-ups (behavior changes & live verification)");
      lines.push("");
      for (const c of highCommits) {
         const newSyms =
            c.unimplementedSymbols.length > 0
               ? ` — add ${c.unimplementedSymbols.map((s) => `\`${s}\``).join(", ")}`
               : "";
         const portedSyms =
            c.implementedSymbols.length > 0
               ? ` (replaces/extends ${c.implementedSymbols.map((s) => `\`${s}\``).join(", ")})`
               : "";
         lines.push(
            wrapCheckbox(`\`${c.short}\` (${c.date}) ${c.subject}${newSyms}${portedSyms}.`),
         );
      }
      const smokeRefs = [...highCommits, ...guardCommits].map((c) => `\`${c.short}\``).join(", ");
      lines.push(
         wrapCheckbox(
            `Run a live smoke test against rebuilt \`amuled\` (\`${meta.targetShort}\`) covering SRP-6a/AEAD auth, ` +
               `file-list detail levels, categories, and preferences (${smokeRefs}).`,
         ),
      );
      lines.push("");
      lines.push("- **Priority**: High");
      lines.push("- **Effort**: Low");
      lines.push("");
   }

   // 3. Medium-priority tasks: server-side guards, optional extensions & request-only blind spots
   if (guardCommits.length > 0 || untracked.requestOnlyBlindSpots.length > 0) {
      hasAny = true;
      lines.push("### Medium-priority follow-ups (guards, optional extensions & blind spots)");
      lines.push("");
      for (const c of guardCommits) {
         const syms =
            c.implementedSymbols.length > 0
               ? ` — touches ${c.implementedSymbols.slice(0, 6).map((s) => `\`${s}\``).join(", ")}${c.implementedSymbols.length > 6 ? ", ..." : ""}`
               : "";
         lines.push(wrapCheckbox(`\`${c.short}\` (${c.date}) ${c.subject}${syms}.`));
      }
      if (untracked.requestOnlyBlindSpots.length > 0) {
         const byTsFile = new Map();
         for (const item of untracked.requestOnlyBlindSpots) {
            const key = item.files.join(", ");
            if (!byTsFile.has(key)) byTsFile.set(key, []);
            byTsFile.get(key).push(item);
         }
         for (const [tsFiles, items] of byTsFile) {
            const tagList = items.map((t) => `\`${t.name}\` (${formatHex(t.value)})`).join(", ");
            const cppFiles = [...new Set(items.flatMap((t) => t.serverEmitFiles))]
               .map((f) => `\`${f}\``)
               .join(", ");
            lines.push(
               wrapCheckbox(
                  `Decode reply-side tags in \`${tsFiles}\` currently written only in requests (${items.length}, ` +
                     `emitted by ${cppFiles}): ${tagList}.`,
               ),
            );
         }
      }
      lines.push("");
      lines.push("- **Priority**: Medium");
      lines.push("- **Effort**: Low");
      lines.push("");
   }

   // 4. Low-priority tasks: additive enum entries & pre-existing unused active tags
   const remainingMissingEnums = untracked.missingEnums.filter(
      (m) => !newTagsByCommit.has(m.cppName),
   );
   const lowCommits = untracked.ecCommitsToReview.filter(
      (c) => c.impact !== "breaking" && c.impact !== "degraded-compat" && c.impact !== "guard-or-extension",
   );

   if (remainingMissingEnums.length > 0) {
      hasAny = true;
      lines.push("### Low-priority follow-ups (additive protocol enum entries)");
      lines.push("");
      const bySection = new Map();
      for (const item of remainingMissingEnums) {
         if (!bySection.has(item.sectionName)) bySection.set(item.sectionName, []);
         bySection.get(item.sectionName).push(item);
      }
      for (const [sectionName, items] of bySection) {
         if (sectionName === "ECTagNames") {
            const byArea = groupByArea(items, (x) => x.cppName);
            for (const [area, areaItems] of byArea) {
               const formatted = areaItems
                  .map((t) => `\`${t.cppName}\` (${formatHex(t.value)})`)
                  .join(", ");
               lines.push(wrapCheckbox(`**${area}** (${areaItems.length}): ${formatted}.`));
            }
         } else {
            const formatted = items
               .map((t) => `\`${t.cppName}\` (${formatHex(t.value, 2)})`)
               .join(", ");
            lines.push(wrapCheckbox(`**${sectionName}** (${items.length}): ${formatted}.`));
         }
      }
      lines.push("");
      lines.push("- **Priority**: Low");
      lines.push("- **Effort**: Medium");
      lines.push("");
   }

   if (untracked.unusedActiveTags.length > 0) {
      hasAny = true;
      lines.push("### Low-priority follow-ups (declared tags active in C++ but unused in `amule-ec-ts`)");
      lines.push("");
      const byArea = groupByArea(untracked.unusedActiveTags, (x) => x.name);
      for (const [area, areaItems] of byArea) {
         const formatted = areaItems
            .map((t) => `\`${t.name}\` (${formatHex(t.value)})`)
            .join(", ");
         lines.push(wrapCheckbox(`**${area}** (${areaItems.length}): ${formatted}.`));
      }
      lines.push("");
      lines.push("- **Priority**: Low");
      lines.push("- **Effort**: Medium");
      lines.push("");
   }

   if (lowCommits.length > 0) {
      hasAny = true;
      lines.push("### Low-priority upstream additive commits since last sync");
      lines.push("");
      for (const c of lowCommits) {
         lines.push(wrapBullet(`\`${c.short}\` (${c.date}) ${c.subject}`));
      }
      lines.push("");
      lines.push("- **Priority**: Low");
      lines.push("- **Effort**: Low");
      lines.push("");
   }

   if (!hasAny) {
      lines.push("No untracked upstream C++ sync gaps detected.");
      lines.push("");
   }

   return lines.join("\n");
}

function updateTodoFile(tsRepo, sectionMarkdown) {
   const todoPath = join(tsRepo, "TODO.md");
   const original = readFileSync(todoPath, "utf8");
   const startIdx = original.indexOf(AUTO_SECTION_HEADING);

   let updated;
   if (startIdx !== -1) {
      const nextHeading = original.indexOf("\n## ", startIdx + AUTO_SECTION_HEADING.length);
      if (nextHeading !== -1) {
         updated =
            original.slice(0, startIdx) +
            sectionMarkdown +
            "\n" +
            original.slice(nextHeading + 1);
      } else {
         updated = original.slice(0, startIdx) + sectionMarkdown;
      }
   } else {
      const anchor = "## How to create a PR for a new release";
      const anchorIdx = original.indexOf(anchor);
      if (anchorIdx !== -1) {
         updated =
            original.slice(0, anchorIdx) +
            sectionMarkdown +
            "\n" +
            original.slice(anchorIdx);
      } else {
         updated = original.trimEnd() + "\n\n" + sectionMarkdown;
      }
   }

   // Normalize trailing newline
   updated = updated.replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";
   writeFileSync(todoPath, updated, "utf8");
   return todoPath;
}

function printTextReport(report) {
   const { meta, enumDiff, commitReview, audit, pullSafety, untracked } = report;

   console.log(`=== aMule C++ vs amule-ec-ts Sync Report (${meta.generatedDate}) ===`);
   console.log(`C++ repo   : ${meta.amuleRepo}`);
   console.log(`C++ ref    : ${meta.targetRef} (${meta.targetShort}, ${meta.targetDate})`);
   if (meta.amuleHeadShort !== meta.targetShort) {
      console.log(
         `C++ HEAD   : ${meta.amuleHeadShort} (${meta.headBehindTarget} commits behind ${meta.targetRef})`,
      );
   }
   console.log(
      `Baseline   : ${meta.baselineShort ?? "none"} (${meta.baselineDate ?? "n/a"}, ${meta.commitsSinceBaseline} commits in window)`,
   );
   console.log(`TS repo    : ${meta.tsRepo} (v${meta.tsVersion}, ${meta.tsShort})`);
   if (meta.fetchStatus) {
      console.log(`Git fetch  : ${meta.fetchStatus}`);
   }
   console.log("");

   console.log("## 1. Mechanical Enum Diff (ECCodes.abstract / ECTagTypes.abstract vs src/)");
   for (const sec of enumDiff) {
      const issues = [];
      if (sec.missingInTs.length > 0) issues.push(`${sec.missingInTs.length} missing in TS`);
      if (sec.valueMismatches.length > 0) issues.push(`${sec.valueMismatches.length} value mismatch(es)`);
      const nonLegacyExtra = sec.extraInTs.filter((e) => !e.legacyComment);
      if (nonLegacyExtra.length > 0) issues.push(`${nonLegacyExtra.length} extra in TS`);
      const status = issues.length === 0 ? "OK" : issues.join(", ");
      console.log(`- ${sec.sectionName} (${sec.tsFile}): C++=${sec.cppCount}, TS=${sec.tsCount} -> ${status}`);

      for (const m of sec.missingInTs) {
         const badge = m.addedSinceBaseline ? "[NEW since baseline]" : "[pre-existing]";
         const note = m.comment ? ` — ${m.comment}` : "";
         console.log(`    MISSING: ${m.cppName} (${formatHex(m.value)}) ${badge}${note}`);
      }
      for (const mm of sec.valueMismatches) {
         console.log(
            `    MISMATCH: ${mm.cppName} C++=${formatHex(mm.cppValue)} vs TS=${formatHex(mm.tsValue)}`,
         );
      }
      for (const ex of sec.extraInTs) {
         const tag = ex.legacyComment ? "legacy-retained" : "retired/extra";
         console.log(`    EXTRA (${tag}): ${ex.tsName} (${formatHex(ex.value)})`);
      }
   }
   console.log("");

   console.log(
      `## 2. EC-Relevant Commits Since Baseline (${commitReview.ecCommits.length} / ${commitReview.totalCommits} total)`,
   );
   const actionableCommits = commitReview.ecCommits.filter((c) => c.category !== "doc-or-comment-only");
   const docCommits = commitReview.ecCommits.filter((c) => c.category === "doc-or-comment-only");
   for (const c of actionableCommits) {
      console.log(`- [${c.impact} | ${c.category}] ${c.short} (${c.date}) ${c.subject}`);
      if (c.impactReason) {
         console.log(`    reason        : ${c.impactReason}`);
      }
      if (c.implementedSymbols.length > 0) {
         console.log(`    ported symbols: ${c.implementedSymbols.join(", ")}`);
      }
      if (c.unimplementedSymbols.length > 0) {
         console.log(`    unported/new  : ${c.unimplementedSymbols.join(", ")}`);
      }
   }
   if (docCommits.length > 0) {
      console.log(`- (${docCommits.length} doc/comment-only commit(s) omitted from actionable list)`);
   }
   console.log("");

   console.log("## 3. Systematic Tag & Opcode Audit");
   console.log(
      `- Unused TS tags: ${audit.unusedActiveTags.length} active in C++, ` +
         `${audit.unusedDeadTags.length} dead/commented-out in C++`,
   );
   console.log(`- Unused TS opcodes: ${audit.unusedActiveOpcodes.length} active in C++`);
   console.log(
      `- Request-only TS tags also emitted by C++ server (blind-spot candidates): ` +
         `${audit.requestOnlyBlindSpots.length}`,
   );
   for (const item of audit.requestOnlyBlindSpots) {
      console.log(
         `    BLIND-SPOT: ${item.name} (${formatHex(item.value)}) — TS write: ${item.files.join(", ")} | C++ emit: ${item.serverEmitFiles.join(", ")}`,
      );
   }
   console.log("");

   console.log("## 4. Untracked Gaps (Not Yet in TODO.md)");
   console.log(`- Missing enum entries not in TODO.md : ${untracked.missingEnums.length}`);
   console.log(`- Enum value mismatches               : ${untracked.valueMismatches.length}`);
   console.log(`- Unused active tags not in TODO.md   : ${untracked.unusedActiveTags.length}`);
   console.log(`- Request-only blind spots untracked  : ${untracked.requestOnlyBlindSpots.length}`);
   console.log(`- Actionable EC commits untracked     : ${untracked.ecCommitsToReview.length}`);
   console.log("");

   console.log("=== Verdict git pull (amuled) ===");
   console.log(pullSafety.summary);
   if (pullSafety.blockers.length > 0) {
      console.log("Bloquants :");
      for (const b of pullSafety.blockers) {
         console.log(`  - ${b.reason}`);
      }
   }
   if (pullSafety.caveats.length > 0) {
      console.log("Points de suivi non bloquants :");
      for (const c of pullSafety.caveats) {
         console.log(`  - ${c.reason}`);
      }
   }
}

function main() {
   const opts = parseArgs(process.argv.slice(2));

   let fetchStatus = "skipped (--no-fetch)";
   if (opts.fetch) {
      const fetched = git(opts.amuleRepo, ["fetch", "--quiet"], { allowFail: true });
      fetchStatus =
         fetched !== null
            ? "ok (origin updated)"
            : "offline/unavailable (using local remote-tracking refs)";
   }

   let targetRef = opts.ref;
   if (!targetRef) {
      const hasOriginMaster = git(opts.amuleRepo, ["rev-parse", "--verify", "origin/master"], {
         allowFail: true,
      });
      targetRef = hasOriginMaster ? "origin/master" : "HEAD";
   }

   const targetHash = git(opts.amuleRepo, ["rev-parse", targetRef]).trim();
   const targetShort = targetHash.slice(0, 9);
   const targetDate = git(opts.amuleRepo, ["show", "-s", "--format=%cs", targetHash]).trim();
   const amuleHeadHash = git(opts.amuleRepo, ["rev-parse", "HEAD"]).trim();
   const amuleHeadShort = amuleHeadHash.slice(0, 9);
   const headBehindTarget = Number(
      git(opts.amuleRepo, ["rev-list", "--count", `HEAD..${targetRef}`]).trim(),
   );

   const tsHeadHash = git(opts.tsRepo, ["rev-parse", "HEAD"]).trim();
   const tsShort = tsHeadHash.slice(0, 7);
   const pkg = JSON.parse(readFileSync(join(opts.tsRepo, "package.json"), "utf8"));

   let baseline = null;
   if (opts.since) {
      const verified = git(opts.amuleRepo, ["rev-parse", "--verify", `${opts.since}^{commit}`]).trim();
      const bDate = git(opts.amuleRepo, ["show", "-s", "--format=%cs", verified]).trim();
      baseline = { commit: verified, short: verified.slice(0, 9), date: bDate };
   } else {
      baseline = detectBaselineFromSyncDoc(opts.tsRepo, opts.amuleRepo);
   }

   // Pass 1: Mechanical enum diff
   const { results: enumDiff, allCppTags, allCppOpcodes, allTsTags, allTsOpcodes } = runEnumDiff(
      opts.amuleRepo,
      opts.tsRepo,
      targetRef,
      baseline?.commit ?? null,
   );

   // Pass 3a: TS usage classification
   const tsUsage = analyzeTsUsage(opts.tsRepo, allTsTags, allTsOpcodes);

   // Pass 2: Commit-by-commit review
   const commitReview = runCommitReview(
      opts.amuleRepo,
      baseline?.commit ?? null,
      targetRef,
      tsUsage,
   );

   // Pass 3b: C++ usage cross-reference
   const cppSites = analyzeCppUsage(opts.amuleRepo, targetRef);

   const unusedActiveTags = [];
   const unusedDeadTags = [];
   for (const t of tsUsage.unusedTags) {
      const site = cppSites.get(t.name);
      const isActiveInCpp = allCppTags.has(t.name) && site && site.totalHits > 0;
      if (isActiveInCpp) {
         unusedActiveTags.push({
            ...t,
            cppHits: site.totalHits,
            cppFiles: [...site.files].sort(),
         });
      } else {
         unusedDeadTags.push(t);
      }
   }

   const unusedActiveOpcodes = [];
   for (const op of tsUsage.unusedOpcodes) {
      const site = cppSites.get(op.name);
      if (allCppOpcodes.has(op.name) && site && site.totalHits > 0) {
         unusedActiveOpcodes.push({
            ...op,
            cppHits: site.totalHits,
            cppFiles: [...site.files].sort(),
         });
      }
   }

   const requestOnlyBlindSpots = [];
   for (const t of tsUsage.requestOnlyTags) {
      const site = cppSites.get(t.name);
      if (site && site.serverEmitHits > 0) {
         requestOnlyBlindSpots.push({
            ...t,
            serverEmitHits: site.serverEmitHits,
            serverEmitFiles: [...site.serverEmitFiles].sort(),
         });
      }
   }

   // Pass 4: Cross-check against TODO.md
   const knownSymbols = new Set([
      ...allCppTags.keys(),
      ...allTsTags.keys(),
      ...allCppOpcodes.keys(),
      ...allTsOpcodes.keys(),
   ]);
   const todoContent = readFileSync(join(opts.tsRepo, "TODO.md"), "utf8");
   const choicesContent = readFileSync(join(opts.tsRepo, "CHOICES.md"), "utf8");
   const tracked = parseTrackedItemsFromTodo(todoContent, knownSymbols);
   for (const m of choicesContent.matchAll(/\b(EC_(?:TAG|OP)_[A-Z0-9_]*[A-Z0-9])\b/g)) {
      if (knownSymbols.has(m[1])) {
         tracked.trackedSymbols.add(m[1]);
      }
   }

   const missingEnums = [];
   const valueMismatches = [];
   for (const sec of enumDiff) {
      for (const m of sec.missingInTs) {
         if (!tracked.trackedSymbols.has(m.cppName)) {
            missingEnums.push({ sectionName: sec.sectionName, tsFile: sec.tsFile, ...m });
         }
      }
      for (const mm of sec.valueMismatches) {
         valueMismatches.push({ sectionName: sec.sectionName, tsFile: sec.tsFile, ...mm });
      }
   }

   const untrackedUnusedActiveTags = unusedActiveTags.filter(
      (t) => !tracked.trackedSymbols.has(t.name),
   );
   const untrackedBlindSpots = requestOnlyBlindSpots.filter(
      (t) => !tracked.trackedSymbols.has(t.name),
   );
   const untrackedEcCommits = commitReview.ecCommits.filter((c) => {
      if (c.category === "doc-or-comment-only" || c.category === "client-side-ec") return false;
      if (tracked.trackedCommits.has(c.short)) return false;
      if (c.prs.some((pr) => tracked.trackedPrs.has(pr))) return false;
      return true;
   });

   const pullSafety = assessPullSafety(enumDiff, commitReview, tsUsage);

   const report = {
      meta: {
         generatedDate: new Date().toISOString().slice(0, 10),
         amuleRepo: opts.amuleRepo,
         tsRepo: opts.tsRepo,
         targetRef,
         targetHash,
         targetShort,
         targetDate,
         amuleHeadShort,
         headBehindTarget,
         baselineCommit: baseline?.commit ?? null,
         baselineShort: baseline?.short ?? null,
         baselineDate: baseline?.date ?? null,
         commitsSinceBaseline: commitReview.totalCommits,
         tsVersion: pkg.version,
         tsShort,
         fetchStatus,
      },
      pullSafety,
      enumDiff,
      commitReview,
      audit: {
         unusedActiveTags,
         unusedDeadTags,
         unusedActiveOpcodes,
         requestOnlyBlindSpots,
      },
      untracked: {
         missingEnums,
         valueMismatches,
         unusedActiveTags: untrackedUnusedActiveTags,
         requestOnlyBlindSpots: untrackedBlindSpots,
         ecCommitsToReview: untrackedEcCommits,
      },
   };

   if (opts.json) {
      console.log(JSON.stringify(report, null, 2));
   } else {
      printTextReport(report);
   }

   if (opts.updateTodo) {
      const sectionMd = buildTodoSection(report);
      const updatedPath = updateTodoFile(opts.tsRepo, sectionMd);
      if (!opts.json) {
         console.log(`\nUpdated ${updatedPath}`);
      }
   }
}

main();
