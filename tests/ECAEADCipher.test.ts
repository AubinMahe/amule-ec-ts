import * as crypto from "node:crypto";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as aead from "../src/ECAEADCipher.js";
import { ECFlag } from "../src/ECFlags.js";

describe("ECAEADCipher and session sealing", () => {
   function setupSession(cipherId: aead.ECAEADCipherId): {
      clientSession: aead.ECAEADSession;
      serverSession: aead.ECAEADSession;
   } {
      const clientKeys = aead.generateX25519KeyPair();
      const serverKeys = aead.generateX25519KeyPair();

      const clientShared = aead.computeX25519SharedSecret(clientKeys.privateKey, serverKeys.rawPublicKey);
      const serverShared = aead.computeX25519SharedSecret(serverKeys.privateKey, clientKeys.rawPublicKey);
      assert.equal(clientShared.equals(serverShared), true);

      const clientNonce = crypto.randomBytes(32);
      const serverNonce = crypto.randomBytes(32);
      const offeredCiphers = Buffer.from([1, 2]);

      const transcript = aead.buildAEADTranscript({
         offeredCiphers,
         selectedCipherId: cipherId,
         clientNonce,
         serverNonce,
         clientPublicKey: clientKeys.rawPublicKey,
         serverPublicKey: serverKeys.rawPublicKey,
      });

      const clientSession = new aead.ECAEADSession({
         sharedSecret: clientShared,
         clientNonce,
         serverNonce,
         selectedCipherId: cipherId,
         transcript,
         isServer: false,
      });

      const serverSession = new aead.ECAEADSession({
         sharedSecret: serverShared,
         clientNonce,
         serverNonce,
         selectedCipherId: cipherId,
         transcript,
         isServer: true,
      });

      return { clientSession, serverSession };
   }

   it("reports runtime-supported AEAD ciphers with mandatory AES-128-GCM first", () => {
      const supported = aead.getSupportedAEADCiphers();
      assert.equal(aead.isAEADCipherSupported(aead.ECAEADCipherId.AES_128_GCM), true);
      assert.equal(supported[0], aead.ECAEADCipherId.AES_128_GCM);
      assert.equal(
         supported.includes(aead.ECAEADCipherId.CHACHA20_POLY1305),
         aead.isAEADCipherSupported(aead.ECAEADCipherId.CHACHA20_POLY1305),
      );
   });

   for (const cipher of [
      { name: "AES-128-GCM", id: aead.ECAEADCipherId.AES_128_GCM },
      { name: "ChaCha20-Poly1305", id: aead.ECAEADCipherId.CHACHA20_POLY1305 },
   ]) {
      describe(cipher.name, { skip: !aead.isAEADCipherSupported(cipher.id) }, () => {
         it("seals and unseals bodies symmetrically across client and server", () => {
            const { clientSession, serverSession } = setupSession(cipher.id);
            const plaintext = Buffer.from("Test aMule EC packet payload 12345");

            // Client -> Server
            const sealedByClient = clientSession.sealBody(plaintext);
            assert.equal(sealedByClient.length, plaintext.length + 16);
            const unsealedByServer = serverSession.unsealBody(sealedByClient);
            assert.equal(unsealedByServer.equals(plaintext), true);

            // Server -> Client
            const replyPlaintext = Buffer.from("Server response payload 67890");
            const sealedByServer = serverSession.sealBody(replyPlaintext);
            const unsealedByClient = clientSession.unsealBody(sealedByServer);
            assert.equal(unsealedByClient.equals(replyPlaintext), true);
         });

         it("seals and unseals full EC frames (header + body) and sets ECFlag.ENCRYPTED", () => {
            const { clientSession, serverSession } = setupSession(cipher.id);
            const body = Buffer.from("Full packet body content");
            const rawHeader = Buffer.alloc(8);
            rawHeader.writeUInt32BE(ECFlag.PROTOCOL_MARKER | ECFlag.ZLIB, 0);
            rawHeader.writeUInt32BE(body.length, 4);
            const fullPacket = Buffer.concat([rawHeader, body]);

            const sealedPacket = clientSession.sealPacket(fullPacket);
            const sealedFlags = sealedPacket.readUInt32BE(0);
            const sealedLength = sealedPacket.readUInt32BE(4);

            assert.equal(sealedFlags & ECFlag.ENCRYPTED, ECFlag.ENCRYPTED);
            assert.equal(sealedLength, body.length + 16);

            const { clearFlags, body: decryptedBody } = serverSession.unsealPacket(sealedFlags, sealedPacket.subarray(8));
            assert.equal(clearFlags, ECFlag.PROTOCOL_MARKER | ECFlag.ZLIB);
            assert.equal(decryptedBody.equals(body), true);
         });

         it("increments counters and handles sequential packet streams", () => {
            const { clientSession, serverSession } = setupSession(cipher.id);
            for (let i = 0; i < 5; i++) {
               const msg = Buffer.from(`Message sequence number ${i}`);
               const sealed = clientSession.sealBody(msg);
               const unsealed = serverSession.unsealBody(sealed);
               assert.equal(unsealed.equals(msg), true);
            }
         });

         it("rejects tampered ciphertext with an authentication error", () => {
            const { clientSession, serverSession } = setupSession(cipher.id);
            const plaintext = Buffer.from("Sensitive payload");
            const sealed = clientSession.sealBody(plaintext);

            // Tamper with one byte of ciphertext
            sealed[0] = (sealed[0] ?? 0) ^ 0x42;

            assert.throws(() => {
               serverSession.unsealBody(sealed);
            }, /unable to authenticate data|bad decrypt/i);
         });
      });
   }
});
