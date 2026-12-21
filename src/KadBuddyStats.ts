import { ECTagNames } from "./ECTagNames.js";
import type { ECTag } from "./ECTags.js";

export interface KadBuddyServingStats {
   requests: bigint;
   offered: bigint;
   refusedFirewalled: bigint;
   refusedFull: bigint;
   refusedConflict: bigint;
   rateLimited: bigint;
   offersExpired: bigint;
   offersSuperseded: bigint;
   offersDuplicate: bigint;
   offersEvicted: bigint;
   refusedSameIp: bigint;
   requestsNatT: bigint;
   started: bigint;
   releasedExtra: bigint;
   ended: bigint;
   timedOut: bigint;
   seconds: bigint;
   callbacks: bigint;
   callbackBytes: bigint;
   callbacksNoBuddy: bigint;
   callbacksMismatched: bigint;
   callbacksRateLimited: bigint;
   reasks: bigint;
   reaskBytes: bigint;
   reasksNoBuddy: bigint;
   reasksMismatched: bigint;
   reasksMalformed: bigint;
   callbacksOverBudget: bigint;
   reasksOverBudget: bigint;
   relayBytesPeak: bigint;
   callbackRequestsPeak: bigint;
}

export interface KadBuddyOwnRendezvousStats {
   received: bigint;
   malformed: bigint;
   noSharedTransport: bigint;
   accepted: bigint;
   connected: bigint;
}

export interface KadBuddyRequestedRendezvousStats {
   started: bigint;
   sent: bigint;
   punched: bigint;
   fallbackDials: bigint;
   connected: bigint;
   timedOut: bigint;
   noRendezvous: bigint;
   failed: bigint;
}

export interface KadBuddyOwnStats {
   searches: bigint;
   searchesHeld: bigint;
   requests: bigint;
   requestsSkipped: bigint;
   offers: bigint;
   connectAttempts: bigint;
   connectFailures: bigint;
   connected: bigint;
   ended: bigint;
   timedOut: bigint;
   seconds: bigint;
   callbacks: bigint;
   reasks: bigint;
   neededSeconds: bigint;
   missingSeconds: bigint;
   rendezvous: KadBuddyOwnRendezvousStats;
   requestedRendezvous: KadBuddyRequestedRendezvousStats;
}

export interface KadBuddyNatTDirectServedStats {
   received: bigint;
   noSharedTransport: bigint;
   accepted: bigint;
   connected: bigint;
}

export interface KadBuddyNatTDirectRequestedStats {
   started: bigint;
   sent: bigint;
   punched: bigint;
   fallbackDials: bigint;
   connected: bigint;
   timedOut: bigint;
   failed: bigint;
}

export interface KadBuddyNatTDirectStats {
   served: KadBuddyNatTDirectServedStats;
   requested: KadBuddyNatTDirectRequestedStats;
}

/**
 * Kad Buddy & NAT-T rendezvous diagnostic counters carried in `EC_TAG_KAD_BUDDY`
 * (`0x2200`) on `EC_OP_STATS` replies (`MakeKadBuddyTag()` in `src/ExternalConn.cpp`).
 */
export interface KadBuddyStats {
   pending: bigint;
   serving: KadBuddyServingStats;
   own: KadBuddyOwnStats;
   nattDirect?: KadBuddyNatTDirectStats;
}

function parseServing(tag: ECTag): KadBuddyServingStats {
   const get = (name: ECTagNames): bigint => tag.childInt(name) ?? 0n;
   return {
      requests: get(ECTagNames.EC_TAG_KAD_BUDDY_SERVING_REQUESTS),
      offered: get(ECTagNames.EC_TAG_KAD_BUDDY_SERVING_OFFERED),
      refusedFirewalled: get(ECTagNames.EC_TAG_KAD_BUDDY_SERVING_REFUSED_FIREWALLED),
      refusedFull: get(ECTagNames.EC_TAG_KAD_BUDDY_SERVING_REFUSED_FULL),
      refusedConflict: get(ECTagNames.EC_TAG_KAD_BUDDY_SERVING_REFUSED_CONFLICT),
      rateLimited: get(ECTagNames.EC_TAG_KAD_BUDDY_SERVING_RATE_LIMITED),
      offersExpired: get(ECTagNames.EC_TAG_KAD_BUDDY_SERVING_OFFERS_EXPIRED),
      offersSuperseded: get(ECTagNames.EC_TAG_KAD_BUDDY_SERVING_OFFERS_SUPERSEDED),
      offersDuplicate: get(ECTagNames.EC_TAG_KAD_BUDDY_SERVING_OFFERS_DUPLICATE),
      offersEvicted: get(ECTagNames.EC_TAG_KAD_BUDDY_SERVING_OFFERS_EVICTED),
      refusedSameIp: get(ECTagNames.EC_TAG_KAD_BUDDY_SERVING_REFUSED_SAME_IP),
      requestsNatT: get(ECTagNames.EC_TAG_KAD_BUDDY_SERVING_REQUESTS_NATT),
      started: get(ECTagNames.EC_TAG_KAD_BUDDY_SERVING_STARTED),
      releasedExtra: get(ECTagNames.EC_TAG_KAD_BUDDY_SERVING_RELEASED_EXTRA),
      ended: get(ECTagNames.EC_TAG_KAD_BUDDY_SERVING_ENDED),
      timedOut: get(ECTagNames.EC_TAG_KAD_BUDDY_SERVING_TIMED_OUT),
      seconds: get(ECTagNames.EC_TAG_KAD_BUDDY_SERVING_SECONDS),
      callbacks: get(ECTagNames.EC_TAG_KAD_BUDDY_SERVING_CALLBACKS),
      callbackBytes: get(ECTagNames.EC_TAG_KAD_BUDDY_SERVING_CALLBACK_BYTES),
      callbacksNoBuddy: get(ECTagNames.EC_TAG_KAD_BUDDY_SERVING_CALLBACKS_NO_BUDDY),
      callbacksMismatched: get(ECTagNames.EC_TAG_KAD_BUDDY_SERVING_CALLBACKS_MISMATCHED),
      callbacksRateLimited: get(ECTagNames.EC_TAG_KAD_BUDDY_SERVING_CALLBACKS_RATE_LIMITED),
      reasks: get(ECTagNames.EC_TAG_KAD_BUDDY_SERVING_REASKS),
      reaskBytes: get(ECTagNames.EC_TAG_KAD_BUDDY_SERVING_REASK_BYTES),
      reasksNoBuddy: get(ECTagNames.EC_TAG_KAD_BUDDY_SERVING_REASKS_NO_BUDDY),
      reasksMismatched: get(ECTagNames.EC_TAG_KAD_BUDDY_SERVING_REASKS_MISMATCHED),
      reasksMalformed: get(ECTagNames.EC_TAG_KAD_BUDDY_SERVING_REASKS_MALFORMED),
      callbacksOverBudget: get(ECTagNames.EC_TAG_KAD_BUDDY_SERVING_CALLBACKS_OVER_BUDGET),
      reasksOverBudget: get(ECTagNames.EC_TAG_KAD_BUDDY_SERVING_REASKS_OVER_BUDGET),
      relayBytesPeak: get(ECTagNames.EC_TAG_KAD_BUDDY_SERVING_RELAY_BYTES_PEAK),
      callbackRequestsPeak: get(ECTagNames.EC_TAG_KAD_BUDDY_SERVING_CALLBACK_REQUESTS_PEAK),
   };
}

function parseOwn(tag: ECTag): KadBuddyOwnStats {
   const get = (name: ECTagNames): bigint => tag.childInt(name) ?? 0n;
   return {
      searches: get(ECTagNames.EC_TAG_KAD_BUDDY_OWN_SEARCHES),
      searchesHeld: get(ECTagNames.EC_TAG_KAD_BUDDY_OWN_SEARCHES_HELD),
      requests: get(ECTagNames.EC_TAG_KAD_BUDDY_OWN_REQUESTS),
      requestsSkipped: get(ECTagNames.EC_TAG_KAD_BUDDY_OWN_REQUESTS_SKIPPED),
      offers: get(ECTagNames.EC_TAG_KAD_BUDDY_OWN_OFFERS),
      connectAttempts: get(ECTagNames.EC_TAG_KAD_BUDDY_OWN_CONNECT_ATTEMPTS),
      connectFailures: get(ECTagNames.EC_TAG_KAD_BUDDY_OWN_CONNECT_FAILURES),
      connected: get(ECTagNames.EC_TAG_KAD_BUDDY_OWN_CONNECTED),
      ended: get(ECTagNames.EC_TAG_KAD_BUDDY_OWN_ENDED),
      timedOut: get(ECTagNames.EC_TAG_KAD_BUDDY_OWN_TIMED_OUT),
      seconds: get(ECTagNames.EC_TAG_KAD_BUDDY_OWN_SECONDS),
      callbacks: get(ECTagNames.EC_TAG_KAD_BUDDY_OWN_CALLBACKS),
      reasks: get(ECTagNames.EC_TAG_KAD_BUDDY_OWN_REASKS),
      neededSeconds: get(ECTagNames.EC_TAG_KAD_BUDDY_OWN_NEEDED_SECONDS),
      missingSeconds: get(ECTagNames.EC_TAG_KAD_BUDDY_OWN_MISSING_SECONDS),
      rendezvous: {
         received: get(ECTagNames.EC_TAG_KAD_BUDDY_OWN_RENDEZVOUS_RECEIVED),
         malformed: get(ECTagNames.EC_TAG_KAD_BUDDY_OWN_RENDEZVOUS_MALFORMED),
         noSharedTransport: get(ECTagNames.EC_TAG_KAD_BUDDY_OWN_RENDEZVOUS_NO_SHARED_TRANSPORT),
         accepted: get(ECTagNames.EC_TAG_KAD_BUDDY_OWN_RENDEZVOUS_ACCEPTED),
         connected: get(ECTagNames.EC_TAG_KAD_BUDDY_OWN_RENDEZVOUS_CONNECTED),
      },
      requestedRendezvous: {
         started: get(ECTagNames.EC_TAG_KAD_BUDDY_OWN_REQUESTED_RENDEZVOUS_STARTED),
         sent: get(ECTagNames.EC_TAG_KAD_BUDDY_OWN_REQUESTED_RENDEZVOUS_SENT),
         punched: get(ECTagNames.EC_TAG_KAD_BUDDY_OWN_REQUESTED_RENDEZVOUS_PUNCHED),
         fallbackDials: get(ECTagNames.EC_TAG_KAD_BUDDY_OWN_REQUESTED_RENDEZVOUS_FALLBACK_DIALS),
         connected: get(ECTagNames.EC_TAG_KAD_BUDDY_OWN_REQUESTED_RENDEZVOUS_CONNECTED),
         timedOut: get(ECTagNames.EC_TAG_KAD_BUDDY_OWN_REQUESTED_RENDEZVOUS_TIMED_OUT),
         noRendezvous: get(ECTagNames.EC_TAG_KAD_BUDDY_OWN_REQUESTED_RENDEZVOUS_NO_RENDEZVOUS),
         failed: get(ECTagNames.EC_TAG_KAD_BUDDY_OWN_REQUESTED_RENDEZVOUS_FAILED),
      },
   };
}

function parseNatTDirect(tag: ECTag): KadBuddyNatTDirectStats | undefined {
   if (
      tag.findChild(ECTagNames.EC_TAG_KAD_BUDDY_NATT_DIRECT_SERVED_RECEIVED) === undefined &&
      tag.findChild(ECTagNames.EC_TAG_KAD_BUDDY_NATT_DIRECT_REQUESTED_STARTED) === undefined
   ) {
      return undefined;
   }
   const get = (name: ECTagNames): bigint => tag.childInt(name) ?? 0n;
   return {
      served: {
         received: get(ECTagNames.EC_TAG_KAD_BUDDY_NATT_DIRECT_SERVED_RECEIVED),
         noSharedTransport: get(ECTagNames.EC_TAG_KAD_BUDDY_NATT_DIRECT_SERVED_NO_SHARED_TRANSPORT),
         accepted: get(ECTagNames.EC_TAG_KAD_BUDDY_NATT_DIRECT_SERVED_ACCEPTED),
         connected: get(ECTagNames.EC_TAG_KAD_BUDDY_NATT_DIRECT_SERVED_CONNECTED),
      },
      requested: {
         started: get(ECTagNames.EC_TAG_KAD_BUDDY_NATT_DIRECT_REQUESTED_STARTED),
         sent: get(ECTagNames.EC_TAG_KAD_BUDDY_NATT_DIRECT_REQUESTED_SENT),
         punched: get(ECTagNames.EC_TAG_KAD_BUDDY_NATT_DIRECT_REQUESTED_PUNCHED),
         fallbackDials: get(ECTagNames.EC_TAG_KAD_BUDDY_NATT_DIRECT_REQUESTED_FALLBACK_DIALS),
         connected: get(ECTagNames.EC_TAG_KAD_BUDDY_NATT_DIRECT_REQUESTED_CONNECTED),
         timedOut: get(ECTagNames.EC_TAG_KAD_BUDDY_NATT_DIRECT_REQUESTED_TIMED_OUT),
         failed: get(ECTagNames.EC_TAG_KAD_BUDDY_NATT_DIRECT_REQUESTED_FAILED),
      },
   };
}

export function parseKadBuddyStats(tag: ECTag | undefined): KadBuddyStats | undefined {
   if (!tag) {
      return undefined;
   }
   const nattDirect = parseNatTDirect(tag);
   return {
      pending: tag.childInt(ECTagNames.EC_TAG_KAD_BUDDY_PENDING) ?? 0n,
      serving: parseServing(tag),
      own: parseOwn(tag),
      ...(nattDirect ? { nattDirect } : {}),
   };
}
