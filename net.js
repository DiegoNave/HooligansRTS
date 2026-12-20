"use strict";
/* Rede P2P LAN/Internet: WebRTC DataChannel em estrela, host
   autoritativo. Sala anunciada na lista Salas abertas: broker MQTT
   público sobre WebSocket só troca a sinalização (offer/answer)
   num tópico por sala; o jogo em si continua direto P2P, sem
   servidor próprio nem conta. Código manual HMP2 fica de reserva.
   LAN (mesmo Wi-Fi) e Web (redes diferentes) usam STUN público +
   TURN público de reserva (OpenRelay): o ICE prefere o par direto
   (host/srflx) e só cai para o relay se a ligação direta não abrir
   — candidato host do Chrome é nome mDNS (.local), que muito
   roteador/Android não resolve, e era a causa do "sala responde,
   ligação direta não abre" (0.7.1, print Diego 20 dez 2026). No
   relay, o tráfego do jogo passa cifrado (DTLS) pelo servidor de
   terceiros; sem relay, nenhum dado do jogo passa por servidor. A lógica de sessão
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
  /* TURN público de reserva (OpenRelay, credencial pública do
     projeto): só entra se nenhum par direto conectar — prioridade
     ICE do relay é a menor. Portas 80/443 e TLS p/ redes que
     bloqueiam UDP/portas altas. */
  const TURN_SERVERS = [
    { urls: ["turn:openrelay.metered.ca:80",
             "turn:openrelay.metered.ca:443",
             "turns:openrelay.metered.ca:443?transport=tcp"],
      username: "openrelayproject", credential: "openrelayproject" },
  ];
  const normalizeNetMode = mode => mode === "internet" ? "internet" : "lan";
  function iceServersForMode(mode) {
    /* LAN também leva STUN+TURN (0.7.1): só candidato host (.local
       mDNS) não abria entre PC e celular no mesmo Wi-Fi. O modo
       continua valendo como escolha do anfitrião (sala anunciada
       LAN/Web, quem entra usa o mesmo); o ICE tenta direto antes
       do relay nos dois. */
    void mode;
    return [...STUN_SERVERS, ...TURN_SERVERS].map(s => {
      const out = { urls: Array.isArray(s.urls) ? [...s.urls] : s.urls };
      if (s.username) { out.username = s.username; out.credential = s.credential; }
      return out;
    });
  }
  function candidateTypes(sdp) {
    const types = new Set();
    for (const m of String(sdp || "").matchAll(/\btyp\s+(host|srflx|prflx|relay)\b/g))
      types.add(m[1]);
    return [...types];
  }
  const hasSrflx = sdp => candidateTypes(sdp).includes("srflx");
  /* Código curto HMP2 (pedido de Diego: "senhazinha"): só campos
     essenciais do SDP (ufrag/pwd/fingerprint/setup/candidatos UDP),
     deflate-raw + base64url. Leitura do HMP1 antigo mantida. Sem
     CompressionStream (navegador velho), vai compacto sem deflate. */
  function compactSdp(kind, description, mode) {
    const sdp = String(description.sdp || "");
    const get = re => (sdp.match(re) || [])[1] || "";
    const ufrag = get(/a=ice-ufrag:(\S+)/), pwd = get(/a=ice-pwd:(\S+)/);
    const fp = get(/a=fingerprint:(\S+)\s+(\S+)/) ;
    const fpVal = (sdp.match(/a=fingerprint:\S+\s+(\S+)/) || [])[1] || "";
    const setup = get(/a=setup:(\S+)/) || (kind === "offer" ? "actpass" : "active");
    if (!ufrag || !pwd || !fpVal) return null;
    /* Candidatos: teto antigo de 6 na ordem do SDP podia cortar o
       endereço útil (PC com várias interfaces/IPv6 enche a lista
       antes do host IPv4/srflx/relay). Agora até 12, em rodízio
       por tipo (host, srflx, relay) para garantir um de cada, e
       dentro do tipo IPv4/.local antes de IPv6, link-local por
       último. */
    const byType = { host: [], srflx: [], relay: [], prflx: [] };
    const addrRank = ip => /^fe80:/i.test(ip) ? 2 : ip.includes(":") ? 1 : 0;
    for (const m of sdp.matchAll(/a=candidate:(\S+)\s+(\d+)\s+(\S+)\s+(\d+)\s+(\S+)\s+(\d+)\s+typ\s+(\S+)(?:\s+raddr\s+(\S+)\s+rport\s+(\d+))?/g)) {
      if (m[3].toLowerCase() !== "udp") continue; // datachannel é UDP
      const bucket = byType[m[7]] || (byType[m[7]] = []);
      bucket.push({ rank: addrRank(m[5]),
        text: [m[1], m[2], m[4], m[5], m[6], m[7], m[8] || "", m[9] || ""].join(",") });
    }
    for (const bucket of Object.values(byType))
      bucket.sort((a, b) => a.rank - b.rank);
    const cands = [];
    for (let round = 0; cands.length < 12; round++) {
      let added = false;
      for (const type of ["host", "srflx", "relay", "prflx"]) {
        const c = (byType[type] || [])[round];
        if (c && cands.length < 12) { cands.push(c.text); added = true; }
      }
      if (!added) break;
    }
    if (!cands.length) return null;
    return [kind === "offer" ? "o" : "a",
      normalizeNetMode(mode) === "internet" ? "i" : "l",
      ufrag, pwd, fp, fpVal.replace(/:/g, ""), setup,
      cands.join(";")].join("|");
  }
  function expandSdp(payload) {
    const f = String(payload).split("|");
    if (f.length !== 8) throw new Error("código corrompido ou incompleto");
    const [k, net, ufrag, pwd, fpAlgo, fpHex, setup, cands] = f;
    if (!/^[0-9a-fA-F]+$/.test(fpHex) || fpHex.length % 2)
      throw new Error("código corrompido ou incompleto");
    const fp = fpHex.match(/../g).join(":").toUpperCase();
    const candLines = cands.split(";").filter(Boolean).map(c => {
      const [found, comp, prio, ip, port, typ, raddr, rport] = c.split(",");
      return "a=candidate:" + found + " " + comp + " udp " + prio + " " +
        ip + " " + port + " typ " + typ +
        (raddr ? " raddr " + raddr + " rport " + rport : "");
    });
    if (!candLines.length) throw new Error("código corrompido ou incompleto");
    const sdp = ["v=0", "o=- 0 0 IN IP4 127.0.0.1", "s=-", "t=0 0",
      "a=group:BUNDLE 0", "a=msid-semantic: WMS",
      "m=application 9 UDP/DTLS/SCTP webrtc-datachannel",
      "c=IN IP4 0.0.0.0", ...candLines, "a=end-of-candidates",
      "a=ice-ufrag:" + ufrag, "a=ice-pwd:" + pwd,
      "a=ice-options:trickle",
      "a=fingerprint:" + fpAlgo + " " + fp,
      "a=setup:" + setup, "a=mid:0", "a=sctp-port:5000",
      "a=max-message-size:262144", ""].join("\r\n");
    return { type: k === "o" ? "offer" : "answer",
      kind: k === "o" ? "offer" : "answer", sdp,
      net: net === "i" ? "internet" : "lan",
      candidateTypes: candidateTypes(sdp) };
  }
  async function deflateBytes(str) {
    if (typeof CompressionStream === "undefined") return null;
    const stream = new Blob([str]).stream()
      .pipeThrough(new CompressionStream("deflate-raw"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  async function inflateBytes(bytes) {
    const stream = new Blob([bytes]).stream()
      .pipeThrough(new DecompressionStream("deflate-raw"));
    return await new Response(stream).text();
  }
  const bytesToB64url = bytes => {
    let bin = "";
    bytes.forEach(b => { bin += String.fromCharCode(b); });
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  };
  const b64urlToBytes = s => {
    s = s.replace(/-/g, "+").replace(/_/g, "/");
    while (s.length % 4) s += "=";
    return Uint8Array.from(atob(s), c => c.charCodeAt(0));
  };
  async function encodeSignal(kind, description, mode) {
    const compact = compactSdp(kind, description, mode);
    if (!compact) // SDP sem campos essenciais: formato antigo inteiro
      return "HMP1." + b64urlEncode(JSON.stringify({
        v: 1, kind, net: normalizeNetMode(mode),
        type: description.type, sdp: description.sdp }));
    try {
      const z = await deflateBytes(compact);
      if (z) return "HMP2.z" + bytesToB64url(z);
    } catch (e) { /* cai para compacto sem deflate */ }
    return "HMP2.p" + b64urlEncode(compact);
  }
  async function decodeSignal(code, expectKind) {
    if (typeof code !== "string") throw new Error("código inválido");
    const clean = code.trim().replace(/\s+/g, "");
    let obj = null;
    try {
      if (clean.startsWith("HMP2.z"))
        obj = expandSdp(await inflateBytes(b64urlToBytes(clean.slice(6))));
      else if (clean.startsWith("HMP2.p"))
        obj = expandSdp(b64urlDecode(clean.slice(6)));
      else if (clean.startsWith("HMP1.")) {
        const o = JSON.parse(b64urlDecode(clean.slice(5)));
        if (!o || o.v !== 1 || typeof o.sdp !== "string" ||
            o.sdp.length > 65536 || !o.sdp.includes("m=application") ||
            !["offer", "answer"].includes(o.type))
          throw new Error("bad");
        obj = { type: o.type, kind: o.kind, sdp: o.sdp,
          net: normalizeNetMode(o.net),
          candidateTypes: candidateTypes(o.sdp) };
      } else throw new Error("prefix");
    } catch (e) {
      if (e && e.message === "prefix")
        throw new Error("código não reconhecido (deve começar por HMP2. ou HMP1.)");
      throw new Error("código corrompido ou incompleto");
    }
    if (expectKind && obj.kind !== expectKind)
      throw new Error(expectKind === "answer"
        ? "esse código é um convite (offer), não uma resposta — peça o código de resposta ao outro jogador"
        : "esse código é uma resposta, não um convite — peça o código de convite ao anfitrião");
    return obj;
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
  const cleanShirt = s => (Number.isInteger(s) && s >= 0 && s <= 24) ? s : 0; // 24 = aleatório
  const cleanEmblem = s => (Number.isInteger(s) && s >= 0 && s <= 22) ? s : 0; // 22 = aleatório (opção 23)
  const cleanToken = s => (typeof s === "string" && /^[A-Za-z0-9_-]{8,64}$/.test(s)) ? s : null;

  /* ---------- lobby / sessão do host ---------- */
  class HostSession {
    constructor(opts) {
      this.send = opts.send;             // (clientId, msgObj) => void; clientId 'host' = local
      this.onEvent = opts.onEvent || (() => {});
      this.config = Object.assign(
        { mapId: "mp2", leaders: 1, cash: 1000, slots: 4, police: true, mode: "lastman", scoreLimit: 1000000, timeLimit: 0 }, opts.config || {});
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
    _randomFree(field, total, excludeId) {
      const used = new Set(this.players.filter(p => p.id !== excludeId).map(p => p[field]));
      const free = [...Array(total).keys()].filter(v => !used.has(v));
      return free.length ? free[Math.floor(Math.random() * free.length)] : 0;
    }
    _resolveShirt(desired, excludeId) {
      if (desired === 24) return { shirt: this._randomFree("shirt", 24, excludeId), changed: false, random: true };
      const r = this._resolveUnique("shirt", desired, 24, excludeId);
      return { shirt: r.value, changed: r.changed, random: false };
    }
    _resolveEmblem(desired, excludeId) {
      if (desired === 22) return { emblem: this._randomFree("emblem", 22, excludeId), changed: false, random: true };
      const r = this._resolveUnique("emblem", desired, 22, excludeId);
      return { emblem: r.value, changed: r.changed, random: false };
    }
    _rerollRandom() { // sorteia ao começar, sem repetir entre jogadores
      for (const p of this.players) {
        if (p.shirtRandom) p.shirt = this._randomFree("shirt", 24, p.id);
        if (p.emblemRandom) p.emblem = this._randomFree("emblem", 22, p.id);
      }
    }
    _addPlayer(clientId, hello, isHost, cpu) {
      const id = isHost ? "p1" : "p" + (++this.seq);
      const desired = cleanShirt(hello.shirt);
      const { shirt, changed, random: shirtRandom } = this._resolveShirt(desired, null);
      const desiredEmblem = hello.emblem === undefined
        ? (this.players.length * 3) % 22 : cleanEmblem(hello.emblem);
      const er = this._resolveEmblem(desiredEmblem, null);
      const p = {
        id, clientId, host: !!isHost, cpu: !!cpu, ready: !!cpu,
        name: cleanName(hello.name, cpu ? "CPU" : "Jogador"),
        team: cleanName(hello.team, ""),
        shirt, emblem: er.emblem, shirtRandom: !!shirtRandom, emblemRandom: !!er.random,
        token: cleanToken(hello.token),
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
          shirtRandom: !!p.shirtRandom, emblemRandom: !!p.emblemRandom,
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
      // reconexão básica: mesmo token (guardado no aparelho) retoma o
      // time, no lobby ou no meio da partida (CPU tinha assumido)
      const token = cleanToken(hello && hello.token);
      const back = token && this.players.find(x => !x.host && x.token === token);
      if (back) {
        back.clientId = clientId; back.cpu = false;
        this.send(clientId, { t: "welcome", yourId: back.id, lobby: this.lobbyState() });
        if (this.game) {
          const gp = this.game.players.find(x => x.id === back.id);
          if (gp) { gp.connected = true; gp.cpu = false; }
          this.send(clientId, { t: "start", mapId: this.config.mapId,
            config: Object.assign({}, this.config),
            players: this.lobbyState().players,
            debugLines: this.debugLinesFor(this.config.mapId) });
          this.send(clientId, { t: "snap", snap: SIM.snapshot(this.game) });
        }
        this.notice(back.name + " reconectou.");
        this.broadcastLobby();
        return back;
      }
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
        const { shirt, changed, random } = this._resolveShirt(desired, p.id);
        p.shirt = shirt; p.shirtRandom = !!random;
        if (changed) {
          const text = "Camisa já usada por outro jogador — " + p.name + " ficou com outra camisa.";
          this.send(p.clientId, { t: "notice", text });
          this.onEvent({ t: "notice", text });
        }
      }
      if (profile.emblem !== undefined) {
        const desired = cleanEmblem(profile.emblem);
        const { emblem, changed, random } = this._resolveEmblem(desired, p.id);
        p.emblem = emblem; p.emblemRandom = !!random;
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
      this._rerollRandom();
      const debugLines = SIM.validateDebugLines(
        this.debugLinesByMap[map.id] || [], map);
      this.debugLinesByMap[map.id] = debugLines;
      this.game = SIM.createGame(map,
        { leaders: this.config.leaders, cash: this.config.cash, police: this.config.police,
          mode: this.config.mode, scoreLimit: this.config.scoreLimit,
          timeLimit: this.config.timeLimit, debugLines },
        this.players.map(p => ({ id: p.id, name: p.name, team: p.team, shirt: p.shirt,
          emblem: p.emblem, cpu: p.cpu })));
      this.broadcast({
        t: "start", mapId: this.config.mapId, config: Object.assign({}, this.config),
        players: this.lobbyState().players, debugLines,
      });
      this.onEvent({ t: "started" });
      return { ok: true };
    }
    /* História solo: jogador + torcida rival CPU da fase, unidades e
       dinheiro originais do arquivo. Sem clientes remotos. */
    startStory(map, me, rival) {
      this.game = null;
      this.players = [];
      this.seq = 1;
      const hp = this._addPlayer("host", me || {}, true, false);
      hp.ready = true;
      const rp = this._addPlayer("cpu-story", rival || {}, false, true);
      rp.ready = true;
      this._rerollRandom();
      this.config.mapId = map.id;
      const debugLines = SIM.validateDebugLines(
        this.debugLinesByMap[map.id] || [], map);
      this.debugLinesByMap[map.id] = debugLines;
      const cashOf = slot => map.teams && map.teams[slot]
        ? map.teams[slot].cash : 1000;
      this.game = SIM.createGame(map,
        { story: true, police: false, debugLines,
          cashById: { p1: cashOf(1), p2: cashOf(2) } },
        this.players.map(p => ({ id: p.id, name: p.name, team: p.team,
          shirt: p.shirt, emblem: p.emblem, cpu: p.cpu })));
      this.onEvent({ t: "started", story: true });
      return this.lobbyState().players;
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
        shirt: profile.shirt, emblem: profile.emblem,
        token: cleanToken(profile.token) || undefined });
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
      const started = Date.now();
      const finish = timedOut => {
        if (done) return;
        done = true;
        clearTimeout(to); clearInterval(poll);
        resolve({ complete: pc.iceGatheringState === "complete", timedOut });
      };
      const to = setTimeout(() => finish(true), timeoutMs || 8000);
      pc.addEventListener("icegatheringstatechange", () => {
        if (pc.iceGatheringState === "complete") finish(false);
      });
      /* Sem trickle (código/sala levam o SDP fechado): espera o
         relay aparecer, mas não trava até o teto se ele não vier
         (rede bloqueando TURN): host+relay após 1,2 s ou
         host+srflx após 3 s já é conjunto suficiente. */
      const poll = setInterval(() => {
        const sdp = pc.localDescription && pc.localDescription.sdp;
        const types = candidateTypes(sdp);
        const elapsed = Date.now() - started;
        if (types.includes("host") && types.includes("relay") && elapsed >= 1200)
          finish(false);
        else if (types.includes("host") && types.includes("srflx") && elapsed >= 3000)
          finish(false);
      }, 150);
      if (poll.unref) poll.unref();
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
      ? opts.iceTimeoutMs : 8000;
    const result = await waitIce(peer.pc, timeout);
    const sdp = peer.pc.localDescription && peer.pc.localDescription.sdp;
    peer.ice = {
      mode, complete: result.complete, timedOut: result.timedOut,
      candidateTypes: candidateTypes(sdp), hasSrflx: hasSrflx(sdp),
      hasRelay: candidateTypes(sdp).includes("relay"),
    };
    if (!peer.ice.hasSrflx && !peer.ice.hasRelay) {
      peer.warning = "Só endereço local (STUN/TURN não responderam; " +
        "pode bloquear fora do mesmo Wi-Fi). Código gerado para tentar.";
    }
    if (opts && opts.onIceState) opts.onIceState("done", peer.ice);
    return peer.ice;
  }
  function assertModeMatches(signal, mode, what) {
    const expected = normalizeNetMode(mode);
    if (signal.net !== expected) {
      const label = m => m === "internet" ? "Web" : "LAN";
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
    peer.offerCode = await encodeSignal("offer", peer.pc.localDescription, peer.netMode);
    peer.acceptAnswer = async code => {
      const signal = await decodeSignal(code, "answer");
      assertModeMatches(signal, peer.netMode, "código de resposta");
      await peer.pc.setRemoteDescription(signal);
    };
    return peer;
  }
  async function createClientPeer(offerCode, opts) {
    const signal = await decodeSignal(offerCode, "offer");
    assertModeMatches(signal, opts && opts.mode, "convite");
    const peer = basePeer(opts);
    peer.pc.ondatachannel = e => wirePeer(peer.pc, e.channel, peer);
    await peer.pc.setRemoteDescription(signal);
    await peer.pc.setLocalDescription(await peer.pc.createAnswer());
    await finishIce(peer, opts || {});
    peer.answerCode = await encodeSignal("answer", peer.pc.localDescription, peer.netMode);
    return peer;
  }

  /* ---------- sala anunciada na lista (MQTT público) ----------
     Sem servidor próprio: um broker MQTT público sobre WebSocket
     (EMQX/Mosquitto/HiveMQ, anônimo) só carrega a sinalização
     WebRTC num tópico por sala (chave interna, nunca mostrada).
     O jogo (comandos/snapshots) vai direto P2P. */
  const MQTT_BROKERS = [
    "wss://broker.emqx.io:8084/mqtt",
    "wss://test.mosquitto.org:8081/mqtt",
    "wss://broker.hivemq.com:8884/mqtt",
  ];
  const normalizeRoomCode = s => {
    const d = String(s === undefined || s === null ? "" : s).replace(/\D/g, "");
    return d.length === 4 ? d : null;
  };
  const generateRoomCode = rand =>
    String(Math.floor((rand || Math.random)() * 10000)).padStart(4, "0");
  const ROOM_PRESENCE_WILDCARD = "hooligansrts/v1/room/+/presence";
  const roomTopics = code => ({
    presence: "hooligansrts/v1/room/" + code + "/presence",
    toHost: "hooligansrts/v1/room/" + code + "/to-host",
    toClient: nonce => "hooligansrts/v1/room/" + code + "/to-client/" + nonce,
  });
  const randomId = () =>
    Math.random().toString(36).slice(2, 10) +
    Math.random().toString(36).slice(2, 6);

  /* MQTT 3.1.1 mínimo (QoS 0): CONNECT/SUBSCRIBE/PUBLISH/PING.
     Codec puro e testável; MqttSignaling é o transporte. */
  const mqttEncLen = n => {
    const out = [];
    do { let d = n % 128; n = Math.floor(n / 128); if (n) d |= 128; out.push(d); } while (n);
    return out;
  };
  const mqttEncStr = s => {
    const b = new TextEncoder().encode(String(s));
    return [b.length >> 8, b.length & 255, ...b];
  };
  const mqttPacket = (type, body) =>
    new Uint8Array([type, ...mqttEncLen(body.length), ...body]);
  const mqttConnectPacket = (clientId, keepAlive) => mqttPacket(0x10,
    [...mqttEncStr("MQTT"), 4, 2, (keepAlive || 30) >> 8, (keepAlive || 30) & 255,
     ...mqttEncStr(clientId)]);
  const mqttSubscribePacket = (id, topic) =>
    mqttPacket(0x82, [id >> 8, id & 255, ...mqttEncStr(topic), 0]);
  const mqttUnsubscribePacket = (id, topic) =>
    mqttPacket(0xa2, [id >> 8, id & 255, ...mqttEncStr(topic)]);
  const mqttPublishPacket = (topic, payload, retain) => mqttPacket(
    retain ? 0x31 : 0x30,
    [...mqttEncStr(topic), ...new TextEncoder().encode(String(payload))]);
  const mqttPingPacket = () => new Uint8Array([0xc0, 0]);
  const mqttDisconnectPacket = () => new Uint8Array([0xe0, 0]);
  function mqttDecode(buf) {
    const packets = [];
    let off = 0;
    while (off < buf.length) {
      if (buf.length - off < 2) break;
      let len = 0, mult = 1, i = off + 1, digit;
      do {
        if (i >= buf.length) return { packets, rest: buf.slice(off) };
        digit = buf[i++]; len += (digit & 127) * mult; mult *= 128;
        if (mult > 128 * 128 * 128) return { packets, rest: new Uint8Array(0) };
      } while (digit & 128);
      if (buf.length - i < len) break;
      const body = buf.slice(i, i + len);
      const type = buf[off] >> 4, flags = buf[off] & 15;
      const pkt = { type, flags, retain: !!(flags & 1) };
      if (type === 2) pkt.returnCode = body.length > 1 ? body[1] : 255;
      else if (type === 3 && body.length >= 2) {
        const tlen = (body[0] << 8) | body[1];
        let at = 2 + tlen;
        pkt.topic = new TextDecoder().decode(body.slice(2, at));
        if ((flags >> 1) & 3) at += 2; // packet id (QoS > 0)
        pkt.payload = new TextDecoder().decode(body.slice(at));
      }
      packets.push(pkt);
      off = i + len;
    }
    return { packets, rest: buf.slice(off) };
  }

  class MqttSignaling {
    constructor(opts) {
      opts = opts || {};
      this.brokers = (opts.brokers && opts.brokers.length) ? opts.brokers : MQTT_BROKERS;
      this.WebSocketCtor = opts.WebSocket || root.WebSocket ||
        (typeof WebSocket !== "undefined" ? WebSocket : null);
      this.onMessage = opts.onMessage || (() => {});
      this.onStatus = opts.onStatus || (() => {});
      this.onReconnect = opts.onReconnect || (() => {});
      this.clientId = "hmp-" + randomId();
      this.subscriptions = new Set();
      this.ws = null; this.connected = false; this.broker = null;
      this.userClosed = false; this.attempt = 0; this.subId = 1;
      this._buf = new Uint8Array(0); this._ping = null; this._retry = null;
      this._connecting = null;
    }
    async connect() {
      if (this.connected) return this.broker;
      if (this._connecting) return this._connecting;
      if (!this.WebSocketCtor)
        throw new Error("WebSocket indisponível neste navegador/contexto.");
      this.userClosed = false;
      this._connecting = (async () => {
        let lastErr = null;
        for (let k = 0; k < this.brokers.length; k++) {
          const url = this.brokers[(this.attempt + k) % this.brokers.length];
          try { await this._connectOne(url); this.attempt += k; return url; }
          catch (e) { lastErr = e; }
        }
        throw lastErr || new Error("nenhum broker MQTT respondeu");
      })();
      try { return await this._connecting; }
      finally { this._connecting = null; }
    }
    _connectOne(url) {
      return new Promise((resolve, reject) => {
        let ws, settled = false;
        const fail = e => {
          if (settled) return; settled = true;
          clearTimeout(to);
          try { ws && ws.close(); } catch (x) {}
          reject(e instanceof Error ? e : new Error("broker não respondeu: " + url));
        };
        const to = setTimeout(() => fail(new Error("tempo esgotado no broker " + url)), 8000);
        try { ws = new this.WebSocketCtor(url, ["mqtt"]); }
        catch (e) { clearTimeout(to); reject(e); return; }
        ws.binaryType = "arraybuffer";
        this._buf = new Uint8Array(0);
        ws.onopen = () => { try { ws.send(mqttConnectPacket(this.clientId, 30)); } catch (e) { fail(e); } };
        ws.onerror = () => { if (!settled) fail(new Error("erro no broker " + url)); };
        ws.onclose = () => {
          if (!settled) { fail(new Error("broker fechou: " + url)); return; }
          if (this.ws === ws) this._onDrop();
        };
        ws.onmessage = ev => {
          const data = ev.data instanceof ArrayBuffer ? new Uint8Array(ev.data)
            : ArrayBuffer.isView(ev.data) ? new Uint8Array(ev.data.buffer, ev.data.byteOffset, ev.data.byteLength)
            : null;
          if (!data) return;
          const merged = new Uint8Array(this._buf.length + data.length);
          merged.set(this._buf); merged.set(data, this._buf.length);
          const { packets, rest } = mqttDecode(merged);
          this._buf = rest;
          for (const pkt of packets) {
            if (pkt.type === 2) { // CONNACK
              if (pkt.returnCode !== 0) { fail(new Error("broker recusou (código " + pkt.returnCode + ")")); return; }
              if (!settled) {
                settled = true; clearTimeout(to);
                this.ws = ws; this.connected = true; this.broker = url;
                for (const t of this.subscriptions) this._sendSubscribe(t);
                this._startPing();
                this.onStatus("connected", url);
                resolve(url);
              }
            } else if (pkt.type === 3 && pkt.topic !== undefined) {
              if (pkt.payload.length <= 16384)
                this.onMessage(pkt.topic, pkt.payload, pkt.retain);
            }
          }
        };
      });
    }
    _startPing() {
      this._stopPing();
      if (typeof setInterval === "undefined") return;
      this._ping = setInterval(() => {
        if (this.connected && this.ws) {
          try { this.ws.send(mqttPingPacket()); } catch (e) { this._onDrop(); }
        }
      }, 20000);
      if (this._ping && this._ping.unref) this._ping.unref();
    }
    _stopPing() { if (this._ping) { clearInterval(this._ping); this._ping = null; } }
    _onDrop() {
      if (!this.connected && !this.ws) return;
      this.connected = false; this.ws = null; this._stopPing();
      if (this.userClosed) return;
      this.onStatus("reconnecting");
      const delay = Math.min(10000, 1000 * Math.pow(2, Math.min(3, this.attempt)));
      this.attempt++;
      this._retry = setTimeout(async () => {
        if (this.userClosed) return;
        try { await this.connect(); this.onReconnect(); }
        catch (e) { this._onDrop(); }
      }, delay);
      if (this._retry && this._retry.unref) this._retry.unref();
    }
    _sendSubscribe(topic) {
      try { this.ws.send(mqttSubscribePacket(this.subId = (this.subId % 60000) + 1, topic)); }
      catch (e) { /* reconecta e reassina */ }
    }
    subscribe(topic) {
      this.subscriptions.add(topic);
      if (this.connected && this.ws) this._sendSubscribe(topic);
    }
    unsubscribe(topic) {
      this.subscriptions.delete(topic);
      if (this.connected && this.ws) {
        try { this.ws.send(mqttUnsubscribePacket(this.subId = (this.subId % 60000) + 1, topic)); }
        catch (e) {}
      }
    }
    publish(topic, payload, retain) {
      if (!this.connected || !this.ws) return false;
      try {
        this.ws.send(mqttPublishPacket(topic,
          typeof payload === "string" ? payload : JSON.stringify(payload), !!retain));
        return true;
      } catch (e) { return false; }
    }
    close() {
      this.userClosed = true;
      if (this._retry) { clearTimeout(this._retry); this._retry = null; }
      this._stopPing();
      if (this.ws) {
        try { this.ws.send(mqttDisconnectPacket()); } catch (e) {}
        try { this.ws.close(); } catch (e) {}
      }
      this.ws = null; this.connected = false;
    }
  }

  const parseSignalJson = raw => {
    if (typeof raw !== "string" || raw.length > 16384) return null;
    try { const o = JSON.parse(raw); return o && typeof o === "object" ? o : null; }
    catch (e) { return null; }
  };
  /* Relógio do celular pode estar adiantado/atrasado: aceita presença
     com ts até 10 min no futuro e até 2 min no passado (heartbeat 5 s).
     Antes era ±45 s — relógio torto fazia a sala "não existir". */
  const freshPresence = (o, now) => {
    if (!o || o.t !== "host" || typeof o.hostId !== "string" ||
        !/^[a-z0-9]{6,32}$/.test(o.hostId) || typeof o.ts !== "number")
      return false;
    const t = now || Date.now();
    return t - o.ts < 120000 && o.ts - t < 600000;
  };
  const cleanRoomText = (v, max) =>
    typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, "").slice(0, max || 40) : "";
  const sanitizeRoomInfo = info => {
    info = info && typeof info === "object" ? info : {};
    const num = (v, lo, hi) => Number.isFinite(+v)
      ? Math.max(lo, Math.min(hi, Math.round(+v))) : lo;
    return {
      name: cleanRoomText(info.name, 32), team: cleanRoomText(info.team, 40),
      gameMode: cleanRoomText(info.gameMode, 40),
      map: cleanRoomText(info.map, 48),
      players: num(info.players, 1, 8), slots: num(info.slots, 2, 8),
      started: !!info.started,
    };
  };

  /* 1.0.5: publica/assina em TODOS os brokers ao mesmo tempo
     (dedupe), senão anfitrião num broker e celular em outro nunca
     se veem. 1.0.6 (testado de verdade: EMQX responde na hora,
     Mosquitto/HiveMQ dão timeout desta rede): connect() resolve no
     PRIMEIRO broker que conectar — não espera os lentos (timeout de
     8 s travava assinar/publicar). Os demais seguem em background
     (com nova tentativa se falharem) e, ao conectar cada um, as
     assinaturas já valem nele e a presença retained é republicada
     nele (onBrokerConnected avisa o RoomHost p/ republicar fresca). */
  class MultiBrokerSignaling {
    constructor(opts) {
      opts = opts || {};
      this.brokers = (opts.brokers && opts.brokers.length) ? opts.brokers : MQTT_BROKERS;
      this.onMessage = opts.onMessage || (() => {});
      this.onStatus = opts.onStatus || (() => {});
      this.onReconnect = opts.onReconnect || (() => {});
      this.onBrokerConnected = opts.onBrokerConnected || (() => {});
      this.subscriptions = new Set();
      this._seen = new Map();
      this._retained = new Map(); // tópico -> payload (presença da sala)
      this._connecting = null; this._closed = false; this._retryTimers = [];
      this.children = this.brokers.map(url => new MqttSignaling({
        brokers: [url], WebSocket: opts.WebSocket,
        onMessage: (topic, payload, retain) => this._deliver(topic, payload, retain),
        onStatus: (st, info) => {
          if (st === "connected") {
            this._onChildConnected(url);
            if (this._onFirstConnected) this._onFirstConnected(url);
          }
          this.onStatus(st, info);
        },
        onReconnect: () => this.onReconnect(),
      }));
    }
    get connected() { return this.children.some(c => c.connected); }
    get broker() {
      const c = this.children.find(x => x.connected);
      return c ? c.broker : null;
    }
    _onChildConnected(url) {
      const child = this.children.find(c => c.broker === url);
      if (this._closed) { if (child) child.close(); return; }
      if (child) {
        for (const t of this.subscriptions) child.subscribe(t);
        // presença republicada no broker que acabou de conectar
        for (const [t, p] of this._retained) child.publish(t, p, true);
      }
      this.onBrokerConnected(url);
    }
    _deliver(topic, payload, retain) {
      const key = topic + "\u0000" + payload;
      const now = Date.now();
      if (now - (this._seen.get(key) || 0) < 1500) return; // mesmo recado, outro broker
      this._seen.set(key, now);
      if (this._seen.size > 400)
        for (const [k, t] of this._seen) if (now - t > 10000) this._seen.delete(k);
      this.onMessage(topic, payload, retain);
    }
    _connectChild(child, onFirstFail) {
      child.connect().catch(e => {
        if (onFirstFail) onFirstFail(e);
        if (this._closed) return;
        // broker lento/fora: tenta de novo em background, sem travar
        // quem já conectou em outro
        const timer = setTimeout(() => {
          if (!this._closed && !child.connected) this._connectChild(child);
        }, 20000);
        if (timer.unref) timer.unref();
        this._retryTimers.push(timer);
      });
    }
    connect() {
      if (this.connected) return Promise.resolve(this.broker);
      if (this._connecting) return this._connecting;
      this._closed = false;
      this._connecting = new Promise((resolve, reject) => {
        let failures = 0, settled = false, lastErr = null;
        this._onFirstConnected = url => {
          if (!settled) { settled = true; resolve(url); }
        };
        for (const child of this.children) {
          this._connectChild(child, e => {
            lastErr = e; failures++;
            if (!settled && failures >= this.children.length) {
              settled = true;
              reject(lastErr || new Error("nenhum broker MQTT respondeu"));
            }
          });
        }
        if (!this.children.length)
          reject(new Error("nenhum broker MQTT respondeu"));
      });
      const clear = () => { this._connecting = null; };
      this._connecting.then(clear, clear);
      return this._connecting;
    }
    subscribe(topic) {
      this.subscriptions.add(topic);
      for (const c of this.children) c.subscribe(topic);
    }
    unsubscribe(topic) {
      this.subscriptions.delete(topic);
      for (const c of this.children) c.unsubscribe(topic);
    }
    publish(topic, payload, retain) {
      if (retain) {
        const text = typeof payload === "string" ? payload
          : JSON.stringify(payload);
        if (text) this._retained.set(topic, text);
        else this._retained.delete(topic);
      }
      let any = false;
      for (const c of this.children) any = c.publish(topic, payload, retain) || any;
      return any;
    }
    close() {
      this._closed = true;
      for (const t of this._retryTimers) clearTimeout(t);
      this._retryTimers = [];
      for (const c of this.children) c.close();
    }
  }
  const defaultSignaling = opts =>
    opts.signaling || new MultiBrokerSignaling(opts);

  class RoomHost {
    constructor(opts) {
      opts = opts || {};
      this.code = normalizeRoomCode(opts.code) || generateRoomCode(opts.rand);
      this.autoCode = !normalizeRoomCode(opts.code);
      this.netMode = normalizeNetMode(opts.netMode);
      this.hostId = opts.hostId || randomId();
      this.signaling = defaultSignaling(opts);
      this.info = opts.info || null; // objeto ou função -> dados p/ lobby
      this.makePeer = opts.makePeer || (o => createHostPeer(o));
      this.onPeer = opts.onPeer || (() => {});
      this.onStatus = opts.onStatus || (() => {});
      this.probeMs = opts.probeMs === undefined ? 600 : opts.probeMs;
      this.maxPeers = opts.maxPeers || 6;
      this.peers = new Map(); // nonce do cliente -> {peer, clientId, answered}
      this.opened = false; this._heartbeat = null; this._seenPresence = null;
      this.signaling.onMessage = (topic, payload) => this._onMessage(topic, payload);
      const prevReconnect = this.signaling.onReconnect;
      this.signaling.onReconnect = () => {
        if (this.opened) this._publishPresence();
        if (prevReconnect) prevReconnect();
      };
      // 1.0.6: broker que conecta depois (background) recebe a
      // presença na hora, sem esperar o próximo heartbeat
      const prevBroker = this.signaling.onBrokerConnected;
      this.signaling.onBrokerConnected = url => {
        if (this.opened) this._publishPresence();
        if (prevBroker) prevBroker(url);
      };
    }
    _roomInfo() {
      try {
        return sanitizeRoomInfo(typeof this.info === "function"
          ? this.info() : this.info);
      } catch (e) { return sanitizeRoomInfo(null); }
    }
    updateInfo(info) {
      if (info !== undefined) this.info = info;
      if (this.opened) this._publishPresence();
    }
    _publishPresence() {
      const t = roomTopics(this.code);
      this.signaling.publish(t.presence,
        { t: "host", hostId: this.hostId, netMode: this.netMode,
          code: this.code, ...this._roomInfo(), ts: Date.now() }, true);
    }
    async open() {
      await this.signaling.connect();
      for (let attempt = 0; attempt < 6; attempt++) {
        const topics = roomTopics(this.code);
        this._seenPresence = null;
        this.signaling.subscribe(topics.presence);
        await new Promise(r => setTimeout(r, this.probeMs));
        const seen = this._seenPresence;
        if (seen && seen.hostId !== this.hostId && freshPresence(seen)) {
          this.signaling.unsubscribe(topics.presence);
          if (!this.autoCode)
            throw new Error("essa sala já está em uso; tente criar de novo");
          this.code = generateRoomCode();
          continue;
        }
        this.signaling.subscribe(topics.toHost);
        this.opened = true;
        this._publishPresence();
        if (typeof setInterval !== "undefined") {
          this._heartbeat = setInterval(() => this._publishPresence(), 5000);
          if (this._heartbeat.unref) this._heartbeat.unref();
        }
        this.onStatus("open", this.code);
        return this.code;
      }
      throw new Error("não achei uma sala livre; tente criar de novo");
    }
    async _onMessage(topic, payload) {
      const topics = roomTopics(this.code);
      const msg = parseSignalJson(payload);
      if (!msg) return;
      if (topic === topics.presence) {
        if (msg.hostId !== this.hostId) this._seenPresence = msg;
        return;
      }
      if (topic !== topics.toHost || !this.opened) return;
      if (msg.hostId !== this.hostId) return;
      const from = typeof msg.from === "string" && /^[a-z0-9]{6,32}$/.test(msg.from)
        ? msg.from : null;
      if (!from) return;
      if (msg.t === "join") {
        this.onStatus("join", "room" + from);
        let entry = this.peers.get(from);
        if (!entry) {
          if (this.peers.size >= this.maxPeers) return;
          entry = { peer: null, clientId: "room" + from, answered: false, making: true };
          this.peers.set(from, entry);
          try {
            entry.peer = await this.makePeer({ mode: this.netMode });
          } catch (e) {
            this.peers.delete(from);
            this.onStatus("peer-error", e.message);
            return;
          }
          entry.making = false;
          this.onPeer(entry.peer, entry.clientId);
        }
        if (entry.peer && !entry.answered) {
          this.signaling.publish(topics.toClient(from),
            { t: "offer", hostId: this.hostId, netMode: this.netMode,
              code: entry.peer.offerCode });
          this.onStatus("offer-sent", entry.clientId);
        }
      } else if (msg.t === "answer") {
        const entry = this.peers.get(from);
        if (!entry || !entry.peer) return;
        if (typeof msg.code !== "string" || msg.code.length > 8192 ||
            !msg.code.startsWith("HMP")) return;
        /* Answer é reenviado pelo convidado até o ack (QoS 0 pode
           perder o único envio e a ligação nunca abria): duplicado
           só confirma de novo, sem reaplicar a descrição. */
        if (entry.answered) {
          this.signaling.publish(topics.toClient(from),
            { t: "ack", hostId: this.hostId, n: msg.n || 0 });
          return;
        }
        try {
          await entry.peer.acceptAnswer(msg.code);
          entry.answered = true;
          this.signaling.publish(topics.toClient(from),
            { t: "ack", hostId: this.hostId, n: msg.n || 0 });
          this.onStatus("answered", entry.clientId);
        } catch (e) { this.onStatus("answer-error", e.message); }
      }
    }
    close() {
      if (this._heartbeat) { clearInterval(this._heartbeat); this._heartbeat = null; }
      if (this.opened)
        this.signaling.publish(roomTopics(this.code).presence, "", true);
      this.opened = false;
      this.signaling.close();
    }
  }

  class RoomClient {
    constructor(opts) {
      opts = opts || {};
      this.code = normalizeRoomCode(opts.code);
      if (!this.code) throw new Error("sala inválida");
      this.nonce = opts.nonce || randomId();
      this.signaling = defaultSignaling(opts);
      this.makePeer = opts.makePeer || ((code, o) => createClientPeer(code, o));
      this.onPeer = opts.onPeer || (() => {});
      this.onStatus = opts.onStatus || (() => {});
      this.answerResendMs = opts.answerResendMs || 2000;
      this.hostId = null; this.netMode = null; this.peer = null;
      this._waiters = [];
      this.signaling.onMessage = (topic, payload) => this._onMessage(topic, payload);
      const prevReconnect = this.signaling.onReconnect;
      this.signaling.onReconnect = () => {
        if (this.hostId && !this.peer) this._sendJoin();
        if (prevReconnect) prevReconnect();
      };
    }
    _sendJoin() {
      this.signaling.publish(roomTopics(this.code).toHost,
        { t: "join", from: this.nonce, hostId: this.hostId });
    }
    _stopAnswerResend() {
      if (this._answerTimer) { clearInterval(this._answerTimer); this._answerTimer = null; }
    }
    _sendAnswer() {
      /* n varia a cada envio: o dedupe multi-broker descarta
         payload idêntico em 1,5 s e o reenvio precisa passar. */
      this._answerN = (this._answerN || 0) + 1;
      this.signaling.publish(roomTopics(this.code).toHost,
        { t: "answer", from: this.nonce, hostId: this.hostId,
          code: this.peer.answerCode, n: this._answerN });
    }
    _onMessage(topic, payload) {
      const topics = roomTopics(this.code);
      const msg = parseSignalJson(payload);
      if (!msg) return;
      if (topic === topics.presence && freshPresence(msg) && !this.hostId) {
        this.hostId = msg.hostId;
        this.netMode = normalizeNetMode(msg.netMode);
        this._wake();
      } else if (topic === topics.toClient(this.nonce) &&
                 msg.t === "offer" && msg.hostId === this.hostId &&
                 typeof msg.code === "string" && msg.code.length <= 8192 &&
                 msg.code.startsWith("HMP") && !this._offer) {
        this._offer = msg;
        this._wake();
      } else if (topic === topics.toClient(this.nonce) &&
                 msg.t === "ack" && msg.hostId === this.hostId) {
        this._acked = true;
        this._stopAnswerResend();
        this.onStatus("ack", this.code);
      }
    }
    _wake() { this._waiters.splice(0).forEach(r => r()); }
    _waitUntil(cond, timeoutMs, what) {
      return new Promise((resolve, reject) => {
        const started = Date.now();
        const check = () => {
          if (cond()) { cleanup(); resolve(); }
          else if (Date.now() - started > timeoutMs) {
            cleanup(); reject(new Error(what));
          }
        };
        const timer = setInterval(check, 100);
        const cleanup = () => clearInterval(timer);
        this._waiters.push(check);
        check();
      });
    }
    async join(timeoutMs) {
      const timeout = timeoutMs || 20000;
      await this.signaling.connect();
      const topics = roomTopics(this.code);
      this.signaling.subscribe(topics.presence);
      this.signaling.subscribe(topics.toClient(this.nonce));
      this.onStatus("searching", this.code);
      await this._waitUntil(() => !!this.hostId, Math.min(timeout, 12000),
        "não achei a sala. Confira se o anfitrião já criou a " +
        "partida e toque na sala de novo na lista.");
      this.onStatus("found", this.code);
      this._sendJoin();
      const resend = setInterval(() => { if (!this._offer) this._sendJoin(); }, 3000);
      try {
        await this._waitUntil(() => !!this._offer, timeout,
          "a sala não respondeu. Peça ao anfitrião " +
          "para recriar a partida ou use o convite manual de reserva.");
      } finally { clearInterval(resend); }
      this.peer = await this.makePeer(this._offer.code, { mode: this.netMode });
      this.onPeer(this.peer);
      this._sendAnswer();
      /* QoS 0, envio único: se o answer se perdia (broker trocando,
         conexão caindo), o anfitrião nunca aplicava a descrição e
         a ligação direta nunca abria. Reenvia até o ack do
         anfitrião, o canal abrir ou 25 s. */
      const answerStarted = Date.now();
      this._answerTimer = setInterval(() => {
        const open = this.peer && this.peer.channel &&
          this.peer.channel.readyState === "open";
        if (this._acked || open || Date.now() - answerStarted > 25000)
          this._stopAnswerResend();
        else this._sendAnswer();
      }, this.answerResendMs);
      if (this._answerTimer.unref) this._answerTimer.unref();
      this.onStatus("answered", this.code);
      return { peer: this.peer, hostId: this.hostId, netMode: this.netMode, code: this.code };
    }
    close() { this._stopAnswerResend(); this.signaling.close(); }
  }

  /* Lobby de salas abertas (1.0.5, pedido de Diego): assina o
     curinga de presença em todos os brokers e lista as salas vivas.
     Tocar numa sala entra pelo código dela, sem digitar. */
  class RoomBrowser {
    constructor(opts) {
      opts = opts || {};
      this.signaling = defaultSignaling(opts);
      this.onRooms = opts.onRooms || (() => {});
      this.onStatus = opts.onStatus || (() => {});
      this.rooms = new Map(); // código -> presença saneada
      this._prune = null; this.started = false; this._lastSig = "";
      this.signaling.onMessage = (topic, payload) => this._onMessage(topic, payload);
    }
    list() {
      return [...this.rooms.values()].sort((a, b) =>
        a.code.localeCompare(b.code));
    }
    _emit() {
      /* 1.0.8 (print Diego): heartbeat de presença chega a cada 5 s
         (e duplicado por broker). Emitir sempre fazia a UI recriar
         os cartões da lista — toque que começava num botão removido
         no meio do gesto não virava clique: "vejo a sala, toco em
         entrar e nada acontece". Só emite quando algo visível muda
         (ts/seenAt fora da assinatura). */
      const rooms = this.list();
      const sig = rooms.map(r => [r.code, r.hostId, r.netMode, r.name,
        r.team, r.gameMode, r.map, r.players, r.slots, r.started]
        .join("\u0000")).join("\u0001");
      if (sig === this._lastSig) return;
      this._lastSig = sig;
      this.onRooms(rooms);
    }
    _onMessage(topic, payload) {
      const m = /^hooligansrts\/v1\/room\/(\d{4})\/presence$/.exec(topic || "");
      if (!m) return;
      const code = m[1];
      if (!payload) { // presença limpa: sala fechou
        if (this.rooms.delete(code)) this._emit();
        return;
      }
      const msg = parseSignalJson(payload);
      if (!freshPresence(msg)) return;
      this.rooms.set(code, {
        code, hostId: msg.hostId,
        netMode: normalizeNetMode(msg.netMode),
        ...sanitizeRoomInfo(msg), ts: msg.ts, seenAt: Date.now(),
      });
      this._emit();
    }
    async start() {
      if (this.started) return this.list();
      this.started = true;
      await this.signaling.connect();
      this.signaling.subscribe(ROOM_PRESENCE_WILDCARD);
      this.onStatus("listening");
      if (typeof setInterval !== "undefined") {
        this._prune = setInterval(() => {
          const now = Date.now();
          let changed = false;
          for (const [code, r] of this.rooms)
            if (now - r.seenAt > 150000) { this.rooms.delete(code); changed = true; }
          if (changed) this._emit();
        }, 5000);
        if (this._prune.unref) this._prune.unref();
      }
      return this.list();
    }
    close() {
      this.started = false;
      if (this._prune) { clearInterval(this._prune); this._prune = null; }
      this.signaling.close();
    }
  }

  const api = {
    encodeSignal, decodeSignal, parseMsg, cleanName, cleanShirt, cleanEmblem,
    MQTT_BROKERS, normalizeRoomCode, generateRoomCode, roomTopics,
    mqttConnectPacket, mqttSubscribePacket, mqttPublishPacket, mqttDecode,
    MqttSignaling, MultiBrokerSignaling, RoomHost, RoomClient, RoomBrowser,
    ROOM_PRESENCE_WILDCARD, freshPresence, sanitizeRoomInfo,
    STUN_SERVERS, TURN_SERVERS, normalizeNetMode, iceServersForMode, candidateTypes, hasSrflx,
    HostSession, ClientSession, createHostPeer, createClientPeer,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.HMP_NET = api;
})(typeof window !== "undefined" ? window : globalThis);
