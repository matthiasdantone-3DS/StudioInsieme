/* Studio Insieme - app.js */
(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));
  const nowMs = () => Date.now();
  const fmtTime = (sec) => { sec = Math.max(0, Math.floor(sec)); const m = Math.floor(sec / 60); const s = sec % 60; return m + ":" + String(s).padStart(2, "0"); };
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  const STORAGE = { name: "si_name", id: "si_id", totalMinutes: "si_totalMinutes", sessions: "si_sessions", history: "si_history" };
  let myId = localStorage.getItem(STORAGE.id);
  if (!myId) { myId = uuid(); localStorage.setItem(STORAGE.id, myId); }
  let myName = localStorage.getItem(STORAGE.name) || "";
  let totalMinutes = parseInt(localStorage.getItem(STORAGE.totalMinutes) || "0", 10) || 0;
  let sessionsCount = parseInt(localStorage.getItem(STORAGE.sessions) || "0", 10) || 0;
  let history = [];
  try { history = JSON.parse(localStorage.getItem(STORAGE.history) || "[]"); } catch (e) { history = []; }

  let roomId = null, isHost = false, mqttClient = null, mqttConnected = false, bc = null;
  const seenMsgIds = new Set();
  const MAX_SEEN = 2000;

  let session = { active: false, duration: 0, startTime: 0, hostId: null, sessionId: null };
  let mySessionSeconds = 0, distracted = false;
  let sessionResultCollected = {}, sessionEndTimer = null, sessionEndShown = false;
  const participants = new Map();

  const screens = { home: $("screen-home"), room: $("screen-room") };
  function showScreen(name) { Object.keys(screens).forEach((k) => screens[k].classList.toggle("active", k === name)); }

  const nameInput = $("name-input");
  nameInput.value = myName;
  nameInput.addEventListener("change", () => {
    myName = nameInput.value.trim().slice(0, 24) || "Anonimo";
    localStorage.setItem(STORAGE.name, myName);
    if (roomId) publishProfile();
  });

  function genCode() { const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; let c = ""; for (let i = 0; i < 6; i++) c += chars[Math.floor(Math.random() * chars.length)]; return c; }
  function extractCode(input) {
    input = input.trim();
    try { const u = new URL(input); const c = u.searchParams.get("room"); if (c) return c.toUpperCase(); } catch (e) {}
    return input.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12);
  }
  function roomLink(code) { return location.origin + location.pathname + "?room=" + encodeURIComponent(code); }

  function saveLocal() {
    localStorage.setItem(STORAGE.totalMinutes, String(totalMinutes));
    localStorage.setItem(STORAGE.sessions, String(sessionsCount));
    localStorage.setItem(STORAGE.history, JSON.stringify(history.slice(-50)));
  }
  function updateMyStatsUI() {
    $("my-stats").textContent = "Minuti totali: " + totalMinutes + " \u00b7 Sessioni finite: " + sessionsCount;
    const ul = $("history-list"); ul.innerHTML = "";
    history.slice().reverse().slice(0, 10).forEach((h) => {
      const li = document.createElement("li");
      li.textContent = h.date + " \u2014 tu " + h.you + " min, gruppo " + h.group + " min, vinto da " + h.winner;
      ul.appendChild(li);
    });
  }

  function updateFocus() {
    distracted = document.hidden || !document.hasFocus();
    const badge = $("focus-status");
    if (badge) { badge.textContent = distracted ? "Distratto" : "Concentrato"; badge.className = "badge " + (distracted ? "state-distracted" : "state-focused"); }
  }
  document.addEventListener("visibilitychange", updateFocus);
  window.addEventListener("blur", () => { setTimeout(updateFocus, 50); });
  window.addEventListener("focus", () => { setTimeout(updateFocus, 50); });
  setInterval(updateFocus, 1000);

  function initMqtt(code) {
    if (typeof mqtt === "undefined") { setConn("MQTT non disponibile (solo stesso dispositivo)"); return; }
    try {
      mqttClient = mqtt.connect("wss://broker.emqx.io:8084/mqtt", {
        clientId: "si_" + myId.slice(0, 8) + "_" + Math.random().toString(36).slice(2, 6),
        clean: true, reconnectPeriod: 3000, connectTimeout: 10000,
      });
      mqttClient.on("connect", () => {
        mqttConnected = true; setConn("Connesso (cross-device)");
        mqttClient.subscribe("si/room/" + code + "/#", { qos: 1 });
        publishProfile(); publishSessionState();
      });
      mqttClient.on("reconnect", () => setConn("Riconnessione..."));
      mqttClient.on("close", () => { mqttConnected = false; setConn("Disconnesso"); });
      mqttClient.on("error", (e) => { setConn("Errore rete"); console.warn("mqtt err", e && e.message); });
      mqttClient.on("message", (topic, buf) => {
        try { const payload = JSON.parse(buf.toString()); const suffix = topic.replace("si/room/" + code + "/", ""); handleIncoming(suffix, payload); } catch (e) {}
      });
    } catch (e) { setConn("MQTT non disponibile"); console.warn(e); }
  }
  function setConn(text) { const el = $("conn-status"); if (el) el.textContent = text; }

  function initBC(code) {
    if (!("BroadcastChannel" in window)) return;
    try {
      bc = new BroadcastChannel("si_room_" + code);
      bc.onmessage = (ev) => { const m = ev.data; if (!m || !m.s) return; handleIncoming(m.s, m.p); };
    } catch (e) { bc = null; }
  }

  function isSeen(id) {
    if (!id) return false;
    if (seenMsgIds.has(id)) return true;
    seenMsgIds.add(id);
    if (seenMsgIds.size > MAX_SEEN) { const first = seenMsgIds.values().next().value; seenMsgIds.delete(first); }
    return false;
  }

  function publish(suffix, payload, retained) {
    payload = payload || {};
    payload.msgId = uuid();
    payload.sender = myId;
    payload.ts = nowMs();
    if (bc) { try { bc.postMessage({ s: suffix, p: payload }); } catch (e) {} }
    if (mqttClient && mqttConnected) {
      const topic = "si/room/" + roomId + "/" + suffix;
      try { mqttClient.publish(topic, JSON.stringify(payload), { retain: !!retained, qos: 1 }); } catch (e) {}
    }
  }

  function publishProfile() {
    const p = {
      type: "profile", id: myId, name: myName,
      totalMinutes: totalMinutes + Math.floor(mySessionSeconds / 60),
      sessions: sessionsCount, sessionSeconds: session.active ? mySessionSeconds : 0,
      distracted: distracted,
    };
    participants.set(myId, { name: myName, totalMinutes: p.totalMinutes, sessions: sessionsCount, sessionSeconds: p.sessionSeconds, distracted: distracted, lastSeen: nowMs() });
    publish("p/" + myId, p, true);
    renderLeaderboard();
  }

  function publishSessionState() {
    if (!session.active) {
      publish("session", { type: "session", active: false, hostId: null, duration: 0, startTime: 0, sessionId: null }, true);
    } else {
      publish("session", { type: "session", active: true, hostId: session.hostId, duration: session.duration, startTime: session.startTime, sessionId: session.sessionId }, true);
    }
  }

  function handleIncoming(suffix, payload) {
    if (!payload || isSeen(payload.msgId)) return;
    if (payload.sender === myId) return;

    if (suffix.startsWith("p/")) {
      const id = payload.id; if (!id) return;
      participants.set(id, {
        name: payload.name || "Anonimo", totalMinutes: payload.totalMinutes || 0,
        sessions: payload.sessions || 0, sessionSeconds: payload.sessionSeconds || 0,
        distracted: !!payload.distracted, lastSeen: nowMs(),
      });
      renderLeaderboard(); return;
    }
    if (suffix === "session") { applySessionState(payload); return; }
    if (suffix === "e") { handleEvent(payload); return; }
  }

  function handleEvent(payload) {
    switch (payload.type) {
      case "join": publishProfile(); break;
      case "leave": if (payload.id) participants.delete(payload.id); renderLeaderboard(); break;
      case "session_start": applySessionStart(payload); break;
      case "session_result":
        if (payload.id) {
          sessionResultCollected[payload.id] = payload.minutes || 0;
          if (payload.name) {
            if (!participants.has(payload.id)) participants.set(payload.id, { name: payload.name, totalMinutes: 0, sessions: 0, sessionSeconds: 0, distracted: false, lastSeen: nowMs() });
            else participants.get(payload.id).name = payload.name;
          }
          updateSummaryIfOpen();
        }
        break;
      default: break;
    }
  }

  function applySessionState(payload) {
    if (!payload) return;
    if (payload.active) {
      if (!session.active || session.sessionId !== payload.sessionId) applySessionStart(payload);
    }
  }

  function applySessionStart(payload) {
    if (!payload || !payload.active) return;
    if (session.active && session.sessionId === payload.sessionId) return;
    session.active = true;
    session.duration = payload.duration;
    session.startTime = payload.startTime;
    session.hostId = payload.hostId;
    session.sessionId = payload.sessionId || uuid();
    mySessionSeconds = 0;
    sessionResultCollected = {};
    sessionEndShown = false;
    session._historySaved = false;
    $("timer-sub").textContent = "Sessione in corso";
    $("btn-start-25").disabled = true;
    $("btn-start-50").disabled = true;
    tickTimer();
  }

  let tickHandle = null;
  function startTick() { if (tickHandle) clearInterval(tickHandle); tickHandle = setInterval(tickTimer, 1000); }
  function tickTimer() {
    if (!session.active) { $("timer-display").textContent = "25:00"; return; }
    const elapsed = (nowMs() - session.startTime) / 1000;
    const remaining = session.duration - elapsed;
    if (remaining <= 0) { endSession(); return; }
    $("timer-display").textContent = fmtTime(remaining);
    if (!distracted) mySessionSeconds += 1;
    publishProfileThrottled();
  }
  let profileThrottle = 0;
  function publishProfileThrottled() {
    const t = nowMs();
    if (t - profileThrottle < 5000) return;
    profileThrottle = t;
    publishProfile();
  }

  function endSession() {
    if (!session.active || sessionEndShown) return;
    sessionEndShown = true;
    const myMin = Math.floor(mySessionSeconds / 60);
    totalMinutes += myMin;
    sessionsCount += 1;
    saveLocal(); updateMyStatsUI();
    publish("e", { type: "session_result", id: myId, name: myName, minutes: myMin }, false);
    sessionResultCollected[myId] = myMin;
    session.active = false; session.sessionId = null;
    publishSessionState();
    $("btn-start-25").disabled = false; $("btn-start-50").disabled = false;
    $("timer-display").textContent = "25:00"; $("timer-sub").textContent = "Pronto per iniziare";
    if (sessionEndTimer) clearTimeout(sessionEndTimer);
    sessionEndTimer = setTimeout(showSummary, 3000);
    showSummary();
  }

  function showSummary() {
    const modal = $("modal-summary"); modal.classList.remove("hidden");
    let groupMin = 0;
    const results = Object.entries(sessionResultCollected);
    results.forEach(([id, m]) => { groupMin += m; });
    let winnerId = null, winnerMin = -1;
    results.forEach(([id, m]) => { if (m > winnerMin) { winnerMin = m; winnerId = id; } });
    const winnerName = winnerId ? (participants.get(winnerId)?.name || (winnerId === myId ? myName : "Sconosciuto")) : "\u2014";
    const myMin = sessionResultCollected[myId] || 0;
    $("summary-you").textContent = "Tu: " + myMin + " minuti concentrati.";
    $("summary-group").textContent = "Gruppo: " + groupMin + " minuti concentrati in totale.";
    $("summary-winner").textContent = "Vincitore della sessione: " + winnerName + " (" + winnerMin + " min).";
    if (!session._historySaved) {
      session._historySaved = true;
      history.push({ date: new Date().toLocaleString("it-IT"), you: myMin, group: groupMin, winner: winnerName });
      saveLocal(); updateMyStatsUI();
    }
  }
  function updateSummaryIfOpen() {
    const modal = $("modal-summary");
    if (!modal.classList.contains("hidden")) showSummary();
  }
  $("btn-close-summary").addEventListener("click", () => { $("modal-summary").classList.add("hidden"); });

  function startSession(duration) {
    if (session.active) return;
    if (!myName) { myName = nameInput.value.trim().slice(0, 24) || "Anonimo"; localStorage.setItem(STORAGE.name, myName); nameInput.value = myName; }
    const sid = uuid();
    session.active = true; session.duration = duration * 60; session.startTime = nowMs();
    session.hostId = myId; session.sessionId = sid;
    mySessionSeconds = 0; sessionResultCollected = {}; sessionEndShown = false; session._historySaved = false;
    $("timer-sub").textContent = "Sessione in corso";
    $("btn-start-25").disabled = true; $("btn-start-50").disabled = true;
    publish("e", { type: "session_start", duration: session.duration, startTime: session.startTime, hostId: myId, sessionId: sid }, false);
    publishSessionState(); tickTimer();
  }
  startTick();
  $("btn-start-25").addEventListener("click", () => startSession(25));
  $("btn-start-50").addEventListener("click", () => startSession(50));

  $("btn-create").addEventListener("click", () => {
    if (!myName) { myName = nameInput.value.trim().slice(0, 24) || "Anonimo"; localStorage.setItem(STORAGE.name, myName); nameInput.value = myName; }
    enterRoom(genCode(), true);
  });
  $("btn-join").addEventListener("click", () => {
    const code = extractCode($("code-input").value);
    if (!code || code.length < 4) { alert("Inserisci un codice o un link valido."); return; }
    if (!myName) { myName = nameInput.value.trim().slice(0, 24) || "Anonimo"; localStorage.setItem(STORAGE.name, myName); nameInput.value = myName; }
    enterRoom(code, false);
  });

  function enterRoom(code, host) {
    roomId = code; isHost = host;
    participants.clear();
    participants.set(myId, { name: myName, totalMinutes: totalMinutes, sessions: sessionsCount, sessionSeconds: 0, distracted: distracted, lastSeen: nowMs() });
    $("room-code").textContent = code;
    $("link-box").textContent = roomLink(code);
    showScreen("room");
    updateMyStatsUI();
    initBC(code); initMqtt(code);
    setTimeout(() => { publish("e", { type: "join", id: myId, name: myName }, false); publishProfile(); }, 400);
    window.addEventListener("beforeunload", leaveRoom, { once: true });
  }

  function leaveRoom() {
    if (!roomId) return;
    publish("e", { type: "leave", id: myId }, false);
    if (mqttClient && mqttConnected) {
      try { mqttClient.publish("si/room/" + roomId + "/p/" + myId, "", { retain: true, qos: 1 }); } catch (e) {}
    }
    if (bc) { try { bc.close(); } catch (e) {} bc = null; }
    if (mqttClient) { try { mqttClient.end(true); } catch (e) {} mqttClient = null; }
    roomId = null; session.active = false; session.sessionId = null;
    if (tickHandle) { clearInterval(tickHandle); tickHandle = null; }
    showScreen("home");
  }
  $("btn-leave").addEventListener("click", leaveRoom);

  $("btn-copy-link").addEventListener("click", async () => {
    const link = roomLink(roomId);
    try { await navigator.clipboard.writeText(link); $("btn-copy-link").textContent = "Copiato!"; setTimeout(() => ($("btn-copy-link").textContent = "Copia link"), 1500); }
    catch (e) { prompt("Copia questo link:", link); }
  });

  function renderLeaderboard() {
    const tbody = $("leaderboard-body"); if (!tbody) return;
    const list = Array.from(participants.entries()).map(([id, p]) => ({ id, ...p }));
    list.sort((a, b) => (b.totalMinutes - a.totalMinutes) || (a.name || "").localeCompare(b.name || ""));
    tbody.innerHTML = "";
    list.forEach((p, idx) => {
      const tr = document.createElement("tr");
      if (p.id === myId) tr.className = "me";
      const stateClass = p.distracted ? "state-distracted" : "state-focused";
      const stateText = p.distracted ? "Distratto" : "Concentrato";
      tr.innerHTML = "<td>" + (idx + 1) + "</td><td>" + esc(p.name || "Anonimo") + (p.id === myId ? " (tu)" : "") + "</td><td>" + (p.totalMinutes || 0) + "</td><td>" + (p.sessions || 0) + "</td><td class='" + stateClass + "'>" + stateText + "</td>";
      tbody.appendChild(tr);
    });
    const cnt = $("participants-count"); if (cnt) cnt.textContent = list.length + " partecipanti";
  }

  setInterval(() => {
    const cutoff = nowMs() - 60000; let changed = false;
    participants.forEach((p, id) => { if (id === myId) return; if (p.lastSeen && p.lastSeen < cutoff) { participants.delete(id); changed = true; } });
    if (changed) renderLeaderboard();
  }, 15000);

  setInterval(() => { if (roomId) publishProfile(); }, 10000);

  function checkUrlRoom() {
    try { const u = new URL(location.href); const c = u.searchParams.get("room"); if (c) $("code-input").value = c; } catch (e) {}
  }
  checkUrlRoom();

  nameInput.value = myName;
  updateMyStatsUI();
  updateFocus();
  renderLeaderboard();
})();
