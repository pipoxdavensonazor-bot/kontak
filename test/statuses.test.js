import { describe, it, expect } from "vitest";
import { env } from "cloudflare:test";
import { call, register } from "./helpers.js";

const auth = (token, extra = {}) => ({ Authorization: "Bearer " + token, ...extra });

describe("Statuses (Estati) & Video Range Media", () => {
  it("requires authentication on /statuses", async () => {
    expect((await call("/statuses")).status).toBe(401);
    expect((await call("/statuses", { method: "POST", body: "{}" })).status).toBe(401);
  });

  it("creates, lists, views, and deletes a text status", async () => {
    const alice = await register("Alice Estati");
    const bob = await register("Bob Estati");

    // Validation checks
    const badKind = await call("/statuses", {
      method: "POST",
      headers: auth(alice.token, { "Content-Type": "application/json" }),
      body: JSON.stringify({ kind: "audio", text_content: "hi" })
    });
    expect(badKind.status).toBe(400);

    const emptyText = await call("/statuses", {
      method: "POST",
      headers: auth(alice.token, { "Content-Type": "application/json" }),
      body: JSON.stringify({ kind: "text", text_content: "   " })
    });
    expect(emptyText.status).toBe(400);

    // Create valid text status
    const createRes = await call("/statuses", {
      method: "POST",
      headers: auth(alice.token, { "Content-Type": "application/json" }),
      body: JSON.stringify({ kind: "text", text_content: "Bonjou tout moun!", bg_color: "#1EBB62", visibility: "all" })
    });
    expect(createRes.status).toBe(201);
    const st = await createRes.json();
    expect(st.kind).toBe("text");
    expect(st.text_content).toBe("Bonjou tout moun!");
    expect(st.bg_color).toBe("#1EBB62");
    expect(st.expires_at).toBeGreaterThan(st.created_at);

    // Bob sees Alice's status as unseen
    const bobList1 = await (await call("/statuses", { headers: auth(bob.token) })).json();
    const found = bobList1.statuses.find((s) => s.id === st.id);
    expect(found).toBeTruthy();
    expect(found.viewed_by_me).toBe(false);
    expect(found.view_count).toBe(0);

    // Bob marks it viewed (twice to test idempotency)
    const v1 = await call("/statuses/" + st.id + "/view", { method: "POST", headers: auth(bob.token) });
    expect(v1.status).toBe(200);
    expect((await v1.json()).view_count).toBe(1);
    const v2 = await call("/statuses/" + st.id + "/view", { method: "POST", headers: auth(bob.token) });
    expect((await v2.json()).view_count).toBe(1);

    // Alice sees Bob in viewers
    const aliceList = await (await call("/statuses", { headers: auth(alice.token) })).json();
    const own = aliceList.statuses.find((s) => s.id === st.id);
    expect(own.view_count).toBe(1);
    expect(own.viewers).toHaveLength(1);
    expect(own.viewers[0].name).toBe("Bob Estati");

    // Bob cannot delete Alice's status
    const forbidden = await call("/statuses/" + st.id, { method: "DELETE", headers: auth(bob.token) });
    expect(forbidden.status).toBe(403);

    // Alice deletes her status
    const del = await call("/statuses/" + st.id, { method: "DELETE", headers: auth(alice.token) });
    expect(del.status).toBe(200);
    const after = await (await call("/statuses", { headers: auth(alice.token) })).json();
    expect(after.statuses.find((s) => s.id === st.id)).toBeFalsy();

    alice.close();
    bob.close();
  });

  it("uploads photo & video for statuses and supports HTTP Range (206 Partial Content)", async () => {
    const alice = await register("Alice Media");
    const bob = await register("Bob Media");

    // Upload status photo
    const imgBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6]);
    const upPhoto = await call("/media?scope=status&kind=photo", {
      method: "POST",
      headers: auth(alice.token, { "Content-Type": "image/jpeg" }),
      body: imgBytes
    });
    expect(upPhoto.status).toBe(201);
    const photoMeta = await upPhoto.json();

    const imgStatusRes = await call("/statuses", {
      method: "POST",
      headers: auth(alice.token, { "Content-Type": "application/json" }),
      body: JSON.stringify({ kind: "image", text_content: "Bèl foto", media_key: photoMeta.id, visibility: "all" })
    });
    expect(imgStatusRes.status).toBe(201);

    // Upload status video
    const vidBytes = new Uint8Array(1000);
    for (let i = 0; i < vidBytes.length; i++) vidBytes[i] = i % 256;
    const upVid = await call("/media?scope=status&kind=video", {
      method: "POST",
      headers: auth(alice.token, { "Content-Type": "video/mp4" }),
      body: vidBytes
    });
    expect(upVid.status).toBe(201);
    const vidMeta = await upVid.json();
    expect(vidMeta.kind).toBe("video");

    const vidStatusRes = await call("/statuses", {
      method: "POST",
      headers: auth(alice.token, { "Content-Type": "application/json" }),
      body: JSON.stringify({ kind: "video", text_content: "Ti videyo", media_key: vidMeta.id, visibility: "all" })
    });
    expect(vidStatusRes.status).toBe(201);
    const vidStatus = await vidStatusRes.json();

    // Full download includes Accept-Ranges: bytes (and supports ?token= for <video>)
    const fullRes = await call("/media/" + vidMeta.id + "?token=" + encodeURIComponent(bob.token));
    expect(fullRes.status).toBe(200);
    expect(fullRes.headers.get("Accept-Ranges")).toBe("bytes");
    expect((await fullRes.arrayBuffer()).byteLength).toBe(1000);

    // Range request -> 206 Partial Content
    const rangeRes = await call("/media/" + vidMeta.id, {
      headers: auth(bob.token, { Range: "bytes=100-199" })
    });
    expect(rangeRes.status).toBe(206);
    expect(rangeRes.headers.get("Content-Range")).toBe("bytes 100-199/1000");
    expect(rangeRes.headers.get("Content-Length")).toBe("100");
    const chunk = new Uint8Array(await rangeRes.arrayBuffer());
    expect(chunk.byteLength).toBe(100);
    expect(chunk[0]).toBe(100);
    expect(chunk[99]).toBe(199);

    // Unsatisfiable range -> 416
    const badRange = await call("/media/" + vidMeta.id, {
      headers: auth(bob.token, { Range: "bytes=5000-6000" })
    });
    expect(badRange.status).toBe(416);

    // Deleting the video status also removes its media
    const del = await call("/statuses/" + vidStatus.id, { method: "DELETE", headers: auth(alice.token) });
    expect(del.status).toBe(200);
    const gone = await call("/media/" + vidMeta.id, { headers: auth(alice.token) });
    expect(gone.status).toBe(404);

    alice.close();
    bob.close();
  });

  it("enforces contacts-only visibility and cleans up expired statuses", async () => {
    const alice = await register("Alice Priv");
    const stranger = await register("Stranger");
    const friend = await register("Friend");

    // Start conversation between Alice and Friend
    const conv = await alice.request({ type: "getOrCreateConversation", peerId: friend.user.id }, "conversation");
    expect(conv.type).toBe("conversation");

    const res = await call("/statuses", {
      method: "POST",
      headers: auth(alice.token, { "Content-Type": "application/json" }),
      body: JSON.stringify({ kind: "text", text_content: "Pou zanmi sèlman", visibility: "contacts" })
    });
    expect(res.status).toBe(201);
    const st = await res.json();

    const strangerList = await (await call("/statuses", { headers: auth(stranger.token) })).json();
    expect(strangerList.statuses.find((s) => s.id === st.id)).toBeFalsy();

    const friendList = await (await call("/statuses", { headers: auth(friend.token) })).json();
    expect(friendList.statuses.find((s) => s.id === st.id)).toBeTruthy();

    // Force expiration in DB and confirm cleanup on GET /statuses
    await env.DB.prepare("UPDATE statuses SET expires_at = ? WHERE id = ?").bind(Date.now() - 1000, st.id).run();
    const afterExp = await (await call("/statuses", { headers: auth(alice.token) })).json();
    expect(afterExp.statuses.find((s) => s.id === st.id)).toBeFalsy();
    const dbRow = await env.DB.prepare("SELECT id FROM statuses WHERE id = ?").bind(st.id).first();
    expect(dbRow).toBeNull();

    alice.close();
    stranger.close();
    friend.close();
  });
});
