"use strict";
/* Rede P2P LAN/Internet: WebRTC DataChannel em estrela, host
   autoritativo. Sinalização manual por código copiar/colar
   (offer/answer), sem servidor de sinalização e sem conta.
   LAN: iceServers vazio, só candidatos host. Internet: STUN público
   para descobrir candidato srflx (endereço público) e incluí-lo no
   mesmo código manual; sem TURN nesta rodada — NAT fechado/CGNAT pode
   impedir a ligação direta. Nenhum dado do jogo passa por servidor:
   o STUN só ajuda a descobrir o endereço público que vai no código
   que o próprio usuário envia ao outro jogador. A lógica de sessão
   (lobby/comandos/snapshots/chat) é pura e testável com canais mock;
   só createHostPeer/createClientPeer tocam no RTCPeerConnection. */
(function (root) {
  const SIM = (typeof module !== "undefined" && module.exports)
    ? require("./sim.js") : root.HMP_SIM;

  /* ---------- código de sinalização (copiar/colar) ---------- */
  function b64urlEncode(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = "";
    bytes.forEach(b => { bin += String.fromCharCode(b); });
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  function b64urlDecode(s) {
    s = s.replace(/-/g, "+").replace(/_/g, "/");
    while (s.length % 4) s += "=";
    const bin = atob(s);
    const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  }
  const STUN_SERVERS = [
    { urls: ["stun:stun.l.google.com:19302",
             "stun:stun1.l.google.com:19302"] },
    { urls: "stun:stun.cloudflare.com:3478" },
  ];
  const normalizeNetMode = mode => mode === "internet" ? "internet" : "lan";
  function iceServersForMode(mode) {
    return normalizeNetMode(mode) === "internet"
      ? STUN_SERVERS.map(s => ({ urls: Array.isArray(s.urls) ? [...s.urls] : s.urls }))
      : [];
  }
  function candidateTypes(sdp) {
    const types = new Set();
    for (const m of String(sdp || "").matchAll(/\btyp\s+(host|srflx|prflx|relay)\b/g))
      types.add(m[1]);
    return [...types];
  }
  const hasSrflx = sdp => candidateTypes(sdp).includes("srflx");
  function encodeSignal(kind, description, mode) {
    return "HMP1." + b64urlEncode(JSON.stringify({
      v: 1, kind, net: normalizeNetMode(mode),
      type: description.type, sdp: description.sdp,
    }));
  }
  function decodeSignal(code, expectKind) {
    if (typeof code !== "string") throw new Error("código inválido");
    const clean = code.trim().replace(/\s+/g, "");
    if (!clean.startsWith("HMP1.")) throw new Error("código não reconhecido (deve começar por HMP1.)");
    let obj;
    try { obj = JSON.parse(b64urlDecode(clean.slice(5))); }
    catch (e) { throw new Error("código corrompido ou incompleto"); }
    if (!obj || obj.v !== 1 || typeof obj.sdp !== "string" ||
        obj.sdp.length > 65536 || !obj.sdp.includes("m=application") ||
        !["offer", "answer"].includes(obj.type))
      throw new Error("código corrompido ou incompleto");
    if (expectKind && obj.kind !== expectKind)
      throw new Error(expectKind === "answer"
        ? "esse código é um convite (offer), não uma resposta — peça o código de resposta ao outro jogador"
        : "esse código é uma resposta, não um convite — peça o código de convite ao anfitrião");
    // código LAN antigo não tem "net": continua aceito como LAN
    return { type: obj.type, sdp: obj.sdp,
             net: normalizeNetMode(obj.net),
             candidateTypes: candidateTypes(obj.sdp) };
  }

  /* ---------- mensagens do protocolo ---------- */
  const MSG_TYPES = new Set(["hello", "welcome", "lobby", "ready", "shirt", "profile",
    "start", "cmd", "snap", "chat", "notice", "error", "ping", "pong",
    "returnLobby", "leaveGame", "debugLines"]);
  function parseMsg(raw) {
    if (typeof raw !== "string" || raw.length > 262144) return null;
    let m;
    try { m = JSON.parse(raw); } catch (e) { return null; }
    if (!m || !MSG_TYPES.has(m.t)) return null;
    return m;
  }
  const cleanName = (s, fallback) =>
    (String(s || "").replace(/[\x00-\x1f<>]/g, "").trim().slice(0, 24) || fallback);
  const cleanShirt = s => (Number.isInteger(s) && s >= 0 && s < 24) ? s : 0;
  const cleanEmblem = s => (Number.isInteger(s) && s >= 0 && s < 22) ? s : 0;

  /* ---------- lobby / sessão do host ---------- */
  class HostSession {
    constructor(opts) {
      this.send = opts.send;             // (clientId, msgObj) => void; clientId 'host' = local
      this.onEvent = opts.onEvent || (() => {});
      this.config = Object.assign(
        { mapId: "mp2", leaders: 1, cash: 1000, slots: 4, police: true }, opts.config || {});
      this.players = [];
      this.game = null;
      // linhas do depurador F2 por mapa (só o anfitrião edita)
      this.debugLinesByMap = {};
      if (opts.debugLinesByMap && typeof opts.debugLinesByMap === "object")
        for (const [mapId, lines] of Object.entries(opts.debugLinesByMap))
          this.debugLinesByMap[String(mapId).slice(0, 32)] =
            SIM.validateDebugLines(lines);
      this.seq = 1;
      const hp = this._addPlayer("host", opts.host || {}, true, false);
      hp.ready = true;
    }
    _resolveUnique(field, desired, total, excludeId) {
      const used = new Set(this.players.filter(p => p.id !== excludeId).map(p => p[field]));
      if (!used.has(desired)) return { value: desired, changed: false };
      for (let k = 1; k < total; k++) {
        const v = (desired + k) % total;
        if (!used.has(v)) return { value: v, changed: true };
      }
      return { value: desired, changed: false };
    }
    _resolveShirt(desired, excludeId) {
      const r = this._resolveUnique("shirt", desired, 24, excludeId);
      return { shirt: r.value, changed: r.changed };
    }
    _resolveEmblem(desired, excludeId) {
      const r = this._resolveUnique("emblem", desired, 22, excludeId);
      return { emblem: r.value, changed: r.changed };
    }
    _addPlayer(clientId, hello, isHost, cpu) {
      const id = isHost ? "p1" : "p" + (++this.seq);
      const desired = cleanShirt(hello.shirt);
      const { shirt, changed } = this._resolveShirt(desired, null);
      const desiredEmblem = hello.emblem === undefined
        ? (this.players.length * 3) % 22 : cleanEmblem(hello.emblem);
      const er = this._resolveEmblem(desiredEmblem, null);
      const p = {
        id, clientId, host: !!isHost, cpu: !!cpu, ready: !!cpu,
        name: cleanName(hello.name, cpu ? "CPU" : "Jogador"),
        team: cleanName(hello.team, ""),
        shirt, emblem: er.emblem,
      };
      if (!p.team) p.team = p.name;
      this.players.push(p);
      if (changed)
        this.onEvent({ t: "shirtChanged", player: p, from: desired, to: shirt });
      if (er.changed)
        this.onEvent({ t: "emblemChanged", player: p, from: desiredEmblem, to: er.emblem });
      return p;
    }
    lobbyState() {
      return {
        config: Object.assign({}, this.config),
        started: !!this.game,
        players: this.players.map(p => ({
          id: p.id, name: p.name, team: p.team, shirt: p.shirt, emblem: p.emblem,
          cpu: p.cpu, host: p.host, ready: p.ready,
        })),
      };
    }
    broadcast(msg, exceptClientId) {
      for (const p of this.players) {
        if (p.cpu || p.clientId === exceptClientId) continue;
        this.send(p.clientId, msg);
      }
    }
    broadcastLobby() { this.broadcast({ t: "lobby", lobby: this.lobbyState() }); }
    notice(text) { this.broadcast({ t: "notice", text }); this.onEvent({ t: "notice", text }); }

    addClient(clientId, hello) {
      if (this.game) { this.send(clientId, { t: "error", text: "a partida já começou" }); return null; }
      if (this.players.length >= this.config.slots) {
        this.send(clientId, { t: "error", text: "sala cheia (" + this.config.slots + " jogadores)" });
        return null;
      }
      const p = this._addPlayer(clientId, hello || {}, false, false);
      this.send(clientId, { t: "welcome", yourId: p.id, lobby: this.lobbyState() });
      this.notice(p.name + " entrou na sala.");
      this.broadcastLobby();
      return p;
    }
    addCpu(hello) {
      if (this.game || this.players.length >= this.config.slots) return null;
      const names = ["CPU Riva", "CPU Bando", "CPU Torcida"];
      const p = this._addPlayer("cpu:" + this.seq,
        Object.assign({ name: names[this.players.length % names.length],
          shirt: this.players.length * 4, emblem: (this.players.length * 5 + 2) % 22 }, hello || {}),
        false, true);
      this.broadcastLobby();
      return p;
    }
    removePlayer(playerId) {
      const i = this.players.findIndex(p => p.id === playerId && !p.host);
      if (i < 0 || this.game) return false;
      const [p] = this.players.splice(i, 1);
      if (!p.cpu) this.send(p.clientId, { t: "error", text: "você foi removido da sala pelo anfitrião" });
      this.notice(p.name + " saiu da sala.");
      this.broadcastLobby();
      return true;
    }
    setConfig(patch) {
      if (this.game) return false;
      const c = this.config;
      if (patch.mapId) c.mapId = String(patch.mapId);
      if (patch.leaders) c.leaders = Math.min(3, Math.max(1, patch.leaders | 0));
      if (patch.cash !== undefined) c.cash = Math.min(10000, Math.max(0, patch.cash | 0));
      if (patch.slots) c.slots = Math.min(4, Math.max(2, patch.slots | 0));
      if (patch.police !== undefined) c.police = !!patch.police;
      this.broadcastLobby();
      return true;
    }
    setHostProfile(profile) { this._setProfile(this.players[0], profile); }
    _setProfile(p, profile) {
      if (!p || this.game) return;
      if (profile.name !== undefined) p.name = cleanName(profile.name, p.name);
      if (profile.team !== undefined) p.team = cleanName(profile.team, p.team);
      if (profile.shirt !== undefined) {
        const desired = cleanShirt(profile.shirt);
        const { shirt, changed } = this._resolveShirt(desired, p.id);
        p.shirt = shirt;
        if (changed) {
          const text = "Camisa já usada por outro jogador — " + p.name + " ficou com outra camisa.";
          this.send(p.clientId, { t: "notice", text });
          this.onEvent({ t: "notice", text });
        }
      }
      if (profile.emblem !== undefined) {
        const desired = cleanEmblem(profile.emblem);
        const { emblem, changed } = this._resolveEmblem(desired, p.id);
        p.emblem = emblem;
        if (changed) {
          const text = "Emblema já usado por outro jogador — " + p.name + " ficou com outro emblema.";
          this.send(p.clientId, { t: "notice", text });
          this.onEvent({ t: "notice", text });
          this.onEvent({ t: "emblemChanged", player: p, from: desired, to: emblem });
        }
      }
      this.broadcastLobby();
    }
    /* Depurador F2: só o anfitrião define as linhas. Guardadas por mapa
       (valem na próxima partida e ao voltar ao lobby); durante a partida
       aplicam na simulação autoritativa e vão aos clientes. */
    setDebugLines(mapId, lines, map) {
      const id = String(mapId || (this.game && this.game.mapId) ||
        this.config.mapId).slice(0, 32);
      const clean = SIM.validateDebugLines(lines, map ||
        (this.game && this.game.mapId === id ? this.game.map : null));
      this.debugLinesByMap[id] = clean;
      if (this.game && this.game.mapId === id) {
        SIM.setDebugLines(this.game, clean);
        this.broadcast({ t: "debugLines", mapId: id, lines: clean });
      }
      this.onEvent({ t: "debugLines", mapId: id, lines: clean });
      return clean;
    }
    debugLinesFor(mapId) {
      return this.debugLinesByMap[mapId] || [];
    }
    canStart() {
      return !this.game && this.players.length >= 2 &&
        this.players.every(p => p.cpu || p.ready);
    }
    start(map) {
      if (!this.canStart()) return { ok: false, error: "faltam jogadores prontos (mínimo 2, todos prontos)" };
      const debugLines = SIM.validateDebugLines(
        this.debugLinesByMap[map.id] || [], map);
      this.debugLinesByMap[map.id] = debugLines;
      this.game = SIM.createGame(map,
        { leaders: this.config.leaders, cash: this.config.cash,
          police: this.config.police, debugLines },
        this.players.map(p => ({ id: p.id, name: p.name, team: p.team, shirt: p.shirt,
          emblem: p.emblem, cpu: p.cpu })));
      this.broadcast({
        t: "start", mapId: this.config.mapId, config: Object.assign({}, this.config),
        players: this.lobbyState().players, debugLines,
      });
      this.onEvent({ t: "started" });
      return { ok: true };
    }
    /* Anfitrião encerra a partida e volta todos à mesma sala, sem fechar
       peers: perfil/camisa/emblema/mapa/config/CPU ficam; clientes humanos
       precisam marcar pronto de novo para a próxima partida. */
    returnToLobby() {
      const hadGame = !!this.game;
      this.game = null;
      this.players.forEach(p => { p.ready = !!(p.host || p.cpu); });
      const lobby = this.lobbyState();
      this.broadcast({ t: "returnLobby", lobby });
      this.onEvent({ t: "returnLobby", lobby });
      return { ok: true, hadGame };
    }
    handle(clientId, msg) {
      const p = this.players.find(x => x.clientId === clientId);
      if (!p || !msg) return;
      if (msg.t === "ready" && !this.game) { p.ready = !!msg.ready; this.broadcastLobby(); }
      else if (msg.t === "profile" || msg.t === "shirt") this._setProfile(p, msg);
      else if (msg.t === "chat") {
        const text = String(msg.text || "").replace(/[\x00-\x1f]/g, "").trim().slice(0, 200);
        if (text) {
          const m = { t: "chat", from: p.id, name: p.name, shirt: p.shirt, emblem: p.emblem, text };
          this.broadcast(m);
          this.onEvent(m);
        }
      } else if (msg.t === "cmd" && this.game) {
        const r = SIM.applyCommand(this.game, p.id, msg.cmd);
        if (!r.ok) this.send(clientId, { t: "notice", text: r.error });
      } else if (msg.t === "debugLines") {
        // cliente não edita o depurador: só o anfitrião define as linhas
        this.send(clientId, { t: "notice",
          text: "Depurador: só o anfitrião edita as linhas de colisão." });
      } else if (msg.t === "leaveGame") this.disconnect(clientId, true);
      else if (msg.t === "ping") this.send(clientId, { t: "pong", ts: msg.ts });
    }
    hostCommand(cmd) {
      if (!this.game) return { ok: false, error: "sem partida" };
      return SIM.applyCommand(this.game, "p1", cmd);
    }
    hostChat(text) { this.handle("host", { t: "chat", text }); }
    tick(dt) {
      if (!this.game) return null;
      SIM.step(this.game, dt);
      const snap = SIM.snapshot(this.game);
      this.broadcast({ t: "snap", snap });
      return snap;
    }
    disconnect(clientId, voluntary) {
      const p = this.players.find(x => x.clientId === clientId);
      if (!p) return;
      if (!this.game) {
        this.players = this.players.filter(x => x !== p);
        this.notice(p.name + " saiu da sala.");
        this.broadcastLobby();
      } else {
        // não trava a partida: a CPU assume o time de quem caiu
        const gp = this.game.players.find(x => x.id === p.id);
        if (gp && gp.connected) {
          gp.connected = false; gp.cpu = true; p.cpu = true; p.ready = true;
          this.notice(p.name + (voluntary ? " voltou ao lobby" : " desconectou") +
            " — a CPU assumiu o time dele.");
        }
      }
    }
  }

  /* ---------- sessão do cliente ---------- */
  class ClientSession {
    constructor(opts) {
      this.send = opts.send;
      this.onEvent = opts.onEvent || (() => {});
      this.yourId = null;
      this.lobby = null;
      this.started = null;   // {mapId, config, players}
      this.snapPrev = null; this.snap = null; this.snapAt = 0;
      this.debugLines = []; this.debugMapId = null;
    }
    hello(profile) {
      this.send({ t: "hello", name: profile.name, team: profile.team,
        shirt: profile.shirt, emblem: profile.emblem });
    }
    setReady(ready) { this.send({ t: "ready", ready: !!ready }); }
    setProfile(profile) { this.send(Object.assign({ t: "profile" }, profile)); }
    command(cmd) { this.send({ t: "cmd", cmd }); }
    chat(text) { this.send({ t: "chat", text }); }
    /* Cliente volta ao lobby por conta própria: avisa o anfitrião (CPU
       assume o time se a partida continua) e limpa a sessão local. */
    leaveGame() {
      try { this.send({ t: "leaveGame" }); } catch (e) { /* peer já fechado */ }
      this.yourId = null; this.lobby = null; this.started = null;
      this.snapPrev = null; this.snap = null; this.snapAt = 0;
      this.debugLines = []; this.debugMapId = null;
    }
    handle(msg) {
      if (!msg) return;
      if (msg.t === "welcome") { this.yourId = msg.yourId; this.lobby = msg.lobby; }
      else if (msg.t === "lobby") this.lobby = msg.lobby;
      else if (msg.t === "start") {
        this.started = msg;
        this.debugMapId = typeof msg.mapId === "string" ? msg.mapId : null;
        this.debugLines = SIM.validateDebugLines(msg.debugLines);
      } else if (msg.t === "debugLines") {
        // linhas do anfitrião: validar antes de aplicar/renderizar
        this.debugMapId = typeof msg.mapId === "string" ? msg.mapId : null;
        this.debugLines = SIM.validateDebugLines(msg.lines);
        msg.lines = this.debugLines;
      }
      else if (msg.t === "returnLobby") {
        this.lobby = msg.lobby; this.started = null;
        this.snapPrev = null; this.snap = null; this.snapAt = 0;
      }
      else if (msg.t === "snap") { this.snapPrev = this.snap; this.snap = msg.snap; this.snapAt = Date.now(); }
      this.onEvent(msg);
    }
  }

  /* ---------- WebRTC (browser) ---------- */
  function waitIce(pc, timeoutMs) {
    return new Promise(resolve => {
      if (pc.iceGatheringState === "complete")
        return resolve({ complete: true, timedOut: false });
      let done = false;
      const finish = timedOut => {
        if (done) return;
        done = true;
        clearTimeout(to);
        resolve({ complete: pc.iceGatheringState === "complete", timedOut });
      };
      const to = setTimeout(() => finish(true), timeoutMs || 2500);
      pc.addEventListener("icegatheringstatechange", () => {
        if (pc.iceGatheringState === "complete") finish(false);
      });
    });
  }
  function wirePeer(pc, channel, peer) {
    peer.channel = channel;
    channel.onopen = () => peer.onopen && peer.onopen();
    channel.onclose = () => peer.onclose && peer.onclose();
    channel.onerror = e => peer.onerror && peer.onerror(e);
    channel.onmessage = e => peer.onmessage && peer.onmessage(e.data);
    pc.onconnectionstatechange = () => peer.onstate && peer.onstate(pc.connectionState);
    pc.oniceconnectionstatechange = () => peer.onstate && peer.onstate(pc.iceConnectionState);
  }
  function basePeer(opts) {
    opts = opts || {};
    const mode = normalizeNetMode(opts.mode);
    const RTCPeerConnectionCtor = opts.RTCPeerConnection ||
      root.RTCPeerConnection ||
      (typeof RTCPeerConnection !== "undefined" ? RTCPeerConnection : null);
    if (!RTCPeerConnectionCtor)
      throw new Error("WebRTC não disponível neste navegador/contexto. Abra a página por file:// ou http://localhost (não por IP da LAN em http).");
    const pc = new RTCPeerConnectionCtor({
      iceServers: iceServersForMode(mode),
    });
    return {
      pc, channel: null, netMode: mode, ice: null, warning: null,
      onopen: null, onclose: null, onmessage: null, onstate: null, onerror: null,
      send(obj) {
        if (this.channel && this.channel.readyState === "open")
          this.channel.send(typeof obj === "string" ? obj : JSON.stringify(obj));
      },
      close() { try { this.channel && this.channel.close(); } catch (e) {} try { pc.close(); } catch (e) {} },
    };
  }
  async function finishIce(peer, opts) {
    const mode = peer.netMode;
    if (opts && opts.onIceState)
      opts.onIceState(mode === "internet" ? "discovering" : "gathering");
    const timeout = opts && opts.iceTimeoutMs !== undefined
      ? opts.iceTimeoutMs : mode === "internet" ? 8000 : 2500;
    const result = await waitIce(peer.pc, timeout);
    const sdp = peer.pc.localDescription && peer.pc.localDescription.sdp;
    peer.ice = {
      mode, complete: result.complete, timedOut: result.timedOut,
      candidateTypes: candidateTypes(sdp), hasSrflx: hasSrflx(sdp),
    };
    if (mode === "internet" && !peer.ice.hasSrflx) {
      peer.warning = "Nenhum candidato público (srflx) apareceu" +
        (result.timedOut ? " antes do tempo limite" : "") +
        " — NAT fechado/CGNAT pode impedir a ligação direta pela " +
        "internet. O código foi gerado mesmo assim para tentar; se não " +
        "conectar, o plano B seria TURN (ainda não implementado).";
    }
    if (opts && opts.onIceState) opts.onIceState("done", peer.ice);
    return peer.ice;
  }
  function assertModeMatches(signal, mode, what) {
    const expected = normalizeNetMode(mode);
    if (signal.net !== expected) {
      const label = m => m === "internet" ? "Internet (STUN)" : "LAN";
      throw new Error("modo de rede divergente: esse " + what + " foi gerado em " +
        label(signal.net) + ", mas você está em " + label(expected) +
        ". Selecione " + label(signal.net) + " na Briga MP e tente de novo.");
    }
  }
  async function createHostPeer(opts) {
    const peer = basePeer(opts);
    const channel = peer.pc.createDataChannel("hmp", { ordered: true });
    wirePeer(peer.pc, channel, peer);
    await peer.pc.setLocalDescription(await peer.pc.createOffer());
    await finishIce(peer, opts || {});
    peer.offerCode = encodeSignal("offer", peer.pc.localDescription, peer.netMode);
    peer.acceptAnswer = async code => {
      const signal = decodeSignal(code, "answer");
      assertModeMatches(signal, peer.netMode, "código de resposta");
      await peer.pc.setRemoteDescription(signal);
    };
    return peer;
  }
  async function createClientPeer(offerCode, opts) {
    const signal = decodeSignal(offerCode, "offer");
    assertModeMatches(signal, opts && opts.mode, "convite");
    const peer = basePeer(opts);
    peer.pc.ondatachannel = e => wirePeer(peer.pc, e.channel, peer);
    await peer.pc.setRemoteDescription(signal);
    await peer.pc.setLocalDescription(await peer.pc.createAnswer());
    await finishIce(peer, opts || {});
    peer.answerCode = encodeSignal("answer", peer.pc.localDescription, peer.netMode);
    return peer;
  }
  const api = {
    encodeSignal, decodeSignal, parseMsg, cleanName, cleanShirt, cleanEmblem,
    STUN_SERVERS, normalizeNetMode, iceServersForMode, candidateTypes, hasSrflx,
    HostSession, ClientSession, createHostPeer, createClientPeer,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.HMP_NET = api;
})(typeof window !== "undefined" ? window : globalThis);
