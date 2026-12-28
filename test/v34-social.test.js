import { describe, it, expect } from "vitest";
import { env } from "cloudflare:test";
import { call, register } from "./helpers.js";

const JPEG_A = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5]);
const JPEG_B = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9, 8, 7, 6, 5, 4]);
const MP4_BYTES = new Uint8Array(256).map((_, i) => i % 256);

describe("v34: avatars, replies, reactions, delete, status quick-reply, chat videos", () => {
  it("uploads, reads, replaces, and deletes R2 profile avatars and exposes avatarKey everywhere", async () => {
    // 401 without auth
    expect((await call("/avatar", { method: "POST", headers: { "Content-Type": "image/jpeg" }, body: JPEG_A })).status).toBe(401);
    expect((await call("/avatar", { method: "DELETE" })).status).toBe(401);

    const a = await register("Avata Alice");
    const b = await register("Avata Bob");

    // Rejects non-image
    const bad = await call("/avatar", {
      method: "POST",
      headers: { Authorization: "Bearer " + a.token, "Content-Type": "text/plain" },
      body: "nope"
    });
    expect(bad.status).toBe(415);

    // Upload first avatar
    const up1 = await call("/avatar", {
      method: "POST",
      headers: { Authorization: "Bearer " + a.token, "Content-Type": "image/jpeg" },
      body: JPEG_A
    });
    expect(up1.status).toBe(201);
    const d1 = await up1.json();
    expect(d1.avatarKey).toMatch(/^[a-f0-9]{32}$/);

    // Any authenticated user can read the avatar; unauthenticated gets 401
    expect((await call("/media/" + d1.avatarKey)).status).toBe(401);
    const dlSelf = await call("/media/" + d1.avatarKey, { headers: { Authorization: "Bearer " + a.token } });
    expect(dlSelf.status).toBe(200);
    expect(new Uint8Array(await dlSelf.arrayBuffer())).toEqual(JPEG_A);

    const dlOther = await call("/media/" + d1.avatarKey + "?token=" + encodeURIComponent(b.token));
    expect(dlOther.status).toBe(200);
    expect(new Uint8Array(await dlOther.arrayBuffer())).toEqual(JPEG_A);

    // Exposed in search, conversation, and statuses
    const search = await b.request({ type: "search", q: "Avata Alice" }, "search-results");
    expect(search.results.find((u) => u.id === a.user.id).avatarKey).toBe(d1.avatarKey);

    const conv = await b.request({ type: "getOrCreateConversation", peerId: a.user.id }, "conversation");
    expect(conv.peer.avatarKey).toBe(d1.avatarKey);

    const stRes = await call("/statuses", {
      method: "POST",
      headers: { Authorization: "Bearer " + a.token, "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "text", text_content: "Bonjou!", bg_color: "#1EBB62", visibility: "all" })
    });
    expect(stRes.status).toBe(201);
    const stList = await (await call("/statuses", { headers: { Authorization: "Bearer " + b.token } })).json();
    const aliceSt = stList.statuses.find((s) => s.user_id === a.user.id);
    expect(aliceSt.author_avatar_key).toBe(d1.avatarKey);

    // Replace avatar removes old media row
    const up2 = await call("/avatar", {
      method: "POST",
      headers: { Authorization: "Bearer " + a.token, "Content-Type": "image/jpeg" },
      body: JPEG_B
    });
    expect(up2.status).toBe(201);
    const d2 = await up2.json();
    expect(d2.avatarKey).not.toBe(d1.avatarKey);
    expect((await call("/media/" + d1.avatarKey, { headers: { Authorization: "Bearer " + a.token } })).status).toBe(404);
    expect((await call("/media/" + d2.avatarKey, { headers: { Authorization: "Bearer " + b.token } })).status).toBe(200);

    // Delete avatar clears avatar_key and removes R2 media
    const del = await call("/avatar", { method: "DELETE", headers: { Authorization: "Bearer " + a.token } });
    expect(del.status).toBe(200);
    expect((await del.json()).avatarKey).toBeNull();
    expect((await call("/media/" + d2.avatarKey, { headers: { Authorization: "Bearer " + a.token } })).status).toBe(404);

    a.close(); b.close();
  });

  it("supports message replies, emoji reactions (toggle + replace + whitelist), soft delete (author only), and statusRef", async () => {
    const a = await register("Chat Alice");
    const b = await register("Chat Bob");
    const conv = await a.request({ type: "getOrCreateConversation", peerId: b.user.id }, "conversation");
    const convId = conv.id;

    // 1. Send original message
    a.send({ type: "sendMessage", convId, body: "Gade sit la: https://kontak.klirline.com/", clientId: "m1" });
    const ack1 = await a.next("message-ack");
    await a.next("new-message");
    const got1 = await b.next("new-message");
    expect(got1.message.id).toBe(ack1.id);

    // 2. Reply to message 1
    b.send({ type: "sendMessage", convId, body: "Mèsi anpil!", replyToId: ack1.id, clientId: "m2" });
    const ack2 = await b.next("message-ack");
    await b.next("new-message");
    const got2 = await a.next("new-message");
    expect(got2.message.replyTo).toMatchObject({
      id: ack1.id,
      senderName: "Chat Alice",
      body: "Gade sit la: https://kontak.klirline.com/",
      deleted: false
    });

    // Rejects replyToId from another conversation
    const c = await register("Chat Other");
    const conv2 = await c.request({ type: "getOrCreateConversation", peerId: b.user.id }, "conversation");
    const badReply = await c.request({ type: "sendMessage", convId: conv2.id, body: "hi", replyToId: ack1.id }, "message-ack");
    expect(badReply).toEqual({ type: "error", error: "no-reply" });

    // 3. Emoji reactions: add, replace, toggle off, whitelist enforcement
    const badEmoji = await b.request({ type: "react", convId, messageId: ack1.id, emoji: "💩" }, "reaction");
    expect(badEmoji).toEqual({ type: "error", error: "bad-emoji" });

    b.send({ type: "react", convId, messageId: ack1.id, emoji: "❤️" });
    const rB1 = await b.next("reaction");
    const rA1 = await a.next("reaction");
    expect(rB1.reactions).toEqual([{ emoji: "❤️", count: 1, me: true }]);
    expect(rA1.reactions).toEqual([{ emoji: "❤️", count: 1, me: false }]);

    // Alice adds ❤️ too -> count 2
    a.send({ type: "react", convId, messageId: ack1.id, emoji: "❤️" });
    const rA2 = await a.next("reaction");
    const rB2 = await b.next("reaction");
    expect(rA2.reactions).toEqual([{ emoji: "❤️", count: 2, me: true }]);
    expect(rB2.reactions).toEqual([{ emoji: "❤️", count: 2, me: true }]);

    // Bob replaces ❤️ with 👍
    b.send({ type: "react", convId, messageId: ack1.id, emoji: "👍" });
    const rB3 = await b.next("reaction");
    await a.next("reaction");
    expect(rB3.reactions).toEqual([
      { emoji: "❤️", count: 1, me: false },
      { emoji: "👍", count: 1, me: true }
    ]);

    // Bob toggles 👍 off
    b.send({ type: "react", convId, messageId: ack1.id, emoji: "👍" });
    const rB4 = await b.next("reaction");
    await a.next("reaction");
    expect(rB4.reactions).toEqual([{ emoji: "❤️", count: 1, me: false }]);

    // 4. statusRef quick reply
    b.send({
      type: "sendMessage",
      convId,
      body: "Bèl estati!",
      statusRef: { id: "a".repeat(32), kind: "text", text: "Bonjou Ayiti", authorName: "Chat Alice", bgColor: "#1EBB62" },
      clientId: "m3"
    });
    await b.next("message-ack");
    await b.next("new-message");
    const got3 = await a.next("new-message");
    expect(got3.message.statusRef).toEqual({
      id: "a".repeat(32),
      kind: "text",
      text: "Bonjou Ayiti",
      authorName: "Chat Alice",
      bgColor: "#1EBB62"
    });

    // 5. Soft delete: non-author forbidden, author succeeds
    const forbid = await b.request({ type: "deleteMsg", convId, messageId: ack1.id }, "msgDeleted");
    expect(forbid).toEqual({ type: "error", error: "forbidden" });

    a.send({ type: "deleteMsg", convId, messageId: ack1.id });
    const delA = await a.next("msgDeleted");
    const delB = await b.next("msgDeleted");
    expect(delA.messageId).toBe(ack1.id);
    expect(delB.deletedAt).toBeGreaterThan(0);

    // History reflects deleted message, replyTo marked deleted, and statusRef preserved
    const hist = await b.request({ type: "getMessages", convId }, "messages");
    const m1 = hist.messages.find((m) => m.id === ack1.id);
    const m2 = hist.messages.find((m) => m.id === ack2.id);
    const m3 = hist.messages.find((m) => m.id === got3.message.id);
    expect(m1.deletedAt).toBeGreaterThan(0);
    expect(m1.body).toBe("");
    expect(m1.reactions).toEqual([]);
    expect(m2.replyTo.deleted).toBe(true);
    expect(m3.statusRef.text).toBe("Bonjou Ayiti");

    a.close(); b.close(); c.close();
  });

  it("uploads and streams chat videos (HTTP Range 206) and deletes R2 video on deleteMsg", async () => {
    const a = await register("Vid Alice");
    const b = await register("Vid Bob");
    const s = await register("Vid Stranger");
    const conv = await a.request({ type: "getOrCreateConversation", peerId: b.user.id }, "conversation");
    const convId = conv.id;

    const up = await call(`/media?convId=${convId}&kind=video`, {
      method: "POST",
      headers: { Authorization: "Bearer " + a.token, "Content-Type": "video/mp4" },
      body: MP4_BYTES
    });
    expect(up.status).toBe(201);
    const data = await up.json();
    expect(data).toMatchObject({ kind: "video", mime: "video/mp4", size: MP4_BYTES.length });

    a.send({ type: "sendMessage", convId, mediaId: data.id, clientId: "vid1" });
    const ack = await a.next("message-ack");
    const got = await b.next("new-message");
    expect(got.message.kind).toBe("video");
    expect(got.message.body).toBe("🎬 Videyo");

    // Range 206 playback works for member, 404 for stranger
    const rng = await call("/media/" + data.id + "?token=" + encodeURIComponent(b.token), {
      headers: { Range: "bytes=0-63" }
    });
    expect(rng.status).toBe(206);
    expect(rng.headers.get("Content-Range")).toBe("bytes 0-63/256");
    expect((await rng.arrayBuffer()).byteLength).toBe(64);
    expect((await call("/media/" + data.id, { headers: { Authorization: "Bearer " + s.token } })).status).toBe(404);

    // Deleting the message also deletes the R2 media
    a.send({ type: "deleteMsg", convId, messageId: ack.id });
    await a.next("msgDeleted");
    await b.next("msgDeleted");
    expect((await call("/media/" + data.id, { headers: { Authorization: "Bearer " + b.token } })).status).toBe(404);

    a.close(); b.close(); s.close();
  });

  it("ships v34 cache, safe DOM linkification, and v34 UI hooks", async () => {
    const sw = await (await call("/sw.js")).text();
    expect(sw).toContain("kontak-v34");
    const html = await (await call("/")).text();
    expect(html).toContain("styles.css?v=34");
    expect(html).toContain("app.js?v=34");
    expect(html).toContain('id="videoBtn"');
    expect(html).toContain('id="replyBar"');
    expect(html).toContain('id="removeAvatarBtn"');
    expect(html).toContain('id="svReplyBar"');
    const app = await (await call("/app.js")).text();
    expect(app).toContain("function appendLinkifiedText");
    expect(app).toContain('document.createTextNode');
    expect(app).toContain('a.rel = "noopener noreferrer"');
  });
});
