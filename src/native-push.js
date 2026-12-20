// Native incoming-call push notifications for Android (FCM HTTP v1 high-priority)
// and iOS (APNs VoIP / PushKit). 100% Cloudflare Workers compatible (Web Crypto + fetch).

const te = new TextEncoder();

function b64url(input) {
  const bytes = typeof input === "string" ? te.encode(input) : new Uint8Array(input);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function pemToDer(pem) {
  const cleaned = String(pem || "")
    .replace(/\\n/g, "\n")
    .replace(/-----BEGIN [A-Z0-9 ]+-----/g, "")
    .replace(/-----END [A-Z0-9 ]+-----/g, "")
    .replace(/\s+/g, "");
  const bin = atob(cleaned);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// Short in-memory token caches per isolate (safe in Cloudflare Workers)
let fcmTokenCache = { key: "", token: "", expiresAt: 0 };
let apnsJwtCache = { key: "", jwt: "", expiresAt: 0 };

export function _resetNativePushCaches() {
  fcmTokenCache = { key: "", token: "", expiresAt: 0 };
  apnsJwtCache = { key: "", jwt: "", expiresAt: 0 };
}

async function signRs256Jwt(payload, privateKeyPem) {
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const body = b64url(JSON.stringify(payload));
  const input = header + "." + body;
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToDer(privateKeyPem),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, te.encode(input));
  return input + "." + b64url(sig);
}

async function signEs256Jwt(headerObj, payloadObj, privateKeyPem) {
  const header = b64url(JSON.stringify(headerObj));
  const body = b64url(JSON.stringify(payloadObj));
  const input = header + "." + body;
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToDer(privateKeyPem),
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"]
  );
  // Web Crypto ECDSA returns IEEE P1363 (r || s), which is the exact JWS ES256 format.
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, te.encode(input));
  return input + "." + b64url(sig);
}

async function getFcmAccessToken(env, fetchImpl) {
  const cacheKey = env.FCM_PROJECT_ID + "|" + env.FCM_CLIENT_EMAIL;
  const now = Date.now();
  if (fcmTokenCache.key === cacheKey && fcmTokenCache.token && now < fcmTokenCache.expiresAt - 60000) {
    return fcmTokenCache.token;
  }
  const iat = Math.floor(now / 1000);
  const assertion = await signRs256Jwt(
    {
      iss: env.FCM_CLIENT_EMAIL,
      scope: "https://www.googleapis.com/auth/firebase.messaging",
      aud: "https://oauth2.googleapis.com/token",
      iat,
      exp: iat + 3600,
    },
    env.FCM_PRIVATE_KEY
  );
  const res = await fetchImpl("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: "grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=" + encodeURIComponent(assertion),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error("fcm-oauth-" + res.status + (text ? ":" + text.slice(0, 120) : ""));
  }
  const json = await res.json();
  const expiresIn = Number(json.expires_in) || 3600;
  fcmTokenCache = {
    key: cacheKey,
    token: json.access_token,
    expiresAt: now + expiresIn * 1000,
  };
  return json.access_token;
}

async function getApnsJwt(env) {
  const cacheKey = env.APNS_TEAM_ID + "|" + env.APNS_KEY_ID;
  const now = Date.now();
  if (apnsJwtCache.key === cacheKey && apnsJwtCache.jwt && now < apnsJwtCache.expiresAt) {
    return apnsJwtCache.jwt;
  }
  const iat = Math.floor(now / 1000);
  const jwt = await signEs256Jwt(
    { alg: "ES256", kid: env.APNS_KEY_ID },
    { iss: env.APNS_TEAM_ID, iat },
    env.APNS_PRIVATE_KEY
  );
  // Apple requires rotating the provider token at least once per hour; refresh at 50 min.
  apnsJwtCache = { key: cacheKey, jwt, expiresAt: now + 50 * 60 * 1000 };
  return jwt;
}

function normalizeData(data) {
  return {
    kind: String(data.kind || "call"),
    callId: String(data.callId || ""),
    fromId: String(data.fromId ?? ""),
    fromName: String(data.fromName || ""),
    mode: String(data.mode || "audio"),
    ts: String(data.ts || Date.now()),
  };
}

export async function sendFcmPush(deviceToken, data, env, fetchImpl = fetch) {
  if (env && env.NATIVE_PUSH_FAKE === "1") {
    return { ok: true, fake: true, platform: "android_fcm", token: deviceToken };
  }
  if (!env || !env.FCM_PROJECT_ID || !env.FCM_CLIENT_EMAIL || !env.FCM_PRIVATE_KEY) {
    return { ok: false, skipped: true, reason: "fcm-unconfigured", platform: "android_fcm", token: deviceToken };
  }
  const accessToken = await getFcmAccessToken(env, fetchImpl);
  const url = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(env.FCM_PROJECT_ID)}/messages:send`;
  const res = await fetchImpl(url, {
    method: "POST",
    headers: {
      Authorization: "Bearer " + accessToken,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      message: {
        token: deviceToken,
        data: normalizeData(data),
        android: {
          priority: "HIGH",
          ttl: "45s",
        },
      },
    }),
  });
  if (res.ok) {
    return { ok: true, status: res.status, platform: "android_fcm", token: deviceToken };
  }
  const text = await res.text().catch(() => "");
  const stale = res.status === 404 || /UNREGISTERED|registration-token-not-registered/i.test(text);
  return { ok: false, status: res.status, stale, error: text.slice(0, 200), platform: "android_fcm", token: deviceToken };
}

export async function sendApnsVoipPush(row, data, env, fetchImpl = fetch) {
  const token = row.token;
  if (env && env.NATIVE_PUSH_FAKE === "1") {
    return { ok: true, fake: true, platform: "ios_voip", token };
  }
  if (!env || !env.APNS_KEY_ID || !env.APNS_TEAM_ID || !env.APNS_PRIVATE_KEY) {
    return { ok: false, skipped: true, reason: "apns-unconfigured", platform: "ios_voip", token };
  }
  const jwt = await getApnsJwt(env);
  const bundleId = row.bundle_id || env.APNS_BUNDLE_ID || "com.klirline.kontak";
  const host = Number(row.sandbox) ? "https://api.sandbox.push.apple.com" : "https://api.push.apple.com";
  const expiration = Math.floor(Date.now() / 1000) + 45;
  const payload = normalizeData(data);
  const res = await fetchImpl(`${host}/3/device/${encodeURIComponent(token)}`, {
    method: "POST",
    headers: {
      authorization: "bearer " + jwt,
      "apns-push-type": "voip",
      "apns-priority": "10",
      "apns-topic": bundleId + ".voip",
      "apns-expiration": String(expiration),
      "content-type": "application/json",
    },
    body: JSON.stringify({
      aps: {},
      kind: payload.kind,
      callId: payload.callId,
      fromId: Number(payload.fromId) || 0,
      fromName: payload.fromName,
      mode: payload.mode,
      ts: Number(payload.ts) || Date.now(),
    }),
  });
  if (res.ok) {
    return { ok: true, status: res.status, platform: "ios_voip", token };
  }
  const text = await res.text().catch(() => "");
  const stale = res.status === 410 || (res.status === 400 && /BadDeviceToken|Unregistered/i.test(text));
  return { ok: false, status: res.status, stale, error: text.slice(0, 200), platform: "ios_voip", token };
}

export async function sendNativeCallPush(db, userId, data, env, options = {}) {
  if (!db || !userId || userId < 0) {
    return { sent: 0, skipped: 0, staleRemoved: 0, results: [] };
  }
  const fetchImpl = options.fetch || fetch;
  let rows = [];
  try {
    const q = await db
      .prepare("SELECT platform, token, bundle_id, sandbox FROM device_tokens WHERE user_id = ?")
      .bind(userId)
      .all();
    rows = q.results || [];
  } catch (e) {
    console.error("native-push-query", e);
    return { sent: 0, skipped: 0, staleRemoved: 0, results: [] };
  }
  if (!rows.length) return { sent: 0, skipped: 0, staleRemoved: 0, results: [] };

  const results = await Promise.all(
    rows.map(async (row) => {
      try {
        if (row.platform === "android_fcm") {
          return await sendFcmPush(row.token, data, env, fetchImpl);
        }
        if (row.platform === "ios_voip") {
          return await sendApnsVoipPush(row, data, env, fetchImpl);
        }
        return { ok: false, skipped: true, reason: "unknown-platform", platform: row.platform, token: row.token };
      } catch (e) {
        console.error("native-push-send", row.platform, e);
        return { ok: false, error: String((e && e.message) || e), platform: row.platform, token: row.token };
      }
    })
  );

  const staleTokens = results.filter((r) => r && r.stale && r.token).map((r) => r.token);
  for (const token of staleTokens) {
    try {
      await db.prepare("DELETE FROM device_tokens WHERE token = ?").bind(token).run();
    } catch (e) {
      console.error("native-push-delete-stale", e);
    }
  }

  return {
    sent: results.filter((r) => r && r.ok).length,
    skipped: results.filter((r) => r && r.skipped).length,
    staleRemoved: staleTokens.length,
    results,
  };
}

export async function sendNativeCallCancel(db, userId, data, env, options = {}) {
  return sendNativeCallPush(
    db,
    userId,
    {
      ...data,
      kind: data && data.kind === "call_answered" ? "call_answered" : "call_cancel",
    },
    env,
    options
  );
}
