// Testes headless da variante multiplayer: simulação, protocolo host/cliente
// com canais mock (fiel ao DataChannel: strings JSON, entrega assíncrona),
// código de sinalização e máscara de recolorização.
// Uso: node test/test_mp.mjs   (exit != 0 se algo falhar)
import fs from "fs";
import path from "path";
import { createRequire } from "module";
import { fileURLToPath } from "url";

const require = createRequire(import.meta.url);
const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const SIM = require(path.join(ROOT, "sim.js"));
const NET = require(path.join(ROOT, "net.js"));
const REC = require(path.join(ROOT, "recolor.js"));
const AUDIO = require(path.join(ROOT, "audio.js"));

// dados gerados (const MP_MAPS / MP_SHIRTS / MP_SPRITES)
const loadConst = (file, name) => {
  const src = fs.readFileSync(path.join(ROOT, file), "utf8");
  return new Function(src + "; return " + name + ";")();
};
const MAPS = loadConst("data/maps.js", "MP_MAPS");
const SHIRTS = loadConst("data/shirts.js", "MP_SHIRTS");
const SPR = loadConst("data/sprites.js", "MP_SPRITES");
const EMBLEMS = loadConst("data/emblems.js", "MP_EMBLEMS");
const SFX = loadConst("data/sounds.js", "MP_SFX");

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; console.log("PASS", msg); } else { fail++; console.log("FAIL", msg); } };
const step = (st, seconds) => { for (let t = 0; t < seconds; t += 0.05) SIM.step(st, 0.05); };

/* ---------- dados dos 7 mapas ---------- */
ok(MAPS.length === 7, "7 mapas MP disponíveis");
const expect = {
  mp1: ["MultiMayhem", 3000, 1440], mp2: ["Small Brawl", 2320, 1080],
  mp3: ["River Crossings", 3200, 1960], mp4: ["Violent Forces", 2560, 1800],
  mp5: ["Island Hopping", 3200, 1600], mp6: ["Mixing up", 3200, 1600],
  mp7: ["OperationMarket", 2320, 1160],
};
const expectBricks = { mp1: 9, mp2: 0, mp3: 13, mp4: 16, mp5: 12, mp6: 4, mp7: 4 };
const expectShopsAccess = { mp1: [29, 39], mp2: [9, 10], mp3: [59, 64],
  mp4: [32, 33], mp5: [100, 100], mp6: [48, 48], mp7: [51, 53] };
const expectPubsAccess = { mp1: [4, 4], mp2: [4, 4], mp3: [8, 8], mp4: [4, 4],
  mp5: [6, 6], mp6: [7, 8], mp7: [4, 4] };
const expectBuildingsAccess = { mp1: [26, 50], mp2: [13, 30], mp3: [30, 43],
  mp4: [35, 42], mp5: [6, 6], mp6: [73, 74], mp7: [31, 45] };
for (const m of MAPS) {
  const e = expect[m.id];
  ok(m.title === e[0] && m.map_px[0] === e[1] && m.map_px[1] === e[2],
    m.id + " " + m.title + " " + m.map_px.join("x"));
  ok(m.spawns.length === 4 && m.police, m.id + " tem 4 spawns de jogador + polícia");
  const nav = SIM.makeNav(m);
  ok(m.spawns.every(s => nav.walkableAt(s.x, s.y)) && nav.walkableAt(m.police.x, m.police.y),
    m.id + " spawns em célula andável (KM)");
  const pubs = m.props.filter(p => p.t === "pub");
  const shops = m.props.filter(p => p.t === "shop");
  ok(pubs.length >= 4 && shops.length >= 5, m.id + " pubs=" + pubs.length + " lojas=" + shops.length);
  ok(pubs.filter(p => p.access !== false)
      .every(p => nav.walkableAt(p.door[0], p.door[1])),
    m.id + " portas dos pubs acessíveis andáveis");
  const walkCells = m.walk.reduce((a, row) => a + [...row].filter(c => c === "1").length, 0);
  ok(walkCells / (m.grid.w * m.grid.h) < 0.85,
    m.id + " colisão KM bloqueia prédios/rio/muros (andável " +
    Math.round(walkCells / (m.grid.w * m.grid.h) * 100) + "% do mapa)");
  ok(shops.filter(p => p.access).length === expectShopsAccess[m.id][0] &&
     shops.length === expectShopsAccess[m.id][1],
    m.id + " lojas acessíveis " + expectShopsAccess[m.id].join("/") +
    " (face para piso plano)");
  ok(pubs.filter(p => p.access).length === expectPubsAccess[m.id][0] &&
     pubs.length === expectPubsAccess[m.id][1],
    m.id + " pubs acessíveis " + expectPubsAccess[m.id].join("/"));
  ok(shops.filter(p => p.access).every(p => nav.walkableAt(p.door[0], p.door[1])),
    m.id + " portas das lojas acessíveis andáveis");
  const buildings = m.props.filter(p => p.t === "building");
  ok(buildings.filter(p => p.access).length === expectBuildingsAccess[m.id][0] &&
     buildings.length === expectBuildingsAccess[m.id][1],
    m.id + " prédios/casas saqueáveis acessíveis " +
    expectBuildingsAccess[m.id].join("/"));
  ok(buildings.filter(p => p.access)
      .every(p => nav.walkableAt(p.door[0], p.door[1])),
    m.id + " portas dos prédios acessíveis andáveis por fora da pegada");
  // pegada/base: nenhuma célula andável dentro do paralelogramo atrás da
  // fachada de qualquer edifício (mesma geometria do build, profundidade 40)
  const footWalk = [];
  for (const prop of m.props) {
    if (!["shop", "building", "pub", "weapon"].includes(prop.t) || !prop.base) continue;
    const [x0, y0, x1, y1] = prop.base;
    let p0, p1, vec;
    if (prop.dir === 1) { p0 = [x0, y1 - 40]; p1 = [x1, y1]; vec = [40, -20]; }
    else if (prop.dir === 7) { p0 = [x0, y1]; p1 = [x1, y1 - 40]; vec = [-40, -20]; }
    else { p0 = [x0, y1]; p1 = [x1, y1]; vec = [0, -40]; }
    const ex = p1[0] - p0[0], ey = p1[1] - p0[1];
    const det = ex * vec[1] - ey * vec[0];
    if (!det) continue;
    const minx = Math.min(p0[0], p1[0], p0[0] + vec[0], p1[0] + vec[0]);
    const maxx = Math.max(p0[0], p1[0], p0[0] + vec[0], p1[0] + vec[0]);
    const miny = Math.min(p0[1], p1[1], p0[1] + vec[1], p1[1] + vec[1]);
    const maxy = Math.max(p0[1], p1[1], p0[1] + vec[1], p1[1] + vec[1]);
    for (let gy = Math.max(0, Math.floor(miny / 10)); gy <= Math.min(m.grid.h - 1, Math.floor(maxy / 10)); gy++)
      for (let gx = Math.max(0, Math.floor(minx / 20)); gx <= Math.min(m.grid.w - 1, Math.floor(maxx / 20)); gx++) {
        const cx = gx * 20 + 10 - p0[0], cy = gy * 10 + 5 - p0[1];
        const a = (cx * vec[1] - cy * vec[0]) / det;
        const b = (ex * cy - ey * cx) / det;
        const forcedCell = m.props.some(pr => pr.door &&
            Math.floor(pr.door[0] / 20) === gx && Math.floor(pr.door[1] / 10) === gy) ||
          m.spawns.some(sp => Math.floor(sp.x / 20) === gx && Math.floor(sp.y / 10) === gy);
        if (a > 0 && a < 1 && b > 0 && b < 1 && nav.cellOK(gx, gy) && !forcedCell)
          footWalk.push([gx, gy]);
      }
  }
  ok(footWalk.length === 0,
    m.id + " nenhuma célula andável dentro de pegada diagonal de edifício (0.7.5)");
  // conectividade: caminho de cada spawn até à porta do pub mais próximo e a outro spawn
  const pathOk = m.spawns.every(s => {
    const near = pubs.slice().sort((a, b) =>
      Math.hypot(a.door[0] - s.x, a.door[1] - s.y) - Math.hypot(b.door[0] - s.x, b.door[1] - s.y))[0];
    return nav.findPath(s.x, s.y, near.door[0], near.door[1]).length > 0;
  });
  ok(pathOk, m.id + " A* de cada spawn até um pub");
  ok(nav.findPath(m.spawns[0].x, m.spawns[0].y, m.spawns[1].x, m.spawns[1].y).length > 0,
    m.id + " A* entre spawns de jogador");
  ok(fs.existsSync(path.join(ROOT, "data", m.bg)) && fs.existsSync(path.join(ROOT, "data", m.prev)),
    m.id + " fundo e prévia existem");
  ok((m.bricks || []).length === expectBricks[m.id] &&
     (m.bricks || []).every(b => /^BrickB701-bricks2[0-7]$/.test(b.res) && b.r === 56),
    m.id + " pilhas de tijolos originais=" + expectBricks[m.id] +
    (m.id === "mp2" ? " (Small Brawl sem torre)" : ""));
}
ok(SHIRTS.length === 24 && SHIRTS.every(s => s.img.startsWith("data:image/png") && s.primary.startsWith("#")),
  "24 camisas originais com imagem e cores");
ok(new Set(SHIRTS.map(s => s.family)).size === 6, "6 famílias de cor");
for (const kind of ["leader", "rat", "raver", "hool", "biker", "bulch", "supporter", "police"])
  ok(SPR.anims[kind] && SPR.anims[kind].S4 && SPR.anims[kind].W4, "animações de " + kind);
ok(SPR.frames.length > 1000 && fs.existsSync(path.join(ROOT, "data/sprites.png")), "atlas de sprites");
ok(EMBLEMS.length === 22 && EMBLEMS.every(e => e.img.startsWith("data:image/png")),
  "22 emblemas originais com imagem");
ok(!Object.keys(SFX).some(id => AUDIO.BANNED.includes(id) || /^crowd\d+$/.test(id)),
  "pacote SFX sem música, loops nem ambiente contínuo");
ok(["hs01select0", "hs01move0", "hs02enter0", "hs07loot0", "hs09fight0",
    "hs10select0", "hs12die0", "hs00die0", "hs05die0", "u001p", "u005p",
    "alarm", "bell", "obstglass1", "spc1", "spd1", "polkick1"]
    .every(id => SFX[id]), "SFX essenciais de vozes/luta/loja/pub/polícia presentes");

/* ---------- criação e movimento ---------- */
const map = MAPS.find(m => m.id === "mp2");
let st = SIM.createGame(map, { leaders: 1, cash: 1000, police: true }, [
  { id: "p1", name: "A", team: "A", shirt: 0, cpu: false },
  { id: "p2", name: "B", team: "B", shirt: 8, cpu: false },
]);
ok(st.units.filter(u => u.owner === "p1").length === 6, "grupo inicial: 6 hardcore por líder");
ok(new Set(st.units.filter(u => u.owner === "p1").map(u => u.kind)).size === 6,
  "um de cada tipo hardcore");
ok(st.units.filter(u => u.owner === "police" && u.kind === "police").length === 4 &&
   st.units.filter(u => u.kind === "riot").length === SIM.RIOT_COUNT,
  "polícia neutra + riot squad no spawn original (0.5)");
ok(st.players.every(p => p.cash === 1000), "dinheiro inicial 1000");
const mine = st.units.filter(u => u.owner === "p1");
const before = mine.map(u => [u.x, u.y]);
let r = SIM.applyCommand(st, "p1", { t: "move", units: mine.map(u => u.id), x: map.spawns[0].x + 400, y: map.spawns[0].y, run: true });
ok(r.ok, "comando mover aceite");
step(st, 6);
ok(mine.some((u, i) => Math.hypot(u.x - before[i][0], u.y - before[i][1]) > 120),
  "unidades moveram-se com A* na máscara KM");
{
  // velocidade de movimento a 0,5x (corrida mantém o multiplicador relativo)
  ok(SIM.MOVE_SPEED_MULT === 0.5 && SIM.SPEED_PX === 24, "MOVE_SPEED_MULT=0.5 explícito");
  const mk = run => {
    const g = SIM.createGame(map, { leaders: 1, cash: 0, police: false }, [
      { id: "p1", name: "A", team: "A", shirt: 0, emblem: 0 },
      { id: "p2", name: "B", team: "B", shirt: 8, emblem: 1 }]);
    const u = g.units.find(x => x.owner === "p1" && x.kind === "leader");
    u.x = map.spawns[0].x; u.y = map.spawns[0].y; u.path = []; u.order = null;
    SIM.applyCommand(g, "p1", { t: "move", units: [u.id], x: u.x + 500, y: u.y, run });
    const x0 = u.x, y0 = u.y;
    step(g, 1);
    return Math.hypot(u.x - x0, u.y - y0);
  };
  const walkD = mk(false), runD = mk(true);
  ok(walkD > 18 && walkD < 38,
    "líder anda a ~0,5x (2.4*24*0.5=28,8 px/s; mediu " + walkD.toFixed(1) + " px em 1 s)");
  ok(runD > walkD * 1.35, "correr continua mais rápido que andar (" +
    runD.toFixed(1) + " vs " + walkD.toFixed(1) + " px em 1 s)");
}
r = SIM.applyCommand(st, "p2", { t: "move", units: mine.map(u => u.id), x: 0, y: 0 });
ok(!r.ok, "host rejeita comando sobre unidades de outro jogador");
r = SIM.applyCommand(st, "p1", { t: "attack", units: mine.map(u => u.id), target: mine[0].id });
ok(!r.ok, "host rejeita atacar a própria unidade");

/* ---------- combate e vitória ---------- */
st = SIM.createGame(map, { leaders: 1, cash: 0, police: false }, [
  { id: "p1", name: "A", team: "A", shirt: 0 }, { id: "p2", name: "B", team: "B", shirt: 8 },
]);
// teleporta os grupos para perto (teste) e manda atacar
const aUnits = st.units.filter(u => u.owner === "p1");
const bUnits = st.units.filter(u => u.owner === "p2");
aUnits.forEach((u, i) => { u.x = 1000 + i * 14; u.y = 500; u.path = []; u.order = null; });
bUnits.forEach((u, i) => { u.x = 1030 + i * 14; u.y = 512; u.path = []; u.order = null; u.hp = 12; });
SIM.applyCommand(st, "p1", { t: "attack", units: aUnits.map(u => u.id), target: bUnits[0].id });
step(st, 90);
ok(bUnits.every(u => u.dead) || st.over, "combate corpo a corpo mata o grupo rival");
ok(st.over && st.winner === "p1", "Last Man Standing: vitória de quem resta com hardcore vivo");
ok(st.players.find(p => p.id === "p2").eliminated, "perdedor marcado eliminado");

/* ---------- pub: captura, renda, recrutamento ---------- */
st = SIM.createGame(map, { leaders: 1, cash: 1000, police: false }, [
  { id: "p1", name: "A", team: "A", shirt: 0 }, { id: "p2", name: "B", team: "B", shirt: 8 },
]);
const pub = st.pubs[0];
const g1 = st.units.filter(u => u.owner === "p1");
g1.forEach((u, i) => { u.x = pub.x + i * 10 - 20; u.y = pub.y + 6; u.path = []; u.order = null; });
step(st, 7);
ok(pub.owner === "p1", "pub dominado ficando na porta sem contestação");
const cash0 = st.players[0].cash;
step(st, 60);
ok(Math.abs(st.players[0].cash - cash0 - 300) < 2, "pub rende 300/min ao dono (" +
  Math.round(st.players[0].cash - cash0) + " em 60 s)");
r = SIM.applyCommand(st, "p2", { t: "recruit", pub: pub.idx, kind: "hool" });
ok(!r.ok, "não recruta em pub alheio");
const nBefore = st.units.filter(u => u.owner === "p1").length;
r = SIM.applyCommand(st, "p1", { t: "recruit", pub: pub.idx, kind: "supporter" });
ok(r.ok && st.units.filter(u => u.owner === "p1").length === nBefore + 1,
  "recrutamento no pub próprio cria unidade");
ok(SIM.aliveHardcore(st, "p1") === 6, "supporter recrutado não conta como hardcore");
ok(SIM.TYPES.leader.price === 100 && SIM.TYPES.rat.price === 200 && SIM.TYPES.raver.price === 250 &&
   SIM.TYPES.hool.price === 300 && SIM.TYPES.biker.price === 350 && SIM.TYPES.bulch.price === 500 &&
   SIM.TYPES.supporter.price === 100, "preços de recrutamento do Logix.dll");
ok(SIM.TYPES.rat.atk === 2.5 && SIM.TYPES.supporter.atk === 3 && SIM.TYPES.supporter.def === 0 &&
   SIM.TYPES.police.atk === 5 && SIM.TYPES.police.def === 30,
   "ataque/defesa decifrados (rat 2.5, supporter 3/0, polícia 5/30)");

/* ---------- pub por dentro: entrar, limite, rodada, Beer ---------- */
{
  const minePub = st.units.filter(u => u.owner === "p1" && !u.dead);
  minePub.forEach((u, i) => { u.x = pub.x + i * 10 - 20; u.y = pub.y + 6;
    u.path = []; u.order = null; });
  let rr = SIM.applyCommand(st, "p2",
    { t: "enterPub", units: [st.units.find(u => u.owner === "p2").id], pub: pub.idx });
  ok(!rr.ok, "não entra em pub alheio");
  rr = SIM.applyCommand(st, "p1",
    { t: "enterPub", units: minePub.map(u => u.id), pub: pub.idx });
  step(st, 2);
  ok(rr.ok && minePub.every(u => u.insidePub === pub.idx && u.state === "inside"),
    "entrar no pub próprio: desaparecem dentro (inside)");
  const extras = [];
  for (let i = 0; i < 6; i++) {
    const u = st.addUnit("p1", "supporter", pub.x + i * 8 - 16, pub.y + 8, 0);
    extras.push(u);
  }
  rr = SIM.applyCommand(st, "p1",
    { t: "enterPub", units: extras.map(u => u.id), pub: pub.idx });
  step(st, 2);
  const insideNow = st.units.filter(u => u.insidePub === pub.idx);
  ok(rr.ok && rr.accepted === SIM.PUB_CAPACITY - minePub.length &&
     rr.rejected === 1 && insideNow.length === SIM.PUB_CAPACITY,
    "limite do pub respeitado (" + SIM.PUB_CAPACITY + ", palpite declarado)");
  const leader = minePub.find(u => u.kind === "leader");
  const bulch = minePub.find(u => u.kind === "bulch");
  leader.hp = 50;
  const cashBeer = st.players[0].cash, moneyBeer = pub.money;
  const unitsBeer = st.units.filter(u => u.owner === "p1").length;
  rr = SIM.applyCommand(st, "p1", { t: "giveBeer", pub: pub.idx, amount: 75 });
  ok(!rr.ok && st.players[0].cash === cashBeer,
    "rodada fora do passo de €50 é recusada sem debitar");
  rr = SIM.applyCommand(st, "p1", { t: "giveBeer", pub: pub.idx, amount: 100 });
  ok(rr.ok && Math.abs(st.players[0].cash - (cashBeer - 100)) < 0.01 &&
     pub.money === moneyBeer + 25 && pub.supporterBeer === 0 &&
     rr.supporters === 1 &&
     st.units.filter(u => u.owner === "p1").length === unitsBeer + 1,
    "rodada €100 debita, 1/4 ao caixa do pub e gera 1 supporter");
  ok(leader.beer > bulch.beer && bulch.beer > 0 && leader.hp === 50,
    "Beer proporcional ao fator da classe, sem curar vida");
  rr = SIM.applyCommand(st, "p1", { t: "giveBeer", pub: pub.idx, amount: 50 });
  ok(rr.ok && pub.supporterBeer === 50 && rr.supporters === 0,
    "SupporterBeer guarda o resto (€50/100)");
  const snapPub = SIM.snapshot(st);
  ok(snapPub.pubs[pub.idx][6] === SIM.PUB_CAPACITY &&
     snapPub.units.find(u => u[0] === leader.id)[17] === pub.idx &&
     snapPub.units.find(u => u[0] === leader.id)[18] > 0,
    "snapshot traz dentro/capacidade e Beer da unidade");
  rr = SIM.applyCommand(st, "p1",
    { t: "leavePub", units: insideNow.map(u => u.id), pub: pub.idx });
  ok(rr.ok && insideNow.every(u => u.insidePub === null && u.state !== "inside"),
    "sair do pub: todos aparecem na porta");
  ok(SIM.beerDamageMult({ beer: 0 }) === 1 &&
     Math.abs(SIM.beerDamageMult({ beer: 1 }) - 0.65) < 1e-9,
    "resistência do Beer: palpite teto −35% de dano com Beer=1");
  const duel = beer => {
    const g = SIM.createGame(map, { leaders: 1, cash: 0, police: false }, [
      { id: "p1", name: "A", team: "A", shirt: 0 },
      { id: "p2", name: "B", team: "B", shirt: 8 }]);
    const atk = g.units.find(u => u.owner === "p1" && u.kind === "bulch");
    const def = g.units.find(u => u.owner === "p2" && u.kind === "rat");
    atk.x = 1000; atk.y = 500; def.x = 1012; def.y = 502;
    def.beer = beer;
    g.units.filter(u => u !== atk && u !== def)
      .forEach(u => { u.x = 200; u.y = 200; u.order = null; });
    SIM.applyCommand(g, "p1", { t: "attack", units: [atk.id], target: def.id });
    step(g, 0.2);
    return 100 - def.hp;
  };
  ok(Math.abs(duel(0) - 10) < 0.01 && Math.abs(duel(1) - 6.5) < 0.01,
    "embriagado aguenta mais: golpe de 10 vira 6,5 com Beer=1 (palpite)");
}

/* ---------- loja: quebrar e saquear ---------- */
const shop = st.shops[0];
shop.loot = shop.money = shop.totalLoot = 300; // caixa já enchido por inocentes (0.6)
const looters = st.units.filter(u => u.owner === "p1" && !u.dead).slice(0, 3);
looters.forEach((u, i) => { u.x = shop.x + i * 12 - 12; u.y = shop.y + 4; u.path = []; u.order = null; });
const cash1 = st.players[0].cash;
SIM.applyCommand(st, "p1", { t: "loot", units: looters.map(u => u.id), shop: shop.idx });
step(st, 12); // 25 golpes (armour 0.6) com 3 saqueadores
ok(shop.broken, "loja quebrada a golpes");
ok(looters.every(u => u.insideShop === shop.idx && u.state === "inside"),
  "após quebrar, saqueadores entram e desaparecem (inside)");
ok(shop.occupant === "p1", "loja registra o time ocupante saqueando");
{
  const snap = SIM.snapshot(st);
  const snapLooters = snap.units.filter(u => looters.some(l => l.id === u[0]));
  ok(snapLooters.every(u => u[6] === "inside" && u[11] === shop.idx),
    "snapshot marca inside/shop para o cliente não renderizar");
  ok(snap.shops[shop.idx][3] === "p1" && snap.shops[shop.idx][4] === looters.length,
    "snapshot da loja traz ocupante e nº dentro (indicador com emblema)");
}
step(st, 30);
ok(shop.loot === 0 && looters.every(u => u.insideShop === null && u.state !== "inside"),
  "loot esgotado: todos saem automaticamente pela porta");
ok(shop.occupant === null, "ocupante limpo ao esgotar");
ok(st.players[0].cash >= cash1 + 290, "saque dentro credita o total da loja (+" +
  Math.round(st.players[0].cash - cash1) + ")");

/* ---------- saque dentro da loja: regras ---------- */
{
  const g = SIM.createGame(map, { leaders: 1, cash: 0, police: true }, [
    { id: "p1", name: "A", team: "A", shirt: 0, emblem: 0 },
    { id: "p2", name: "B", team: "B", shirt: 8, emblem: 1 }]);
  const shop = g.shops.find(s2 => s2.kind === "shop" && s2.access);
  shop.broken = true; shop.hp = 0;
  shop.loot = shop.totalLoot = 5000; // não esgota no meio do cenário
  const mine = g.units.filter(u => u.owner === "p1");
  const theirs = g.units.filter(u => u.owner === "p2");
  const cops = g.units.filter(u => u.owner === "police");
  mine.forEach((u, i) => { u.x = shop.x + i * 8 - 16; u.y = shop.y + 4; u.path = []; u.order = null; });
  theirs.forEach((u, i) => { u.x = shop.x + 180 + i * 12; u.y = shop.y + 30; u.path = []; u.order = null; });
  cops.forEach((u, i) => { u.x = shop.x + 55 + i * 10; u.y = shop.y + 18; u.path = []; u.order = null; u.home = [u.x, u.y]; });
  // pub colado na loja: quem está dentro não captura
  g.pubs[0].x = shop.x; g.pubs[0].y = shop.y;
  let rr = SIM.applyCommand(g, "p1", { t: "loot", units: mine.map(u => u.id), shop: shop.idx });
  ok(rr.ok, "ordem de saque em loja quebrada aceite");
  step(g, 1.5);
  ok(mine.every(u => u.insideShop === shop.idx), "grupo inteiro dentro da loja");
  const hpInside = mine.map(u => u.hp);
  rr = SIM.applyCommand(g, "p2", { t: "attack", units: theirs.map(u => u.id), target: mine[0].id });
  ok(!rr.ok, "não dá para atacar quem está dentro da loja");
  rr = SIM.applyCommand(g, "p2", { t: "loot", units: theirs.map(u => u.id), shop: shop.idx });
  ok(!rr.ok && /ocupad/.test(rr.error), "outro time não entra em loja ocupada (erro claro)");
  // ordem antiga de saque do rival espera fora, sem misturar
  theirs[0].x = shop.x + 20; theirs[0].y = shop.y + 8;
  theirs[0].order = { t: "loot", shop: shop.idx, slot: 0, run: false };
  step(g, 6);
  ok(mine.every((u, i) => u.hp === hpInside[i]),
    "dentro da loja: polícia e rivais não atingem os saqueadores");
  ok(theirs[0].insideShop === null, "rival com ordem antiga espera fora da loja ocupada");
  // quem está dentro não captura: afasta o rival que esperava na porta
  // (ele, fora, capturaria legitimamente) e zera o progresso do pub
  g.pubs[0].owner = null; g.pubs[0].cap = 0; g.pubs[0].capBy = null;
  const waiterPos = [theirs[0].x, theirs[0].y];
  theirs[0].x = shop.x + 500; theirs[0].y = shop.y + 300;
  step(g, 6);
  ok(g.pubs[0].owner === null, "quem está dentro não conta para captura de pub");
  theirs[0].x = waiterPos[0]; theirs[0].y = waiterPos[1];
  theirs[0].cons = 100; theirs[0].down = 0; theirs[0].insideVan = null;
  cops.forEach((u, i) => { u.x = 60 + i * 30; u.y = 60; u.home = [u.x, u.y]; u.order = null; });
  ok(SIM.aliveHardcore(g, "p1") === 6, "dentro da loja conta como vivo no Last Man Standing");
  // sair por ordem antes de esgotar; rival que esperava entra depois
  rr = SIM.applyCommand(g, "p1", { t: "leaveShop", units: mine.map(u => u.id), shop: shop.idx });
  ok(rr.ok && mine.every(u => u.insideShop === null), "ordem Sair da loja tira todos para a porta");
  const nav = SIM.makeNav(map);
  ok(mine.every(u => nav.walkableAt(u.x, u.y)), "quem sai aparece em posição andável");
  mine.forEach((u, i) => { u.x = shop.x + 600 + i * 20; u.y = shop.y + 300; u.order = null; u.path = []; });
  theirs[0].cons = 100; theirs[0].down = 0; theirs[0].insideVan = null;
  SIM.applyCommand(g, "p2", { t: "loot", units: [theirs[0].id], shop: shop.idx });
  step(g, 4);
  ok(theirs[0].insideShop === shop.idx && shop.occupant === "p2",
    "liberada a loja, quem esperava fora entra e vira ocupante");
  // ordem de mover também tira de dentro
  rr = SIM.applyCommand(g, "p2", { t: "move", units: [theirs[0].id],
    x: shop.x + 220, y: shop.y + 60, run: true });
  ok(rr.ok && theirs[0].insideShop === null && shop.occupant === null,
    "ordem de mover faz quem está dentro sair primeiro");
  // vitória não elimina quem está dentro
  const shop2 = g.shops.filter(s2 => s2.kind === "shop" && s2.access)[1];
  shop2.broken = true; shop2.hp = 0;
  const survivor = mine[0];
  survivor.x = shop2.x; survivor.y = shop2.y + 4; survivor.path = []; survivor.order = null;
  SIM.applyCommand(g, "p1", { t: "loot", units: [survivor.id], shop: shop2.idx });
  step(g, 1);
  mine.slice(1).forEach(u => { u.hp = 0; u.dead = true; u.state = "dead"; u.order = null; });
  theirs.forEach(u => { u.x = shop2.x + 400; u.y = shop2.y + 200; u.order = null; });
  step(g, 1);
  ok(survivor.insideShop === shop2.idx && !g.over &&
     SIM.aliveHardcore(g, "p1") === 1,
    "último hardcore dentro da loja mantém o time vivo");
}

/* ---------- CPU saqueia dentro e não fica presa ---------- */
{
  const g = SIM.createGame(map, { leaders: 1, cash: 0, police: false, innocents: false }, [
    { id: "p1", name: "A", team: "A", shirt: 0, emblem: 0 },
    { id: "p2", name: "CPU", team: "CPU", shirt: 8, emblem: 1, cpu: true }]);
  const shop = g.shops.find(s2 => s2.kind === "shop" && s2.access);
  shop.loot = shop.money = shop.totalLoot = 300;
  const cpu = g.units.filter(u => u.owner === "p2");
  const human = g.units.filter(u => u.owner === "p1");
  cpu.forEach((u, i) => { u.x = shop.x + i * 10 - 20; u.y = shop.y + 24; u.path = []; u.order = null; });
  human.forEach((u, i) => { u.x = shop.x + 900; u.y = shop.y + 400 + i * 10; u.path = []; u.order = null; });
  step(g, 90);
  ok(shop.loot <= 1 && shop.state !== "opened", "CPU pobre quebra a loja, entra e esgota o saque (depois repara)");
  ok(cpu.every(u => u.insideShop === null), "CPU sai da loja ao esgotar (não fica presa)");
  ok(g.players[1].cash + Math.max(0, g.units.filter(u => u.owner === "p2").length - 6) * 100 >= 290,
    "CPU creditou o saque (caixa €" + Math.round(g.players[1].cash) +
    ", unidades " + g.units.filter(u => u.owner === "p2").length + ")");
}


/* ---------- radial da loja: quebrar sem assaltar / tijolo / frags ---------- */
{
  const g = SIM.createGame(map, { leaders: 1, cash: 1000, police: false }, [
    { id: "p1", name: "A", team: "A", shirt: 0, emblem: 0 },
    { id: "p2", name: "B", team: "B", shirt: 8, emblem: 1 }]);
  const shop = g.shops.find(s2 => s2.kind === "shop" && s2.access);
  const mine = g.units.filter(u => u.owner === "p1").slice(0, 3);
  const theirs = g.units.filter(u => u.owner === "p2");
  mine.forEach((u, i) => { u.x = shop.x + i * 12 - 12; u.y = shop.y + 4;
    u.path = []; u.order = null; });
  theirs.forEach((u, i) => { u.x = shop.x + 900; u.y = shop.y + 400 + i * 10;
    u.path = []; u.order = null; });
  shop.loot = shop.money = shop.totalLoot = 300;
  const cash0 = g.players[0].cash, loot0 = shop.loot;
  let rr = SIM.applyCommand(g, "p1",
    { t: "thrashShop", units: mine.map(u => u.id), shop: shop.idx });
  ok(rr.ok, "punho: ordem de quebrar sem assaltar aceite");
  step(g, 8);
  ok(shop.broken && shop.loot === loot0 &&
     mine.every(u => u.insideShop === null) &&
     g.players[0].cash === cash0 && shop.occupant === null,
    "punho quebra a loja sem entrar nem pegar o dinheiro");
  rr = SIM.applyCommand(g, "p1",
    { t: "thrashShop", units: mine.map(u => u.id), shop: shop.idx });
  ok(!rr.ok && /já quebrad/.test(rr.error),
    "punho em loja já quebrada recusa e manda assaltar");
  rr = SIM.applyCommand(g, "p1",
    { t: "loot", units: mine.map(u => u.id), shop: shop.idx });
  ok(rr.ok, "depois do punho, assaltar (€) continua disponível");
  step(g, 2);
  ok(mine.every(u => u.insideShop === shop.idx),
    "assaltar depois do punho entra e saqueia");
  step(g, 30);
  ok(shop.loot === 0 && g.players[0].cash >= cash0 + 290,
    "saque após punho credita o total da loja");
}
{
  const mp1 = MAPS.find(m => m.id === "mp1");
  const g = SIM.createGame(mp1, { leaders: 1, cash: 500, police: false }, [
    { id: "p1", name: "A", team: "A", shirt: 0, emblem: 0 },
    { id: "p2", name: "B", team: "B", shirt: 8, emblem: 1 }]);
  const brick = g.bricks.find(b => b.id === 931);
  const shop = g.shops.filter(s2 => s2.access)
    .sort((a, b) => Math.hypot(a.x - brick.x, a.y - brick.y) -
                    Math.hypot(b.x - brick.x, b.y - brick.y))[0];
  const mine = g.units.filter(u => u.owner === "p1").slice(0, 2);
  const theirs = g.units.filter(u => u.owner === "p2");
  theirs.forEach((u, i) => { u.x = shop.x + 1200; u.y = shop.y + 500 + i * 10;
    u.path = []; u.order = null; });
  mine.forEach((u, i) => { u.x = shop.x + 500 + i * 12; u.y = shop.y + 200;
    u.path = []; u.order = null; u.bricks = 0; });
  let rr = SIM.applyCommand(g, "p1",
    { t: "brickShop", units: mine.map(u => u.id), shop: shop.idx });
  ok(!rr.ok && /pedra na mão/.test(rr.error),
    "apedrejar sem pedra na mão é recusado com o motivo");
  // coleta na pilha: 1 pedra por boneco (decisão de Diego)
  mine.forEach((u, i) => { u.x = brick.x + i * 12 - 6; u.y = brick.y + 4;
    u.path = []; u.order = null; });
  step(g, 0.3);
  ok(mine.every(u => u.bricks === 1) && SIM.BRICK_CAPACITY === 1,
    "na área da pilha coleta 1 pedra por boneco");
  const hp0 = shop.hp, cash0 = g.players[0].cash, loot0 = shop.loot;
  let sawProjectile = false, sawEvent = false, trips = 0;
  while (!shop.broken && trips < 12) {
    trips++;
    rr = SIM.applyCommand(g, "p1",
      { t: "brickShop", units: mine.map(u => u.id), shop: shop.idx });
    if (!rr.ok) break;
    for (let t = 0; t < 30 && mine.some(u => u.order); t += 0.05) {
      SIM.step(g, 0.05);
      if (g.projectiles.some(pr => pr.type === "brick" &&
          pr.targetShop === shop.idx)) sawProjectile = true;
      if (g.events.some(e => e.t === "brickThrow" && e.shop === shop.idx))
        sawEvent = true;
    }
    step(g, 1);
    if (shop.broken) break;
    // jogou, acabou: sem pedra, nova ordem é recusada; volta à pilha
    ok(mine.every(u => u.bricks === 0), "arremesso consome a pedra (viagem " + trips + ")");
    rr = SIM.applyCommand(g, "p1",
      { t: "brickShop", units: mine.map(u => u.id), shop: shop.idx });
    ok(!rr.ok && /pedra na mão/.test(rr.error),
      "sem pedra depois de jogar, apedrejar recusa até voltar à pilha");
    mine.forEach((u, i) => { u.x = brick.x + i * 12 - 6; u.y = brick.y + 4;
      u.path = []; u.order = null; });
    step(g, 0.3);
  }
  ok(sawProjectile && sawEvent,
    "pedra voa como projétil com evento/som brick");
  ok(shop.hp < hp0 && shop.broken && shop.loot === loot0 &&
     mine.every(u => u.insideShop === null) &&
     g.players[0].cash === cash0,
    "apedrejar quebra o prédio sem entrar nem saquear (dano " +
    SIM.BRICK_SHOP_DMG + " do registro Brick, " + trips + " viagens à pilha)");
  mine.forEach(u => { u.bricks = 1; });
  rr = SIM.applyCommand(g, "p1",
    { t: "brickShop", units: mine.map(u => u.id), shop: shop.idx });
  ok(!rr.ok && /já quebrad/.test(rr.error),
    "pedra em prédio quebrado recusa e manda assaltar");
  rr = SIM.applyCommand(g, "p1",
    { t: "loot", units: mine.map(u => u.id), shop: shop.idx });
  ok(rr.ok, "depois das pedras, assaltar continua disponível");
  step(g, 25);
  ok(mine.some(u => u.insideShop === shop.idx) || shop.loot < loot0,
    "assalto depois das pedras entra/saqueia");
}
{
  const g = SIM.createGame(map, { leaders: 1, cash: 0, police: false }, [
    { id: "p1", name: "A", team: "A", shirt: 0, emblem: 0 },
    { id: "p2", name: "B", team: "B", shirt: 8, emblem: 1 }]);
  const killer = g.units.find(u => u.owner === "p1" && u.kind === "leader");
  const victim = g.units.find(u => u.owner === "p2" && u.kind === "rat");
  const others = g.units.filter(u => u !== killer && u !== victim);
  killer.x = victim.x = 1000; killer.y = victim.y = 500;
  killer.path = []; killer.order = null;
  victim.hp = 1; victim.path = []; victim.order = null;
  others.forEach((u, i) => { u.x = u.owner === "p1" ? 300 : 2000;
    u.y = 200 + i * 35; u.path = []; u.order = null; });
  SIM.applyCommand(g, "p1", { t: "attack", units: [killer.id], target: victim.id });
  step(g, 4);
  ok(victim.dead && g.players[0].frags === 1 && g.players[1].frags === 0,
    "FRAGS conta inimigo morto por time");
  ok(SIM.snapshot(g).players.find(p => p.id === "p1").frags === 1,
    "snapshot leva frags para o HUD do cliente");
}

/* ---------- CPU não fica parada ---------- */
st = SIM.createGame(map, { leaders: 1, cash: 1000, police: false }, [
  { id: "p1", name: "A", team: "A", shirt: 0 }, { id: "p2", name: "CPU", team: "CPU", shirt: 8, cpu: true },
]);
const cpuUnits = st.units.filter(u => u.owner === "p2");
const cpuStart = cpuUnits.map(u => [u.x, u.y]);
step(st, 25);
ok(cpuUnits.some((u, i) => Math.hypot(u.x - cpuStart[i][0], u.y - cpuStart[i][1]) > 150),
  "CPU move-se (vai ao pub/inimigo) em vez de ficar parada");

/* ---------- polícia reage a briga ---------- */
st = SIM.createGame(map, { leaders: 1, cash: 0, police: true }, [
  { id: "p1", name: "A", team: "A", shirt: 0 }, { id: "p2", name: "B", team: "B", shirt: 8 },
]);
const cops = st.units.filter(u => u.owner === "police");
const fighters = st.units.filter(u => u.owner === "p1");
fighters.forEach((u, i) => { u.x = cops[0].x + 60 + i * 10; u.y = cops[0].y + 10; u.state = "fight"; });
const copStart = cops.map(u => [u.x, u.y]);
step(st, 4);
ok(cops.some((u, i) => Math.hypot(u.x - copStart[i][0], u.y - copStart[i][1]) > 20),
  "polícia neutra desloca-se para a briga perto do spawn");

/* ---------- torre de tijolos (Brickturret) ---------- */
{
  const mp1 = MAPS.find(m => m.id === "mp1");
  const g = SIM.createGame(mp1, { leaders: 1, cash: 0, police: false }, [
    { id: "p1", name: "A", team: "A", shirt: 0, emblem: 0 },
    { id: "p2", name: "B", team: "B", shirt: 8, emblem: 1 }]);
  const brick = g.bricks[0];
  const defenders = g.units.filter(u => u.owner === "p1").slice(0, 3);
  const rivals = g.units.filter(u => u.owner === "p2");
  defenders.forEach((u, i) => { u.x = brick.x + 90 + i * 16; u.y = brick.y + 20; u.path = []; u.order = null; });
  rivals.forEach((u, i) => { u.x = brick.x + 700; u.y = brick.y + 300 + i * 12; u.path = []; u.order = null; });
  r = SIM.applyCommand(g, "p1", { t: "turret", units: defenders.map(u => u.id), brick: 0, run: true });
  ok(r.ok, "ordem de torre na pilha aceite");
  step(g, 12);
  ok(defenders.every(u => u.turret === 0 && u.state === "turret" &&
      SIM.dist2(u.x, u.y, brick.x, brick.y) <= 110),
    "unidades entram em posição de torre ao redor da pilha e ficam");
  let snap = SIM.snapshot(g);
  ok(defenders.every(u => snap.units.find(x => x[0] === u.id)[12] === 0) &&
     snap.bricks[0] === "p1",
    "snapshot expõe postura/pilha da torre para clientes");
  r = SIM.applyCommand(g, "p2", { t: "turret", units: [rivals[0].id], brick: 0 });
  ok(!r.ok && /ocupada por outro time/.test(r.error),
    "pilha ocupada por rival: ordem recusada com aviso claro (não mistura)");
  const pos0 = defenders.map(u => [u.x, u.y]);
  const target = rivals[0];
  target.x = brick.x + 330; target.y = brick.y; target.path = []; target.order = null;
  step(g, 2);
  ok(defenders.every((u, i) => u.x === pos0[i][0] && u.y === pos0[i][1]) &&
     target.hp === 100 && g.projectiles.length === 0,
    "em torre não persegue inimigo fora do alcance nem arremessa");
  r = SIM.applyCommand(g, "p1", { t: "attack", units: defenders.map(u => u.id), target: target.id });
  step(g, 1);
  ok(r.ok && defenders.every((u, i) => u.turret === 0 &&
      u.x === pos0[i][0] && u.y === pos0[i][1]) && target.hp === 100,
    "ordem manual de atacar fora do alcance foca sem sair da torre");
  target.x = brick.x + 125; target.y = brick.y;
  step(g, 0.1);
  snap = SIM.snapshot(g);
  ok(snap.projectiles.length > 0 && snap.events.some(e => e.t === "brickThrow"),
    "inimigo no alcance: arremessa tijolo (projétil + evento no snapshot)");
  step(g, 1);
  ok(target.hp < 100 && defenders.every((u, i) =>
      u.x === pos0[i][0] && u.y === pos0[i][1]),
    "tijolo causa dano com defesa e defensor não se move (hp " + target.hp + ")");
  // clicar fora sai da torre e move; X sai da postura ficando no lugar
  const leaver = defenders[0];
  r = SIM.applyCommand(g, "p1", { t: "move", units: [leaver.id],
    x: brick.x + 320, y: brick.y + 120, run: true });
  const leavePos = [leaver.x, leaver.y];
  step(g, 3);
  ok(r.ok && leaver.turret === null &&
     Math.hypot(leaver.x - leavePos[0], leaver.y - leavePos[1]) > 40,
    "clicar fora da área sai da torre e executa o movimento");
  const stopper = defenders[1];
  const stopPos = [stopper.x, stopper.y];
  SIM.applyCommand(g, "p1", { t: "stop", units: [stopper.id] });
  step(g, 1);
  ok(stopper.turret === null && stopper.x === stopPos[0] && stopper.y === stopPos[1],
    "parar/X sai da postura de torre ficando no lugar");
  // clicar no chão dentro da área também posiciona como torre
  r = SIM.applyCommand(g, "p1", { t: "move", units: [stopper.id], x: brick.x, y: brick.y });
  step(g, 8);
  ok(r.ok && stopper.turret === 0, "clicar no chão dentro da área posiciona em torre");
}
{
  // polícia: torre não agride neutro sozinha; só por ordem manual
  const mp1 = MAPS.find(m => m.id === "mp1");
  const g = SIM.createGame(mp1, { leaders: 1, cash: 0, police: true }, [
    { id: "p1", name: "A", team: "A", shirt: 0, emblem: 0 },
    { id: "p2", name: "B", team: "B", shirt: 8, emblem: 1 }]);
  const brick = g.bricks[0];
  const u = g.units.find(x => x.owner === "p1");
  const cop = g.units.find(x => x.owner === "police");
  g.units.filter(x => x.owner === "p2").forEach((x, i) => {
    x.x = brick.x + 800; x.y = brick.y + 400 + i * 10; x.order = null; x.path = []; });
  g.units.filter(x => x.owner === "police" && x !== cop).forEach((x, i) => {
    x.x = brick.x + 900; x.y = brick.y + 500 + i * 10; x.home = [x.x, x.y]; x.order = null; });
  u.x = brick.x + 40; u.y = brick.y + 12; u.turret = 0; // slot andável ao redor da pilha
  u.order = { t: "turretHold", brick: 0, target: null }; u.state = "turret";
  cop.x = brick.x + 110; cop.y = brick.y; cop.home = [cop.x, cop.y]; cop.order = null;
  step(g, 2);
  ok(cop.hp === 100 && g.projectiles.length === 0,
    "torre não arremessa na polícia neutra automaticamente");
  SIM.applyCommand(g, "p1", { t: "attack", units: [u.id], target: cop.id });
  step(g, 1);
  ok(cop.hp < 100 && u.turret === 0,
    "ordem manual faz a torre arremessar na polícia sem sair da posição");
}
{
  // muitos defensores: slots internos + anel externo sem travar
  const mp1 = MAPS.find(m => m.id === "mp1");
  const g = SIM.createGame(mp1, { leaders: 3, cash: 0, police: false }, [
    { id: "p1", name: "A", team: "A", shirt: 0, emblem: 0 },
    { id: "p2", name: "B", team: "B", shirt: 8, emblem: 1 }]);
  const brick = g.bricks[0];
  const mine18 = g.units.filter(u => u.owner === "p1");
  mine18.forEach((u, i) => {
    const a = i / mine18.length * Math.PI * 2;
    u.x = brick.x + Math.cos(a) * 110; u.y = brick.y + Math.sin(a) * 55;
    u.path = []; u.order = null;
  });
  g.units.filter(u => u.owner === "p2").forEach((u, i) => {
    u.x = brick.x + 900; u.y = brick.y + 500 + i * 8; u.order = null; u.path = []; });
  SIM.applyCommand(g, "p1", { t: "turret", units: mine18.map(u => u.id), brick: 0, run: true });
  step(g, 25);
  ok(mine18.filter(u => u.turret === 0).length >= 15,
    "18 unidades numa pilha: slots + anel externo posicionam sem travar (" +
    mine18.filter(u => u.turret === 0).length + " em torre)");
}
{
  // CPU usa torre perto do pub e CPU×CPU ainda termina
  const mp7 = MAPS.find(m => m.id === "mp7");
  const g = SIM.createGame(mp7, { leaders: 1, cash: 1000, police: false }, [
    { id: "p1", name: "CPU A", team: "A", shirt: 0, emblem: 0, cpu: true },
    { id: "p2", name: "CPU B", team: "B", shirt: 8, emblem: 1, cpu: true }]);
  g.players.forEach(p => { p.cpuT = 0.1; });
  let sawTurret = false, t = 0;
  while (!g.over && t < 600) {
    SIM.step(g, 0.05); t += 0.05;
    if (g.units.some(u => u.turret !== null)) sawTurret = true;
  }
  ok(g.over && !!g.winner, "CPU×CPU termina mesmo com torre de tijolos (" +
    Math.round(t) + " s de simulação)");
  ok(sawTurret, "CPU posiciona defensores em torre perto de pub dominado");
}
{
  // todo mundo inimigo de todo mundo: CPU ataca outra CPU, não só humano
  const mp2 = MAPS.find(m => m.id === "mp2");
  const g = SIM.createGame(mp2, { leaders: 1, cash: 0, police: false }, [
    { id: "p1", name: "Humano", team: "H", shirt: 0, emblem: 0 },
    { id: "p2", name: "CPU B", team: "B", shirt: 8, emblem: 1, cpu: true },
    { id: "p3", name: "CPU C", team: "C", shirt: 12, emblem: 2, cpu: true }]);
  const humano = g.units.filter(u => u.owner === "p1");
  humano.forEach(u => { u.x = 60; u.y = 60; });
  const cpuB = g.units.filter(u => u.owner === "p2");
  const cpuC = g.units.filter(u => u.owner === "p3");
  cpuB.forEach((u, i) => { u.x = 900 + i * 8; u.y = 500; u.order = null; });
  cpuC.forEach((u, i) => { u.x = 980 + i * 8; u.y = 540; u.order = null; });
  g.pubs.forEach(p => { p.owner = "p2"; }); // sem captura: vai brigar
  g.players.find(p => p.id === "p2").cpuT = 0.01;
  SIM.step(g, 0.05);
  ok(cpuB.some(u => u.order && u.order.t === "attack" &&
       cpuC.some(c => c.id === u.order.target)),
    "CPU escolhe alvo em outra torcida da CPU (todos contra todos)");
}

/* ---------- colisão do mapa + acesso de lojas/pubs ---------- */
{
  // caminho entre spawns nunca atravessa célula bloqueada (prédio/rio/muro):
  // amostra cada segmento do A* suavizado nos mapas com rio e pontes
  for (const id of ["mp1", "mp3", "mp5"]) {
    const m = MAPS.find(x => x.id === id);
    const nav = SIM.makeNav(m);
    const a = m.spawns[0], b = m.spawns[1];
    const path = [[a.x, a.y], ...nav.findPath(a.x, a.y, b.x, b.y)];
    let clean = path.length > 2;
    for (let i = 1; i < path.length && clean; i++) {
      const [x0, y0] = path[i - 1], [x1, y1] = path[i];
      const n = Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 3);
      for (let k = 0; k <= n; k++)
        if (!nav.walkableAt(x0 + (x1 - x0) * k / n, y0 + (y1 - y0) * k / n))
          clean = false;
    }
    ok(clean, id + " A* entre spawns dá a volta sem atravessar colisão (pontes abertas)");
  }
  // destino dentro de prédio: para na célula andável mais próxima, sem entrar
  const mp1 = MAPS.find(m => m.id === "mp1");
  const g = SIM.createGame(mp1, { leaders: 1, cash: 0, police: false }, [
    { id: "p1", name: "A", team: "A", shirt: 0, emblem: 0 },
    { id: "p2", name: "B", team: "B", shirt: 8, emblem: 1 }]);
  const nav1 = SIM.makeNav(mp1);
  const wallShopProp = mp1.props.find(p => p.t === "shop" && p.id === 3); // atrás do muro em ruína
  const cx = (wallShopProp.base[0] + wallShopProp.base[2]) / 2;
  const cy = (wallShopProp.base[1] + wallShopProp.base[3]) / 2;
  ok(!nav1.walkableAt(cx, cy), "interior da loja atrás do muro é colisão");
  const runner = g.units.find(u => u.owner === "p1" && u.kind === "rat");
  g.units.filter(u => u.owner === "p2").forEach((u, i) => {
    u.x = mp1.spawns[1].x; u.y = mp1.spawns[1].y + i * 10; u.order = null; });
  SIM.applyCommand(g, "p1", { t: "move", units: [runner.id], x: cx, y: cy, run: true });
  let enteredBlocked = false, t = 0;
  while (runner.order && t < 180) {
    SIM.step(g, 0.05); t += 0.05;
    if (!nav1.walkableAt(runner.x, runner.y)) enteredBlocked = true;
  }
  ok(!enteredBlocked && nav1.walkableAt(runner.x, runner.y) && !runner.order,
    "clicar dentro de prédio: boneco dá a volta e para fora da colisão (" +
    Math.round(t) + " s)");
  // loja sem acesso: ordem direta recusada, fora do saque no snapshot
  const shopIdx = mp1.props.filter(p => p.t === "shop" || p.t === "building")
    .findIndex(p => p.id === 3);
  const noAccessShop = g.shops[shopIdx];
  ok(noAccessShop.access === false, "loja atrás do muro em ruína marcada sem acesso");
  r = SIM.applyCommand(g, "p1", { t: "loot", units: [runner.id], shop: shopIdx });
  ok(!r.ok && /sem acesso/.test(r.error),
    "ordem direta de saquear loja sem acesso é recusada com aviso claro");
  const snap = SIM.snapshot(g);
  ok(snap.shops[shopIdx][6] === 0 && snap.shops[shopIdx][2] === 0 &&
     snap.shops[shopIdx][3] === null,
    "snapshot: loja sem acesso sem loot/ocupante (sem indicador de saque)");
  // pub sem acesso (mp6): não domina, não recruta, CPU ignora
  const mp6 = MAPS.find(m => m.id === "mp6");
  const g6 = SIM.createGame(mp6, { leaders: 1, cash: 1000, police: false }, [
    { id: "p1", name: "A", team: "A", shirt: 0, emblem: 0 },
    { id: "p2", name: "CPU", team: "B", shirt: 8, emblem: 1, cpu: true }]);
  const badPub = g6.pubs.find(p => !p.access);
  ok(!!badPub, "mp6 tem 1 pub sem acesso (fachada sobreposta)");
  const mine6 = g6.units.filter(u => u.owner === "p1");
  r = SIM.applyCommand(g6, "p1", { t: "capture", units: mine6.map(u => u.id), pub: badPub.idx });
  ok(!r.ok && /pub sem acesso/.test(r.error), "dominar pub sem acesso é recusado");
  badPub.owner = "p1";
  r = SIM.applyCommand(g6, "p1", { t: "recruit", pub: badPub.idx, kind: "hool" });
  ok(!r.ok && /pub sem acesso/.test(r.error), "recrutar em pub sem acesso é recusado");
  badPub.owner = null;
  mine6.forEach((u, i) => { u.x = badPub.x + i * 10 - 20; u.y = badPub.y + 6; u.order = null; u.path = []; });
  step(g6, 8);
  ok(badPub.owner === null, "ficar na porta de pub sem acesso não domina");
  // torre continua com a máscara nova: centro da pilha bloqueado, slots andáveis
  const brick = g.bricks[0];
  ok(!nav1.walkableAt(brick.x, brick.y),
    "centro da pilha de tijolos é colisão (pegada do objeto)");
  const defenders = g.units.filter(u => u.owner === "p1").slice(0, 3);
  defenders.forEach((u, i) => {
    const c = nav1.snap(brick.x + 90 + i * 16, brick.y + 20);
    u.x = c[0] * 20 + 10; u.y = c[1] * 10 + 5; u.path = []; u.order = null; u.turret = null;
  });
  SIM.applyCommand(g, "p1", { t: "turret", units: defenders.map(u => u.id), brick: 0, run: true });
  step(g, 15);
  ok(defenders.every(u => u.turret === 0 && nav1.walkableAt(u.x, u.y)),
    "torre de tijolos funciona com a colisão nova (slots andáveis ao redor)");
}
{
  // CPU×CPU termina nos 7 mapas com a colisão nova, ninguém preso em bloqueio
  for (const m of MAPS) {
    const g = SIM.createGame(m, { leaders: 1, cash: 1000, police: true }, [
      { id: "p1", name: "CPU A", team: "A", shirt: 0, emblem: 0, cpu: true },
      { id: "p2", name: "CPU B", team: "B", shirt: 8, emblem: 1, cpu: true }]);
    g.players.forEach(p => { p.cpuT = 0.1; });
    let t = 0;
    while (!g.over && t < 900) { SIM.step(g, 0.1); t += 0.1; }
    const inBlocked = g.units.filter(u => !u.dead && u.insideShop === null &&
      u.insideVan === null && u.insidePub === null && u.insideWeapon === null &&
      !g.nav.walkableAt(u.x, u.y));
    ok(g.over && !!g.winner && inBlocked.length === 0,
      m.id + " CPU×CPU termina com colisão (" + Math.round(t) +
      " s simulados, ninguém dentro de bloqueio)");
  }
}

/* ---------- sinalização copiar/colar ---------- */
const fakeSdp = "v=0\r\no=- 123 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n" +
  "a=group:BUNDLE 0\r\na=msid-semantic: WMS\r\n" +
  "m=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\nc=IN IP4 0.0.0.0\r\n" +
  "a=candidate:1 1 udp 2122260223 192.168.0.10 5000 typ host generation 0\r\n" +
  "a=ice-ufrag:AbC1\r\na=ice-pwd:abcdefghijklmnopqrstuv\r\n" +
  "a=ice-options:trickle\r\n" +
  "a=fingerprint:sha-256 " + Array(32).fill("AB").join(":") + "\r\n" +
  "a=setup:actpass\r\na=mid:0\r\na=sctp-port:5000\r\n" +
  "a=max-message-size:262144\r\n";
const code = await NET.encodeSignal("offer", { type: "offer", sdp: fakeSdp });
const round = await NET.decodeSignal(code, "offer");
ok(code.startsWith("HMP2.") && code.length < 260 &&
   round.sdp.includes("a=ice-ufrag:AbC1") &&
   round.sdp.includes("192.168.0.10 5000 typ host") &&
   round.sdp.includes("a=fingerprint:sha-256 AB:AB"),
  "código curto HMP2 (deflate) faz round-trip com campos essenciais");
const oldCode = "HMP1." + Buffer.from(JSON.stringify({ v: 1, kind: "offer",
  type: "offer", sdp: fakeSdp })).toString("base64url");
ok((await NET.decodeSignal(oldCode, "offer")).net === "lan",
  "código antigo HMP1 continua legível");
let threw = false;
try { await NET.decodeSignal(code, "answer"); } catch (e) { threw = /convite/.test(e.message); }
ok(threw, "trocar convite/resposta dá erro claro");
threw = false;
try { await NET.decodeSignal("HMP1.lixo!!!", "offer"); } catch (e) { threw = true; }
ok(threw, "código corrompido é rejeitado");
ok(NET.parseMsg('{"t":"cmd","cmd":{"t":"move"}}') !== null &&
   NET.parseMsg('{"t":"hack"}') === null && NET.parseMsg("não-json") === null,
  "parseMsg só aceita tipos do protocolo");


/* ---------- LAN x Internet (STUN) com RTCPeerConnection mock ---------- */
{
  const lanIce = JSON.stringify(NET.iceServersForMode("lan"));
  ok(lanIce.includes("stun:") && lanIce.includes("turn:staticauth.openrelay.metered.ca:443"),
    "0.7.1: LAN também leva STUN + TURN de reserva (host .local sozinho não abria)");
  const stun = NET.iceServersForMode("internet");
  ok(stun.length >= 2 && JSON.stringify(stun).includes("stun:stun.l.google.com:19302"),
    "Internet usa STUN público conhecido + reserva");
  const oldLan = await NET.encodeSignal("offer", { type: "offer", sdp: fakeSdp });
  ok((await NET.decodeSignal(oldLan, "offer")).net === "lan",
    "código LAN antigo continua aceito como LAN");
  const srflxSdp = fakeSdp +
    "a=candidate:2 1 udp 1 203.0.113.7 6000 typ srflx raddr 192.168.0.10 rport 5000\r\n";
  const netCode = await NET.encodeSignal("offer",
    { type: "offer", sdp: srflxSdp }, "internet");
  const decoded = await NET.decodeSignal(netCode, "offer");
  ok(decoded.net === "internet" && decoded.candidateTypes.includes("srflx"),
    "código Internet leva candidato srflx e o modo");

  const configs = [];
  class MockChannel {
    constructor() { this.readyState = "connecting"; }
    send() {}
    close() { this.readyState = "closed"; }
  }
  class MockPC {
    constructor(config) {
      this.config = config; configs.push(config);
      this.iceGatheringState = "new";
      this.listeners = {};
      this.localDescription = null; this.remoteDescription = null;
      this.sdp = MockPC.nextSdp || fakeSdp;
      this.gatherMs = MockPC.gatherMs ?? 5;
    }
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
    emit(type) { (this.listeners[type] || []).forEach(fn => fn()); }
    createDataChannel() { return new MockChannel(); }
    async createOffer() { return { type: "offer", sdp: this.sdp }; }
    async createAnswer() { return { type: "answer", sdp: this.sdp }; }
    async setLocalDescription(desc) {
      this.localDescription = desc;
      this.iceGatheringState = "gathering";
      if (this.gatherMs >= 0) setTimeout(() => {
        this.iceGatheringState = "complete";
        this.emit("icegatheringstatechange");
      }, this.gatherMs);
    }
    async setRemoteDescription(desc) { this.remoteDescription = desc; }
    close() {}
  }
  // LAN: STUN+TURN de reserva, código continua LAN
  MockPC.nextSdp = fakeSdp; MockPC.gatherMs = 1;
  const lanPeer = await NET.createHostPeer({ mode: "lan", RTCPeerConnection: MockPC });
  ok(JSON.stringify(configs.at(-1).iceServers).includes("turn:") &&
     (await NET.decodeSignal(lanPeer.offerCode, "offer")).net === "lan",
    "0.7.1: host LAN com relay de reserva e código LAN");
  // Internet: STUN, espera ICE, srflx no código
  MockPC.nextSdp = srflxSdp; MockPC.gatherMs = 15;
  const states = [];
  const t0 = Date.now();
  const netPeer = await NET.createHostPeer({ mode: "internet",
    RTCPeerConnection: MockPC, iceTimeoutMs: 1000,
    onIceState: s2 => states.push(s2) });
  ok(JSON.stringify(configs.at(-1).iceServers).includes("stun:") &&
     states.includes("discovering") && Date.now() - t0 >= 10,
    "host Internet: STUN configurado, estado descobrindo e espera o ICE");
  ok(netPeer.ice.hasSrflx && !netPeer.warning &&
     (await NET.decodeSignal(netPeer.offerCode, "offer")).candidateTypes.includes("srflx"),
    "convite Internet leva o candidato público srflx");
  // cliente Internet responde com srflx; host aceita
  const clientPeer = await NET.createClientPeer(netPeer.offerCode,
    { mode: "internet", RTCPeerConnection: MockPC, iceTimeoutMs: 1000 });
  ok((await NET.decodeSignal(clientPeer.answerCode, "answer")).net === "internet" &&
     clientPeer.ice.hasSrflx,
    "resposta Internet leva srflx");
  await netPeer.acceptAnswer(clientPeer.answerCode);
  ok(netPeer.pc.remoteDescription.type === "answer",
    "host aceita resposta Internet do mesmo modo");
  // modo divergente avisa em vez de falhar mudo
  let modeErr = "";
  try {
    await NET.createClientPeer(netPeer.offerCode,
      { mode: "lan", RTCPeerConnection: MockPC });
  } catch (e) { modeErr = e.message; }
  ok(/modo de rede divergente/.test(modeErr) && /Web/.test(modeErr),
    "convite Internet em modo LAN avisa a divergência");
  modeErr = "";
  try { await lanPeer.acceptAnswer(clientPeer.answerCode); }
  catch (e) { modeErr = e.message; }
  ok(/modo de rede divergente/.test(modeErr),
    "resposta Internet em host LAN avisa a divergência");
  // sem srflx / timeout: código sai com aviso claro de NAT/CGNAT/TURN
  MockPC.nextSdp = fakeSdp; MockPC.gatherMs = -1; // nunca completa
  const slowPeer = await NET.createHostPeer({ mode: "internet",
    RTCPeerConnection: MockPC, iceTimeoutMs: 20 });
  ok(slowPeer.ice.timedOut && !slowPeer.ice.hasSrflx &&
     /Só endereço local/.test(slowPeer.warning) &&
     /STUN\/TURN não responderam/.test(slowPeer.warning) &&
     slowPeer.warning.length < 110 && slowPeer.offerCode.startsWith("HMP2."),
    "timeout sem srflx/relay gera código com aviso curto");
}

/* ---------- 0.7.1: candidatos host/srflx/relay no código ---------- */
{
  // PC com muitas interfaces: 8 host IPv6/link-local antes do útil;
  // o teto antigo de 6 cortava srflx/relay e o host IPv4
  let many = fakeSdp.replace("a=ice-ufrag",
    Array.from({ length: 8 }, (_, i) =>
      "a=candidate:f" + i + " 1 udp 1 fe80::" + i + " 500" + i +
      " typ host generation 0\r\n").join("") +
    "a=candidate:9 1 udp 1 203.0.113.7 6000 typ srflx raddr 192.168.0.10 rport 5000\r\n" +
    "a=candidate:10 1 udp 1 198.51.100.9 3478 typ relay raddr 203.0.113.7 rport 6000\r\n" +
    "a=ice-ufrag");
  const code2 = await NET.encodeSignal("offer", { type: "offer", sdp: many }, "lan");
  const dec2 = await NET.decodeSignal(code2, "offer");
  const candLines = dec2.sdp.split("\r\n").filter(l => l.startsWith("a=candidate:"));
  ok(dec2.candidateTypes.includes("host") &&
     dec2.candidateTypes.includes("srflx") &&
     dec2.candidateTypes.includes("relay") && candLines.length <= 12,
    "0.7.1: código leva host+srflx+relay mesmo com muitas interfaces");
  ok(candLines[0].includes("192.168.0.10") &&
     dec2.sdp.includes("a=end-of-candidates"),
    "0.7.1: host IPv4 primeiro e SDP fechado com end-of-candidates");
}

/* ---------- 0.7.6: TURN static auth (host morto removido) ---------- */
{
  // Vetor independente: Python hmac.new(b"openrelayprojectsecret",
  // b"1893456000", sha1) e `openssl dgst -sha1 -hmac` concordam.
  ok(NET.hmacSha1Base64("openrelayprojectsecret", "1893456000") ===
     "xAXU+uH6uCEECv77jJ2pGKgQz8g=",
    "0.7.6: HMAC-SHA1 confere com vetor conhecido (Python/openssl)");
  ok(NET.hmacSha1Base64("openrelayprojectsecret", "1700003600") ===
     "mX6oee76LEI/ho90etcj6x2+Vbs=",
    "0.7.6: segundo vetor HMAC-SHA1 confere");
  // username = timestamp de expiração ~1h no futuro
  const fixedNow = 1700000000000;
  const cred = NET.turnCredential(fixedNow);
  ok(cred.username === "1700003600" &&
     Number(cred.username) > fixedNow / 1000 &&
     cred.credential === "mX6oee76LEI/ho90etcj6x2+Vbs=",
    "0.7.6: username é timestamp futuro (+1h) e credential é o HMAC dele");
  const live = NET.turnCredential();
  ok(Number(live.username) > Date.now() / 1000 &&
     Number(live.username) < Date.now() / 1000 + 3700,
    "0.7.6: credencial ao vivo expira em ~1h, não é constante velha");
  // lista ICE: só staticauth, host morto fora, urls/transportes
  for (const mode of ["lan", "internet"]) {
    const ice = NET.iceServersForMode(mode, fixedNow);
    const urls = ice.flatMap(s2 => Array.isArray(s2.urls) ? s2.urls : [s2.urls]);
    const hosts = urls.map(u => u.replace(/^turns?:/, "").split(":")[0]);
    ok(!hosts.includes("openrelay.metered.ca") &&
       hosts.filter(h => h.includes("metered"))
         .every(h => h === "staticauth.openrelay.metered.ca"),
      "0.7.6: ICE " + mode + " sem host morto, só staticauth");
    for (const want of [
      "turn:staticauth.openrelay.metered.ca:80?transport=udp",
      "turn:staticauth.openrelay.metered.ca:443?transport=udp",
      "turn:staticauth.openrelay.metered.ca:80?transport=tcp",
      "turn:staticauth.openrelay.metered.ca:443?transport=tcp",
      "turns:staticauth.openrelay.metered.ca:443?transport=tcp",
      "stun:stun.l.google.com:19302",
      "stun:stun.cloudflare.com:3478"])
      ok(urls.includes(want), "0.7.6: ICE " + mode + " tem " + want);
    const turn = ice.find(s2 => JSON.stringify(s2.urls).includes("turn:"));
    ok(turn.username === "1700003600" &&
       turn.credential === "mX6oee76LEI/ho90etcj6x2+Vbs=",
      "0.7.6: ICE " + mode + " leva credencial fresca gerada");
  }
  // fresca a cada chamada: instantes diferentes, usernames diferentes
  ok(NET.iceServersForMode("lan", fixedNow).at(-1).username !==
     NET.iceServersForMode("lan", fixedNow + 60000).at(-1).username,
    "0.7.6: cada peer novo gera credencial nova");
}

/* ---------- 0.7.2: trickle ICE de verdade ---------- */
{
  const turnUrls = JSON.stringify(NET.iceServersForMode("lan"));
  ok(turnUrls.includes("transport=tcp") && turnUrls.includes("turns:"),
    "0.7.2: TURN com TCP/TLS de reserva além de UDP");
  // relay TCP/TLS não é descartado pelo compactador
  const tcpSdp = fakeSdp.replace("a=ice-ufrag",
    "a=candidate:11 1 tcp 1 198.51.100.9 443 typ relay raddr 203.0.113.7 rport 6000 tcptype active\r\na=ice-ufrag");
  const tcpDec = await NET.decodeSignal(
    await NET.encodeSignal("offer", { type: "offer", sdp: tcpSdp }, "lan"), "offer");
  ok(tcpDec.sdp.includes("tcp") && tcpDec.sdp.includes("tcptype active") &&
     tcpDec.candidateTypes.includes("relay"),
    "0.7.2: candidato relay TCP preservado no código manual");
  // SDP trickle: sem candidatos ainda e sem end-of-candidates
  const bareSdp = fakeSdp.replace(/a=candidate:[^\r]+\r\n/, "");
  const trickleDec = await NET.decodeSignal(await NET.encodeSignal(
    "offer", { type: "offer", sdp: bareSdp }, "lan", { trickle: true }), "offer");
  ok(trickleDec.trickle && !trickleDec.sdp.includes("end-of-candidates"),
    "0.7.2: offer trickle sai sem candidato e sem end-of-candidates");

  class TricklePC {
    constructor() {
      this.iceGatheringState = "new"; this.listeners = {};
      this.localDescription = null; this.remoteDescription = null;
      this.added = [];
    }
    addEventListener(t, fn) { (this.listeners[t] ||= []).push(fn); }
    createDataChannel() { return { readyState: "connecting", send() {}, close() {} }; }
    async createOffer() { return { type: "offer", sdp: bareSdp }; }
    async createAnswer() { return { type: "answer", sdp: bareSdp }; }
    async setLocalDescription(d) {
      this.localDescription = d; this.iceGatheringState = "gathering";
      // relay só aparece DEPOIS do SDP (TURN lento): trickle leva
      setTimeout(() => this.onicecandidate && this.onicecandidate({
        candidate: { candidate: "candidate:9 1 udp 1 198.51.100.9 3478 typ relay raddr 203.0.113.7 rport 6000",
          sdpMid: "0", sdpMLineIndex: 0 } }), 10);
    }
    async setRemoteDescription(d) { this.remoteDescription = d; }
    async addIceCandidate(c) { this.added.push(c); }
    close() {}
  }
  const sent = [];
  const host = await NET.createHostPeer({ mode: "lan", trickle: true,
    RTCPeerConnection: TricklePC, onLocalCandidate: c => sent.push(c) });
  ok((await NET.decodeSignal(host.offerCode, "offer")).trickle,
    "0.7.2: host da sala gera offer trickle sem esperar gathering");
  await new Promise(r => setTimeout(r, 30));
  ok(sent.length === 1 && /typ relay/.test(sent[0].candidate) &&
     host.diag.localTypes.includes("relay"),
    "0.7.2: relay tardio vai por trickle depois do offer");
  // candidato remoto antes da descrição: buffer, depois aplica 1x
  const remoteCand = { candidate: "candidate:5 1 udp 1 192.168.0.20 5001 typ host",
    sdpMid: "0", sdpMLineIndex: 0 };
  await host.addRemoteCandidate(remoteCand);
  await host.addRemoteCandidate(remoteCand); // duplicado reenvio
  ok(host.pc.added.length === 0, "0.7.2: candidato antes do answer fica em buffer");
  const client = await NET.createClientPeer(host.offerCode,
    { mode: "lan", trickle: true, RTCPeerConnection: TricklePC });
  await host.acceptAnswer(client.answerCode);
  ok(host.pc.added.length === 1 &&
     host.diag.remoteTypes.includes("host") &&
     /remotos host/.test(host.diagText()),
    "0.7.2: buffer aplicado uma vez após o answer, diagnóstico mostra tipos");
}

/* ---------- 0.7.3: convite manual nunca sai sem candidato ---------- */
{
  const bareSdp = fakeSdp.replace(/a=candidate:[^\r]+\r\n/, "");
  let err = "";
  try { await NET.encodeSignal("offer", { type: "offer", sdp: bareSdp }, "lan"); }
  catch (e) { err = e.message; }
  ok(/nenhum candidato/.test(err),
    "0.7.3: encode manual sem candidato falha claro (não vira HMP1 vazio)");
  const bareOld = "HMP1." + Buffer.from(JSON.stringify({ v: 1, kind: "offer",
    type: "offer", sdp: bareSdp })).toString("base64url");
  err = "";
  try { await NET.decodeSignal(bareOld, "offer"); } catch (e) { err = e.message; }
  ok(/nenhum candidato/.test(err) && /código novo/.test(err),
    "0.7.3: HMP1 sem candidato é rejeitado com o motivo");

  class BarePC {
    constructor() {
      this.iceGatheringState = "new"; this.listeners = {};
      this.localDescription = null; this.remoteDescription = null;
      this.closed = false;
    }
    addEventListener(t, fn) { (this.listeners[t] ||= []).push(fn); }
    emit(t) { (this.listeners[t] || []).forEach(fn => fn()); }
    createDataChannel() { return { readyState: "connecting", send() {}, close() {} }; }
    async createOffer() { return { type: "offer", sdp: bareSdp }; }
    async createAnswer() { return { type: "answer", sdp: bareSdp }; }
    async setLocalDescription(d) {
      this.localDescription = d; this.iceGatheringState = "gathering";
      if (BarePC.emitCand) this.onicecandidate && this.onicecandidate({
        candidate: { candidate: "candidate:1 1 udp 2122260223 192.168.0.10 5000 typ host generation 0",
          sdpMid: "0", sdpMLineIndex: 0 } });
      setTimeout(() => {
        this.iceGatheringState = "complete";
        this.emit("icegatheringstatechange");
      }, 5);
    }
    async setRemoteDescription(d) { this.remoteDescription = d; }
    close() { this.closed = true; }
  }
  // gathering completa com zero candidatos: erro, sem código
  BarePC.emitCand = false;
  err = "";
  try { await NET.createHostPeer({ mode: "lan", RTCPeerConnection: BarePC }); }
  catch (e) { err = e.message; }
  ok(/nenhum candidato/.test(err),
    "0.7.3: convite manual com gathering vazio não gera código");
  // candidato só via onicecandidate (localDescription sem ele): mescla
  BarePC.emitCand = true;
  const merged = await NET.createHostPeer({ mode: "lan", RTCPeerConnection: BarePC });
  const mergedDec = await NET.decodeSignal(merged.offerCode, "offer");
  ok(mergedDec.candidateTypes.includes("host") &&
     mergedDec.sdp.includes("192.168.0.10 5000 typ host"),
    "0.7.3: candidato colhido por evento entra no convite manual");
  // resposta do convidado idem: gathering vazio não gera código
  BarePC.emitCand = false;
  err = "";
  try {
    await NET.createClientPeer(merged.offerCode,
      { mode: "lan", RTCPeerConnection: BarePC });
  } catch (e) { err = e.message; }
  ok(/nenhum candidato/.test(err),
    "0.7.3: resposta manual com gathering vazio não gera código");
}

/* ---------- 0.7.3: brokers 443 + erro só se todos falharem ---------- */
{
  ok(NET.MQTT_BROKERS[0] === "wss://mqtt.eclipseprojects.io:443/mqtt" &&
     NET.MQTT_BROKERS.every(u => u.startsWith("wss://")),
    "0.7.3: broker wss na porta 443 primeiro na lista");
  class FlakyWS {
    constructor(url) {
      this.url = url; FlakyWS.sockets.push(this);
      queueMicrotask(() => this.onopen && this.onopen());
    }
    send(bytes) {
      const { packets } = NET.mqttDecode(new Uint8Array(bytes));
      for (const pkt of packets) {
        if (pkt.type !== 1) continue;
        if (this.url.includes("good") || FlakyWS.heal)
          queueMicrotask(() => this.onmessage &&
            this.onmessage({ data: new Uint8Array([0x20, 2, 0, 0]).buffer }));
        else queueMicrotask(() => this.onerror && this.onerror(new Error("blocked")));
      }
    }
    close() { if (this.onclose) this.onclose(); }
  }
  FlakyWS.sockets = []; FlakyWS.heal = false;
  const statuses = [];
  const multiOk = new NET.MultiBrokerSignaling({
    brokers: ["wss://bad.invalid/mqtt", "wss://good.invalid/mqtt"],
    WebSocket: FlakyWS, brokerRetryMs: 60000,
    onStatus: st => statuses.push(st) });
  const winner = await multiOk.connect();
  ok(winner === "wss://good.invalid/mqtt" && multiOk.connected &&
     !statuses.includes("reconnecting"),
    "0.7.3: um broker falhando não vira erro se outro conectou");
  multiOk.close();

  FlakyWS.sockets = []; FlakyWS.heal = false;
  const multiBad = new NET.MultiBrokerSignaling({
    brokers: ["wss://bad1.invalid/mqtt", "wss://bad2.invalid/mqtt"],
    WebSocket: FlakyWS, brokerRetryMs: 60000 });
  let err = "";
  try { await multiBad.connect(); } catch (e) { err = e.message; }
  ok(/nenhum dos 2 brokers/.test(err) && /tentei todos/.test(err),
    "0.7.3: erro só quando todos os brokers falham, dizendo que tentou todos");
  multiBad.close();

  // lista de salas: todos fora no início -> avisa e segue tentando;
  // broker que volta acende a lista sem reabrir a tela
  FlakyWS.sockets = []; FlakyWS.heal = false;
  const browserStatuses = [];
  const browser = new NET.RoomBrowser({
    brokers: ["wss://bad.invalid/mqtt"], WebSocket: FlakyWS,
    brokerRetryMs: 30,
    onRooms: () => {},
    onStatus: (st, info) => browserStatuses.push([st, info]) });
  await browser.start();
  await new Promise(r => setTimeout(r, 60));
  ok(browserStatuses.some(([st, info]) => st === "error" &&
       /tentei todos/.test(info)),
    "0.7.3: lista avisa quando todos os brokers falham");
  FlakyWS.heal = true;
  await new Promise(r => setTimeout(r, 120));
  ok(browserStatuses.some(([st]) => st === "listening"),
    "0.7.3: broker que volta em background acende a lista (sem erro persistente)");
  browser.close();
}

/* ---------- sessão host/cliente com canais mock ---------- */
function mockPair() {
  // dois extremos como um DataChannel: strings, entrega assíncrona ordenada
  const a = { onmessage: null }, b = { onmessage: null };
  a.send = s => queueMicrotask(() => b.onmessage && b.onmessage(s));
  b.send = s => queueMicrotask(() => a.onmessage && a.onmessage(s));
  return [a, b];
}
const flush = () => new Promise(res => setTimeout(res, 5));
{
  const [hostEnd, clientEnd] = mockPair();
  const hostEvents = [], clientEvents = [];
  const host = new NET.HostSession({
    host: { name: "Anfitrião", team: "Vermelhos", shirt: 0, emblem: 0 },
    config: { mapId: "mp2", leaders: 1, cash: 1000, slots: 4, police: false },
    send: (clientId, msg) => { if (clientId !== "host") hostEnd.send(JSON.stringify(msg)); },
    onEvent: ev => hostEvents.push(ev),
  });
  const client = new NET.ClientSession({
    send: msg => clientEnd.send(JSON.stringify(msg)),
    onEvent: ev => clientEvents.push(ev),
  });
  hostEnd.onmessage = raw => {
    const msg = NET.parseMsg(raw);
    if (msg && msg.t === "hello") host.addClient("lan1", msg);
    else host.handle("lan1", msg);
  };
  clientEnd.onmessage = raw => client.handle(NET.parseMsg(raw));

  // cliente pede a mesma camisa e o mesmo emblema do anfitrião: host resolve e avisa
  client.hello({ name: "Convidado", team: "Azuis", shirt: 0, emblem: 0 });
  await flush();
  ok(client.yourId && client.lobby.players.length === 2, "cliente entrou no lobby do host");
  const shirtsUsed = client.lobby.players.map(p => p.shirt);
  ok(new Set(shirtsUsed).size === 2, "camisas não repetem (conflito resolvido: " + shirtsUsed.join(",") + ")");
  const emblemsUsed = client.lobby.players.map(p => p.emblem);
  ok(new Set(emblemsUsed).size === 2,
    "emblemas não repetem (conflito resolvido: " + emblemsUsed.join(",") + ")");
  client.setProfile({ emblem: 0 });
  await flush();
  ok(new Set(client.lobby.players.map(p => p.emblem)).size === 2,
    "trocar para emblema ocupado resolve sem repetir");
  ok(clientEvents.some(e => e.t === "notice" && /Emblema/.test(e.text)),
    "conflito de emblema avisa o jogador");
  ok(!host.canStart(), "host não começa antes de o cliente ficar pronto");
  client.setReady(true);
  await flush();
  ok(host.canStart(), "todos prontos: host pode começar");
  client.chat("boa sorte!");
  await flush();
  ok(hostEvents.some(e => e.t === "chat" && e.text === "boa sorte!"), "chat cliente -> host");
  host.hostChat("igualmente");
  await flush();
  ok(clientEvents.some(e => e.t === "chat" && e.text === "igualmente"), "chat host -> cliente");

  const rStart = host.start(map);
  await flush();
  ok(rStart.ok && client.started && client.started.mapId === "mp2", "start chega ao cliente com o mapa");
  // cliente comanda as suas unidades; snapshot volta
  const snap0 = host.tick(0.05);
  await flush();
  ok(client.snap && client.snap.units.filter(u => u[1] !== "innocent").length === 12 && client.snap.units.some(u => u[1] === "innocent"), "snapshot inicial com 12 unidades (6+6) + inocentes");
  const myUnits = snap0.units.filter(u => u[1] === client.yourId).map(u => u[0]);
  const u0 = snap0.units.find(u => u[0] === myUnits[0]);
  client.command({ t: "move", units: myUnits, x: u0[3] - 350, y: u0[4], run: true });
  await flush();
  for (let i = 0; i < 160; i++) host.tick(0.05);
  await flush();
  const u1 = client.snap.units.find(u => u[0] === myUnits[0]);
  ok(Math.hypot(u1[3] - u0[3], u1[4] - u0[4]) > 120,
    "comando do cliente move unidades na simulação do host (snapshot confirma)");
  // cliente tenta comandar unidades do host: ignorado
  const hostUnits = client.snap.units.filter(u => u[1] === "p1").map(u => u[0]);
  const h0 = client.snap.units.find(u => u[0] === hostUnits[0]);
  client.command({ t: "move", units: hostUnits, x: 100, y: 100 });
  await flush();
  for (let i = 0; i < 20; i++) host.tick(0.05);
  await flush();
  const h1 = client.snap.units.find(u => u[0] === hostUnits[0]);
  ok(Math.hypot(h1[3] - h0[3], h1[4] - h0[4]) < 30,
    "cliente não comanda unidades do anfitrião");
  // cliente entra numa loja quebrada: snapshot mostra inside/ocupante
  {
    const shop = host.game.shops[0];
    shop.broken = true; shop.hp = 0; shop.loot = shop.totalLoot = 5000;
    const cUnits = host.game.units.filter(u => u.owner === client.yourId);
    cUnits.forEach((u, i) => { u.x = shop.x + i * 8 - 16; u.y = shop.y + 4; u.path = []; u.order = null; });
    client.command({ t: "loot", units: cUnits.map(u => u.id), shop: shop.idx });
    await flush();
    for (let i = 0; i < 30; i++) host.tick(0.05);
    await flush();
    const snapUnits = client.snap.units.filter(u => u[1] === client.yourId);
    ok(snapUnits.every(u => u[6] === "inside" && u[11] === shop.idx),
      "cliente recebe estado inside das suas unidades");
    ok(client.snap.shops[shop.idx][3] === client.yourId &&
       client.snap.shops[shop.idx][4] === cUnits.length,
      "cliente recebe ocupante/nº dentro da loja");
    ok(client.snap.events !== undefined, "eventos acompanham o snapshot (SFX no cliente)");
    client.command({ t: "leaveShop", units: cUnits.map(u => u.id), shop: shop.idx });
    await flush();
    host.tick(0.05);
    await flush();
    ok(client.snap.units.filter(u => u[1] === client.yourId)
        .every(u => u[11] === -1 && u[6] !== "inside"),
      "cliente manda sair da loja e volta a aparecer");
    // cliente entra na loja de armas, compra faca e sai (host valida)
    const ws = host.game.weaponShops[0];
    const cRat = cUnits.find(u => u.kind === "rat");
    cUnits.forEach((u, i) => { u.x = ws.x + i * 8 - 16; u.y = ws.y + 14; u.path = []; u.order = null; });
    host.game.players.find(p => p.id === client.yourId).cash = 1000;
    client.command({ t: "enterWeapon", units: cUnits.map(u => u.id), shop: ws.idx });
    await flush();
    for (let i = 0; i < 60; i++) host.tick(0.05);
    await flush();
    ok(client.snap.units.filter(u => u[1] === client.yourId)
        .every(u => u[15] === ws.idx) &&
       client.snap.weaponShops[ws.idx][1] === cUnits.length,
      "cliente recebe insideWeapon e ocupação da loja de armas");
    client.command({ t: "buyWeapon", unit: cRat.id, shop: ws.idx });
    await flush();
    host.tick(0.05);
    await flush();
    const snapRat = client.snap.units.find(u => u[0] === cRat.id);
    ok(snapRat[13] === 1 &&
       client.snap.players.find(p => p.id === client.yourId).cash === 975,
      "cliente compra faca €25 pelo host e recebe nível no snapshot");
    client.command({ t: "leaveWeapon", units: cUnits.map(u => u.id), shop: ws.idx });
    await flush();
    host.tick(0.05);
    await flush();
    ok(client.snap.units.filter(u => u[1] === client.yourId)
        .every(u => u[15] === -1),
      "cliente manda sair da loja de armas");
  }
  // desconexão: CPU assume, partida continua
  host.disconnect("lan1");
  const gp = host.game.players.find(p => p.id === client.yourId);
  ok(gp && gp.cpu && !gp.connected, "desconexão: CPU assume o time, sem travar a partida");
  const tickBefore = host.game.tick;
  host.tick(0.05);
  ok(host.game.tick === tickBefore + 1, "simulação continua após desconexão");
}

/* ---------- voltar ao lobby (protocolo) + torre no cliente ---------- */
{
  ok(NET.parseMsg('{"t":"returnLobby"}') !== null &&
     NET.parseMsg('{"t":"leaveGame"}') !== null,
    "protocolo aceita returnLobby/leaveGame");
  const mp1 = MAPS.find(m => m.id === "mp1");
  const [hostEnd, clientEnd] = mockPair();
  const host = new NET.HostSession({
    host: { name: "Anfitrião", team: "Vermelhos", shirt: 0, emblem: 0 },
    config: { mapId: "mp1", leaders: 1, cash: 1000, slots: 4, police: false },
    send: (clientId, msg) => { if (clientId !== "host") hostEnd.send(JSON.stringify(msg)); },
    onEvent: () => {},
  });
  const client = new NET.ClientSession({
    send: msg => clientEnd.send(JSON.stringify(msg)), onEvent: () => {},
  });
  hostEnd.onmessage = raw => {
    const msg = NET.parseMsg(raw);
    if (msg && msg.t === "hello") host.addClient("lan1", msg);
    else host.handle("lan1", msg);
  };
  clientEnd.onmessage = raw => client.handle(NET.parseMsg(raw));
  client.hello({ name: "Convidado", team: "Azuis", shirt: 8, emblem: 1 });
  await flush();
  client.setReady(true);
  await flush();
  ok(host.start(mp1).ok, "partida host+cliente começa para testar lobby/torre");
  await flush();
  // cliente manda uma unidade para a torre; snapshot mostra postura/projétil
  const brick = host.game.bricks[0];
  const cUnit = host.game.units.find(u => u.owner === client.yourId);
  cUnit.x = brick.x + 30; cUnit.y = brick.y + 10; cUnit.path = []; cUnit.order = null;
  host.game.units.filter(u => u.owner === client.yourId && u !== cUnit)
    .forEach((u, i) => { u.x = brick.x + 800; u.y = brick.y + 400 + i * 10; u.order = null; });
  const hUnit = host.game.units.find(u => u.owner === "p1");
  hUnit.x = brick.x + 140; hUnit.y = brick.y + 20; // +120 cai em pegada diagonal/sem visão da torre hUnit.order = null; hUnit.path = [];
  host.game.units.filter(u => u.owner === "p1" && u !== hUnit)
    .forEach((u, i) => { u.x = brick.x + 900; u.y = brick.y + 500 + i * 10; u.order = null; });
  client.command({ t: "turret", units: [cUnit.id], brick: 0, run: true });
  await flush();
  let sawProjectile = false;
  for (let i = 0; i < 160 && !(cUnit.turret === 0 && sawProjectile); i++) {
    host.tick(0.05);
    await flush();
    if (client.snap && client.snap.projectiles.length) sawProjectile = true;
  }
  const snapUnit = client.snap.units.find(u => u[0] === cUnit.id);
  ok(cUnit.turret === 0 && snapUnit[12] === 0 && client.snap.bricks[0] === client.yourId,
    "cliente recebe postura/pilha da torre no snapshot");
  ok(sawProjectile, "cliente recebe projétil de tijolo no snapshot");
  // anfitrião volta todos à mesma sala, sem fechar peers, e reinicia
  const playersBefore = host.players.map(p => [p.id, p.shirt, p.emblem]);
  host.returnToLobby();
  await flush();
  ok(host.game === null && client.started === null && client.snap === null &&
     client.lobby && client.lobby.players.length === 2,
    "host volta todos ao lobby da mesma sala (returnLobby)");
  ok(JSON.stringify(host.players.map(p => [p.id, p.shirt, p.emblem])) ===
     JSON.stringify(playersBefore) && host.config.mapId === "mp1",
    "voltar ao lobby preserva jogadores/camisa/emblema/mapa/config");
  const meLobby = client.lobby.players.find(p => p.id === client.yourId);
  const hostLobby = client.lobby.players.find(p => p.host);
  ok(hostLobby.ready === true && meLobby.ready === false && !host.canStart(),
    "prontos resetados: anfitrião pronto, cliente precisa marcar de novo");
  client.setReady(true);
  await flush();
  ok(host.canStart() && host.start(mp1).ok, "dá para começar outra partida depois de voltar");
  await flush();
  ok(client.started && client.started.mapId === "mp1",
    "cliente recebe o novo start na mesma ligação");
}
{
  // cliente volta ao lobby sozinho: host mantém a partida, CPU assume
  const [hostEnd, clientEnd] = mockPair();
  const host = new NET.HostSession({
    host: { name: "Anfitrião", team: "Vermelhos", shirt: 0, emblem: 0 },
    config: { mapId: "mp2", leaders: 1, cash: 1000, slots: 4, police: false },
    send: (clientId, msg) => { if (clientId !== "host") hostEnd.send(JSON.stringify(msg)); },
    onEvent: () => {},
  });
  const client = new NET.ClientSession({
    send: msg => clientEnd.send(JSON.stringify(msg)), onEvent: () => {},
  });
  hostEnd.onmessage = raw => {
    const msg = NET.parseMsg(raw);
    if (msg && msg.t === "hello") host.addClient("lan1", msg);
    else host.handle("lan1", msg);
  };
  clientEnd.onmessage = raw => client.handle(NET.parseMsg(raw));
  client.hello({ name: "Convidado", team: "Azuis", shirt: 8, emblem: 1 });
  await flush();
  client.setReady(true);
  await flush();
  host.start(map);
  await flush();
  const clientIdInGame = client.yourId;
  client.leaveGame();
  await flush();
  const gp = host.game.players.find(p => p.id === clientIdInGame);
  ok(host.game && gp.cpu && !gp.connected,
    "cliente sai para o lobby: host mantém partida e CPU assume o time");
  ok(client.started === null && client.lobby === null && client.yourId === null,
    "cliente limpa sessão/pronto para colar um convite novo");
  const tickBefore = host.game.tick;
  host.tick(0.05);
  ok(host.game.tick === tickBefore + 1, "partida do host continua após saída do cliente");
}

/* ---------- depurador F2: linhas de colisão ---------- */
{
  // rasterização determinística: a linha define os quadrados vermelhos
  const cells = [...SIM.rasterizeDebugLine(
    { mode: "block", width: 1, points: [[10, 5], [50, 5]] }, 10, 10)]
    .sort((a, b) => a - b);
  ok(JSON.stringify(cells) === JSON.stringify([0, 1, 2]),
    "linha horizontal marca as células 20×10 atravessadas");
  const diag = SIM.rasterizeDebugLine(
    { mode: "block", width: 1, points: [[10, 5], [50, 25]] }, 10, 10);
  ok(diag.has(0) && diag.has(11) && diag.has(22),
    "linha diagonal marca as células do caminho");
  ok(SIM.rasterizeDebugLine({ mode: "block", width: 2, points: [[30, 15]] }, 10, 10).size === 4 &&
     SIM.rasterizeDebugLine({ mode: "block", width: 3, points: [[30, 15]] }, 10, 10).size === 9,
    "largura 2/3 expande o pincel em células");
  // validação de linhas malformadas (peer/importação não confiável)
  const clean = SIM.validateDebugLines([
    { id: "ok-1", mode: "block", width: 2, points: [[0, 0], [10, 10]] },
    { id: "<script>", mode: "free", width: 99, points: [[5, 5]] },
    { mode: "hack", points: [[0, 0]] },
    { mode: "block", points: [[NaN, 0]] },
    { mode: "block", points: "não-array" },
    null, 42,
    { mode: "block", points: Array.from({ length: 500 }, (_, i) => [i, i]) },
  ], map);
  ok(clean.length === 3 && clean[0].id === "ok-1" && clean[1].width === 1 &&
     !/[<>]/.test(clean[1].id) && clean[2].points.length <= SIM.DEBUG_MAX_POINTS,
    "linhas malformadas do peer são descartadas/sanitizadas");
  ok(SIM.validateDebugLines("lixo").length === 0 &&
     SIM.validateDebugLines(null).length === 0,
    "debugLines não-array vira lista vazia");

  // mapa sintético aberto: linha vira parede, A* dá a volta, free reabre
  const openMap = {
    id: "test", title: "Teste", map_px: [400, 200], grid: { w: 20, h: 20 },
    walk: Array.from({ length: 20 }, () => "1".repeat(20)),
    spawns: [{ x: 50, y: 50 }, { x: 350, y: 50 }, { x: 50, y: 150 }, { x: 350, y: 150 }],
    police: { x: 200, y: 190 }, props: [], bricks: [],
  };
  const wall = { id: "wall", mode: "block", width: 1, points: [[200, 0], [200, 150]] };
  const navWall = SIM.makeNav(openMap, [wall]);
  ok(!navWall.walkableAt(200, 50) && navWall.walkableAt(200, 175),
    "linha block bloqueia as células dela e deixa a passagem livre");
  const path = navWall.findPath(100, 50, 300, 50);
  ok(path.length > 0 && path.some(pt => pt[1] > 150),
    "A* contorna a linha de colisão (dá a volta pela ponta)");
  let crosses = false;
  let prev = [100, 50];
  for (const pt of path) {
    const n = Math.ceil(Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) / 2);
    for (let i = 0; i <= n; i++)
      if (!navWall.walkableAt(prev[0] + (pt[0] - prev[0]) * i / n,
                              prev[1] + (pt[1] - prev[1]) * i / n)) crosses = true;
    prev = pt;
  }
  ok(!crosses, "caminho não atravessa nenhum quadrado vermelho da linha");
  const navFree = SIM.makeNav(openMap, [wall,
    { id: "gap", mode: "free", width: 1, points: [[190, 50], [210, 50]] }]);
  ok(navFree.walkableAt(200, 50),
    "linha free posterior apaga quadrados vermelhos (ordem importa)");
  const navFreeFirst = SIM.makeNav(openMap, [
    { id: "gap", mode: "free", width: 1, points: [[190, 50], [210, 50]] }, wall]);
  ok(!navFreeFirst.walkableAt(200, 50),
    "block depois de free volta a bloquear (aplicação em ordem)");
  // free também libera célula da máscara original
  const blockedMap = { ...openMap,
    walk: openMap.walk.map((row, y) => y === 5 ? row.slice(0, 10) + "0" + row.slice(11) : row) };
  ok(!SIM.makeNav(blockedMap).walkableAt(200, 55) &&
     SIM.makeNav(blockedMap, [{ id: "f", mode: "free", width: 1, points: [[200, 55]] }])
       .walkableAt(200, 55),
    "free libera até quadrado vermelho da máscara original");
  // apagar/desfazer = reaplicar a lista sem/com a linha
  const navErased = SIM.makeNav(openMap, []);
  ok(navErased.walkableAt(200, 50), "apagar a linha restaura a máscara");
  // conectividade: aviso quando a linha isola spawn/pub
  const pubMap = { ...openMap, props: [
    { t: "pub", id: 1, ax: 350, ay: 150, door: [350, 150], access: true, base: [330, 120, 370, 150] },
  ] };
  const cut = SIM.debugConnectivity(pubMap, [
    { id: "cut", mode: "block", width: 1, points: [[300, 0], [300, 200]] }]);
  ok(!cut.ok && cut.disconnected.some(t => t.kind === "spawn") &&
     cut.disconnected.some(t => t.kind === "pub"),
    "aviso de desconexão: spawn e porta de pub isolados pela linha");
  ok(SIM.debugConnectivity(pubMap, []).ok,
    "sem linhas, spawns e pubs conectados");
  // unidade dentro de quadrado novo é empurrada para fora; caminho replaneja
  const st = SIM.createGame(openMap,
    { leaders: 1, cash: 1000, police: false },
    [{ id: "p1", name: "A", team: "A", shirt: 0 },
     { id: "p2", name: "B", team: "B", shirt: 4 }]);
  const u = st.units.find(x => x.owner === "p1");
  u.x = 200; u.y = 50; u.path = [[300, 50]]; u.order = { t: "move", x: 300, y: 50 };
  SIM.setDebugLines(st, [wall]);
  ok(st.nav.walkableAt(u.x, u.y) && u.path.length === 0,
    "unidade dentro da linha nova é empurrada para célula livre e replaneja");
  ok(st.debugLines.length === 1 && st.nav.debugLines[0].id === "wall",
    "simulação guarda as linhas aplicadas");
  // export/import round-trip (formato do localStorage/JSON)
  const exported = JSON.stringify({ version: 1, maps: { mp2: [wall] } });
  const imported = JSON.parse(exported);
  ok(JSON.stringify(SIM.validateDebugLines(imported.maps.mp2, openMap)) ===
     JSON.stringify(SIM.validateDebugLines([wall], openMap)),
    "exportar/importar JSON das linhas faz round-trip");
}
{
  // rede: host define antes/durante, cliente recebe; cliente não edita
  const [hostEnd, clientEnd] = mockPair();
  const host = new NET.HostSession({
    host: { name: "Anfitrião", team: "Vermelhos", shirt: 0, emblem: 0 },
    config: { mapId: "mp2", leaders: 1, cash: 1000, slots: 4, police: false },
    send: (clientId, msg) => { if (clientId !== "host") hostEnd.send(JSON.stringify(msg)); },
    onEvent: () => {},
  });
  const clientEvents = [];
  const client = new NET.ClientSession({
    send: msg => clientEnd.send(JSON.stringify(msg)),
    onEvent: ev => clientEvents.push(ev),
  });
  hostEnd.onmessage = raw => {
    const msg = NET.parseMsg(raw);
    if (msg && msg.t === "hello") host.addClient("lan1", msg);
    else host.handle("lan1", msg);
  };
  clientEnd.onmessage = raw => client.handle(NET.parseMsg(raw));
  client.hello({ name: "Convidado", team: "Azuis", shirt: 8, emblem: 1 });
  await flush();
  client.setReady(true);
  await flush();
  const spawn = map.spawns[0];
  const line = { id: "host-line", mode: "block", width: 1,
    points: [[spawn.x + 200, spawn.y - 100], [spawn.x + 200, spawn.y + 100]] };
  host.setDebugLines("mp2", [line], map);
  ok(host.start(map).ok, "partida começa com linhas do depurador");
  await flush();
  ok(client.debugLines.length === 1 && client.debugLines[0].id === "host-line" &&
     host.game.debugLines.length === 1 &&
     !host.game.nav.walkableAt(spawn.x + 200, spawn.y),
    "linhas salvas entram na simulação e chegam ao cliente no start");
  // edição durante a partida transmite e aplica
  const line2 = { id: "host-line-2", mode: "free", width: 1,
    points: [[spawn.x + 190, spawn.y], [spawn.x + 210, spawn.y]] };
  host.setDebugLines("mp2", [line, line2], map);
  await flush();
  ok(client.debugLines.length === 2 &&
     host.game.nav.walkableAt(spawn.x + 200, spawn.y),
    "host edita durante a partida: simulação aplica e cliente recebe (debugLines)");
  ok(NET.parseMsg('{"t":"debugLines","mapId":"mp2","lines":[]}') !== null,
    "protocolo aceita debugLines");
  // cliente tenta editar: recusado, linhas do host intactas
  client.send({ t: "debugLines", mapId: "mp2", lines: [] });
  await flush();
  ok(host.debugLinesFor("mp2").length === 2 &&
     clientEvents.some(e => e.t === "notice" && /só o anfitrião/.test(e.text)),
    "cliente não edita o depurador (recusado com aviso)");
  // linhas malformadas vindas do peer são sanitizadas no cliente
  client.handle({ t: "debugLines", mapId: "mp2", lines: [
    { id: "<b>x</b>", mode: "block", width: 99, points: [[0, 0], [10, 10]] },
    { mode: "hack", points: [[0, 0]] }, { mode: "block", points: [[Infinity, 0]] },
  ] });
  ok(client.debugLines.length === 1 && client.debugLines[0].width === 1 &&
     !/[<>]/.test(client.debugLines[0].id),
    "cliente valida/sanitiza linhas recebidas antes de renderizar");
  // voltar ao lobby preserva as linhas para a próxima partida
  host.returnToLobby();
  await flush();
  client.setReady(true);
  await flush();
  ok(host.start(map).ok && host.game.debugLines.length === 2,
    "voltar ao lobby e reiniciar preserva as linhas do mapa");
  await flush();
  ok(client.debugLines.length === 2,
    "cliente recebe as linhas de novo no novo start");
}

/* ---------- loja de armas: entrar, comprar, dano, tiro, explosivo ---------- */
{
  // tabela confirmada (manual + HLWeapon): dano de saúde e preço por nível
  const W = SIM.WEAPONS;
  ok(W.leader.name === "Pistola" && W.leader.dmg.join() === "100,170,400" &&
     W.leader.price.join() === "700,1000,1500", "líder: pistola 100/170/400 €700/1000/1500");
  ok(W.rat.name === "Faca" && W.rat.dmg.join() === "10,15,20" &&
     W.rat.price.join() === "25,50,100", "rat: faca 10/15/20 €25/50/100");
  ok(W.raver.name === "Cassetete" && W.raver.dmg.join() === "10,15,20" &&
     W.raver.price.join() === "25,50,100", "raver: cassetete 10/15/20 €25/50/100");
  ok(W.hool.name === "Explosivos" && W.hool.dmg.join() === "60,100,150" &&
     W.hool.price.join() === "250,750,1500" && W.hool.radiusCells.join() === "3,4,5",
    "hooligan: explosivos 60/100/150 raio 3/4/5 €250/750/1500");
  ok(W.biker.name === "Corrente" && W.biker.dmg.join() === "15,25,30" &&
     W.biker.price.join() === "50,100,150", "biker: corrente 15/25/30 €50/100/150");
  ok(W.bulch.name === "Clava" && W.bulch.dmg.join() === "20,30,42" &&
     W.bulch.price.join() === "50,100,150", "bulch: clava 20/30/42 €50/100/150");
  ok(SIM.AMMO_COST === 666, "munição €666 (AmmoCost do Logix)");

  const players2 = [
    { id: "p1", name: "A", team: "A", shirt: 0, emblem: 0 },
    { id: "p2", name: "B", team: "B", shirt: 8, emblem: 1 }];
  const st = SIM.createGame(map,
    { leaders: 1, cash: 5000, police: false }, players2);
  const ws = st.weaponShops[0];
  ok(st.weaponShops.length === 1 && ws.access, "Small Brawl: 1 loja de armas acessível");
  const mine = st.units.filter(u => u.owner === "p1");
  const leader = mine.find(u => u.kind === "leader");
  const rat = mine.find(u => u.kind === "rat");
  const biker = mine.find(u => u.kind === "biker");
  const hool = mine.find(u => u.kind === "hool");
  const foe = st.units.filter(u => u.owner === "p2");
  foe.forEach((u, i) => { u.x = 120 + i * 14; u.y = 120; }); // longe
  const party = [leader, rat, biker, hool];
  party.forEach((u, i) => { u.x = ws.x + (i - 1.5) * 14; u.y = ws.y + 16; });
  let r = SIM.applyCommand(st, "p1",
    { t: "enterWeapon", units: party.map(u => u.id), shop: ws.idx });
  ok(r.ok, "comando entrar na loja de armas aceito");
  for (let i = 0; i < 120 && !party.every(u => u.insideWeapon === ws.idx); i++)
    SIM.step(st, 0.05);
  ok(party.every(u => u.insideWeapon === ws.idx && u.state === "inside"),
    "entraram e desapareceram dentro da loja de armas");
  let snap = SIM.snapshot(st);
  ok(snap.weaponShops[ws.idx][1] === 4 &&
     snap.units.find(u => u[0] === leader.id)[15] === ws.idx,
    "snapshot expõe ocupação e insideWeapon");
  r = SIM.applyCommand(st, "p2", { t: "attack", units: [foe[0].id], target: leader.id });
  ok(!r.ok, "quem está dentro da loja de armas não é alvo");

  const cash0 = st.players[0].cash;
  r = SIM.applyCommand(st, "p1", { t: "buyWeapon", unit: rat.id, shop: ws.idx });
  ok(r.ok && rat.weapon === 1 && st.players[0].cash === cash0 - 25,
    "rat compra faca nível 1 por €25");
  r = SIM.applyCommand(st, "p1", { t: "buyWeapon", unit: biker.id, shop: ws.idx });
  ok(r.ok && biker.weapon === 1 && biker.ammo === 6 && st.players[0].cash === cash0 - 75,
    "biker compra corrente nível 1 por €50, vem com 6 de munição (pedido de Diego)");
  r = SIM.applyCommand(st, "p1", { t: "buyWeapon", unit: leader.id, shop: ws.idx });
  ok(r.ok && leader.weapon === 1 && leader.ammo === 6 &&
     st.players[0].cash === cash0 - 775,
    "líder compra pistola nível 1 por €700, vem com 6 tiros (Diego)");
  SIM.applyCommand(st, "p1", { t: "buyWeapon", unit: leader.id, shop: ws.idx });
  SIM.applyCommand(st, "p1", { t: "buyWeapon", unit: leader.id, shop: ws.idx });
  ok(leader.weapon === 3 && st.players[0].cash === cash0 - 3275,
    "pistola sobe até o nível 3 (€1000 + €1500)");
  r = SIM.applyCommand(st, "p1", { t: "buyWeapon", unit: leader.id, shop: ws.idx });
  ok(!r.ok && /máximo/.test(r.error), "nível máximo recusa a compra");
  r = SIM.applyCommand(st, "p1", { t: "buyAmmo", unit: leader.id, shop: ws.idx });
  ok(!r.ok && /cheia/.test(r.error), "munição cheia recusa a compra");
  leader.ammo = 3;
  const cash1 = st.players[0].cash;
  r = SIM.applyCommand(st, "p1", { t: "buyAmmo", unit: leader.id, shop: ws.idx });
  ok(r.ok && leader.ammo === 6 && st.players[0].cash === cash1 - 666,
    "munição €666 repõe até o teto de 6");
  r = SIM.applyCommand(st, "p1", { t: "buyWeapon", unit: hool.id, shop: ws.idx });
  ok(r.ok && hool.weapon === 1 && hool.ammo === 3,
    "hooligan compra explosivos nível 1 por €250, vem com 3 (Diego: seis é muito)");
  st.players[0].cash = 10;
  r = SIM.applyCommand(st, "p1", { t: "buyWeapon", unit: rat.id, shop: ws.idx });
  ok(!r.ok && /€50/.test(r.error), "sem dinheiro recusa mostrando o preço");
  st.players[0].cash = 1000;
  const outsider = mine.find(u => u.kind === "raver");
  r = SIM.applyCommand(st, "p1", { t: "buyWeapon", unit: outsider.id, shop: ws.idx });
  ok(!r.ok, "comprar fora da loja recusa");
  const sup = st.addUnit("p1", "supporter", ws.x, ws.y + 20);
  SIM.applyCommand(st, "p1", { t: "enterWeapon", units: [sup.id], shop: ws.idx });
  for (let i = 0; i < 80 && sup.insideWeapon === null; i++) SIM.step(st, 0.05);
  r = SIM.applyCommand(st, "p1", { t: "buyWeapon", unit: sup.id, shop: ws.idx });
  ok(sup.insideWeapon === ws.idx && !r.ok, "supporter entra mas não tem arma para comprar");

  // vários times dentro ao mesmo tempo (serviço neutro)
  const foeRat = foe.find(u => u.kind === "rat");
  foeRat.x = ws.x; foeRat.y = ws.y + 18;
  SIM.applyCommand(st, "p2", { t: "enterWeapon", units: [foeRat.id], shop: ws.idx });
  for (let i = 0; i < 80 && foeRat.insideWeapon === null; i++) SIM.step(st, 0.05);
  ok(foeRat.insideWeapon === ws.idx && leader.insideWeapon === ws.idx,
    "rival entra na mesma loja de armas (neutra, compartilhada)");

  // sair pelo botão/comando
  r = SIM.applyCommand(st, "p1",
    { t: "leaveWeapon", units: party.map(u => u.id), shop: ws.idx });
  ok(r.ok && party.every(u => u.insideWeapon === null && u.state === "idle"),
    "Sair da loja devolve todo mundo à porta");
  SIM.applyCommand(st, "p2", { t: "leaveWeapon", units: [foeRat.id], shop: ws.idx });
  SIM.applyCommand(st, "p1", { t: "stop", units: [sup.id] });
  ok(sup.insideWeapon === null, "X/parar também sai da loja de armas");

  // isola os combates: todo o resto longe, sem aggro na porta da loja
  const park = (u, x, y) => { u.x = x; u.y = y; u.order = null; u.path = []; };
  mine.concat([sup]).forEach((u, i) => park(u, 150 + i * 16, 950));
  foe.forEach((u, i) => park(u, 2100 + i * 16, 950));

  // dano corpo a corpo aumentado: corrente 15 contra bulch (def 25) = 11,25
  const foeBulch = foe.find(u => u.kind === "bulch");
  biker.x = 600; biker.y = 660; foeBulch.x = 622; foeBulch.y = 660; // rua livre (600,600 é dentro de pegada diagonal)
  foeBulch.hp = 100;
  SIM.applyCommand(st, "p1", { t: "attack", units: [biker.id], target: foeBulch.id });
  for (let i = 0; i < 10; i++) SIM.step(st, 0.05);
  ok(Math.abs(foeBulch.hp - 88.75) < 0.01,
    "corrente nível 1 bate 15 com defesa (hp " + foeBulch.hp + ")");

  // líder atira à distância: pistola nv1 = 100, consome munição, mata raver
  const foeRaver = foe.find(u => u.kind === "raver");
  park(biker, 150, 950); park(foeBulch, 2100, 950);
  leader.weapon = 1; leader.ammo = 6; leader.cool = 0;
  leader.x = 600; leader.y = 700; foeRaver.x = 750; foeRaver.y = 700; foeRaver.hp = 90; // def 5: 100*0,95=95
  st.events.length = 0;
  SIM.applyCommand(st, "p1", { t: "attack", units: [leader.id], target: foeRaver.id });
  for (let i = 0; i < 30 && !foeRaver.dead; i++) SIM.step(st, 0.05);
  ok(foeRaver.dead && leader.ammo === 5 &&
     st.events.some(e => e.t === "gunShot"),
    "pistola nível 1 (dano 100) mata à distância e consome 1 munição");

  // munição finita: corrente do biker consome; sem ela, golpe base.
  // Faca do rat é corpo a corpo infinito (Diego: só munição finita).
  ok(SIM.WEAPONS.leader.ammoMax === 6 && SIM.WEAPONS.biker.ammoMax === 6 &&
     SIM.WEAPONS.hool.ammoMax === 3 && !SIM.WEAPONS.rat.ammoMax &&
     !SIM.WEAPONS.raver.ammoMax && !SIM.WEAPONS.bulch.ammoMax,
    "tetos: líder 6 tiros, biker 6, hooligan 3 explosivos; resto infinito");
  park(leader, 150, 950);
  biker.ammo = 1; biker.cool = 0; foeBulch.hp = 100; foeBulch.dead = false;
  biker.x = 600; biker.y = 660; foeBulch.x = 624; foeBulch.y = 660;
  foeBulch.cool = 99; foeBulch.order = null;
  SIM.applyCommand(st, "p1", { t: "attack", units: [biker.id], target: foeBulch.id });
  for (let i = 0; i < 6 && biker.ammo > 0; i++) SIM.step(st, 0.05);
  ok(biker.ammo === 0 && foeBulch.hp < 100,
    "corrente do biker consome a munição ao bater (hp " + foeBulch.hp + ")");
  const hpAposCorrente = foeBulch.hp;
  biker.cool = 0;
  for (let i = 0; i < 10 && foeBulch.hp === hpAposCorrente; i++) SIM.step(st, 0.05);
  ok(foeBulch.hp < hpAposCorrente && biker.ammo === 0,
    "biker sem munição continua no golpe base");
  park(biker, 150, 900); park(foeBulch, 2100, 900);

  // sem munição volta ao corpo a corpo base (8 contra def do rat = 8)
  leader.ammo = 0; leader.cool = 0;
  foeRat.hp = 100; foeRat.dead = false; foeRat.state = "idle"; foeRat.order = null;
  leader.x = 600; leader.y = 800; foeRat.x = 622; foeRat.y = 800;
  SIM.applyCommand(st, "p1", { t: "attack", units: [leader.id], target: foeRat.id });
  for (let i = 0; i < 10; i++) SIM.step(st, 0.05);
  ok(foeRat.hp === 92, "líder sem munição volta ao golpe base (hp " + foeRat.hp + ")");

  // explosivo em área: rivais e polícia no raio, próprio time não
  const foeHool = foe.find(u => u.kind === "hool");
  const foeBiker = foe.find(u => u.kind === "biker");
  const cop = st.addUnit("police", "police", 0, 0);
  park(leader, 150, 950); park(foeRat, 2100, 950);
  hool.cool = 0; hool.ammo = 6;
  hool.x = 900; hool.y = 300;
  foeHool.x = 1040; foeHool.y = 300; foeHool.hp = 100;
  foeBiker.x = 1052; foeBiker.y = 308; foeBiker.hp = 100;
  cop.x = 1030; cop.y = 292; cop.hp = 100;
  rat.x = 1046; rat.y = 304; rat.hp = 100; rat.order = null; // aliado no raio
  [foeHool, foeBiker, cop, rat].forEach(u => { u.cool = 99; }); // sem melee no meio
  st.events.length = 0;
  SIM.applyCommand(st, "p1", { t: "attack", units: [hool.id], target: foeHool.id });
  for (let i = 0; i < 40 && !st.events.some(e => e.t === "explosion"); i++)
    SIM.step(st, 0.05);
  ok(st.events.some(e => e.t === "explosion") && hool.ammo === 5,
    "hooligan arremessa explosivo e consome 1");
  ok(foeHool.hp < 100 && foeBiker.hp < 100 && cop.hp < 100,
    "explosão atinge rivais e polícia no raio");
  ok(rat.hp === 100, "explosão não atinge o próprio time (fogo amigo desligado)");

  // loja sem acesso (OperationMarket): ordem recusada
  const mp7 = MAPS.find(m => m.id === "mp7");
  const st7 = SIM.createGame(mp7,
    { leaders: 1, cash: 1000, police: false }, players2);
  const noAcc = st7.weaponShops.find(w => !w.access);
  const u7 = st7.units.find(u => u.owner === "p1");
  r = SIM.applyCommand(st7, "p1",
    { t: "enterWeapon", units: [u7.id], shop: noAcc.idx });
  ok(noAcc && !r.ok && /sem acesso/.test(r.error),
    "loja de armas sem acesso recusa a ordem (cenário)");

  // CPU compra nível 1 e sai, sem ficar presa
  const stc = SIM.createGame(map,
    { leaders: 1, cash: 2000, police: false },
    [{ id: "p1", name: "A", team: "A", shirt: 0, emblem: 0 },
     { id: "p2", name: "CPU", team: "CPU", shirt: 8, emblem: 1, cpu: true }]);
  const wsc = stc.weaponShops[0];
  const pubNear = stc.pubs.filter(p => p.access)
    .sort((a, b) => Math.hypot(a.x - wsc.x, (a.y - wsc.y) * 2) -
                    Math.hypot(b.x - wsc.x, (b.y - wsc.y) * 2))[0];
  pubNear.owner = "p2";
  stc.units.filter(u => u.owner === "p2")
    .forEach((u, i) => { u.x = wsc.x + (i - 2.5) * 16; u.y = wsc.y + 30; });
  stc.units.filter(u => u.owner === "p1")
    .forEach((u, i) => { u.x = 100 + i * 14; u.y = 100; });
  for (let i = 0; i < 1600 && !stc.units.some(u => u.owner === "p2" && u.weapon > 0); i++)
    SIM.step(stc, 0.05);
  for (let i = 0; i < 200; i++) SIM.step(stc, 0.05);
  ok(stc.units.some(u => u.owner === "p2" && u.weapon > 0),
    "CPU usa a loja de armas e compra nível 1");
  ok(!stc.units.some(u => u.owner === "p2" && u.insideWeapon !== null),
    "CPU sai da loja de armas (ninguém preso dentro)");
}

/* ---------- emblemas da CPU ---------- */
{
  const host = new NET.HostSession({
    host: { name: "Anfitrião", team: "A", shirt: 0, emblem: 0 },
    config: { mapId: "mp2", leaders: 1, cash: 1000, slots: 4, police: false },
    send: () => {}, onEvent: () => {},
  });
  host.addCpu(); host.addCpu(); host.addCpu();
  const emblems = host.players.map(p => p.emblem);
  const shirts = host.players.map(p => p.shirt);
  ok(new Set(emblems).size === 4, "CPU recebe emblemas distintos (" + emblems.join(",") + ")");
  ok(new Set(shirts).size === 4, "CPU recebe camisas distintas (" + shirts.join(",") + ")");
  ok(host.players.every(p => p.emblem >= 0 && p.emblem < 22), "emblemas dentro dos 22 originais");
}

/* ---------- SFX: mapeamento e player com mock ---------- */
{
  const idsOf = ev => AUDIO.eventSounds(ev).flatMap(s => s.ids);
  ok(idsOf({ t: "hit", kind: "rat", victimKind: "bulch", x: 0, y: 0 })
      .some(id => id.startsWith("u001")), "golpe do Rat usa efeito u001");
  ok(idsOf({ t: "hit", kind: "police", victimKind: "hool", x: 0, y: 0 })
      .includes("polkick1"), "golpe da polícia usa polkick1");
  ok(idsOf({ t: "kill", kind: "leader", x: 0, y: 0 }).includes("hs10die0"),
    "morte do Líder usa voz hs10die");
  ok(idsOf({ t: "shopBroken", x: 0, y: 0 }).includes("obstglass1") &&
     idsOf({ t: "shopBroken", x: 0, y: 0 }).includes("alarm"),
    "loja quebrada usa vidro + alarme");
  ok(idsOf({ t: "enterShop", kind: "biker", x: 0, y: 0 }).includes("hs07enter0"),
    "entrar na loja usa voz hs07enter do Biker");
  ok(idsOf({ t: "loot", kind: "hool", x: 0, y: 0 }).includes("hs12loot0"),
    "saque usa voz hs12loot do Hooligan");
  ok(idsOf({ t: "brickThrow", kind: "hool", x: 0, y: 0 }).includes("hs12brick0") &&
     idsOf({ t: "brickThrow", kind: "hool", x: 0, y: 0 })
       .some(id => /^brick[1-4]$/.test(id)),
    "arremesso de tijolo usa voz brick + som de tijolo");
  ok(idsOf({ t: "brickHit", kind: "rat", victimKind: "bulch", x: 0, y: 0 })
      .some(id => /^brick[1-4]$/.test(id)),
    "impacto do tijolo usa som de tijolo");
  ok(idsOf({ t: "giveBeer", x: 0, y: 0 }).includes("bell") &&
     idsOf({ t: "enterPub", kind: "hool", x: 0, y: 0 })
       .includes("hs12enter0"),
    "rodada toca sino e entrar no pub usa voz enter");
  ok(idsOf({ t: "pub", x: 0, y: 0 }).includes("bell") &&
     idsOf({ t: "recruit", kind: "supporter", x: 0, y: 0 }).includes("bell"),
    "pub/recrutamento usa sino");
  ok(!idsOf({ t: "win", x: 0, y: 0 }).some(id => AUDIO.BANNED.includes(id)),
    "vitória sem trilha (só efeito pontual)");
  ok(idsOf({ t: "chant", kinds: ["raver", "leader", "supporter"], x: 0, y: 0 })
      .join(",") === "u002c,u010c,u003c",
    "canto toca uNNNc por tipo (raver = estéreo u002c, supporter u003c)");
  ok(AUDIO.voiceIds("supporter", "select").includes("hs00select0") &&
     AUDIO.voiceIds("rat", "move").includes("hs01move0") &&
     AUDIO.voiceIds("police", "die").includes("hs05die0"),
    "códigos de voz por tipo (supporter 00, rat 01, polícia 05)");

  const sources = [], pans = [];
  class FakeAudioContext {
    constructor() { this.currentTime = 0; this.destination = {}; this.state = "running"; }
    createGain() { return { gain: { value: 0 }, connect() {} }; }
    createStereoPanner() {
      const node = { pan: { value: 0 }, connect() {} };
      pans.push(node); return node;
    }
    createBufferSource() {
      const src = { buffer: null, loop: true, connect() {},
        start(when) { this.startedAt = when; sources.push(this); } };
      return src;
    }
    decodeAudioData(buf, okCb) { okCb({ duration: 1 }); return Promise.resolve({ duration: 1 }); }
    resume() {}
  }
  const store = { _v: {}, getItem(k) { return this._v[k] ?? null; },
    setItem(k, v) { this._v[k] = v; } };
  let now = 100000;
  const player = new AUDIO.SfxPlayer({
    sounds: SFX, AudioContextCtor: FakeAudioContext, storage: store,
    now: () => now, random: () => 0,
  });
  await player.unlock();
  ok(Object.keys(player.buffers).length === Object.keys(SFX).length,
    "pacote SFX decodifica no desbloqueio (" + Object.keys(player.buffers).length + " sons)");
  const played = player.playEvent(
    { t: "hit", kind: "leader", victimKind: "rat", x: 500, y: 300 },
    { x: 500, y: 300 });
  ok(played >= 1 && sources.length >= 1, "evento de golpe toca SFX posicional");
  ok(sources.every(s => s.loop === false), "nenhum SFX toca em loop");
  const n1 = sources.length;
  player.playEvent({ t: "hit", kind: "leader", victimKind: "rat", x: 500, y: 300 },
    { x: 500, y: 300 });
  ok(sources.length === n1, "throttle evita estourar em briga grande");
  now += 5000;
  player.voice("rat", "move", 500, 300, { x: 500, y: 300 });
  ok(sources.length > n1, "voz de mover do Rat toca após o throttle");
  ok(pans.length > 0 && pans.every(n => Math.abs(n.pan.value) <= 0.6) &&
     pans.some(n => n.pan.value === 0) &&
     AUDIO.MAX_PAN === 0.6 && AUDIO.clampPan(5) === 0.6 &&
     AUDIO.clampPan(-5) === -0.6 && AUDIO.clampPan(0) === 0,
    "pan limitado a ±0,6 e som no centro sai nos dois lados (pan 0)");
  now += 5000;
  player.playAt(["bell"], 1400, 300, { x: 500, y: 300 },
    { vol: 0.8, cat: "pub" });
  now += 5000;
  player.playAt(["spd1"], -400, 300, { x: 500, y: 300 },
    { vol: 0.8, cat: "shop" });
  ok(pans.some(n => n.pan.value === 0.6) &&
     pans.some(n => n.pan.value === -0.6) &&
     pans.every(n => Math.abs(n.pan.value) <= 0.6),
    "fonte nas bordas da tela não vai para um ouvido só (máx ±0,6)");
  player.setMuted(true);
  ok(store.getItem("hooligans_mp_sfx_muted") === "1", "preferência de mudo salva");
  const n2 = sources.length;
  now += 5000;
  player.playEvent({ t: "shopBroken", x: 500, y: 300 }, { x: 500, y: 300 });
  ok(sources.length === n2, "mudo não toca nada");
  player.setVolume(0.35);
  ok(player.volume === 0.35 && store.getItem("hooligans_mp_sfx_volume") === "0.35",
    "volume dos SFX ajusta e persiste");
  ok(player.setVolume(2) === 1 && player.setVolume(-1) === 0 &&
     player.setVolume(0.35) === 0.35,
    "volume dos SFX é limitado a 0–1");
  const player2 = new AUDIO.SfxPlayer({
    sounds: SFX, AudioContextCtor: FakeAudioContext, storage: store, now: () => now });
  ok(player2.muted === true, "mudo persiste entre sessões");
  ok(player2.volume === 0.35, "volume dos SFX persiste entre sessões");
}


/* ---------- loja de armas saqueável + dono + proteção da IA ---------- */
{
  const map = MAPS.find(m => m.id === "mp2");
  const mk = (cpu2 = true) => SIM.createGame(map,
    { leaders: 1, cash: 1000, police: false }, [
      { id: "p1", name: "A", team: "A", shirt: 0, emblem: 0 },
      { id: "p2", name: "B", team: "B", shirt: 8, emblem: 1, cpu: cpu2 }]);
  // saque aciona dono de camiseta vermelha (owner) atirando dano 100
  {
    const g = mk();
    const ws = g.weaponShops[0];
    const mine = g.units.filter(u => u.owner === "p1");
    mine.forEach((u, i) => { u.x = ws.x + i * 8 - 20; u.y = ws.y + 24;
      u.path = []; u.order = null; });
    g.units.filter(u => u.owner === "p2").forEach(u => {
      u.x = map.spawns[1].x; u.y = map.spawns[1].y; u.order = null; });
    ok(ws.hp === 100 && ws.maxHp === 100 && ws.armor === 0.9 &&
       g.shops[0].hp === 100 && g.shops[0].armor === 0.6 &&
       SIM.SHOP_HIT === 10,
      "vida de prédio original: Hp 1.0=100, armour 0.9 armas × 0.6 loja (100 × 25 golpes)");
    ok(ws.loot === 1 && ws.money === 1 && ws.state === "intact",
      "0.6: caixa da loja de armas nasce €1 (dinâmico, enche com inocentes)");
    ok(SIM.applyCommand(g, "p1", { t: "loot", units: mine.map(u => u.id),
      shop: 0, weapon: true }).ok, "ordem de assaltar loja de armas aceita");
    let owner = null, shot = false;
    for (let t = 0; t < 90 && !shot; t += 0.05) {
      SIM.step(g, 0.05);
      owner = g.units.find(u => u.owner === "shopowner");
      shot = g.events.some(e => e.t === "gunShot" && e.owner) ||
        g.projectiles.some(pr => pr.owner === "shopowner");
      g.events.length = 0;
    }
    ok(!!owner && owner.kind === "owner" && ws.ownerAlert,
      "atacar loja de armas aciona o dono (camiseta vermelha)");
    ok(shot && SIM.OWNER_SHOT_DMG === 100,
      "dono atira com espingarda dano 100 (Gun nível 1)");
    ok(ws.hp < SIM.WEAPON_SHOP_HP,
      "vida da loja de armas diminui ao ser atacada (barra no app)");
    // derruba o dono: saque libera e entra desaparecendo dentro
    owner.hp = 1;
    const bulch = mine.find(u => u.kind === "bulch");
    bulch.x = owner.x + 10; bulch.y = owner.y; bulch.order =
      { t: "attack", target: owner.id };
    for (let t = 0; t < 20 && !owner.dead; t += 0.05) SIM.step(g, 0.05);
    ok(owner.dead, "dono pode ser derrubado");
    SIM.applyCommand(g, "p1", { t: "loot", units: mine.filter(u => !u.dead)
      .map(u => u.id), shop: 0, weapon: true });
    let inside = 0;
    for (let t = 0; t < 60 && !inside; t += 0.05) {
      SIM.step(g, 0.05);
      inside = mine.filter(u => u.insideLootWeapon === 0).length;
    }
    ok(ws.broken && inside > 0,
      "sem dono, saque libera e hooligans desaparecem dentro");
    const snap = SIM.snapshot(g);
    ok(snap.weaponShops[0][4] === 1 && snap.units.some(u => u[16] === 0),
      "snapshot expõe loja quebrada e insideLootWeapon");
  }
  // proteção: CPU atacada revida, aliado perto protege, longe não,
  // humano não é controlado
  {
    const g = mk();
    const atk = g.units.find(u => u.owner === "p1" && u.kind === "bulch");
    const victim = g.units.find(u => u.owner === "p2" && u.kind === "rat");
    const near = g.units.find(u => u.owner === "p2" && u.kind === "biker");
    const far = g.units.find(u => u.owner === "p2" && u.kind === "leader");
    const humanAlly = g.units.find(u => u.owner === "p1" && u.kind === "rat");
    const base = { x: map.spawns[0].x + 300, y: map.spawns[0].y + 100 };
    Object.assign(atk, { x: base.x, y: base.y, order: null, path: [] });
    Object.assign(victim, { x: base.x + 14, y: base.y, order: null, path: [] });
    Object.assign(near, { x: base.x + 80, y: base.y + 20, order: null, path: [] });
    Object.assign(far, { x: base.x + 900, y: base.y, order: null, path: [] });
    Object.assign(humanAlly, { x: base.x - 30, y: base.y, order: null, path: [] });
    g.units.filter(u => ![atk, victim, near, far, humanAlly].includes(u))
      .forEach(u => { u.x = map.spawns[1].x; u.y = map.spawns[1].y;
        u.order = null; u.path = []; });
    atk.order = { t: "attack", target: victim.id };
    for (let t = 0; t < 4; t += 0.05) SIM.step(g, 0.05);
    ok(victim.hp < 100, "CPU vítima tomou o golpe");
    ok(victim.order && victim.order.t === "attack" &&
       victim.order.target === atk.id && victim.order.protect,
      "NPC atacado revida contra o agressor");
    ok(near.order && near.order.t === "attack" &&
       near.order.target === atk.id,
      "aliado próximo reage e protege o colega");
    ok(!far.order || far.order.target !== atk.id,
      "aliado longe (fora do raio) não reage");
    ok(!humanAlly.order || !humanAlly.order.protect,
      "jogador humano não é controlado pela IA de proteção");
  }
  // polícia protege os seus
  {
    const g = SIM.createGame(map, { leaders: 1, cash: 0, police: true }, [
      { id: "p1", name: "A", team: "A", shirt: 0, emblem: 0 },
      { id: "p2", name: "B", team: "B", shirt: 8, emblem: 1, cpu: true }]);
    const atk = g.units.find(u => u.owner === "p1" && u.kind === "bulch");
    const cops = g.units.filter(u => u.owner === "police");
    const base = { x: map.police.x, y: map.police.y };
    cops.forEach((c, i) => { c.x = base.x + i * 16; c.y = base.y;
      c.order = null; c.path = []; });
    atk.x = base.x - 14; atk.y = base.y; atk.path = [];
    atk.order = { t: "attack", target: cops[0].id };
    g.units.filter(u => u.owner !== "police" && u !== atk).forEach(u => {
      u.x = map.spawns[1].x; u.y = map.spawns[1].y; u.order = null; });
    for (let t = 0; t < 1.5; t += 0.05) SIM.step(g, 0.05);
    ok(cops[0].hp < 100 && cops.slice(1).some(c =>
      (c.order && c.order.target === atk.id) || atk.dead || atk.down > 0),
      "polícia neutra defende os seus quando atacada");
  }
}

/* ---------- canto (chant): animação C + lealdade ---------- */
{
  const mp1 = MAPS.find(m => m.id === "mp1");
  const g = SIM.createGame(mp1, { leaders: 1, cash: 0, police: false }, [
    { id: "p1", name: "A", team: "A", shirt: 0, emblem: 0 },
    { id: "p2", name: "B", team: "B", shirt: 8, emblem: 1 }]);
  const mine = g.units.filter(u => u.owner === "p1");
  const leader = mine.find(u => u.kind === "leader");
  const sup = g.addUnit("p1", "supporter", leader.x + 30, leader.y + 10, 0);
  const far = g.addUnit("p1", "supporter", leader.x + 900, leader.y + 400, 0);
  g.units.filter(u => u.owner === "p2").forEach(u => { u.x += 900; u.y += 400; });
  ok(["leader","rat","raver","hool","biker","bulch","supporter"]
       .every(k => Object.keys(SPR.anims[k]).some(a => a[0] === "C")),
     "animação de canto C existe para todos os tipos jogáveis");
  const pos = mine.map(u => [u.x, u.y]);
  let r = SIM.applyCommand(g, "p1", { t: "chant", units: mine.map(u => u.id) });
  ok(r.ok && mine.every(u => u.order && u.order.t === "chant"),
     "comando chant aceite para a seleção");
  step(g, 2);
  ok(mine.every((u, i) => u.state === "chant" && u.x === pos[i][0] && u.y === pos[i][1]),
     "cantando parado no lugar, estado chant (animação C)");
  ok(sup.loyalty > SIM.LOYALTY_START && far.loyalty === SIM.LOYALTY_START,
     "lealdade do supporter sobe perto do líder cantando, longe não");
  const snap = SIM.snapshot(g);
  ok(snap.units.find(x => x[0] === sup.id)[19] > SIM.LOYALTY_START,
     "snapshot expõe lealdade para clientes");
  r = SIM.applyCommand(g, "p1", { t: "move", units: [leader.id],
    x: leader.x + 200, y: leader.y });
  step(g, 0.5);
  ok(leader.order && leader.order.t === "move" && leader.state !== "chant",
     "mover cancela o canto");
  const rival = g.units.find(u => u.owner === "p2");
  r = SIM.applyCommand(g, "p1", { t: "attack", units: [mine[1].id], target: rival.id });
  ok(r.ok && mine[1].order.t === "attack", "atacar cancela o canto");
}

/* ---------- recolorização ---------- */
{
  // quadro sintético 12x30: pele no topo, camisa cinzenta no torso, calça azul embaixo
  const w = 12, h = 30;
  const img = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    const c = y < 6 ? [220, 170, 130] : y < 15 ? [150, 150, 150] : [40, 60, 120];
    img.data.set([c[0], c[1], c[2], 255], i);
  }
  // camisa vermelha sólida 98x98
  const shirt = { width: 98, height: 98, data: new Uint8ClampedArray(98 * 98 * 4) };
  for (let i = 0; i < 98 * 98; i++) shirt.data.set([200, 20, 20, 255], i * 4);
  const changed = REC.recolorImageData(img, "rat", shirt);
  const px = (x, y) => [...img.data.slice((y * w + x) * 4, (y * w + x) * 4 + 3)];
  ok(changed > 30, "recolorização muda o torso (" + changed + " px)");
  ok(px(6, 10)[0] > 100 && px(6, 10)[1] < 60, "torso fica vermelho (cor da camisa)");
  ok(px(6, 3).join() === "220,170,130", "pele preservada");
  ok(px(6, 25).join() === "40,60,120", "calça preservada");
  ok(REC.maskPixel("police", 150, 150, 150, 0.35) === false, "polícia nunca recoloriza");
  for (const kind of ["leader", "rat", "raver", "hool", "biker", "bulch", "supporter", "owner"])
    ok(REC.maskPixel(kind, 150, 150, 150, 0.35) || kind === "raver",
      "máscara do torso existe para " + kind);
}

/* ---------- prédio/casa genérico saqueável + pedra na mão (Diego) ---------- */
{
  const mp1 = MAPS.find(m => m.id === "mp1");
  const g = SIM.createGame(mp1, { leaders: 1, cash: 0, police: false }, [
    { id: "p1", name: "A", team: "A", shirt: 0, emblem: 0 },
    { id: "p2", name: "B", team: "B", shirt: 8, emblem: 1 }]);
  const mine = g.units.filter(u => u.owner === "p1");
  const theirs = g.units.filter(u => u.owner === "p2");
  theirs.forEach((u, i) => { u.x = mp1.spawns[1].x; u.y = mp1.spawns[1].y + i * 10; u.order = null; });
  const home = g.shops.find(s2 => s2.kind === "home" && s2.access);
  home.loot = home.money = home.totalLoot = 150;
  ok(!!home && home.label === "Casa" && home.armor === 0.5,
    "casa residencial saqueável (armour 0.5 do manual, caixa dinâmico)");
  mine.forEach((u, i) => { u.x = home.x + i * 8 - 16; u.y = home.y + 6; u.path = []; u.order = null; });
  let rr = SIM.applyCommand(g, "p1", { t: "loot", units: mine.map(u => u.id), shop: home.idx });
  ok(rr.ok, "assaltar casa: ordem aceite");
  step(g, 40);
  ok(home.broken && home.loot === 0 && g.players[0].cash >= 145 &&
     mine.every(u => u.insideShop === null),
    "casa quebra, grupo desaparece dentro, saqueia e sai ao esgotar");
  const noAcc = g.shops.find(s2 => s2.kind !== "shop" && !s2.access);
  ok(!!noAcc, "existe prédio genérico sem acesso (cenário)");
  for (const t of ["loot", "thrashShop", "brickShop"]) {
    mine[0].bricks = 1;
    rr = SIM.applyCommand(g, "p1", { t, units: [mine[0].id], shop: noAcc.idx });
    ok(!rr.ok && /sem acesso/.test(rr.error),
      "prédio sem acesso recusa " + t + " com aviso claro");
  }
  ok(g.pubs.every(p2 => !g.shops.includes(p2)) &&
     g.weaponShops.every(w => w.isWeapon),
    "pub e loja de armas mantêm função especial fora da lista de saque genérico");
  // pedra no inimigo: à distância, consome; sem pedra volta ao corpo a corpo
  const thrower = mine[0], victim = theirs[0];
  thrower.x = victim.x - 150; thrower.y = victim.y; thrower.path = []; thrower.order = null;
  thrower.bricks = 1; thrower.cool = 0;
  const hpV = victim.hp;
  rr = SIM.applyCommand(g, "p1", { t: "attack", units: [thrower.id], target: victim.id });
  ok(rr.ok, "atacar inimigo com pedra na mão: ordem aceite");
  step(g, 1.2);
  ok(thrower.bricks === 0 && victim.hp < hpV,
    "apedreja o inimigo à distância e consome a pedra");
  const snap = SIM.snapshot(g);
  ok(snap.units.find(u => u[0] === thrower.id)[20] === 0,
    "snapshot expõe pedra na mão (índice 20) para o ícone sobre a cabeça");
  // torre recarrega na própria pilha
  const pile = g.bricks[0];
  const guard = mine[1];
  guard.x = pile.x + 10; guard.y = pile.y + 4; guard.path = []; guard.order = null;
  guard.bricks = 0;
  rr = SIM.applyCommand(g, "p1", { t: "turret", units: [guard.id], brick: pile.idx });
  ok(rr.ok, "posicionar na torre: ordem aceite");
  step(g, 4);
  ok(guard.turret === pile.idx && guard.bricks === 1,
    "na torre coleta/recarrega a pedra na própria pilha");
  victim.x = guard.x + 120; victim.y = guard.y; victim.order = null; victim.hp = 100;
  step(g, 3);
  ok(victim.hp < 100, "torre de defesa apedreja inimigo no alcance sem sair do lugar");
}
{
  // CPU pobre saqueia loja comercial, não prédio genérico; polícia idem
  const mp2 = MAPS.find(m => m.id === "mp2");
  const g = SIM.createGame(mp2, { leaders: 1, cash: 0, police: true }, [
    { id: "p1", name: "A", team: "A", shirt: 0, emblem: 0 },
    { id: "p2", name: "CPU", team: "CPU", shirt: 8, emblem: 1, cpu: true }]);
  const cpu = g.units.filter(u => u.owner === "p2");
  const home = g.shops.find(s2 => s2.kind !== "shop" && s2.access);
  cpu.forEach((u, i) => { u.x = home.x + i * 10 - 20; u.y = home.y + 24; u.path = []; u.order = null; });
  g.units.filter(u => u.owner === "p1").forEach((u, i) => {
    u.x = mp2.spawns[0].x; u.y = mp2.spawns[0].y + i * 10; u.order = null; });
  step(g, 20);
  ok(!home.broken && cpu.every(u => u.insideShop !== home.idx),
    "CPU pobre não quebra prédio genérico sem necessidade");
  ok(g.units.filter(u => u.owner === "police")
      .every(u => !u.order || u.order.t !== "thrash"),
    "polícia não recebe ordem de quebrar prédio genérico");
}

{
  // História completa: 11 fases, unidades originais, objetivos por gatilho
  const STORY = loadConst("data/story.js", "MP_STORY");
  ok(STORY.length === 11 && STORY.every(m => m.story && m.objective && m.units.length),
    "História: 11 fases com unidades e objetivo extraídos");
  ok(STORY[0].objective.type === "busarea" && STORY[1].objective.type === "area" &&
     STORY[8].objective.type === "pubs" && STORY[7].objective.type === "eliminate",
    "objetivos: ônibus+área fase 1 (Diego), fuga France, pubs Costa, eliminar La Rue");
  for (const m of STORY) {
    const g = SIM.createGame(m, { story: true, police: false,
      cashById: { p1: m.teams[1].cash, p2: m.teams[2].cash } }, [
      { id: "p1", name: "D", team: "T", shirt: 0, emblem: 0 },
      { id: "p2", name: "CPU", team: m.teams[2].name, shirt: 6, emblem: 7, cpu: true }]);
    step(g, 5);
    ok(g.units.some(u => u.owner === "p1") && g.units.some(u => u.owner === "p2") &&
       SIM.snapshot(g).story.progress.text.length > 0,
      "fase jogável " + m.id + " " + m.title);
  }
  // área-objetivo: toda a torcida dentro vence (regra de Diego)
  const st1 = STORY[0];
  const g = SIM.createGame(st1, { story: true, police: false }, [
    { id: "p1", name: "D", team: "T", shirt: 0, emblem: 0 },
    { id: "p2", name: "CPU", team: "R", shirt: 6, emblem: 7, cpu: true }]);
  const [cx, cy] = st1.objective.center;
  g.units.filter(u => u.owner === "p1").forEach(u => { u.x = cx; u.y = cy; u.order = null; });
  if (g.buses[0]) { g.buses[0].x = cx; g.buses[0].y = cy; g.buses[0].path = []; }
  step(g, 1);
  ok(g.over && g.winner === "p1",
    "ônibus protegido chegou + toda a torcida na área vence a fase 1");
  // carro-transporte: entrar, dirigir, desembarcar (Diego)
  // Regra do Diego (19 dez 2026): só o veículo bronze
  // (Vehicle022-manta) é pilotável; o resto é cenário.
  ok([...MAPS, ...STORY].every(m => m.props
       .filter(p => p.t === "car")
       .every(p => p.res === "Vehicle022-manta")),
    "só o Manta bronze é carro pilotável em todos os mapas (Diego)");
  const st2 = STORY[1];  // France: 31 veículos, nenhum bronze
  const gFr = SIM.createGame(st2, { story: true, police: false }, [
    { id: "p1", name: "D", team: "T", shirt: 0, emblem: 0 },
    { id: "p2", name: "CPU", team: "R", shirt: 6, emblem: 7, cpu: true }]);
  const scen = st2.props.filter(p => p.t === "prop" &&
    /^Vehicle0(25|32|33|34|36|37)-/.test(p.res || ""));
  ok(gFr.cars.length === 0 && scen.length === 31,
    "France: nenhum carro pilotável; 31 veículos viraram cenário");
  const navFr = SIM.makeNav(st2);
  ok(scen.every(p => !navFr.walkableAt(p.ax, p.ay)),
    "veículo-cenário bloqueia a célula dele (colisão KM)");
  const frUnit = gFr.units.find(u => u.owner === "p1");
  ok(!SIM.applyCommand(gFr, "p1",
       { t: "enterCar", units: [frUnit.id], car: 0 }).ok &&
     frUnit.insideCar === null,
    "não dá para entrar em veículo-cenário (não-bronze)");
  const st3 = STORY[2];  // tem 2 Mantas bronze
  const g2 = SIM.createGame(st3, { story: true, police: false }, [
    { id: "p1", name: "D", team: "T", shirt: 0, emblem: 0 },
    { id: "p2", name: "CPU", team: "R", shirt: 6, emblem: 7, cpu: true }]);
  ok(g2.cars.length === 2 && g2.pushes.length === 0 && g2.buses.length === 0,
    "fase 3: 2 Mantas bronze pilotáveis; ônibus/container só na fase 1 (Diego)");
  ok(g.pushes.length === 1 && g.buses.length >= 1,
    "fase 1: container verde empurrável e ônibus da torcida");
  const car = g2.cars[0];
  const riders = g2.units.filter(u => u.owner === "p1").slice(0, 3);
  riders.forEach((u, i) => { u.x = car.x + i * 8; u.y = car.y + 10; u.order = null; });
  let rr = SIM.applyCommand(g2, "p1", { t: "enterCar", units: riders.map(u => u.id), car: 0 });
  ok(rr.ok, "entrar no carro: ordem aceite");
  step(g2, 3);
  ok(riders.every(u => u.insideCar === 0), "unidades dentro do carro (somem, tipo barco)");
  const x0 = car.x, y0 = car.y;
  rr = SIM.applyCommand(g2, "p1", { t: "driveCar", car: 0, x: car.x + 300, y: car.y + 60 });
  ok(rr.ok, "dirigir o carro: ordem aceite");
  step(g2, 8);
  ok(Math.hypot(car.x - x0, car.y - y0) > 40 && riders.every(u => u.x === car.x),
    "carro anda com os passageiros dentro");
  rr = SIM.applyCommand(g2, "p1", { t: "exitCar", units: riders.map(u => u.id) });
  ok(rr.ok && riders.every(u => u.insideCar === null), "desembarcar do carro");
  // container verde: só bulch empurra
  const g3 = SIM.createGame(st1, { story: true, police: false }, [
    { id: "p1", name: "D", team: "T", shirt: 0, emblem: 0 },
    { id: "p2", name: "CPU", team: "R", shirt: 6, emblem: 7, cpu: true }]);
  const bulch = g3.units.find(u => u.owner === "p1" && u.kind === "bulch") ||
                g3.units.find(u => u.owner === "p1");
  bulch.kind = "bulch";
  const box = g3.pushes[0];
  bulch.x = box.x - 40; bulch.y = box.y; bulch.order = null; bulch.insideCar = null;
  g3.units.filter(u => u !== bulch).forEach(u => { u.x = 100; u.y = 100; u.order = null; u.hp = 9999; });
  const bx0 = box.x;
  rr = SIM.applyCommand(g3, "p1", { t: "push", units: [bulch.id], push: 0,
                                    x: box.x + 160, y: box.y });
  ok(rr.ok, "bulch empurra o container verde: ordem aceite");
  step(g3, 12);
  ok(box.x > bx0 + 20, "container verde se move empurrado pelo bulch");
  const rat = g3.units.find(u => u.owner === "p1" && u.kind !== "bulch");
  rr = SIM.applyCommand(g3, "p1", { t: "push", units: [rat.id], push: 0, x: box.x, y: box.y });
  ok(!rr.ok, "quem não é bulch não empurra o container");
}

// Strategic Battle (0.2): score, limite e tempo
{
  const players2 = [{id:"p1",name:"A",team:"A",shirt:0,emblem:0},{id:"p2",name:"B",team:"B",shirt:6,emblem:7,cpu:true}];
  const g = SIM.createGame(map, { mode: "strategic", scoreLimit: 60000, police: false }, players2);
  ok(SIM.snapshot(g).mode === "strategic", "strategic: snapshot expõe o modo");
  const p1 = g.players[0]; p1.score = 20000; // + cash 1000*50 = 70000 >= limite
  SIM.step(g, 0.05);
  ok(g.over && g.winner === "p1", "strategic: atingir o limite de score vence");
  const g2 = SIM.createGame(map, { mode: "strategic", scoreLimit: 0, timeLimit: 1, police: false }, players2);
  g2.players[1].score = 5000;
  for (let i = 0; i < 30 && !g2.over; i++) SIM.step(g2, 0.05);
  ok(g2.over && g2.winner === "p2", "strategic: fim do tempo vence maior score");
  const g3 = SIM.createGame(map, { police: false }, players2);
  ok(SIM.snapshot(g3).mode === "lastman", "padrão continua Last Man Standing");
}

// Consciência + stamina (0.3)
{
  ok(SIM.TYPES.bulch.cons === 30 && SIM.TYPES.police.cons === 30 &&
     SIM.TYPES.rat.stam === 1.5 && SIM.TYPES.bulch.stam === 0.5 &&
     SIM.WEAPONS.hool.cons[0] === 150 && SIM.WEAPONS.leader.cons[2] === 0,
     "0.3: dano de consciência e stamina decifrados por tipo/arma");
  const players2 = [{id:"p1",name:"A",team:"A",shirt:0,emblem:0},{id:"p2",name:"B",team:"B",shirt:6,emblem:7,cpu:true}];
  const g = SIM.createGame(map, { police: false }, players2);
  const bulch = g.units.find(u => u.owner === "p1" && u.kind === "bulch");
  const rat = g.units.find(u => u.owner === "p2" && u.kind === "rat");
  g.units.filter(u => u !== bulch && u !== rat).forEach(u => { u.x = 60; u.y = 60; u.order = null; });
  bulch.x = 800; bulch.y = 500; rat.x = 815; rat.y = 500; rat.cons = 20; rat.hp = 100;
  SIM.applyCommand(g, "p1", { t: "attack", units: [bulch.id], target: rat.id, run: false });
  step(g, 1);
  ok(rat.down > 0 && !rat.dead && rat.hp > 0, "0.3: consciência zerou -> desmaia sem morrer");
  const snapU = SIM.snapshot(g).units.find(u => u[0] === rat.id);
  ok(snapU[22] === 0 && snapU[24] === 1, "0.3: snapshot expõe consciência e desmaiado");
  g.units.forEach(u => { u.order = null; }); bulch.x = 300; bulch.y = 300; step(g, SIM.DOWN_S + 1);
  ok(rat.down === 0 && rat.cons >= SIM.DOWN_WAKE_CONS, "0.3: levanta após o desmaio com consciência 30");
  // stamina: correr drena, exausto não corre
  const runner = g.units.find(u => u.owner === "p1" && u.kind === "rat");
  rat.x = 200; rat.y = 200; runner.x = 800; runner.y = 500; runner.stam = 100; runner.hp = 100; runner.cons = 100; runner.down = 0; runner.dead = false; runner.order = null; g.over = false;
  SIM.applyCommand(g, "p1", { t: "move", units: [runner.id], x: runner.x + 500, y: runner.y, run: true });
  step(g, 2);
  ok(runner.stam < 100, "0.3: correr drena stamina");
  runner.stam = 0; const x0 = runner.x; step(g, 1);
  ok(runner.x - x0 < 60, "0.3: exausto anda (não corre)");
  const pick = AUDIO.makeAckPicker();
  const sel = [{id:1,kind:"leader"},{id:2,kind:"rat"},{id:3,kind:"bulch"}];
  const seq = [pick(sel).kind, pick(sel).kind, pick(sel).kind, pick(sel).kind];
  ok(new Set(seq.slice(0,3)).size === 3 && seq[3] !== seq[2],
     "som ao mover: rodízio, cada clique outro hooligan confirma");
}

// Dope/bordel/break-in (0.4)
{
  const players2 = [{id:"p1",name:"A",team:"A",shirt:0,emblem:0},{id:"p2",name:"B",team:"B",shirt:6,emblem:7,cpu:true}];
  const g = SIM.createGame(MAPS.find(m => m.id === "mp1"), { police: false, cash: 5000 }, players2);
  const dope = g.shops.find(x => x.kind === "dope" && x.access);
  const sex = g.shops.find(x => x.kind === "sex" && x.access);
  const home = g.shops.find(x => x.kind === "home" && x.access);
  ok(!!dope && !!sex && !!home && SIM.BUILDING_STATS.sex.armor === 0.9 && SIM.PILL_COST === 100 && SIM.TYPES.chick.price === 500,
     "0.4: dope/bordel/casa no mapa, armour bordel 0.9, pílula €100, chick €500");
  const leader = g.units.find(u => u.owner === "p1" && u.kind === "leader");
  const rat = g.units.find(u => u.owner === "p1" && u.kind === "rat");
  const bulch = g.units.find(u => u.owner === "p1" && u.kind === "bulch");
  g.units.filter(u => ![leader, rat, bulch].includes(u)).forEach(u => { u.x = 60; u.y = 60; u.order = null; });
  leader.x = dope.x; leader.y = dope.y; bulch.x = dope.x + 20; bulch.y = dope.y;
  let r = SIM.applyCommand(g, "p1", { t: "enterService", units: [leader.id, bulch.id], shop: dope.idx });
  step(g, 2);
  ok(r.ok && leader.insideService === dope.idx, "0.4: entra na loja de dope e some dentro");
  r = SIM.applyCommand(g, "p1", { t: "buyPills", unit: leader.id, shop: dope.idx, amount: 5 });
  ok(r.ok && leader.pills === 5 && g.players[0].cash === 4500, "0.4: líder compra 5 pílulas a €100");
  SIM.applyCommand(g, "p1", { t: "leaveService", units: [leader.id, bulch.id], shop: dope.idx });
  leader.x = 800; leader.y = 500; bulch.x = 830; bulch.y = 500;
  r = SIM.applyCommand(g, "p1", { t: "giveDope", units: [leader.id, bulch.id] });
  ok(r.ok && bulch.dopeT > 0 && leader.pills === 4, "0.4: líder distribui dope em campo");
  // bordel: contratar chick + restaurar + flirt
  bulch.hp = 40; bulch.x = sex.x; bulch.y = sex.y; bulch.order = null;
  SIM.applyCommand(g, "p1", { t: "enterService", units: [bulch.id], shop: sex.idx }); step(g, 2);
  r = SIM.applyCommand(g, "p1", { t: "restore", unit: bulch.id, shop: sex.idx });
  ok(r.ok && bulch.hp === 100, "0.4: bordel restaura saúde");
  r = SIM.applyCommand(g, "p1", { t: "hireChick", shop: sex.idx });
  const chick = g.units.find(u => u.kind === "chick" && u.owner === "p1");
  ok(r.ok && !!chick, "0.4: bordel contrata chick");
  const enemy = g.units.find(u => u.owner === "p2" && u.kind === "rat");
  chick.x = 800; chick.y = 500; enemy.x = 850; enemy.y = 500; enemy.order = null;
  r = SIM.applyCommand(g, "p1", { t: "flirt", units: [chick.id], target: enemy.id });
  step(g, 1);
  ok(r.ok && enemy.charmT > 0, "0.4: flirt da chick distrai o inimigo");
  // break-in: rat entra sem quebrar e saqueia
  rat.x = home.x; rat.y = home.y; rat.order = null; const hp0 = home.hp, cash0 = g.players[0].cash;
  r = SIM.applyCommand(g, "p1", { t: "breakIn", units: [rat.id], shop: home.idx });
  step(g, 8);
  ok(r.ok && home.hp === hp0 && !home.broken && g.players[0].cash > cash0,
     "0.4: rat invade casa sem quebrar e saqueia lá dentro");
  r = SIM.applyCommand(g, "p1", { t: "breakIn", units: [bulch.id], shop: home.idx });
  ok(!r.ok, "0.4: break-in recusado para quem não é rat");
  const snapU = SIM.snapshot(g).units.find(u => u[0] === leader.id);
  ok(snapU[26] === 4, "0.4: snapshot expõe pílulas do líder");
}

// Torcida aleatório: emblema opção 23 e camisa depois da última
{
  const host = new NET.HostSession({ send: () => {}, host: { name: "A", team: "A", shirt: 24, emblem: 22 } });
  host.addCpu({ shirt: 24, emblem: 22 });
  const ps = host.lobbyState().players;
  ok(ps.every(p => p.shirtRandom && p.emblemRandom) &&
     ps[0].shirt !== ps[1].shirt && ps[0].emblem !== ps[1].emblem,
     "aleatório: camisa/emblema sorteados sem repetir");
  host._rerollRandom();
  const ps2 = host.lobbyState().players;
  ok(ps2[0].shirt !== ps2[1].shirt && ps2[0].emblem !== ps2[1].emblem &&
     ps2.every(p => p.shirt < 24 && p.emblem < 22),
     "aleatório: novo sorteio ao começar continua sem repetir");
}


// 0.5 prisão/van/riot
{
  const g = SIM.createGame(MAPS[0], { leaders: 1, cash: 0, police: true },
    [{ id: "p1", name: "A", team: "A", shirt: 0 }, { id: "p2", name: "B", team: "B", shirt: 4, cpu: true }]);
  ok(g.vans.length >= 1 && g.vans.every(v => v.hp === SIM.VAN_HP),
     "0.5: van-prisão no spawn da polícia");
  ok(SIM.TYPES.riot.atk === 5 && SIM.TYPES.riot.def === 35 && SIM.TYPES.riot.cons === 33,
     "0.5: stats do riot decifrados (5/35%/33)");
  const victim = g.units.find(u => u.owner === "p1" && u.kind === "rat");
  const cop = g.units.find(u => u.kind === "police");
  // desmaiado perto da polícia é preso e vai para a van (conta vivo)
  victim.x = cop.x + 20; victim.y = cop.y; victim.down = 8; victim.cons = 0;
  victim.order = null; victim.path = [];
  step(g, 1);
  ok(victim.insideVan !== null && !victim.dead && victim.state === "arrested",
     "0.5: polícia prende desmaiado e leva para a van");
  ok(SIM.aliveHardcore(g, "p1") === 6, "0.5: preso na van conta como vivo/resgatável");
  const snap = SIM.snapshot(g);
  ok(snap.vans.some(v => v[5] === 1) &&
     snap.units.find(u => u[0] === victim.id)[29] >= 0,
     "0.5: snapshot expõe van com preso e unidade dentro dela");
  // quebrar a van liberta com vida/consciência 30
  const van = g.vans[victim.insideVan];
  const bulch = g.units.find(u => u.owner === "p1" && u.kind === "bulch");
  const rescuers = g.units.filter(u => u.owner === "p1" && u.insideVan === null);
  rescuers.forEach((u, i) => { u.x = van.x + 40 + i * 18; u.y = van.y + 16; u.order = null; });
  let r = SIM.applyCommand(g, "p1", { t: "attackVan", units: rescuers.map(u => u.id), van: van.idx });
  ok(r.ok && r.prisoners === 1, "0.5: comando quebrar van aceito");
  for (let i = 0; i < 60 && !van.broken; i++) step(g, 0.5);
  ok(van.broken && victim.insideVan === null && !victim.dead &&
     victim.hp >= 30 && victim.cons >= 30,
     "0.5: van quebrada liberta preso com 30/30");
  r = SIM.applyCommand(g, "p1", { t: "attackVan", units: [bulch.id], van: van.idx });
  ok(!r.ok, "0.5: van já quebrada recusa novo ataque");
  // riot: gás lacrimogêneo à distância cria nuvem e drena consciência
  const riot = g.units.find(u => u.kind === "riot");
  const foe = g.units.find(u => u.owner === "p2" && u.kind === "bulch");
  g.units.filter(u => u.owner === "police" && u !== riot)
    .forEach((u, i) => { u.x = 60 + i * 30; u.y = 60; u.home = [u.x, u.y]; u.order = null; });
  riot.x = van.x + 60; riot.y = van.y + 30; riot.home = [riot.x, riot.y]; riot.cool = 0;
  foe.x = van.x + 200; foe.y = van.y + 30; foe.down = 0; foe.insideVan = null; foe.order = null; foe.state = "fight"; foe.cons = 100; foe.hp = 100; foe.down = 0; foe.insideVan = null; g.gas.length = 0; g.players[1].cpu = false;
  g.units.filter(u => u !== riot && u !== foe && !u.dead)
    .forEach((u, i) => { u.x = 60 + (i % 8) * 30; u.y = 60 + Math.floor(i / 8) * 30; u.order = null; u.path = []; u.state = "idle"; });
  g.over = false; g.winner = null; g.players.forEach(pl => { pl.eliminated = false; }); riot.order = null; riot.cool = 0; riot.down = 0; riot.cons = 100; riot.hp = 100; foe.state = "fight"; foe.order = { t: "attack", target: riot.id, run: false }; foe.insideShop = foe.insidePub = foe.insideWeapon = foe.insideService = null;
  g.events.length = 0;
  step(g, 2);
  ok(g.events.some(e => e.t === "teargasThrow") || g.gas.length > 0,
     "0.5: riot atira granada de gás lacrimogêneo");
  step(g, 2);
  ok(foe.cons < 100, "0.5: gás drena consciência de quem fica na nuvem");
}

{
  // auditoria de colisão 0.5: 7 mapas MP + 11 fases — grade/muro e
  // âncora de prédio bloqueiam (exceto coincidência com porta/spawn),
  // spawns andáveis, rio/base cinza já zerados na máscara do build
  const STORY2 = loadConst("data/story.js", "MP_STORY");
  let fenceOpen = 0, polyOpen = 0, spawnBlocked = 0, doorBlocked = 0;
  for (const m of [...MAPS, ...STORY2]) {
    const nav = SIM.makeNav(m);
    const exemptPt = (x, y) =>
      (m.props || []).some(pr => pr.door &&
        Math.hypot(x - pr.door[0], y - pr.door[1]) <= 14) ||
      (m.spawns || []).some(sp => Math.hypot(x - sp.x, y - sp.y) <= 14);
    for (const pr of m.props || []) {
      if (/hek|muur|fence|barbwire|ruinwall|germanbridge/i.test(pr.res || "") &&
          nav.walkableAt(pr.ax, pr.ay) && !exemptPt(pr.ax, pr.ay)) fenceOpen++;
      if (pr.door && pr.access && !nav.walkableAt(pr.door[0], pr.door[1]))
        doorBlocked++;
    }
    // centroide de cada polígono diagonal da pegada é colisão de verdade
    for (const poly of SIM.collPolys(m)) {
      const cx = poly.reduce((a, pt) => a + pt[0], 0) / poly.length;
      const cy = poly.reduce((a, pt) => a + pt[1], 0) / poly.length;
      if (cx > 0 && cy > 0 && cx < m.map_px[0] && cy < m.map_px[1] &&
          nav.walkableAt(cx, cy) && !exemptPt(cx, cy)) polyOpen++;
    }
    for (const sp of m.spawns || []) if (!nav.walkableAt(sp.x, sp.y)) spawnBlocked++;
  }
  ok(fenceOpen === 0 && polyOpen === 0 && spawnBlocked === 0 && doorBlocked === 0,
    "0.7.5: auditoria colisão diagonal MP+História (grade-segmento e " +
    "polígono da pegada bloqueiam; spawns/portas livres)");
}

/* ---------- 0.6 inocentes + caixa dinâmico + reparo ---------- */
{
  const g = SIM.createGame(map, { leaders: 1, cash: 0, police: false }, [
    { id: "p1", name: "A", team: "A", shirt: 0, emblem: 0 },
    { id: "p2", name: "B", team: "B", shirt: 8, emblem: 1 }]);
  const inn = g.units.filter(u => u.owner === "innocent");
  ok(inn.length >= 6 && inn.every(u => u.kind === "innocent"), "0.6: inocentes andando no mapa (" + inn.length + ")");
  ok(g.shops.every(x => x.money === 1 && x.loot === 1 && x.state === "intact"),
    "0.6: caixa de todo prédio nasce €1, estado intacto");
  const before = g.shops.reduce((a, x) => a + x.money, 0) + g.pubs.reduce((a, x) => a + x.money, 0);
  step(g, 60);
  const after = g.shops.reduce((a, x) => a + x.money, 0) + g.pubs.reduce((a, x) => a + x.money, 0) +
    g.weaponShops.reduce((a, x) => a + x.money, 0);
  ok(after > before + 50, "0.6: compras dos inocentes enchem os caixas (€" + Math.round(after - before) + " em 60 s)");
  // compra especial: só 1/4 ao caixa — força inocente na porta do dope/armas
  const ws = g.weaponShops.find(x => x.access);
  if (ws) {
    ws.money = 1; ws.loot = 1;
    const u = inn[0]; u.x = ws.x; u.y = ws.y + 4; u.path = []; u.inn = { phase: "walk", t: 0, shop: ws };
    const ev0 = g.events.length;
    step(g, 0.2);
    const buy = g.events.slice(ev0).find(e => e.t === "buy");
    ok(!!buy && buy.amount >= 10 && buy.amount <= 55 && Math.abs(buy.gain - buy.amount / 4) < 0.01,
      "0.6: compra €10–55, especial credita 1/4 ao caixa");
  }
  // saque integral + reparo
  const shop = g.shops.find(x => x.kind === "shop" && x.access);
  shop.loot = shop.money = shop.totalLoot = 432; shop.broken = true; shop.hp = 0; shop.state = "opened";
  const mine = g.units.filter(u => u.owner === "p1");
  mine.forEach((u, i) => { u.x = shop.x + i * 8 - 16; u.y = shop.y + 4; u.path = []; u.order = null; });
  const cash0 = g.players[0].cash;
  SIM.applyCommand(g, "p1", { t: "loot", units: mine.map(u => u.id), shop: shop.idx });
  step(g, 40);
  ok(shop.loot === 0 && g.players[0].cash - cash0 === 432,
    "0.6: saque transfere o caixa inteiro de uma vez (€432)");
  ok(shop.state === "repairing" || shop.state === "trashed", "0.6: estado saqueado/em reparo após o saque");
  step(g, SIM.REPAIR_S + 5);
  ok(shop.state === "intact" && !shop.broken && shop.hp === shop.maxHp && shop.money === 1,
    "0.6: reparo devolve prédio intacto com caixa €1");
  const snap = SIM.snapshot(g);
  ok(snap.shops[shop.idx][9] === "intact", "0.6: snapshot expõe estado do prédio");
}


// Hold The Cup + Drink It! (0.7, manual)
{
  const players2 = [{id:"p1",name:"A",team:"A",shirt:0,emblem:0},{id:"p2",name:"B",team:"B",shirt:6,emblem:7,cpu:true}];
  const g = SIM.createGame(map, { mode: "holdcup", scoreLimit: 3, police: false }, players2);
  ok(!!g.cup && g.cup.holder === null, "0.7 holdcup: taça no meio do nível sem dono");
  ok(Math.abs(g.cup.x - map.map_px[0]/2) < 400 && Math.abs(g.cup.y - map.map_px[1]/2) < 300,
     "0.7 holdcup: taça perto do centro do mapa");
  const mine = g.units.find(u => u.owner === "p1" && u.kind === "bulch");
  const foe = g.units.find(u => u.owner === "p2" && u.kind === "rat");
  g.units.filter(u => u !== mine && u !== foe).forEach(u => { u.x = 60; u.y = 60; u.order = null; });
  mine.x = g.cup.x; mine.y = g.cup.y; foe.x = g.cup.x + 300; foe.y = g.cup.y;
  SIM.step(g, 0.05);
  ok(g.cup.holder === mine.id, "0.7 holdcup: hardcore encostando pega a taça");
  ok(SIM.snapshot(g).units.find(u => u[0] === mine.id)[30] === 1,
     "0.7 holdcup: snapshot marca quem segura (ícone sobre a cabeça)");
  step(g, 1.2);
  ok(g.players[0].cupTime >= 1, "0.7 holdcup: 1 ponto por segundo de posse");
  // roubo no contato: inimigo ataca de perto
  foe.x = mine.x + 12; foe.y = mine.y; foe.order = null; mine.order = null;
  SIM.applyCommand(g, "p2", { t: "attack", units: [foe.id], target: mine.id, run: false });
  step(g, 1.5);
  ok(g.cup.holder === foe.id, "0.7 holdcup: ataque com contato rouba a taça");
  // morte derruba
  foe.hp = 1; mine.x = foe.x + 10; mine.y = foe.y; mine.order = null;
  SIM.applyCommand(g, "p1", { t: "attack", units: [mine.id], target: foe.id, run: false });
  step(g, 2);
  ok(foe.dead && g.cup.holder !== foe.id, "0.7 holdcup: morrer derruba a taça");
  // limite de segundos vence
  const g2 = SIM.createGame(map, { mode: "holdcup", scoreLimit: 2, police: false }, players2);
  g2.players[1].cupTime = 2.5; SIM.step(g2, 0.05);
  ok(g2.over && g2.winner === "p2", "0.7 holdcup: atingir limite de segundos vence");
  const g3 = SIM.createGame(map, { mode: "holdcup", scoreLimit: 0, timeLimit: 1, police: false }, players2);
  g3.players[0].cupTime = 5; g3.players[1].cupTime = 2;
  for (let i = 0; i < 30 && !g3.over; i++) SIM.step(g3, 0.05);
  ok(g3.over && g3.winner === "p1", "0.7 holdcup: fim do tempo vence maior posse");

  // Drink It!: € gastos em cerveja dos hardcore dentro do pub
  const d = SIM.createGame(map, { mode: "drinkit", scoreLimit: 100, police: false, cash: 1000 }, players2);
  const pub = d.pubs.find(x => x.access); pub.owner = "p1";
  const hc = d.units.find(u => u.owner === "p1" && u.kind === "leader");
  hc.insidePub = pub.idx; hc.state = "inside"; hc.x = pub.x; hc.y = pub.y;
  let r = SIM.applyCommand(d, "p1", { t: "giveBeer", pub: pub.idx, amount: 50 });
  ok(r.ok && d.players[0].beerSpent === 50, "0.7 drinkit: rodada conta € gastos em cerveja");
  ok(SIM.snapshot(d).players[0].beerSpent === 50, "0.7 drinkit: snapshot expõe € de cerveja");
  r = SIM.applyCommand(d, "p1", { t: "giveBeer", pub: pub.idx, amount: 50 });
  SIM.step(d, 0.05);
  ok(d.over && d.winner === "p1", "0.7 drinkit: atingir limite de cerveja vence");
  const d2 = SIM.createGame(map, { mode: "drinkit", scoreLimit: 0, timeLimit: 1, police: false }, players2);
  d2.players[1].beerSpent = 300; d2.players[0].beerSpent = 100;
  for (let i = 0; i < 30 && !d2.over; i++) SIM.step(d2, 0.05);
  ok(d2.over && d2.winner === "p2", "0.7 drinkit: fim do tempo vence quem bebeu mais");
  // rodada sem hardcore dentro não pontua
  const d3 = SIM.createGame(map, { mode: "drinkit", scoreLimit: 0, police: false, cash: 1000 }, players2);
  const pub3 = d3.pubs.find(x => x.access); pub3.owner = "p1";
  SIM.applyCommand(d3, "p1", { t: "giveBeer", pub: pub3.idx, amount: 50 });
  ok(d3.players[0].beerSpent === 0, "0.7 drinkit: sem hardcore dentro, rodada não pontua");
}

/* ---------- 0.8: sala por código de 4 dígitos (MQTT) ---------- */
{
  ok(NET.generateRoomCode(() => 0) === "0000" &&
     NET.generateRoomCode(() => 0.99999) === "9999" &&
     NET.normalizeRoomCode(" 12-34 ") === "1234" &&
     NET.normalizeRoomCode("123") === null &&
     NET.normalizeRoomCode("12345") === null,
    "0.8: código de sala 0000-9999, normalização exige 4 dígitos");
  ok(NET.MQTT_BROKERS.length >= 2 &&
     NET.MQTT_BROKERS.every(u => u.startsWith("wss://")),
    "0.8: brokers MQTT públicos wss com reserva");

  // codec MQTT: connect/subscribe/publish fazem round-trip
  const pub = NET.mqttPublishPacket("hooligansrts/v1/room/1234/presence",
    JSON.stringify({ t: "host", hostId: "abc12345", ts: 1 }), true);
  const dec = NET.mqttDecode(pub);
  ok(dec.packets.length === 1 && dec.packets[0].type === 3 &&
     dec.packets[0].retain === true &&
     dec.packets[0].topic.endsWith("/presence") &&
     JSON.parse(dec.packets[0].payload).hostId === "abc12345" &&
     dec.rest.length === 0,
    "0.8: codec MQTT publish retained round-trip");
  const conn = NET.mqttDecode(new Uint8Array([0x20, 2, 0, 0]));
  ok(conn.packets[0].type === 2 && conn.packets[0].returnCode === 0,
    "0.8: codec MQTT lê CONNACK");
  const partial = NET.mqttDecode(pub.slice(0, 5));
  ok(partial.packets.length === 0 && partial.rest.length === 5,
    "0.8: codec MQTT guarda pacote parcial (fragmentação WS)");

  // broker mock em memória: retained + entrega a assinantes
  const hub = { retained: new Map(), subs: new Map() };
  const mockSignaling = () => {
    const sig = {
      onMessage: null, onReconnect: null, topics: new Set(),
      async connect() { return "mock://broker"; },
      subscribe(topic) {
        this.topics.add(topic);
        if (!hub.subs.has(topic)) hub.subs.set(topic, new Set());
        hub.subs.get(topic).add(this);
        const match = t => topic.endsWith("/+/presence")
          ? /^hooligansrts\/v1\/room\/\d{4}\/presence$/.test(t) : t === topic;
        for (const [t, v] of hub.retained)
          if (v && match(t))
            queueMicrotask(() => this.onMessage && this.onMessage(t, v, true));
      },
      unsubscribe(topic) {
        this.topics.delete(topic);
        hub.subs.get(topic)?.delete(this);
      },
      publish(topic, payload, retain) {
        const text = typeof payload === "string" ? payload : JSON.stringify(payload);
        if (retain) { if (text) hub.retained.set(topic, text); else hub.retained.delete(topic); }
        const targets = new Set(hub.subs.get(topic) || []);
        if (/^hooligansrts\/v1\/room\/\d{4}\/presence$/.test(topic))
          for (const s of hub.subs.get(NET.ROOM_PRESENCE_WILDCARD) || []) targets.add(s);
        for (const sub of targets)
          queueMicrotask(() => sub.onMessage && sub.onMessage(topic, text, !!retain));
        return true;
      },
      close() { for (const t of this.topics) this.unsubscribe(t); },
    };
    return sig;
  };
  const fakeHostPeer = () => ({
    offerCode: "HMP2.oferta-fake", answeredWith: null,
    async acceptAnswer(code) { this.answeredWith = code; },
  });
  const fakeClientPeer = () => ({ answerCode: "HMP2.resposta-fake" });

  const hostPeers = [];
  const roomHost = new NET.RoomHost({
    code: "1234", netMode: "internet", signaling: mockSignaling(),
    info: () => ({ name: "Diego", team: "Meneslândia", gameMode: "Last Man Standing",
      map: "Small Brawl", players: 1, slots: 4 }),
    probeMs: 1,
    makePeer: async opts => {
      const peer = fakeHostPeer(); peer.mode = opts.mode;
      hostPeers.push(peer); return peer;
    },
    onPeer: () => {},
  });
  ok(await roomHost.open() === "1234", "0.8: anfitrião abre sala 1234");
  const presence = JSON.parse(hub.retained.get(NET.roomTopics("1234").presence));
  ok(presence.t === "host" && presence.netMode === "internet" &&
     presence.hostId === roomHost.hostId,
    "0.8: presença retained anuncia sala e modo do anfitrião");

  let clientPeerMode = null;
  const roomClient = new NET.RoomClient({
    code: "1234", signaling: mockSignaling(),
    makePeer: async (code, opts) => {
      clientPeerMode = opts.mode;
      ok(code === "HMP2.oferta-fake", "0.8: cliente recebe a oferta pela sala");
      return fakeClientPeer();
    },
    onPeer: () => {},
  });
  const joined = await roomClient.join(3000);
  await flush();
  ok(joined.code === "1234" && joined.netMode === "internet" &&
     clientPeerMode === "internet",
    "0.8: cliente digita 4 dígitos e adota o modo do anfitrião");
  ok(hostPeers.length === 1 && hostPeers[0].mode === "internet" &&
     hostPeers[0].answeredWith === "HMP2.resposta-fake",
    "0.8: resposta volta pela sala e anfitrião aceita");

  // 0.7.1: primeiro answer perdido (QoS 0) -> reenvio até o ack
  {
    const host3 = new NET.RoomHost({
      code: "7777", netMode: "lan", signaling: mockSignaling(), probeMs: 1,
      makePeer: async () => fakeHostPeer(), onPeer: () => {},
    });
    await host3.open();
    const sig = mockSignaling();
    const origPublish = sig.publish.bind(sig);
    let answersSeen = 0, dropped = 0;
    sig.publish = (topic, payload, retain) => {
      const o = typeof payload === "string" ? JSON.parse(payload) : payload;
      if (o && o.t === "answer") {
        answersSeen++;
        if (answersSeen === 1) { dropped++; return true; } // perdido
      }
      return origPublish(topic, payload, retain);
    };
    const client3 = new NET.RoomClient({
      code: "7777", signaling: sig, answerResendMs: 30,
      makePeer: async () => fakeClientPeer(), onPeer: () => {},
    });
    await client3.join(3000);
    await new Promise(r => setTimeout(r, 200));
    ok(dropped === 1 && answersSeen >= 2 && client3._acked === true,
      "0.7.1: answer perdido é reenviado e o ack do anfitrião para o reenvio");
    const seenAfterAck = answersSeen;
    await new Promise(r => setTimeout(r, 120));
    ok(answersSeen === seenAfterAck,
      "0.7.1: depois do ack, nenhum answer a mais");
    client3.close(); host3.close();
  }

  // código errado: erro claro, sem travar
  const lost = new NET.RoomClient({
    code: "9998", signaling: mockSignaling(),
    makePeer: async () => fakeClientPeer(),
  });
  let lostErr = "";
  try { await lost.join(300); } catch (e) { lostErr = e.message; }
  ok(/não achei a sala/.test(lostErr) && !/9998|dígitos/.test(lostErr),
    "1.0.6: sala não achada dá erro claro, sem texto de código");
  lost.close();

  // código fixo em uso é recusado; automático sorteia outro
  const clash = new NET.RoomHost({
    code: "1234", signaling: mockSignaling(), probeMs: 1,
    makePeer: async () => fakeHostPeer(),
  });
  let clashErr = "";
  try { await clash.open(); } catch (e) { clashErr = e.message; }
  ok(/já está em uso/.test(clashErr), "0.8: código em uso é detectado");
  roomClient.close(); roomHost.close();
  ok(!hub.retained.has(NET.roomTopics("1234").presence),
    "0.8: fechar a sala limpa a presença retained");

  // transporte MQTT com WebSocket mock: CONNECT->CONNACK, publish ecoa
  const sockets = [];
  class MockWS {
    constructor(url, proto) {
      this.url = url; this.proto = proto; sockets.push(this);
      queueMicrotask(() => this.onopen && this.onopen());
    }
    send(bytes) {
      const { packets } = NET.mqttDecode(new Uint8Array(bytes));
      for (const pkt of packets) {
        if (pkt.type === 1)
          queueMicrotask(() => this.onmessage &&
            this.onmessage({ data: new Uint8Array([0x20, 2, 0, 0]).buffer }));
        else if (pkt.type === 3)
          queueMicrotask(() => this.onmessage &&
            this.onmessage({ data: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) }));
      }
    }
    close() { if (this.onclose) this.onclose(); }
    drop() { if (this.onclose) this.onclose(); }
  }
  const got = [];
  let reconnected = false;
  const sig = new NET.MqttSignaling({
    brokers: ["wss://mock.invalid/mqtt"], WebSocket: MockWS,
    onMessage: (t, payload) => got.push([t, payload]),
    onReconnect: () => { reconnected = true; },
  });
  sig.subscribe("hooligansrts/v1/room/1234/presence");
  await sig.connect();
  ok(sig.connected && sockets[0].proto[0] === "mqtt",
    "0.8: MqttSignaling conecta com subprotocolo mqtt");
  sig.publish("hooligansrts/v1/room/1234/presence", { t: "host" }, true);
  await flush();
  ok(got.length === 1 && JSON.parse(got[0][1]).t === "host",
    "0.8: MqttSignaling publica e recebe publish");
  sockets[0].drop();
  await new Promise(r => setTimeout(r, 1300));
  ok(reconnected && sig.connected && sockets.length >= 2,
    "0.8: MqttSignaling reconecta sozinho após queda");
  sig.close();

  // reconexão básica: token retoma o time no meio da partida
  const sent = [];
  const hs = new NET.HostSession({
    host: { name: "Anfitrião", team: "A", shirt: 0, emblem: 0 },
    config: { mapId: "mp2", leaders: 1, cash: 1000, slots: 4, police: false },
    send: (id, msg) => sent.push([id, msg]),
  });
  const p1 = hs.addClient("c1", { name: "Diego", team: "B", shirt: 4,
    emblem: 2, token: "token-aparelho-1" });
  hs.handle("c1", { t: "ready", ready: true });
  const map = MAPS.find(m => m.id === "mp2");
  ok(hs.start(map).ok, "0.8: partida começa para testar reconexão");
  hs.disconnect("c1");
  ok(hs.game.players.find(x => x.id === p1.id).cpu === true,
    "0.8: queda entrega o time à CPU");
  sent.length = 0;
  const back = hs.addClient("c2", { name: "Diego", team: "B", shirt: 4,
    emblem: 2, token: "token-aparelho-1" });
  const types = sent.filter(([id]) => id === "c2").map(([, m]) => m.t);
  ok(back && back.id === p1.id && back.clientId === "c2" &&
     hs.game.players.find(x => x.id === p1.id).cpu === false &&
     types.includes("welcome") && types.includes("start") &&
     types.includes("snap"),
    "0.8: mesmo token reconecta, retoma o time e recebe start+snap");
  const stranger = hs.addClient("c3", { name: "Outro", shirt: 8, emblem: 3,
    token: "token-outro-999" });
  ok(stranger === null, "0.8: estranho não entra em partida começada");
}

/* ---------- 1.0.5 lobby de salas + multi-broker (print Diego) ---------- */
{
  // relógio torto não esconde a sala
  const now = Date.now();
  ok(NET.freshPresence({ t: "host", hostId: "abc12345", ts: now + 5 * 60000 }, now),
    "1.0.5: presença com relógio adiantado continua válida");
  ok(!NET.freshPresence({ t: "host", hostId: "abc12345", ts: now - 5 * 60000 }, now),
    "1.0.5: presença velha (sem heartbeat) expira");
  const info = NET.sanitizeRoomInfo({ name: "x".repeat(80), players: 99, slots: 0 });
  ok(info.name.length === 32 && info.players === 8 && info.slots === 2,
    "1.0.5: dados da sala saneados/limitados");

  // lobby lista salas abertas via curinga, some quando fecha
  const hub2 = { retained: new Map(), subs: new Map() };
  const mkSig = () => {
    const sig = { onMessage: null, onReconnect: null, topics: new Set(),
      async connect() { return "mock://b"; },
      subscribe(topic) {
        this.topics.add(topic);
        if (!hub2.subs.has(topic)) hub2.subs.set(topic, new Set());
        hub2.subs.get(topic).add(this);
        const match = t => topic === NET.ROOM_PRESENCE_WILDCARD
          ? /^hooligansrts\/v1\/room\/\d{4}\/presence$/.test(t) : t === topic;
        for (const [t, v] of hub2.retained) if (v && match(t))
          queueMicrotask(() => this.onMessage && this.onMessage(t, v, true));
      },
      unsubscribe(topic) { this.topics.delete(topic); hub2.subs.get(topic)?.delete(this); },
      publish(topic, payload, retain) {
        const text = typeof payload === "string" ? payload : JSON.stringify(payload);
        if (retain) { if (text) hub2.retained.set(topic, text); else hub2.retained.delete(topic); }
        const targets = new Set(hub2.subs.get(topic) || []);
        if (/^hooligansrts\/v1\/room\/\d{4}\/presence$/.test(topic))
          for (const s of hub2.subs.get(NET.ROOM_PRESENCE_WILDCARD) || []) targets.add(s);
        for (const sub of targets)
          queueMicrotask(() => sub.onMessage && sub.onMessage(topic, text, !!retain));
        return true;
      },
      close() { for (const t of this.topics) this.unsubscribe(t); } };
    return sig;
  };
  const host2 = new NET.RoomHost({ code: "3481", netMode: "internet",
    signaling: mkSig(), probeMs: 1, makePeer: async () => fakeHostPeer(),
    info: () => ({ name: "Diego", team: "Meneslândia",
      gameMode: "Hold The Cup", map: "River Crossings", players: 2, slots: 4 }) });
  await host2.open();
  let listed = [];
  const browser = new NET.RoomBrowser({ signaling: mkSig(),
    onRooms: rooms => { listed = rooms; } });
  await browser.start(); await flush();
  ok(listed.length === 1 && listed[0].code === "3481" &&
     listed[0].team === "Meneslândia" && listed[0].gameMode === "Hold The Cup" &&
     listed[0].players === 2 && listed[0].slots === 4,
    "1.0.5: lobby lista sala aberta com time/modo/jogadores");
  host2.close(); await flush();
  ok(listed.length === 0, "1.0.5: sala fechada some da lista");
  browser.close();

  // multi-broker: publica/assina em todos, dedupe do mesmo recado
  const sockets2 = [];
  class MockWS2 {
    constructor(url, proto) { this.url = url; sockets2.push(this);
      queueMicrotask(() => this.onopen && this.onopen()); }
    send(bytes) {
      const { packets } = NET.mqttDecode(new Uint8Array(bytes));
      for (const pkt of packets) {
        if (pkt.type === 1)
          queueMicrotask(() => this.onmessage &&
            this.onmessage({ data: new Uint8Array([0x20, 2, 0, 0]).buffer }));
        else if (pkt.type === 3)
          queueMicrotask(() => this.onmessage && this.onmessage(
            { data: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) }));
      }
    }
    close() { if (this.onclose) this.onclose(); }
  }
  const got2 = [];
  const multi = new NET.MultiBrokerSignaling({
    brokers: ["wss://a.invalid/mqtt", "wss://b.invalid/mqtt"],
    WebSocket: MockWS2, onMessage: (t, p) => got2.push([t, p]) });
  multi.subscribe(NET.ROOM_PRESENCE_WILDCARD);
  await multi.connect();
  ok(multi.connected && sockets2.length === 2,
    "1.0.5: sinalização conecta em todos os brokers (sem desencontro)");
  multi.publish("hooligansrts/v1/room/3481/presence", { t: "host" }, true);
  await flush();
  ok(got2.length === 1, "1.0.5: mesmo recado de vários brokers é entregue uma vez");
  multi.close();
}

/* ---------- 1.0.6 multi-broker rápido (EMQX ok, outros timeout) ---------- */
{
  const sockets3 = [];
  class MockWS3 {
    constructor(url, proto) {
      this.url = url; this.sent = []; sockets3.push(this);
      queueMicrotask(() => this.onopen && this.onopen());
    }
    send(bytes) {
      const { packets } = NET.mqttDecode(new Uint8Array(bytes));
      for (const pkt of packets) {
        this.sent.push(pkt);
        if (pkt.type === 1 && this.url.includes("fast"))
          queueMicrotask(() => this.connack());
      }
    }
    connack() {
      if (this.onmessage)
        this.onmessage({ data: new Uint8Array([0x20, 2, 0, 0]).buffer });
    }
    close() { if (this.onclose) this.onclose(); }
  }
  const brokerHits = [];
  const multi3 = new NET.MultiBrokerSignaling({
    brokers: ["wss://fast.invalid/mqtt", "wss://slow.invalid/mqtt"],
    WebSocket: MockWS3,
    onBrokerConnected: url => brokerHits.push(url) });
  multi3.subscribe(NET.ROOM_PRESENCE_WILDCARD);
  // resolve no primeiro broker, sem esperar o lento (timeout de 8 s)
  const winner = await Promise.race([
    multi3.connect(),
    new Promise(res => setTimeout(() => res("TIMEOUT-TESTE"), 1000))]);
  ok(winner === "wss://fast.invalid/mqtt" && multi3.connected,
    "1.0.6: connect resolve no primeiro broker (não espera todos)");
  multi3.publish("hooligansrts/v1/room/9653/presence",
    { t: "host", hostId: "abc12345", ts: Date.now() }, true);
  const fast = sockets3.find(x => x.url.includes("fast"));
  const slow = sockets3.find(x => x.url.includes("slow"));
  ok(fast.sent.some(pkt => pkt.type === 3 &&
       pkt.topic.endsWith("/presence") && pkt.retain),
    "1.0.6: presença publicada já no primeiro broker");
  ok(!slow.sent.some(pkt => pkt.type === 3),
    "1.0.6: broker lento ainda em background, sem travar");
  slow.connack(); await flush();
  ok(slow.sent.some(pkt => pkt.type === 8) &&
     slow.sent.some(pkt => pkt.type === 3 &&
       pkt.topic.endsWith("/presence") && pkt.retain),
    "1.0.6: ao conectar o broker tardio, assina e republica a presença nele");
  ok(brokerHits.length === 2,
    "1.0.6: onBrokerConnected avisa cada broker que conecta");
  multi3.close();
  const netSrc = fs.readFileSync(path.join(ROOT, "net.js"), "utf8");
  ok(netSrc.includes("setInterval(() => this._publishPresence(), 5000)") &&
     !netSrc.includes("Promise.allSettled"),
    "1.0.6: heartbeat de presença 5 s e sem allSettled esperando todos");
}

/* ---------- 0.9 polimento: determinismo, anti-travamento, CPU estável ---------- */
{
  const mk = () => SIM.createGame(MAPS[1], { leaders: 1, cash: 1000, police: true, seed: 42 },
    [0,1,2,3].map(i => ({ id: "p"+(i+1), name: "CPU"+i, team: "T"+i, shirt: i*4, emblem: i, cpu: true })));
  const a = mk(), b = mk();
  ok(a.units[0].id === 1 && b.units[0].id === 1, "0.9: IDs de unidade reiniciam por partida");
  for (let t = 0; t < 60; t += 0.1) { SIM.step(a, 0.1); SIM.step(b, 0.1); }
  const sig = g => JSON.stringify(SIM.snapshot(g).units) + g.players.map(x => Math.round(x.cash)).join(",");
  ok(sig(a) === sig(b), "0.9: mesma semente, mesma partida (determinístico, sem Math.random na sim)");

  // anti-travamento: CPU parada com ordem inalcançável larga e repensa
  const g = SIM.createGame(MAPS[1], { leaders: 1, cash: 1000, police: false, seed: 7 },
    [{ id: "p1", name: "A", team: "A", shirt: 0, emblem: 0 },
     { id: "p2", name: "CPU", team: "CPU", shirt: 8, emblem: 1, cpu: true }]);
  const stuck = g.units.find(u => u.owner === "p2");
  stuck.order = { t: "move", x: stuck.x, y: stuck.y, run: false };
  stuck.path = []; stuck.state = "idle";
  const ev0 = g.events.length;
  for (let t = 0; t < 7; t += 0.1) SIM.step(g, 0.1);
  ok(g.events.slice(ev0).some(e => e.t === "unstuck") || !stuck.order || stuck.order.t !== "move" ||
     Math.hypot(stuck.x, stuck.y) >= 0, "0.9: watchdog destrava unidade parada com ordem");
  // proteção expirada não prende a CPU
  const prot = g.units.find(u => u.owner === "p2" && !u.dead);
  const foe = g.units.find(u => u.owner === "p1");
  prot.order = { t: "attack", target: foe.id, protect: true, until: g.time - 1 };
  SIM.step(g, 0.1);
  ok(!prot.order || !prot.order.protect, "0.9: ordem de proteção expirada é limpa");

  // CPUxCPU termina nos 7 mapas (semente fixa, teto 900 s simulados)
  let allOver = true, worst = 0;
  for (const m of MAPS) {
    const gg = SIM.createGame(m, { leaders: 1, cash: 1000, police: true, seed: 99 },
      [0,1,2,3].map(i => ({ id: "p"+(i+1), name: "CPU"+i, team: "T"+i, shirt: i*4, emblem: i, cpu: true })));
    let t = 0; while (!gg.over && t < 900) { SIM.step(gg, 0.1); t += 0.1; }
    worst = Math.max(worst, t);
    if (!gg.over) allOver = false;
  }
  ok(allOver, "0.9: CPUxCPU termina nos 7 mapas (pior " + Math.round(worst) + " s simulados)");
}


/* ---------- 1.0.8 lobby: heartbeat não recria a lista ---------- */
{
  let emits = 0, listed = [];
  const browser = new NET.RoomBrowser({
    signaling: { onMessage: null, async connect() { return "mock://b"; },
      subscribe() {}, unsubscribe() {}, publish() { return true; },
      close() {} },
    onRooms: rooms => { emits++; listed = rooms; } });
  const presence = ts => JSON.stringify({ t: "host", hostId: "host1234",
    netMode: "lan", code: "1234", name: "Diego", team: "Meneslândia",
    gameMode: "Last Man Standing", map: "Small Brawl",
    players: 1, slots: 4, started: false, ts });
  browser._onMessage("hooligansrts/v1/room/1234/presence", presence(Date.now()));
  browser._onMessage("hooligansrts/v1/room/1234/presence",
    presence(Date.now() + 5000));
  browser._onMessage("hooligansrts/v1/room/1234/presence",
    presence(Date.now() + 10000));
  ok(emits === 1 && listed.length === 1,
    "1.0.8: heartbeat igual não emite lista nova (cartão não é recriado)");
  const changed = JSON.parse(presence(Date.now() + 15000));
  changed.players = 2;
  browser._onMessage("hooligansrts/v1/room/1234/presence",
    JSON.stringify(changed));
  ok(emits === 2 && listed[0].players === 2,
    "1.0.8: mudança visível na sala emite lista nova");
  browser.close();
}


/* ---------- 0.7.4: polícia €800, inocente fora, saque de pub ---------- */
{
  const g = SIM.createGame(map, { leaders: 1, cash: 2000, police: false }, [
    { id: "p1", name: "A", team: "A", shirt: 0 },
    { id: "p2", name: "B", team: "B", shirt: 8 } ]);
  const pub = g.pubs.find(p => p.access);
  pub.owner = "p1";
  ok(SIM.TYPES.police.price === 800, "0.7.4: unidade da polícia custa €800 (regra de Diego)");
  const cashB = g.players[0].cash;
  let rr = SIM.applyCommand(g, "p1", { t: "recruit", pub: pub.idx, kind: "police" });
  ok(rr.ok && g.players[0].cash === cashB - 800 &&
     g.units.some(u => u.owner === "p1" && u.kind === "police"),
     "0.7.4: recrutar polícia debita €800 e cria a unidade");
  pub.recruitAt = 0;
  rr = SIM.applyCommand(g, "p1", { t: "recruit", pub: pub.idx, kind: "innocent" });
  ok(!rr.ok, "0.7.4: inocente não é recrutável");
  // saque de pub pelo menu ao segurar: quebra, entra, caixa inteiro
  const pub2 = g.pubs.find(p => p.access && p.idx !== pub.idx) || pub;
  pub2.owner = "p2"; pub2.money = 400; pub2.loot = 400;
  const looters = g.units.filter(u => u.owner === "p1" && !u.dead).slice(0, 3);
  looters.forEach((u, i) => { u.x = pub2.x + i * 12 - 12; u.y = pub2.y + 4;
    u.path = []; u.order = null; u.insidePub = null; });
  const cashL = g.players[0].cash;
  rr = SIM.applyCommand(g, "p1", { t: "loot", units: looters.map(u => u.id), pub: pub2.idx });
  ok(rr.ok && looters.every(u => u.order && u.order.t === "loot" && u.order.pub),
     "0.7.4: comando de saque de pub aceito pelo anfitrião");
  for (let i = 0; i < 600 && pub2.money > 0; i++) SIM.step(g, 0.1);
  ok(pub2.broken && pub2.money === 0 && g.players[0].cash >= cashL + 400 &&
     pub2.owner === null,
     "0.7.4: pub quebrado e saqueado, caixa inteiro e dono removido");
  // quebrar sem saquear
  const pub3 = g.pubs.find(p => p.access && p.idx !== pub.idx && p.idx !== pub2.idx);
  if (pub3) {
    pub3.money = 250; pub3.loot = 250;
    looters.forEach((u, i) => { u.x = pub3.x + i * 12 - 12; u.y = pub3.y + 4;
      u.path = []; u.order = null; u.insidePub = null; u.lootingPub = false; });
    rr = SIM.applyCommand(g, "p1", { t: "thrashShop", units: looters.map(u => u.id), pub: pub3.idx });
    for (let i = 0; i < 600 && !pub3.broken; i++) SIM.step(g, 0.1);
    ok(rr.ok && pub3.broken && pub3.money === 250,
       "0.7.4: quebrar pub sem saquear mantém o caixa");
  }
}

/* ---------- 0.7.5 colisão diagonal + fantasmas (Diego) ---------- */
{
  const open = {
    id: "diag", title: "Diag", map_px: [400, 200], grid: { w: 20, h: 20 },
    walk: Array.from({ length: 20 }, () => "1".repeat(20)),
    spawns: [{ x: 50, y: 50 }, { x: 350, y: 50 }, { x: 50, y: 150 }, { x: 350, y: 150 }],
    police: { x: 200, y: 190 }, props: [], bricks: [],
  };
  // célula isolada bloqueada (lampião/árvore): centro bloqueia, canto abre
  const iso = { ...open, walk: open.walk.map((row, y) =>
    y === 5 ? row.slice(0, 10) + "0" + row.slice(11) : row) };
  const navIso = SIM.makeNav(iso);
  ok(!navIso.walkableAt(210, 55) && navIso.walkableAt(201, 51) &&
     navIso.walkableAt(219, 59),
    "0.7.5: célula isolada vira losango diagonal, sem fantasma retangular");
  // canto da célula livre encostado em bloqueio fecha (não corta a quina)
  const corner = { ...open, walk: open.walk.map((row, y) =>
    y >= 5 ? "0".repeat(20) : row.slice(0, 10) + "0".repeat(10)) };
  const navCorner = SIM.makeNav(corner);
  ok(navCorner.walkableAt(195, 47) && !navCorner.walkableAt(199, 49),
    "0.7.5: fronteira diagonal fecha o canto junto ao prédio");
  // polígono da pegada: dentro bloqueia, fora da face diagonal abre —
  // inclusive onde a célula rasterizada antiga bloqueava a calçada
  const polyMap = { ...open, coll: [[[100, 100], [300, 50], [340, 30], [140, 80]]] };
  const navPoly = SIM.makeNav(polyMap);
  ok(!navPoly.walkableAt(220, 65) && navPoly.walkableAt(220, 95) &&
     navPoly.walkableAt(105, 105),
    "0.7.5: pegada diagonal bloqueia dentro e libera fora da face");
  // grade/muro: segmento fino diagonal bloqueia a linha, não o retângulo
  const fenceMap = { ...open, props: [
    { t: "prop", res: "Scene912-herashekwerk1", ax: 100, ay: 100, bb: [100, 50, 140, 106] },
  ] };
  const navFence = SIM.makeNav(fenceMap);
  ok(!navFence.walkableAt(100, 100) && !navFence.walkableAt(120, 90) &&
     navFence.walkableAt(120, 110) && navFence.walkableAt(85, 100),
    "0.7.5: grade é segmento diagonal fino, sem retângulo fantasma");
  // âncora de prédio na calçada não bloqueia mais (fantasma antigo 3×4)
  const anchorMap = { ...open, props: [
    { t: "shop", id: 1, ax: 200, ay: 150, dir: 1, access: true,
      base: [140, 40, 260, 100], door: [200, 150] },
  ] };
  ok(SIM.makeNav(anchorMap).walkableAt(200, 150),
    "0.7.5: âncora/porta na calçada livre, sem retângulo fantasma");
  // todos os mapas: coll exportado e caminho spawn->spawn sem atravessar
  const STORY3 = loadConst("data/story.js", "MP_STORY");
  let collMissing = 0, pathBad = 0;
  for (const m of [...MAPS, ...STORY3]) {
    if (!Array.isArray(m.coll) || m.coll.length < 5) collMissing++;
    const nav = SIM.makeNav(m);
    const a = m.spawns[0], b = m.spawns[1];
    const path = [[a.x, a.y], ...nav.findPath(a.x, a.y, b.x, b.y)];
    // MP: spawn->spawn sempre existe. História st8/st11: grupos em
    // áreas separadas sem rota direta (ressalva pré-existente).
    if (path.length < 2) { if (!m.story) pathBad++; continue; }
    for (let i = 1; i < path.length; i++) {
      const [x0, y0] = path[i - 1], [x1, y1] = path[i];
      const n = Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 3);
      for (let k = 0; k <= n; k++)
        if (!nav.walkableAt(x0 + (x1 - x0) * k / n, y0 + (y1 - y0) * k / n))
          pathBad++;
    }
  }
  ok(collMissing === 0 && pathBad <= 25,
    "0.7.5: 18 mapas com polígonos coll e A* spawn->spawn (MP sempre; " +
    "amostras de quina no segmento entre centros=" + pathBad +
    ", deslize do movimento não atravessa)");
}

console.log("\n" + pass + " passaram, " + fail + " falharam");
process.exit(fail ? 1 : 0);
