import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as ec from "../src/index.js";
import { createFakeConnection, expectRejection } from "./testUtils.js";

describe("Preferences.getMessageFilter", () => {
   it("requests EC_PREFS_MESSAGEFILTER and parses presence-encoded booleans plus strings", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_SET_PREFERENCES);
      reply.add(
         new ec.ECCustomTag(ec.ECTagNames.EC_TAG_PREFS_MESSAGEFILTER, new Uint8Array(), [
            new ec.ECCustomTag(ec.ECTagNames.EC_TAG_MSGFILTER_ENABLED, new Uint8Array()),
            new ec.ECCustomTag(ec.ECTagNames.EC_TAG_MSGFILTER_BY_KEYWORD, new Uint8Array()),
            new ec.ECStringTag(ec.ECTagNames.EC_TAG_MSGFILTER_KEYWORDS, "spam,ad"),
            new ec.ECStringTag(ec.ECTagNames.EC_TAG_MSGFILTER_COMMENT_KEYWORDS, ""),
         ]),
      );
      fake.queueReply(reply);

      const prefs = await preferences.getMessageFilter();

      assert.equal(fake.sent[0]?.opcode, ec.ECOpcode.EC_OP_GET_PREFERENCES);
      const selectTag = fake.sent[0]?.find(ec.ECTagNames.EC_TAG_SELECT_PREFS);
      assert.equal(selectTag?.intValue, BigInt(ec.ECPreferencesSelection.MESSAGEFILTER));
      assert.deepEqual(prefs, {
         enabled: true,
         filterAll: false,
         friendsOnly: false,
         secureOnly: false,
         byKeyword: true,
         keywords: "spam,ad",
         showInLog: false,
         filterComments: false,
         commentKeywords: "",
      });
   });

   it("throws a generic error on any unexpected opcode", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));

      await expectRejection(preferences.getMessageFilter(), /EC_OP_SET_PREFERENCES/);
   });

   it("throws when the daemon reply omits the section", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_SET_PREFERENCES));

      await expectRejection(preferences.getMessageFilter(), /MESSAGEFILTER/);
   });
});

describe("Preferences.setMessageFilter", () => {
   it("sends EC_DETAIL_UPDATE and presence-encodes true booleans only", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));

      await preferences.setMessageFilter({
         enabled: true,
         filterAll: false,
         friendsOnly: true,
         secureOnly: false,
         byKeyword: false,
         keywords: "kw",
         showInLog: false,
         filterComments: false,
         commentKeywords: "ck",
      });

      const sent = fake.sent[0];
      assert.equal(sent?.opcode, ec.ECOpcode.EC_OP_SET_PREFERENCES);
      const detailTag = sent?.find(ec.ECTagNames.EC_TAG_DETAIL_LEVEL);
      assert.equal(detailTag?.intValue, BigInt(ec.ECDetailLevel.EC_DETAIL_UPDATE));
      const section = sent?.find(ec.ECTagNames.EC_TAG_PREFS_MESSAGEFILTER);

      assert.notEqual(section?.findChild(ec.ECTagNames.EC_TAG_MSGFILTER_ENABLED), undefined);

      assert.notEqual(section?.findChild(ec.ECTagNames.EC_TAG_MSGFILTER_FRIENDS), undefined);

      assert.equal(section?.findChild(ec.ECTagNames.EC_TAG_MSGFILTER_ALL), undefined);
      assert.equal(section?.childString(ec.ECTagNames.EC_TAG_MSGFILTER_KEYWORDS), "kw");
      assert.equal(section?.childString(ec.ECTagNames.EC_TAG_MSGFILTER_COMMENT_KEYWORDS), "ck");
   });

   it("throws a generic error on any unexpected opcode", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));

      await expectRejection(
         preferences.setMessageFilter({
            enabled: false,
            filterAll: false,
            friendsOnly: false,
            secureOnly: false,
            byKeyword: false,
            keywords: "",
            showInLog: false,
            filterComments: false,
            commentKeywords: "",
         }),
         /EC_OP_NOOP/,
      );
   });
});

function connectionsPrefsFixture(): ec.ConnectionsPrefs {
   return {
      maxGraphUploadRate: 100,
      maxGraphDownloadRate: 200,
      maxUpload: 50,
      maxDownload: 500,
      slotAllocation: 10,
      tcpPort: 4662,
      udpPort: 4672,
      udpDisabled: false,
      maxSourcesPerFile: 300,
      maxConnections: 500,
      autoConnect: true,
      reconnect: false,
      networkEd2k: true,
      networkKademlia: true,
      bindAddress: "",
      bindInterface: "",
      proxy: {
         enabled: false,
         type: ec.ECProxyType.NONE,
         host: "",
         port: 0,
         enablePassword: false,
         userName: "",
         password: "",
      },
      upnpEnabled: true,
      upnpTcpPort: 43_690,
   };
}

describe("Preferences.getConnections", () => {
   it("requests EC_PREFS_CONNECTIONS and parses both boolean encodings correctly", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_SET_PREFERENCES);
      reply.add(
         new ec.ECCustomTag(ec.ECTagNames.EC_TAG_PREFS_CONNECTIONS, new Uint8Array(), [
            new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_CONN_UL_CAP, 100),
            new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_CONN_DL_CAP, 200),
            new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_CONN_MAX_UL, 50),
            new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_CONN_MAX_DL, 500),
            new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_CONN_SLOT_ALLOCATION, 10),
            new ec.ECUInt16Tag(ec.ECTagNames.EC_TAG_CONN_TCP_PORT, 4662),
            new ec.ECUInt16Tag(ec.ECTagNames.EC_TAG_CONN_UDP_PORT, 4672),
            // EC_TAG_CONN_UDP_DISABLE omitted: presence-encoded, false here
            new ec.ECUInt16Tag(ec.ECTagNames.EC_TAG_CONN_MAX_FILE_SOURCES, 300),
            new ec.ECUInt16Tag(ec.ECTagNames.EC_TAG_CONN_MAX_CONN, 500),
            new ec.ECCustomTag(ec.ECTagNames.EC_TAG_CONN_AUTOCONNECT, new Uint8Array()),
            // EC_TAG_CONN_RECONNECT omitted: presence-encoded, false here
            new ec.ECCustomTag(ec.ECTagNames.EC_TAG_NETWORK_ED2K, new Uint8Array()),
            new ec.ECCustomTag(ec.ECTagNames.EC_TAG_NETWORK_KADEMLIA, new Uint8Array()),
            new ec.ECStringTag(ec.ECTagNames.EC_TAG_CONN_BIND_ADDRESS, ""),
            new ec.ECStringTag(ec.ECTagNames.EC_TAG_CONN_BIND_INTERFACE, ""),
            new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_PROXY_ENABLE, 0),
            new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_PROXY_TYPE, ec.ECProxyType.NONE),
            new ec.ECStringTag(ec.ECTagNames.EC_TAG_PROXY_HOST, ""),
            new ec.ECUInt16Tag(ec.ECTagNames.EC_TAG_PROXY_PORT, 0),
            new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_PROXY_AUTH, 0),
            new ec.ECStringTag(ec.ECTagNames.EC_TAG_PROXY_USER, ""),
            new ec.ECStringTag(ec.ECTagNames.EC_TAG_PROXY_PASSWORD, ""),
            // upnpEnabled is explicit int-valued, not presence-encoded - true here
            new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_CONN_UPNP_ENABLED, 1),
            new ec.ECUInt16Tag(ec.ECTagNames.EC_TAG_CONN_UPNP_TCP_PORT, 43_690),
         ]),
      );
      fake.queueReply(reply);

      const prefs = await preferences.getConnections();

      const selectTag = fake.sent[0]?.find(ec.ECTagNames.EC_TAG_SELECT_PREFS);
      assert.equal(selectTag?.intValue, BigInt(ec.ECPreferencesSelection.CONNECTIONS));
      assert.deepEqual(prefs, connectionsPrefsFixture());
   });

   it("throws a generic error on any unexpected opcode", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));

      await expectRejection(preferences.getConnections(), /EC_OP_SET_PREFERENCES/);
   });
});

describe("Preferences.setConnections", () => {
   it("presence-encodes AUTOCONNECT/RECONNECT/etc, but sends PROXY_ENABLE/PROXY_AUTH/UPNP_ENABLED as explicit ints", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));

      await preferences.setConnections(connectionsPrefsFixture());

      const sent = fake.sent[0];
      assert.equal(sent?.opcode, ec.ECOpcode.EC_OP_SET_PREFERENCES);
      const section = sent?.find(ec.ECTagNames.EC_TAG_PREFS_CONNECTIONS);

      assert.notEqual(section?.findChild(ec.ECTagNames.EC_TAG_CONN_AUTOCONNECT), undefined);

      assert.equal(section?.findChild(ec.ECTagNames.EC_TAG_CONN_RECONNECT), undefined);
      assert.equal(section?.childInt(ec.ECTagNames.EC_TAG_PROXY_ENABLE), 0n);
      assert.equal(section?.childInt(ec.ECTagNames.EC_TAG_CONN_UPNP_ENABLED), 1n);
      assert.equal(section?.childInt(ec.ECTagNames.EC_TAG_PROXY_TYPE), BigInt(ec.ECProxyType.NONE));
   });

   it("throws a generic error on any unexpected opcode", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));

      await expectRejection(preferences.setConnections(connectionsPrefsFixture()), /EC_OP_NOOP/);
   });
});

function filesPrefsFixture(): ec.FilesPrefs {
   return {
      ichEnabled: true,
      aichTrust: false,
      newFilesPaused: false,
      newAutoDownloadPriority: true,
      previewPrio: false,
      endgame: true,
      newAutoUploadPriority: false,
      startNextFilePaused: true,
      resumeSameCategory: false,
      saveSources: true,
      allocFullFileSize: false,
      mmapSupported: true,
      mmapEnabled: true,
      checkFreeSpace: true,
      minFreeDiskSpaceMb: 500,
      createFilesNormal: false,
      mediaMetadataEnabled: true,
      mediaMetadataFfprobePath: "/usr/bin/ffprobe",
      startNextFileAlpha: false,
   };
}

describe("Preferences.getFiles", () => {
   it("requests EC_PREFS_FILES and parses presence-encoded booleans plus MIN_FREE_SPACE/FFPROBE_PATH", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_SET_PREFERENCES);
      reply.add(
         new ec.ECCustomTag(ec.ECTagNames.EC_TAG_PREFS_FILES, new Uint8Array(), [
            new ec.ECCustomTag(ec.ECTagNames.EC_TAG_FILES_ICH_ENABLED, new Uint8Array()),
            new ec.ECCustomTag(ec.ECTagNames.EC_TAG_FILES_NEW_AUTO_DL_PRIO, new Uint8Array()),
            new ec.ECCustomTag(ec.ECTagNames.EC_TAG_FILES_ENDGAME, new Uint8Array()),
            new ec.ECCustomTag(ec.ECTagNames.EC_TAG_FILES_START_NEXT_PAUSED, new Uint8Array()),
            new ec.ECCustomTag(ec.ECTagNames.EC_TAG_FILES_SAVE_SOURCES, new Uint8Array()),
            new ec.ECCustomTag(ec.ECTagNames.EC_TAG_FILES_MMAP_SUPPORTED, new Uint8Array()),
            new ec.ECCustomTag(ec.ECTagNames.EC_TAG_FILES_MMAP_ENABLED, new Uint8Array()),
            new ec.ECCustomTag(ec.ECTagNames.EC_TAG_FILES_CHECK_FREE_SPACE, new Uint8Array()),
            new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_FILES_MIN_FREE_SPACE, 500),
            new ec.ECCustomTag(ec.ECTagNames.EC_TAG_FILES_MEDIA_METADATA_ENABLED, new Uint8Array()),
            new ec.ECStringTag(ec.ECTagNames.EC_TAG_FILES_MEDIA_FFPROBE_PATH, "/usr/bin/ffprobe"),
         ]),
      );
      fake.queueReply(reply);

      const prefs = await preferences.getFiles();

      const selectTag = fake.sent[0]?.find(ec.ECTagNames.EC_TAG_SELECT_PREFS);
      assert.equal(selectTag?.intValue, BigInt(ec.ECPreferencesSelection.FILES));
      assert.deepEqual(prefs, filesPrefsFixture());
   });

   it("throws a generic error on any unexpected opcode", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));

      await expectRejection(preferences.getFiles(), /EC_OP_SET_PREFERENCES/);
   });
});

describe("Preferences.setFiles", () => {
   it("presence-encodes booleans and sends MIN_FREE_SPACE/FFPROBE_PATH as plain value tags", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));

      await preferences.setFiles(filesPrefsFixture());

      const sent = fake.sent[0];
      assert.equal(sent?.opcode, ec.ECOpcode.EC_OP_SET_PREFERENCES);
      const section = sent?.find(ec.ECTagNames.EC_TAG_PREFS_FILES);

      assert.notEqual(section?.findChild(ec.ECTagNames.EC_TAG_FILES_ICH_ENABLED), undefined);

      assert.equal(section?.findChild(ec.ECTagNames.EC_TAG_FILES_AICH_TRUST), undefined);
      // FILES_MMAP_SUPPORTED is GET-only informational - never sent back.

      assert.equal(section?.findChild(ec.ECTagNames.EC_TAG_FILES_MMAP_SUPPORTED), undefined);
      assert.equal(section?.childInt(ec.ECTagNames.EC_TAG_FILES_MIN_FREE_SPACE), 500n);
      assert.equal(section?.childString(ec.ECTagNames.EC_TAG_FILES_MEDIA_FFPROBE_PATH), "/usr/bin/ffprobe");
   });

   it("throws a generic error on any unexpected opcode", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));

      await expectRejection(preferences.setFiles(filesPrefsFixture()), /EC_OP_NOOP/);
   });
});

function directoriesPrefsFixture(): ec.DirectoriesPrefs {
   return {
      incomingDir: "/downloads/incoming",
      tempDir: "/downloads/temp",
      sharedDirs: ["/media/movies", "/media/music"],
      shareHiddenFiles: false,
      autoRescanSharedDirs: true,
      followSymlinksInShares: false,
      excludeSharePatterns: "*.tmp;*.part",
      excludeSharePatternsUseRegex: false,
   };
}

describe("Preferences.getDirectories", () => {
   it("requests EC_PREFS_DIRECTORIES and parses the shared-dirs list plus the explicit-int EXCLUDE_REGEX flag", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_SET_PREFERENCES);
      reply.add(
         new ec.ECCustomTag(ec.ECTagNames.EC_TAG_PREFS_DIRECTORIES, new Uint8Array(), [
            new ec.ECStringTag(ec.ECTagNames.EC_TAG_DIRECTORIES_INCOMING, "/downloads/incoming"),
            new ec.ECStringTag(ec.ECTagNames.EC_TAG_DIRECTORIES_TEMP, "/downloads/temp"),
            new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_DIRECTORIES_SHARED, 2, [
               new ec.ECStringTag(ec.ECTagNames.EC_TAG_STRING, "/media/movies"),
               new ec.ECStringTag(ec.ECTagNames.EC_TAG_STRING, "/media/music"),
            ]),
            new ec.ECCustomTag(ec.ECTagNames.EC_TAG_DIRECTORIES_AUTO_RESCAN, new Uint8Array()),
            new ec.ECStringTag(ec.ECTagNames.EC_TAG_DIRECTORIES_EXCLUDE_PATTERNS, "*.tmp;*.part"),
            new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_DIRECTORIES_EXCLUDE_REGEX, 0),
         ]),
      );
      fake.queueReply(reply);

      const prefs = await preferences.getDirectories();

      const selectTag = fake.sent[0]?.find(ec.ECTagNames.EC_TAG_SELECT_PREFS);
      assert.equal(selectTag?.intValue, BigInt(ec.ECPreferencesSelection.DIRECTORIES));
      assert.deepEqual(prefs, directoriesPrefsFixture());
   });

   it("throws a generic error on any unexpected opcode", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));

      await expectRejection(preferences.getDirectories(), /EC_OP_SET_PREFERENCES/);
   });
});

describe("Preferences.setDirectories", () => {
   it("sends the shared-dirs list as EC_TAG_STRING children and EXCLUDE_REGEX as an explicit int", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));

      await preferences.setDirectories(directoriesPrefsFixture());

      const sent = fake.sent[0];
      assert.equal(sent?.opcode, ec.ECOpcode.EC_OP_SET_PREFERENCES);
      const section = sent?.find(ec.ECTagNames.EC_TAG_PREFS_DIRECTORIES);
      const sharedTag = section?.findChild(ec.ECTagNames.EC_TAG_DIRECTORIES_SHARED);
      assert.equal(sharedTag?.intValue, 2n);
      assert.deepEqual(
         sharedTag?.children.map((child) => (child instanceof ec.ECStringTag ? child.value : undefined)),
         ["/media/movies", "/media/music"],
      );
      assert.equal(section?.childInt(ec.ECTagNames.EC_TAG_DIRECTORIES_EXCLUDE_REGEX), 0n);
   });

   it("throws a generic error on any unexpected opcode", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));

      await expectRejection(preferences.setDirectories(directoriesPrefsFixture()), /EC_OP_NOOP/);
   });
});

function securityPrefsFixture(): ec.SecurityPrefs {
   return {
      canSeeShares: ec.ECVisibleShareAccess.FRIENDS,
      ipFilterClients: true,
      ipFilterServers: true,
      ipFilterAutoUpdate: false,
      ipFilterUpdateUrl: "http://example.com/ipfilter.dat",
      ipFilterLevel: 127,
      filterLanIps: false,
      secureIdentEnabled: true,
      obfuscationSupported: true,
      obfuscationRequested: false,
      obfuscationRequired: false,
      ipFilterParanoid: false,
      ipFilterSystem: false,
      kadNodeProtection: true,
   };
}

describe("Preferences.getSecurity", () => {
   it("requests EC_PREFS_SECURITY and parses the explicit-int CAN_SEE_SHARES plus presence-encoded booleans", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_SET_PREFERENCES);
      reply.add(
         new ec.ECCustomTag(ec.ECTagNames.EC_TAG_PREFS_SECURITY, new Uint8Array(), [
            new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_SECURITY_CAN_SEE_SHARES, ec.ECVisibleShareAccess.FRIENDS),
            new ec.ECCustomTag(ec.ECTagNames.EC_TAG_IPFILTER_CLIENTS, new Uint8Array()),
            new ec.ECCustomTag(ec.ECTagNames.EC_TAG_IPFILTER_SERVERS, new Uint8Array()),
            new ec.ECStringTag(ec.ECTagNames.EC_TAG_IPFILTER_UPDATE_URL, "http://example.com/ipfilter.dat"),
            new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_IPFILTER_LEVEL, 127),
            new ec.ECCustomTag(ec.ECTagNames.EC_TAG_SECURITY_USE_SECIDENT, new Uint8Array()),
            new ec.ECCustomTag(ec.ECTagNames.EC_TAG_SECURITY_OBFUSCATION_SUPPORTED, new Uint8Array()),
            new ec.ECCustomTag(ec.ECTagNames.EC_TAG_SECURITY_KAD_NODE_PROTECTION, new Uint8Array()),
         ]),
      );
      fake.queueReply(reply);

      const prefs = await preferences.getSecurity();

      const selectTag = fake.sent[0]?.find(ec.ECTagNames.EC_TAG_SELECT_PREFS);
      assert.equal(selectTag?.intValue, BigInt(ec.ECPreferencesSelection.SECURITY));
      assert.deepEqual(prefs, securityPrefsFixture());
   });

   it("throws a generic error on any unexpected opcode", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));

      await expectRejection(preferences.getSecurity(), /EC_OP_SET_PREFERENCES/);
   });
});

describe("Preferences.setSecurity", () => {
   it("sends CAN_SEE_SHARES as an explicit uint8 and presence-encodes the rest", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));

      await preferences.setSecurity(securityPrefsFixture());

      const section = fake.sent[0]?.find(ec.ECTagNames.EC_TAG_PREFS_SECURITY);
      assert.equal(section?.childInt(ec.ECTagNames.EC_TAG_SECURITY_CAN_SEE_SHARES), BigInt(ec.ECVisibleShareAccess.FRIENDS));

      assert.notEqual(section?.findChild(ec.ECTagNames.EC_TAG_IPFILTER_CLIENTS), undefined);

      assert.equal(section?.findChild(ec.ECTagNames.EC_TAG_IPFILTER_PARANOID), undefined);
      assert.notEqual(section?.findChild(ec.ECTagNames.EC_TAG_SECURITY_KAD_NODE_PROTECTION), undefined);
   });

   it("omits EC_TAG_SECURITY_KAD_NODE_PROTECTION when kadNodeProtection is false or omitted (#2987)", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));

      const withoutKad: ec.SecurityPrefs = { ...securityPrefsFixture() };
      delete withoutKad.kadNodeProtection;
      await preferences.setSecurity({ ...securityPrefsFixture(), kadNodeProtection: false });
      await preferences.setSecurity(withoutKad);

      assert.equal(
         fake.sent[0]?.find(ec.ECTagNames.EC_TAG_PREFS_SECURITY)?.findChild(ec.ECTagNames.EC_TAG_SECURITY_KAD_NODE_PROTECTION),
         undefined,
      );
      assert.equal(
         fake.sent[1]?.find(ec.ECTagNames.EC_TAG_PREFS_SECURITY)?.findChild(ec.ECTagNames.EC_TAG_SECURITY_KAD_NODE_PROTECTION),
         undefined,
      );
   });

   it("throws a generic error on any unexpected opcode", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));

      await expectRejection(preferences.setSecurity(securityPrefsFixture()), /EC_OP_NOOP/);
   });
});

function onlineSigPrefsFixture(): ec.OnlineSigPrefs {
   return {
      enabled: true,
      directory: "/home/user/.aMule/OnlineSig",
      updateIntervalSeconds: 5,
   };
}

describe("Preferences.getOnlineSig", () => {
   it("requests EC_PREFS_ONLINESIG and parses the presence-encoded ENABLED flag plus DIRECTORY/UPDATE", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_SET_PREFERENCES);
      reply.add(
         new ec.ECCustomTag(ec.ECTagNames.EC_TAG_PREFS_ONLINESIG, new Uint8Array(), [
            new ec.ECCustomTag(ec.ECTagNames.EC_TAG_ONLINESIG_ENABLED, new Uint8Array()),
            new ec.ECStringTag(ec.ECTagNames.EC_TAG_ONLINESIG_DIRECTORY, "/home/user/.aMule/OnlineSig"),
            new ec.ECUInt16Tag(ec.ECTagNames.EC_TAG_ONLINESIG_UPDATE, 5),
         ]),
      );
      fake.queueReply(reply);

      const prefs = await preferences.getOnlineSig();

      const selectTag = fake.sent[0]?.find(ec.ECTagNames.EC_TAG_SELECT_PREFS);
      assert.equal(selectTag?.intValue, BigInt(ec.ECPreferencesSelection.ONLINESIG));
      assert.deepEqual(prefs, onlineSigPrefsFixture());
   });

   it("throws a generic error on any unexpected opcode", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));

      await expectRejection(preferences.getOnlineSig(), /EC_OP_SET_PREFERENCES/);
   });
});

describe("Preferences.setOnlineSig", () => {
   it("presence-encodes ENABLED and sends DIRECTORY/UPDATE as plain value tags", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));

      await preferences.setOnlineSig(onlineSigPrefsFixture());

      const section = fake.sent[0]?.find(ec.ECTagNames.EC_TAG_PREFS_ONLINESIG);

      assert.notEqual(section?.findChild(ec.ECTagNames.EC_TAG_ONLINESIG_ENABLED), undefined);
      assert.equal(section?.childString(ec.ECTagNames.EC_TAG_ONLINESIG_DIRECTORY), "/home/user/.aMule/OnlineSig");
      assert.equal(section?.childInt(ec.ECTagNames.EC_TAG_ONLINESIG_UPDATE), 5n);
   });

   it("throws a generic error on any unexpected opcode", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));

      await expectRejection(preferences.setOnlineSig(onlineSigPrefsFixture()), /EC_OP_NOOP/);
   });
});

function serversPrefsFixture(): ec.ServersPrefs {
   return {
      removeDeadServers: true,
      deadServerRetries: 3,
      autoUpdateServerList: true,
      addServersFromServer: false,
      addServersFromClient: false,
      useScoreSystem: true,
      smartIdCheck: true,
      safeServerConnect: true,
      autoConnectStaticOnly: false,
      manualHighPriority: false,
      updateUrl: "http://example.com/server.met",
   };
}

describe("Preferences.getServers (preferences section)", () => {
   it("requests EC_PREFS_SERVERS and parses presence-encoded booleans plus RETRIES/UPDATE_URL", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_SET_PREFERENCES);
      reply.add(
         new ec.ECCustomTag(ec.ECTagNames.EC_TAG_PREFS_SERVERS, new Uint8Array(), [
            new ec.ECCustomTag(ec.ECTagNames.EC_TAG_SERVERS_REMOVE_DEAD, new Uint8Array()),
            new ec.ECUInt16Tag(ec.ECTagNames.EC_TAG_SERVERS_DEAD_SERVER_RETRIES, 3),
            new ec.ECCustomTag(ec.ECTagNames.EC_TAG_SERVERS_AUTO_UPDATE, new Uint8Array()),
            new ec.ECCustomTag(ec.ECTagNames.EC_TAG_SERVERS_USE_SCORE_SYSTEM, new Uint8Array()),
            new ec.ECCustomTag(ec.ECTagNames.EC_TAG_SERVERS_SMART_ID_CHECK, new Uint8Array()),
            new ec.ECCustomTag(ec.ECTagNames.EC_TAG_SERVERS_SAFE_SERVER_CONNECT, new Uint8Array()),
            new ec.ECStringTag(ec.ECTagNames.EC_TAG_SERVERS_UPDATE_URL, "http://example.com/server.met"),
         ]),
      );
      fake.queueReply(reply);

      const prefs = await preferences.getServers();

      const selectTag = fake.sent[0]?.find(ec.ECTagNames.EC_TAG_SELECT_PREFS);
      assert.equal(selectTag?.intValue, BigInt(ec.ECPreferencesSelection.SERVERS));
      assert.deepEqual(prefs, serversPrefsFixture());
   });

   it("throws a generic error on any unexpected opcode", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));

      await expectRejection(preferences.getServers(), /EC_OP_SET_PREFERENCES/);
   });
});

describe("Preferences.setServers (preferences section)", () => {
   it("presence-encodes booleans and sends RETRIES/UPDATE_URL as plain value tags", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));

      await preferences.setServers(serversPrefsFixture());

      const section = fake.sent[0]?.find(ec.ECTagNames.EC_TAG_PREFS_SERVERS);

      assert.notEqual(section?.findChild(ec.ECTagNames.EC_TAG_SERVERS_REMOVE_DEAD), undefined);

      assert.equal(section?.findChild(ec.ECTagNames.EC_TAG_SERVERS_MANUAL_HIGH_PRIO), undefined);
      assert.equal(section?.childInt(ec.ECTagNames.EC_TAG_SERVERS_DEAD_SERVER_RETRIES), 3n);
   });

   it("throws a generic error on any unexpected opcode", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));

      await expectRejection(preferences.setServers(serversPrefsFixture()), /EC_OP_NOOP/);
   });
});

describe("Preferences.getKademlia", () => {
   it("requests EC_PREFS_KADEMLIA and parses the single URL", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_SET_PREFERENCES);
      reply.add(
         new ec.ECCustomTag(ec.ECTagNames.EC_TAG_PREFS_KADEMLIA, new Uint8Array(), [
            new ec.ECStringTag(ec.ECTagNames.EC_TAG_KADEMLIA_UPDATE_URL, "http://example.com/nodes.dat"),
         ]),
      );
      fake.queueReply(reply);

      const prefs = await preferences.getKademlia();

      const selectTag = fake.sent[0]?.find(ec.ECTagNames.EC_TAG_SELECT_PREFS);
      assert.equal(selectTag?.intValue, BigInt(ec.ECPreferencesSelection.KADEMLIA));
      assert.deepEqual(prefs, {
         nodesUpdateUrl: "http://example.com/nodes.dat",
      });
   });

   it("throws a generic error on any unexpected opcode", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));

      await expectRejection(preferences.getKademlia(), /EC_OP_SET_PREFERENCES/);
   });
});

describe("Preferences.setKademlia", () => {
   it("sends the URL as EC_TAG_KADEMLIA_UPDATE_URL", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));

      await preferences.setKademlia({
         nodesUpdateUrl: "http://example.com/nodes.dat",
      });

      const section = fake.sent[0]?.find(ec.ECTagNames.EC_TAG_PREFS_KADEMLIA);
      assert.equal(section?.childString(ec.ECTagNames.EC_TAG_KADEMLIA_UPDATE_URL), "http://example.com/nodes.dat");
   });

   it("throws a generic error on any unexpected opcode", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));

      await expectRejection(preferences.setKademlia({ nodesUpdateUrl: "" }), /EC_OP_NOOP/);
   });
});

const USER_HASH_HEX = "0123456789abcdef0123456789abcdef";

function generalPrefsFixture(): ec.GeneralPrefs {
   return {
      userNick: "aMuleUser",
      userHash: USER_HASH_HEX,
      userHost: "myhost.example.com",
      checkNewVersion: true,
      versionCheckAvailable: true,
      upnpAvailable: false,
   };
}

describe("Preferences.getGeneral", () => {
   it("requests EC_PREFS_GENERAL and decodes the hash-typed EC_TAG_USER_HASH", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_SET_PREFERENCES);
      reply.add(
         new ec.ECCustomTag(ec.ECTagNames.EC_TAG_PREFS_GENERAL, new Uint8Array(), [
            new ec.ECStringTag(ec.ECTagNames.EC_TAG_USER_NICK, "aMuleUser"),
            new ec.ECHash16Tag(ec.ECTagNames.EC_TAG_USER_HASH, new Uint8Array(Buffer.from(USER_HASH_HEX, "hex"))),
            new ec.ECStringTag(ec.ECTagNames.EC_TAG_USER_HOST, "myhost.example.com"),
            new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_GENERAL_CHECK_NEW_VERSION, 1),
            new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_GENERAL_VERSION_CHECK_AVAILABLE, 1),
            new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_GENERAL_UPNP_AVAILABLE, 0),
         ]),
      );
      fake.queueReply(reply);

      const prefs = await preferences.getGeneral();

      const selectTag = fake.sent[0]?.find(ec.ECTagNames.EC_TAG_SELECT_PREFS);
      assert.equal(selectTag?.intValue, BigInt(ec.ECPreferencesSelection.GENERAL));
      assert.deepEqual(prefs, generalPrefsFixture());
   });

   it("throws a generic error on any unexpected opcode", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));

      await expectRejection(preferences.getGeneral(), /EC_OP_SET_PREFERENCES/);
   });
});

describe("Preferences.setGeneral", () => {
   it("sends the hash back as EC_TAG_USER_HASH and never sends the read-only capability signals", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));

      await preferences.setGeneral(generalPrefsFixture());

      const section = fake.sent[0]?.find(ec.ECTagNames.EC_TAG_PREFS_GENERAL);
      assert.equal(section?.childString(ec.ECTagNames.EC_TAG_USER_NICK), "aMuleUser");
      const hashTag = section?.findChild(ec.ECTagNames.EC_TAG_USER_HASH);
      assert.equal(hashTag instanceof ec.ECHash16Tag ? Buffer.from(hashTag.value).toString("hex") : undefined, USER_HASH_HEX);

      assert.equal(section?.findChild(ec.ECTagNames.EC_TAG_GENERAL_VERSION_CHECK_AVAILABLE), undefined);

      assert.equal(section?.findChild(ec.ECTagNames.EC_TAG_GENERAL_UPNP_AVAILABLE), undefined);
   });

   it("throws a generic error on any unexpected opcode", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));

      await expectRejection(preferences.setGeneral(generalPrefsFixture()), /EC_OP_NOOP/);
   });
});

const WEBSERVER_HASH_HEX = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const AMULEAPI_GUEST_HASH_HEX = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

function remoteControlsPrefsFixture(): ec.RemoteControlsPrefs {
   return {
      webserverPort: 4711,
      webserverAutorun: true,
      webserverPasswordHash: WEBSERVER_HASH_HEX,
      webserverGuest: { enabled: false, passwordHash: undefined },
      webserverUseGzip: true,
      webserverRefreshSeconds: 20,
      webserverTemplate: "default",
      amuleApiPort: 4712,
      amuleApiAutorun: true,
      amuleApiBindAddress: "127.0.0.1",
      amuleApiAdmin: { enabled: true, passwordHash: undefined },
      amuleApiGuest: { enabled: true, passwordHash: AMULEAPI_GUEST_HASH_HEX },
   };
}

describe("Preferences.getRemoteControls", () => {
   it("requests EC_PREFS_REMOTECONTROLS and decodes the 3 differently-nested password hashes", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_SET_PREFERENCES);
      reply.add(
         new ec.ECCustomTag(ec.ECTagNames.EC_TAG_PREFS_REMOTECTRL, new Uint8Array(), [
            new ec.ECUInt16Tag(ec.ECTagNames.EC_TAG_WEBSERVER_PORT, 4711),
            new ec.ECCustomTag(ec.ECTagNames.EC_TAG_WEBSERVER_AUTORUN, new Uint8Array()),
            new ec.ECHash16Tag(ec.ECTagNames.EC_TAG_PASSWD_HASH, new Uint8Array(Buffer.from(WEBSERVER_HASH_HEX, "hex"))),
            new ec.ECCustomTag(ec.ECTagNames.EC_TAG_WEBSERVER_USEGZIP, new Uint8Array()),
            new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_WEBSERVER_REFRESH, 20),
            new ec.ECStringTag(ec.ECTagNames.EC_TAG_WEBSERVER_TEMPLATE, "default"),
            new ec.ECUInt16Tag(ec.ECTagNames.EC_TAG_AMULEAPI_PORT, 4712),
            new ec.ECCustomTag(ec.ECTagNames.EC_TAG_AMULEAPI_AUTORUN, new Uint8Array()),
            new ec.ECStringTag(ec.ECTagNames.EC_TAG_AMULEAPI_BIND, "127.0.0.1"),
            new ec.ECCustomTag(ec.ECTagNames.EC_TAG_AMULEAPI_PASSWD, new Uint8Array()),
            new ec.ECCustomTag(ec.ECTagNames.EC_TAG_AMULEAPI_GUEST_PASSWD, new Uint8Array(), [
               new ec.ECHash16Tag(ec.ECTagNames.EC_TAG_PASSWD_HASH, new Uint8Array(Buffer.from(AMULEAPI_GUEST_HASH_HEX, "hex"))),
            ]),
         ]),
      );
      fake.queueReply(reply);

      const prefs = await preferences.getRemoteControls();

      const selectTag = fake.sent[0]?.find(ec.ECTagNames.EC_TAG_SELECT_PREFS);
      assert.equal(selectTag?.intValue, BigInt(ec.ECPreferencesSelection.REMOTECONTROLS));
      assert.deepEqual(prefs, remoteControlsPrefsFixture());
   });

   it("throws a generic error on any unexpected opcode", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));

      await expectRejection(preferences.getRemoteControls(), /EC_OP_SET_PREFERENCES/);
   });
});

describe("Preferences.setRemoteControls", () => {
   it("omits disabled account containers and nests each hash under the right parent", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));

      await preferences.setRemoteControls(remoteControlsPrefsFixture());

      const section = fake.sent[0]?.find(ec.ECTagNames.EC_TAG_PREFS_REMOTECTRL);
      const topHash = section?.findChild(ec.ECTagNames.EC_TAG_PASSWD_HASH);
      assert.equal(topHash instanceof ec.ECHash16Tag ? Buffer.from(topHash.value).toString("hex") : undefined, WEBSERVER_HASH_HEX);

      assert.equal(section?.findChild(ec.ECTagNames.EC_TAG_WEBSERVER_GUEST), undefined);

      assert.notEqual(section?.findChild(ec.ECTagNames.EC_TAG_AMULEAPI_PASSWD), undefined);
      const guestTag = section?.findChild(ec.ECTagNames.EC_TAG_AMULEAPI_GUEST_PASSWD);
      const guestHash = guestTag?.findChild(ec.ECTagNames.EC_TAG_PASSWD_HASH);
      assert.equal(
         guestHash instanceof ec.ECHash16Tag ? Buffer.from(guestHash.value).toString("hex") : undefined,
         AMULEAPI_GUEST_HASH_HEX,
      );
   });

   it("throws a generic error on any unexpected opcode", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));

      await expectRejection(preferences.setRemoteControls(remoteControlsPrefsFixture()), /EC_OP_NOOP/);
   });
});

function ip2CountryPrefsFixture(): ec.IP2CountryPrefs {
   return {
      supported: true,
      enabled: true,
      source: ec.ECGeoIPSource.MAXMIND,
      customUrl: "",
      maxMindLicense: "abc123",
      autoUpdate: true,
      loadedSource: "MaxMind",
      databasePath: "/var/lib/amule/GeoLite2-Country.mmdb",
      databaseLoaded: true,
      downloading: false,
      lastResult: "OK",
      updateNow: false,
   };
}

describe("Preferences.getIP2Country", () => {
   it("requests EC_PREFS_IP2COUNTRY and parses the explicit-int booleans plus optional live-status fields", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_SET_PREFERENCES);
      reply.add(
         new ec.ECCustomTag(ec.ECTagNames.EC_TAG_PREFS_IP2COUNTRY, new Uint8Array(), [
            new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_IP2COUNTRY_SUPPORTED, 1),
            new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_IP2COUNTRY_ENABLED, 1),
            new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_IP2COUNTRY_SOURCE, ec.ECGeoIPSource.MAXMIND),
            new ec.ECStringTag(ec.ECTagNames.EC_TAG_IP2COUNTRY_CUSTOM_URL, ""),
            new ec.ECStringTag(ec.ECTagNames.EC_TAG_IP2COUNTRY_MAXMIND_LICENSE, "abc123"),
            new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_IP2COUNTRY_AUTO_UPDATE, 1),
            new ec.ECStringTag(ec.ECTagNames.EC_TAG_IP2COUNTRY_LOADED_SOURCE, "MaxMind"),
            new ec.ECStringTag(ec.ECTagNames.EC_TAG_IP2COUNTRY_DB_PATH, "/var/lib/amule/GeoLite2-Country.mmdb"),
            new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_IP2COUNTRY_DB_LOADED, 1),
            new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_IP2COUNTRY_DOWNLOADING, 0),
            new ec.ECStringTag(ec.ECTagNames.EC_TAG_IP2COUNTRY_LAST_RESULT, "OK"),
         ]),
      );
      fake.queueReply(reply);

      const prefs = await preferences.getIP2Country();

      const selectTag = fake.sent[0]?.find(ec.ECTagNames.EC_TAG_SELECT_PREFS);
      assert.equal(selectTag?.intValue, BigInt(ec.ECPreferencesSelection.IP2COUNTRY));
      assert.deepEqual(prefs, ip2CountryPrefsFixture());
   });

   it("leaves the live-status fields undefined when the daemon omits them (no resolver)", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_SET_PREFERENCES);
      reply.add(
         new ec.ECCustomTag(ec.ECTagNames.EC_TAG_PREFS_IP2COUNTRY, new Uint8Array(), [
            new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_IP2COUNTRY_SUPPORTED, 0),
            new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_IP2COUNTRY_ENABLED, 0),
            new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_IP2COUNTRY_SOURCE, ec.ECGeoIPSource.DBIP),
            new ec.ECStringTag(ec.ECTagNames.EC_TAG_IP2COUNTRY_CUSTOM_URL, ""),
            new ec.ECStringTag(ec.ECTagNames.EC_TAG_IP2COUNTRY_MAXMIND_LICENSE, ""),
            new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_IP2COUNTRY_AUTO_UPDATE, 0),
         ]),
      );
      fake.queueReply(reply);

      const prefs = await preferences.getIP2Country();

      assert.equal(prefs.loadedSource, undefined);
      assert.equal(prefs.databasePath, undefined);
      assert.equal(prefs.databaseLoaded, undefined);
      assert.equal(prefs.downloading, undefined);
      assert.equal(prefs.lastResult, undefined);
   });

   it("throws a generic error on any unexpected opcode", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));

      await expectRejection(preferences.getIP2Country(), /EC_OP_SET_PREFERENCES/);
   });
});

describe("Preferences.setIP2Country", () => {
   it("sends ENABLED/SOURCE/AUTO_UPDATE as explicit ints, and UPDATE_NOW only when true", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));

      await preferences.setIP2Country({
         ...ip2CountryPrefsFixture(),
         updateNow: true,
      });

      const section = fake.sent[0]?.find(ec.ECTagNames.EC_TAG_PREFS_IP2COUNTRY);
      assert.equal(section?.childInt(ec.ECTagNames.EC_TAG_IP2COUNTRY_ENABLED), 1n);
      assert.equal(section?.childInt(ec.ECTagNames.EC_TAG_IP2COUNTRY_SOURCE), BigInt(ec.ECGeoIPSource.MAXMIND));
      // SUPPORTED is read-only - never sent back.

      assert.equal(section?.findChild(ec.ECTagNames.EC_TAG_IP2COUNTRY_SUPPORTED), undefined);
      assert.equal(section?.childInt(ec.ECTagNames.EC_TAG_IP2COUNTRY_UPDATE_NOW), 1n);
   });

   it("omits UPDATE_NOW when false", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));

      await preferences.setIP2Country(ip2CountryPrefsFixture());

      const section = fake.sent[0]?.find(ec.ECTagNames.EC_TAG_PREFS_IP2COUNTRY);

      assert.equal(section?.findChild(ec.ECTagNames.EC_TAG_IP2COUNTRY_UPDATE_NOW), undefined);
   });

   it("throws a generic error on any unexpected opcode", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));

      await expectRejection(preferences.setIP2Country(ip2CountryPrefsFixture()), /EC_OP_NOOP/);
   });
});

describe("Preferences.getCoreTweaks", () => {
   it("requests EC_PREFS_CORETWEAKS and parses ints plus the presence-encoded VERBOSE flag", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_SET_PREFERENCES);
      reply.add(
         new ec.ECCustomTag(ec.ECTagNames.EC_TAG_PREFS_CORETWEAKS, new Uint8Array(), [
            new ec.ECUInt16Tag(ec.ECTagNames.EC_TAG_CORETW_MAX_CONN_PER_FIVE, 5),
            new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_CORETW_FILEBUFFER, 300000),
            new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_CORETW_UL_QUEUE, 3000),
            new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_CORETW_SRV_KEEPALIVE_TIMEOUT, 600000n),
            new ec.ECUInt16Tag(ec.ECTagNames.EC_TAG_CORETW_KAD_MAX_SEARCHES, 2),
            new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_CORETW_KAD_REASK_MS, 120000n),
            new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_CORETW_SOURCE_REASK_MS, 180000n),
            new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_CORETW_WRITE_BUFFER_LIMIT_MIB, 128),
            new ec.ECCustomTag(ec.ECTagNames.EC_TAG_CORETW_VERBOSE_LOGFILE, new Uint8Array()),
            new ec.ECCustomTag(ec.ECTagNames.EC_TAG_CORETW_DEBUG_CATEGORIES, new Uint8Array(), [
               new ec.ECStringTag(ec.ECTagNames.EC_TAG_STRING, "General"),
               new ec.ECStringTag(ec.ECTagNames.EC_TAG_STRING, "Kad"),
            ]),
            new ec.ECCustomTag(ec.ECTagNames.EC_TAG_CORETW_DEBUG_CATEGORIES_ENABLED, new Uint8Array(), [
               new ec.ECStringTag(ec.ECTagNames.EC_TAG_STRING, "General"),
            ]),
            new ec.ECUInt16Tag(ec.ECTagNames.EC_TAG_CORETW_KAD_MAX_SERVED_BUDDIES, 8),
            new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_CORETW_LOG_LEVEL, ec.ECLogLevel.WARN),
         ]),
      );
      fake.queueReply(reply);

      const prefs = await preferences.getCoreTweaks();

      const selectTag = fake.sent[0]?.find(ec.ECTagNames.EC_TAG_SELECT_PREFS);
      assert.equal(selectTag?.intValue, BigInt(ec.ECPreferencesSelection.CORETWEAKS));
      assert.deepEqual(prefs, {
         maxConnPerFive: 5,
         verbose: false,
         fileBufferSize: 300000,
         uploadQueueSize: 3000,
         serverKeepAliveTimeoutMs: 600000,
         kadMaxSourceSearches: 2,
         kadSourceReaskMs: 120000,
         sourceReaskMs: 180000,
         writeBufferLimitMib: 128,
         verboseLogfile: true,
         debugCategories: ["General", "Kad"],
         debugCategoriesEnabled: ["General"],
         kadMaxServedBuddies: 8,
         logLevel: ec.ECLogLevel.WARN,
      });
   });
});

describe("Preferences.setCoreTweaks", () => {
   it("sends EC_DETAIL_UPDATE and omits VERBOSE when false", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));

      await preferences.setCoreTweaks({
         maxConnPerFive: 8,
         verbose: true,
         fileBufferSize: 450000,
         uploadQueueSize: 5000,
         serverKeepAliveTimeoutMs: 300000,
         kadMaxSourceSearches: 3,
         kadSourceReaskMs: 60000,
         sourceReaskMs: 90000,
      });

      const section = fake.sent[0]?.find(ec.ECTagNames.EC_TAG_PREFS_CORETWEAKS);

      assert.notEqual(section?.findChild(ec.ECTagNames.EC_TAG_CORETW_VERBOSE), undefined);
      assert.equal(section?.findChild(ec.ECTagNames.EC_TAG_CORETW_LOG_LEVEL), undefined);
      assert.equal(section?.childInt(ec.ECTagNames.EC_TAG_CORETW_MAX_CONN_PER_FIVE), 8n);
      assert.equal(section?.childInt(ec.ECTagNames.EC_TAG_CORETW_SRV_KEEPALIVE_TIMEOUT), 300000n);
   });

   it("encodes EC_TAG_CORETW_LOG_LEVEL and mirrors VERBOSE only at DEBUG", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));

      const base: ec.CoreTweaksPrefs = {
         maxConnPerFive: 5,
         verbose: true,
         fileBufferSize: 300000,
         uploadQueueSize: 3000,
         serverKeepAliveTimeoutMs: 600000,
         kadMaxSourceSearches: 2,
         kadSourceReaskMs: 120000,
         sourceReaskMs: 180000,
      };

      await preferences.setCoreTweaks({ ...base, logLevel: ec.ECLogLevel.WARN });
      const warnSection = fake.sent[0]?.find(ec.ECTagNames.EC_TAG_PREFS_CORETWEAKS);
      assert.equal(warnSection?.childInt(ec.ECTagNames.EC_TAG_CORETW_LOG_LEVEL), BigInt(ec.ECLogLevel.WARN));
      assert.equal(warnSection?.findChild(ec.ECTagNames.EC_TAG_CORETW_VERBOSE), undefined);

      await preferences.setCoreTweaks({ ...base, verbose: false, logLevel: ec.ECLogLevel.DEBUG });
      const debugSection = fake.sent[1]?.find(ec.ECTagNames.EC_TAG_PREFS_CORETWEAKS);
      assert.equal(debugSection?.childInt(ec.ECTagNames.EC_TAG_CORETW_LOG_LEVEL), BigInt(ec.ECLogLevel.DEBUG));
      assert.notEqual(debugSection?.findChild(ec.ECTagNames.EC_TAG_CORETW_VERBOSE), undefined);
   });

   it("throws a generic error on any unexpected opcode", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_FAILED));

      await expectRejection(
         preferences.setCoreTweaks({
            maxConnPerFive: 0,
            verbose: false,
            fileBufferSize: 0,
            uploadQueueSize: 0,
            serverKeepAliveTimeoutMs: 0,
            kadMaxSourceSearches: 0,
            kadSourceReaskMs: 0,
            sourceReaskMs: 0,
         }),
         /EC_OP_NOOP/,
      );
   });
});

describe("Preferences.listCategories", () => {
   it("parses each EC_TAG_CATEGORY entry, keyed by the tag's own index value", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_SET_PREFERENCES);
      reply.add(
         new ec.ECCustomTag(ec.ECTagNames.EC_TAG_PREFS_CATEGORIES, new Uint8Array(), [
            new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_CATEGORY, 0, [
               new ec.ECStringTag(ec.ECTagNames.EC_TAG_CATEGORY_TITLE, "All"),
               new ec.ECStringTag(ec.ECTagNames.EC_TAG_CATEGORY_PATH, "/dl"),
               new ec.ECStringTag(ec.ECTagNames.EC_TAG_CATEGORY_COMMENT, ""),
               new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_CATEGORY_COLOR, 0),
               new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_CATEGORY_PRIO, 0),
            ]),
            new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_CATEGORY, 1, [
               new ec.ECStringTag(ec.ECTagNames.EC_TAG_CATEGORY_TITLE, "Movies"),
               new ec.ECStringTag(ec.ECTagNames.EC_TAG_CATEGORY_PATH, "/dl/movies"),
               new ec.ECStringTag(ec.ECTagNames.EC_TAG_CATEGORY_COMMENT, "c"),
               new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_CATEGORY_COLOR, 255),
               new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_CATEGORY_PRIO, 2),
            ]),
         ]),
      );
      fake.queueReply(reply);

      const categories = await preferences.listCategories();

      assert.equal(fake.sent[0]?.opcode, ec.ECOpcode.EC_OP_GET_PREFERENCES);
      const selectTag = fake.sent[0]?.find(ec.ECTagNames.EC_TAG_SELECT_PREFS);
      assert.equal(selectTag?.intValue, BigInt(ec.ECPreferencesSelection.CATEGORIES));
      assert.equal(categories.length, 2);
      assert.deepEqual(categories[1], new ec.Category(1, "Movies", "/dl/movies", "c", 255, 2));
   });

   it("returns an empty array when the daemon omits the section (only the default category exists)", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_SET_PREFERENCES));

      const categories = await preferences.listCategories();

      assert.deepEqual(categories, []);
   });
});

describe("Preferences URL fields", () => {
   const badUrls = ["file:///etc/passwd", "ftp://example.com/x", "javascript:alert(1)", "not a url"];

   it("setSecurity rejects a non-http(s) ipFilterUpdateUrl without sending a request", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);

      for (const url of badUrls) {
         await expectRejection(preferences.setSecurity({ ...securityPrefsFixture(), ipFilterUpdateUrl: url }), /Invalid URL/);
      }

      assert.equal(fake.sent.length, 0);
   });

   it("setServers rejects a non-http(s) updateUrl without sending a request", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);

      for (const url of badUrls) {
         await expectRejection(preferences.setServers({ ...serversPrefsFixture(), updateUrl: url }), /Invalid URL/);
      }

      assert.equal(fake.sent.length, 0);
   });

   it("setKademlia rejects a non-http(s) nodesUpdateUrl without sending a request", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);

      for (const url of badUrls) {
         await expectRejection(preferences.setKademlia({ nodesUpdateUrl: url }), /Invalid URL/);
      }

      assert.equal(fake.sent.length, 0);
   });

   it("setIP2Country rejects a non-http(s) customUrl without sending a request", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);

      for (const url of badUrls) {
         await expectRejection(preferences.setIP2Country({ ...ip2CountryPrefsFixture(), customUrl: url }), /Invalid URL/);
      }

      assert.equal(fake.sent.length, 0);
   });
});

describe("Preferences.setConnections bindAddress validation (#2776)", () => {
   const baseConnections: ec.ConnectionsPrefs = {
      maxGraphUploadRate: 100,
      maxGraphDownloadRate: 500,
      maxUpload: 80,
      maxDownload: 400,
      slotAllocation: 10,
      tcpPort: 4662,
      udpPort: 4672,
      udpDisabled: false,
      maxSourcesPerFile: 300,
      maxConnections: 500,
      autoConnect: true,
      reconnect: true,
      networkEd2k: true,
      networkKademlia: true,
      bindAddress: "",
      bindInterface: "",
      proxy: {
         enabled: false,
         type: ec.ECProxyType.NONE,
         host: "",
         port: 0,
         enablePassword: false,
         userName: "",
         password: "",
      },
      upnpEnabled: false,
      upnpTcpPort: 50000,
   };

   it("rejects IPv6 literals without sending a request", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);

      await expectRejection(preferences.setConnections({ ...baseConnections, bindAddress: "::1" }), /IPv6/);
      await expectRejection(preferences.setConnections({ ...baseConnections, bindAddress: "[2001:db8::1]" }), /IPv6/);
      assert.equal(fake.sent.length, 0);
   });

   it("accepts IPv4 addresses and hostnames", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));

      await preferences.setConnections({ ...baseConnections, bindAddress: "127.0.0.1" });
      await preferences.setConnections({ ...baseConnections, bindAddress: "nas.local" });
      assert.equal(fake.sent.length, 2);
   });
});

describe("Preferences extended tags", () => {
   it("decodes GENERAL capability tags (PCP / NAT-T uTP / NAT-T QUIC)", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_SET_PREFERENCES);
      reply.add(
         new ec.ECCustomTag(ec.ECTagNames.EC_TAG_PREFS_GENERAL, new Uint8Array(), [
            new ec.ECStringTag(ec.ECTagNames.EC_TAG_USER_NICK, "a"),
            new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_GENERAL_PCP_AVAILABLE, 1),
            new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_GENERAL_NATT_UTP_AVAILABLE, 1),
            new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_GENERAL_NATT_QUIC_AVAILABLE, 0),
         ]),
      );
      fake.queueReply(reply);

      const prefs = await preferences.getGeneral();
      assert.equal(prefs.pcpAvailable, true);
      assert.equal(prefs.nattUtpAvailable, true);
      assert.equal(prefs.nattQuicAvailable, false);
   });

   it("round-trips CONNECTIONS IPv6/NAT-T/extraUploadSlots tags", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_SET_PREFERENCES);
      reply.add(
         new ec.ECCustomTag(ec.ECTagNames.EC_TAG_PREFS_CONNECTIONS, new Uint8Array(), [
            new ec.ECCustomTag(ec.ECTagNames.EC_TAG_CONN_EXTRA_UPLOAD_SLOTS, new Uint8Array()),
            new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_CONN_ADDRESS_FAMILIES, 2),
            new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_CONN_ADVERTISE_IPV6, 1),
            new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_CONN_ADVERTISE_IPV6_MODE, 3),
            new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_CONN_NATT_PREFERRED_TRANSPORT, 1),
         ]),
      );
      fake.queueReply(reply);
      const prefs = await preferences.getConnections();
      assert.equal(prefs.extraUploadSlots, true);
      assert.equal(prefs.addressFamilies, 2);
      assert.equal(prefs.advertiseIpv6, true);
      assert.equal(prefs.advertiseIpv6Mode, 3);
      assert.equal(prefs.nattPreferredTransport, 1);

      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));
      await preferences.setConnections(prefs);
      const sentSection = fake.sent[1]?.find(ec.ECTagNames.EC_TAG_PREFS_CONNECTIONS);
      assert.ok(sentSection?.findChild(ec.ECTagNames.EC_TAG_CONN_EXTRA_UPLOAD_SLOTS));
      assert.equal(sentSection?.childInt(ec.ECTagNames.EC_TAG_CONN_ADDRESS_FAMILIES), 2n);
      assert.equal(sentSection?.childInt(ec.ECTagNames.EC_TAG_CONN_ADVERTISE_IPV6), 1n);
      assert.equal(sentSection?.childInt(ec.ECTagNames.EC_TAG_CONN_ADVERTISE_IPV6_MODE), 3n);
      assert.equal(sentSection?.childInt(ec.ECTagNames.EC_TAG_CONN_NATT_PREFERRED_TRANSPORT), 1n);
   });

   it("round-trips MESSAGEFILTER advanced & captcha explicit booleans", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_SET_PREFERENCES);
      reply.add(
         new ec.ECCustomTag(ec.ECTagNames.EC_TAG_PREFS_MESSAGEFILTER, new Uint8Array(), [
            new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_MSGFILTER_ADVANCED, 1),
            new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_MSGFILTER_CAPTCHA, 0),
         ]),
      );
      fake.queueReply(reply);
      const prefs = await preferences.getMessageFilter();
      assert.equal(prefs.advanced, true);
      assert.equal(prefs.captcha, false);

      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));
      await preferences.setMessageFilter(prefs);
      const sent = fake.sent[1]?.find(ec.ECTagNames.EC_TAG_PREFS_MESSAGEFILTER);
      assert.equal(sent?.childInt(ec.ECTagNames.EC_TAG_MSGFILTER_ADVANCED), 1n);
      assert.equal(sent?.childInt(ec.ECTagNames.EC_TAG_MSGFILTER_CAPTCHA), 0n);
   });

   it("decodes read-only EXTERNALCONN_* fields and sends write-only EC_TAG_EXTERNALCONN_PASSWD", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);
      const reply = new ec.ECPacket(ec.ECOpcode.EC_OP_SET_PREFERENCES);
      reply.add(
         new ec.ECCustomTag(ec.ECTagNames.EC_TAG_PREFS_REMOTECTRL, new Uint8Array(), [
            new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_EXTERNALCONN_ENABLED, 1),
            new ec.ECStringTag(ec.ECTagNames.EC_TAG_EXTERNALCONN_ADDRESS, "127.0.0.1"),
            new ec.ECStringTag(ec.ECTagNames.EC_TAG_EXTERNALCONN_INTERFACE, "lo"),
            new ec.ECUInt16Tag(ec.ECTagNames.EC_TAG_EXTERNALCONN_PORT, 4712),
            new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_EXTERNALCONN_UPNP, 0),
            new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_EXTERNALCONN_REQUIRE_ENCRYPTION, 1),
            new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_EXTERNALCONN_PASSWD_SET, 1),
         ]),
      );
      fake.queueReply(reply);
      const prefs = await preferences.getRemoteControls();
      assert.deepEqual(prefs.externalConn, {
         enabled: true,
         address: "127.0.0.1",
         interfaceName: "lo",
         port: 4712,
         upnpEnabled: false,
         requireEncryption: true,
         passwordSet: true,
      });

      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));
      assert.ok(prefs.externalConn);
      await preferences.setRemoteControls({
         ...prefs,
         externalConn: { ...prefs.externalConn, passwordHash: "a".repeat(32) },
      });
      const sent = fake.sent[1]?.find(ec.ECTagNames.EC_TAG_PREFS_REMOTECTRL);
      assert.ok(sent?.findChild(ec.ECTagNames.EC_TAG_EXTERNALCONN_PASSWD) instanceof ec.ECHash16Tag);
      assert.equal(sent?.findChild(ec.ECTagNames.EC_TAG_EXTERNALCONN_PORT), undefined);
   });

   it("round-trips SERVERS urlList & ed2kAcceleratedPublication, FILES reverify/mediaAvail, DIRECTORIES allowedRoots, KADEMLIA flags", async () => {
      const fake = createFakeConnection();
      const preferences = new ec.Preferences(fake.connection);

      // SERVERS
      const srvReply = new ec.ECPacket(ec.ECOpcode.EC_OP_SET_PREFERENCES);
      srvReply.add(
         new ec.ECCustomTag(ec.ECTagNames.EC_TAG_PREFS_SERVERS, new Uint8Array(), [
            new ec.ECCustomTag(ec.ECTagNames.EC_TAG_SERVERS_URL_LIST, new Uint8Array(), [
               new ec.ECStringTag(ec.ECTagNames.EC_TAG_STRING, "https://example.org/server.met"),
            ]),
            new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_SERVERS_ED2K_ACCELERATED_PUBLICATION, 1),
         ]),
      );
      fake.queueReply(srvReply);
      const srv = await preferences.getServers();
      assert.deepEqual(srv.urlList, ["https://example.org/server.met"]);
      assert.equal(srv.ed2kAcceleratedPublication, true);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));
      await preferences.setServers(srv);
      const sentSrv = fake.sent[1]?.find(ec.ECTagNames.EC_TAG_PREFS_SERVERS);
      assert.equal(sentSrv?.findChild(ec.ECTagNames.EC_TAG_SERVERS_URL_LIST)?.children.length, 1);
      assert.equal(sentSrv?.childInt(ec.ECTagNames.EC_TAG_SERVERS_ED2K_ACCELERATED_PUBLICATION), 1n);

      // FILES
      const filesReply = new ec.ECPacket(ec.ECOpcode.EC_OP_SET_PREFERENCES);
      filesReply.add(
         new ec.ECCustomTag(ec.ECTagNames.EC_TAG_PREFS_FILES, new Uint8Array(), [
            new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_FILES_SHARED_REVERIFY_DAYS, 30),
            new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_FILES_MEDIA_METADATA_AVAILABLE, 1),
         ]),
      );
      fake.queueReply(filesReply);
      const files = await preferences.getFiles();
      assert.equal(files.sharedReverifyDays, 30);
      assert.equal(files.mediaMetadataAvailable, true);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));
      await preferences.setFiles(files);
      const sentFiles = fake.sent[3]?.find(ec.ECTagNames.EC_TAG_PREFS_FILES);
      assert.equal(sentFiles?.childInt(ec.ECTagNames.EC_TAG_FILES_SHARED_REVERIFY_DAYS), 30n);
      assert.equal(sentFiles?.findChild(ec.ECTagNames.EC_TAG_FILES_MEDIA_METADATA_AVAILABLE), undefined);

      // DIRECTORIES
      const dirsReply = new ec.ECPacket(ec.ECOpcode.EC_OP_SET_PREFERENCES);
      dirsReply.add(
         new ec.ECCustomTag(ec.ECTagNames.EC_TAG_PREFS_DIRECTORIES, new Uint8Array(), [
            new ec.ECUInt32Tag(ec.ECTagNames.EC_TAG_DIRECTORIES_ALLOWED_ROOTS, 2, [
               new ec.ECStringTag(ec.ECTagNames.EC_TAG_STRING, "/media/nas"),
               new ec.ECStringTag(ec.ECTagNames.EC_TAG_STRING, "/srv/incoming"),
            ]),
         ]),
      );
      fake.queueReply(dirsReply);
      const dirs = await preferences.getDirectories();
      assert.deepEqual(dirs.allowedRoots, ["/media/nas", "/srv/incoming"]);

      // KADEMLIA
      const kadReply = new ec.ECPacket(ec.ECOpcode.EC_OP_SET_PREFERENCES);
      kadReply.add(
         new ec.ECCustomTag(ec.ECTagNames.EC_TAG_PREFS_KADEMLIA, new Uint8Array(), [
            new ec.ECStringTag(ec.ECTagNames.EC_TAG_KADEMLIA_UPDATE_URL, "https://example.org/nodes.dat"),
            new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_KADEMLIA_PROTOCOL10, 1),
            new ec.ECUInt8Tag(ec.ECTagNames.EC_TAG_KADEMLIA_STRICT_AICH_PUBLISHERS, 0),
         ]),
      );
      fake.queueReply(kadReply);
      const kad = await preferences.getKademlia();
      assert.equal(kad.protocol10, true);
      assert.equal(kad.strictAichPublishers, false);
      fake.queueReply(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));
      await preferences.setKademlia(kad);
      const sentKad = fake.sent[6]?.find(ec.ECTagNames.EC_TAG_PREFS_KADEMLIA);
      assert.equal(sentKad?.childInt(ec.ECTagNames.EC_TAG_KADEMLIA_PROTOCOL10), 1n);
      assert.equal(sentKad?.childInt(ec.ECTagNames.EC_TAG_KADEMLIA_STRICT_AICH_PUBLISHERS), 0n);
   });
});
