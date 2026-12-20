// Teste de fumaça da interface: carrega dados + sim/recolor/net + app.js com
// stubs de DOM/canvas, monta o lobby, começa uma partida solo contra a CPU,
// avança frames (host simula + renderiza) e exercita comandos.
// Uso: node test/test_app.mjs
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import vm from "vm";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const read = f => fs.readFileSync(path.join(ROOT, f), "utf8");
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log("PASS", m); } else { fail++; console.log("FAIL", m); } };

const drawCalls = [];
const ctxStub = new Proxy({}, {
  get: (t, k) => {
    if (k === "measureText") return () => ({ width: 10 });
    if (k === "createLinearGradient") return () => ({ addColorStop() {} });
    if (k === "getImageData") return (x, y, w, h) => {
      // file:// no Chrome: canvas com imagem local fica "tainted" e
      // getImageData lança SecurityError (regressão dos prédios pretos)
      if (globalThis.__taintCanvas) throw new Error("SecurityError: tainted canvas");
      return { data: new Uint8ClampedArray(w * h * 4), width: w, height: h };
    };
    if (["drawImage", "ellipse", "fill", "stroke", "setLineDash",
         "fillRect", "strokeRect", "fillText"].includes(k))
      return (...args) => drawCalls.push({ k, args, fillStyle: t.fillStyle, globalAlpha: t.globalAlpha });
    if (typeof t[k] !== "undefined") return t[k];
    return () => {};
  },
  set: (t, k, v) => { t[k] = v; return true; },
});
function el(tag) {
  const e = {
    tagName: (tag || "div").toUpperCase(), style: {}, children: [], dataset: {},
    classList: { _set: new Set(),
      toggle(c, force) { if (force === undefined ? !this._set.has(c) : force) this._set.add(c); else this._set.delete(c); },
      add(c) { this._set.add(c); }, remove(c) { this._set.delete(c); },
      contains(c) { return this._set.has(c); } },
    scrolled: false,
    scrollIntoView() { this.scrolled = true; },
    _attrs: {}, _html: "", textContent: "", value: "", hidden: false,
    checked: true, disabled: false, width: 960, height: 540,
    complete: true, naturalWidth: 98, naturalHeight: 98,
    setAttribute(k, v) { this._attrs[k] = v; },
    getAttribute(k) { return this._attrs[k]; },
    _listeners: {},
    addEventListener(type, fn) { (this._listeners[type] ??= []).push(fn); },
    removeEventListener() {},
    dispatch(type, ev) {
      (this._listeners[type] || []).forEach(fn => fn(ev || {}));
    },
    appendChild(c) { this.children.push(c); return c; },
    append(...cs) { cs.forEach(c => this.children.push(c)); },
    prepend(c) { this.children.unshift(c); },
    _btns: {},
    _dataButtons() {
      // botões data-* do innerHTML viram elementos clicáveis (cache por html)
      const key = this._html;
      if (this._btnKey !== key) {
        this._btnKey = key; this._btns = {};
        for (const m of key.matchAll(/<button data-([a-z-]+)="([^"]*)"/g)) {
          const b = el("button");
          const camel = m[1].replace(/-([a-z])/g, (_, c) => c.toUpperCase());
          b.dataset[camel] = m[2];
          (this._btns[m[1]] ??= []).push(b);
        }
      }
      return this._btns;
    },
    querySelector(sel) {
      const m = /^\[data-([a-z-]+)\]$/.exec(sel || "");
      if (m) return (this._dataButtons()[m[1]] || [])[0] || null;
      return el();
    },
    querySelectorAll(sel) {
      const m = /^\[data-([a-z-]+)\]$/.exec(sel || "");
      if (m) return this._dataButtons()[m[1]] || [];
      return [];
    },
    getContext: () => ctxStub,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 960, height: 540 }),
    focus() {}, select() {}, click() { if (this.onclick) this.onclick(); },
    remove() {},
  };
  Object.defineProperty(e, "innerHTML", {
    get() { return this._html; },
    set(v) { this._html = v; if (!v) this.children = []; },
  });
  Object.defineProperty(e, "firstChild", { get() { return this.children[0] || el(); } });
  return e;
}
const elements = {};
const tabButtons = ["solo", "host", "client"].map(m => {
  const b = el("button"); b.dataset.mode = m; return b;
});
const debugToolButtons = ["home", "block", "free", "erase"].map(t => {
  const b = el("button"); b.dataset.debugTool = t; return b;
});
const debugLayerButtons = ["shops", "bars", "bricks", "weapons"].map(t => {
  const b = el("button"); b.dataset.debugLayer = t; return b;
});
const menuButtons = ["torcida", "historia", "briga", "opcoes", "sobre"].map(t => {
  const b = el("button"); b.dataset.menuPanel = t; return b;
});
const netModeButtons = []; // 0.7.1: caixa de seleção LAN/Web, sem botões
const radialButtons = ["brick", "loot", "chant", "thrash"].map(t => {
  const b = el("button"); b.dataset.radial = t; return b;
});
const menuSections = ["torcida", "historia", "briga", "opcoes", "sobre"].map(t => {
  const section = el("section");
  section.dataset.menuSection = t;
  section.hidden = t !== "briga";
  return section;
});
const windowListeners = {};
const storageData = {
  hooligans_mp_profile_v1: JSON.stringify(
    { name: "Restaurado", team: "Torcida Salva", shirt: 5, emblem: 3 }),
};
globalThis.localStorage = {
  getItem: k => storageData[k] ?? null,
  setItem: (k, v) => { storageData[k] = String(v); },
};
globalThis.document = {
  getElementById: id => (elements[id] ??= el()),
  createElement: tag => el(tag),
  querySelectorAll: sel => (sel === ".tabs button" ? tabButtons
    : sel === "[data-debug-tool]" ? debugToolButtons
    : sel === "[data-debug-layer]" ? debugLayerButtons
    : sel === "[data-menu-panel]" ? menuButtons
    : sel === "[data-menu-section]" ? menuSections
    : sel === "[data-net-mode]" ? netModeButtons
    : sel === "[data-radial]" ? radialButtons
    : sel === ".sfxToggle" ? [document.getElementById("btnSfx"),
                               document.getElementById("btnSfxGame")] : []),
  activeElement: el("body"),
  body: el("body"),
  execCommand: () => true,
};
globalThis.window = globalThis;
globalThis.addEventListener = (type, fn) => {
  (windowListeners[type] ??= []).push(fn);
};
globalThis.Image = class { constructor() { this.complete = true; this.naturalWidth = 98; } set src(v) { this._src = v; } get src() { return this._src; } };
globalThis.RTCPeerConnection = class {
  constructor() { this.iceGatheringState = "complete"; this.localDescription = null; }
  createDataChannel() { return { readyState: "connecting", send() {}, close() {} }; }
  async createOffer() { return { type: "offer", sdp: "v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\na=candidate:1 1 udp 1 192.168.0.2 5000 typ host\r\n" }; }
  async createAnswer() { return { type: "answer", sdp: "v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\na=candidate:1 1 udp 1 192.168.0.3 5000 typ host\r\n" }; }
  async setLocalDescription(d) { this.localDescription = d; }
  async setRemoteDescription() {}
  addEventListener() {}
  close() {}
};
let clipboardText = "";
Object.defineProperty(globalThis, "navigator", { configurable: true,
  value: { clipboard: {
    writeText: async t => { clipboardText = String(t); },
    readText: async () => clipboardText,
  } } });
let rafCb = null;
globalThis.requestAnimationFrame = cb => { rafCb = cb; };
// valores iniciais do formulário
document.getElementById("inName").value = "Diego";
document.getElementById("inTeam").value = "Minha torcida";
document.getElementById("cfgLeaders").value = "1";
document.getElementById("cfgCash").value = "1000";
document.getElementById("cfgSlots").value = "4";
document.getElementById("cfgPolice").checked = true;
document.getElementById("cfgGameType").value = "last-man-standing";
document.getElementById("optVolume").value = "90";
document.getElementById("optCollision").checked = false;
document.getElementById("optDebugger").checked = false;

const code = ["data/maps.js", "data/story.js", "data/sprites.js", "data/shirts.js",
  "data/emblems.js", "data/sounds.js",
  "sim.js", "audio.js", "recolor.js", "net.js", "app.js"].map(read).join("\n;\n") +
  "\n;globalThis.__app = { get host() { return host; }, get game() { return game; }," +
  " get sfx() { return sfx; }, get myEmblem() { return myEmblem; }," +
  " get emblemImgs() { return emblemImgs; }," +
  " setMode, sendCommand, viewUnits, viewProjectiles, brickAt, pubShopAt, returnToLobby, enterGame, pushSnap, draw," +
  " toggleDebugger, setDebugTool, finishDebugDraft, undoDebugLines, debugCanvasMouse," +
  " touchTapAt, releaseSelection, setTouchRun, orderAt, selectAllUnits," +
  " renderRoomList, joinRoom, isVerticalLayout, showOverlay," +
  " syncTouchBarVisibility," +
  " setOwnRoomForTest: v => { ownRoom = v; }," +
  " setRoomClientFactoryForTest: f => { roomClientFactory = f; }," +
  " setJoinWatchdogMsForTest: v => { joinWatchdogMs = v; }," +
  " get joiningRoomCode() { return joiningRoomCode; }," +
  " get debugStore() { return debugStore; }," +
  " get menuPanel() { return menuPanel; }, get menuOptions() { return menuOptions; }," +
  " get myShirt() { return myShirt; }, setMenuPanel, profile," +
  " updateHud, toggleHud, openPubPopup, closePubPopup, openWeaponPopup, closeWeaponPopup," +
  " renderRecruit, openShopRadial, openBrickRadial, openChantRadial, closeShopRadial," +
  " chooseRadial, brickRadialState, renderNetMode, setNetMode, resizeCanvas, canvasPos, applyLayout," +
  " openPubRadial, isSelectableUnit, HOLD_MS," +
  " get view() { return { W, H, viewDpr }; } };";
eval(code);
const app = globalThis.__app;

ok(document.getElementById("shirtName").textContent.includes("/25"), "lobby mostra camisa atual com setas (24 + aleatório)");
ok(document.getElementById("emblemName").textContent.includes("/23"), "lobby mostra emblema atual com setas (22 + aleatório opção 23)");
ok(app.host && new Set(app.host.players.map(p => p.emblem)).size === app.host.players.length,
  "emblemas distintos na sala (anfitrião + CPU)");
ok(app.sfx && typeof app.sfx.toggleMuted === "function" &&
   Object.keys(app.sfx.sounds).length > 100,
  "player de SFX carregado com o pacote original (sem música)");
ok(document.getElementById("mapPickName").textContent.includes("—"),
  "lobby mostra mapa atual com setas e miniatura");
// Diego: suspenso não ficou legal — setas avançar/voltar um por vez,
// sem grade e sem lista aberta (mapa, camisa e emblema)
ok(!read("index.html").includes('id="mapGrid"') &&
   !read("index.html").includes('id="shirtGrid"') &&
   !read("index.html").includes('id="emblemGrid"') &&
   read("index.html").includes('id="mapPrev"') &&
   read("index.html").includes('id="shirtNext"') &&
   read("index.html").includes('id="emblemPrev"'),
  "sem grade/lista suspensa: só setas avançar/voltar");
ok(!read("index.html").includes("storyWindow") &&
   read("index.html").includes('id="storyPrev"') &&
   read("index.html").includes('id="storyNext"') &&
   read("index.html").includes('id="storyPickImg"') &&
   (read("index.html").match(/data-arrow-for=/g) || []).length >= 18 &&
   read("index.html").includes('class="arrowHiddenSelect"'),
  "regra geral: anterior + desenho no centro + seguinte em mapa/camisa/emblema/missão e todo seletor, sem janela suspensa");
const mapaAntes = document.getElementById("mapPickName").textContent;
document.getElementById("mapNext").click();
ok(document.getElementById("mapPickName").textContent !== mapaAntes,
  "seta avançar troca o mapa um por vez");
document.getElementById("mapPrev").click();
ok(document.getElementById("mapPickName").textContent === mapaAntes,
  "seta voltar retorna ao mapa anterior");
// barra inteira do HUD é botão laranja canto a canto, mesma largura
// da tabela embaixo, tracejado e HUD centralizado; clique recolhe/volta
ok(read("style.css").includes("#btnHudToggle{display:block;width:100%") &&
   read("style.css").includes("border:2px dashed #2c3644") &&
   read("style.css").includes("text-align:center"),
  "barra do HUD: botão laranja largura total, tracejado, nome centralizado");
document.getElementById("btnHudToggle").click();
ok(document.getElementById("bottomBar").hidden === true,
  "clicar na barra laranja do HUD recolhe o HUD");
document.getElementById("btnHudToggle").click();
ok(document.getElementById("bottomBar").hidden === false,
  "clicar de novo na barra laranja traz o HUD de volta");
// abrir pub/loja de armas minimiza o HUD; fechar traz de volta
app.openPubPopup(0);
ok(document.getElementById("bottomBar").hidden === true &&
   document.getElementById("pubPopup").hidden === false,
  "abrir o menu do bar minimiza/some o HUD");
app.closePubPopup(false);
ok(document.getElementById("bottomBar").hidden === false,
  "fechar o popup do bar traz o HUD de volta");
app.openWeaponPopup(0);
ok(document.getElementById("bottomBar").hidden === true,
  "abrir a loja de armas minimiza/some o HUD");
app.closeWeaponPopup(false);
ok(document.getElementById("bottomBar").hidden === false,
  "fechar o popup da loja de armas traz o HUD de volta");
ok(app.host && app.host.players.length === 2, "modo solo já traz uma CPU na sala");
ok(app.host.canStart(), "solo pode começar (anfitrião + CPU prontos)");
// menu principal: exatamente 5 funções, troca de painel com aria-pressed
const indexHtml = read("index.html");
ok(menuButtons.map(b => b.dataset.menuPanel).join(",") ===
   "torcida,historia,briga,opcoes,sobre" &&
   app.menuPanel === "briga" &&
   menuSections.find(x => x.dataset.menuSection === "briga").hidden === false,
  "menu abre em Briga MP com Torcida/História/Briga MP/Opções/Sobre");
for (const panel of ["torcida", "historia", "opcoes", "sobre", "briga"]) {
  menuButtons.find(b => b.dataset.menuPanel === panel).click();
  ok(app.menuPanel === panel &&
     menuButtons.find(b => b.dataset.menuPanel === panel)
       .getAttribute("aria-pressed") === "true" &&
     menuSections.filter(x => !x.hidden).length === 1 &&
     menuSections.find(x => x.dataset.menuSection === panel).hidden === false,
    "painel " + panel + " abre sozinho e marca aria-pressed");
}
ok(!/game\s*speed|scroll\s*speed/i.test(indexHtml),
  "sem controle de velocidade de jogo/rolagem no HTML do menu");
ok(indexHtml.includes("HOOLIGANS") &&
   indexHtml.includes('src="data/menu/shield.png"') &&
   indexHtml.includes('src="data/menu/button-sobre-active.png"') &&
   indexHtml.includes('src="data/menu/background.jpg"'),
  "menu referencia título, escudo, fundo e botões por <img> no HTML");
// regressão 18 dez 2026: botões clicáveis mas invisíveis na página
// empacotada — dependiam só de background-image do CSS, cujo url() quebra
// quando o CSS é servido/embutido com outra base. Rótulo em texto visível
// + imagem por <img> (caminho reescrito pelo empacotador) sempre.
const styleCss = read("style.css");
const menuLabels = { torcida: "Torcida", historia: "História",
  briga: "Briga MP", opcoes: "Opções", sobre: "Sobre" };
ok(Object.entries(menuLabels).every(([key, label]) =>
     indexHtml.includes('<span class="menuBtnLabel">' + label + "</span>") &&
     indexHtml.includes('src="data/menu/button-' + key + '-normal.png"') &&
     indexHtml.includes('src="data/menu/button-' + key + '-active.png"')),
  "5 botões do menu com rótulo em texto visível e imagens normal/ativo por <img>");
ok(!/url\(\s*"?data\/menu\//.test(styleCss) &&
   styleCss.includes(".menuBtnLabel") &&
   styleCss.includes("min-height:54px"),
  "menu não depende de background-image do CSS e botão tem altura mínima visível");

// Torcida: perfil salvo restaura ao abrir; Confirmar salva e sincroniza
ok(document.getElementById("inName").value === "Restaurado" &&
   document.getElementById("inTeam").value === "Torcida Salva" &&
   app.myShirt === 5 && app.myEmblem === 3,
  "perfil salvo é restaurado ao abrir (nick/time/camisa/emblema)");
ok(document.getElementById("profilePlayerPreview").textContent === "Restaurado" &&
   document.getElementById("profileTeamPreview").textContent === "Torcida Salva" &&
   document.getElementById("profileShirtPreview").src &&
   document.getElementById("profileEmblemPreview").src,
  "prévia compacta da Torcida mostra jogador, time, camisa e emblema");
ok(indexHtml.includes('id="btnShirtPreview"') &&
   indexHtml.includes('id="btnEmblemPreview"') &&
   styleCss.includes(".idPreviewCompact #profileEmblemPreview{width:50px") &&
   styleCss.includes(".idPreviewCompact strong{font-size:14px"),
  "Torcida: emblema/nome menores, camisa e escudo em linhas com setas");
const camisaAntes = app.myShirt;
document.getElementById("shirtNext").click();
ok(app.myShirt === (camisaAntes + 1) % 24,
  "seta da camisa avança uma por vez");
document.getElementById("shirtPrev").click();
ok(app.myShirt === camisaAntes, "seta da camisa volta uma");
const emblemaAntes = app.myEmblem;
document.getElementById("emblemNext").click();
ok(app.myEmblem === (emblemaAntes + 1) % 22,
  "seta do escudo avança um por vez");
document.getElementById("emblemPrev").click();
ok(app.myEmblem === emblemaAntes, "seta do escudo volta um");
document.getElementById("inName").value = "Diego";
document.getElementById("inTeam").value = "Minha torcida";
while (app.myShirt !== 0) document.getElementById("shirtNext").click();
while (app.myEmblem !== 0) document.getElementById("emblemNext").click();
document.getElementById("btnProfileConfirm").click();
const savedProfile = JSON.parse(storageData.hooligans_mp_profile_v1);
ok(savedProfile.name === "Diego" && savedProfile.team === "Minha torcida" &&
   savedProfile.shirt === 0 && savedProfile.emblem === 0 &&
   app.host.players[0].name === "Diego" &&
   app.host.players[0].team === "Minha torcida",
  "Confirmar da Torcida salva o perfil e sincroniza com a sala");

// História: 11 fases originais jogáveis, missão por setas com desenho no meio
menuButtons.find(b => b.dataset.menuPanel === "historia").click();
ok(indexHtml.includes('id="storyPrev"') && indexHtml.includes('id="storyNext"') &&
   !indexHtml.includes("storyWindow") && !indexHtml.includes("Ver missões") &&
   document.getElementById("storySelectedLabel").textContent.includes("Going Dutch") &&
   document.getElementById("storyPickImg").src.includes("st1_prev"),
  "História: só uma missão no centro, com desenho e setas seguinte/anterior");
document.getElementById("storyNext").click();
ok(document.getElementById("storySelectedLabel").textContent.includes("France") &&
   document.getElementById("storyPickImg").src.includes("st2_prev"),
  "seta seguinte avança uma missão e troca o desenho");
ok(document.getElementById("storyBriefing").textContent.includes("área de fuga") &&
   document.getElementById("storyBriefing").textContent.includes("Fonte:"),
  "France mostra objetivo de fuga com fonte confirmada/adaptada");
for (let i = 0; i < 9; i++) document.getElementById("storyNext").click();
ok(document.getElementById("storySelectedLabel").textContent.includes("Fase 11") &&
   document.getElementById("btnStoryRumble").disabled === false,
  "setas alcançam as 11 fases e RUMBLE ligado");
document.getElementById("storyNext").click();
ok(document.getElementById("storySelectedLabel").textContent.includes("Going Dutch"),
  "seta seguinte dá a volta da fase 11 para a 1");
document.getElementById("storyPrev").click();
ok(document.getElementById("storySelectedLabel").textContent.includes("Fase 11"),
  "seta anterior volta uma missão");
document.getElementById("storyNext").click();

// Briga MP: modos solo/host/cliente continuam no painel-escudo
menuButtons.find(b => b.dataset.menuPanel === "briga").click();
ok(document.getElementById("cfgGameType").value === "last-man-standing" &&
   document.getElementById("mapPickName").textContent.includes("—"),
  "Briga MP mostra tipo de jogo Last Man Standing e níveis MP1–MP7");
tabButtons.find(b => b.dataset.mode === "host").click();
ok(document.getElementById("hostPanel").hidden === false &&
   document.getElementById("inviteBox").hidden === false,
  "Briga MP: criar partida mostra a sala");
await new Promise(r => setTimeout(r, 10));
ok(/Salas abertas/.test(document.getElementById("modeFlow").textContent) &&
   document.getElementById("inviteBox").scrolled === true &&
   indexHtml.includes('id="roomList"') &&
   !indexHtml.includes('id="btnJoinRoom"'),
  "1.0.5: Criar partida anuncia na lista; entrar é tocar na sala (sem código na tela)");
// convite manual continua como reserva
document.getElementById("btnInvite").click();
await new Promise(r => setTimeout(r, 10));
ok(document.getElementById("offerCode").value.startsWith("HMP1.") &&
   /Convite pronto/.test(document.getElementById("modeFlow").textContent),
  "0.8: convite manual HMP de reserva continua gerando");
ok(clipboardText === document.getElementById("offerCode").value &&
   /já copiado/.test(document.getElementById("modeFlow").textContent) &&
   !document.getElementById("offerDetails").open &&
   indexHtml.includes('id="btnCopyOffer" class="primary inviteBig">📋 Copiar convite') &&
   indexHtml.includes('id="btnPasteAnswer" class="inviteBig">📥 Colar resposta') &&
   indexHtml.includes("Ver código do convite (opcional)"),
  "convite gerado já é copiado; código longo escondido em detalhe opcional");
clipboardText = "HMP1.resposta-de-teste";
document.getElementById("btnPasteAnswer").click();
await new Promise(r => setTimeout(r, 10));
ok(document.getElementById("answerCode").value === "HMP1.resposta-de-teste" &&
   !document.getElementById("answerDetails").open &&
   /Resposta colada/.test(document.getElementById("modeFlow").textContent),
  "Colar resposta lê a área de transferência sem mostrar o código longo");
ok(/Esperando jogadores|Tudo pronto/.test(document.getElementById("startHint").textContent),
  "Começar partida explica o motivo quando ainda espera jogadores");
// sem WebRTC: erro vira aviso claro, nunca silêncio
const savedRtc = globalThis.RTCPeerConnection;
delete globalThis.RTCPeerConnection;
document.getElementById("btnInvite").click();
await new Promise(r => setTimeout(r, 10));
ok(/WebRTC indisponível/.test(document.getElementById("modeFlow").textContent) &&
   document.getElementById("modeFlow").classList.contains("error") &&
   /Jogar sozinho/.test(document.getElementById("modeFlow").textContent),
  "sem WebRTC, criar partida avisa o problema e o que fazer");
globalThis.RTCPeerConnection = savedRtc;
tabButtons.find(b => b.dataset.mode === "client").click();
ok(document.getElementById("clientPanel").hidden === false &&
   document.getElementById("hostPanel").hidden === true &&
   /Salas abertas/.test(document.getElementById("modeFlow").textContent) &&
   document.getElementById("clientPanel").scrolled === true &&
   indexHtml.includes('id="btnPasteInvite" class="primary inviteBig">📥 Colar convite') &&
   indexHtml.includes('id="btnCopyAnswer" class="primary inviteBig">📋 Copiar resposta'),
  "Briga MP: entrar mostra Colar convite/Copiar resposta chamativos");
clipboardText = document.getElementById("offerCode").value;
document.getElementById("btnPasteInvite").click();
await new Promise(r => setTimeout(r, 10));
ok(document.getElementById("joinOffer").value.startsWith("HMP1.") &&
   !document.getElementById("joinOfferDetails").open &&
   /Convite colado/.test(document.getElementById("modeFlow").textContent),
  "Colar convite preenche o convite sem expor o código longo");
document.getElementById("btnJoin").click();
await new Promise(r => setTimeout(r, 10));
ok(document.getElementById("joinAnswer").value.startsWith("HMP1.") &&
   clipboardText === document.getElementById("joinAnswer").value &&
   !document.getElementById("joinAnswerDetails").open &&
   /já copiada/.test(document.getElementById("joinStatus").textContent),
  "gerar resposta já copia a resposta; código fica em detalhe opcional");
tabButtons.find(b => b.dataset.mode === "solo").click();
ok(document.getElementById("hostPanel").hidden === false &&
   document.getElementById("inviteBox").hidden === true && app.host.canStart() &&
   /Começar partida/.test(document.getElementById("modeFlow").textContent) &&
   document.getElementById("startRow").scrolled === true,
  "Briga MP: solo leva direto ao Começar partida com instrução");

// Opções: SFX liga/desliga e volume persistido (sem música)
menuButtons.find(b => b.dataset.menuPanel === "opcoes").click();
document.getElementById("optVolume").value = "35";
document.getElementById("optVolume").dispatch("input");
ok(Math.abs(app.sfx.volume - 0.35) < 1e-9 &&
   storageData.hooligans_mp_sfx_volume === "0.35" &&
   document.getElementById("optVolumeValue").textContent === "35%",
  "volume dos SFX ajusta e persiste");
document.getElementById("btnSfx").click();
ok(app.sfx.muted === true && storageData.hooligans_mp_sfx_muted === "1" &&
   document.getElementById("btnSfx").getAttribute("aria-pressed") === "false",
  "Opções desliga os SFX e persiste");
document.getElementById("btnSfx").click();
ok(app.sfx.muted === false && storageData.hooligans_mp_sfx_muted === "0",
  "Opções religa os SFX");

// Sobre: abre, explica o projeto e não tem sair/fechar
menuButtons.find(b => b.dataset.menuPanel === "sobre").click();
ok(app.menuPanel === "sobre" && indexHtml.includes("Recriação de fã") &&
   !/id="btn(Exit|Sair|Close)"/.test(indexHtml),
  "Sobre abre com créditos/estado e sem botão de sair");
menuButtons.find(b => b.dataset.menuPanel === "briga").click();


// começa a partida pelo botão
document.getElementById("btnStart").click();
ok(app.game.on && app.game.map.id === "mp2", "partida solo começou em Small Brawl");
ok(app.host.game && app.host.game.units.filter(u => u.owner !== "innocent").length === 19 && app.host.game.units.some(u => u.owner === "innocent"), "12 hardcore + 4 polícia + 3 riot + inocentes em campo");

// avança ~10 s de frames (host simula a 20 Hz + renderiza)
let ts = 0;
for (let i = 0; i < 200; i++) { ts += 50; const cb = rafCb; rafCb = null; cb(ts); }
ok(app.game.snap && app.game.snap.tick >= 190, "host simulou e gerou snapshots (" +
  (app.game.snap ? app.game.snap.tick : 0) + " ticks)");
const units = app.viewUnits();
ok(units.length >= 18, "render tem as unidades interpoladas (" + units.length + ")");
// Regressão 18 dez 2026 (print do Diego no zip jogável, Small Brawl,
// câmera ~29,194): prédios do centro/inferior sumiam e sobrava a pegada
// preta do fundo. Causa: em file://, recolorir a camisa lia pixels do
// atlas local (getImageData) e o SecurityError abortava o draw() no meio
// da ordenação por Y — tudo depois da unidade (prédios) não desenhava.
{
  const snapUnit = app.game.snap.units.find(u => u[1] !== "p1" && u[1] !== "police");
  const prevUnit = app.game.snapPrev &&
    app.game.snapPrev.units.find(u => u[0] === snapUnit[0]);
  const savedSnap = snapUnit.slice();
  const savedPrev = prevUnit ? prevUnit.slice() : null;
  // supporter ainda não foi recolorido: força a leitura de pixels
  for (const u of [snapUnit, prevUnit].filter(Boolean)) {
    u[2] = "supporter"; u[3] = 500; u[4] = 550; u[6] = "idle"; u[7] = 0;
  }
  app.game.cam.x = 29; app.game.cam.y = 194; // região exata do print
  globalThis.__taintCanvas = true;
  drawCalls.length = 0;
  let drawError = null;
  try { app.draw(); } catch (e) { drawError = e; }
  globalThis.__taintCanvas = false;
  ok(!drawError,
    "file:// (canvas tainted) não aborta o desenho" +
    (drawError ? " — " + drawError.message : ""));
  // HomeH066-galerijwoning110 (ax 510, ay 575): camada em 481,330 na tela
  ok(drawCalls.some(c => c.k === "drawImage" && c.args.length === 9 &&
       c.args[5] === 481 && c.args[6] === 330),
    "prédio depois da unidade desenha inteiro sob câmera deslocada (sem pegada preta)");
  ok(drawCalls.filter(c => c.k === "drawImage" && c.args.length === 9).length > 40,
    "props/prédios do viewport inteiro desenham mesmo sem ler pixels");
  snapUnit.splice(0, snapUnit.length, ...savedSnap);
  if (prevUnit && savedPrev) prevUnit.splice(0, prevUnit.length, ...savedPrev);
}
// pub dominado: logo da torcida na frente, sem a elipse colorida antiga
const pubProp = app.game.map.props.find(p => p.t === "pub");
app.game.cam.x = pubProp.door[0] - 480;
app.game.cam.y = pubProp.door[1] - 270;
app.game.snap.pubs[0] = ["p1", null, 0];
drawCalls.length = 0;
app.draw();
const pubEmblem = drawCalls.find(c => c.k === "drawImage" &&
  c.args[0] === app.emblemImgs[app.myEmblem] && c.args[3] === 34 && c.args[4] === 34);
ok(!!pubEmblem && pubEmblem.args[2] < 480,
  "pub dominado mostra o emblema da torcida em cima do prédio (fachada superior)");
ok(!drawCalls.some(c => c.k === "ellipse" && c.args[2] === 16 && c.args[3] === 7),
  "marcação elíptica colorida antiga saiu da frente do bar");
// pub neutro sendo dominado: emblema do time aparece semitransparente
app.game.snap.pubs[0] = [null, "p1", 0.5];
drawCalls.length = 0;
app.draw();
const capturingEmblem = drawCalls.find(c => c.k === "drawImage" &&
  c.args[0] === app.emblemImgs[app.myEmblem] && c.args[3] === 34);
ok(!!capturingEmblem && capturingEmblem.globalAlpha > 0.6 && capturingEmblem.globalAlpha < 0.75,
  "captura de pub neutro mostra o emblema semitransparente");
// texto flutuante sobre o bar capturado: próprio convida a clicar,
// rival mostra o nome da torcida dona (limitado), neutro sem texto
{
  const rival = app.game.players.find(p => p.id === "p2");
  const rivalTeam = rival.team;
  app.game.snap.pubs[0] = ["p1", null, 0, 1];
  app.game.hoverPub = null;
  drawCalls.length = 0;
  app.draw();
  ok(!drawCalls.some(c => c.k === "fillText" && c.args[0] === "Clique para abrir") &&
     !drawCalls.some(c => c.k === "fill" && c.fillStyle === "#ffb25e"),
    "sem hover, texto flutuante e seta não aparecem");
  app.game.hoverPub = 0;
  drawCalls.length = 0;
  app.draw();
  ok(drawCalls.some(c => c.k === "fillText" && c.args[0] === "Clique para abrir"),
    "pub próprio capturado mostra texto flutuante Clique para abrir");
  ok(drawCalls.some(c => c.k === "fill" && c.fillStyle === "#ffb25e"),
    "texto flutuante do pub próprio tem seta apontando para a porta");
  app.game.pubPopup = 0;
  drawCalls.length = 0;
  app.draw();
  ok(!drawCalls.some(c => c.k === "fillText" && c.args[0] === "Clique para abrir"),
    "popup do pub aberto esconde o texto flutuante daquele bar");
  app.game.pubPopup = null;
  rival.team = "Torcida Rival Muito Longa Demais";
  app.game.snap.pubs[0] = ["p2", null, 0, 1];
  app.game.hoverPub = null;
  drawCalls.length = 0;
  app.draw();
  ok(!drawCalls.some(c => c.k === "fillText" && c.args[0] === "Torcida Rival Muit"),
    "nome da torcida rival também só aparece no hover");
  app.game.hoverPub = 0;
  drawCalls.length = 0;
  app.draw();
  ok(drawCalls.some(c => c.k === "fillText" && c.args[0] === "Torcida Rival Muit") &&
     !drawCalls.some(c => c.k === "fillText" && c.args[0] === "Clique para abrir") &&
     !drawCalls.some(c => c.k === "fill" && c.fillStyle === "#ffb25e"),
    "pub rival mostra o nome da torcida dona flutuando (limitado a 18), sem seta");
  rival.team = rivalTeam;
  app.game.snap.pubs[0] = [null, null, 0, 1];
  app.game.hoverPub = 0;
  drawCalls.length = 0;
  app.draw();
  ok(!drawCalls.some(c => c.k === "fillText" &&
       (c.args[0] === "Clique para abrir" || c.args[0] === "Torcida Rival Muit")),
    "pub neutro não mostra texto flutuante");
  app.game.snap.pubs[0] = [null, "p1", 0.5];
}
const cpu = units.filter(u => u.owner !== "p1" && u.owner !== "police");
const cpuSpawn = app.game.map.spawns[1];
ok(cpu.some(u => Math.hypot(u.x - cpuSpawn.x, u.y - cpuSpawn.y) > 60),
  "CPU saiu do spawn a 0,5x (não ficou parada)");

// comando do jogador local pela mesma via da interface
const mine = units.filter(u => u.owner === "p1").map(u => u.id);
const before = units.find(u => u.owner === "p1");
app.sendCommand({ t: "move", units: mine, x: before.x + 300, y: before.y, run: true });
for (let i = 0; i < 120; i++) { ts += 50; const cb = rafCb; rafCb = null; cb(ts); }
const after = app.viewUnits().find(u => u.id === before.id);
ok(Math.hypot(after.x - before.x, after.y - before.y) > 80,
  "unidade do jogador obedeceu ao comando a 0,5x");
ok(app.viewUnits().every(u => u.insideShop === null || Number.isInteger(u.insideShop)),
  "viewUnits expõe insideShop para não renderizar quem está dentro");

// 1.0.6 touch: toque no chão move, Correr liga, Soltar seleção limpa
{
  const u0 = app.host.game.units.find(u => u.id === before.id);
  app.game.sel = new Set([u0.id]);
  app.game.cam.x = u0.x - 200; app.game.cam.y = u0.y - 200;
  let tapped = null, tappedPoint = null;
  for (const dx of [300, 400, 500, -300, 200]) for (const dy of [0, 150, -150, 300]) {
    const wx = u0.x + dx, wy = u0.y + dy;
    const hit = app.pubShopAt(wx, wy);
    if (hit.pub !== null || hit.shop !== null || hit.weapon !== null) continue;
    if (app.viewUnits().some(u => Math.hypot(u.x - wx, (u.y - wy) * 2) < 40)) continue;
    app.game.radial = null;
    tapped = app.touchTapAt({ x: 200 + dx, y: 200 + dy });
    if (tapped === "order" && !app.game.radial) {
      tappedPoint = { x: 200 + dx, y: 200 + dy }; break;
    }
    tapped = null;
  }
  ok(tapped === "order" && u0.order && u0.order.t === "move" && !u0.order.run,
    "1.0.6 touch: toque no chão move a seleção (andando)");
  document.getElementById("btnTouchRun").click();
  ok(app.game.touchRun === true &&
     document.getElementById("btnTouchRun").getAttribute("aria-pressed") === "true",
    "1.0.6 touch: botão Correr liga (aria-pressed)");
  app.touchTapAt(tappedPoint);
  ok(u0.order && u0.order.t === "move" && u0.order.run === true,
    "1.0.6 touch: com Correr ligado, toque no chão vai correndo");
  document.getElementById("btnTouchStop").click();
  document.getElementById("btnTouchChant").click();
  document.getElementById("btnTouchRelease").click();
  ok(app.game.sel.size === 0 && app.game.selPub === null,
    "1.0.6 touch: Soltar seleção limpa como clique no vazio");
  document.getElementById("btnTouchSelectAll").click();
  const mineTouch = app.viewUnits().filter(u => u.owner === "p1" && !u.dead);
  ok(app.game.sel.size === mineTouch.length && mineTouch.length > 1,
    "1.0.8 touch: Selecionar todas pega todas as unidades do jogador");
  app.applyLayout(360, 640);
  ok(app.isVerticalLayout() && app.toggleDebugger(true) === false &&
     !app.game.debugOpen &&
     document.getElementById("debugPanel").hidden === true,
    "1.0.8 vertical: depurador não abre (nem botão HUD/F2/opção)");
  document.getElementById("btnDebugger").click();
  ok(!app.game.debugOpen,
    "1.0.8 vertical: botão Depurador do HUD também não abre");
  app.applyLayout(1280, 720);
  ok(!app.isVerticalLayout(), "1.0.8: volta ao horizontal para o PC");
  // print Fase perdida: touch some no fim e em popup de menu
  app.applyLayout(360, 640);
  document.getElementById("overlay").hidden = true;
  app.syncTouchBarVisibility();
  ok(document.getElementById("touchBar").hidden === false,
    "1.0.8 touch: visível jogando no vertical, sem overlay");
  app.showOverlay("Fase perdida", "A torcida rival levou a fase.", null);
  ok(document.getElementById("overlay").hidden === false &&
     document.getElementById("touchBar").hidden === true &&
     document.getElementById("radialMenu").hidden === true,
    "1.0.8 fim de fase: touch some, nada cobre Voltar ao lobby");
  document.getElementById("overlay").hidden = true;
  app.game.pubPopup = 0; app.syncTouchBarVisibility();
  ok(document.getElementById("touchBar").hidden === true,
    "1.0.8 popup de menu: touch some também");
  app.game.pubPopup = null; app.syncTouchBarVisibility();
  ok(document.getElementById("touchBar").hidden === false,
    "1.0.8 fechou o popup: touch volta");
  app.applyLayout(1280, 720);
  app.setTouchRun(false);
}

/* ---------- 0.7.4: clique/toque curto vs segurar, inocente, prints ---------- */
{
  const appSrc = read("app.js"), cssSrc = read("style.css");
  ok(!appSrc.includes("caixa suspensa") &&
     appSrc.includes("setas anterior/seguinte"),
     "0.7.4 solo: texto sem caixa suspensa, seletor anterior/seguinte");
  ok(cssSrc.includes('body[data-layout="vertical"] #pubPopupBody .recruitGrid') &&
     cssSrc.includes("overflow-x:hidden") &&
     cssSrc.includes('body[data-layout="vertical"] .aboutBox{overflow:visible}'),
     "0.7.4 prints: popup do pub sem corte lateral e Sobre visível no vertical");
  ok(app.HOLD_MS === 400, "0.7.4: limiar único curto/segurar de 400 ms");
  const mineIds = app.viewUnits().filter(u => u.owner === "p1" && !u.dead)
    .map(u => u.id);
  const shopProp = app.game.map.props.find(p => p.t === "shop" && p.access);
  const pubProp = app.game.map.props.find(p => p.t === "pub" && p.access);
  const center = p => ({ x: (p.base[0] + p.base[2]) / 2 - app.game.cam.x,
                         y: (p.base[1] + p.base[3]) / 2 - app.game.cam.y });
  const hostUnits = () => app.host.game.units.filter(u => mineIds.includes(u.id));
  // toque/clique curto em loja comum: quebra e invade direto
  app.game.sel = new Set(mineIds); app.game.radial = null;
  app.orderAt(center(shopProp), false, true);
  ok(hostUnits().some(u => u.order && u.order.t === "loot") && !app.game.radial,
     "0.7.4 loja comum: toque curto quebra e invade direto, sem menu");
  // clique direito simples em loja comum: pendente; segurar abre menu
  hostUnits().forEach(u => { u.order = null; });
  app.game.sel = new Set(mineIds);
  app.orderAt(center(shopProp), false, false);
  ok(!!app.game.pendingRight && app.game.pendingRight.shop !== undefined &&
     !app.game.radial,
     "0.7.4 loja comum: clique simples aguarda soltar (segurar abre menu)");
  clearTimeout(app.game.pendingRight.timer); app.game.pendingRight = null;
  // pub: toque curto entra/domina; segurar abre radial de saque
  hostUnits().forEach(u => { u.order = null; });
  app.game.sel = new Set(mineIds);
  app.orderAt(center(pubProp), false, true);
  ok(hostUnits().some(u => u.order && (u.order.t === "pub" || u.order.t === "move")) &&
     !app.game.radial,
     "0.7.4 pub: toque curto entra/domina direto, sem menu");
  const pubHit = app.pubShopAt((pubProp.base[0] + pubProp.base[2]) / 2,
    (pubProp.base[1] + pubProp.base[3]) / 2);
  app.openPubRadial(pubHit.pub, mineIds, false, 200, 200);
  ok(app.game.radial && app.game.radial.kind === "pub",
     "0.7.4 pub: segurar abre menu de saque/quebrar");
  app.chooseRadial("loot");
  ok(hostUnits().some(u => u.order && u.order.t === "loot" && u.order.pub),
     "0.7.4 pub: menu saqueia o pub");
  // inocente nunca selecionável
  const innocent = app.viewUnits().find(u => u.owner === "innocent");
  ok(!!innocent && app.isSelectableUnit(innocent) === false,
     "0.7.4: inocente não é selecionável");
  const fakeInnocent = { id: 999999, owner: "p1", kind: "innocent", dead: false };
  ok(app.isSelectableUnit(fakeInnocent) === false,
     "0.7.4: nem inocente do próprio time entra na seleção");
  app.selectAllUnits();
  ok(![...app.game.sel].includes(innocent.id),
     "0.7.4: selecionar todas não inclui inocentes");
}

// loja de armas na interface: direito entra, painel compra, botão sai
{
  const wprop = app.game.map.props.find(p => p.t === "weapon");
  const hitW = app.pubShopAt((wprop.base[0] + wprop.base[2]) / 2,
    (wprop.base[1] + wprop.base[3]) / 2);
  ok(hitW.weapon === 0 && hitW.weaponAccess === true,
    "clique reconhece a loja de armas acessível de Small Brawl");
  const hg = app.host.game;
  const rat = hg.units.find(u => u.owner === "p1" && u.kind === "rat");
  const biker = hg.units.find(u => u.owner === "p1" && u.kind === "biker");
  [rat, biker].forEach((u, i) => {
    u.x = wprop.door[0] + (i - 0.5) * 18; u.y = wprop.door[1] + 16;
    u.path = []; u.order = null;
  });
  hg.players.find(p => p.id === "p1").cash = 1000;
  app.game.sel = new Set([rat.id, biker.id]);
  app.game.cam.x = Math.max(0, (wprop.base[0] + wprop.base[2]) / 2 - 480);
  app.game.cam.y = Math.max(0, (wprop.base[1] + wprop.base[3]) / 2 - 270);
  drawCalls.length = 0;
  app.draw();
  ok(drawCalls.some(c => c.k === "fillText" && String(c.args[0]).includes("🔫")),
    "marcador 🔫 na porta da loja de armas");
  document.getElementById("cv").dispatch("mousedown", {
    button: 2,
    clientX: (wprop.base[0] + wprop.base[2]) / 2 - app.game.cam.x,
    clientY: (wprop.base[1] + wprop.base[3]) / 2 - app.game.cam.y,
  });
  ok(app.game.selWeapon === 0, "direito na loja de armas abre o painel dela");
  document.getElementById("cv").dispatch("mouseup", {
    button: 2,
    clientX: (wprop.base[0] + wprop.base[2]) / 2 - app.game.cam.x,
    clientY: (wprop.base[1] + wprop.base[3]) / 2 - app.game.cam.y,
  });
  for (let i = 0; i < 160 && rat.insideWeapon === null; i++) {
    ts += 50; const cb = rafCb; rafCb = null; cb(ts);
  }
  ok(rat.insideWeapon === 0 && biker.insideWeapon === 0,
    "direito mandou entrar: desapareceram dentro da loja de armas");
  ok(app.viewUnits().find(u => u.id === rat.id).insideWeapon === 0,
    "viewUnits expõe insideWeapon (não renderiza quem está dentro)");
  // esquerdo na loja de armas abre o popup central igual ao do pub
  document.getElementById("cv").dispatch("mousedown", {
    button: 0,
    clientX: (wprop.base[0] + wprop.base[2]) / 2 - app.game.cam.x,
    clientY: (wprop.base[1] + wprop.base[3]) / 2 - app.game.cam.y,
    shiftKey: false, preventDefault() {},
  });
  document.getElementById("cv").dispatch("mouseup", {
    button: 0,
    clientX: (wprop.base[0] + wprop.base[2]) / 2 - app.game.cam.x,
    clientY: (wprop.base[1] + wprop.base[3]) / 2 - app.game.cam.y,
    shiftKey: false, preventDefault() {},
  });
  ok(app.game.weaponPopup === 0 &&
     document.getElementById("weaponPopup").hidden === false,
    "esquerdo na loja de armas abre popup central");
  const box = document.getElementById("weaponPopupBody");
  ok(box.innerHTML.includes("LOJA DE ARMAS") &&
     box.innerHTML.includes("Faca nv1 €25") && box.innerHTML.includes("portrait-rat.png") &&
     box.innerHTML.includes("Corrente nv1 €50") &&
     box.innerHTML.includes("Sair da loja"),
    "popup lista quem está dentro com Comprar por tipo e Sair da loja");
  const buyBtn = box.querySelectorAll("[data-buy-weapon]")
    .find(b => Number(b.dataset.buyWeapon) === rat.id);
  ok(!!buyBtn && typeof buyBtn.onclick === "function",
    "botão Comprar da faca existe e é clicável");
  for (let i = 0; i < 8; i++) { ts += 50; const cb = rafCb; rafCb = null; cb(ts); }
  ok(box.querySelectorAll("[data-buy-weapon]")
      .find(b => Number(b.dataset.buyWeapon) === rat.id) === buyBtn,
    "botões do popup de armas estáveis entre snapshots");
  buyBtn.click();
  for (let i = 0; i < 10; i++) { ts += 50; const cb = rafCb; rafCb = null; cb(ts); }
  ok(rat.weapon === 1 && hg.players.find(p => p.id === "p1").cash === 975,
    "comprar pelo painel: faca nível 1, €25 debitados");
  ok(app.viewUnits().find(u => u.id === rat.id).weapon === 1,
    "snapshot/viewUnits expõe nível da arma para os pips");
  const leaveBtn = box.querySelector("[data-leave-weapon]");
  ok(!!leaveBtn, "botão Sair da loja existe no painel");
  leaveBtn.click();
  for (let i = 0; i < 10; i++) { ts += 50; const cb = rafCb; rafCb = null; cb(ts); }
  ok(rat.insideWeapon === null && biker.insideWeapon === null,
    "Sair da loja devolve todo mundo para fora");
}

// Voltar ao lobby durante a partida (barra inferior), sem reload
const playersBefore = app.host.players.map(p => [p.id, p.shirt, p.emblem]);
document.getElementById("btnBackGame").click();
ok(document.getElementById("lobby").hidden === false &&
   document.getElementById("game").hidden === true && !app.game.on,
  "Voltar ao lobby no solo: lobby visível, jogo escondido, sem reload");
ok(app.menuPanel === "briga" &&
   menuSections.find(x => x.dataset.menuSection === "briga").hidden === false,
  "Voltar ao lobby cai no painel Briga MP");
ok(app.host.game === null && app.host.canStart() &&
   JSON.stringify(app.host.players.map(p => [p.id, p.shirt, p.emblem])) ===
     JSON.stringify(playersBefore),
  "sala preservada após voltar (jogadores/CPU prontos para reiniciar)");
document.getElementById("btnStart").click();
ok(app.game.on && app.host.game, "dá para começar outra partida depois de voltar");
// mesmo botão no overlay de fim de partida
document.getElementById("overlay").hidden = false;
document.getElementById("btnBack").click();
ok(document.getElementById("lobby").hidden === false &&
   document.getElementById("game").hidden === true &&
   document.getElementById("overlay").hidden === true,
  "Voltar ao lobby do overlay também funciona sem reload");
// torre de tijolos na interface: mapa com pilhas, hover e postura
app.host.setConfig({ mapId: "mp1" });
document.getElementById("btnStart").click();
ok(app.game.on && app.game.map.id === "mp1" && app.game.map.bricks.length === 9,
  "MultiMayhem tem 9 pilhas de tijolos na interface");
const brick0 = app.game.map.bricks[0];
ok(app.brickAt(brick0.x, brick0.y) === 0, "clique na pilha/área reconhece a torre");
app.game.cam.x = Math.max(0, brick0.x - 480);
app.game.cam.y = Math.max(0, brick0.y - 270);
app.game.hoverBrick = 0;
drawCalls.length = 0;
app.draw();
ok(drawCalls.some(c => c.k === "ellipse" && c.args[2] === 48 && c.args[3] === 24),
  "hover mostra a área de limite da torre/pilha (coleta da pedra)");
const myIds = app.host.game.units.filter(u => u.owner === "p1").slice(0, 2).map(u => u.id);
app.host.game.units.filter(u => myIds.includes(u.id)).forEach((u, i) => {
  u.x = brick0.x + 40 + i * 14; u.y = brick0.y + 12; u.path = []; u.order = null;
});
app.sendCommand({ t: "turret", units: myIds, brick: 0, run: true });
for (let i = 0; i < 160; i++) { ts += 50; const cb = rafCb; rafCb = null; cb(ts); }
ok(app.viewUnits().filter(u => myIds.includes(u.id))
    .every(u => u.turret === 0 && u.state === "turret"),
  "viewUnits expõe postura de torre para marcador/render");
ok(Array.isArray(app.viewProjectiles()), "viewProjectiles expõe tijolos em voo");
ok(app.viewUnits().filter(u => myIds.includes(u.id)).every(u => u.bricks === 1),
  "viewUnits expõe pedra na mão (ícone sobre a cabeça)");
// prédio genérico acessível: clique reconhece e radial abre com pedra
const buildingProp = app.game.map.props.find(p => p.t === "building" && p.access);
ok(!!buildingProp, "mapa tem prédio/casa genérico saqueável");
const bHit = app.pubShopAt((buildingProp.base[0] + buildingProp.base[2]) / 2,
  (buildingProp.base[1] + buildingProp.base[3]) / 2);
ok(bHit.shop !== null && bHit.shopAccess === true &&
   app.host.game.shops[bHit.shop].kind === buildingProp.kind,
  "clique em prédio genérico resolve o índice de saque certo");
const bState = app.brickRadialState(bHit.shop, myIds, false);
ok(bState.enabled === true, "radial do prédio: pedra habilitada com pedra na mão");
app.host.game.units.filter(u => myIds.includes(u.id)).forEach(u => {
  u.bricks = 0; u.turret = null; u.order = null; u.x += 600; u.y += 300; });
for (let i = 0; i < 10; i++) { ts += 50; const cb = rafCb; rafCb = null; cb(ts); }
ok(app.brickRadialState(bHit.shop, myIds, false).enabled === false,
  "radial do prédio: pedra desabilitada sem pedra na mão");
// colisão + acesso na interface: overlay C e loja sem acesso não clicável
const noAccess = app.game.map.props.find(p => p.t === "shop" && p.access === false);
ok(!!noAccess, "MultiMayhem tem loja sem acesso marcada nos dados");
const hit = app.pubShopAt((noAccess.base[0] + noAccess.base[2]) / 2,
  (noAccess.base[1] + noAccess.base[3]) / 2);
ok(hit.shop !== null && hit.shopAccess === false,
  "clique na fachada sobreposta reconhece loja sem acesso");
ok(app.game.showCollision === false, "overlay de colisão desligado por padrão");
app.game.cam.x = Math.max(0, noAccess.base[0] - 400);
app.game.cam.y = Math.max(0, noAccess.base[1] - 240);
app.game.showCollision = true;
drawCalls.length = 0;
app.draw();
ok(drawCalls.filter(c => c.k === "fillRect" &&
    String(c.fillStyle).includes("255,40,40")).length > 100,
  "overlay C desenha células de colisão translúcidas");
ok(drawCalls.some(c => c.k === "fillText" &&
    String(c.args[0]).includes("sem acesso")),
  "overlay C marca loja sem acesso");
app.game.showCollision = false;
document.getElementById("btnBackGame").click();
ok(!app.game.on && document.getElementById("lobby").hidden === false,
  "volta ao lobby também depois da partida com torre");

// depurador F2: paleta, linha de colisão, prévia, Esc, apagar, persistência
document.getElementById("btnStart").click(); // mp1 (mapa atual da sala)
ok(app.game.on && app.game.map.id === "mp1", "partida para testar o depurador");
const keydown = ev => (windowListeners.keydown || [])
  .forEach(fn => fn({ preventDefault() {}, ...ev }));
const cvEl = document.getElementById("cv");
const mouse = (button, x, y) => cvEl.dispatch("mousedown",
  { button, clientX: x, clientY: y, ctrlKey: false, shiftKey: false });
ok(document.getElementById("debugPanel").hidden !== false || !app.game.debugOpen,
  "depurador fechado por padrão");
keydown({ key: "F2" });
ok(app.game.debugOpen && document.getElementById("debugPanel").hidden === false,
  "F2 abre o depurador com a paleta ao lado do canvas");
const blockBtn = debugToolButtons.find(b => b.dataset.debugTool === "block");
blockBtn.click();
ok(app.game.debugTool === "block" && blockBtn.getAttribute("aria-pressed") === "true",
  "ferramenta Colisões ativa e marcada (aria-pressed)");
// desenha uma linha com cliques: prévia mostra os quadrados vermelhos
app.game.cam.x = 1000; app.game.cam.y = 500;
app.game.mouse = { x: 300, y: 200, in: true };
mouse(0, 100, 100);
mouse(0, 300, 100);
ok(app.game.debugDraft && app.game.debugDraft.points.length === 2,
  "cliques marcam os pontos da linha");
drawCalls.length = 0;
app.draw();
ok(drawCalls.some(c => c.k === "fillRect" &&
    String(c.fillStyle).includes("255,30,30")),
  "prévia mostra os quadrados vermelhos que a linha vai bloquear");
keydown({ key: "Enter" });
ok(!app.game.debugDraft && app.game.debugLines.length === 1 &&
   app.game.debugLines[0].mode === "block",
  "Enter termina a linha e aplica a colisão");
const lineCells = app.game.debugWalk[60][60]; // célula da linha (1200,600)
ok(app.host.game.debugLines.length === 1 &&
   !app.host.game.nav.walkableAt(1200, 600) && lineCells === "0",
  "linha vale na simulação do anfitrião (quadrado vermelho bloqueia)");
ok(JSON.parse(storageData.hooligans_mp_debug_lines_v1).maps.mp1.length === 1,
  "linha salva por mapa no localStorage");
// Esc cancela rascunho sem aplicar
mouse(0, 120, 140);
ok(!!app.game.debugDraft, "nova linha em rascunho");
keydown({ key: "Escape" });
ok(!app.game.debugDraft && app.game.debugLines.length === 1,
  "Esc cancela a linha sem aplicar");
// direito tira o último ponto
mouse(0, 120, 140); mouse(0, 220, 140);
mouse(2, 220, 140);
ok(app.game.debugDraft && app.game.debugDraft.points.length === 1,
  "botão direito remove o último ponto");
keydown({ key: "Escape" });
// apagar linhas clicando nela + desfazer
debugToolButtons.find(b => b.dataset.debugTool === "erase").click();
mouse(0, 200, 100); // em cima da linha desenhada (mundo 1200,600)
ok(app.game.debugLines.length === 0 && app.host.game.nav.walkableAt(1200, 600) ===
   (app.game.map.walk[60][60] === "1"),
  "Apagar linhas: clique na linha apaga ela inteira e libera a máscara");
keydown({ key: "z", ctrlKey: true });
ok(app.game.debugLines.length === 1, "Ctrl+Z desfaz o apagar");
// exportar/importar JSON pela caixa do painel
document.getElementById("btnDebugExport").click();
const exportedJson = JSON.parse(document.getElementById("debugJson").value);
ok(exportedJson.version === 1 && exportedJson.maps.mp1.length === 1,
  "exportar JSON preenche a caixa com as linhas por mapa");
document.getElementById("debugJson").value = JSON.stringify(
  { version: 1, maps: { mp1: [] } });
document.getElementById("btnDebugImport").click();
ok(app.game.debugLines.length === 0, "importar JSON aplica as linhas importadas");
keydown({ key: "z", ctrlKey: true });
ok(app.game.debugLines.length === 1, "desfazer também vale após importar");
// camadas ligam/desligam
const shopsLayer = debugLayerButtons.find(b => b.dataset.debugLayer === "shops");
shopsLayer.click();
ok(app.game.debugLayers.shops === false &&
   shopsLayer.getAttribute("aria-pressed") === "false",
  "camada Lojas alterna no depurador");
shopsLayer.click();
// solo pausa com o depurador aberto
const tickPaused = app.host.game.tick;
for (let i = 0; i < 20; i++) { ts += 50; const cb = rafCb; rafCb = null; cb(ts); }
ok(app.host.game.tick === tickPaused,
  "solo: simulação pausa com o depurador aberto");
keydown({ key: "F2" });
ok(!app.game.debugOpen && document.getElementById("debugPanel").hidden === true,
  "F2 fecha o depurador");
for (let i = 0; i < 20; i++) { ts += 50; const cb = rafCb; rafCb = null; cb(ts); }
ok(app.host.game.tick > tickPaused, "fechar o depurador retoma a simulação");
// voltar ao lobby e reiniciar preserva as linhas do mapa
document.getElementById("btnBackGame").click();
document.getElementById("btnStart").click();
ok(app.game.on && app.game.debugLines.length === 1 &&
   app.host.game.debugLines.length === 1,
  "voltar ao lobby e reiniciar preserva as linhas do mapa");
document.getElementById("btnBackGame").click();

// Opções reais de entrada: overlay de colisão + depurador abertos ao entrar
document.getElementById("optCollision").checked = true;
document.getElementById("optCollision").dispatch("change");
document.getElementById("optDebugger").checked = true;
document.getElementById("optDebugger").dispatch("change");
ok(JSON.parse(storageData.hooligans_mp_options_v1).collision === true &&
   JSON.parse(storageData.hooligans_mp_options_v1).debugger === true,
  "opções de colisão/depurador persistem");
document.getElementById("btnStart").click();
ok(app.game.on && app.game.showCollision === true && app.game.debugOpen === true &&
   document.getElementById("debugPanel").hidden === false,
  "entrar na partida aplica overlay de colisão e depurador das Opções");
keydown({ key: "F2" });
document.getElementById("btnBackGame").click();
document.getElementById("optCollision").checked = false;
document.getElementById("optCollision").dispatch("change");
document.getElementById("optDebugger").checked = false;
document.getElementById("optDebugger").dispatch("change");


/* ---------- HUD + radial da loja + atalho + seletor LAN/Internet ---------- */
{
  // caixa de seleção LAN/Web persiste e explica o relay de reserva
  const netSel = document.getElementById("netModeSelect");
  netSel.value = "internet";
  netSel.onchange({ target: netSel });
  ok(app.menuOptions.netMode === "internet" &&
     JSON.parse(storageData.hooligans_mp_options_v1).netMode === "internet" &&
     netSel.value === "internet" &&
     /Web: aparelhos em redes diferentes/.test(document.getElementById("netModeStatus").textContent) &&
     /relay público só se não abrir/.test(
       document.getElementById("netModeHint").textContent) &&
     document.getElementById("netModeHint").textContent.length < 140,
    "0.7.1: caixa de seleção Web persiste com aviso curto do relay");
  netSel.value = "lan";
  netSel.onchange({ target: netSel });
  ok(app.menuOptions.netMode === "lan" && netSel.value === "lan" &&
     /mesmo Wi-Fi/.test(document.getElementById("netModeStatus").textContent),
    "0.7.1: caixa de seleção volta para LAN (mesmo Wi-Fi)");

  document.getElementById("btnStart").click(); // mp1
  ok(app.game.on && app.game.map.id === "mp1", "partida para testar o HUD");
  const mine = app.host.game.units.filter(u => u.owner === "p1");
  app.game.sel = new Set(mine.map(u => u.id));
  app.host.game.players[0].frags = 3;
  app.pushSnap(app.host.tick(0.05));
  app.updateHud(app.game.snap);
  ok(/€/.test(document.getElementById("cashBox").textContent) &&
     document.getElementById("fragsValue").textContent === "0003" &&
     document.getElementById("unitsValue").textContent === "0006",
    "HUD mostra dinheiro, FRAGS e #UNITS em LED verde");
  ok(document.getElementById("leaderPortraits").children.length === 1 &&
     document.getElementById("unitPortraits").children.length === 6,
    "HUD mostra retrato do líder e retratos das selecionadas");
  ok(document.getElementById("minimap").width === 176 &&
     document.getElementById("bottomBar").hidden === false,
    "minimapa do HUD presente com a barra inferior visível");
  // retrato do líder seleciona líder+grupo
  app.game.sel = new Set([mine[1].id]);
  document.getElementById("leaderPortraits").children[0].click();
  ok(app.game.sel.size === 6,
    "clique no retrato do líder seleciona líder+grupo");
  // Ctrl+clique num retrato tira da seleção
  app.updateHud(app.host.tick(0.05));
  const portraitBtn = document.getElementById("unitPortraits").children[0];
  portraitBtn.onclick({ ctrlKey: true, metaKey: false });
  ok(app.game.sel.size === 5, "Ctrl+clique no retrato tira da seleção");
  // minimapa: esquerdo centraliza, direito manda mover
  const mini = document.getElementById("minimap");
  mini.dispatch("mousedown", { button: 0, clientX: 480, clientY: 270,
    ctrlKey: false, preventDefault() {} });
  const camAfterMini = { ...app.game.cam };
  ok(camAfterMini.x > 0 && camAfterMini.y >= 0,
    "clique esquerdo no minimapa centraliza a câmera");
  app.game.sel = new Set(mine.map(u => u.id));
  mini.dispatch("mousedown", { button: 2, clientX: 20, clientY: 20,
    ctrlKey: false, preventDefault() {} });
  ok(mine.some(u => u.order && u.order.t === "move"),
    "clique direito no minimapa manda a seleção mover");
  // menu do pub próprio: popup central ao clicar, recrutar dentro,
  // fechar por ×/Esc; pub neutro fica só no infobox, sem popup
  const pub = app.game.map.props.find(p2 => p2.t === "pub" && p2.access);
  const pubIdx = app.game.map.props.filter(p2 => p2.t === "pub").indexOf(pub);
  app.host.game.pubs[pubIdx].owner = "p1";
  app.host.game.players[0].cash = 1000;
  mine.forEach((u, i) => { u.x = pub.door[0] + i * 10 - 20;
    u.y = pub.door[1] + 8; u.path = []; u.order = null; });
  const clickPub = () => {
    app.game.cam.x = (pub.base[0] + pub.base[2]) / 2 - 480;
    app.game.cam.y = (pub.base[1] + pub.base[3]) / 2 - 270;
    const cvEl = document.getElementById("cv");
    cvEl.dispatch("mousedown", { button: 0, clientX: 480, clientY: 270,
      shiftKey: false, preventDefault() {} });
    cvEl.dispatch("mouseup", { button: 0, clientX: 480, clientY: 270,
      shiftKey: false, preventDefault() {} });
  };
  app.pushSnap(app.host.tick(0.05));
  clickPub();
  const popupEl = document.getElementById("pubPopup");
  const popupBody = document.getElementById("pubPopupBody");
  ok(app.game.pubPopup === pubIdx && popupEl.hidden === false &&
     popupBody.innerHTML.includes("PUB") &&
     popupBody.innerHTML.includes("SELECIONAR TODOS") &&
     popupBody.innerHTML.includes("€300/min") &&
     popupBody.innerHTML.includes("data-recruit") &&
     popupBody.innerHTML.includes("caixa") && popupBody.innerHTML.includes("portrait-leader.png") &&
     !popupBody.innerHTML.includes("GOODS") &&
     !document.getElementById("recruitBox").innerHTML.includes("data-recruit"),
    "esquerdo no pub próprio abre popup central com renda/caixa/SELECIONAR TODOS/recrutar");
  ok(indexHtml.includes('id="pubPopup"') &&
     indexHtml.includes('id="btnPubPopupClose"') &&
     indexHtml.includes('id="btnPubPopupClose2"') &&
     styleCss.includes("#pubPopup,#weaponPopup{position:absolute;inset:0") &&
     styleCss.includes("place-items:center"),
    "popup do pub centralizado sobre o mapa com × e botão Fechar");
  ok(popupBody.innerHTML.includes("Dentro (0/12)") &&
     popupBody.innerHTML.includes("data-enter-pub") &&
     popupBody.innerHTML.includes("data-leave-pub") &&
     popupBody.innerHTML.includes("data-beer-slider") &&
     popupBody.innerHTML.includes("Pagar rodada") &&
     popupBody.innerHTML.includes("palpite"),
    "popup do pub lista quem está dentro, entrar/sair e rodada com slider");
  app.game.sel = new Set(mine.map(u => u.id));
  app.pushSnap(app.host.tick(0.05));
  popupBody.querySelector("[data-enter-pub]").click();
  for (let i = 0; i < 20; i++) app.pushSnap(app.host.tick(0.05));
  ok(mine.every(u => u.insidePub === pubIdx),
    "Entrar com a seleção manda o grupo para dentro do pub");
  const cashRound = app.host.game.players[0].cash;
  popupBody.querySelector("[data-give-beer]").click();
  app.pushSnap(app.host.tick(0.05));
  ok(Math.abs(app.host.game.players[0].cash - (cashRound - 50)) < 1 &&
     app.host.game.pubs[pubIdx].supporterBeer === 50 &&
     mine.every(u => (u.beer || 0) > 0),
    "Pagar rodada padrão €50 debita, acumula SupporterBeer e embriaga quem está dentro");
  popupBody.querySelector("[data-leave-pub]").click();
  app.pushSnap(app.host.tick(0.05));
  ok(mine.every(u => u.insidePub === null),
    "Sair do pub traz o grupo de volta à porta");
  mine[0].beer = 1;
  app.pushSnap(app.host.tick(0.05));
  app.game.cam.x = Math.max(0, mine[0].x - 480);
  app.game.cam.y = Math.max(0, mine[0].y - 270);
  drawCalls.length = 0;
  app.draw();
  ok(drawCalls.some(c => c.k === "drawImage" && c.args[0] &&
       /drunk-[369]\.png/.test(String(c.args[0]._src || c.args[0].src || "")) &&
       c.args[3] === 15),
    "Beer alto mostra fumacinha DRUNK original em 3 frames, ícone de 15px");
  mine[0].beer = 0;
  // recrutar dentro do popup debita e atualiza ao vivo, sem fechar
  const cashBefore = app.host.game.players[0].cash;
  const unitsBefore = app.host.game.units.filter(u => u.owner === "p1").length;
  popupBody.querySelectorAll("[data-recruit]")
    .find(b => b.dataset.recruit === "rat").click();
  app.pushSnap(app.host.tick(0.05));
  ok(app.host.game.players[0].cash <= cashBefore - 195 &&
     app.host.game.players[0].cash >= cashBefore - 200 &&
     app.host.game.units.filter(u => u.owner === "p1").length === unitsBefore + 1 &&
     app.game.pubPopup === pubIdx && popupEl.hidden === false &&
     Number(popupBody.dataset.cash) === Math.floor(app.host.game.players[0].cash),
    "recrutar no popup cria a unidade, debita €200 e atualiza o caixa ao vivo");
  // regressão botões mortos: snapshots chegando não trocam os botões
  // entre mousedown e mouseup (DOM estável, só textos atualizam)
  const ratBtn = popupBody.querySelectorAll("[data-recruit]")
    .find(b => b.dataset.recruit === "rat");
  for (let i = 0; i < 5; i++) app.pushSnap(app.host.tick(0.05));
  ok(popupBody.querySelectorAll("[data-recruit]")
       .find(b => b.dataset.recruit === "rat") === ratBtn,
    "botões do popup são os mesmos elementos entre snapshots (clique completa)");
  const cashCool = app.host.game.players[0].cash;
  ratBtn.click(); // dentro do intervalo de recrutamento: recusa com aviso
  ok(app.host.game.players[0].cash === cashCool &&
     String(popupBody._pubFeedback || "").includes("Não deu para recrutar"),
    "recrutar recusado mostra o motivo no popup, sem debitar");
  popupBody.querySelector("[data-select-all-pub]").click();
  ok(app.game.sel.size >= 6, "SELECIONAR TODOS do popup seleciona quem está na porta");
  document.getElementById("btnPubPopupClose").click();
  ok(app.game.pubPopup === null && popupEl.hidden === true,
    "botão × fecha o popup e volta ao jogo");
  app.renderRecruit(app.host.tick(0.05));
  document.getElementById("recruitBox")
    .querySelector("[data-open-pub]").click();
  ok(app.game.pubPopup === pubIdx && popupEl.hidden === false,
    "atalho no infobox reabre o menu do pub próprio");
  keydown({ key: "Escape", preventDefault() {} });
  ok(app.game.pubPopup === null && popupEl.hidden === true,
    "Esc fecha o popup do pub");
  // pub neutro: informação no infobox, nenhum popup de recrutamento
  app.host.game.pubs[pubIdx].owner = null;
  app.pushSnap(app.host.tick(0.05));
  clickPub();
  ok(app.game.pubPopup === null && popupEl.hidden === true &&
     document.getElementById("recruitBox").innerHTML.includes("Pub livre") &&
     !document.getElementById("recruitBox").innerHTML.includes("data-recruit"),
    "pub neutro clicado fica no infobox, sem popup nem recrutamento");
  // perder o pub com o popup aberto fecha avisando
  app.host.game.pubs[pubIdx].owner = "p1";
  app.pushSnap(app.host.tick(0.05));
  clickPub();
  app.host.game.pubs[pubIdx].owner = "p2";
  app.pushSnap(app.host.tick(0.05));
  ok(app.game.pubPopup === null && popupEl.hidden === true,
    "pub perdido com popup aberto fecha o menu");
  app.host.game.pubs[pubIdx].owner = "p1";
  app.game.sel = new Set(mine.map(u => u.id));
  // Espaço recolhe/mostra a barra inferior
  keydown({ key: " " });
  ok(app.game.hudCollapsed && document.getElementById("bottomBar").hidden === true,
    "Espaço recolhe a barra inferior do HUD");
  keydown({ key: " " });
  ok(!app.game.hudCollapsed && document.getElementById("bottomBar").hidden === false,
    "Espaço mostra a barra inferior de novo");
  // atalho do depurador sem clicar: Ctrl+Shift+D abre e fecha
  ok(!app.game.debugOpen, "depurador fechado antes do atalho");
  keydown({ key: "D", ctrlKey: true, shiftKey: true });
  ok(app.game.debugOpen && document.getElementById("debugPanel").hidden === false,
    "Ctrl+Shift+D abre o depurador sem clicar em botões");
  keydown({ key: "D", ctrlKey: true, shiftKey: true });
  ok(!app.game.debugOpen, "Ctrl+Shift+D fecha o depurador");
  // botão visível do depurador no HUD (pedido do Diego: editar jogando)
  ok(indexHtml.includes('id="btnDebugger"') &&
     indexHtml.includes("🛠 Depurador"),
    "HUD tem botão visível do depurador junto de Parar/SFX/Voltar");
  document.getElementById("btnDebugger").click();
  ok(app.game.debugOpen &&
     document.getElementById("debugPanel").hidden === false &&
     document.getElementById("btnDebugger").getAttribute("aria-pressed") === "true" &&
     document.getElementById("btnDebugger").textContent.includes("aberto"),
    "botão Depurador abre a paleta e marca estado ativo");
  document.getElementById("btnDebugger").click();
  ok(!app.game.debugOpen &&
     document.getElementById("debugPanel").hidden === true &&
     document.getElementById("btnDebugger").getAttribute("aria-pressed") === "false",
    "botão Depurador fecha a paleta e desmarca o estado");
  // tela inteira: página em 100dvh sem rolagem, HUD sempre na janela
  ok(styleCss.includes("main{height:100dvh") &&
     styleCss.includes("body{overflow:hidden}") &&
     styleCss.includes("#game{position:relative;flex:1;min-height:0") &&
     styleCss.includes("height:clamp(154px,21dvh,190px)") &&
     styleCss.includes("#game .help{display:none}") &&
     styleCss.includes(".shieldWrap{") &&
     !styleCss.includes("min-height:620px"),
    "CSS fullscreen: 100dvh, sem rolagem da página, HUD fixo e escudo flexível");
  // resize mantém centro da câmera/seleção e escala o backing pelo DPR.
  // Palco = janela − padding − placar − botão HUD − barra inferior.
  app.game.sel = new Set(mine.map(u => u.id));
  app.game.cam.x = 500; app.game.cam.y = 300;
  const centerBefore = { x: app.game.cam.x + app.view.W / 2,
                         y: app.game.cam.y + app.view.H / 2 };
  const v1080 = app.resizeCanvas(1900, 798, 2); // janela 1920×1080
  ok(v1080.width === 1900 && v1080.height === 798 &&
     v1080.backingWidth === 3800 && v1080.backingHeight === 1596 &&
     Math.abs(app.game.cam.x + app.view.W / 2 - centerBefore.x) < 1 &&
     Math.abs(app.game.cam.y + app.view.H / 2 - centerBefore.y) < 1 &&
     app.game.sel.size === 6,
    "1920×1080: vista preenche o palco, DPR 2 no backing, câmera/seleção mantidas");
  const cvRect = document.getElementById("cv").getBoundingClientRect;
  document.getElementById("cv").getBoundingClientRect =
    () => ({ left: 10, top: 20, width: 1900, height: 798 });
  const pos1080 = app.canvasPos({ clientX: 960, clientY: 419 });
  ok(Math.abs(pos1080.x - 950) < 1 && Math.abs(pos1080.y - 399) < 1,
    "clique no centro da tela 1920×1080 cai no centro da vista");
  document.getElementById("cv").getBoundingClientRect = cvRect;
  const v768 = app.resizeCanvas(1346, 522, 1); // janela 1366×768
  ok(v768.width === 1346 && v768.height === 522 &&
     v768.backingWidth === 1346 && app.game.sel.size === 6,
    "1366×768: vista acompanha a janela menor sem perder a seleção");
  const vMobile = app.resizeCanvas(378, 440, 2); // celular 390×844
  ok(vMobile.width === 378 && vMobile.height === 440 &&
     vMobile.backingWidth === 756 && app.game.cam.x >= 0,
    "mobile: vista estreita com DPR, câmera presa ao mapa");
  // dois modelos de layout: vertical 9:16 e horizontal, troca automática
  app.menuOptions.layout = "auto";
  ok(app.applyLayout(390, 844) === "vertical" &&
     document.body.dataset.layout === "vertical" &&
     app.applyLayout(412, 915) === "vertical",
    "smartphone 9:16 em pé (390×844 e 412×915) usa layout vertical");
  ok(app.applyLayout(1920, 1080) === "horizontal" &&
     app.applyLayout(1366, 768) === "horizontal" &&
     document.body.dataset.layout === "horizontal",
    "desktop/paisagem usa layout horizontal");
  const v915 = app.resizeCanvas(400, 540, 2); // palco 412×915 menos HUD
  ok(v915.width === 400 && v915.height === 540,
    "412×915: vista vertical preenche o palco acima do HUD");
  app.menuOptions.layout = "vertical";
  ok(app.applyLayout(1920, 1080) === "vertical",
    "Opções força layout vertical mesmo em tela larga");
  app.menuOptions.layout = "horizontal";
  ok(app.applyLayout(390, 844) === "horizontal",
    "Opções força layout horizontal mesmo no smartphone em pé");
  const optLayoutEl = document.getElementById("optLayout");
  optLayoutEl.value = "vertical";
  optLayoutEl.dispatch("change", {});
  ok(app.menuOptions.layout === "vertical" &&
     JSON.parse(storageData["hooligans_mp_options_v1"]).layout === "vertical",
    "seletor de layout em Opções persiste a escolha");
  app.menuOptions.layout = "auto"; app.applyLayout(1280, 720);
  ok(styleCss.includes('body[data-layout="vertical"] #bottomBar.hudBar') &&
     styleCss.includes('body[data-layout="vertical"] .hudButtons button{min-height:42px') &&
     styleCss.includes('body[data-layout="vertical"] #debugPanel{width:100%;max-height:44%') &&
     indexHtml.includes('id="optLayout"'),
    "CSS vertical 9:16: HUD compacto, toque ≥40px, depurador cabe");
  // popup vertical (390×844/412×915): tela cheia sem margem, × grande
  // fixo no canto superior direito, fontes/alvos maiores, corpo rolando
  ok(app.applyLayout(390, 844) === "vertical" &&
     app.applyLayout(412, 915) === "vertical" &&
     styleCss.includes('body[data-layout="vertical"] #pubPopup,body[data-layout="vertical"] #weaponPopup{\n  position:fixed;inset:0;padding:0') &&
     styleCss.includes('body[data-layout="vertical"] .pubPopupCard{width:100vw;height:100dvh;max-height:100dvh') &&
     styleCss.includes('body[data-layout="vertical"] #btnPubPopupClose,body[data-layout="vertical"] #btnWeaponPopupClose{\n  width:56px;height:56px;margin-left:auto;font-size:34px}') &&
     styleCss.includes('flex:1;padding:16px 14px;font-size:16px') &&
     styleCss.includes('min-height:52px;padding:10px 14px;font-size:16px') &&
     styleCss.includes('body[data-layout="vertical"] #btnPubPopupClose2,body[data-layout="vertical"] #btnWeaponPopupClose2{\n  min-height:52px'),
    "popup vertical ocupa a tela inteira, × 56px no topo direito, alvos ≥52px");
  ok(app.applyLayout(1920, 1080) === "horizontal" &&
     app.applyLayout(1366, 768) === "horizontal" &&
     styleCss.includes("width:min(620px,100%)") &&
     styleCss.includes("#pubPopup,#weaponPopup{position:absolute;inset:0") &&
     styleCss.includes("#pubPopupBody .pubVisual{display:none}") &&
     styleCss.includes("#pubPopupBody,#weaponPopupBody{overflow:hidden}") &&
     styleCss.includes("#pubPopupBody .recruitGrid{display:grid;grid-template-columns:repeat(4,1fr)"),
    "popup horizontal inteiro sem corte em 1920×1080/1366×768, sem imagem lateral");
  // layouts sem rolagem: painéis do menu encaixam em 16:9 e no vertical
  // 9:16; mapa/camisa/emblema viram caixas suspensas sobre o painel
  ok(styleCss.includes(".panelScroll{overflow:hidden;padding:24px 52px 62px;") &&
     !/\.panelScroll\{[^}]*overflow:auto/.test(styleCss) &&
     styleCss.includes(".brigaGrid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr)") &&
     styleCss.includes(".torcidaGrid{display:grid") &&
     styleCss.includes(".arrowHiddenSelect{display:none!important}") &&
     styleCss.includes(".optionsGrid{display:grid") &&
     indexHtml.includes('id="mapPick"') && indexHtml.includes('id="shirtPick"') &&
     indexHtml.includes('id="emblemPick"') &&
     styleCss.includes("#storyPickImg{height:64px") &&
     styleCss.includes(".inviteActions .inviteBig{flex:1;min-height:54px") &&
     styleCss.includes(".codeDetails textarea{width:100%;height:44px") &&
     styleCss.includes("#startRow{flex:none;margin-top:auto") &&
     styleCss.includes("#btnStart{min-height:48px") &&
     styleCss.includes("#inviteBox{bottom:64px}") &&
     styleCss.includes("justify-content:center;text-align:center") &&
     indexHtml.includes("Como funciona a lista de salas") &&
     !indexHtml.includes("P2P sem servidor: abra pelo arquivo local ou") &&
     styleCss.includes(".noteDetails p{position:absolute"),
    "painéis sem rolagem em 1920×1080/1366×768: grades, suspensas, convite simples e nota em detalhe");
  ok(document.getElementById("mapPickImg").hidden === false &&
     document.getElementById("mapMeta").textContent.includes("pubs"),
    "mapa com miniatura ao lado do nome e dados (horizontal)");
  ok(app.applyLayout(390, 844) === "vertical" &&
     document.getElementById("mapPickImg").hidden === true &&
     styleCss.includes('body[data-layout="vertical"] .menuNav{grid-template-columns:repeat(3,1fr)') &&
     styleCss.includes('body[data-layout="vertical"] .menuHeader .sub{display:none}') &&
     styleCss.includes('body[data-layout="vertical"] .mapPreview{display:none}'),
    "vertical 390×844: menu simplificado e mapa só pelo nome, sem miniatura");
  ok(app.applyLayout(412, 915) === "vertical" &&
     document.getElementById("mapPickImg").hidden === true,
    "vertical 412×915: mapa só pelo nome");
  app.applyLayout(1280, 720); app.resizeCanvas(960, 540, 1);
  const brickBtn = radialButtons.find(b => b.dataset.radial === "brick");
  // o botão aparece desabilitado/esmaecido
  const pile = app.game.map.bricks.find(b => b.playable !== false);
  const pileIdx = app.game.map.bricks.indexOf(pile);
  mine.forEach(u => { u.order = null; u.turret = null; u.dead = false;
    u.hp = 100; u.insideShop = null; u.insideWeapon = null;
    u.insideLootWeapon = null; });
  app.game.sel = new Set(mine.map(u => u.id));
  app.game.cam.x = Math.max(0, pile.x - 480);
  app.game.cam.y = Math.max(0, pile.y - 270);
  const pileSx = pile.x - app.game.cam.x, pileSy = pile.y - app.game.cam.y;
  mouse(2, pileSx, pileSy);
  ok(!!app.game.radial && app.game.radial.kind === "pile" &&
     document.getElementById("radialMenu").classList.contains("pileOnly") &&
     brickBtn.hidden === false && brickBtn.disabled === false &&
     radialButtons.find(b => b.dataset.radial === "loot").hidden === true &&
     radialButtons.find(b => b.dataset.radial === "thrash").hidden === true &&
     mine.every(u => !u.order),
    "direito na pilha exibe apenas o botão do tijolo");
  ok(styleCss.includes("#radialMenu.pileOnly{width:43px;height:43px"),
    "botão único da pilha no mesmo tamanho do radial da loja (43px)");
  brickBtn.click();
  ok(!app.game.radial &&
     mine.every(u => u.order && u.order.t === "turret" &&
                     u.order.brick === pileIdx),
    "clicar no tijolo posiciona a seleção em torre na pilha");
  mine.forEach(u => { u.order = null; });
  mouse(2, pileSx, pileSy);
  keydown({ key: "Escape" });
  ok(!app.game.radial && mine.every(u => !u.order),
    "Esc cancela o botão único da pilha sem ordem");
  mine.forEach(u => { u.order = null; u.turret = null; });
  app.openChantRadial(mine.map(u => u.id), 480, 270);
  const chantBtn = radialButtons.find(b => b.dataset.radial === "chant");
  ok(!!app.game.radial && app.game.radial.kind === "chant" &&
     document.getElementById("radialMenu").classList.contains("chantOnly") &&
     chantBtn.hidden === false && chantBtn.disabled === false &&
     radialButtons.filter(b => b.dataset.radial !== "chant")
       .every(b => b.hidden === true),
    "segurar direito abre radial só com o botão de canto");
  chantBtn.click();
  ok(!app.game.radial && mine.every(u => u.order && u.order.t === "chant"),
    "botão de canto manda a seleção cantar");
  ok(styleCss.includes(".arrowRow{display:flex") &&
     styleCss.includes(".players .who span{display:block;white-space:nowrap"),
    "mapa/camisa/emblema em linha com setas e Jogadores sem corte");
  ok(styleCss.includes(".menuBtn:has(.menuBtnImgNormal[hidden]) .menuBtnLabel{opacity:1}") &&
     styleCss.includes('body[data-layout="vertical"] .pickList{position:fixed') &&
     indexHtml.includes("Camisa da torcida") &&
     indexHtml.includes("Escudo/emblema da torcida"),
    "vertical: sem TORCIDA duplicado, camisa e escudo em linhas com setas");
  mine.forEach(u => { u.order = null; });
  mouse(2, pileSx, pileSy);
  mouse(0, 30, 30);
  ok(!app.game.radial && mine.every(u => !u.order),
    "clique fora cancela o botão único da pilha sem ordem");
  app.game.sel = new Set();
  mouse(2, pileSx, pileSy);
  ok(!!app.game.radial && app.game.radial.kind === "pile" &&
     brickBtn.disabled === true,
    "sem seleção, botão do tijolo da pilha aparece desabilitado");
  keydown({ key: "Escape" });
  document.getElementById("btnBackGame").click();
}

// Regressão 18 dez 2026: alfa só-código baixado do GitHub, sem data/ gerado,
// abria com imagens quebradas e nenhum botão respondendo — o app.js morria
// ao ler MP_MAPS. Sem dados: menu troca de painel, aviso aparece e começar
// fica desabilitado com o motivo.
{
  const els2 = {};
  const menuBtns2 = ["torcida", "historia", "briga", "opcoes", "sobre"].map(t => {
    const b = el("button"); b.dataset.menuPanel = t; return b;
  });
  const menuSecs2 = ["torcida", "historia", "briga", "opcoes", "sobre"].map(t => {
    const section = el("section");
    section.dataset.menuSection = t;
    section.hidden = t !== "briga";
    return section;
  });
  const tabBtns2 = ["solo", "host", "client"].map(m => {
    const b = el("button"); b.dataset.mode = m; return b;
  });
  const netBtns2 = ["lan", "internet"].map(t => {
    const b = el("button"); b.dataset.netMode = t; return b;
  });
  const brokenImg = el("img");
  brokenImg.complete = true; brokenImg.naturalWidth = 0;
  brokenImg.classList = { toggle() {}, add() {}, remove() {},
    contains: c => c === "menuTitleImg" };
  const titleFallback = el("p"); titleFallback.hidden = true;
  const sandbox = {
    console, setTimeout, clearTimeout, setInterval, clearInterval,
    localStorage: { getItem: () => null, setItem() {} },
    Image: class { constructor() { this.complete = true; this.naturalWidth = 0; }
      set src(v) { this._src = v; } get src() { return this._src; } },
    requestAnimationFrame: () => {},
    addEventListener: () => {},
    document: {
      getElementById: id => (els2[id] ??= el()),
      createElement: tag => el(tag),
      querySelector: sel => sel === ".menuTitleFallback" ? titleFallback : null,
      querySelectorAll: sel => (sel === "[data-menu-panel]" ? menuBtns2
        : sel === "[data-menu-section]" ? menuSecs2
        : sel === ".tabs button" ? tabBtns2
        : sel === "[data-net-mode]" ? netBtns2
        : sel.includes("data-fallback-hide") ? [brokenImg]
        : sel === ".sfxToggle" ? [els2.btnSfx ??= el("button"),
                                   els2.btnSfxGame ??= el("button")] : []),
      activeElement: el("body"),
      execCommand: () => true,
    },
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  const get2 = id => sandbox.document.getElementById(id);
  get2("inName").value = "Jogador";
  get2("inTeam").value = "Minha torcida";
  get2("cfgLeaders").value = "1";
  get2("cfgCash").value = "1000";
  get2("cfgSlots").value = "4";
  get2("optVolume").value = "90";
  get2("dataMissingNotice").hidden = true;
  let noDataError = null;
  try {
    const code2 = ["sim.js", "audio.js", "recolor.js", "net.js", "app.js"]
      .map(read).join("\n;\n") +
      "\n;globalThis.__app2 = { get menuPanel() { return menuPanel; }," +
      " get hasData() { return HAS_DATA; }, setMenuPanel, setMode };";
    vm.createContext(sandbox);
    vm.runInContext(code2, sandbox);
  } catch (e) { noDataError = e; }
  const app2 = sandbox.__app2;
  ok(!noDataError && app2 && app2.hasData === false,
    "sem data/ o app inicializa (não morre em MP_MAPS)" +
    (noDataError ? " — erro: " + noDataError.message : ""));
  ok(get2("dataMissingNotice").hidden === false &&
     indexHtml.includes('id="dataMissingNotice"') &&
     indexHtml.includes("python build/build_mp.py") &&
     indexHtml.includes("https://github.com/DiegoNave/HooligansRTS"),
    "aviso de dados não gerados aparece com passo a passo e link do repo");
  ok(get2("btnStart").disabled === true &&
     get2("btnAddCpu").disabled === true &&
     get2("btnInvite").disabled === true &&
     get2("btnJoin").disabled === true &&
     /Dados não gerados/.test(get2("startHint").textContent),
    "começar/convidar/entrar desabilitados sem dados, com o motivo");
  ok(brokenImg.hidden === true && titleFallback.hidden === false,
    "imagem quebrada some e título em texto aparece sem data/");
  for (const panel of ["torcida", "historia", "opcoes", "sobre", "briga"]) {
    menuBtns2.find(b => b.dataset.menuPanel === panel).click();
    ok(app2.menuPanel === panel &&
       menuSecs2.filter(x => !x.hidden).length === 1 &&
       menuSecs2.find(x => x.dataset.menuSection === panel).hidden === false,
      "sem dados, painel " + panel + " abre pelo botão do menu");
  }
  tabBtns2.find(b => b.dataset.mode === "client").click();
  ok(get2("clientPanel").hidden === false && get2("hostPanel").hidden === true,
    "sem dados, aba Entrar numa partida troca o painel");
  get2("optVolume").value = "40";
  get2("optVolume").dispatch("input");
  ok(get2("optVolumeValue").textContent === "40%",
    "sem dados, Opções responde (volume dos SFX)");
  ok(indexHtml.includes('document.addEventListener("error"') &&
     indexHtml.indexOf('document.addEventListener("error"') <
       indexHtml.indexOf('src="data/maps.js?v=0.7.3"'),
    "fallback de imagem quebrada registrado antes dos scripts de dados");
}



ok(read("app.js").includes("ammoBadge") && read("app.js").includes("w.ammoMax"),
  "HUD mostra munição finita no retrato (líder/biker/hooligan)");
ok(read("style.css").includes(".ammoBadge"), "selo de munição tem estilo no HUD");

ok(!read("style.css").includes(".arrowPick span{white-space:nowrap") &&
   read("style.css").includes("overflow-wrap:break-word") &&
   read("style.css").includes(".configGrid{grid-template-columns:repeat(2"),
  "Briga MP: valor das setas inteiro, sem reticências (print Diego)");
ok(read("app.js").includes("enterService") && read("app.js").includes("buyPills") &&
   read("app.js").includes("hireChick") && read("index.html").includes('data-radial="breakIn"'),
  "0.4: UI dope/bordel e break-in no radial");


ok(read("style.css").includes(".configGrid label{text-align:center}") &&
   read("style.css").includes(".arrowBtn{display:flex;align-items:center;justify-content:center"),
  "Briga MP: rótulos centralizados e setinha no centro do botão (print Diego)");
ok(read("index.html").includes(">É CACETE</button>") &&
   read("style.css").includes("#btnStoryRumble{width:100%") &&
   read("style.css").includes("#storyStatus{display:block;text-align:center"),
  "História: É CACETE de canto a canto, texto das fases embaixo (print Diego)");
ok(read("app.js").includes("attackVan") && read("app.js").includes("snap.gas") &&
   read("index.html").includes("versão 0.7"),
  "0.9: UI van-prisão/gás e Sobre na versão 0.7 (renumeração)");
ok(read("app.js").includes("innocent") && read("app.js").includes("Caixa:") &&
   read("sim.js").includes("BUY_MIN = 10") && read("sim.js").includes("REPAIR_S"),
  "0.6: inocentes/caixa dinâmico/reparo na UI e simulação");

ok(read("index.html").includes('value="holdcup"') &&
   read("index.html").includes('value="drinkit"') &&
   read("app.js").includes("SCORE_OPTIONS") &&
   read("app.js").includes("icon-cup.png") &&
   read("sim.js").includes("CUP_PICKUP_R") &&
   read("sim.js").includes("beerSpent"),
  "0.7: Hold The Cup/Drink It! selecionáveis, limites por modo e ícone da taça");
ok(read("index.html").includes('id="roomList"') &&
   read("app.js").includes("joinRoom") &&
   read("app.js").includes("tentando reconectar na sala") &&
   read("net.js").includes("broker.emqx.io") &&
   read("net.js").includes("RoomBrowser"),
  "0.8/1.0.5: sala anunciada na lista + reconexão básica");
ok(read("index.html").includes("versão 0.7") &&
   read("README.md").includes("**Versão 0.7.3**") &&
   read("app.js").includes("feedBoxW") &&
   read("style.css").includes(".storyBriefing{") &&
   read("index.html").includes('value="lastman"') &&
   read("index.html").includes('value="strategic"'),
  "1.0: fechamento, 4 modos e caixa de missão menor");
ok(read("style.css").includes("#inviteBox{inset:6px;bottom:6px;z-index:40;overflow:hidden") &&
   read("style.css").includes('#inviteBox .roomCodeBig{font-size:46px'),
  "1.0.1: janela de convite cobre o painel, sem vazar rodapé nem rolar (print Diego)");
ok(read("build/build_mp.py").includes("TILE_STRUCTURE_POLYGONS") &&
   read("build/build_mp.py").includes("STATION NOORD"),
  "1.0.2: pegada visual completa da estação STATION NOORD (print Diego)");
ok(read("index.html").includes('class="card aboutCard"') &&
   read("index.html").includes('class="aboutGrid"') &&
   read("index.html").includes("Meneslândia Crew — /@Meneslândia") &&
   read("style.css").includes(".aboutGrid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr)") &&
   read("style.css").includes('body[data-layout="vertical"] .aboutGrid{grid-template-columns:minmax(0,1fr)'),
  "1.0.3: Sobre em grade legível, sem textão nem corte (print Diego)");
ok(read("index.html").includes('id="roomList"') &&
   read("index.html").includes("Salas abertas") &&
   !read("index.html").includes("roomCodeDisplay") &&
   !read("index.html").includes("Entrar na sala") &&
   read("app.js").includes("RoomBrowser") &&
   read("app.js").includes("renderRoomList") &&
   read("net.js").includes("MultiBrokerSignaling") &&
   read("net.js").includes("ROOM_PRESENCE_WILDCARD") &&
   read("style.css").includes(".roomCard{") &&
   read("style.css").includes(".roomJoinRow{flex-wrap:nowrap"),
  "1.0.5: lobby de salas abertas, sem código na interface, vertical sem corte");
ok((read("index.html").match(/\?v=0\.7/g) || []).length >= 12 &&
   read("index.html").includes('id="manualInvite" class="manualInvite"') &&
   read("index.html").includes('id="manualInviteClient" class="manualInvite"') &&
   !read("index.html").includes('id="manualInvite" class="manualInvite" open') &&
   read("style.css").includes("#inviteBox{position:static;inset:auto") &&
   read("style.css").includes(
     'body[data-layout="vertical"] #clientPanel .inviteSteps,') &&
   read("style.css").includes(
     'body[data-layout="vertical"] .roomList{flex:none;max-height:34dvh') &&
   !read("app.js").includes("4 dígitos") &&
   !read("net.js").includes("Confira os 4 dígitos") &&
   !read("index.html").includes("4 dígitos"),
  "1.0.6: cache-busting, convite manual recolhido, sala compacta, vertical enxuto, sem texto de código");
ok(read("index.html").includes('id="touchBar"') &&
   read("index.html").includes('id="btnTouchRun"') &&
   read("index.html").includes('id="btnTouchStop"') &&
   read("index.html").includes('id="btnTouchChant"') &&
   read("index.html").includes('id="btnTouchSelectAll"') &&
   !read("index.html").includes('id="btnTouchDebug"') &&
   read("index.html").includes('id="btnTouchRelease"') &&
   read("index.html").includes("Soltar seleção") &&
   read("style.css").includes(
     'body[data-layout="vertical"] #touchBar{position:absolute') &&
   read("app.js").includes("function touchTapAt") &&
   read("app.js").includes("function orderAt") &&
   read("app.js").includes("function releaseSelection") &&
   read("app.js").includes('addEventListener("touchmove"'),
  "1.0.8 touch: toque seleciona/chão move/longo radial + botões pequenos correr/parar/cantar/selecionar todas/soltar");
ok(read("index.html").includes('class="titleVersion"') &&
   read("index.html").includes(">v0.7.3<") &&
   read("index.html").includes('class="aboutVersion">versão 0.7.3') &&
   read("index.html").includes('id="netModeSelect"') &&
   read("index.html").includes('<option value="internet">Web</option>') &&
   read("style.css").includes(".titleVersion{position:absolute"),
  "0.7.3: versão ao lado de STORM OVER EUROPE + caixa LAN/Web");
ok(read("index.html").includes('id="btnCopyDiag"') &&
   read("index.html").includes('id="btnCopyHostDiag"') &&
   read("app.js").includes("copyDiagText") &&
   read("app.js").includes("peer-timeout") &&
   read("style.css").includes("#joinStatus,#roomStatus{max-height:none"),
  "0.7.2: diagnóstico copiável nos dois lados, sem corte");
ok(read("net.js").includes("mqtt.eclipseprojects.io:443") &&
   read("net.js").includes("tentei todos") &&
   read("app.js").includes("Continuo tentando em segundo plano") &&
   read("net.js").includes("sdpWithLocalCandidates"),
  "0.7.3: broker 443 primeiro, erro só se todos falharem, convite com candidatos");

ok(read("style.css").includes('body[data-layout="vertical"] #touchBar{right:5px;bottom:5px;gap:4px;') &&
   read("style.css").includes('width:96px;min-width:0;') &&
   read("style.css").includes('background:rgba(18,20,24,.88)') &&
   read("style.css").includes('body[data-layout="vertical"] #btnDebugger,') &&
   read("index.html").includes("Selecionar todas") &&
   read("app.js").includes("function selectAllUnits()") &&
   read("app.js").includes("depurador desligado no vertical smartphone"),
  "1.0.8 touch: botões pequenos legíveis, sem depurador no vertical, Selecionar todas");
ok(read("style.css").includes("#overlay{z-index:20}") &&
   read("style.css").includes("#touchBar[hidden]{display:none!important}") &&
   read("style.css").includes(
     'body[data-layout="vertical"] #bottomBar.hudBar{width:100%;max-width:100%;') &&
   read("style.css").includes(
     'grid-template-columns:minmax(0,108px) minmax(0,1fr);') &&
   read("style.css").includes(
     'body[data-layout="vertical"] #btnSfxGame{white-space:normal}') &&
   read("style.css").includes(
     'body[data-layout="vertical"] #btnBackGame{grid-column:1/-1}') &&
   read("app.js").includes("function syncTouchBarVisibility()"),
  "1.0.8 fim/HUD vertical: touch some no overlay e HUD sem corte lateral");
ok(read("style.css").includes('body[data-layout="vertical"][data-mp-mode="host"] .configGrid{display:none}') &&
   read("style.css").includes('body[data-layout="vertical"] #startRow{position:static;flex:none;') &&
   read("index.html").indexOf('id="joinStatus"') <
     read("index.html").indexOf('id="manualInviteClient"'),
  "1.0.8 Briga MP vertical: sem sobreposição e status de entrada visível");

/* 1.0.8 print Diego: tocar na sala da lista entra ou mostra erro —
   nunca silêncio. Cartão reaproveitado entre heartbeats, status
   visível fora do convite manual, watchdog até o welcome. */
{
  const room = { code: "1234", hostId: "host1234", team: "Meneslândia",
    name: "Diego", gameMode: "Last Man Standing", map: "Small Brawl",
    players: 1, slots: 4, netMode: "lan", started: false };
  app.setOwnRoomForTest(null);
  app.renderRoomList([room]);
  const card1 = document.getElementById("roomList").children[0];
  app.renderRoomList([{ ...room, ts: Date.now() + 5000 }]);
  const card2 = document.getElementById("roomList").children[0];
  ok(card1 && card1 === card2 && card1._act.textContent.includes("Entrar"),
    "1.0.8: heartbeat não recria o cartão da sala (toque não se perde)");
  let factoryCalls = 0;
  app.setRoomClientFactoryForTest(() => {
    factoryCalls++;
    return { join: async () => { throw new Error("broker recusou"); },
             close() {} };
  });
  card1.click();
  await new Promise(r => setTimeout(r, 10));
  ok(factoryCalls === 1 &&
     /Não consegui entrar na sala: broker recusou/.test(
       document.getElementById("joinStatus").textContent) &&
     document.getElementById("joinStatus").classList.contains("error") &&
     card1.disabled === false && app.joiningRoomCode === null,
    "1.0.8: clique na sala chama join e erro aparece visível, cartão libera");
  app.setJoinWatchdogMsForTest(30);
  app.setRoomClientFactoryForTest(() => ({
    join: async () => ({ netMode: "lan" }), close() {} }));
  card1.click();
  ok(card1.disabled === true && card1._act.textContent.includes("Entrando") &&
     /Entrando… procurando a sala/.test(document.getElementById("joinStatus").textContent),
    "1.0.8: tocar na sala mostra Entrando… na hora");
  await new Promise(r => setTimeout(r, 70));
  ok(/não confirmou a entrada/.test(
       document.getElementById("joinStatus").textContent) &&
     card1.disabled === false && app.joiningRoomCode === null,
    "1.0.8: sem welcome, watchdog mostra erro e libera tocar de novo");
  app.setOwnRoomForTest({ code: "1234", hostId: "host1234" });
  app.renderRoomList([room]);
  const callsBefore = factoryCalls;
  card1.click();
  ok(factoryCalls === callsBefore &&
     /sua sala, criada neste aparelho/.test(
       document.getElementById("joinStatus").textContent) &&
     card1._act.textContent.includes("Sua sala"),
    "1.0.8: sala própria é identificada, sem join silencioso");
  app.setOwnRoomForTest(null);
  app.setJoinWatchdogMsForTest(45000);
  app.renderRoomList([]);
}


console.log("\n" + pass + " passaram, " + fail + " falharam");
process.exit(fail ? 1 : 0);


ok(css.includes('.netPick button{min-height:44px') &&
   app.includes('addEventListener("pointerup", pick)') &&
   css.includes('body[data-layout="vertical"] .netPick button{flex:1'),
  "0.5: seletor LAN/Internet tocável no smartphone (pointerup, alvo grande)");
ok(css.includes('#inviteBox{display:flex;flex-direction:column') &&
   css.includes('#clientPanel{display:flex;flex-direction:column') &&
   html.includes('placeholder="HMP2.…"'),
  "0.5: folha de convite legível sem corte + código curto HMP2");
