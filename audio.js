"use strict";
/* SFX originais pontuais do multiplayer — sem música de fundo, sem loops.
   Os dados vêm de data/sounds.js (MP_SFX, gerado por build/build_mp.py a
   partir de Hooligans.x13/resource.x13, excluindo audioloop/fightloop/
   stadium/crowd/mnvictory/mndefeat). Este módulo só toca efeitos curtos:
   vozes hsNN por tipo de unidade, efeitos uNNN de golpe/morte e sons de
   loja/pub/UI. Testável em Node com AudioContext mock (test/test_mp.mjs). */
(function (root) {
  // falas hsNN (mesmo mapa do engine_v3; rat=01 é o que faltava lá)
  const VOICE_CODE = {
    supporter: "00", rat: "01", raver: "02", police: "05", riot: "05", // riot sem hs06 completo (só hs06die0): voz da polícia
    biker: "07", bulch: "09", leader: "10", hool: "12",
  };
  // efeitos uNNN (p=soco, k=chute, h=levar, f=cair, x=morrer).
  // supporter não tem u000 no original: cai para u001, como no v3.
  const EFFECT_CODE = {
    supporter: "001", rat: "001", raver: "002", police: "005", riot: "005",
    biker: "007", bulch: "009", leader: "010", hool: "012",
  };
  const BANNED = ["audioloop", "fightloop", "stadium1", "stadium3",
    "mnvictory", "mndefeat", "mnvictoryloop", "mndefeatloop", "mnpubsplash"];

  const voiceIds = (kind, type) => {
    const c = VOICE_CODE[kind];
    if (!c) return [];
    return [0, 1, 2].map(i => "hs" + c + type + i);
  };
  const effectId = (kind, suffix) => "u" + (EFFECT_CODE[kind] || "012") + suffix;
  // canto original por tipo (uNNNc): raver = som de estéreo, demais cantam;
  // supporter tem u003c próprio
  const CHANT_CODE = { supporter: "003", rat: "001", raver: "002",
    biker: "007", bulch: "009", leader: "010", hool: "012" };
  const chantId = kind => "u" + (CHANT_CODE[kind] || "012") + "c";
  /* Confirmação de ordem (Diego): cada clique direito, um hooligan
     DIFERENTE da seleção faz o som — rodízio entre as unidades/tipos,
     nunca o mesmo duas vezes seguidas havendo alternativa. */
  function makeAckPicker() {
    let idx = 0, lastId = null, lastKind = null;
    return units => {
      const list = (units || []).filter(u => u && !u.dead);
      if (!list.length) return null;
      for (let k = 0; k < list.length; k++) {
        const u = list[(idx + k) % list.length];
        if (list.length > 1 && (u.id === lastId || u.kind === lastKind) &&
            list.some(o => o.id !== lastId && o.kind !== lastKind)) continue;
        idx = (idx + k + 1) % list.length;
        lastId = u.id; lastKind = u.kind;
        return u;
      }
      return list[0];
    };
  }

  /* Mapeamento evento da simulação -> sons. Devolve lista de
     {ids:[candidatos], vol, delay, cat, x, y}. O player escolhe um candidato
     que exista no pacote e aplica throttle por categoria. */
  function eventSounds(ev) {
    if (!ev || !ev.t) return [];
    const at = (ids, vol, cat, delay) =>
      ({ ids: Array.isArray(ids) ? ids : [ids], vol, cat, delay: delay || 0, x: ev.x, y: ev.y });
    switch (ev.t) {
      case "brickThrow":
        return [at(["brick1", "brick2", "brick3", "brick4"], 0.55, "brick"),
                at(voiceIds(ev.kind, "brick"), 0.8, "voice-brick")];
      case "brickHit":
        return [at(["brick1", "brick2", "brick3", "brick4"], 0.7, "brick"),
                at(effectId(ev.victimKind, "h"), 0.7, "hurt")];
      case "turretEnter":
        return [at(voiceIds(ev.kind, "brick"), 0.75, "voice-brick")];
      case "hit": {
        const out = [];
        if (ev.kind === "police") out.push(at("polkick1", 0.8, "hit"));
        else out.push(at([effectId(ev.kind, "p"), effectId(ev.kind, "k")], 0.75, "hit"));
        if (ev.victimKind) out.push(at(effectId(ev.victimKind, "h"), 0.6, "hurt", 0.11));
        return out;
      }
      case "kill":
        return [
          at([effectId(ev.kind, "x"), effectId(ev.kind, "f")], 0.8, "die"),
          at(voiceIds(ev.kind, "die"), 0.9, "voice", 0.15),
        ];
      case "shopHit":
        return [at(["brick1", "brick2", "brick3", "brick4"], 0.65, "shop")];
      case "shopBroken":
        return [
          at("spc1", 0.95, "shop"),
          at("obstglass1", 0.9, "glass"),
          at("alarm", 0.4, "alarm", 0.1),
        ];
      case "enterShop":
        return [
          at("spb1", 0.7, "door"),
          at(voiceIds(ev.kind, "enter"), 0.85, "voice", 0.08),
        ];
      case "exitShop":
        return [at("spb1", 0.6, "door")];
      case "loot":
        // dentro da loja: abafado e espaçado pelo throttle de categoria
        return [
          at(["brick2", "brick3"], 0.35, "loot"),
          at(voiceIds(ev.kind, "loot"), 0.55, "lootvoice", 0.05),
        ];
      case "lootDone":
        return [at("spd1", 0.9, "shop")];
      case "gunShot":
        return [at("shotgun", 0.9, "gun")];
      case "gunHit":
        return [at(effectId(ev.victimKind, "h"), 0.8, "hurt")];
      case "explosiveThrow":
        return [at(["molotov", "bomb"], 0.8, "explosive"),
                at(voiceIds(ev.kind, "fight"), 0.8, "voice", 0.05)];
      case "explosion":
        return [at("explode", 0.95, "explosion")];
      case "explosionHit":
        return [at(effectId(ev.victimKind, "h"), 0.7, "hurt")];
      case "enterWeapon":
        return [at("spb1", 0.7, "door"),
                at(voiceIds(ev.kind, "enter"), 0.85, "voice", 0.08)];
      case "exitWeapon":
        return [at("spb1", 0.6, "door")];
      case "buyWeapon":
      case "buyAmmo":
        return [at("bell", 0.8, "pub"),
                at(["mnbtclick2", "mnbtclick3"], 0.7, "ui", 0.06)];
      case "pub":
        return [at("bell", 0.85, "pub")];
      case "enterPub":
        return [at("spb1", 0.7, "door"),
                at(voiceIds(ev.kind, "enter"), 0.85, "voice", 0.08)];
      case "exitPub":
        return [at("spb1", 0.6, "door")];
      case "giveBeer":
        return [at("bell", 0.9, "pub")];
      case "beerSupporter":
        return [at(voiceIds("supporter", "select"), 0.8, "voice", 0.05)];
      case "recruit":
        return [
          at("bell", 0.8, "pub"),
          at(voiceIds(ev.kind, "select"), 0.85, "voice", 0.12),
        ];
      case "chant": {
        // um cantozinho por tipo presente, escalonado, posicional
        const kinds = [...new Set(ev.kinds || (ev.kind ? [ev.kind] : []))];
        return kinds.slice(0, 4).map((kind, i) =>
          at(chantId(kind), 0.85, "chant", i * 0.18));
      }
      case "eliminated":
        return [at("runaway", 0.7, "ui")];
      case "win":
        return [at("bell", 0.9, "pub")]; // sino pontual, nunca trilha de vitória
      default:
        return [];
    }
  }

  const THROTTLE_MS = { voice: 450, "voice-brick": 900, brick: 180,
    lootvoice: 1400, hit: 90, hurt: 110,
    shop: 140, loot: 650, door: 200, glass: 300, alarm: 2500, die: 160,
    pub: 400, ui: 120, select: 300, ack: 150, gun: 220, explosive: 500,
    explosion: 350, chant: 4000 };
  const MAX_ACTIVE = 14;
  /* Pan suave: nunca jogar a fonte mono num ouvido só. No fone, pan ±1
     some com o outro lado (relato do Diego); ±0,6 mantém direção sem
     perder o som no outro ouvido, e o centro sai igual nos dois. */
  const MAX_PAN = 0.6;
  const clampPan = pan => {
    const v = Number(pan);
    return Number.isFinite(v) ? Math.max(-MAX_PAN, Math.min(MAX_PAN, v)) : 0;
  };

  function b64ToBuf(b64) {
    const bin = atob(b64);
    const a = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
    return a.buffer;
  }

  class SfxPlayer {
    constructor(opts) {
      opts = opts || {};
      this.sounds = opts.sounds || {};
      this.AudioContextCtor = opts.AudioContextCtor ||
        (typeof window !== "undefined" && (window.AudioContext || window.webkitAudioContext));
      this.storage = opts.storage !== undefined ? opts.storage
        : (typeof localStorage !== "undefined" ? localStorage : null);
      this.now = opts.now || (() => Date.now());
      this.random = opts.random || Math.random;
      this.ctx = null;
      this.master = null;
      this.buffers = {};
      this.decoding = null;
      this.active = 0;
      this.lastByCat = {};
      this.lastById = {};
      this.muted = false;
      this.volume = 0.9;
      try {
        this.muted = !!this.storage &&
          this.storage.getItem("hooligans_mp_sfx_muted") === "1";
        const savedVolume = this.storage &&
          this.storage.getItem("hooligans_mp_sfx_volume");
        if (savedVolume !== null && savedVolume !== undefined &&
            Number.isFinite(Number(savedVolume)))
          this.volume = Math.max(0, Math.min(1, Number(savedVolume)));
      } catch (e) { this.muted = false; this.volume = 0.9; }
    }
    has(id) { return Object.prototype.hasOwnProperty.call(this.sounds, id); }
    available(ids) { return (ids || []).filter(id => this.has(id) && !BANNED.includes(id)); }

    /* Desbloqueia no primeiro gesto do usuário e decodifica o pacote. */
    unlock() {
      if (!this.AudioContextCtor) return Promise.resolve(false);
      if (!this.ctx) {
        this.ctx = new this.AudioContextCtor();
        this.master = this.ctx.createGain();
        this.master.gain.value = this.muted ? 0 : this.volume;
        this.master.connect(this.ctx.destination);
      }
      if (this.ctx.state === "suspended" && this.ctx.resume) this.ctx.resume();
      if (!this.decoding) {
        const ids = Object.keys(this.sounds).filter(id => !BANNED.includes(id));
        let i = 0;
        const next = () => {
          if (i >= ids.length) return Promise.resolve(true);
          const id = ids[i++];
          return new Promise(resolve => {
            let done = false;
            const finish = buf => {
              if (done) return;
              done = true;
              if (buf) this.buffers[id] = buf;
              resolve(next());
            };
            try {
              const p = this.ctx.decodeAudioData(b64ToBuf(this.sounds[id]), finish, () => finish(null));
              if (p && p.then) p.then(finish, () => finish(null));
            } catch (e) { finish(null); }
          });
        };
        // 4 decodificações em paralelo bastam e não travam o lobby
        this.decoding = Promise.all([next(), next(), next(), next()]).then(() => true);
      }
      return this.decoding;
    }
    setMuted(muted) {
      this.muted = !!muted;
      if (this.master) this.master.gain.value = this.muted ? 0 : this.volume;
      try {
        if (this.storage) this.storage.setItem("hooligans_mp_sfx_muted", this.muted ? "1" : "0");
      } catch (e) { /* preferência é opcional */ }
      return this.muted;
    }
    toggleMuted() { return this.setMuted(!this.muted); }
    setVolume(volume) {
      const v = Number(volume);
      this.volume = Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0.9;
      if (this.master) this.master.gain.value = this.muted ? 0 : this.volume;
      try {
        if (this.storage)
          this.storage.setItem("hooligans_mp_sfx_volume", String(this.volume));
      } catch (e) { /* preferência é opcional */ }
      return this.volume;
    }

    play(id, opts) {
      opts = opts || {};
      if (this.muted || !this.ctx || !this.buffers[id] || BANNED.includes(id)) return false;
      const cat = opts.cat || "ui";
      const now = this.now();
      const throttle = THROTTLE_MS[cat] !== undefined ? THROTTLE_MS[cat] : 80;
      if (this.lastByCat[cat] && now - this.lastByCat[cat] < throttle) return false;
      if (this.lastById[id] && now - this.lastById[id] < 60) return false;
      if (this.active >= MAX_ACTIVE) return false;
      this.lastByCat[cat] = now;
      this.lastById[id] = now;
      const src = this.ctx.createBufferSource();
      src.buffer = this.buffers[id];
      src.loop = false; // SFX pontual: nunca loop/música
      const gain = this.ctx.createGain();
      gain.gain.value = Math.max(0, Math.min(1, opts.vol === undefined ? 1 : opts.vol));
      src.connect(gain);
      if (this.ctx.createStereoPanner && opts.pan !== undefined) {
        const pan = this.ctx.createStereoPanner();
        pan.pan.value = clampPan(opts.pan);
        gain.connect(pan);
        pan.connect(this.master);
      } else {
        gain.connect(this.master);
      }
      this.active++;
      src.onended = () => { this.active = Math.max(0, this.active - 1); };
      const when = this.ctx.currentTime + (opts.delay || 0);
      src.start(when);
      return true;
    }
    playCandidates(ids, opts) {
      const avail = this.available(ids).filter(id => this.buffers[id]);
      if (!avail.length) return false;
      const id = avail[Math.floor(this.random() * avail.length) % avail.length];
      return this.play(id, opts);
    }
    /* Posicional: volume cai com a distância à câmera e pan segue o x. */
    playAt(ids, x, y, camCenter, opts) {
      opts = Object.assign({}, opts || {});
      let vol = opts.vol === undefined ? 1 : opts.vol;
      let pan = 0;
      if (camCenter && typeof x === "number" && typeof y === "number") {
        const dx = x - camCenter.x;
        const dy = (y - camCenter.y) * 2;
        const d = Math.hypot(dx, dy);
        const att = Math.max(0, 1 - d / 950);
        if (att < 0.03) return false;
        vol *= att;
        pan = clampPan(dx / 900);
      }
      return this.playCandidates(ids, Object.assign(opts, { vol, pan }));
    }
    playEvent(ev, camCenter) {
      let played = 0;
      for (const s of eventSounds(ev)) {
        if (this.playAt(s.ids, s.x, s.y, camCenter,
          { vol: s.vol, cat: s.cat, delay: s.delay })) played++;
      }
      return played;
    }
    voice(kind, type, x, y, camCenter, cat) {
      let ids = voiceIds(kind, type);
      if (type === "brick" && !this.available(ids).length)
        ids = voiceIds(kind, "fight"); // supporter não tem voz brick no pacote
      return this.playAt(ids, x, y, camCenter,
        { vol: 0.9, cat: cat || (type === "select" ? "select" : "voice") });
    }
    uiClick() {
      return this.playCandidates(["mnbtclick2", "mnbtclick3"], { vol: 0.55, cat: "ui" });
    }
    chat() {
      return this.playCandidates(["mnbtclick3"], { vol: 0.5, cat: "ui" });
    }
  }

  const api = { VOICE_CODE, EFFECT_CODE, BANNED, MAX_PAN, clampPan,
    voiceIds, effectId, eventSounds, SfxPlayer, makeAckPicker };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.HMP_AUDIO = api;
})(typeof window !== "undefined" ? window : globalThis);
