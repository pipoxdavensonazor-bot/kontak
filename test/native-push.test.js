import { describe, it, expect } from "vitest";
import { env } from "cloudflare:test";
import { register } from "./helpers.js";
import {
  sendFcmPush,
  sendApnsVoipPush,
  sendNativeCallPush,
  sendNativeCallCancel,
  _resetNativePushCaches,
} from "../src/native-push.js";

async function genPkcs8Pem(alg) {
  const pair = await crypto.subtle.generateKey(alg, true, ["sign", "verify"]);
  const pkcs8 = await crypto.subtle.exportKey("pkcs8", pair.privateKey);
  const bytes = new Uint8Array(pkcs8);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return "-----BEGIN PRIVATE KEY-----\n" + btoa(bin) + "\n-----END PRIVATE KEY-----";
}

describe("native push tokens & delivery (v30)", () => {
  it("applies migration 0008_device_tokens with unique token and user index", async () => {
    const info = await env.DB.prepare("PRAGMA table_info(device_tokens)").all();
    const cols = (info.results || []).map((r) => r.name);
    expect(cols).toEqual(
      expect.arrayContaining(["id", "user_id", "platform", "token", "bundle_id", "sandbox", "created_at", "updated_at"])
    );
    const idxs = await env.DB.prepare("PRAGMA index_list(device_tokens)").all();
    expect((idxs.results || []).some((r) => r.name === "idx_device_tokens_user_id")).toBe(true);
  });

  it("validates and stores nativePushSubscribe / nativePushUnsubscribe over WS", async () => {
    const alice = await register("AliceNative");

    // Invalid platform rejected
    const badPlat = await alice.request(
      { type: "nativePushSubscribe", platform: "windows", token: "tok_1234567890" },
      "native-push-ok"
    );
    expect(badPlat.type).toBe("error");

    // Too-short token rejected
    const shortTok = await alice.request(
      { type: "nativePushSubscribe", platform: "android_fcm", token: "abc" },
      "native-push-ok"
    );
    expect(shortTok.type).toBe("error");

    // Valid Android FCM token stored
    const okFcm = await alice.request(
      { type: "nativePushSubscribe", platform: "android_fcm", token: "fcm_token_alice_1234567890" },
      "native-push-ok"
    );
    expect(okFcm.type).toBe("native-push-ok");
    expect(okFcm.platform).toBe("android_fcm");

    // Valid iOS VoIP token stored with bundleId + sandbox
    const okIos = await alice.request(
      {
        type: "nativePushSubscribe",
        platform: "ios_voip",
        token: "apns_voip_token_alice_abcdef1234",
        bundleId: "com.klirline.kontak",
        sandbox: true,
      },
      "native-push-ok"
    );
    expect(okIos.type).toBe("native-push-ok");
    expect(okIos.platform).toBe("ios_voip");

    const rows = await env.DB.prepare(
      "SELECT platform, token, bundle_id, sandbox FROM device_tokens WHERE user_id = ? ORDER BY platform"
    ).bind(alice.user.id).all();
    expect(rows.results).toHaveLength(2);
    expect(rows.results[0]).toMatchObject({ platform: "android_fcm", token: "fcm_token_alice_1234567890", sandbox: 0 });
    expect(rows.results[1]).toMatchObject({
      platform: "ios_voip",
      token: "apns_voip_token_alice_abcdef1234",
      bundle_id: "com.klirline.kontak",
      sandbox: 1,
    });

    // Unsubscribe removes only that token
    const unsub = await alice.request(
      { type: "nativePushUnsubscribe", token: "fcm_token_alice_1234567890" },
      "native-push-unsubscribed"
    );
    expect(unsub.type).toBe("native-push-unsubscribed");

    const after = await env.DB.prepare("SELECT token FROM device_tokens WHERE user_id = ?").bind(alice.user.id).all();
    expect(after.results.map((r) => r.token)).toEqual(["apns_voip_token_alice_abcdef1234"]);

    alice.close();
  });

  it("handles NATIVE_PUSH_FAKE=1 and unconfigured env cleanly", async () => {
    const bob = await register("BobNative");
    await bob.request({ type: "nativePushSubscribe", platform: "android_fcm", token: "bob_fcm_tok_987654321" }, "native-push-ok");
    await bob.request({ type: "nativePushSubscribe", platform: "ios_voip", token: "bob_ios_tok_987654321" }, "native-push-ok");

    // Unconfigured env -> skipped without throwing
    const unconf = await sendNativeCallPush(
      env.DB,
      bob.user.id,
      { callId: "call-1", fromId: 99, fromName: "Marie", mode: "audio", kind: "call" },
      {}
    );
    expect(unconf.sent).toBe(0);
    expect(unconf.skipped).toBe(2);
    expect(unconf.results.map((r) => r.reason).sort()).toEqual(["apns-unconfigured", "fcm-unconfigured"]);

    // NATIVE_PUSH_FAKE=1 -> succeeds with fake: true
    const fakeRes = await sendNativeCallPush(
      env.DB,
      bob.user.id,
      { callId: "call-1", fromId: 99, fromName: "Marie", mode: "video", kind: "call" },
      { NATIVE_PUSH_FAKE: "1" }
    );
    expect(fakeRes.sent).toBe(2);
    expect(fakeRes.results.every((r) => r.ok && r.fake)).toBe(true);

    const fakeCancel = await sendNativeCallCancel(
      env.DB,
      bob.user.id,
      { callId: "call-1", fromId: 99, fromName: "Marie" },
      { NATIVE_PUSH_FAKE: "1" }
    );
    expect(fakeCancel.sent).toBe(2);

    bob.close();
  });

  it("signs real RS256/ES256 JWTs, sends correct payloads, and removes stale tokens from D1", async () => {
    _resetNativePushCaches();
    const rsaPem = await genPkcs8Pem({
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    });
    const ecPem = await genPkcs8Pem({ name: "ECDSA", namedCurve: "P-256" });

    const claire = await register("ClaireNative");
    await claire.request({ type: "nativePushSubscribe", platform: "android_fcm", token: "claire_stale_fcm_token" }, "native-push-ok");
    await claire.request({ type: "nativePushSubscribe", platform: "ios_voip", token: "claire_stale_apns_token", sandbox: true }, "native-push-ok");

    const seenCalls = [];
    const mockFetch = async (url, init) => {
      seenCalls.push({ url: String(url), init });
      if (String(url).includes("oauth2.googleapis.com/token")) {
        return new Response(JSON.stringify({ access_token: "ya29.test-access-token", expires_in: 3600 }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (String(url).includes("fcm.googleapis.com")) {
        return new Response(JSON.stringify({ error: { status: "NOT_FOUND", message: "UNREGISTERED" } }), { status: 404 });
      }
      if (String(url).includes("push.apple.com")) {
        return new Response(JSON.stringify({ reason: "Unregistered" }), { status: 410 });
      }
      return new Response("ok", { status: 200 });
    };

    const fakeEnv = {
      FCM_PROJECT_ID: "kontak-test-proj",
      FCM_CLIENT_EMAIL: "fcm@kontak-test-proj.iam.gserviceaccount.com",
      FCM_PRIVATE_KEY: rsaPem,
      APNS_KEY_ID: "KEY1234567",
      APNS_TEAM_ID: "TEAM123456",
      APNS_PRIVATE_KEY: ecPem,
      APNS_BUNDLE_ID: "com.klirline.kontak",
    };

    const res = await sendNativeCallPush(
      env.DB,
      claire.user.id,
      { callId: "uuid-stale-1", fromId: 7, fromName: "Jean", mode: "audio", kind: "call" },
      fakeEnv,
      { fetch: mockFetch }
    );

    expect(res.sent).toBe(0);
    expect(res.staleRemoved).toBe(2);

    // Verify FCM request structure
    const fcmReq = seenCalls.find((c) => c.url.includes("fcm.googleapis.com"));
    expect(fcmReq).toBeDefined();
    const fcmBody = JSON.parse(fcmReq.init.body);
    expect(fcmBody.message.android).toEqual({ priority: "HIGH", ttl: "45s" });
    expect(fcmBody.message.data.kind).toBe("call");
    expect(fcmBody.message.data.callId).toBe("uuid-stale-1");
    expect(fcmBody.message.notification).toBeUndefined();

    // Verify APNs VoIP request structure (sandbox host + voip headers)
    const apnsReq = seenCalls.find((c) => c.url.includes("api.sandbox.push.apple.com"));
    expect(apnsReq).toBeDefined();
    expect(apnsReq.init.headers["apns-push-type"]).toBe("voip");
    expect(apnsReq.init.headers["apns-priority"]).toBe("10");
    expect(apnsReq.init.headers["apns-topic"]).toBe("com.klirline.kontak.voip");
    expect(apnsReq.init.headers.authorization).toMatch(/^bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);

    // Verify both stale tokens were automatically deleted from D1
    const remaining = await env.DB.prepare("SELECT token FROM device_tokens WHERE user_id = ?").bind(claire.user.id).all();
    expect(remaining.results).toHaveLength(0);

    // Also sanity-check direct helper exports return skipped when unconfigured
    expect((await sendFcmPush("tok", { kind: "call" }, {})).skipped).toBe(true);
    expect((await sendApnsVoipPush({ token: "tok" }, { kind: "call" }, {})).skipped).toBe(true);

    claire.close();
  });
});
