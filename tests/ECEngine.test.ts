import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import * as ec from "../src/index.js";
import {
   startFakeEcServer,
   computeSaltedHash,
   acceptModernSRPAuthentication,
   type FakeEcServer,
   type FakeEcPeer,
} from "./fakeEcServer.js";
import { expectRejection, hexHash } from "./testUtils.js";

describe("ECEngine.connection", () => {
   it("throws before ECEngine.start() has ever completed", async () => {
      // Load a fresh ESM module instance so this test stays deterministic even under
      // shared-process runners (such as `bun test`) where another test file may have
      // already called ECEngine.start().
      const freshUrl = new URL("../src/ECEngine.js?fresh=1", import.meta.url).href;
      const { ECEngine: freshEngine } = (await import(freshUrl)) as { ECEngine: typeof ec.ECEngine };
      assert.throws(() => freshEngine.connection, /ECEngine\.start\(\)/);
   });
});

describe("armReconnect", () => {
   const PASSWORD_HASH = hexHash("b");
   const SALT = 0xfedc_ba98_7654_3210n;
   let server: FakeEcServer;

   beforeEach(async () => {
      server = await startFakeEcServer();
   });

   afterEach(async () => {
      await server.close();
   });

   async function acceptAuthentication(peer: FakeEcPeer): Promise<void> {
      await peer.readPacket();
      peer.writePacket(
         new ec.ECPacket(ec.ECOpcode.EC_OP_AUTH_SALT).add(new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_PASSWD_SALT, SALT)),
      );
      const authPasswd = await peer.readPacket();
      const hashTag = authPasswd.find(ec.ECTagNames.EC_TAG_PASSWD_HASH) as ec.ECHash16Tag;
      assert.deepEqual(Buffer.from(hashTag.value), Buffer.from(computeSaltedHash(PASSWORD_HASH, SALT)));
      peer.writePacket(new ec.ECPacket(ec.ECOpcode.EC_OP_AUTH_OK));
   }

   it("reconnects and re-authenticates automatically once the connection drops", { timeout: 5_000 }, async () => {
      const [connection, firstPeer] = await Promise.all([ec.ECConnection.connect("127.0.0.1", server.port), server.nextPeer()]);
      await Promise.all([connection.authenticateWithHash(PASSWORD_HASH), acceptAuthentication(firstPeer)]);

      ec.armReconnect(connection, "127.0.0.1", server.port, PASSWORD_HASH, false, false, false);

      const secondPeerPromise = server.nextPeer();
      firstPeer.socket.destroy();
      const secondPeer = await secondPeerPromise;
      await acceptAuthentication(secondPeer);
      // The client's own authenticateWithHash()/armReconnect() continuation runs a beat
      // after the server-side write above (real loopback I/O) - give it room to settle
      // before disarming, below, or the re-arm could land after removeAllListeners().
      await new Promise<void>((resolve) => {
         setTimeout(resolve, 100);
      });

      // Proves the reconnected socket is genuinely wired for both directions, not just
      // re-authenticated.
      await connection.send(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP));
      const afterReconnect = await secondPeer.readPacket();
      assert.equal(afterReconnect.opcode, ec.ECOpcode.EC_OP_NOOP);

      // armReconnect() re-arms itself on every successful reconnect (see its doc) - without
      // this, the fake server's cleanup below (destroying the still-open second socket)
      // would be seen as yet another disconnect and spawn a real, unstoppable reconnect
      // loop with live timers, hanging the test process.
      connection.removeAllListeners("disconnected");
   });
});

describe("ECEngine.start", () => {
   const PASSWORD_HASH = hexHash("c");
   const SALT = 0x0011_2233_4455_6677n;
   let server: FakeEcServer;

   beforeEach(async () => {
      server = await startFakeEcServer();
   });

   afterEach(async () => {
      // ECEngine.start() always arms a reconnect loop (see armReconnect's doc) -
      // disarm it before closing the fake server, same reasoning as the
      // armReconnect describe block above.
      ec.ECEngine.connection.removeAllListeners("disconnected");
      await server.close();
   });

   async function acceptAuthentication(peer: FakeEcPeer): Promise<ec.ECPacket> {
      const authRequest = await peer.readPacket();
      peer.writePacket(
         new ec.ECPacket(ec.ECOpcode.EC_OP_AUTH_SALT).add(new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_PASSWD_SALT, SALT)),
      );
      const authPasswd = await peer.readPacket();
      const hashTag = authPasswd.find(ec.ECTagNames.EC_TAG_PASSWD_HASH) as ec.ECHash16Tag;
      assert.deepEqual(Buffer.from(hashTag.value), Buffer.from(computeSaltedHash(PASSWORD_HASH, SALT)));
      peer.writePacket(new ec.ECPacket(ec.ECOpcode.EC_OP_AUTH_OK));
      return authRequest;
   }

   it("connects, authenticates and exposes the connection via .connection - capabilities default to off", async () => {
      const [, authRequest] = await Promise.all([
         ec.ECEngine.start({ host: "127.0.0.1", port: server.port, passwordHash: PASSWORD_HASH }),
         server.nextPeer().then((peer) => acceptAuthentication(peer)),
      ]);

      assert.ok(ec.ECEngine.connection instanceof ec.ECConnection);
      assert.equal(ec.ECEngine.connection.localCapabilities.notify, false);
      assert.equal(ec.ECEngine.connection.localCapabilities.multiSearch, false);
      assert.equal(authRequest.has(ec.ECTagNames.EC_TAG_CAN_NOTIFY), false);
      assert.equal(authRequest.has(ec.ECTagNames.EC_TAG_CAN_MULTI_SEARCH), false);
   });

   it("keeps the default request timeout unless requestTimeoutMs is given, and applies it when it is", async () => {
      await Promise.all([
         ec.ECEngine.start({ host: "127.0.0.1", port: server.port, passwordHash: PASSWORD_HASH }),
         server.nextPeer().then((peer) => acceptAuthentication(peer)),
      ]);
      assert.equal(ec.ECEngine.connection.requestTimeoutMs, ec.ECConnection.DEFAULT_REQUEST_TIMEOUT_MS);

      ec.ECEngine.connection.removeAllListeners("disconnected");
      await Promise.all([
         ec.ECEngine.start({ host: "127.0.0.1", port: server.port, passwordHash: PASSWORD_HASH, requestTimeoutMs: 1234 }),
         server.nextPeer().then((peer) => acceptAuthentication(peer)),
      ]);

      assert.equal(ec.ECEngine.connection.requestTimeoutMs, 1234);
   });

   it("keeps the default (no pacing) unless minRequestIntervalMs is given, and applies it when it is", async () => {
      await Promise.all([
         ec.ECEngine.start({ host: "127.0.0.1", port: server.port, passwordHash: PASSWORD_HASH }),
         server.nextPeer().then((peer) => acceptAuthentication(peer)),
      ]);
      assert.equal(ec.ECEngine.connection.minRequestIntervalMs, 0);

      ec.ECEngine.connection.removeAllListeners("disconnected");
      await Promise.all([
         ec.ECEngine.start({ host: "127.0.0.1", port: server.port, passwordHash: PASSWORD_HASH, minRequestIntervalMs: 1234 }),
         server.nextPeer().then((peer) => acceptAuthentication(peer)),
      ]);

      assert.equal(ec.ECEngine.connection.minRequestIntervalMs, 1234);
   });

   it("sets localCapabilities and sends EC_TAG_CAN_NOTIFY/EC_TAG_CAN_MULTI_SEARCH when requested", async () => {
      const [, authRequest] = await Promise.all([
         ec.ECEngine.start({
            host: "127.0.0.1",
            port: server.port,
            passwordHash: PASSWORD_HASH,
            notify: true,
            multiSearch: true,
         }),
         server.nextPeer().then((peer) => acceptAuthentication(peer)),
      ]);

      assert.equal(ec.ECEngine.connection.localCapabilities.notify, true);
      assert.equal(ec.ECEngine.connection.localCapabilities.multiSearch, true);
      assert.equal(authRequest.has(ec.ECTagNames.EC_TAG_CAN_NOTIFY), true);
      assert.equal(authRequest.has(ec.ECTagNames.EC_TAG_CAN_MULTI_SEARCH), true);
   });

   it("refuses a non-loopback host by default, before ever opening a socket", async () => {
      await expectRejection(
         ec.ECEngine.start({ host: "203.0.113.5", port: server.port, passwordHash: PASSWORD_HASH }),
         /Refusing to connect to "203\.0\.113\.5": not a loopback address, and allowNonLoopback was not set\./,
      );
   });

   it("keeps readOnly false unless requested, and the handshake still goes through when it is set", async () => {
      await Promise.all([
         ec.ECEngine.start({ host: "127.0.0.1", port: server.port, passwordHash: PASSWORD_HASH }),
         server.nextPeer().then((peer) => acceptAuthentication(peer)),
      ]);
      assert.equal(ec.ECEngine.connection.readOnly, false);

      ec.ECEngine.connection.removeAllListeners("disconnected");
      await Promise.all([
         ec.ECEngine.start({ host: "127.0.0.1", port: server.port, passwordHash: PASSWORD_HASH, readOnly: true }),
         server.nextPeer().then((peer) => acceptAuthentication(peer)),
      ]);

      assert.equal(ec.ECEngine.connection.readOnly, true);
      await expectRejection(
         ec.ECEngine.connection.send(new ec.ECPacket(ec.ECOpcode.EC_OP_SHUTDOWN)),
         /Refusing to send opcode 0x8 on a read-only connection\./,
      );
   });

   it("propagates requireEncryption to the active connection", async () => {
      await Promise.all([
         ec.ECEngine.start({
            host: "127.0.0.1",
            port: server.port,
            passwordHash: PASSWORD_HASH,
            requireEncryption: true,
         }),
         server.nextPeer().then((peer) => acceptModernSRPAuthentication(peer, PASSWORD_HASH)),
      ]);
      assert.equal(ec.ECEngine.connection.requireEncryption, true);
      assert.equal(ec.ECEngine.connection.isEncrypted, true);
   });
});

async function refuseAuthentication(peer: FakeEcPeer, salt: bigint): Promise<void> {
   await peer.readPacket();
   peer.writePacket(new ec.ECPacket(ec.ECOpcode.EC_OP_AUTH_SALT).add(new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_PASSWD_SALT, salt)));
   await peer.readPacket();
   peer.writePacket(
      new ec.ECPacket(ec.ECOpcode.EC_OP_AUTH_FAIL).add(new ec.ECStringTag(ec.ECTagNames.EC_TAG_STRING, "Invalid password.")),
   );
}

describe("ECEngine.start when the daemon rejects the credentials", () => {
   const PASSWORD_HASH = hexHash("d");
   const SALT = 0x0102_0304_0506_0708n;
   let server: FakeEcServer;

   beforeEach(async () => {
      server = await startFakeEcServer();
   });

   afterEach(async () => {
      await server.close();
   });

   it("rejects with an ECAuthenticationError and does not leave the socket open", async () => {
      const peerPromise = server.nextPeer();
      const outcome = ec.ECEngine.start({ host: "127.0.0.1", port: server.port, passwordHash: PASSWORD_HASH }).then(
         () => undefined,
         (error: unknown) => error,
      );
      const peer = await peerPromise;
      const serverSawClose = new Promise<void>((resolve) => {
         peer.socket.once("close", resolve);
      });

      await refuseAuthentication(peer, SALT);

      const error = await outcome;
      assert.ok(error instanceof ec.ECAuthenticationError);
      await serverSawClose;
   });
});

describe("armReconnect when the daemon rejects the credentials", () => {
   const PASSWORD_HASH = hexHash("e");
   const SALT = 0x1112_1314_1516_1718n;
   let server: FakeEcServer;
   let originalConsoleError: typeof console.error;

   beforeEach(async () => {
      server = await startFakeEcServer();
      originalConsoleError = console.error;
      console.error = (): void => undefined;
   });

   afterEach(async () => {
      console.error = originalConsoleError;
      await server.close();
   });

   it("gives up instead of retrying forever, and requests fail with the daemon's reason", async () => {
      const [connection, firstPeer] = await Promise.all([ec.ECConnection.connect("127.0.0.1", server.port), server.nextPeer()]);
      const authenticated = connection.authenticateWithHash(PASSWORD_HASH);
      await firstPeer.readPacket();
      firstPeer.writePacket(
         new ec.ECPacket(ec.ECOpcode.EC_OP_AUTH_SALT).add(new ec.ECUInt64Tag(ec.ECTagNames.EC_TAG_PASSWD_SALT, SALT)),
      );
      await firstPeer.readPacket();
      firstPeer.writePacket(new ec.ECPacket(ec.ECOpcode.EC_OP_AUTH_OK));
      await authenticated;
      ec.armReconnect(connection, "127.0.0.1", server.port, PASSWORD_HASH, false, false, false, 20);

      const secondPeerPromise = server.nextPeer();
      firstPeer.socket.destroy();
      const secondPeer = await secondPeerPromise;
      await refuseAuthentication(secondPeer, SALT);

      // The next attempt, had there been one, would come 40 ms later.
      const outcome = await Promise.race([
         server.nextPeer().then(() => "retried"),
         new Promise<string>((resolve) => {
            setTimeout(() => {
               resolve("gave up");
            }, 300);
         }),
      ]);
      assert.equal(outcome, "gave up");
      await expectRejection(connection.request(new ec.ECPacket(ec.ECOpcode.EC_OP_NOOP)), /Invalid password\./);
   });
});
