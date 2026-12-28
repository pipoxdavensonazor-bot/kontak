// Voice notes, photos, videos, and profile avatars: bytes in R2 (env.MEDIA), metadata in D1 `media`.
// Upload:   POST /media?convId=N&kind=voice|photo|video&duration=ms  (Authorization: Bearer <session>)
//           POST /media?scope=status&kind=photo|video                (Authorization: Bearer <session>)
//           POST /avatar                                             (Authorization: Bearer <session>)
//           DELETE /avatar                                           (Authorization: Bearer <session>)
// Download: GET  /media/<id>                                         (Authorization: Bearer <session> or ?token=<session>)
// Supports HTTP Range (206 Partial Content) for <video> playback on iOS/Android.

import { sessionUser, sha256 } from "./session.js";
export { sessionUser };

export const MEDIA_LIMITS = {
  voice: { maxBytes: 1_500_000, maxDurationMs: 125_000, types: ["audio/webm", "audio/ogg", "audio/mp4", "audio/aac", "audio/mpeg"] },
  photo: { maxBytes: 1_500_000, maxDurationMs: 0, types: ["image/jpeg", "image/webp", "image/png"] },
  video: { maxBytes: 20_000_000, maxDurationMs: 0, types: ["video/mp4", "video/webm", "video/quicktime"] },
  avatar: { maxBytes: 1_500_000, maxDurationMs: 0, types: ["image/jpeg", "image/webp", "image/png"] }
};

export const MEDIA_ID = /^[a-f0-9]{32}$/;

export function mediaLabel(kind, durationMs) {
  if (kind === "voice") {
    const s = Math.max(1, Math.round((Number(durationMs) || 0) / 1000));
    return "🎤 Not vokal (" + Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0") + ")";
  }
  if (kind === "video") return "🎬 Videyo";
  return "📷 Foto";
}

export async function isMember(env, convId, userId) {
  const row = await env.DB.prepare(
    "SELECT 1 AS ok FROM conversations c WHERE c.id = ? AND (" +
    "(COALESCE(c.is_group, 0) = 0 AND (c.user_a = ? OR c.user_b = ?)) OR " +
    "(c.is_group = 1 AND (c.user_a = ? OR EXISTS (SELECT 1 FROM members m WHERE m.conv_id = c.id AND m.user_id = ?))))"
  ).bind(convId, userId, userId, userId, userId).first();
  return !!row;
}

export async function shareConversation(env, userA, userB) {
  if (Number(userA) === Number(userB)) return true;
  const row = await env.DB.prepare(
    "SELECT 1 AS ok FROM conversations c WHERE (" +
    "(COALESCE(c.is_group, 0) = 0 AND ((c.user_a = ? AND c.user_b = ?) OR (c.user_a = ? AND c.user_b = ?))) OR " +
    "(c.is_group = 1 AND (c.user_a = ? OR EXISTS (SELECT 1 FROM members m1 WHERE m1.conv_id = c.id AND m1.user_id = ?)) " +
    "AND (c.user_a = ? OR EXISTS (SELECT 1 FROM members m2 WHERE m2.conv_id = c.id AND m2.user_id = ?)))) LIMIT 1"
  ).bind(userA, userB, userB, userA, userA, userA, userB, userB).first();
  return !!row;
}

async function canReadStatusMedia(env, mediaId, userId) {
  const st = await env.DB.prepare(
    "SELECT user_id, visibility, expires_at FROM statuses WHERE media_key = ? AND expires_at > ? LIMIT 1"
  ).bind(mediaId, Date.now()).first();
  if (!st) return false;
  if (Number(st.user_id) === Number(userId)) return true;
  if (st.visibility === "all") return true;
  if (st.visibility === "contacts") return shareConversation(env, Number(st.user_id), Number(userId));
  return false;
}

async function mediaSessionUser(request, env, url) {
  const fromHeader = await sessionUser(request, env);
  if (fromHeader) return fromHeader;
  if (request.method === "GET" || request.method === "HEAD") {
    const qToken = url.searchParams.get("token");
    if (qToken) {
      const row = await env.DB.prepare(
        "SELECT user_id FROM sessions WHERE token_hash = ? AND expires_at > ?"
      ).bind(await sha256(qToken), Date.now()).first();
      return row ? Number(row.user_id) : null;
    }
  }
  return null;
}

export function parseByteRange(rangeHeader, totalSize) {
  if (!rangeHeader || !Number.isFinite(totalSize) || totalSize <= 0) return null;
  const m = String(rangeHeader).trim().match(/^bytes=(\d*)-(\d*)$/i);
  if (!m) return { invalid: true };
  const startStr = m[1];
  const endStr = m[2];
  if (startStr === "" && endStr === "") return { invalid: true };
  let start, end;
  if (startStr === "") {
    const suffix = Number(endStr);
    if (!Number.isFinite(suffix) || suffix <= 0) return { invalid: true };
    start = Math.max(0, totalSize - suffix);
    end = totalSize - 1;
  } else {
    start = Number(startStr);
    end = endStr === "" ? totalSize - 1 : Math.min(Number(endStr), totalSize - 1);
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= totalSize || start > end) {
    return { invalid: true };
  }
  return { start, end, length: end - start + 1 };
}

const json = (body, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

function randomId() {
  return [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function deleteMediaRow(env, mediaId) {
  if (!mediaId) return;
  try {
    const row = await env.DB.prepare("SELECT r2_key FROM media WHERE id = ?").bind(mediaId).first();
    if (row && row.r2_key && env.MEDIA) {
      await env.MEDIA.delete(row.r2_key).catch(() => {});
    }
    await env.DB.prepare("DELETE FROM media WHERE id = ?").bind(mediaId).run();
  } catch {}
}

async function ensureAvatarColumn(env) {
  try { await env.DB.prepare("ALTER TABLE users ADD COLUMN avatar_key TEXT").run(); } catch {}
}

export async function handleAvatar(request, env) {
  if (!env.MEDIA) return json({ error: "media-off" }, 503);
  const userId = await sessionUser(request, env);
  if (!userId) return json({ error: "auth" }, 401);
  await ensureAvatarColumn(env);

  if (request.method === "POST") {
    const limits = MEDIA_LIMITS.avatar;
    const mime = String(request.headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase();
    if (!limits.types.includes(mime)) return json({ error: "bad-type" }, 415);
    const declared = Number(request.headers.get("Content-Length") || 0);
    if (declared > limits.maxBytes) return json({ error: "too-big" }, 413);

    const bytes = await request.arrayBuffer();
    if (!bytes.byteLength) return json({ error: "empty" }, 400);
    if (bytes.byteLength > limits.maxBytes) return json({ error: "too-big" }, 413);

    const prev = await env.DB.prepare("SELECT avatar_key FROM users WHERE id = ?").bind(userId).first();
    const id = randomId();
    const key = "a/" + userId + "/" + id;
    await env.MEDIA.put(key, bytes, { httpMetadata: { contentType: mime } });
    await env.DB.prepare(
      "INSERT INTO media (id, conv_id, owner_id, message_id, kind, mime, size, duration_ms, r2_key, created_at) VALUES (?, 0, ?, NULL, 'avatar', ?, ?, 0, ?, ?)"
    ).bind(id, userId, mime, bytes.byteLength, key, Date.now()).run();
    await env.DB.prepare("UPDATE users SET avatar_key = ?, photo = '' WHERE id = ?").bind(id, userId).run();
    if (prev && prev.avatar_key && prev.avatar_key !== id) {
      await deleteMediaRow(env, prev.avatar_key);
    }
    return json({ ok: true, avatarKey: id, avatar_key: id }, 201);
  }

  if (request.method === "DELETE") {
    const prev = await env.DB.prepare("SELECT avatar_key FROM users WHERE id = ?").bind(userId).first();
    if (prev && prev.avatar_key) {
      await deleteMediaRow(env, prev.avatar_key);
    }
    await env.DB.prepare("UPDATE users SET avatar_key = NULL, photo = '' WHERE id = ?").bind(userId).run();
    return json({ ok: true, avatarKey: null, avatar_key: null });
  }

  return json({ error: "method-not-allowed" }, 405);
}

export async function handleMedia(request, env, url) {
  if (!env.MEDIA) return json({ error: "media-off" }, 503);
  const userId = await mediaSessionUser(request, env, url);
  if (!userId) return json({ error: "auth" }, 401);

  if (url.pathname === "/media" && request.method === "POST") {
    const scope = url.searchParams.get("scope");
    if (scope === "avatar") {
      return handleAvatar(request, env);
    }
    const isStatus = scope === "status";
    const rawKind = url.searchParams.get("kind");
    const kind = rawKind === "image" && isStatus ? "photo" : rawKind;
    const limits = MEDIA_LIMITS[kind];
    if (!limits || kind === "avatar") return json({ error: "bad-input" }, 400);

    let convId = 0;
    if (isStatus) {
      if (kind !== "photo" && kind !== "video") return json({ error: "bad-input" }, 400);
    } else {
      if (kind !== "voice" && kind !== "photo" && kind !== "video") return json({ error: "bad-input" }, 400);
      convId = Number(url.searchParams.get("convId"));
      if (!Number.isInteger(convId) || convId <= 0) return json({ error: "bad-input" }, 400);
    }

    const mime = String(request.headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase();
    if (!limits.types.includes(mime)) return json({ error: "bad-type" }, 415);
    const declared = Number(request.headers.get("Content-Length") || 0);
    if (declared > limits.maxBytes) return json({ error: "too-big" }, 413);
    let durationMs = Math.round(Number(url.searchParams.get("duration")) || 0);
    if (kind === "voice") {
      if (durationMs <= 0) durationMs = 1000;
      if (durationMs > limits.maxDurationMs) return json({ error: "too-long" }, 413);
    } else durationMs = 0;

    if (!isStatus && !(await isMember(env, convId, userId))) return json({ error: "no-conv" }, 403);

    const bytes = await request.arrayBuffer();
    if (!bytes.byteLength) return json({ error: "empty" }, 400);
    if (bytes.byteLength > limits.maxBytes) return json({ error: "too-big" }, 413);

    const id = randomId();
    const key = isStatus ? ("s/" + userId + "/" + id) : ("c" + convId + "/" + id);
    await env.MEDIA.put(key, bytes, { httpMetadata: { contentType: mime } });
    await env.DB.prepare(
      "INSERT INTO media (id, conv_id, owner_id, message_id, kind, mime, size, duration_ms, r2_key, created_at) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?)"
    ).bind(id, convId, userId, kind, mime, bytes.byteLength, durationMs, key, Date.now()).run();
    return json({ id, kind, mime, size: bytes.byteLength, durationMs }, 201);
  }

  const m = url.pathname.match(/^\/media\/([a-f0-9]{32})$/);
  if (m && (request.method === "GET" || request.method === "HEAD")) {
    const row = await env.DB.prepare("SELECT * FROM media WHERE id = ?").bind(m[1]).first();
    // Same answer for "missing" and "not yours" so ids cannot be probed.
    if (!row) return json({ error: "not-found" }, 404);
    const convId = Number(row.conv_id);
    let allowed = false;
    if (convId === 0) {
      if (row.kind === "avatar") {
        // Profile avatars are readable by any authenticated Kontak user.
        allowed = true;
      } else {
        allowed = Number(row.owner_id) === Number(userId) || await canReadStatusMedia(env, row.id, userId);
      }
    } else {
      allowed = await isMember(env, convId, userId);
    }
    if (!allowed) return json({ error: "not-found" }, 404);

    const totalSize = Number(row.size);
    const rangeHeader = request.headers.get("Range");
    const baseHeaders = {
      "Content-Type": row.mime,
      "Accept-Ranges": "bytes",
      "Cache-Control": "private, max-age=604800, immutable",
      "X-Content-Type-Options": "nosniff",
      "Content-Disposition": "inline"
    };

    if (rangeHeader) {
      const parsed = parseByteRange(rangeHeader, totalSize);
      if (!parsed || parsed.invalid) {
        return new Response(null, {
          status: 416,
          headers: { ...baseHeaders, "Content-Range": "bytes */" + totalSize }
        });
      }
      const obj = await env.MEDIA.get(row.r2_key, { range: { offset: parsed.start, length: parsed.length } });
      if (!obj) return json({ error: "not-found" }, 404);
      return new Response(request.method === "HEAD" ? null : obj.body, {
        status: 206,
        headers: {
          ...baseHeaders,
          "Content-Length": String(parsed.length),
          "Content-Range": "bytes " + parsed.start + "-" + parsed.end + "/" + totalSize
        }
      });
    }

    const obj = await env.MEDIA.get(row.r2_key);
    if (!obj) return json({ error: "not-found" }, 404);
    return new Response(request.method === "HEAD" ? null : obj.body, {
      status: 200,
      headers: {
        ...baseHeaders,
        "Content-Length": String(totalSize)
      }
    });
  }
  return json({ error: "not-found" }, 404);
}
