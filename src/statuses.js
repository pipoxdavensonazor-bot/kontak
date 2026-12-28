// v33: Estati (WhatsApp-style 24h statuses: text, image, video)
// Routes (all require Authorization: Bearer <session>):
//   GET    /statuses          -> list visible non-expired statuses
//   POST   /statuses          -> create a status (expires in 24h)
//   POST   /statuses/:id/view -> mark status as viewed
//   DELETE /statuses/:id      -> delete own status (+ views + R2 media)

import { sessionUser } from "./session.js";
import { MEDIA_ID, shareConversation } from "./media.js";

const STATUS_TTL_MS = 24 * 3600 * 1000;
const STATUS_ID = /^[a-f0-9]{32}$/;
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
const VALID_KINDS = new Set(["text", "image", "video"]);
const VALID_VIS = new Set(["all", "contacts"]);

const json = (body, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

function randomId() {
  return [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function deleteStatusMedia(env, mediaKey) {
  if (!mediaKey) return;
  try {
    const m = await env.DB.prepare("SELECT r2_key FROM media WHERE id = ?").bind(mediaKey).first();
    if (m && m.r2_key && env.MEDIA) {
      await env.MEDIA.delete(m.r2_key).catch(() => {});
    }
    await env.DB.prepare("DELETE FROM media WHERE id = ?").bind(mediaKey).run();
  } catch {}
}

async function cleanupExpired(env, now) {
  try {
    const expired = await env.DB.prepare(
      "SELECT id, media_key FROM statuses WHERE expires_at <= ? LIMIT 50"
    ).bind(now).all();
    const rows = expired.results || [];
    if (!rows.length) return;
    for (const r of rows) {
      if (r.media_key) await deleteStatusMedia(env, r.media_key);
      await env.DB.prepare("DELETE FROM status_views WHERE status_id = ?").bind(r.id).run();
      await env.DB.prepare("DELETE FROM statuses WHERE id = ?").bind(r.id).run();
    }
  } catch {}
}

export async function handleStatuses(request, env, url) {
  const userId = await sessionUser(request, env);
  if (!userId) return json({ error: "auth" }, 401);

  const now = Date.now();

  // GET /statuses
  if (url.pathname === "/statuses" && request.method === "GET") {
    await cleanupExpired(env, now);
    const res = await env.DB.prepare(
      "SELECT s.id, s.user_id, s.kind, s.text_content, s.bg_color, s.media_key, s.media_mime, s.media_size, " +
      "s.visibility, s.created_at, s.expires_at, u.name AS author_name, u.phone AS author_phone, u.avatar_key AS author_avatar_key, " +
      "(SELECT COUNT(*) FROM status_views sv WHERE sv.status_id = s.id) AS view_count, " +
      "EXISTS (SELECT 1 FROM status_views sv WHERE sv.status_id = s.id AND sv.viewer_id = ?) AS viewed_by_me " +
      "FROM statuses s JOIN users u ON u.id = s.user_id " +
      "WHERE s.expires_at > ? AND (" +
      "  s.user_id = ? OR s.visibility = 'all' OR (" +
      "    s.visibility = 'contacts' AND EXISTS (" +
      "      SELECT 1 FROM conversations c WHERE (" +
      "        (COALESCE(c.is_group, 0) = 0 AND ((c.user_a = s.user_id AND c.user_b = ?) OR (c.user_b = s.user_id AND c.user_a = ?))) OR " +
      "        (c.is_group = 1 AND (c.user_a = s.user_id OR EXISTS (SELECT 1 FROM members m1 WHERE m1.conv_id = c.id AND m1.user_id = s.user_id)) " +
      "         AND (c.user_a = ? OR EXISTS (SELECT 1 FROM members m2 WHERE m2.conv_id = c.id AND m2.user_id = ?)))" +
      "      )" +
      "    )" +
      "  )" +
      ") ORDER BY s.created_at DESC LIMIT 200"
    ).bind(userId, now, userId, userId, userId, userId, userId).all();

    const rows = res.results || [];
    const ownIds = rows.filter((r) => Number(r.user_id) === Number(userId)).map((r) => r.id);
    const viewersByStatus = new Map();
    if (ownIds.length) {
      const placeholders = ownIds.map(() => "?").join(",");
      const vRes = await env.DB.prepare(
        "SELECT sv.status_id, sv.viewer_id, sv.viewed_at, u.name AS viewer_name " +
        "FROM status_views sv JOIN users u ON u.id = sv.viewer_id " +
        "WHERE sv.status_id IN (" + placeholders + ") ORDER BY sv.viewed_at DESC"
      ).bind(...ownIds).all();
      for (const v of vRes.results || []) {
        if (!viewersByStatus.has(v.status_id)) viewersByStatus.set(v.status_id, []);
        viewersByStatus.get(v.status_id).push({
          id: Number(v.viewer_id),
          name: v.viewer_name || "Kontak",
          viewed_at: Number(v.viewed_at)
        });
      }
    }

    const statuses = rows.map((r) => ({
      id: r.id,
      user_id: Number(r.user_id),
      kind: r.kind,
      text_content: r.text_content || "",
      bg_color: r.bg_color || "#0C1C36",
      media_key: r.media_key || null,
      media_mime: r.media_mime || null,
      media_size: Number(r.media_size) || 0,
      visibility: r.visibility,
      created_at: Number(r.created_at),
      expires_at: Number(r.expires_at),
      author_name: r.author_name || "Kontak",
      author_phone: r.author_phone || "",
      author_avatar_key: r.author_avatar_key || null,
      view_count: Number(r.view_count) || 0,
      viewed_by_me: !!r.viewed_by_me,
      viewers: Number(r.user_id) === Number(userId) ? (viewersByStatus.get(r.id) || []) : undefined
    }));

    return json({ statuses });
  }

  // POST /statuses
  if (url.pathname === "/statuses" && request.method === "POST") {
    let body;
    try { body = await request.json(); } catch { return json({ error: "bad-json" }, 400); }
    const kind = String((body && body.kind) || "").trim();
    if (!VALID_KINDS.has(kind)) return json({ error: "bad-kind" }, 400);

    const textContent = String((body && body.text_content) || "").trim();
    if (textContent.length > 500) return json({ error: "text-too-long" }, 400);
    if (kind === "text" && !textContent) return json({ error: "empty-text" }, 400);

    const rawBg = String((body && body.bg_color) || "#0C1C36").trim();
    const bgColor = HEX_COLOR.test(rawBg) ? rawBg : "#0C1C36";

    const rawVis = String((body && body.visibility) || "all").trim();
    const visibility = VALID_VIS.has(rawVis) ? rawVis : null;
    if (!visibility) return json({ error: "bad-visibility" }, 400);

    let mediaKey = null;
    let mediaMime = null;
    let mediaSize = 0;

    if (kind === "image" || kind === "video") {
      const mk = String((body && body.media_key) || "").trim();
      if (!MEDIA_ID.test(mk)) return json({ error: "bad-media" }, 400);
      const mRow = await env.DB.prepare(
        "SELECT id, owner_id, kind, mime, size FROM media WHERE id = ?"
      ).bind(mk).first();
      if (!mRow || Number(mRow.owner_id) !== Number(userId)) return json({ error: "bad-media" }, 400);
      const expectedMediaKind = kind === "image" ? "photo" : "video";
      if (mRow.kind !== expectedMediaKind) return json({ error: "bad-media-kind" }, 400);
      mediaKey = mRow.id;
      mediaMime = mRow.mime;
      mediaSize = Number(mRow.size) || 0;
    }

    const id = randomId();
    const expiresAt = now + STATUS_TTL_MS;
    await env.DB.prepare(
      "INSERT INTO statuses (id, user_id, kind, text_content, bg_color, media_key, media_mime, media_size, visibility, created_at, expires_at) " +
      "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).bind(id, userId, kind, textContent, bgColor, mediaKey, mediaMime, mediaSize, visibility, now, expiresAt).run();

    const author = await env.DB.prepare("SELECT name, phone, avatar_key FROM users WHERE id = ?").bind(userId).first();
    return json({
      id,
      user_id: Number(userId),
      kind,
      text_content: textContent,
      bg_color: bgColor,
      media_key: mediaKey,
      media_mime: mediaMime,
      media_size: mediaSize,
      visibility,
      created_at: now,
      expires_at: expiresAt,
      author_name: (author && author.name) || "Kontak",
      author_phone: (author && author.phone) || "",
      author_avatar_key: (author && author.avatar_key) || null,
      view_count: 0,
      viewed_by_me: false,
      viewers: []
    }, 201);
  }

  // POST /statuses/:id/view
  const mView = url.pathname.match(/^\/statuses\/([a-f0-9]{32})\/view$/);
  if (mView && request.method === "POST") {
    const id = mView[1];
    const st = await env.DB.prepare(
      "SELECT id, user_id, visibility, expires_at FROM statuses WHERE id = ?"
    ).bind(id).first();
    if (!st || Number(st.expires_at) <= now) return json({ error: "not-found" }, 404);
    const isOwner = Number(st.user_id) === Number(userId);
    if (!isOwner && st.visibility === "contacts") {
      if (!(await shareConversation(env, Number(st.user_id), Number(userId)))) {
        return json({ error: "not-found" }, 404);
      }
    }
    if (!isOwner) {
      await env.DB.prepare(
        "INSERT OR IGNORE INTO status_views (status_id, viewer_id, viewed_at) VALUES (?, ?, ?)"
      ).bind(id, userId, now).run();
    }
    const cnt = await env.DB.prepare("SELECT COUNT(*) AS n FROM status_views WHERE status_id = ?").bind(id).first();
    return json({ ok: true, view_count: Number(cnt && cnt.n) || 0 });
  }

  // DELETE /statuses/:id
  const mDel = url.pathname.match(/^\/statuses\/([a-f0-9]{32})$/);
  if (mDel && request.method === "DELETE") {
    const id = mDel[1];
    const st = await env.DB.prepare("SELECT id, user_id, media_key FROM statuses WHERE id = ?").bind(id).first();
    if (!st) return json({ error: "not-found" }, 404);
    if (Number(st.user_id) !== Number(userId)) return json({ error: "forbidden" }, 403);
    if (st.media_key) await deleteStatusMedia(env, st.media_key);
    await env.DB.prepare("DELETE FROM status_views WHERE status_id = ?").bind(id).run();
    await env.DB.prepare("DELETE FROM statuses WHERE id = ?").bind(id).run();
    return json({ ok: true });
  }

  return json({ error: "not-found" }, 404);
}
