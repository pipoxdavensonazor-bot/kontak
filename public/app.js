(function () {
  "use strict";
  const BUILD = "v34";
  try { console.info("Kontak", BUILD); } catch {}
  const $ = (id) => document.getElementById(id);
  const STR = {
    kr: { connecting: "Ap konekte…", connected: "Konekte", offline: "Pa gen koneksyon. Ap eseye ankò…", login: "Konekte", register: "Kreye kont", send: "Voye", type: "Ekri mesaj…", search: "Chache non oswa nimewo…", welcome: "Byenveni", typing: "ap ekri…", call: "Apèl videyo", audio: "Apèl odyo", loading: "Tann…" },
    fr: { connecting: "Connexion…", connected: "Connecté", offline: "Pas de connexion. Nouvelle tentative…", login: "Se connecter", register: "Créer un compte", send: "Envoyer", type: "Écrire un message…", search: "Rechercher nom ou numéro…", welcome: "Bienvenue", typing: "écrit…", call: "Appel vidéo", audio: "Appel audio", loading: "Attente…" }
  };
  const ERR = {
    "phone-taken": "Nimewo sa deja gen yon kont. Konekte.",
    "bad-creds": "Nimewo oswa modpas pa bon.",
    "not-auth": "Sesyon fini. Ap rekonekte…",
    "empty": "Mesaj vid.",
    "no-peer": "Moun sa pa egziste.",
    "no-conv": "Konvèsasyon pa jwenn.",
    "photo-big": "Foto a twò lou. Chwazi yon pi piti.",
    "group-need-people": "Mete omwen yon nimewo ki deja gen kont.",
    "Nimewo twò kout (8-15 chif)": "Nimewo twò kout. Mete kòd peyi a, egzanp 50937123456.",
    "Modpas omwen 8 karaktè": "Modpas dwe gen omwen 8 karaktè.",
    "bad-input": "Done yo pa bon.",
    "unknown-type": "Mete Kontak ajou (rechaje paj la).",
    "sms-off": "Verifikasyon SMS pa disponib pou kounye a.",
    "cooldown": "Tann yon minit anvan ou voye yon lòt kòd.",
    "daily-limit": "Twòp kòd jodi a. Eseye demen.",
    "slow-down": "Twòp esè. Tann yon ti kout.",
    "bad-code": "Kòd la pa bon.",
    "expired": "Kòd la ekspire. Voye yon nouvo.",
    "too-many-tries": "Twòp esè. Voye yon nouvo kòd.",
    "already-verified": "Nimewo a deja verifye.",
    "sms-unavailable": "Pa ka voye SMS la kounye a. Eseye pita.",
    "bad-phone": "Nimewo a pa ka verifye.",
    "email-off": "Verifikasyon imèl pa disponib pou kounye a.",
    "email-unavailable": "Pa ka voye imèl la kounye a. Eseye pita.",
    "email-not-ready": "Voye imèl poko pare. Eskize, eseye pita.",
    "bad-email": "Adrès imèl la pa bon.",
    "email-taken": "Imèl sa deja verifye sou yon lòt kont."
  };

  let lang = localStorage.getItem("kontak_lang") || "kr";
  const T = (k) => (STR[lang] && STR[lang][k]) || STR.kr[k] || k;
  let ws = null, me = null, currentConv = null, currentPeer = null, retry = null;
  let autoAccept = false;
  const callBoot = new URLSearchParams(location.search).get("call");
  if (callBoot === "accept") autoAccept = true;
  if (callBoot === "decline") window.__declineCall = true;
  if (callBoot) history.replaceState({}, "", location.pathname);
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.addEventListener("message", (ev) => {
      const d = ev.data || {};
      if (d.type !== "push-call") return;
      if (d.action === "decline") {
        if (!send({ type: "dismissCall" })) window.__declineCall = true;
        return;
      }
      if (d.action === "accept") {
        autoAccept = true;
        if (pendingOffer) $("acceptBtn").click();
        else send({ type: "replayCall" });
      }
    });
  }
  let outbox = [];
  try {
    const parsed = JSON.parse(localStorage.getItem("kontak_outbox") || "[]");
    if (Array.isArray(parsed)) outbox = parsed;
  } catch { outbox = []; }

  function toast(m, isErr) {
    const t = $("toast");
    if (!t) return;
    t.textContent = m;
    t.hidden = false;
    t.className = isErr ? "err" : "";
    clearTimeout(t._t);
    t._t = setTimeout(() => { t.hidden = true; }, isErr ? 7000 : 3500);
  }
  function authError(m) {
    const el = $("authError");
    if (el) el.textContent = m || "";
    if (m) toast(m, true);
  }
  function setLoading(btn, on) {
    if (!btn) return;
    if (on) {
      btn._txt = btn._txt || btn.textContent;
      btn.textContent = T("loading");
      btn.disabled = true;
    } else {
      btn.textContent = btn._txt || btn.textContent;
      btn.disabled = false;
    }
  }
  function digits(s) { return String(s || "").replace(/\D/g, ""); }
  function applyLang() {
    $("tabLogin").textContent = T("login");
    $("tabReg").textContent = T("register");
    $("loginBtn").textContent = T("login");
    $("regBtn").textContent = T("register");
    $("msgInput").placeholder = T("type");
    $("sendBtn").textContent = T("send");
    $("callBtn").textContent = T("call");
    $("audioBtn").textContent = T("audio");
    $("searchInput").placeholder = T("search");
    if ($("langBtn")) $("langBtn").textContent = lang === "fr" ? "Français" : "Kreyòl";
  }

  function setBar(kind) {
    const el = $("connBar");
    if (!el) return;
    // kind: "ok" | "connecting" | "offline"
    // Hide while healthy or on the first connection attempt. Only surface a
    // problem in plain language — never the build number.
    if (kind === "ok" || (kind === "connecting" && !hadSocketError)) {
      el.hidden = true;
      el.textContent = "";
      return;
    }
    el.hidden = false;
    el.textContent = T("offline");
  }
  let hadSocketError = false;

  function send(obj) {
    if (ws && ws.readyState === 1) {
      ws.send(JSON.stringify(obj));
      return true;
    }
    return false;
  }

  function showAuth() {
    $("authView").hidden = false;
    $("mainView").hidden = true;
    $("logoutBtn").hidden = true;
    if ($("menuBtn")) $("menuBtn").hidden = true;
    $("topbar").classList.add("logged-out");
    document.body.classList.remove("logged");
    $("videoOverlay").hidden = true;
    $("incoming").hidden = true;
  }

  function afterAuth() {
    setLoading($("loginBtn"), false);
    setLoading($("regBtn"), false);
    authError("");
    $("authView").hidden = true;
    $("mainView").hidden = false;
    $("logoutBtn").hidden = false;
    if ($("menuBtn")) $("menuBtn").hidden = false;
    $("topbar").classList.remove("logged-out");
    document.body.classList.add("logged");
    toast(T("welcome") + " " + me.name + "!");
    paintMe();
    maybeShowVerify();
    if (nativeCallPlugin()) {
      initNativeCallBridge();
      syncNativePushToken();
      checkNativePendingAction();
    } else if (isIos()) showIosCard();
    else enablePush();
    send({ type: "getConversations" });
    send({ type: "getCalls" });
    loadStatuses();
    if (window.__declineCall) {
      window.__declineCall = false;
      send({ type: "dismissCall" });
    }
    flushOutbox();
  }

  function explain(code) {
    return ERR[code] || code || "Erè";
  }

  function onMsg(o) {
    if (!o || !o.type) return;
    if (o.type === "auth-ok") {
      me = o.user;
      localStorage.setItem("kontak_phone", me.phone);
      if (o.token) {
        localStorage.setItem("kontak_token", o.token);
        localStorage.removeItem("kontak_pass");
        sessionStorage.removeItem("kontak_pending_pass");
      }
      afterAuth();
    } else if (o.type === "error") {
      if (pendingWrite) {
        pendingWrite = false;
        if ($("quickHint")) $("quickHint").textContent = o.error === "no-peer" ? "Nimewo sa a poko gen kont Kontak. Envite l!" : explain(o.error);
        return;
      }
      setLoading($("loginBtn"), false);
      setLoading($("regBtn"), false);
      if (o.error === "not-auth") {
        const phone = localStorage.getItem("kontak_phone");
        const pass = localStorage.getItem("kontak_pass");
        if (phone && pass) send({ type: "login", phone, password: pass });
        else showAuth();
        return;
      }
      if (o.error === "bad-creds") localStorage.removeItem("kontak_pass");
      authError(explain(o.error));
    } else if (o.type === "search-results") renderSearch(o.results || []);
    else if (o.type === "conversations") renderConvs(o.list || []);
    else if (o.type === "conversation") {
      if (o.peer) currentPeer = o.peer;
      if (pendingWrite) {
        pendingWrite = false;
        if ($("quickPhone")) $("quickPhone").value = "";
        showTab("msgs");
      }
      openChat(o.id);
      if (pendingStatusReply && Number(pendingStatusReply.peerId) === Number((o.peer && o.peer.id) || pendingStatusReply.peerId)) {
        const sr = pendingStatusReply;
        pendingStatusReply = null;
        const clientId = Math.random().toString(36).slice(2) + Date.now().toString(36);
        outbox.push({ clientId, convId: Number(o.id), body: sr.body, statusRef: sr.statusRef });
        localStorage.setItem("kontak_outbox", JSON.stringify(outbox));
        flushOutbox();
        toast("Repons voye !");
      }
      if (pendingDial) {
        const audioOnly = pendingDial === "audio";
        pendingDial = null;
        startCall(audioOnly);
      }
    } else if (o.type === "messages") renderMessages(o.messages || [], o.convId);
    else if (o.type === "new-message") onNewMessage(o);
    else if (o.type === "reaction") onReaction(o);
    else if (o.type === "msgDeleted") onMsgDeleted(o);
    else if (o.type === "typing") onTyping(o);
    else if (o.type === "callOffer") onIncomingCall(o);
    else if (o.type === "callAnswer") onCallAnswer(o);
    else if (o.type === "callIce") onRemoteIce(o);
    else if (o.type === "callDecline" || o.type === "callHangup") endCall();
    else if (o.type === "callBusy") onCallBusy();
    else if (o.type === "presence") onPresence(o);
    else if (o.type === "photo") {
      photoWait.delete(Number(o.id));
      if (o.photo) savePh(o.id, o.photo);
      renderConvs(convCache);
      if (currentPeer && Number(currentPeer.id) === Number(o.id)) fillAvatar($("chatAvatar"), currentPeer);
      paintMe();
    }
    else if (o.type === "profile-ok") {
      if (o.user && o.user.photo) savePh(o.user.id, o.user.photo);
      me = Object.assign(me || {}, o.user);
      toast("Foto sove");
      paintMe();
    }
    else if (o.type === "conversations-refresh") send({ type: "getConversations" });
    else if (o.type === "message-ack") {
      outbox = outbox.filter((m) => m.clientId !== o.clientId);
      localStorage.setItem("kontak_outbox", JSON.stringify(outbox));
    }
    else if (o.type === "call-state") { activeCallId = o.callId; }
    else if (o.type === "callTaken" || o.type === "call-ended") {
      pendingOffer = null;
      $("incoming").hidden = true;
      stopRing();
      nativeEndCall(o.callId || activeCallId);
      if (o.type === "call-ended") toast("Apèl la fini");
    }
    else if (o.type === "calls") {
      renderCalls(o.list || []);
      const missed = (o.list || []).filter((c) => c.status === "miss" && Date.now() - Number(c.at) < 12 * 3600000);
      if (missed.length && !window.__missTold) {
        window.__missTold = true;
        notify("Kontak", missed.length + " apèl rate pandan ou pa t an liy");
      }
    }
    else if (o.type === "messages-read") onRead(o);
  }

  function connect() {
    setBar("connecting");
    if (retry) clearTimeout(retry);
    try { if (ws) ws.close(); } catch {}
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    ws = new WebSocket(proto + "//" + location.host + "/ws");
    ws.onopen = () => {
      setBar("ok");
      const token = localStorage.getItem("kontak_token");
      const phone = localStorage.getItem("kontak_phone");
      const pass = localStorage.getItem("kontak_pass");
      if (token) send({ type: "resume", token });
      else if (phone && pass) send({ type: "login", phone, password: pass });
      else showAuth();
    };
    ws.onmessage = (e) => { try { onMsg(JSON.parse(e.data)); } catch (err) { console.error(err); } };
    ws.onclose = () => {
      hadSocketError = true;
      setBar("offline");
      retry = setTimeout(connect, 2000);
    };
    ws.onerror = () => {};
  }

  if ($("langBtn")) $("langBtn").onclick = () => {
    lang = lang === "kr" ? "fr" : "kr";
    localStorage.setItem("kontak_lang", lang);
    applyLang();
  };
  applyLang();

  if (localStorage.getItem("kontak_hc") === "1") document.body.classList.add("hc");

  const menuBtn = $("menuBtn");
  const settingsModal = $("settingsModal");
  function syncSettingsUi() {
    if ($("setSat")) $("setSat").checked = satOn();
    if ($("setAutoMedia")) $("setAutoMedia").checked = autoMediaOn();
    if ($("setHc")) $("setHc").checked = document.body.classList.contains("hc");
    if ($("setSound")) $("setSound").checked = soundOn();
    if ($("setVibrate")) $("setVibrate").checked = vibrateOn();
    if ($("setStatusVis")) $("setStatusVis").value = statusVisDefault();
    if ($("langBtn")) $("langBtn").textContent = lang === "fr" ? "Français" : "Kreyòl";
  }
  function openSettings() {
    if (!settingsModal) return;
    syncSettingsUi();
    settingsModal.hidden = false;
    if (menuBtn) menuBtn.setAttribute("aria-expanded", "true");
  }
  function closeSettings() {
    if (!settingsModal) return;
    settingsModal.hidden = true;
    if (menuBtn) menuBtn.setAttribute("aria-expanded", "false");
  }
  if (menuBtn) menuBtn.onclick = () => { if (settingsModal && !settingsModal.hidden) closeSettings(); else openSettings(); };
  if ($("openSettingsMe")) $("openSettingsMe").onclick = openSettings;
  if ($("settingsClose")) $("settingsClose").onclick = closeSettings;
  if (settingsModal) {
    settingsModal.addEventListener("click", (e) => { if (e.target === settingsModal) closeSettings(); });
  }
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeSettings();
      if ($("statusTextModal") && !$("statusTextModal").hidden) $("statusTextModal").hidden = true;
      if ($("statusMediaModal") && !$("statusMediaModal").hidden) closeMediaComposer();
      if ($("statusViewer") && !$("statusViewer").hidden) closeStatusViewer();
    }
  });
  if ($("setSat")) $("setSat").onchange = () => {
    const on = $("setSat").checked;
    localStorage.setItem("kontak_sat", on ? "1" : "0");
    if (localStorage.getItem("kontak_auto_media") === null && $("setAutoMedia")) {
      $("setAutoMedia").checked = !on;
    }
    toast(on ? "Mòd rezo fèb aktive" : "Mòd nòmal aktive");
  };
  if ($("setAutoMedia")) $("setAutoMedia").onchange = () => {
    localStorage.setItem("kontak_auto_media", $("setAutoMedia").checked ? "1" : "0");
  };
  if ($("setHc")) $("setHc").onchange = () => {
    const on = $("setHc").checked;
    document.body.classList.toggle("hc", on);
    localStorage.setItem("kontak_hc", on ? "1" : "0");
  };
  if ($("setSound")) $("setSound").onchange = () => {
    localStorage.setItem("kontak_sound", $("setSound").checked ? "1" : "0");
    if ($("setSound").checked) playMsgSound();
  };
  if ($("setVibrate")) $("setVibrate").onchange = () => {
    localStorage.setItem("kontak_vibrate", $("setVibrate").checked ? "1" : "0");
    if ($("setVibrate").checked) doVibrate(60);
  };
  if ($("setNotifBtn")) $("setNotifBtn").onclick = () => enablePush();
  if ($("setStatusVis")) $("setStatusVis").onchange = () => {
    localStorage.setItem("kontak_status_vis", $("setStatusVis").value === "contacts" ? "contacts" : "all");
  };
  if ($("setProfileBtn")) $("setProfileBtn").onclick = () => { closeSettings(); showTab("me"); };
  if ($("setInviteBtn")) $("setInviteBtn").onclick = () => { closeSettings(); if ($("inviteBtn")) $("inviteBtn").click(); };
  if ($("setClearCacheBtn")) $("setClearCacheBtn").onclick = async () => {
    try {
      if ("caches" in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
      if ("serviceWorker" in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.update().catch(() => {})));
      }
    } catch {}
    toast("Kach vide, ap rechaje…");
    setTimeout(() => location.reload(), 300);
  };
  if ($("setLogoutBtn")) $("setLogoutBtn").onclick = () => { closeSettings(); if ($("logoutBtn")) $("logoutBtn").click(); };

  $("tabLogin").onclick = () => {
    $("loginForm").hidden = false;
    $("regForm").hidden = true;
    $("tabLogin").className = "grow";
    $("tabReg").className = "ghost grow";
    authError("");
  };
  $("tabReg").onclick = () => {
    $("loginForm").hidden = true;
    $("regForm").hidden = false;
    $("tabReg").className = "grow";
    $("tabLogin").className = "ghost grow";
    authError("");
  };

  function fullPhone(inputId, ccId) {
    let d = digits($(inputId).value);
    const cc = $(ccId) ? $(ccId).value : "509";
    if (!d) return "";
    if (d.startsWith("00")) d = d.slice(2);
    if (d.startsWith(cc)) return d;
    if (d.length <= 10) return cc + d;
    return d;
  }
  function doLogin() {
    const phone = fullPhone("loginPhoneInput", "loginCc");
    const pass = $("loginPassInput").value;
    if (phone.length < 8) return authError("Nimewo twò kout. Egzanp: 50937123456");
    if (pass.length < 1) return authError("Mete modpas ou.");
    if (!send({ type: "login", phone, password: pass })) return authError("Pa konekte. Tann 2 segonn epi eseye ankò.");
    localStorage.setItem("kontak_phone", phone);
    setLoading($("loginBtn"), true);
  }
  function doRegister() {
    const phone = fullPhone("regPhoneInput", "regCc");
    const pass = $("regPassInput").value;
    let name = $("regNameInput").value.trim();
    if (!name) name = "Kontak " + (phone.slice(-4) || "User");
    if (phone.length < 8) return authError("Nimewo twò kout. Egzanp: 50937123456");
    if (pass.length < 8) return authError("Modpas dwe gen omwen 8 karaktè.");
    if (!send({ type: "register", name, phone, password: pass })) return authError("Pa konekte. Tann 2 segonn epi eseye ankò.");
    localStorage.setItem("kontak_phone", phone);
    setLoading($("regBtn"), true);
  }

  $("loginBtn").onclick = doLogin;
  $("regBtn").onclick = doRegister;
  $("loginPassInput").onkeydown = (e) => { if (e.key === "Enter") doLogin(); };
  $("regPassInput").onkeydown = (e) => { if (e.key === "Enter") doRegister(); };
  $("logoutBtn").onclick = () => {
    send({ type: "logout" });
    const keep = { kontak_lang: localStorage.getItem("kontak_lang"), kontak_hc: localStorage.getItem("kontak_hc") };
    Object.keys(localStorage).forEach((k) => { if (k.startsWith("kontak_")) localStorage.removeItem(k); });
    if (keep.kontak_lang) localStorage.setItem("kontak_lang", keep.kontak_lang);
    if (keep.kontak_hc) localStorage.setItem("kontak_hc", keep.kontak_hc);
    sessionStorage.clear();
    location.reload();
  };

  $("profilePhotoBtn").onclick = () => $("profilePhotoInput").click();
  $("profilePhotoInput").onchange = async () => {
    const file = $("profilePhotoInput").files && $("profilePhotoInput").files[0];
    $("profilePhotoInput").value = "";
    if (!file) return;
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((resolve, reject) => {
        const i = new Image();
        i.onload = () => resolve(i);
        i.onerror = () => reject(new Error("Foto sa pa li"));
        i.src = url;
      });
      const size = satOn() ? 192 : 256;
      const canvas = document.createElement("canvas");
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext("2d");
      const s = Math.min(img.naturalWidth || img.width, img.naturalHeight || img.height);
      const sx = ((img.naturalWidth || img.width) - s) / 2;
      const sy = ((img.naturalHeight || img.height) - s) / 2;
      ctx.drawImage(img, sx, sy, s, s, 0, 0, size, size);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", satOn() ? 0.6 : 0.78));
      if (!blob) throw new Error("Foto sa pa li");
      toast("Ap voye foto pwofil la…");
      const res = await fetch("/avatar", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + (localStorage.getItem("kontak_token") || ""),
          "Content-Type": "image/jpeg"
        },
        body: blob
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.avatarKey) throw new Error("Pa ka sove foto pwofil la");
      if (me) {
        me.avatarKey = data.avatarKey;
        me.avatar_key = data.avatarKey;
        me.photo = "";
      }
      paintMe();
      renderConvs(convCache);
      if (typeof renderStatuses === "function") renderStatuses();
      toast("Foto pwofil mete ajou");
    } catch (err) {
      toast((err && err.message) || "Pa ka sove foto pwofil la", true);
    } finally {
      URL.revokeObjectURL(url);
    }
  };
  if ($("removeAvatarBtn")) $("removeAvatarBtn").onclick = async () => {
    try {
      const res = await fetch("/avatar", {
        method: "DELETE",
        headers: { Authorization: "Bearer " + (localStorage.getItem("kontak_token") || "") }
      });
      if (!res.ok) throw new Error("Pa ka retire foto a");
      if (me) {
        me.avatarKey = null;
        me.avatar_key = null;
        me.photo = "";
      }
      paintMe();
      renderConvs(convCache);
      if (typeof renderStatuses === "function") renderStatuses();
      toast("Foto pwofil retire");
    } catch (err) {
      toast((err && err.message) || "Pa ka retire foto a", true);
    }
  };
  // v31: one fixed invite link, sent exactly once (no separate url field).
  const INVITE_LINK = "https://kontak.klirline.com/";
  const INVITE_TEXT = "Vin pale sou Kontak 👉 " + INVITE_LINK;
  async function copyInvite() {
    try {
      await navigator.clipboard.writeText(INVITE_TEXT);
      toast("Lyen kopye");
    } catch {
      toast("Kopye lyen an: " + INVITE_LINK);
    }
  }
  async function shareInvite() {
    if (!navigator.share) { await copyInvite(); return; }
    try {
      await navigator.share({ title: "Kontak", text: INVITE_TEXT });
    } catch (err) {
      if (err && err.name === "AbortError") return; // user closed the share sheet
      await copyInvite();
    }
  }
  function openInvite() {
    const modal = $("inviteModal");
    if (!modal) { shareInvite(); return; }
    if ($("inviteWa")) $("inviteWa").href = "https://wa.me/?text=" + encodeURIComponent(INVITE_TEXT);
    if ($("inviteSms")) $("inviteSms").href = "sms:?body=" + encodeURIComponent(INVITE_TEXT);

    modal.hidden = false;
  }
  function closeInvite() { if ($("inviteModal")) $("inviteModal").hidden = true; }
  ["inviteBtn", "invitePeopleBtn"].forEach((id) => { if ($(id)) $(id).onclick = openInvite; });
  if ($("inviteShare")) $("inviteShare").onclick = () => { closeInvite(); shareInvite(); };
  if ($("inviteCopy")) $("inviteCopy").onclick = () => { closeInvite(); copyInvite(); };
  ["inviteWa", "inviteSms"].forEach((id) => { if ($(id)) $(id).onclick = closeInvite; });
  if ($("inviteClose")) $("inviteClose").onclick = closeInvite;
  if ($("newChatBtn")) $("newChatBtn").onclick = () => {
    closeChat();
    showTab("people");
    if ($("quickPhone")) $("quickPhone").focus();
  };

  // Start a chat by phone number from the Kontak tab (works on every device).
  let pendingWrite = false;
  function quickWrite() {
    const raw = digits($("quickPhone") && $("quickPhone").value);
    const hint = $("quickHint");
    if (!raw) { if (hint) hint.textContent = "Antre yon nimewo telefòn."; return; }
    let phone = raw;
    const cc = ($("quickCc") && $("quickCc").value) || "509";
    if (!raw.startsWith(cc) || raw.length <= cc.length + 6) phone = cc + raw.replace(/^0+/, "");
    if (phone.length < 8 || phone.length > 15) { if (hint) hint.textContent = "Nimewo a pa bon."; return; }
    if (me && digits(me.phone) === phone) { if (hint) hint.textContent = "Se nimewo pa w."; return; }
    if (hint) hint.textContent = "";
    pendingWrite = true;
    if (!send({ type: "dial", phone })) { pendingWrite = false; toast("Pa konekte"); }
  }
  if ($("quickWrite")) $("quickWrite").onclick = quickWrite;
  if ($("quickPhone")) $("quickPhone").onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); quickWrite(); } };

  $("groupBtn").onclick = () => { $("groupModal").hidden = false; };
  $("groupClose").onclick = () => { $("groupModal").hidden = true; };
  $("groupSave").onclick = () => {
    const title = $("groupTitle").value.trim();
    const phones = $("groupPhones").value.trim();
    if (!phones) return toast("Mete nimewo yo");
    if (!send({ type: "createGroup", title, phones })) return toast("Pa konekte");
    $("groupModal").hidden = true;
    $("groupTitle").value = "";
    $("groupPhones").value = "";
  };

  connect();

  let convCache = [];
  const photos = {};
  const photoWait = new Set();
  try { Object.assign(photos, JSON.parse(localStorage.getItem("kontak_ph") || "{}")); } catch {}
  function savePh(id, photo) {
    if (!id || !photo) return;
    photos[id] = photo;
    const keys = Object.keys(photos);
    while (keys.length > 30) delete photos[keys.shift()];
    try { localStorage.setItem("kontak_ph", JSON.stringify(photos)); } catch {}
  }
  let searchTimer = null;
  $("searchInput").oninput = () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      const q = $("searchInput").value.trim();
      if (q.length < 1) { $("searchRes").innerHTML = ""; return; }
      send({ type: "search", q });
    }, 300);
  };

  function initial(name) { return (name || "?").charAt(0).toUpperCase(); }
  function when(ts) {
    if (!ts) return "";
    const d = new Date(Number(ts));
    const hm = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    if (d.toDateString() === new Date().toDateString()) return hm;
    return d.toLocaleDateString([], { day: "2-digit", month: "short" });
  }
  function avatarUrl(key) {
    if (!key) return "";
    return "/media/" + encodeURIComponent(key) + "?token=" + encodeURIComponent(localStorage.getItem("kontak_token") || "");
  }
  function fillAvatar(el, person) {
    if (!el) return;
    el.innerHTML = "";
    const id = person && person.id;
    const ak = person && (person.avatarKey || person.avatar_key);
    if (ak) {
      const img = document.createElement("img");
      img.alt = "";
      img.src = avatarUrl(ak);
      img.onerror = () => {
        el.innerHTML = "";
        el.textContent = initial(person && person.name);
      };
      el.appendChild(img);
      return;
    }
    if (person && person.photo) savePh(id, person.photo);
    const src = (person && person.photo) || (id && photos[id]);
    if (src) {
      const img = document.createElement("img");
      img.alt = "";
      img.src = src;
      img.onerror = () => {
        el.innerHTML = "";
        el.textContent = initial(person && person.name);
      };
      el.appendChild(img);
      return;
    }
    el.textContent = initial(person && person.name);
    if (id && person.hasPhoto && !photoWait.has(id)) {
      photoWait.add(id);
      send({ type: "getPhoto", id });
    }
  }
  function paintMe() {
    const el = $("meAvatar");
    if (el && me) fillAvatar(el, me);
    if ($("removeAvatarBtn") && me) {
      $("removeAvatarBtn").hidden = !(me.avatarKey || me.avatar_key || me.photo);
    }
    const badge = $("profileVerified");
    if (badge && me) {
      badge.textContent = me.phoneVerified ? "Nimewo verifye" : "Nimewo poko verifye";
    }
    const mail = $("profileEmail");
    if (mail && me) {
      if (me.emailVerified && me.email) mail.textContent = "Imèl verifye: " + me.email;
      else if (me.email) mail.textContent = "Imèl poko verifye: " + me.email;
      else mail.textContent = "";
    }
  }

  function renderSearch(results) {
    const el = $("searchRes");
    el.innerHTML = "";
    results.forEach((u) => {
      const d = document.createElement("div");
      d.className = "conv";
      const av = document.createElement("div");
      av.className = "avatar";
      fillAvatar(av, u);
      const mid = document.createElement("div");
      mid.className = "grow";
      const b = document.createElement("b");
      b.textContent = u.name || "?";
      const prev = document.createElement("div");
      prev.className = "prev";
      prev.textContent = u.phone || "";
      mid.append(b, prev);
      const dot = document.createElement("span");
      dot.className = "dot" + (u.online ? " on" : "");
      d.append(av, mid, dot);
      d.onclick = () => {
        currentPeer = u;
        send({ type: "getOrCreateConversation", peerId: u.id });
        el.innerHTML = "";
        $("searchInput").value = "";
      };
      el.appendChild(d);
    });
  }

  function renderConvs(list) {
    convCache = list || [];
    const el = $("convList");
    el.innerHTML = "";
    if (!list.length) {
      const empty = document.createElement("div");
      empty.className = "empty-convs";
      const b = document.createElement("b");
      b.textContent = "Byenveni sou Kontak!";
      const p = document.createElement("p");
      p.className = "hint";
      p.textContent = "Ou poko gen konvèsasyon. Kòmanse yon nouvo konvèsasyon oswa envite yon zanmi.";
      const row = document.createElement("div");
      row.className = "row empty-actions";
      const nb = document.createElement("button");
      nb.type = "button";
      nb.textContent = "Nouvo konvèsasyon";
      nb.onclick = () => { showTab("people"); if ($("quickPhone")) $("quickPhone").focus(); };
      const ib = document.createElement("button");
      ib.type = "button";
      ib.className = "ghost";
      ib.textContent = "Envite yon zanmi";
      ib.onclick = openInvite;
      row.append(nb, ib);
      empty.append(b, p, row);
      el.appendChild(empty);
      return;
    }
    list.forEach((c) => {
      const d = document.createElement("div");
      d.className = "conv" + (Number(currentConv) === Number(c.id) ? " active" : "");
      const av = document.createElement("div");
      av.className = "avatar";
      fillAvatar(av, c.peer);
      const mid = document.createElement("div");
      mid.className = "grow";
      const b = document.createElement("b");
      b.textContent = (c.peer && c.peer.name) || "?";
      const prev = document.createElement("div");
      prev.className = "prev";
      prev.textContent = c.lastBody || (c.peer && c.peer.phone) || "";
      mid.append(b, prev);
      const side = document.createElement("div");
      side.className = "convmeta";
      const tm = document.createElement("div");
      tm.textContent = when(c.lastAt);
      const st = document.createElement("div");
      st.textContent = c.seen ? "vu" : (c.peer && c.peer.online ? "an liy" : "");
      side.append(tm, st);
      const unread = Number(c.unread) || 0;
      if (unread > 0 && Number(currentConv) !== Number(c.id)) {
        const badge = document.createElement("span");
        badge.className = "unread";
        badge.textContent = unread > 99 ? "99+" : String(unread);
        badge.setAttribute("aria-label", unread + " mesaj poko li");
        side.appendChild(badge);
        d.classList.add("has-unread");
      }
      d.append(av, mid, side);
      d.onclick = () => { currentConv = c.id; currentPeer = c.peer; openChat(c.id); };
      el.appendChild(d);
    });
  }

  const QUICK_EMOJIS = ["❤️", "😂", "👍", "😮", "😢", "🙏"];
  let replyTarget = null;
  let pendingStatusReply = null;
  let msgCache = new Map();

  function clearReplyTarget() {
    replyTarget = null;
    if ($("replyBar")) $("replyBar").hidden = true;
    if ($("replyBarName")) $("replyBarName").textContent = "";
    if ($("replyBarText")) $("replyBarText").textContent = "";
  }
  function setReplyTarget(m) {
    if (!m || m.deletedAt) return;
    const senderName = (me && Number(m.from) === Number(me.id))
      ? "Ou"
      : ((currentPeer && currentPeer.name) || "Kontak");
    const preview = m.media
      ? (m.media.kind === "voice" ? "🎤 Not vokal" : m.media.kind === "video" ? "🎬 Videyo" : "📷 Foto")
      : String(m.body || "").slice(0, 120);
    replyTarget = { id: Number(m.id), senderName, body: preview };
    if ($("replyBarName")) $("replyBarName").textContent = "Ap reponn " + senderName;
    if ($("replyBarText")) $("replyBarText").textContent = preview;
    if ($("replyBar")) $("replyBar").hidden = false;
    if ($("msgInput")) $("msgInput").focus();
  }
  if ($("replyCancelBtn")) $("replyCancelBtn").onclick = clearReplyTarget;

  function openChat(convId) {
    currentConv = convId;
    clearReplyTarget();
    msgCache = new Map();
    $("chatName").textContent = currentPeer ? currentPeer.name : "—";
    $("chatSub").textContent = currentPeer ? (currentPeer.isGroup ? currentPeer.phone : (currentPeer.online ? "An liy" : currentPeer.phone)) : "";
    $("chatOnline").className = "dot" + (currentPeer && currentPeer.online ? " on" : "");
    fillAvatar($("chatAvatar"), currentPeer);
    $("audioBtn").hidden = !!(currentPeer && currentPeer.isGroup);
    $("callBtn").hidden = !!(currentPeer && currentPeer.isGroup);
    $("tab-msgs").classList.add("in-chat");
    document.body.classList.add("in-chat");
    showTab("msgs");
    $("msgs").innerHTML = "";
    send({ type: "getMessages", convId: Number(convId) });
    send({ type: "getConversations" });
  }
  function closeChat() {
    currentConv = null;
    clearReplyTarget();
    $("tab-msgs").classList.remove("in-chat");
    document.body.classList.remove("in-chat");
  }
  $("backBtn").onclick = closeChat;

  function clock(ts) {
    const d = new Date(Number(ts) || Date.now());
    return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
  }

  // Safe URL linkifier: never uses innerHTML, builds text & <a> DOM nodes only.
  function appendLinkifiedText(parent, text) {
    const str = String(text || "");
    const re = /https?:\/\/[^\s<>"]+/gi;
    let last = 0;
    let match;
    while ((match = re.exec(str)) !== null) {
      if (match.index > last) {
        parent.appendChild(document.createTextNode(str.slice(last, match.index)));
      }
      let rawUrl = match[0];
      let trail = "";
      while (rawUrl.length > 8 && /[.,!?;:)\]]$/.test(rawUrl)) {
        trail = rawUrl.slice(-1) + trail;
        rawUrl = rawUrl.slice(0, -1);
      }
      try {
        const parsed = new URL(rawUrl);
        if (parsed.protocol === "http:" || parsed.protocol === "https:") {
          const a = document.createElement("a");
          a.className = "msg-link";
          a.href = parsed.href;
          a.target = "_blank";
          a.rel = "noopener noreferrer";
          a.textContent = rawUrl;
          parent.appendChild(a);
        } else {
          parent.appendChild(document.createTextNode(rawUrl));
        }
      } catch {
        parent.appendChild(document.createTextNode(rawUrl));
      }
      if (trail) parent.appendChild(document.createTextNode(trail));
      last = match.index + match[0].length;
    }
    if (last < str.length) {
      parent.appendChild(document.createTextNode(str.slice(last)));
    }
  }

  function closeAllMsgActions(except) {
    document.querySelectorAll("#msgs .msg-actions:not([hidden])").forEach((el) => {
      if (el !== except) el.hidden = true;
    });
  }
  document.addEventListener("click", (e) => {
    if (!e.target || !e.target.closest || (!e.target.closest(".msg-actions") && !e.target.closest(".msg-more-btn"))) {
      closeAllMsgActions(null);
    }
  });

  function renderReactionPills(container, msgId, reactions) {
    container.innerHTML = "";
    if (!Array.isArray(reactions) || !reactions.length) return;
    reactions.forEach((r) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "react-pill" + (r.me ? " me" : "");
      btn.textContent = r.emoji + " " + r.count;
      btn.setAttribute("aria-label", "Reaksyon " + r.emoji + " " + r.count);
      btn.onclick = (e) => {
        e.stopPropagation();
        if (!currentConv) return;
        send({ type: "react", convId: Number(currentConv), messageId: Number(msgId), emoji: r.emoji });
      };
      container.appendChild(btn);
    });
  }

  function scrollToMsg(msgId) {
    const target = document.querySelector('#msgs .msg-wrap[data-msg-id="' + Number(msgId) + '"]');
    if (!target) return;
    target.scrollIntoView({ behavior: "smooth", block: "center" });
    target.classList.add("flash");
    setTimeout(() => target.classList.remove("flash"), 1100);
  }

  // Time (HH:MM) on every bubble; "voye" / "vu" on my own messages; v34 actions & reactions.
  function decorateMsg(d, m) {
    const isMine = !!(me && Number(m.from) === Number(me.id));
    const wrap = document.createElement("div");
    wrap.className = "msg-wrap" + (isMine ? " me" : "");
    if (m.id) wrap.dataset.msgId = String(m.id);

    const meta = document.createElement("div");
    meta.className = "meta";
    const t = document.createElement("span");
    t.className = "mtime";
    t.textContent = clock(m.at);
    meta.appendChild(t);
    if (isMine) {
      const tick = document.createElement("span");
      tick.className = "tick";
      if (m.id) tick.dataset.id = m.id;
      tick.textContent = (currentPeer && currentPeer.isGroup) ? "voye" : (m.readAt ? "vu" : "voye");
      meta.appendChild(tick);
    }

    let actionsBar = null;
    if (!m.deletedAt && m.id) {
      const moreBtn = document.createElement("button");
      moreBtn.type = "button";
      moreBtn.className = "msg-more-btn";
      moreBtn.textContent = "⋯";
      moreBtn.title = "Aksyon";
      moreBtn.setAttribute("aria-label", "Aksyon sou mesaj la");
      meta.appendChild(moreBtn);

      actionsBar = document.createElement("div");
      actionsBar.className = "msg-actions";
      actionsBar.hidden = true;
      QUICK_EMOJIS.forEach((em) => {
        const eb = document.createElement("button");
        eb.type = "button";
        eb.className = "msg-act-emoji";
        eb.textContent = em;
        eb.setAttribute("aria-label", "Reyaji " + em);
        eb.onclick = (e) => {
          e.stopPropagation();
          actionsBar.hidden = true;
          if (!currentConv) return;
          send({ type: "react", convId: Number(currentConv), messageId: Number(m.id), emoji: em });
        };
        actionsBar.appendChild(eb);
      });

      const repBtn = document.createElement("button");
      repBtn.type = "button";
      repBtn.className = "ghost msg-act-btn";
      repBtn.textContent = "Reponn";
      repBtn.onclick = (e) => {
        e.stopPropagation();
        actionsBar.hidden = true;
        setReplyTarget(m);
      };
      actionsBar.appendChild(repBtn);

      if (isMine) {
        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "ghost msg-act-btn del";
        delBtn.textContent = "Efase";
        delBtn.onclick = (e) => {
          e.stopPropagation();
          actionsBar.hidden = true;
          if (!currentConv) return;
          send({ type: "deleteMsg", convId: Number(currentConv), messageId: Number(m.id) });
        };
        actionsBar.appendChild(delBtn);
      }

      moreBtn.onclick = (e) => {
        e.stopPropagation();
        const willOpen = actionsBar.hidden;
        closeAllMsgActions(actionsBar);
        actionsBar.hidden = !willOpen;
      };
    }

    d.appendChild(meta);
    wrap.appendChild(d);
    if (actionsBar) wrap.appendChild(actionsBar);

    const reactEl = document.createElement("div");
    reactEl.className = "msg-reactions";
    if (!m.deletedAt && m.id) renderReactionPills(reactEl, m.id, m.reactions || []);
    wrap.appendChild(reactEl);

    return wrap;
  }

  function renderMessages(list, convId) {
    if (convId && Number(convId) !== Number(currentConv)) return;
    const el = $("msgs");
    el.innerHTML = "";
    msgCache = new Map();
    list.forEach((m) => {
      if (m.id) msgCache.set(Number(m.id), m);
      el.appendChild(decorateMsg(msgNode(m), m));
    });
    el.scrollTop = el.scrollHeight;
  }

  function onNewMessage(o) {
    if (Number(o.convId) === Number(currentConv)) {
      if (o.message && o.message.id) msgCache.set(Number(o.message.id), o.message);
      $("msgs").appendChild(decorateMsg(msgNode(o.message), o.message));
      $("msgs").scrollTop = $("msgs").scrollHeight;
    }
    send({ type: "getConversations" });
    if (me && o.message && o.message.from !== me.id) {
      playMsgSound();
      doVibrate(60);
      const looking = document.hasFocus() && !document.hidden && Number(o.convId) === Number(currentConv);
      if (looking) send({ type: "markRead", convId: Number(o.convId) });
      else notify("Kontak", o.message.media ? (o.message.media.kind === "voice" ? "🎤 Not vokal" : o.message.media.kind === "video" ? "🎬 Videyo" : "📷 Foto") : "Nouvo mesaj");
    }
  }

  function onReaction(o) {
    if (Number(o.convId) !== Number(currentConv)) return;
    const mid = Number(o.messageId);
    const cached = msgCache.get(mid);
    if (cached) cached.reactions = o.reactions || [];
    const wrap = document.querySelector('#msgs .msg-wrap[data-msg-id="' + mid + '"]');
    if (!wrap) return;
    const reactEl = wrap.querySelector(".msg-reactions");
    if (reactEl) renderReactionPills(reactEl, mid, o.reactions || []);
  }

  function onMsgDeleted(o) {
    if (Number(o.convId) === Number(currentConv)) {
      const mid = Number(o.messageId);
      const cached = msgCache.get(mid);
      if (cached) {
        cached.deletedAt = o.deletedAt || Date.now();
        cached.body = "";
        cached.media = null;
        cached.reactions = [];
      }
      const wrap = document.querySelector('#msgs .msg-wrap[data-msg-id="' + mid + '"]');
      if (wrap && cached) {
        wrap.replaceWith(decorateMsg(msgNode(cached), cached));
      } else if (wrap) {
        const stub = { id: mid, from: wrap.classList.contains("me") && me ? me.id : 0, body: "", at: Date.now(), deletedAt: o.deletedAt || Date.now(), reactions: [] };
        wrap.replaceWith(decorateMsg(msgNode(stub), stub));
      }
    }
    send({ type: "getConversations" });
  }

  function onRead(o) {
    if (Number(o.convId) !== Number(currentConv)) return;
    document.querySelectorAll("#msgs .tick").forEach((el) => { el.textContent = "vu"; });
  }

  function onPresence(o) {
    if (currentPeer && Number(currentPeer.id) === Number(o.userId)) {
      $("chatOnline").className = "dot" + (o.online ? " on" : "");
      currentPeer.online = o.online;
    }
    if (me) send({ type: "getConversations" });
  }

  function onTyping(o) {
    if (Number(o.convId) !== Number(currentConv)) return;
    $("typingEl").textContent = (o.fromName || "") + " " + T("typing");
    clearTimeout($("typingEl")._t);
    $("typingEl")._t = setTimeout(() => { $("typingEl").textContent = ""; }, 1500);
  }

  $("msgInput").oninput = () => { if (currentConv) send({ type: "typing", convId: Number(currentConv) }); };
  $("sendBtn").onclick = sendMsg;
  $("msgInput").onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendMsg(); } };

  function sendMsg() {
    const body = $("msgInput").value.trim();
    if (!body || !currentConv) return;
    const clientId = Math.random().toString(36).slice(2) + Date.now().toString(36);
    const item = { clientId, convId: Number(currentConv), body };
    if (replyTarget && replyTarget.id) item.replyToId = Number(replyTarget.id);
    outbox.push(item);
    localStorage.setItem("kontak_outbox", JSON.stringify(outbox));
    $("msgInput").value = "";
    clearReplyTarget();
    flushOutbox();
    if (!navigator.onLine || !ws || ws.readyState !== 1) toast("ap tann rezo…");
  }

  function flushOutbox() {
    if (!ws || ws.readyState !== 1) return;
    outbox.forEach((m) => {
      const msg = m.mediaId
        ? { type: "sendMessage", convId: Number(m.convId), mediaId: m.mediaId, clientId: m.clientId }
        : { type: "sendMessage", convId: Number(m.convId), body: m.body, clientId: m.clientId };
      if (m.replyToId) msg.replyToId = Number(m.replyToId);
      if (m.statusRef) msg.statusRef = m.statusRef;
      send(msg);
    });
  }
  window.addEventListener("online", flushOutbox);

  function satOn() { return localStorage.getItem("kontak_sat") !== "0"; }
  function autoMediaOn() {
    const v = localStorage.getItem("kontak_auto_media");
    return v === null ? !satOn() : v === "1";
  }
  function soundOn() { return localStorage.getItem("kontak_sound") !== "0"; }
  function vibrateOn() { return localStorage.getItem("kontak_vibrate") !== "0"; }
  function statusVisDefault() { return localStorage.getItem("kontak_status_vis") === "contacts" ? "contacts" : "all"; }
  function doVibrate(pattern) {
    if (!vibrateOn()) return;
    try { if (navigator.vibrate) navigator.vibrate(pattern); } catch {}
  }
  function playMsgSound() {
    if (!soundOn()) return;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      const ctx = new Ctx();
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = "sine";
      o.frequency.setValueAtTime(880, ctx.currentTime);
      g.gain.setValueAtTime(0.0001, ctx.currentTime);
      g.gain.linearRampToValueAtTime(0.08, ctx.currentTime + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.14);
      o.connect(g);
      g.connect(ctx.destination);
      o.start(ctx.currentTime);
      o.stop(ctx.currentTime + 0.16);
      setTimeout(() => { try { ctx.close(); } catch {} }, 300);
    } catch {}
  }

  // ---------- v24: voice notes and photos ----------
  const VOICE_MAX_MS = 120000;
  const mediaUrls = new Map();
  function fmtDur(ms) {
    const s = Math.max(0, Math.round((Number(ms) || 0) / 1000));
    return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
  }
  function fmtSize(n) { return n > 1e6 ? (n / 1e6).toFixed(1) + " Mo" : Math.max(1, Math.round(n / 1000)) + " Ko"; }
  async function mediaUrl(id) {
    if (mediaUrls.has(id)) return mediaUrls.get(id);
    const res = await fetch("/media/" + id, { headers: { Authorization: "Bearer " + (localStorage.getItem("kontak_token") || "") } });
    if (!res.ok) throw new Error(res.status === 404 ? "Medya pa disponib" : "Erè rezo");
    const url = URL.createObjectURL(await res.blob());
    mediaUrls.set(id, url);
    return url;
  }
  function videoNode(media) {
    const box = document.createElement("div");
    const vid = document.createElement("video");
    vid.className = "chat-video";
    vid.controls = true;
    vid.playsInline = true;
    vid.setAttribute("playsinline", "");
    vid.preload = satOn() ? "metadata" : "auto";
    vid.src = "/media/" + encodeURIComponent(media.id) + "?token=" + encodeURIComponent(localStorage.getItem("kontak_token") || "");
    box.appendChild(vid);
    return box;
  }
  function msgNode(m) {
    const d = document.createElement("div");
    d.className = "msg" + (me && m.from === me.id ? " me" : "");

    if (m.deletedAt) {
      const del = document.createElement("div");
      del.className = "msg-deleted";
      del.textContent = "Mesaj sa a efase";
      d.appendChild(del);
      return d;
    }

    if (m.statusRef) {
      const sq = document.createElement("div");
      sq.className = "status-quote";
      if (m.statusRef.bgColor) sq.style.borderLeftColor = m.statusRef.bgColor;
      const sh = document.createElement("div");
      sh.className = "status-quote-head";
      sh.textContent = "Estati · " + (m.statusRef.authorName || "Kontak");
      const st = document.createElement("div");
      st.className = "status-quote-text";
      const kLabel = m.statusRef.kind === "video" ? "🎬 Videyo" : m.statusRef.kind === "image" ? "📷 Foto" : "";
      st.textContent = m.statusRef.text || kLabel || "Estati";
      sq.append(sh, st);
      d.appendChild(sq);
    }

    if (m.replyTo) {
      const rq = document.createElement("button");
      rq.type = "button";
      rq.className = "reply-quote";
      const ra = document.createElement("div");
      ra.className = "reply-quote-author";
      ra.textContent = m.replyTo.senderName || "Kontak";
      const rt = document.createElement("div");
      rt.className = "reply-quote-text";
      rt.textContent = m.replyTo.deleted
        ? "Mesaj sa a efase"
        : (m.replyTo.body || (m.replyTo.mediaKind === "video" ? "🎬 Videyo" : m.replyTo.mediaKind === "voice" ? "🎤 Not vokal" : "📷 Foto"));
      rq.append(ra, rt);
      rq.onclick = () => scrollToMsg(m.replyTo.id);
      d.appendChild(rq);
    }

    const media = m.media;
    if (media && media.kind === "voice") d.appendChild(voiceNode(media));
    else if (media && media.kind === "photo") d.appendChild(photoNode(media));
    else if (media && media.kind === "video") d.appendChild(videoNode(media));
    else {
      const text = document.createElement("div");
      text.className = "msg-body";
      appendLinkifiedText(text, m.body);
      d.appendChild(text);
    }
    return d;
  }
  let playing = null;
  function voiceNode(media) {
    const box = document.createElement("div");
    box.className = "voice";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = "▶";
    btn.setAttribute("aria-label", "Jwe not vokal la");
    const bar = document.createElement("div");
    bar.className = "bar";
    const fill = document.createElement("i");
    bar.appendChild(fill);
    const t = document.createElement("span");
    t.className = "t";
    const total = Number(media.durationMs) || 0;
    t.textContent = fmtDur(total);
    box.append(btn, bar, t);
    let audio = null;
    const dur = () => (audio && isFinite(audio.duration) && audio.duration > 0 ? audio.duration * 1000 : total);
    const paint = () => {
      const pos = audio ? audio.currentTime * 1000 : 0;
      fill.style.width = Math.min(100, (pos / Math.max(1, dur())) * 100) + "%";
      t.textContent = audio && !audio.paused ? fmtDur(pos) : fmtDur(total);
    };
    btn.onclick = async () => {
      try {
        if (!audio) {
          btn.textContent = "…";
          btn.disabled = true;
          audio = new Audio(await mediaUrl(media.id));
          audio.preload = "auto";
          audio.ontimeupdate = paint;
          audio.onended = () => { btn.textContent = "▶"; audio.currentTime = 0; paint(); };
          audio.onpause = () => { btn.textContent = "▶"; paint(); };
          audio.onplay = () => { btn.textContent = "❚❚"; };
          btn.disabled = false;
        }
        if (audio.paused) {
          if (playing && playing !== audio) playing.pause();
          playing = audio;
          await audio.play();
        } else audio.pause();
      } catch (err) {
        btn.disabled = false;
        btn.textContent = "▶";
        toast((err && err.message) || "Pa ka jwe li", true);
      }
    };
    bar.onclick = (e) => {
      if (!audio) return btn.onclick();
      const r = bar.getBoundingClientRect();
      audio.currentTime = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * dur() / 1000;
      paint();
    };
    return box;
  }
  function photoNode(media) {
    const box = document.createElement("div");
    const load = async () => {
      box.textContent = "Tann…";
      try {
        const img = document.createElement("img");
        img.className = "photo";
        img.alt = "Foto";
        img.src = await mediaUrl(media.id);
        img.onclick = () => window.open(img.src, "_blank");
        box.textContent = "";
        box.appendChild(img);
      } catch (err) {
        box.textContent = "";
        box.appendChild(btn);
        toast((err && err.message) || "Pa ka chaje foto a", true);
      }
    };
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "photoLoad";
    btn.textContent = "📷 Foto · " + fmtSize(media.size) + " — peze pou wè";
    btn.onclick = load;
    // Respect auto-download setting (off by default in low-network mode).
    if (!autoMediaOn()) box.appendChild(btn);
    else load();
    return box;
  }

  async function uploadMedia(blob, kind, durationMs) {
    if (!currentConv) throw new Error("Chwazi yon konvèsasyon");
    const convId = Number(currentConv);
    const type = String(blob.type || "").split(";")[0] || (kind === "voice" ? "audio/webm" : "image/jpeg");
    let last;
    for (let i = 0; i < 3; i++) {
      try {
        const res = await fetch("/media?convId=" + convId + "&kind=" + kind + "&duration=" + Math.round(durationMs || 0), {
          method: "POST",
          headers: { Authorization: "Bearer " + (localStorage.getItem("kontak_token") || ""), "Content-Type": type },
          body: blob
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.id) {
          const clientId = Math.random().toString(36).slice(2) + Date.now().toString(36);
          outbox.push({ clientId, convId, mediaId: data.id });
          localStorage.setItem("kontak_outbox", JSON.stringify(outbox));
          flushOutbox();
          return;
        }
        last = new Error(data.error === "too-big" ? "Fichye a twò lou" : data.error === "too-long" ? "Not la twò long" : "Pa ka voye l (" + (data.error || res.status) + ")");
        if (res.status < 500) break;
      } catch (err) { last = err; }
      await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
    }
    throw last || new Error("Pa ka voye l");
  }

  // Voice recording: tap 🎤, then Anile / Voye. Opus/webm, AAC/mp4 fallback (iPhone).
  let rec = null;
  function pickAudioType() {
    if (!window.MediaRecorder) return null;
    const list = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/mp4;codecs=mp4a.40.2", "audio/mp4", "audio/aac", "audio/webm"];
    for (const t of list) { try { if (MediaRecorder.isTypeSupported(t)) return t; } catch {} }
    return "";
  }
  function showRec(on) {
    $("recBar").hidden = !on;
    $("composer").hidden = on;
  }
  async function startRec() {
    if (!currentConv) return toast("Chwazi yon konvèsasyon");
    if (rec) return;
    const type = pickAudioType();
    if (type === null || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return toast("Telefòn sa pa ka anrejistre odyo", true);
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch { return toast("Mikwo a bloke. Bay Kontak pèmisyon mikwo a.", true); }
    const opts = { audioBitsPerSecond: satOn() ? 12000 : 24000 };
    if (type) opts.mimeType = type;
    let mr;
    try { mr = new MediaRecorder(stream, opts); } catch { mr = new MediaRecorder(stream); }
    const chunks = [];
    rec = { mr, stream, chunks, started: Date.now(), cancelled: false, timer: null };
    mr.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    mr.onstop = async () => {
      const r = rec;
      rec = null;
      clearInterval(r.timer);
      r.stream.getTracks().forEach((tr) => tr.stop());
      showRec(false);
      if (r.cancelled) return;
      const ms = Math.min(VOICE_MAX_MS, Date.now() - r.started);
      if (ms < 700) return toast("Not la twò kout");
      const blob = new Blob(r.chunks, { type: (mr.mimeType || type || "audio/webm").split(";")[0] });
      try {
        toast("Ap voye not vokal la…");
        await uploadMedia(blob, "voice", ms);
      } catch (err) { toast((err && err.message) || "Pa ka voye not vokal la", true); }
    };
    mr.start(1000);
    showRec(true);
    $("recTime").textContent = "0:00";
    rec.timer = setInterval(() => {
      const ms = Date.now() - rec.started;
      $("recTime").textContent = fmtDur(ms);
      if (ms >= VOICE_MAX_MS) stopRec(false);
    }, 250);
  }
  function stopRec(cancel) {
    if (!rec) return;
    rec.cancelled = !!cancel;
    try { rec.mr.stop(); } catch { showRec(false); rec = null; }
  }
  $("micBtn").onclick = startRec;
  $("recCancel").onclick = () => stopRec(true);
  $("recSend").onclick = () => stopRec(false);

  // Photos: resized and re-encoded in the browser before upload (small for weak networks).
  async function shrinkImage(file) {
    const max = satOn() ? 800 : 1280;
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((resolve, reject) => {
        const i = new Image();
        i.onload = () => resolve(i);
        i.onerror = () => reject(new Error("Foto sa pa li"));
        i.src = url;
      });
      const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(img.naturalWidth * scale));
      c.height = Math.max(1, Math.round(img.naturalHeight * scale));
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      return await new Promise((resolve) => c.toBlob(resolve, "image/jpeg", satOn() ? 0.6 : 0.72));
    } finally { URL.revokeObjectURL(url); }
  }
  $("photoBtn").onclick = () => { if (!currentConv) return toast("Chwazi yon konvèsasyon"); $("photoInput").click(); };
  $("photoInput").onchange = async () => {
    const file = $("photoInput").files && $("photoInput").files[0];
    $("photoInput").value = "";
    if (!file) return;
    try {
      const blob = await shrinkImage(file);
      if (!blob) throw new Error("Foto sa pa li");
      toast("Ap voye foto a…");
      await uploadMedia(blob, "photo", 0);
    } catch (err) { toast((err && err.message) || "Pa ka voye foto a", true); }
  };

  function uploadChatVideo(file, convId, onProgress) {
    return new Promise((resolve, reject) => {
      const mime = String(file.type || "video/mp4").split(";")[0].trim().toLowerCase();
      const xhr = new XMLHttpRequest();
      xhr.open("POST", "/media?convId=" + encodeURIComponent(convId) + "&kind=video");
      xhr.setRequestHeader("Authorization", "Bearer " + (localStorage.getItem("kontak_token") || ""));
      xhr.setRequestHeader("Content-Type", mime || "video/mp4");
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable && onProgress) onProgress(Math.round((e.loaded / e.total) * 100));
      };
      xhr.onload = () => {
        let data = {};
        try { data = JSON.parse(xhr.responseText || "{}"); } catch {}
        if (xhr.status >= 200 && xhr.status < 300 && data.id) resolve(data);
        else reject(new Error(data.error === "too-big" ? "Videyo a twò lou (maks 20 Mo)" : data.error === "bad-type" ? "Fòma videyo pa sipòte (MP4/WebM)" : "Pa ka voye videyo a"));
      };
      xhr.onerror = () => reject(new Error("Erè rezo"));
      xhr.send(file);
    });
  }
  if ($("videoBtn")) $("videoBtn").onclick = () => {
    if (!currentConv) return toast("Chwazi yon konvèsasyon");
    if ($("videoInput")) $("videoInput").click();
  };
  if ($("videoInput")) $("videoInput").onchange = async () => {
    const file = $("videoInput").files && $("videoInput").files[0];
    $("videoInput").value = "";
    if (!file || !currentConv) return;
    if (file.size > 20_000_000) return toast("Videyo a twò lou (maks 20 Mo)", true);
    const convId = Number(currentConv);
    const wrap = $("chatUploadWrap");
    const fill = $("chatUploadFill");
    const pct = $("chatUploadPct");
    if (wrap) wrap.hidden = false;
    if (fill) fill.style.width = "0%";
    if (pct) pct.textContent = "0%";
    try {
      const data = await uploadChatVideo(file, convId, (p) => {
        if (fill) fill.style.width = p + "%";
        if (pct) pct.textContent = p + "%";
      });
      const clientId = Math.random().toString(36).slice(2) + Date.now().toString(36);
      const item = { clientId, convId, mediaId: data.id };
      if (replyTarget && replyTarget.id) item.replyToId = Number(replyTarget.id);
      outbox.push(item);
      localStorage.setItem("kontak_outbox", JSON.stringify(outbox));
      clearReplyTarget();
      flushOutbox();
    } catch (err) {
      toast((err && err.message) || "Pa ka voye videyo a", true);
    } finally {
      if (wrap) wrap.hidden = true;
    }
  };

  syncSettingsUi();

  let iceCache = null;
  async function iceServers() {
    if (!iceCache || iceCache.exp < Date.now()) {
      try {
        const res = await fetch("/turn", { headers: { Authorization: "Bearer " + (localStorage.getItem("kontak_token") || "") } });
        if (!res.ok) throw new Error("turn");
        const data = await res.json();
        iceCache = { exp: Date.now() + 6 * 3600 * 1000, servers: data.iceServers || [] };
      } catch {
        iceCache = { exp: Date.now() + 60 * 1000, servers: [{ urls: "stun:stun.cloudflare.com:3478" }] };
      }
    }
    const servers = iceCache.servers.slice();
    const url = localStorage.getItem("kontak_turn_url");
    if (url) servers.push({ urls: url, username: localStorage.getItem("kontak_turn_user") || "", credential: localStorage.getItem("kontak_turn_pass") || "" });
    return servers;
  }

  let extras = new Map();
  let pc = null, localStream = null, callConv = null, pendingOffer = null, iceQueue = [], pendingDial = null, screenTrack = null;
  let activeCallId = null;
  let peopleCache = [];
  try { peopleCache = JSON.parse(localStorage.getItem("kontak_people") || "[]"); } catch {}

  function flushIce() {
    if (!pc || !pc.remoteDescription) return;
    while (iceQueue.length) pc.addIceCandidate(iceQueue.shift()).catch(() => {});
  }

  function mediaConstraints(wantVideo) {
    if (!wantVideo) return { audio: true, video: false };
    if (satOn()) {
      return {
        audio: true,
        video: { facingMode: "user", width: { ideal: 320, max: 480 }, height: { ideal: 240, max: 360 }, frameRate: { ideal: 12, max: 15 } }
      };
    }
    return {
      audio: true,
      video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 24, max: 30 } }
    };
  }

  async function openMedia(wantVideo) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error("no-media");
    }
    if (!wantVideo) return navigator.mediaDevices.getUserMedia(mediaConstraints(false));
    try {
      const stream = await navigator.mediaDevices.getUserMedia(mediaConstraints(true));
      const track = stream.getVideoTracks()[0];
      if (track) {
        track.enabled = true;
        try { track.contentHint = "detail"; } catch {}
        await track.applyConstraints({
          width: { ideal: 320 },
          height: { ideal: 240 },
          frameRate: { ideal: 10, max: 12 }
        }).catch(() => {});
      }
      return stream;
    } catch (err) {
      toast("Kamera bloke. Ap eseye odyo sèlman.");
      return navigator.mediaDevices.getUserMedia(mediaConstraints(false));
    }
  }

  const callUi = {
    minimized: false,
    swapped: false,
    pipCollapsed: false,
    spotlightId: null,
    stripCollapsed: false,
    hiddenIds: new Set(),
    chromeHidden: false,
    facingMode: "user",
    timerStart: 0,
    timerId: null
  };

  function callInitials(name) {
    const parts = String(name || "K").trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return "K";
    return (parts[0][0] + (parts[1] ? parts[1][0] : "")).toUpperCase();
  }
  function formatCallTime(sec) {
    const s = Math.max(0, Math.floor(sec));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    const mm = String(m).padStart(2, "0");
    const ss = String(r).padStart(2, "0");
    return h > 0 ? h + ":" + mm + ":" + ss : mm + ":" + ss;
  }
  function updateCallTimerDisplay() {
    if (!callUi.timerStart) return;
    const txt = formatCallTime((Date.now() - callUi.timerStart) / 1000);
    if ($("callTimer")) { $("callTimer").textContent = txt; $("callTimer").hidden = false; }
    if ($("miniBarTime")) $("miniBarTime").textContent = txt;
    if ($("miniPipTime")) $("miniPipTime").textContent = txt;
  }
  function startCallTimer(initialSeconds = 0) {
    if (callUi.timerId) clearInterval(callUi.timerId);
    callUi.timerStart = Date.now() - Math.max(0, initialSeconds) * 1000;
    updateCallTimerDisplay();
    callUi.timerId = setInterval(updateCallTimerDisplay, 1000);
  }
  function stopCallTimer() {
    if (callUi.timerId) { clearInterval(callUi.timerId); callUi.timerId = null; }
    callUi.timerStart = 0;
    if ($("callTimer")) { $("callTimer").textContent = "00:00"; $("callTimer").hidden = true; }
    if ($("miniBarTime")) $("miniBarTime").textContent = "00:00";
    if ($("miniPipTime")) $("miniPipTime").textContent = "00:00";
  }
  function fillCallAvatar(el, person, fallbackInit) {
    if (!el) return;
    const ak = person && (person.avatarKey || person.avatar_key);
    if (ak) {
      el.innerHTML = "";
      const img = document.createElement("img");
      img.alt = "";
      img.src = avatarUrl(ak);
      img.onerror = () => { el.innerHTML = ""; el.textContent = fallbackInit; };
      el.appendChild(img);
      return;
    }
    el.innerHTML = "";
    el.textContent = fallbackInit;
  }
  function setCallName(name, person) {
    const label = name || "Kontak";
    const init = callInitials(label);
    const p = person || (currentPeer && (currentPeer.name === label || currentPeer.phone === label) ? currentPeer : null);
    if ($("remoteName")) $("remoteName").textContent = label;
    if ($("callTitle")) $("callTitle").textContent = label;
    if ($("audioPeerName")) $("audioPeerName").textContent = label;
    if ($("miniBarName")) $("miniBarName").textContent = label;
    if ($("miniPipName")) $("miniPipName").textContent = label;
    fillCallAvatar($("remoteAvatar"), p, init);
    fillCallAvatar($("audioAvatar"), p, init);
    fillCallAvatar($("miniPipAvatar"), p, init);
  }
  function streamHasVideo(stream) {
    return !!(stream && stream.getVideoTracks && stream.getVideoTracks().some((t) => t.enabled !== false && t.readyState !== "ended"));
  }
  function tileHasVideo(tile) {
    const v = tile && tile.querySelector("video");
    return streamHasVideo(v && v.srcObject);
  }
  function syncCallButtons() {
    const audioTrack = localStream && localStream.getAudioTracks()[0];
    const muted = audioTrack ? !audioTrack.enabled : false;
    const videoTrack = localStream && localStream.getVideoTracks()[0];
    const camOff = videoTrack ? !videoTrack.enabled : !streamHasVideo($("localVid") && $("localVid").srcObject);
    if ($("muteBtn")) {
      $("muteBtn").classList.toggle("is-off", muted);
      $("muteBtn").setAttribute("aria-pressed", String(muted));
      $("muteBtn").title = muted ? "Mikwo koupe" : "Mikwo";
    }
    if ($("miniMuteBtn")) {
      $("miniMuteBtn").classList.toggle("is-off", muted);
      $("miniMuteBtn").setAttribute("aria-pressed", String(muted));
    }
    if ($("camBtn")) {
      $("camBtn").classList.toggle("is-off", camOff);
      $("camBtn").setAttribute("aria-pressed", String(camOff));
      $("camBtn").title = camOff ? "Kamera koupe" : "Kamera";
    }
    if ($("shareBtn")) {
      const canShare = !!(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia);
      const isAudioOnly = $("videoOverlay") && $("videoOverlay").classList.contains("audio-only");
      $("shareBtn").hidden = !canShare || isAudioOnly;
      $("shareBtn").classList.toggle("is-active", !!screenTrack);
      $("shareBtn").title = screenTrack ? "Kanpe pataj ekran" : "Pataje ekran";
    }
    if ($("flipCamBtn")) {
      const isAudioOnly = $("videoOverlay") && $("videoOverlay").classList.contains("audio-only");
      $("flipCamBtn").hidden = isAudioOnly;
    }
  }
  function renderAudioGroup(tiles) {
    const list = $("audioGroupList");
    if (!list) return;
    if (tiles.length < 3) {
      list.hidden = true;
      list.textContent = "";
      return;
    }
    list.hidden = false;
    list.textContent = "";
    tiles.forEach((tile) => {
      const name = (tile.querySelector(".tileName") && tile.querySelector(".tileName").textContent) || "Kontak";
      const card = document.createElement("div");
      card.className = "audio-member";
      const av = document.createElement("div");
      av.className = "call-avatar sm";
      av.textContent = callInitials(name);
      const sp = document.createElement("span");
      sp.textContent = name;
      card.append(av, sp);
      list.appendChild(card);
    });
  }
  function renderSpotlightStrip(tiles, spotId) {
    const track = $("stripTrack");
    if (!track) return;
    track.textContent = "";
    const others = tiles.filter((t) => t.dataset.pid !== spotId);
    others.forEach((tile) => {
      const pid = tile.dataset.pid;
      const name = (tile.querySelector(".tileName") && tile.querySelector(".tileName").textContent) || "Kontak";
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "strip-thumb" + (pid === "local" ? " is-local" : "");
      btn.dataset.pid = pid;
      btn.setAttribute("aria-label", "Agrandi " + name);
      const src = tile.querySelector("video") && tile.querySelector("video").srcObject;
      if (streamHasVideo(src)) {
        const v = document.createElement("video");
        v.autoplay = true;
        v.playsInline = true;
        v.muted = true;
        v.srcObject = src;
        v.play().catch(() => {});
        btn.appendChild(v);
      } else {
        const fb = document.createElement("div");
        fb.className = "thumb-fallback";
        const av = document.createElement("div");
        av.className = "call-avatar sm";
        av.textContent = callInitials(name);
        fb.appendChild(av);
        btn.appendChild(fb);
      }
      const lbl = document.createElement("span");
      lbl.className = "thumb-name";
      lbl.textContent = name;
      btn.appendChild(lbl);
      btn.onclick = (e) => {
        e.stopPropagation();
        callUi.spotlightId = pid;
        layoutCall();
      };
      track.appendChild(btn);
    });
  }
  function syncMiniCall() {
    const overlay = $("videoOverlay");
    const bar = $("callMiniBar");
    const pip = $("callMiniPip");
    const miniVid = $("miniVid");
    if (!overlay || !bar || !pip) return;
    if (!callUi.minimized) {
      bar.hidden = true;
      pip.hidden = true;
      if (miniVid) miniVid.srcObject = null;
      return;
    }
    overlay.hidden = true;
    const isAudioOnly = overlay.classList.contains("audio-only");
    if (isAudioOnly) {
      bar.hidden = false;
      pip.hidden = true;
      if (miniVid) miniVid.srcObject = null;
    } else {
      bar.hidden = true;
      pip.hidden = false;
      let pickTile = callUi.spotlightId
        ? document.querySelector('#vids .tile[data-pid="' + callUi.spotlightId + '"]')
        : null;
      if (!pickTile) pickTile = callUi.swapped ? $("localTile") : $("remoteTile");
      let src = pickTile && pickTile.querySelector("video") && pickTile.querySelector("video").srcObject;
      if (!streamHasVideo(src)) {
        const anyVid = Array.from(document.querySelectorAll("#vids .tile video")).find((v) => streamHasVideo(v.srcObject));
        src = anyVid ? anyVid.srcObject : null;
      }
      if (miniVid) {
        if (miniVid.srcObject !== src) miniVid.srcObject = src || null;
        if (src) miniVid.play().catch(() => {});
      }
      pip.classList.toggle("no-vid", !streamHasVideo(src));
    }
  }
  function minimizeCall() {
    callUi.minimized = true;
    callUi.chromeHidden = false;
    syncMiniCall();
  }
  function restoreCall() {
    callUi.minimized = false;
    if ($("videoOverlay")) $("videoOverlay").hidden = false;
    syncMiniCall();
    layoutCall();
  }
  function layoutCall() {
    const box = $("videoOverlay");
    const vids = $("vids");
    if (!box || !vids) return;
    const tiles = Array.from(vids.querySelectorAll(".tile"));
    tiles.forEach((tile) => {
      const hasV = tileHasVideo(tile);
      tile.classList.toggle("cam-off", !hasV);
      if (tile.classList.contains("extra")) tile.classList.toggle("voice", !hasV);
    });
    const anyVideo = tiles.some((t) => tileHasVideo(t));
    const isAudioOnly = !anyVideo;
    box.classList.toggle("audio-only", isAudioOnly);
    box.classList.toggle("no-cam", !tileHasVideo($("localTile")));
    if ($("audioStage")) $("audioStage").hidden = !isAudioOnly;
    if (isAudioOnly) {
      renderAudioGroup(tiles);
      box.classList.remove("grid", "spotlight", "swapped", "pip-collapsed", "chrome-hidden");
      box.classList.add("pip");
      if ($("pipPill")) $("pipPill").hidden = true;
      if ($("spotlightGridBtn")) $("spotlightGridBtn").hidden = true;
      if ($("stripWrap")) $("stripWrap").hidden = true;
      if ($("stripPill")) $("stripPill").hidden = true;
      if ($("hiddenTilesPill")) $("hiddenTilesPill").hidden = true;
      syncCallButtons();
      syncMiniCall();
      return;
    }

    if (tiles.length < 3) {
      callUi.spotlightId = null;
      callUi.stripCollapsed = false;
      callUi.hiddenIds.clear();
      tiles.forEach((t) => { t.classList.remove("is-spotlight", "is-hidden"); });
      box.classList.add("pip");
      box.classList.remove("grid", "spotlight");
      box.classList.toggle("swapped", callUi.swapped);
      box.classList.toggle("pip-collapsed", callUi.pipCollapsed);
      if ($("pipPill")) {
        const pipName = callUi.swapped ? (($("remoteName") && $("remoteName").textContent) || "Kontak") : "Ou";
        $("pipPill").textContent = pipName + " ⤢";
        $("pipPill").hidden = !callUi.pipCollapsed;
      }
      if ($("spotlightGridBtn")) $("spotlightGridBtn").hidden = true;
      if ($("stripWrap")) $("stripWrap").hidden = true;
      if ($("stripPill")) $("stripPill").hidden = true;
      if ($("hiddenTilesPill")) $("hiddenTilesPill").hidden = true;
    } else {
      box.classList.remove("pip", "swapped", "pip-collapsed");
      if ($("pipPill")) $("pipPill").hidden = true;
      const spotTile = callUi.spotlightId
        ? tiles.find((t) => t.dataset.pid === callUi.spotlightId)
        : null;
      if (spotTile) {
        box.classList.add("spotlight");
        box.classList.remove("grid");
        tiles.forEach((t) => {
          t.classList.remove("is-hidden");
          t.classList.toggle("is-spotlight", t === spotTile);
        });
        if ($("spotlightGridBtn")) $("spotlightGridBtn").hidden = false;
        if ($("hiddenTilesPill")) $("hiddenTilesPill").hidden = true;
        const othersCount = tiles.length - 1;
        if (callUi.stripCollapsed) {
          if ($("stripWrap")) $("stripWrap").hidden = true;
          if ($("stripPill")) {
            $("stripPill").textContent = othersCount + " lòt moun ▴";
            $("stripPill").hidden = false;
          }
        } else {
          if ($("stripWrap")) $("stripWrap").hidden = false;
          if ($("stripPill")) $("stripPill").hidden = true;
          renderSpotlightStrip(tiles, callUi.spotlightId);
        }
      } else {
        callUi.spotlightId = null;
        box.classList.add("grid");
        box.classList.remove("spotlight");
        if ($("spotlightGridBtn")) $("spotlightGridBtn").hidden = true;
        if ($("stripWrap")) $("stripWrap").hidden = true;
        if ($("stripPill")) $("stripPill").hidden = true;
        let visibleCount = 0;
        let hiddenCount = 0;
        tiles.forEach((t) => {
          t.classList.remove("is-spotlight");
          const wantHide = callUi.hiddenIds.has(t.dataset.pid);
          t.classList.toggle("is-hidden", wantHide);
          if (wantHide) hiddenCount++;
          else visibleCount++;
        });
        if (visibleCount === 0 && tiles.length) {
          callUi.hiddenIds.clear();
          tiles.forEach((t) => t.classList.remove("is-hidden"));
          visibleCount = tiles.length;
          hiddenCount = 0;
        }
        vids.dataset.count = visibleCount <= 4 ? String(visibleCount) : "many";
        if ($("hiddenTilesPill")) {
          $("hiddenTilesPill").textContent = "Moun kache (" + hiddenCount + ") ▴";
          $("hiddenTilesPill").hidden = hiddenCount === 0;
        }
      }
    }
    box.classList.toggle("chrome-hidden", callUi.chromeHidden);
    syncCallButtons();
    syncMiniCall();
  }
  function systemRing(title, body) {
    const msg = { type: "ring", title, body };
    if (navigator.serviceWorker && navigator.serviceWorker.controller) navigator.serviceWorker.controller.postMessage(msg);
    else if (navigator.serviceWorker) navigator.serviceWorker.ready.then((reg) => reg.active && reg.active.postMessage(msg)).catch(() => {});
  }
  function systemStopRing() {
    const msg = { type: "stop-ring" };
    if (navigator.serviceWorker && navigator.serviceWorker.controller) navigator.serviceWorker.controller.postMessage(msg);
  }
  function attachVideo(id, stream) {
    const el = $(id);
    if (!el) return;
    el.playsInline = true;
    el.autoplay = true;
    if (id === "localVid") el.muted = true;
    el.srcObject = stream || null;
    if (stream) el.play().catch(() => {});
  }

  async function limitVideoBitrate() {
    if (!pc) return;
    const sender = pc.getSenders().find((s) => s.track && s.track.kind === "video");
    if (!sender) return;
    try {
      const params = sender.getParameters();
      if (!params.encodings || !params.encodings.length) params.encodings = [{}];
      params.encodings[0].maxBitrate = satOn() ? 90000 : 350000;
      params.encodings[0].maxFramerate = satOn() ? 10 : 24;
      await sender.setParameters(params);
    } catch {}
    const audio = pc.getSenders().find((s) => s.track && s.track.kind === "audio");
    if (audio && satOn()) {
      try {
        const params = audio.getParameters();
        if (!params.encodings || !params.encodings.length) params.encodings = [{}];
        params.encodings[0].maxBitrate = 16000;
        await audio.setParameters(params);
      } catch {}
    }
  }

  async function wirePc() {
    pc = new RTCPeerConnection({ iceServers: await iceServers() });
    localStream.getTracks().forEach((t) => pc.addTrack(t, localStream));
    pc.onicecandidate = (e) => {
      if (e.candidate) send({ type: "callIce", convId: callConv, callId: activeCallId, candidate: e.candidate.toJSON() });
    };
    pc.ontrack = (e) => {
      let remote = $("remoteVid").srcObject;
      if (!(remote instanceof MediaStream)) remote = new MediaStream();
      if (!remote.getTracks().some((t) => t.id === e.track.id)) remote.addTrack(e.track);
      attachVideo("remoteVid", remote);
      if (e.track.kind === "video") $("callStat").textContent = "Kamera konekte";
      layoutCall();
    };
    pc.onconnectionstatechange = () => {
      if (!pc) return;
      if (pc.connectionState === "connected") {
        const hasVideo = localStream && localStream.getVideoTracks().some((t) => t.enabled);
        $("callStat").textContent = hasVideo ? "Apèl videyo" : "Apèl odyo";
        if (!callUi.timerStart) startCallTimer();
        if (pc._drop) { clearTimeout(pc._drop); pc._drop = null; }
      }
      if (pc.connectionState === "failed") endCall();
      if (pc.connectionState === "disconnected" && !pc._drop) {
        const dying = pc;
        dying._drop = setTimeout(async () => {
          if (pc !== dying || dying.connectionState === "connected") return;
          $("callStat").textContent = "Rekoneksyon…";
          try {
            if (dying.restartIce) dying.restartIce();
            const offer = await dying.createOffer({ iceRestart: true });
            await dying.setLocalDescription(offer);
            send({ type: "callOffer", convId: callConv, callId: activeCallId, offer: dying.localDescription.toJSON(), reneg: true });
          } catch {}
          setTimeout(() => {
            if (pc === dying && dying.connectionState !== "connected") endCall();
          }, 12000);
        }, 2000);
      }
    };
  }

  async function startCall(audioOnly) {
    if (!currentConv || !currentPeer) return toast("Chwazi yon konvèsasyon");
    if (currentPeer.isGroup) return toast("Apèl gwoup poko pare");
    if (pc) endCall(true);
    callConv = Number(currentConv);
    const wantVideo = !audioOnly;
    $("videoOverlay").hidden = false;
    setCallName((currentPeer && (currentPeer.name || currentPeer.phone)) || "Kontak");
    layoutCall();
    $("callStat").textContent = wantVideo ? "Ap mande kamera a…" : "Ap mande mikwo a…";
    try {
      localStream = await openMedia(wantVideo);
      const hasVideo = localStream.getVideoTracks().length > 0;
      attachVideo("localVid", localStream);
      layoutCall();
      await wirePc();
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await limitVideoBitrate();
      if (!send({ type: "callOffer", convId: callConv, offer: pc.localDescription.toJSON(), audioOnly: !hasVideo })) {
        $("callStat").textContent = "Pa konekte. Tann 2 segonn.";
        return;
      }
      startRing(true);
    } catch (err) {
      const denied = err && (err.name === "NotAllowedError" || err.name === "PermissionDeniedError");
      const msg = denied
        ? "Mikwo bloke. Nan reglaj Chrome, pèmèt mikwo pou Kontak."
        : "Apèl pa kòmanse. " + ((err && (err.message || err.name)) || "");
      if ($("callStat")) $("callStat").textContent = msg;
      toast(msg);
    }
  }

  function onIncomingCall(o) {
    if (!me || o.from === me.id || !o.offer) return;
    if (pc && callConv && Number(o.convId) === Number(callConv)) {
      pc.setRemoteDescription(new RTCSessionDescription(o.offer)).then(async () => {
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        await limitVideoBitrate();
        send({ type: "callAnswer", convId: callConv, callId: activeCallId || o.callId, answer: pc.localDescription.toJSON() });
        flushIce();
      }).catch(() => {});
      return;
    }
    pendingOffer = o;
    if (o.callId) activeCallId = o.callId;
    if (nativePendingAction && Date.now() - nativePendingAction.at < 20000) {
      const act = nativePendingAction;
      if (!act.callId || !o.callId || act.callId === o.callId) {
        nativePendingAction = null;
        if (act.action === "accept") { $("acceptBtn").click(); return; }
        if (act.action === "decline") { $("declineBtn").click(); return; }
      }
    }
    if (autoAccept) {
      autoAccept = false;
      $("acceptBtn").click();
      return;
    }
    $("incomingFrom").textContent = (o.fromName || "Kontak") + " ap rele ou";
    $("incoming").hidden = false;
    doVibrate([300, 150, 300]);
    startRing(false);
    systemRing("Apèl Kontak", (o.fromName || "Yon moun") + " ap rele ou");
  }

  $("acceptBtn").onclick = async () => {
    if (pendingOffer && pendingOffer.invite) {
      const o = pendingOffer;
      pendingOffer = null;
      $("incoming").hidden = true;
      stopRing();
      callConv = Number(o.convId) || callConv;
      $("videoOverlay").hidden = false;
      setCallName(o.fromName || "Kontak");
      $("callStat").textContent = "Ap antre nan apèl la…";
      try {
        localStream = await openMedia(false);
        attachVideo("localVid", localStream);
        for (const person of (o.with || [])) await meshOfferTo(person.id);
        $("callStat").textContent = "Nan apèl la";
      } catch (err) {
        toast("Mikwo pa disponib");
        endCall();
      }
      return;
    }
    if (!pendingOffer || !pendingOffer.offer) return;
    const o = pendingOffer;
    pendingOffer = null;
    $("incoming").hidden = true;
    stopRing();
    callConv = Number(o.convId);
    const wantVideo = !o.audioOnly;
    $("videoOverlay").hidden = false;
    setCallName(o.fromName || "Kontak");
    layoutCall();
    $("callStat").textContent = wantVideo ? "Ap limen kamera…" : "Ap reponn an odyo…";
    try {
      localStream = await openMedia(wantVideo);
      attachVideo("localVid", localStream);
      $("callStat").textContent = "Ap reponn…";
      await wirePc();
      await pc.setRemoteDescription(new RTCSessionDescription(o.offer));
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await limitVideoBitrate();
      send({ type: "callAnswer", convId: callConv, callId: activeCallId || o.callId, answer: pc.localDescription.toJSON() });
      flushIce();
    } catch (err) {
      toast("Mikwo/kamera pa disponib");
      endCall();
    }
  };

  $("declineBtn").onclick = () => {
    const cid = (pendingOffer && pendingOffer.callId) || activeCallId;
    if (pendingOffer) send({ type: "callDecline", convId: pendingOffer.convId, callId: cid });
    pendingOffer = null;
    $("incoming").hidden = true;
    stopRing();
    nativeEndCall(cid);
  };

  function onCallAnswer(o) {
    if (!pc || !o.answer) return;
    stopRing();
    pc.setRemoteDescription(new RTCSessionDescription(o.answer)).then(flushIce).catch(() => {});
  }

  function onRemoteIce(o) {
    if (!o.candidate) return;
    const c = new RTCIceCandidate(o.candidate);
    if (!pc || !pc.remoteDescription) iceQueue.push(c);
    else pc.addIceCandidate(c).catch(() => {});
  }

  let ringTimer = null;
  let ringCtx = null;
  function stopRing() {
    if (ringTimer) clearInterval(ringTimer);
    ringTimer = null;
    if (ringCtx) { ringCtx.close().catch(() => {}); ringCtx = null; }
    systemStopRing();
  }
  function ringTone(ctx, freqs, at, dur, peak) {
    const master = ctx.createGain();
    master.gain.setValueAtTime(0.0001, at);
    master.gain.linearRampToValueAtTime(peak, at + 0.03);
    master.gain.setValueAtTime(peak * 0.85, at + Math.max(0.05, dur - 0.08));
    master.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    master.connect(ctx.destination);
    freqs.forEach(([freq, weight]) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = "sine";
      o.frequency.setValueAtTime(freq, at);
      g.gain.setValueAtTime(weight, at);
      o.connect(g);
      g.connect(master);
      o.start(at);
      o.stop(at + dur + 0.02);
    });
  }
  function startRing(outgoing) {
    stopRing();
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    ringCtx = new Ctx();
    if (ringCtx.state === "suspended") ringCtx.resume().catch(() => {});
    const burst = () => {
      if (!ringCtx) return;
      const t = ringCtx.currentTime;
      if (outgoing) {
        // Classic soft ringback dual-tone (440 + 480 Hz)
        ringTone(ringCtx, [[440, 0.55], [480, 0.45]], t, 1.2, 0.06);
      } else {
        // Realistic double phone ring with warm harmonics
        const chord = [[440, 0.5], [480, 0.35], [880, 0.12], [960, 0.08]];
        ringTone(ringCtx, chord, t, 0.42, 0.12);
        ringTone(ringCtx, chord, t + 0.58, 0.42, 0.12);
      }
    };
    burst();
    ringTimer = setInterval(burst, outgoing ? 3500 : 3000);
  }

  // Native Capacitor bridge (Android FCM + Full-Screen Intent / iOS PushKit + CallKit)
  let nativeBridgeReady = false;
  let nativePendingAction = null;
  function nativeCallPlugin() {
    return window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.KontakCall
      ? window.Capacitor.Plugins.KontakCall
      : null;
  }
  function sendNativeTokenPayload(info) {
    if (!info || !info.token || !info.platform) return;
    send({
      type: "nativePushSubscribe",
      platform: info.platform,
      token: String(info.token),
      bundleId: info.bundleId || undefined,
      sandbox: !!info.sandbox
    });
  }
  async function syncNativePushToken() {
    const plugin = nativeCallPlugin();
    if (!plugin || typeof plugin.getPushToken !== "function") return;
    try {
      const info = await plugin.getPushToken();
      sendNativeTokenPayload(info);
    } catch {}
  }
  function handleNativeCallAction(action, callId) {
    if (!action) return;
    if (action === "accept") {
      if (pendingOffer) {
        $("acceptBtn").click();
      } else {
        nativePendingAction = { action: "accept", callId: callId || "", at: Date.now() };
        send({ type: "replayCall" });
      }
    } else if (action === "decline") {
      if (pendingOffer) {
        $("declineBtn").click();
      } else {
        nativePendingAction = { action: "decline", callId: callId || "", at: Date.now() };
        send({ type: "dismissCall" });
        nativeEndCall(callId || activeCallId);
      }
    }
  }
  async function checkNativePendingAction() {
    const plugin = nativeCallPlugin();
    if (!plugin || typeof plugin.consumePendingAction !== "function") return;
    try {
      const pending = await plugin.consumePendingAction();
      if (pending && pending.action) {
        handleNativeCallAction(pending.action, pending.callId || "");
      }
    } catch {}
  }
  function nativeEndCall(callId) {
    const plugin = nativeCallPlugin();
    if (!plugin || typeof plugin.endCall !== "function") return;
    try { plugin.endCall({ callId: String(callId || "") }).catch(() => {}); } catch {}
  }
  function initNativeCallBridge() {
    if (nativeBridgeReady) return;
    const plugin = nativeCallPlugin();
    if (!plugin || typeof plugin.addListener !== "function") return;
    nativeBridgeReady = true;
    try {
      plugin.addListener("pushToken", (info) => sendNativeTokenPayload(info));
      plugin.addListener("callAccept", (data) => handleNativeCallAction("accept", data && data.callId));
      plugin.addListener("callDecline", (data) => handleNativeCallAction("decline", data && data.callId));
    } catch {}
  }
  function isIos() {
    return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  }
  function isStandalone() {
    return window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
  }
  function showIosCard() {
    const card = $("iosCard");
    if (!card) return;
    const hint = $("iosHint");
    if (!isStandalone()) {
      hint.textContent = "1. Bouton Pataje. 2. Ajoute sou ekran kay. 3. Ouvri Kontak depi ikòn nan, epi pèmèt mikwo, kamera ak notifikasyon.";
    } else {
      hint.textContent = "Pèmèt notifikasyon pou apèl la sonnen lè Kontak fèmen. Pèmèt mikwo ak kamera pou apèl yo.";
    }
    card.hidden = false;
  }
  async function allowMedia(video) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return toast("Telefòn sa pa bay mikwo a");
    try {
      const stream = await navigator.mediaDevices.getUserMedia(video ? { audio: true, video: { facingMode: "user" } } : { audio: true, video: false });
      stream.getTracks().forEach((t) => t.stop());
      localStorage.setItem(video ? "kontak_ios_cam" : "kontak_ios_mic", "1");
      toast(video ? "Kamera pèmèt" : "Mikwo pèmèt");
    } catch (err) {
      const denied = err && (err.name === "NotAllowedError" || err.name === "PermissionDeniedError");
      toast(denied ? "Refize. Réglages iPhone → Kontak → Mikwo ak Kamera." : "Pa disponib");
    }
  }
  function b64ToBuf(s) {
    const pad = "=".repeat((4 - (s.length % 4)) % 4);
    const bin = atob(String(s).replace(/-/g, "+").replace(/_/g, "/") + pad);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function sameVapid(sub, key) {
    const have = sub && sub.options && sub.options.applicationServerKey;
    if (have) {
      const a = new Uint8Array(have);
      const b = b64ToBuf(key);
      return a.length === b.length && a.every((v, i) => v === b[i]);
    }
    return localStorage.getItem("kontak_vapid") === key;
  }
  async function loadVapid() {
    const res = await fetch("/vapid");
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.key) throw new Error(data.error || "vapid-missing");
    return data.key;
  }
  async function enablePush() {
    if (isIos() && !isStandalone()) {
      showIosCard();
      return toast("Enstale Kontak sou ekran kay la anvan notifikasyon yo");
    }
    if (!("Notification" in window) || !("serviceWorker" in navigator) || !("PushManager" in window)) {
      return toast("Telefòn sa pa aksepte notifikasyon");
    }
    let perm = Notification.permission;
    if (perm === "default") {
      try { perm = await Notification.requestPermission(); } catch { return; }
    }
    if (perm !== "granted") return;
    try {
      const reg = await navigator.serviceWorker.ready;
      const key = await loadVapid();
      let sub = await reg.pushManager.getSubscription();
      let previous = null;
      if (sub && !sameVapid(sub, key)) {
        // Server key rotated: the old subscription can no longer be used.
        previous = sub.endpoint;
        try { await sub.unsubscribe(); } catch {}
        sub = null;
      }
      if (!sub) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: b64ToBuf(key)
        });
      }
      localStorage.setItem("kontak_vapid", key);
      if (!send({ type: "pushSubscribe", subscription: sub.toJSON(), previous })) throw new Error("offline");
      toast("Notifikasyon aktive");
    } catch (err) {
      toast("Notifikasyon pa mache: " + ((err && err.message) || "erè"));
    }
  }
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && (!ws || ws.readyState !== 1)) connect();
  });
  async function notify(title, body) {
    if (!("Notification" in window) || Notification.permission !== "granted") return;
    try {
      const reg = navigator.serviceWorker && await navigator.serviceWorker.getRegistration();
      if (reg && reg.showNotification) await reg.showNotification(title, { body, tag: "kontak", renotify: true });
      else new Notification(title, { body, tag: "kontak" });
    } catch {
      try { new Notification(title, { body }); } catch {}
    }
  }

  function onCallBusy() {
    toast("Moun sa deja nan yon apèl.");
    endCall(false);
  }

  function endCall(notifyPeer = true) {
    stopRing();
    extras.forEach((extra) => { try { extra.close(); } catch {} });
    extras.clear();
    document.querySelectorAll("#vids .tile.extra").forEach((el) => el.remove());
    document.querySelectorAll("audio[id^='extraAudio']").forEach((el) => el.remove());
    if (screenTrack) { try { screenTrack.stop(); } catch {} screenTrack = null; }
    stopCallTimer();
    callUi.minimized = false;
    callUi.swapped = false;
    callUi.pipCollapsed = false;
    callUi.spotlightId = null;
    callUi.stripCollapsed = false;
    callUi.hiddenIds.clear();
    callUi.chromeHidden = false;
    if (pc) { try { pc.close(); } catch {} pc = null; }
    if (localStream) { localStream.getTracks().forEach((t) => t.stop()); localStream = null; }
    $("videoOverlay").hidden = true;
    $("incoming").hidden = true;
    $("remoteVid").srcObject = null;
    $("localVid").srcObject = null;
    if ($("miniVid")) $("miniVid").srcObject = null;
    if ($("callMiniBar")) $("callMiniBar").hidden = true;
    if ($("callMiniPip")) $("callMiniPip").hidden = true;
    layoutCall();
    if (notifyPeer && callConv) send({ type: "callHangup", convId: callConv, callId: activeCallId });
    nativeEndCall(activeCallId);
    activeCallId = null;
    callConv = null;
    iceQueue = [];
    pendingOffer = null;
  }
  $("hangBtn").onclick = () => endCall();
  $("muteBtn").onclick = () => {
    if (!localStream) {
      $("muteBtn").classList.toggle("is-off");
      if ($("miniMuteBtn")) $("miniMuteBtn").classList.toggle("is-off", $("muteBtn").classList.contains("is-off"));
      return;
    }
    const t = localStream.getAudioTracks()[0];
    if (!t) return;
    t.enabled = !t.enabled;
    syncCallButtons();
  };
  $("camBtn").onclick = async () => {
    if (!localStream) return;
    let t = localStream.getVideoTracks()[0];
    if (!t && pc) {
      try {
        const cam = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: callUi.facingMode } });
        t = cam.getVideoTracks()[0];
        localStream.addTrack(t);
        pc.addTrack(t, localStream);
        attachVideo("localVid", localStream);
        layoutCall();
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        await limitVideoBitrate();
        send({ type: "callOffer", convId: callConv, offer: pc.localDescription.toJSON(), audioOnly: false });
      } catch (err) {
        toast("Kamera pa disponib. Otorize kamera a nan navigatè a.");
      }
      return;
    }
    if (!t) return;
    t.enabled = !t.enabled;
    layoutCall();
  };
  if ($("flipCamBtn")) $("flipCamBtn").onclick = async () => {
    if (!localStream || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return;
    const nextMode = callUi.facingMode === "user" ? "environment" : "user";
    try {
      const cam = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: nextMode } } });
      const newTrack = cam.getVideoTracks()[0];
      if (!newTrack) return;
      const oldTrack = localStream.getVideoTracks()[0];
      if (pc) {
        const sender = pc.getSenders().find((s) => s.track && s.track.kind === "video");
        if (sender) await sender.replaceTrack(newTrack);
      }
      if (oldTrack) { localStream.removeTrack(oldTrack); try { oldTrack.stop(); } catch {} }
      localStream.addTrack(newTrack);
      callUi.facingMode = nextMode;
      attachVideo("localVid", localStream);
      layoutCall();
    } catch {
      toast("Pa ka chanje kamera a");
    }
  };
  $("shareBtn").onclick = async () => {
    if (!pc || !localStream) return;
    const sender = pc.getSenders().find((s) => s.track && s.track.kind === "video");
    if (screenTrack) {
      const ending = screenTrack;
      screenTrack = null;
      ending.onended = null;
      const cam = localStream.getVideoTracks()[0] || null;
      if (sender) await sender.replaceTrack(cam);
      try { ending.stop(); } catch {}
      attachVideo("localVid", localStream);
      syncCallButtons();
      return;
    }
    try {
      const display = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      screenTrack = display.getVideoTracks()[0];
      screenTrack.onended = () => { if (screenTrack) $("shareBtn").click(); };
      if (sender) await sender.replaceTrack(screenTrack);
      else {
        pc.addTrack(screenTrack, localStream);
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        await limitVideoBitrate();
        send({ type: "callOffer", convId: callConv, offer: pc.localDescription.toJSON(), audioOnly: false });
      }
      const preview = new MediaStream([screenTrack]);
      attachVideo("localVid", preview);
      syncCallButtons();
    } catch {
      toast("Pataj ekran refize");
    }
  };

  // v32: Call UI interactions (minimize, restore, swap PiP, spotlight, strip collapse)
  if ($("callMinBtn")) $("callMinBtn").onclick = () => minimizeCall();
  if ($("miniBarExpand")) $("miniBarExpand").onclick = () => restoreCall();
  if ($("miniPipExpand")) $("miniPipExpand").onclick = (e) => { e.stopPropagation(); restoreCall(); };
  if ($("callMiniPip")) $("callMiniPip").onclick = (e) => {
    if (e.target && e.target.closest("button")) return;
    restoreCall();
  };
  if ($("miniHangBtn")) $("miniHangBtn").onclick = (e) => { e.stopPropagation(); endCall(); };
  if ($("miniPipHang")) $("miniPipHang").onclick = (e) => { e.stopPropagation(); endCall(); };
  if ($("miniMuteBtn")) $("miniMuteBtn").onclick = (e) => { e.stopPropagation(); $("muteBtn").click(); };
  if ($("pipPill")) $("pipPill").onclick = () => { callUi.pipCollapsed = false; layoutCall(); };
  if ($("spotlightGridBtn")) $("spotlightGridBtn").onclick = () => { callUi.spotlightId = null; callUi.stripCollapsed = false; layoutCall(); };
  if ($("stripCollapseBtn")) $("stripCollapseBtn").onclick = () => { callUi.stripCollapsed = true; layoutCall(); };
  if ($("stripPill")) $("stripPill").onclick = () => { callUi.stripCollapsed = false; layoutCall(); };
  if ($("hiddenTilesPill")) $("hiddenTilesPill").onclick = () => { callUi.hiddenIds.clear(); layoutCall(); };

  if ($("vids")) $("vids").onclick = (e) => {
    const box = $("videoOverlay");
    if (!box || box.classList.contains("audio-only")) return;
    const expandBtn = e.target && e.target.closest(".tile-expand");
    const hideBtn = e.target && e.target.closest(".tile-hide");
    const tile = e.target && e.target.closest(".tile");
    if (!tile) return;

    if (expandBtn) {
      e.stopPropagation();
      callUi.spotlightId = tile.dataset.pid;
      callUi.stripCollapsed = false;
      callUi.chromeHidden = false;
      layoutCall();
      return;
    }
    if (hideBtn) {
      e.stopPropagation();
      if (box.classList.contains("pip")) {
        callUi.pipCollapsed = true;
      } else if (box.classList.contains("grid")) {
        const visibleTiles = Array.from(document.querySelectorAll("#vids .tile:not(.is-hidden)"));
        if (visibleTiles.length > 1) callUi.hiddenIds.add(tile.dataset.pid);
      }
      layoutCall();
      return;
    }
    if (box.classList.contains("pip")) {
      const isPipTile = (!callUi.swapped && tile.id === "localTile") || (callUi.swapped && tile.id === "remoteTile");
      if (isPipTile) {
        callUi.swapped = !callUi.swapped;
      } else {
        callUi.chromeHidden = !callUi.chromeHidden;
      }
      layoutCall();
      return;
    }
    if (box.classList.contains("grid")) {
      callUi.spotlightId = tile.dataset.pid;
      callUi.stripCollapsed = false;
      callUi.chromeHidden = false;
      layoutCall();
      return;
    }
    if (box.classList.contains("spotlight") && tile.classList.contains("is-spotlight")) {
      callUi.chromeHidden = !callUi.chromeHidden;
      layoutCall();
    }
  };
  function dialDigit(ch) {
    const el = $("dialShow");
    if (ch === "x") el.textContent = el.textContent.slice(0, -1);
    else if (el.textContent.length < 15) el.textContent += ch;
  }
  $("dialBtn").onclick = () => { $("dialModal").hidden = false; };
  $("dialClose").onclick = () => { $("dialModal").hidden = true; };
  $("dialKeys").onclick = (e) => {
    const k = e.target && e.target.dataset && e.target.dataset.k;
    if (k) dialDigit(k);
  };
  function placeDial(audioOnly) {
    const phone = digits($("dialShow").textContent);
    if (phone.length < 8) return toast("Nimewo twò kout");
    pendingDial = audioOnly ? "audio" : "video";
    $("dialModal").hidden = true;
    if (!send({ type: "dial", phone })) { pendingDial = null; toast("Pa konekte"); }
  }
  $("dialAudio").onclick = () => placeDial(true);
  $("dialVideo").onclick = () => placeDial(false);
  $("callBtn").onclick = () => startCall(false);
  $("audioBtn").onclick = () => startCall(true);


  const VERIFY_ERR = {
    "sms-off": ERR["sms-off"],
    "cooldown": ERR["cooldown"],
    "daily-limit": ERR["daily-limit"],
    "slow-down": ERR["slow-down"],
    "bad-code": ERR["bad-code"],
    "expired": ERR["expired"],
    "too-many-tries": ERR["too-many-tries"],
    "already-verified": ERR["already-verified"],
    "sms-unavailable": ERR["sms-unavailable"],
    "bad-phone": ERR["bad-phone"],
    "email-off": ERR["email-off"],
    "email-unavailable": ERR["email-unavailable"],
    "email-not-ready": ERR["email-not-ready"],
    "bad-email": ERR["bad-email"],
    "email-taken": ERR["email-taken"],
    auth: "Sesyon fini. Rekonekte."
  };

  async function verifyApi(path, body) {
    const token = localStorage.getItem("kontak_token");
    const headers = { Authorization: "Bearer " + token };
    const init = { method: body ? "POST" : "GET", headers, cache: "no-store" };
    if (body) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(body);
    }
    const res = await fetch(path, init);
    let data = {};
    try { data = await res.json(); } catch { data = {}; }
    return { ok: res.ok, status: res.status, data };
  }

  function setVerifyHint(text, isErr) {
    ["verifyHint", "verifyHintMe"].forEach((id) => {
      const el = $(id);
      if (!el) return;
      el.textContent = text || "";
      el.style.color = isErr ? "var(--warn)" : "";
    });
  }

  function refreshVerifyUi() {
    const enabled = !!(me && me._verifyEnabled);
    const verified = !!(me && me.phoneVerified);
    const postponed = sessionStorage.getItem("kontak_verify_later") === "1";
    const banner = $("verifyBanner");
    const card = $("verifyCard");
    if (banner) banner.hidden = !enabled || verified || postponed;
    if (card) card.hidden = !enabled || verified;
    const phoneLabel = me && me.phone ? "+" + String(me.phone).replace(/\D/g, "") : "";
    if ($("verifyPhone")) $("verifyPhone").textContent = phoneLabel;

    const emailOn = !!(me && me._emailVerifyEnabled);
    const emailOk = !!(me && me.emailVerified);
    const emailLater = sessionStorage.getItem("kontak_email_verify_later") === "1";
    const emailSide = $("verifyEmailSide");
    const emailBanner = $("verifyEmailBanner");
    const emailCard = $("verifyEmailCard");
    if (emailSide) emailSide.hidden = !emailOn || emailOk || emailLater;
    if (emailBanner) emailBanner.hidden = !emailOn || emailOk || emailLater;
    if (emailCard) emailCard.hidden = !emailOn || emailOk;
    if (me && me.email) {
      if ($("verifyEmailInput")) $("verifyEmailInput").value = me.email;
      if ($("verifyEmailInputBanner")) $("verifyEmailInputBanner").value = me.email;
    }
    paintMe();
  }

  async function maybeShowVerify() {
    if (!me || !localStorage.getItem("kontak_token")) {
      if (me) { me._verifyEnabled = false; me._emailVerifyEnabled = false; }
      refreshVerifyUi();
      return;
    }
    try {
      const res = await verifyApi("/verify/status");
      me._verifyEnabled = !!(res.data && res.data.enabled);
      me._emailVerifyEnabled = !!(res.data && res.data.emailEnabled);
      if (res.data && res.data.verified) me.phoneVerified = true;
      if (res.data && res.data.emailVerified) me.emailVerified = true;
      if (res.data && res.data.email) me.email = res.data.email;
    } catch {
      me._verifyEnabled = false;
      me._emailVerifyEnabled = false;
    }
    refreshVerifyUi();
  }

  async function sendVerifyCode() {
    setVerifyHint("N ap voye kòd la…");
    ["verifySendBtn", "verifySendBtnMe"].forEach((id) => { if ($(id)) $(id).disabled = true; });
    try {
      const res = await verifyApi("/verify/request", {});
      if (res.data && res.data.verified) {
        me.phoneVerified = true;
        setVerifyHint("Nimewo a deja verifye.");
        refreshVerifyUi();
        toast("Nimewo verifye.");
        return;
      }
      if (!res.ok) {
        let msg = VERIFY_ERR[res.data && res.data.error] || "Pa ka voye kòd la.";
        if (res.data && res.data.error === "cooldown" && res.data.retryAfter) {
          msg = "Tann " + res.data.retryAfter + " segonn anvan ou voye yon lòt kòd.";
        }
        setVerifyHint(msg, true);
        toast(msg, true);
        return;
      }
      ["verifyCodeRow", "verifyCodeRowMe"].forEach((id) => { if ($(id)) $(id).hidden = false; });
      setVerifyHint("Nou voye yon kòd 6 chif. Li ekspire nan 10 minit.");
      if ($("verifyCodeInput")) $("verifyCodeInput").focus();
    } catch {
      setVerifyHint("Pa ka voye kòd la.", true);
    } finally {
      ["verifySendBtn", "verifySendBtnMe"].forEach((id) => { if ($(id)) $(id).disabled = false; });
    }
  }

  async function checkVerifyCode(inputId) {
    const input = $(inputId);
    const code = input ? String(input.value || "").replace(/\D/g, "") : "";
    if (code.length !== 6) {
      setVerifyHint("Mete kòd 6 chif la.", true);
      return;
    }
    setVerifyHint("Ap verifye…");
    try {
      const res = await verifyApi("/verify/check", { code });
      if (res.ok && res.data && res.data.verified) {
        me.phoneVerified = true;
        sessionStorage.removeItem("kontak_verify_later");
        setVerifyHint("Nimewo verifye.");
        refreshVerifyUi();
        toast("Nimewo verifye.");
        return;
      }
      let msg = VERIFY_ERR[res.data && res.data.error] || "Kòd la pa bon.";
      if (res.data && res.data.error === "bad-code" && res.data.remaining != null) {
        msg = "Kòd la pa bon. " + res.data.remaining + " esè rete.";
      }
      setVerifyHint(msg, true);
      toast(msg, true);
    } catch {
      setVerifyHint("Pa ka verifye kounye a.", true);
    }
  }

  if ($("verifySendBtn")) $("verifySendBtn").onclick = sendVerifyCode;
  if ($("verifySendBtnMe")) $("verifySendBtnMe").onclick = sendVerifyCode;
  if ($("verifyCheckBtn")) $("verifyCheckBtn").onclick = () => checkVerifyCode("verifyCodeInput");
  if ($("verifyCheckBtnMe")) $("verifyCheckBtnMe").onclick = () => checkVerifyCode("verifyCodeInputMe");
  if ($("verifyLaterBtn")) $("verifyLaterBtn").onclick = () => {
    sessionStorage.setItem("kontak_verify_later", "1");
    refreshVerifyUi();
  };
  ["verifyCodeInput", "verifyCodeInputMe"].forEach((id) => {
    const el = $(id);
    if (!el) return;
    el.onkeydown = (e) => { if (e.key === "Enter") checkVerifyCode(id); };
  });

  function setEmailHint(msg, isErr) {
    ["verifyEmailHint", "verifyEmailHintBanner"].forEach((id) => {
      const el = $(id);
      if (!el) return;
      el.textContent = msg || "";
      el.style.color = isErr ? "var(--warn)" : "";
    });
  }

  function currentVerifyEmail() {
    const a = $("verifyEmailInput") && $("verifyEmailInput").value;
    const b = $("verifyEmailInputBanner") && $("verifyEmailInputBanner").value;
    return String(a || b || (me && me.email) || "").trim();
  }

  async function sendEmailCode() {
    const email = currentVerifyEmail();
    if (!email) { setEmailHint("Mete adrès imèl ou.", true); return; }
    setEmailHint("N ap voye kòd la…");
    ["verifyEmailSendBtn", "verifyEmailSendBanner"].forEach((id) => { if ($(id)) $(id).disabled = true; });
    try {
      const res = await verifyApi("/verify/email/request", { email });
      if (res.data && res.data.verified) {
        me.emailVerified = true;
        me.email = res.data.email || email;
        setEmailHint("Imèl la deja verifye.");
        refreshVerifyUi();
        toast("Imèl verifye.");
        return;
      }
      if (!res.ok) {
        let msg = VERIFY_ERR[res.data && res.data.error] || "Pa ka voye kòd la.";
        if (res.data && res.data.error === "cooldown" && res.data.retryAfter) {
          msg = "Tann " + res.data.retryAfter + " segonn anvan ou voye yon lòt kòd.";
        }
        setEmailHint(msg, true);
        toast(msg, true);
        return;
      }
      if (res.data && res.data.email) me.email = res.data.email;
      ["verifyEmailCodeRow", "verifyEmailCodeRowBanner"].forEach((id) => { if ($(id)) $(id).hidden = false; });
      setEmailHint("Nou voye yon kòd 6 chif. Li ekspire nan 10 minit. Gade bwat resepsyon ou, oswa spam.");
      if ($("verifyEmailCodeInput")) $("verifyEmailCodeInput").focus();
    } catch {
      setEmailHint("Pa ka voye kòd la.", true);
    } finally {
      ["verifyEmailSendBtn", "verifyEmailSendBanner"].forEach((id) => { if ($(id)) $(id).disabled = false; });
    }
  }

  async function checkEmailCode(inputId) {
    const input = $(inputId);
    const code = input ? String(input.value || "").replace(/\D/g, "") : "";
    if (code.length !== 6) { setEmailHint("Mete kòd 6 chif la.", true); return; }
    setEmailHint("Ap verifye…");
    try {
      const res = await verifyApi("/verify/email/check", { code, email: currentVerifyEmail() });
      if (res.ok && res.data && res.data.verified) {
        me.emailVerified = true;
        me.email = res.data.email || currentVerifyEmail();
        sessionStorage.removeItem("kontak_email_verify_later");
        setEmailHint("Imèl verifye.");
        refreshVerifyUi();
        toast("Imèl verifye.");
        return;
      }
      let msg = VERIFY_ERR[res.data && res.data.error] || "Kòd la pa bon.";
      if (res.data && res.data.error === "bad-code" && res.data.remaining != null) {
        msg = "Kòd la pa bon. " + res.data.remaining + " esè rete.";
      }
      setEmailHint(msg, true);
      toast(msg, true);
    } catch {
      setEmailHint("Pa ka verifye kounye a.", true);
    }
  }

  if ($("verifyEmailSendBtn")) $("verifyEmailSendBtn").onclick = sendEmailCode;
  if ($("verifyEmailSendBanner")) $("verifyEmailSendBanner").onclick = sendEmailCode;
  if ($("verifyEmailCheckBtn")) $("verifyEmailCheckBtn").onclick = () => checkEmailCode("verifyEmailCodeInput");
  if ($("verifyEmailCheckBanner")) $("verifyEmailCheckBanner").onclick = () => checkEmailCode("verifyEmailCodeBanner");
  if ($("verifyEmailLaterBtn")) $("verifyEmailLaterBtn").onclick = () => {
    sessionStorage.setItem("kontak_email_verify_later", "1");
    refreshVerifyUi();
  };
  if ($("verifyEmailOpenMe")) $("verifyEmailOpenMe").onclick = () => {
    sessionStorage.removeItem("kontak_email_verify_later");
    if (typeof showTab === "function") showTab("me");
    const el = $("verifyEmailCard");
    if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  ["verifyEmailCodeInput", "verifyEmailCodeBanner"].forEach((id) => {
    const el = $(id);
    if (!el) return;
    el.onkeydown = (e) => { if (e.key === "Enter") checkEmailCode(id); };
  });

  function showTab(name) {
    ["msgs", "status", "people", "calls", "me"].forEach((n) => {
      const panel = $("tab-" + n);
      if (panel) panel.hidden = n !== name;
      const btn = document.querySelector('#nav [data-tab="' + n + '"]');
      if (btn) btn.className = n === name ? "on" : "";
    });
    if (name === "status") loadStatuses();
    if (name === "calls") send({ type: "getCalls" });
    if (name === "people") renderPeople(peopleCache);
    if (name === "me" && me) {
      $("profileName").value = me.name || "";
      $("profilePhone").textContent = me.phone || "";
      paintMe();
      refreshVerifyUi();
    }
  }
  document.querySelectorAll("#nav button").forEach((b) => { b.onclick = () => showTab(b.dataset.tab); });

  function renderPeople(list) {
    const el = $("peopleList");
    if (!el) return;
    el.innerHTML = "";
    if (!list.length) {
      const p = document.createElement("p");
      p.className = "hint";
      p.textContent = "Pa gen kontak Kontak pou kounye a.";
      el.appendChild(p);
      return;
    }
    list.forEach((u) => {
      const d = document.createElement("div");
      d.className = "conv";
      const av = document.createElement("div");
      av.className = "avatar";
      fillAvatar(av, u);
      const mid = document.createElement("div");
      mid.className = "grow";
      const b = document.createElement("b");
      b.textContent = u.name || "?";
      const prev = document.createElement("div");
      prev.className = "prev";
      prev.textContent = u.phone || "";
      mid.append(b, prev);
      d.append(av, mid);
      d.onclick = () => {
        currentPeer = u;
        send({ type: "getOrCreateConversation", peerId: u.id });
        showTab("msgs");
      };
      el.appendChild(d);
    });
  }
  function renderCalls(list) {
    const el = $("callList");
    if (!el) return;
    el.innerHTML = "";
    if (!list.length) {
      const p = document.createElement("p");
      p.className = "hint";
      p.textContent = "Pa gen apèl ankò.";
      el.appendChild(p);
      return;
    }
    const label = { out: "Soti", in: "Resevwa", miss: "Manke" };
    const missed = list.filter((c) => c.status === "miss").length;
    const nav = document.querySelector('#nav [data-tab="calls"]');
    if (nav) nav.textContent = missed ? "Apèl (" + missed + ")" : "Apèl";
    list.forEach((c) => {
      const d = document.createElement("div");
      d.className = "conv";
      const mid = document.createElement("div");
      mid.className = "grow";
      const b = document.createElement("b");
      b.textContent = c.name || c.phone || "Kontak";
      const prev = document.createElement("div");
      prev.className = "prev" + (c.status === "miss" ? " miss" : "");
      prev.textContent = (c.kind === "video" ? "Videyo" : "Odyo") + " · " + (label[c.status] || c.status) + " · " + when(c.at);
      mid.append(b, prev);
      d.append(mid);
      d.onclick = () => {
        currentPeer = { id: c.peerId, name: c.name, phone: c.phone };
        send({ type: "getOrCreateConversation", peerId: c.peerId });
        pendingDial = c.kind === "video" ? "video" : "audio";
        showTab("msgs");
      };
      el.appendChild(d);
    });
  }
  function renderAddList() {
    const el = $("addList");
    el.innerHTML = "";
    const list = peopleCache.filter((u) => !currentPeer || u.id !== currentPeer.id);
    if (!list.length) {
      const p = document.createElement("p");
      p.className = "hint";
      p.textContent = "Chwazi kontak telefòn nan onglet Kontak anvan.";
      el.appendChild(p);
      return;
    }
    list.forEach((u) => {
      const d = document.createElement("div");
      d.className = "conv";
      const b = document.createElement("b");
      b.textContent = (u.name || "?") + " · " + (u.phone || "");
      d.appendChild(b);
      d.onclick = () => {
        const withIds = [];
        if (currentPeer && currentPeer.id) withIds.push(currentPeer.id);
        extras.forEach((_, id) => withIds.push(Number(id)));
        send({ type: "callAdd", to: u.id, convId: callConv, with: withIds });
        $("addModal").hidden = true;
        toast("Ap ajoute " + (u.name || ""));
      };
      el.appendChild(d);
    });
  }
  $("syncContacts").onclick = async () => {
    if (!navigator.contacts || !navigator.contacts.select) return toast("Kontak telefòn mache sou Chrome Android");
    try {
      const picked = await navigator.contacts.select(["name", "tel"], { multiple: true });
      const phones = [];
      for (const c of picked) for (const tel of (c.tel || [])) {
        const d = digits(tel);
        if (d.length >= 8) phones.push(d);
      }
      if (!phones.length) return toast("Pa gen nimewo");
      send({ type: "matchContacts", phones: phones.slice(0, 80) });
    } catch {}
  };
  $("saveProfile").onclick = () => {
    const name = $("profileName").value.trim();
    if (!name) return;
    if (!send({ type: "setProfile", name })) return toast("Pa konekte");
  };
  $("notifyBtn").onclick = () => enablePush();
  if ($("iosOpen")) $("iosOpen").onclick = () => showIosCard();
  if ($("iosClose")) $("iosClose").onclick = () => { $("iosCard").hidden = true; };
  if ($("iosNotif")) $("iosNotif").onclick = () => enablePush();
  if ($("iosMic")) $("iosMic").onclick = () => allowMedia(false);
  if ($("iosCam")) $("iosCam").onclick = () => allowMedia(true);
  const ringBtn = $("ringBtn");
  if (ringBtn) ringBtn.onclick = () => enablePush();
  $("addBtn").onclick = () => {
    if (!pc && !extras.size) return toast("Pa gen apèl");
    renderAddList();
    $("addModal").hidden = false;
  };
  $("addClose").onclick = () => { $("addModal").hidden = true; };

  function extraTile(id, name) {
    let tile = document.getElementById("tile-" + id);
    const labelText = name || "Kontak";
    if (!tile) {
      tile = document.createElement("div");
      tile.className = "tile extra voice";
      tile.id = "tile-" + id;
      tile.dataset.pid = "extra-" + id;
      const video = document.createElement("video");
      video.autoplay = true;
      video.playsInline = true;
      const fb = document.createElement("div");
      fb.className = "tile-fallback";
      const av = document.createElement("div");
      av.className = "call-avatar md";
      fb.appendChild(av);
      const acts = document.createElement("div");
      acts.className = "tile-actions";
      const exp = document.createElement("button");
      exp.type = "button";
      exp.className = "tile-btn tile-expand";
      exp.setAttribute("aria-label", "Agrandi");
      exp.title = "Agrandi";
      exp.textContent = "⤢";
      const hid = document.createElement("button");
      hid.type = "button";
      hid.className = "tile-btn tile-hide";
      hid.setAttribute("aria-label", "Minimize");
      hid.title = "Minimize";
      hid.textContent = "−";
      acts.append(exp, hid);
      const label = document.createElement("div");
      label.className = "tileName";
      tile.append(video, fb, acts, label);
      $("vids").appendChild(tile);
    }
    tile.querySelector(".tileName").textContent = labelText;
    const avEl = tile.querySelector(".call-avatar");
    if (avEl) avEl.textContent = callInitials(labelText);
    layoutCall();
    return tile;
  }
  async function makeExtra(id, name) {
    const old = extras.get(Number(id));
    if (old) { try { old.close(); } catch {} }
    const extra = new RTCPeerConnection({ iceServers: await iceServers() });
    extra._queue = [];
    extra.onicecandidate = (e) => { if (e.candidate) send({ type: "meshIce", to: id, candidate: e.candidate.toJSON() }); };
    extra.ontrack = (e) => {
      const tile = extraTile(id, name);
      const video = tile.querySelector("video");
      let stream = video.srcObject;
      if (!(stream instanceof MediaStream)) stream = new MediaStream();
      if (!stream.getTracks().some((t) => t.id === e.track.id)) stream.addTrack(e.track);
      video.srcObject = stream;
      video.play().catch(() => {});
      tile.classList.toggle("voice", e.track.kind !== "video");
      $("callStat").textContent = "Yon lòt moun rantre";
      layoutCall();
    };
    if (localStream) localStream.getAudioTracks().forEach((t) => extra.addTrack(t, localStream));
    extras.set(Number(id), extra);
    extraTile(id, name);
    return extra;
  }
  async function meshOfferTo(id) {
    const extra = await makeExtra(id);
    const offer = await extra.createOffer();
    await extra.setLocalDescription(offer);
    send({ type: "meshOffer", to: id, offer: extra.localDescription.toJSON() });
  }
  function onCallInvite(o) {
    if (pc || extras.size) return toast("Ou deja nan yon apèl");
    pendingOffer = Object.assign({ invite: true }, o);
    $("incomingFrom").textContent = (o.fromName || "Kontak") + " vle ajoute ou nan apèl la";
    $("incoming").hidden = false;
    startRing(false);
    if (document.hidden || !document.hasFocus()) notify("Apèl Kontak", (o.fromName || "Yon moun") + " vle ajoute ou");
  }
  async function onMeshOffer(o) {
    if (!localStream || !o.offer) return;
    const extra = await makeExtra(o.from);
    await extra.setRemoteDescription(new RTCSessionDescription(o.offer));
    const queued = extra._queue.splice(0);
    for (const c of queued) { try { await extra.addIceCandidate(c); } catch {} }
    const answer = await extra.createAnswer();
    await extra.setLocalDescription(answer);
    send({ type: "meshAnswer", to: o.from, answer: extra.localDescription.toJSON() });
  }
  async function onMeshAnswer(o) {
    const extra = extras.get(Number(o.from));
    if (!extra || !o.answer) return;
    await extra.setRemoteDescription(new RTCSessionDescription(o.answer));
    const queued = extra._queue.splice(0);
    for (const c of queued) { try { await extra.addIceCandidate(c); } catch {} }
  }
  function onMeshIce(o) {
    const extra = extras.get(Number(o.from));
    if (!extra || !o.candidate) return;
    const c = new RTCIceCandidate(o.candidate);
    if (!extra.remoteDescription) extra._queue.push(c);
    else extra.addIceCandidate(c).catch(() => {});
  }

  window.__kontakCallUI = {
    setTitle(title) {
      if ($("callTitle") && title) $("callTitle").textContent = title;
      if ($("miniBarName") && title) $("miniBarName").textContent = title;
      if ($("miniPipName") && title) $("miniPipName").textContent = title;
    },
    open(opts = {}) {
      if ($("videoOverlay")) $("videoOverlay").hidden = false;
      callUi.minimized = false;
      callUi.swapped = false;
      callUi.pipCollapsed = false;
      callUi.spotlightId = null;
      callUi.stripCollapsed = false;
      callUi.hiddenIds.clear();
      callUi.chromeHidden = false;
      if (opts.name) setCallName(opts.name);
      if (opts.status && $("callStat")) $("callStat").textContent = opts.status;
      if (typeof opts.seconds === "number") startCallTimer(opts.seconds);
      layoutCall();
    },
    setStream(target, stream) {
      if (target === "remote") attachVideo("remoteVid", stream);
      else if (target === "local") attachVideo("localVid", stream);
      layoutCall();
    },
    addParticipant(id, name, stream) {
      const tile = extraTile(id, name);
      if (stream) {
        const v = tile.querySelector("video");
        v.srcObject = stream;
        v.play().catch(() => {});
      }
      layoutCall();
      return tile;
    },
    clearParticipants() {
      document.querySelectorAll("#vids .tile.extra").forEach((el) => el.remove());
      layoutCall();
    },
    layout: layoutCall,
    minimize: minimizeCall,
    restore: restoreCall,
    end: () => endCall(false),
    getState: () => ({
      minimized: callUi.minimized,
      swapped: callUi.swapped,
      pipCollapsed: callUi.pipCollapsed,
      spotlightId: callUi.spotlightId,
      stripCollapsed: callUi.stripCollapsed,
      hiddenIds: Array.from(callUi.hiddenIds),
      chromeHidden: callUi.chromeHidden
    })
  };

  // ---------- v33: Estati (Text, Photo, Video statuses) ----------
  let statusCache = [];
  let statusGroups = [];
  let statusSelectedColor = "#0C1C36";
  let statusMediaKind = "image";
  let statusMediaFile = null;
  let statusMediaPreviewUrl = null;
  let svGroup = null;
  let svIndex = 0;
  let svTimer = null;

  function relTime(ts) {
    const diff = Math.max(0, Date.now() - Number(ts || 0));
    const m = Math.floor(diff / 60000);
    if (m < 1) return "kounye a";
    if (m < 60) return m + " min";
    const h = Math.floor(m / 60);
    return h + " è";
  }

  function statusAuthHeaders() {
    return { Authorization: "Bearer " + (localStorage.getItem("kontak_token") || "") };
  }

  function statusMediaSrc(mediaKey) {
    const tok = encodeURIComponent(localStorage.getItem("kontak_token") || "");
    return "/media/" + mediaKey + "?token=" + tok;
  }

  function updateStatusDot() {
    const dot = $("statusDot");
    if (!dot || !me) return;
    const hasUnseen = statusCache.some((s) => Number(s.user_id) !== Number(me.id) && !s.viewed_by_me);
    dot.hidden = !hasUnseen;
  }

  async function loadStatuses() {
    if (!localStorage.getItem("kontak_token")) return;
    try {
      const res = await fetch("/statuses", { headers: statusAuthHeaders() });
      if (!res.ok) return;
      const data = await res.json();
      statusCache = Array.isArray(data.statuses) ? data.statuses : [];
      renderStatuses();
    } catch {}
  }

  function groupStatusesByAuthor(list) {
    const map = new Map();
    // Sort oldest -> newest within each author so viewer plays chronologically
    const asc = list.slice().sort((a, b) => a.created_at - b.created_at);
    for (const s of asc) {
      const uid = Number(s.user_id);
      if (!map.has(uid)) {
        map.set(uid, {
          user_id: uid,
          author_name: s.author_name || "Kontak",
          author_phone: s.author_phone || "",
          author_avatar_key: s.author_avatar_key || null,
          items: [],
          latest_at: s.created_at,
          has_unseen: false
        });
      }
      const g = map.get(uid);
      g.items.push(s);
      if (s.created_at > g.latest_at) g.latest_at = s.created_at;
      if (!s.viewed_by_me) g.has_unseen = true;
    }
    return Array.from(map.values()).sort((a, b) => b.latest_at - a.latest_at);
  }

  function kindLabel(k) {
    if (k === "video") return "🎬 Videyo";
    if (k === "image") return "📷 Foto";
    return "✏️ Tèks";
  }

  function renderStatuses() {
    updateStatusDot();
    const myAv = $("myStatusAvatar");
    if (myAv && me) fillAvatar(myAv, me);
    const myListEl = $("myStatusList");
    const otherListEl = $("otherStatusList");
    const mySub = $("myStatusSub");
    const badge = $("statusCountBadge");
    if (!myListEl || !otherListEl) return;

    const myId = me ? Number(me.id) : -1;
    const mine = statusCache.filter((s) => Number(s.user_id) === myId);
    const others = statusCache.filter((s) => Number(s.user_id) !== myId);
    const myGroup = mine.length ? groupStatusesByAuthor(mine)[0] : null;
    const otherGroups = groupStatusesByAuthor(others);
    statusGroups = (myGroup ? [myGroup] : []).concat(otherGroups);

    if (myAv) {
      myAv.classList.toggle("unseen", !!myGroup);
      myAv.classList.toggle("seen", false);
    }
    if (mySub) {
      mySub.textContent = myGroup
        ? (myGroup.items.length + " estati aktif · " + relTime(myGroup.latest_at))
        : "Pataje tèks, foto oswa videyo pou 24 èdtan";
    }

    myListEl.innerHTML = "";
    if (myGroup) {
      const row = document.createElement("div");
      row.className = "status-row";
      row.style.marginTop = "10px";
      const av = document.createElement("div");
      av.className = "avatar status-ring unseen";
      fillAvatar(av, me || { id: myId, name: "Mwen" });
      const mid = document.createElement("div");
      mid.className = "grow";
      const b = document.createElement("b");
      b.textContent = "Wè estati mwen (" + myGroup.items.length + ")";
      const sub = document.createElement("div");
      sub.className = "small";
      const totalViews = myGroup.items.reduce((acc, s) => acc + (s.view_count || 0), 0);
      sub.textContent = relTime(myGroup.latest_at) + " · 👁 " + totalViews;
      mid.append(b, sub);
      const pill = document.createElement("span");
      pill.className = "status-badge";
      pill.textContent = kindLabel(myGroup.items[myGroup.items.length - 1].kind);
      row.append(av, mid, pill);
      row.onclick = () => openStatusViewer(myGroup, 0);
      myListEl.appendChild(row);
    }

    otherListEl.innerHTML = "";
    if (badge) badge.textContent = otherGroups.length ? (otherGroups.length + " moun") : "";
    if (!otherGroups.length) {
      const p = document.createElement("p");
      p.className = "hint";
      p.textContent = "Pa gen lòt estati pou kounye a. Pibliye pa w la anlè a!";
      otherListEl.appendChild(p);
      return;
    }

    otherGroups.forEach((g) => {
      const row = document.createElement("div");
      row.className = "status-row";
      const av = document.createElement("div");
      av.className = "avatar status-ring " + (g.has_unseen ? "unseen" : "seen");
      fillAvatar(av, { id: g.user_id, name: g.author_name, avatarKey: g.author_avatar_key });
      const mid = document.createElement("div");
      mid.className = "grow";
      const b = document.createElement("b");
      b.textContent = g.author_name;
      const sub = document.createElement("div");
      sub.className = "small";
      const last = g.items[g.items.length - 1];
      sub.textContent = relTime(g.latest_at) + " · " + kindLabel(last.kind);
      mid.append(b, sub);
      if (g.items.length > 1) {
        const cnt = document.createElement("span");
        cnt.className = "status-badge";
        cnt.textContent = String(g.items.length);
        row.append(av, mid, cnt);
      } else {
        row.append(av, mid);
      }
      row.onclick = () => {
        const firstUnseen = g.items.findIndex((s) => !s.viewed_by_me);
        openStatusViewer(g, firstUnseen >= 0 ? firstUnseen : 0);
      };
      otherListEl.appendChild(row);
    });
  }

  // Text status composer
  function openTextComposer() {
    if (!$("statusTextModal")) return;
    $("statusTextInput").value = "";
    $("statusTextCount").textContent = "0 / 500";
    $("statusTextVis").value = statusVisDefault();
    statusSelectedColor = "#0C1C36";
    $("statusTextPreview").style.background = statusSelectedColor;
    document.querySelectorAll("#statusColorRow .st-swatch").forEach((b) => {
      b.classList.toggle("on", b.dataset.color === statusSelectedColor);
    });
    $("statusTextModal").hidden = false;
    setTimeout(() => $("statusTextInput").focus(), 40);
  }
  if ($("statusNewTextBtn")) $("statusNewTextBtn").onclick = openTextComposer;
  if ($("statusRefreshBtn")) $("statusRefreshBtn").onclick = () => { loadStatuses(); toast("Estati rafrechi"); };
  if ($("statusTextClose")) $("statusTextClose").onclick = () => { $("statusTextModal").hidden = true; };
  if ($("statusTextCancel")) $("statusTextCancel").onclick = () => { $("statusTextModal").hidden = true; };
  if ($("statusTextModal")) $("statusTextModal").addEventListener("click", (e) => { if (e.target === $("statusTextModal")) $("statusTextModal").hidden = true; });
  if ($("statusTextInput")) $("statusTextInput").oninput = () => {
    $("statusTextCount").textContent = $("statusTextInput").value.length + " / 500";
  };
  document.querySelectorAll("#statusColorRow .st-swatch").forEach((btn) => {
    btn.onclick = () => {
      statusSelectedColor = btn.dataset.color || "#0C1C36";
      $("statusTextPreview").style.background = statusSelectedColor;
      document.querySelectorAll("#statusColorRow .st-swatch").forEach((b) => b.classList.toggle("on", b === btn));
    };
  });
  if ($("statusTextPublish")) $("statusTextPublish").onclick = async () => {
    const text = ($("statusTextInput").value || "").trim();
    if (!text) return toast("Ekri yon tèks anvan w pibliye", true);
    const btn = $("statusTextPublish");
    setLoading(btn, true);
    try {
      const res = await fetch("/statuses", {
        method: "POST",
        headers: Object.assign({ "Content-Type": "application/json" }, statusAuthHeaders()),
        body: JSON.stringify({
          kind: "text",
          text_content: text,
          bg_color: statusSelectedColor,
          visibility: $("statusTextVis").value || statusVisDefault()
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Pa ka pibliye");
      $("statusTextModal").hidden = true;
      toast("Estati pibliye!");
      await loadStatuses();
    } catch (err) {
      toast((err && err.message) || "Pa ka pibliye estati a", true);
    } finally {
      setLoading(btn, false);
    }
  };

  // Photo / Video status composer
  function resetMediaComposer() {
    statusMediaFile = null;
    if (statusMediaPreviewUrl) { URL.revokeObjectURL(statusMediaPreviewUrl); statusMediaPreviewUrl = null; }
    if ($("statusMediaInput")) $("statusMediaInput").value = "";
    if ($("statusMediaCaption")) $("statusMediaCaption").value = "";
    if ($("statusMediaDrop")) $("statusMediaDrop").hidden = false;
    if ($("statusMediaPreviewWrap")) $("statusMediaPreviewWrap").hidden = true;
    if ($("statusMediaImg")) { $("statusMediaImg").hidden = true; $("statusMediaImg").removeAttribute("src"); }
    if ($("statusMediaVid")) { $("statusMediaVid").hidden = true; $("statusMediaVid").removeAttribute("src"); }
    if ($("statusUploadWrap")) $("statusUploadWrap").hidden = true;
    if ($("statusUploadFill")) $("statusUploadFill").style.width = "0%";
    if ($("statusUploadPct")) $("statusUploadPct").textContent = "0%";
    if ($("statusMediaPublish")) $("statusMediaPublish").disabled = true;
  }
  function closeMediaComposer() {
    resetMediaComposer();
    if ($("statusMediaModal")) $("statusMediaModal").hidden = true;
  }
  function openMediaComposer(kind) {
    statusMediaKind = kind === "video" ? "video" : "image";
    resetMediaComposer();
    if ($("statusMediaTitle")) $("statusMediaTitle").textContent = statusMediaKind === "video" ? "Nouvo estati videyo" : "Nouvo estati foto";
    if ($("statusMediaInput")) $("statusMediaInput").accept = statusMediaKind === "video" ? "video/mp4,video/webm,video/quicktime,video/*" : "image/*";
    if ($("statusMediaHint")) {
      $("statusMediaHint").textContent = statusMediaKind === "video"
        ? "MP4 / WebM / MOV (20 Mo maksimòm)"
        : (satOn() ? "Foto (konprese otomatikman nan mòd rezo fèb)" : "Foto (JPG, PNG, WebP)");
    }
    if ($("statusMediaVis")) $("statusMediaVis").value = statusVisDefault();
    if ($("statusMediaModal")) $("statusMediaModal").hidden = false;
  }
  if ($("statusNewPhotoBtn")) $("statusNewPhotoBtn").onclick = () => openMediaComposer("image");
  if ($("statusNewVideoBtn")) $("statusNewVideoBtn").onclick = () => openMediaComposer("video");
  if ($("statusMediaClose")) $("statusMediaClose").onclick = closeMediaComposer;
  if ($("statusMediaCancel")) $("statusMediaCancel").onclick = closeMediaComposer;
  if ($("statusMediaModal")) $("statusMediaModal").addEventListener("click", (e) => { if (e.target === $("statusMediaModal")) closeMediaComposer(); });
  if ($("statusMediaPickBtn")) $("statusMediaPickBtn").onclick = () => $("statusMediaInput").click();
  if ($("statusMediaChangeBtn")) $("statusMediaChangeBtn").onclick = () => $("statusMediaInput").click();

  if ($("statusMediaInput")) $("statusMediaInput").onchange = () => {
    const file = $("statusMediaInput").files && $("statusMediaInput").files[0];
    if (!file) return;
    if (statusMediaKind === "video" && file.size > 20_000_000) {
      return toast("Videyo a twò gwo (20 Mo maksimòm)", true);
    }
    statusMediaFile = file;
    if (statusMediaPreviewUrl) URL.revokeObjectURL(statusMediaPreviewUrl);
    statusMediaPreviewUrl = URL.createObjectURL(file);
    $("statusMediaDrop").hidden = true;
    $("statusMediaPreviewWrap").hidden = false;
    if (statusMediaKind === "video") {
      $("statusMediaImg").hidden = true;
      $("statusMediaVid").hidden = false;
      $("statusMediaVid").src = statusMediaPreviewUrl;
    } else {
      $("statusMediaVid").hidden = true;
      $("statusMediaImg").hidden = false;
      $("statusMediaImg").src = statusMediaPreviewUrl;
    }
    $("statusMediaMeta").textContent = (file.name || "Fichye") + " · " + fmtSize(file.size);
    $("statusMediaPublish").disabled = false;
  };

  function uploadStatusMediaWithProgress(blob, kind, mime, onProgress) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", "/media?scope=status&kind=" + encodeURIComponent(kind));
      xhr.setRequestHeader("Authorization", "Bearer " + (localStorage.getItem("kontak_token") || ""));
      xhr.setRequestHeader("Content-Type", mime);
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable && onProgress) onProgress(Math.round((e.loaded / e.total) * 100));
      };
      xhr.onload = () => {
        let data = {};
        try { data = JSON.parse(xhr.responseText || "{}"); } catch {}
        if (xhr.status >= 200 && xhr.status < 300) resolve(data);
        else reject(new Error(data.error || ("Erè " + xhr.status)));
      };
      xhr.onerror = () => reject(new Error("Erè rezo"));
      xhr.send(blob);
    });
  }

  if ($("statusMediaPublish")) $("statusMediaPublish").onclick = async () => {
    if (!statusMediaFile) return toast("Chwazi yon fichye", true);
    const btn = $("statusMediaPublish");
    setLoading(btn, true);
    $("statusUploadWrap").hidden = false;
    $("statusUploadFill").style.width = "5%";
    $("statusUploadPct").textContent = "5%";
    try {
      let blob = statusMediaFile;
      let mime = String(statusMediaFile.type || "").split(";")[0].trim().toLowerCase();
      let mediaKind = "photo";
      if (statusMediaKind === "image") {
        blob = await shrinkImage(statusMediaFile);
        if (!blob) throw new Error("Foto sa pa li");
        mime = "image/jpeg";
        mediaKind = "photo";
      } else {
        mediaKind = "video";
        if (!["video/mp4", "video/webm", "video/quicktime"].includes(mime)) {
          mime = "video/mp4";
        }
      }
      const up = await uploadStatusMediaWithProgress(blob, mediaKind, mime, (pct) => {
        $("statusUploadFill").style.width = pct + "%";
        $("statusUploadPct").textContent = pct + "%";
      });
      const res = await fetch("/statuses", {
        method: "POST",
        headers: Object.assign({ "Content-Type": "application/json" }, statusAuthHeaders()),
        body: JSON.stringify({
          kind: statusMediaKind,
          text_content: ($("statusMediaCaption").value || "").trim(),
          media_key: up.id,
          visibility: $("statusMediaVis").value || statusVisDefault()
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Pa ka pibliye");
      closeMediaComposer();
      toast("Estati pibliye!");
      await loadStatuses();
    } catch (err) {
      toast((err && err.message) || "Pa ka pibliye estati a", true);
    } finally {
      setLoading(btn, false);
    }
  };

  // Fullscreen Status Viewer
  function clearSvTimer() {
    if (svTimer) { clearTimeout(svTimer); svTimer = null; }
  }
  function closeStatusViewer() {
    clearSvTimer();
    svGroup = null;
    if ($("svContent")) {
      const v = $("svContent").querySelector("video");
      if (v) { try { v.pause(); } catch {} }
      $("svContent").innerHTML = "";
    }
    if ($("svViewersPanel")) $("svViewersPanel").hidden = true;
    if ($("statusViewer")) $("statusViewer").hidden = true;
  }

  function openStatusViewer(group, startIndex) {
    if (!group || !group.items || !group.items.length) return;
    svGroup = group;
    svIndex = Math.max(0, Math.min(group.items.length - 1, startIndex || 0));
    $("statusViewer").hidden = false;
    $("svViewersPanel").hidden = true;
    renderStatusSlide();
  }

  function renderStatusSlide() {
    clearSvTimer();
    if (!svGroup || !svGroup.items[svIndex]) return closeStatusViewer();
    const st = svGroup.items[svIndex];
    const isMine = me && Number(st.user_id) === Number(me.id);

    // Segmented progress bars
    const barsEl = $("svBars");
    barsEl.innerHTML = "";
    svGroup.items.forEach((_, idx) => {
      const bar = document.createElement("div");
      bar.className = "sv-bar" + (idx < svIndex ? " done" : "");
      const fill = document.createElement("div");
      fill.className = "sv-bar-fill";
      bar.appendChild(fill);
      barsEl.appendChild(bar);
      if (idx === svIndex && st.kind !== "video") {
        requestAnimationFrame(() => bar.classList.add("active"));
      } else if (idx === svIndex && st.kind === "video") {
        fill.style.width = "100%";
      }
    });

    fillAvatar($("svAvatar"), { id: st.user_id, name: st.author_name, avatarKey: st.author_avatar_key || (isMine && me && (me.avatarKey || me.avatar_key)) || null });
    $("svAuthor").textContent = isMine ? "Estati mwen" : (st.author_name || "Kontak");
    $("svTime").textContent = relTime(st.created_at);

    const content = $("svContent");
    content.innerHTML = "";
    const cap = $("svCaption");

    if (st.kind === "text") {
      const div = document.createElement("div");
      div.className = "sv-text-card";
      div.style.background = st.bg_color || "#0C1C36";
      div.textContent = st.text_content || "";
      content.appendChild(div);
      cap.hidden = true;
      svTimer = setTimeout(() => nextStatusSlide(), 6000);
    } else if (st.kind === "image") {
      const img = document.createElement("img");
      img.alt = "Estati foto";
      img.src = statusMediaSrc(st.media_key);
      content.appendChild(img);
      if (st.text_content) { cap.textContent = st.text_content; cap.hidden = false; }
      else cap.hidden = true;
      svTimer = setTimeout(() => nextStatusSlide(), 6000);
    } else if (st.kind === "video") {
      const vid = document.createElement("video");
      vid.playsInline = true;
      vid.setAttribute("playsinline", "");
      vid.controls = true;
      vid.autoplay = true;
      vid.preload = satOn() ? "metadata" : "auto";
      vid.src = statusMediaSrc(st.media_key);
      vid.onended = () => nextStatusSlide();
      content.appendChild(vid);
      vid.play().catch(() => {});
      if (st.text_content) { cap.textContent = st.text_content; cap.hidden = false; }
      else cap.hidden = true;
    }

    // Own status bar: view count + viewers list + delete
    const ownBar = $("svOwnBar");
    if (isMine) {
      ownBar.hidden = false;
      $("svViewsCount").textContent = String(st.view_count || 0);
      const vList = $("svViewersList");
      vList.innerHTML = "";
      const viewers = Array.isArray(st.viewers) ? st.viewers : [];
      if (!viewers.length) {
        const p = document.createElement("p");
        p.className = "hint";
        p.textContent = "Poko gen moun ki wè estati sa a.";
        vList.appendChild(p);
      } else {
        viewers.forEach((v) => {
          const item = document.createElement("div");
          item.className = "sv-viewer-item";
          const name = document.createElement("b");
          name.textContent = v.name || "Kontak";
          const t = document.createElement("span");
          t.className = "small";
          t.textContent = relTime(v.viewed_at);
          item.append(name, t);
          vList.appendChild(item);
        });
      }
    } else {
      ownBar.hidden = true;
      $("svViewersPanel").hidden = true;
    }

    const replyBar = $("svReplyBar");
    const replyInp = $("svReplyInput");
    if (replyBar) {
      replyBar.hidden = !!isMine;
      if (replyInp) replyInp.value = "";
      if ($("svBars")) $("svBars").classList.remove("paused");
    }

    // Record view if not mine and not yet viewed
    if (!isMine && !st.viewed_by_me) {
      st.viewed_by_me = true;
      fetch("/statuses/" + st.id + "/view", { method: "POST", headers: statusAuthHeaders() })
        .then(() => { renderStatuses(); })
        .catch(() => {});
    }
  }

  function nextStatusSlide() {
    if (!svGroup) return;
    if (svIndex + 1 < svGroup.items.length) {
      svIndex++;
      renderStatusSlide();
      return;
    }
    const gIdx = statusGroups.findIndex((g) => g.user_id === svGroup.user_id);
    if (gIdx >= 0 && gIdx + 1 < statusGroups.length) {
      svGroup = statusGroups[gIdx + 1];
      svIndex = 0;
      renderStatusSlide();
    } else {
      closeStatusViewer();
    }
  }

  function prevStatusSlide() {
    if (!svGroup) return;
    if (svIndex > 0) {
      svIndex--;
      renderStatusSlide();
      return;
    }
    const gIdx = statusGroups.findIndex((g) => g.user_id === svGroup.user_id);
    if (gIdx > 0) {
      svGroup = statusGroups[gIdx - 1];
      svIndex = Math.max(0, svGroup.items.length - 1);
      renderStatusSlide();
    }
  }

  if ($("svClose")) $("svClose").onclick = closeStatusViewer;
  function sendStatusReply() {
    if (!svGroup || !svGroup.items[svIndex]) return;
    const inp = $("svReplyInput");
    const body = inp ? inp.value.trim() : "";
    if (!body) return;
    const st = svGroup.items[svIndex];
    const statusRef = {
      id: st.id,
      kind: st.kind,
      text: String(st.text_content || "").slice(0, 140),
      authorName: st.author_name || "Kontak",
      bgColor: st.bg_color || "#0C1C36"
    };
    pendingStatusReply = { peerId: Number(st.user_id), body, statusRef };
    currentPeer = { id: Number(st.user_id), name: st.author_name || "Kontak", phone: st.author_phone || "", avatarKey: st.author_avatar_key || null };
    if (inp) inp.value = "";
    closeStatusViewer();
    send({ type: "getOrCreateConversation", peerId: Number(st.user_id) });
  }
  if ($("svReplyInput")) {
    $("svReplyInput").addEventListener("focus", () => {
      clearSvTimer();
      if ($("svBars")) $("svBars").classList.add("paused");
    });
    $("svReplyInput").addEventListener("input", () => {
      clearSvTimer();
      if ($("svBars")) $("svBars").classList.add("paused");
    });
    $("svReplyInput").addEventListener("blur", () => {
      if ($("statusViewer") && !$("statusViewer").hidden && !$("svReplyInput").value.trim()) {
        if ($("svBars")) $("svBars").classList.remove("paused");
        const st = svGroup && svGroup.items[svIndex];
        if (st && st.kind !== "video") {
          clearSvTimer();
          svTimer = setTimeout(() => nextStatusSlide(), 6000);
        }
      }
    });
    $("svReplyInput").addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); sendStatusReply(); }
    });
  }
  if ($("svReplySend")) $("svReplySend").onclick = sendStatusReply;
  if ($("svPrevBtn")) $("svPrevBtn").onclick = prevStatusSlide;
  if ($("svNextBtn")) $("svNextBtn").onclick = nextStatusSlide;
  if ($("svPrevZone")) $("svPrevZone").onclick = prevStatusSlide;
  if ($("svNextZone")) $("svNextZone").onclick = nextStatusSlide;
  if ($("svViewsBtn")) $("svViewsBtn").onclick = () => {
    const panel = $("svViewersPanel");
    panel.hidden = !panel.hidden;
    if (!panel.hidden) clearSvTimer();
  };
  if ($("svViewersClose")) $("svViewersClose").onclick = () => { $("svViewersPanel").hidden = true; };
  if ($("svDeleteBtn")) $("svDeleteBtn").onclick = async () => {
    if (!svGroup || !svGroup.items[svIndex]) return;
    const st = svGroup.items[svIndex];
    const btn = $("svDeleteBtn");
    setLoading(btn, true);
    try {
      const res = await fetch("/statuses/" + st.id, { method: "DELETE", headers: statusAuthHeaders() });
      if (!res.ok) throw new Error("Pa ka efase");
      toast("Estati efase");
      statusCache = statusCache.filter((x) => x.id !== st.id);
      svGroup.items.splice(svIndex, 1);
      renderStatuses();
      if (!svGroup.items.length) closeStatusViewer();
      else {
        svIndex = Math.min(svIndex, svGroup.items.length - 1);
        renderStatusSlide();
      }
    } catch (err) {
      toast((err && err.message) || "Pa ka efase estati a", true);
    } finally {
      setLoading(btn, false);
    }
  };

})();
