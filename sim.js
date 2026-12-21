"use strict";
/* Simulação autoritativa do multiplayer (roda no host; clientes só renderizam
   snapshots). Sem DOM: testável em Node (test/test_mp.mjs).
   Stats de ataque/defesa, preços de recrutamento e vida 100 decifrados no
   Logix.dll (17 dez 2026; velocidade dos 6 hardcore é do manual original).
   Consciência+stamina (0.3): vida/consciência 100, dano saúde/consciência
   e stamina por tipo decifrados; desmaio/levantar e taxas de stamina são palpite.
   Timing de golpe, saque, velocidade de supporter/polícia e CPU são
   palpite/adaptação — ver README. */
(function (root) {
  const CW = 20, CH = 10; // célula da grade lógica (px)
  const TYPES = {
    // atk/cons = dano saúde/consciência fixo do Logix.dll; def = % absorvida (armor, reduz os dois — inferência); stam = stamina decifrada (polícia/dono: palpite, sem classe própria); price/spd como antes
    leader:    { name: "Líder",     atk: 8,   def: 20, spd: 2.4, hardcore: true,  price: 100, cons: 20, stam: 1.0 },
    rat:       { name: "Rat",       atk: 2.5, def: 0,  spd: 4.0, hardcore: true,  price: 200, cons: 1, stam: 1.5 },
    raver:     { name: "Raver",     atk: 5,   def: 5,  spd: 3.0, hardcore: true,  price: 250, cons: 10, stam: 1.25 },
    hool:      { name: "Hooligan",  atk: 6,   def: 10, spd: 2.4, hardcore: true,  price: 300, cons: 13, stam: 1.25 },
    biker:     { name: "Biker",     atk: 7,   def: 15, spd: 2.0, hardcore: true,  price: 350, cons: 17, stam: 0.6 },
    bulch:     { name: "Bulch",     atk: 10,  def: 25, spd: 2.0, hardcore: true,  price: 500, cons: 30, stam: 0.5 },
    supporter: { name: "Supporter", atk: 3,   def: 0,  spd: 2.6, hardcore: false, price: 100, cons: 1, stam: 1.0 },
    chick:     { name: "Chick",     atk: 2,   def: 0,  spd: 2.8, hardcore: false, price: 500, cons: 1, stam: 1.0 }, // U011; preço/dano decifrados, spd/stam palpite
    police:    { name: "Polícia",   atk: 5,   def: 30, spd: 2.6, hardcore: false, price: 800, cons: 30, stam: 1.0 }, // preço €800: regra de Diego (20 dez 2026), não dado decifrado do original
    // riot squad: atk/def/cons decifrados (5/35%/33); spd/stam palpite
    riot:      { name: "Riot Squad", atk: 5,  def: 35, spd: 2.8, hardcore: false, price: 0, cons: 33, stam: 1.0 },
    // dono da loja de armas (manual: Gunsalesman, defesa Shotgun).
    // Sprite: corpo original do supporter/innocent (U000) com camisa
    // vermelha original — nenhum tipo U0xx isolado é o dono vermelho.
    owner:     { name: "Dono da loja", atk: 5, def: 0, spd: 2.6, hardcore: false, price: 0, cons: 1, stam: 0.8 },
    // inocente (U000 original): anda pela cidade e compra nas lojas,
    // enchendo o caixa dos prédios; não briga, foge de confusão.
    innocent:  { name: "Inocente", atk: 0, def: 0, spd: 2.2, hardcore: false, price: 0, cons: 1, stam: 1.0 },
  };
  const GROUP = ["leader", "rat", "raver", "hool", "biker", "bulch"]; // 1 de cada por líder (manual)
  const SPEED_PX = 24;          // px/s por ponto de velocidade do manual (palpite de escala)
  const MOVE_SPEED_MULT = 0.5;  // pedido do Diego: movimento a 0,5x (corrida mantém o multiplicador relativo)
  const RUN_MULT = 1.55;        // correr (Ctrl+direito) — palpite
  const ATK_COOL = 0.9;         // s entre golpes — palpite
  const ATK_RANGE = 30;         // px (com dy×2, projeção isométrica)
  const AGGRO_RANGE = 115;
  /* Consciência/stamina (0.3): pools 100 e dano/stamina por tipo são
     decifrados; o resto é PALPITE rotulado: desmaiado 8 s e levanta
     com consciência 30; consciência regenera 1/s após 5 s sem dano;
     stamina 100, correr drena 10/stam por s, golpe custa 4/stam,
     regenera 12*stam/s parado (metade andando); exausto não corre
     e golpe demora 1,5x. Tijolo: Brick 18/40 confirmado, cons do
     arremesso escala pelo dano palpite da torre (5/18). */
  const DOWN_S = 8, DOWN_WAKE_CONS = 30, CONS_REGEN = 1, CONS_REGEN_DELAY = 5;
  const STAM_RUN_DRAIN = 10, STAM_HIT_COST = 4, STAM_REGEN = 12;      // unidade parada reage a inimigo perto — palpite
  // Proteção da IA (pedido do Diego): NPC atacado revida e aliados do
  // mesmo time perto vão proteger. Raio/tempo são palpite declarado.
  const PROTECT_RADIUS = 260;   // px iso em volta do colega atacado
  const PROTECT_REACT_S = 0.25; // s para reagir ao primeiro golpe
  /* Canto (chant): manual confirma o botão no radial e o efeito —
     "Get your selection chanting to raise loyalty of your group and
     supporters" e a lealdade dos supporters só sobe com um líder
     cantando na vizinhança direta. Animação é a ação C (primeira do
     conjunto) de cada tipo nos dados extraídos. Taxa/raio/inicial de
     lealdade NÃO decifrados: palpites declarados, sem deserção ainda. */
  const CHANT_RADIUS = 260;     // px iso em volta do líder — palpite
  const CHANT_LOYALTY_RATE = 2; // pontos/s de lealdade — palpite
  const LOYALTY_START = 50;     // palpite
  const PUB_INCOME = 300 / 60;  // 300/min por pub possuído (manual), creditado por segundo
  const PUB_CAPTURE_S = 5;      // s parado na porta sem contestação para dominar — palpite
  const PUB_RADIUS = 78;        // px (dy×2) em volta da porta
  /* Pub por dentro (manual: unidades dentro, recrutar/supporters/rodada).
     Capacidade não achada nos registros/manual: 12 é PALPITE declarado
     (2 grupos de 6), constante única fácil de ajustar com dado novo.
     Rodada decifrada no Logix: slider em euros, padrão €50, passo €50,
     máximo ~€450-500 (hipótese; usamos 500), debita do jogador, 1/4 vai
     ao caixa do pub, SupporterBeer acumula e cada €100 gera 1 supporter
     (resto guardado); Beer das unidades dentro += fator da classe ×
     (valor/contidos inteiro) × 0,02, teto 1,0, sem curar vida. */
  const PUB_CAPACITY = 12;
  const BEER_DEFAULT = 50, BEER_STEP = 50, BEER_MAX = 500;
  const BEER_FACTOR = { leader: 1.0, rat: 1.5, raver: 1.75, hool: 1.25,
    biker: 0.75, bulch: 0.5, supporter: 1.4, chick: 1.0, police: 2.0, riot: 2.0, owner: 2.0 };
  /* Efeito do Beer na resistência NÃO decifrado: palpite rotulado —
     redução de dano proporcional ao Beer, teto de 35% com Beer=1. */
  const BEER_RESIST_MAX = 0.35;
  /* Hold The Cup / Drink It! (0.7, manual interfaceGAMEPLAY): taça no
     meio do nível, ícone sobre a cabeça de quem segura, cai ao morrer,
     roubo no primeiro contato corporal ao atacar, 1 ponto por segundo
     de posse; Drink It! conta o dinheiro gasto em cerveja dos hardcore
     dentro do pub. Ambos com limite de score/tempo. PALPITES: raio de
     coleta/contato da taça e ritmo da CPU bebendo. */
  const CUP_PICKUP_R = 36, CUP_STEAL_R = 36;
  const beerDamageMult = u => 1 - BEER_RESIST_MAX *
    Math.max(0, Math.min(1, Number(u && u.beer) || 0));
  /* Dope/bordel/break-in (0.4, manual): loja de dope vende pílulas
     ao líder (€100 decifrado) para distribuir em campo ou dopar a
     seleção dentro; bordel contrata chick (€500) e restaura saúde
     (stamina sofre); rat invade casa sem barulho. PALPITES: efeito
     do dope +50% dano/+25% velocidade por 30 s, restauração €100 e
     -30 stamina, flirt distrai 10 s. Donos com shotgun (manual)
     defendem dope/bordel ao serem atacados, como o de armas. */
  const PILL_COST = 100, DOPE_S = 30, DOPE_DMG_MULT = 1.5, DOPE_SPD_MULT = 1.25;
  const RESTORE_COST = 100, RESTORE_STAM_COST = 30, FLIRT_S = 10, FLIRT_RANGE = 190;
  /* Vida dos prédios (confirmado no Logix.dll/manual): Hp serializado
   1.0 em todos (=100 aqui), dano ao prédio 0.1 por golpe reduzido por
   (1-armour): loja comercial armour 0.6 -> 25 golpes; weaponshop
   armour 0.9 -> 100 golpes. Caixa nasce em 1 e enche com compras de
   inocentes (€10-55) no original; sem inocentes no MP, o loot fixo é
   palpite — weaponshop maior pelo risco (manual: "a lot of money"). */
  const SHOP_HP = 100, SHOP_LOOT = 300, SHOP_HIT = 10, SHOP_ARMOR = 0.6;
  /* Prédios genéricos saqueáveis (Diego, 18 dez 2026: todo sprite
     de edifício — prédio, loja e casa). Armour do manual:
     residencial 0.5, comercial 0.6, dope 0.9; genérico/misc usa o
     default 0.5 do config decifrado. Loot fixo é palpite declarado
     (caixa original é dinâmico): casa rende menos que loja
     (manual), dope/hotel mais pelo risco/valor. */
  const BUILDING_STATS = {
    shop:  { label: "Loja",        armor: 0.6, loot: 300 },
    home:  { label: "Casa",        armor: 0.5, loot: 150 },
    misc:  { label: "Prédio",      armor: 0.5, loot: 200 },
    pdept: { label: "Delegacia",   armor: 0.5, loot: 200 },
    sex:   { label: "Bordel",      armor: 0.9, loot: 600 }, // armour manual 0.9; loot palpite
    dope:  { label: "Loja de dope", armor: 0.9, loot: 600 },
    hotel: { label: "Hotel",       armor: 0.5, loot: 400 },
  };
  const buildingStats = kind => BUILDING_STATS[kind] || BUILDING_STATS.misc;
  const LOOT_TICK_S = 0.9, LOOT_PER_TICK = 18; // legado: saque agora é integral (0.6)
  /* Inocentes + caixa dinâmico (0.6, decifrado no Logix): caixa do
     prédio nasce em €1, enche com compras de inocentes de €10–55;
     em prédios especiais (armas/dope/bordel/pub) só 1/4 da venda vai
     ao caixa; sem teto achado. Saque transfere o caixa INTEIRO de
     uma vez. Estados INTACT/OPENED/TRASHED/REPAIRING; reparo devolve
     o prédio intacto com caixa €1. PALPITES: nº de inocentes, ritmo
     de compra/passeio, tempo de reparo (45 s) e fuga. */
  const BUY_MIN = 10, BUY_MAX = 55, SPECIAL_SHARE = 0.25;
  const REPAIR_S = 45, INNOCENT_FLEE_R = 130;
  const innocentCount = shops => Math.max(6, Math.min(16, Math.round(shops / 6)));
  const POLICE_COUNT = 4;       // palpite (contagem original nos MP desconhecida)
  /* Prisão/van/riot (0.5, manual unitsOTHER/unitsVEHICLES): polícia
     prende ("place you under arrest"), riot squad caça e atira
     granada de gás lacrimogêneo, van da polícia transporta o riot e
     os presos são levados para as vans (15 passageiros, força 20,
     30 km/h no manual). PALPITES rotulados: 3 riot por partida,
     vida da van 150 (mesmo palpite da modificação 2 do SP), preso
     libertado volta com vida/consciência 30, gás: alcance 210,
     raio 55, nuvem 6 s drenando consciência 10/s e stamina 8/s,
     cooldown 4 s. Preso na van conta como vivo/resgatável. */
  const RIOT_COUNT = 3, VAN_HP = 80, VAN_CAPACITY = 15, FREED_HP = 30;
  const GAS_RANGE = 210, GAS_RADIUS = 55, GAS_CLOUD_S = 6, GAS_COOL = 4;
  const GAS_CONS_DRAIN = 10, GAS_STAM_DRAIN = 8, GAS_BURST_CONS = 20;
  // Brickturret do manual: posicionar numa pilha de tijolos e defender a
  // área arremessando. Alcance/cooldown/dano/voo são palpite declarado.
  const TURRET_RADIUS = 36; // Diego: círculo só na área dos tijolos     // px iso em volta da pilha (área da torre)
  const TURRET_RANGE = 190;     // px iso
  const TURRET_COOL = 1.1;      // s entre arremessos
  const TURRET_DMG = 5;         // antes da defesa do alvo
  const TURRET_FLIGHT = 0.45;   // s de voo do tijolo
  // Menu radial da loja (manual): Throw bricks só perto de pilha de
  // tijolos. Dano 18 é o dano de saúde do Brick nos registros HLWeapon;
  // alcance/cooldown/voo reusam os palpites da torre. Sem pilha perto
  // (ou loja fora do alcance a partir dela), o comando é recusado.
  const BRICK_SHOP_DMG = 18;
  const BRICK_PILE_NEAR = 48;   // px iso: área de slots em volta da pilha
  /* Tijolo na mão (Diego, 18 dez 2026): só arremessa quem coletou
     tijolo numa pilha/torre; cada arremesso consome 1. Capacidade
     5 é palpite declarado (mesmo valor do single-player). Na torre
     a pilha repõe na hora; perto da pilha coleta até encher. */
  const BRICK_CAPACITY = 1;
  const BRICK_COLLECT_RADIUS = 48; // coerente com o círculo desenhado // px iso em volta da pilha
  /* Loja de armas (HLTWeaponShop): arma de cada tipo, dano de saúde e
     preço dos 3 níveis decifrados do manual + HLWeapon no Logix.dll
     (saúde E consciência por nível, decifradas).
     Supporter/polícia não têm compra (preço 0 nos registros).
     Munição finita (Diego, 18 dez 2026): líder 6 tiros, hooligan 6
     explosivos 3 (Diego: seis é muito; só ele tem granada), biker 6 usos da corrente
     (pedido dele; manual não registra munição da corrente). Demais armas
     corpo a corpo infinitas; sem munição volta ao ataque base.
     Palpite declarado: conversão do alcance 15 e do raio 3/4/5 para px
     iso e cooldowns (preço da munição €666 é confirmado: AmmoCost()). */
  const WEAPONS = {
    leader: { name: "Pistola",    en: "Gun",      ranged: "gun",
              dmg: [100, 170, 400], cons: [0, 0, 0], price: [700, 1000, 1500], ammoMax: 6 },
    rat:    { name: "Faca",       en: "Knife",    ranged: null,
              dmg: [10, 15, 20], cons: [10, 35, 40], price: [25, 50, 100] },
    raver:  { name: "Cassetete",  en: "Bludgeon", ranged: null,
              dmg: [10, 15, 20], cons: [10, 35, 40], price: [25, 50, 100] },
    hool:   { name: "Explosivos", en: "Explosives", ranged: "explosive",
              dmg: [60, 100, 150], cons: [150, 100, 200], price: [250, 750, 1500], ammoMax: 3,
              radiusCells: [3, 4, 5] },
    biker:  { name: "Corrente",   en: "Chain",    ranged: null,
              dmg: [15, 25, 30], cons: [30, 45, 50], price: [50, 100, 150], ammoMax: 6 },
    bulch:  { name: "Clava",      en: "Bludgeon", ranged: null,
              dmg: [20, 30, 42], cons: [40, 50, 70], price: [50, 100, 150] },
  };
  const AMMO_COST = 666;        // AmmoCost() do Logix.dll — confirmado
  const WEAPON_RANGE = 210;     // alcance 15 original × 14 px iso — palpite
  const GUN_COOL = 1.6;         // s entre tiros — palpite
  const EXP_COOL = 2.2;         // s entre arremessos explosivos — palpite
  const EXP_RADIUS_PX = [45, 60, 75]; // raio 3/4/5 × 15 px iso — palpite
  WEAPONS.owner = { name: "Espingarda", en: "Shotgun", ranged: "gun",
                    dmg: [100, 100, 100], cons: [0, 0, 0], price: [0, 0, 0], ammoMax: 999 };
  const OWNER_SHOT_DMG = 100; // Gun nível 1 dos registros (manual: Shotgun)
  const OWNER_COOL = 2.4;     // s entre tiros do dono — palpite
  const WEAPON_SHOP_HP = 100; // Hp 1.0 confirmado, igual às lojas
  const WEAPON_SHOP_ARMOR = 0.9; // manual interfaceBUILDINGS — confirmado
  const WEAPON_SHOP_LOOT = 900; // manual: "a lot of money" — valor palpite (3× a loja comum)
  const weaponOf = kind => WEAPONS[kind] || null;
  const isInside = u => u.insideShop !== null || u.insideWeapon !== null ||
    (u.insideLootWeapon !== null && u.insideLootWeapon !== undefined) ||
    (u.insidePub !== null && u.insidePub !== undefined) ||
    (u.insideService !== null && u.insideService !== undefined) ||
    (u.insideCar !== null && u.insideCar !== undefined) ||
    (u.insideVan !== null && u.insideVan !== undefined);
  /* Veículos/container (Diego, 18 dez 2026): HLTCar original vira
     transporte pilotável tipo barco do Age of Empires — entrar com
     unidades, dirigir, desembarcar. Capacidade 5, velocidade e vida
     são palpites declarados. Container Move840 é HLTPushableThing:
     só o bulch empurra (memória de Diego + classe Pushable). */
  const CAR_CAPACITY = 5, CAR_SPEED = 150, CAR_HP = 300, PUSH_SPEED = 26;

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const dist2 = (ax, ay, bx, by) => Math.hypot(bx - ax, (by - ay) * 2);
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const dirOf = (dx, dy) => (((Math.round(Math.atan2(-dx, dy * 2) / (Math.PI / 4)) + 4) % 8) + 8) % 8;

  /* ---------------- depurador F2: linhas de colisão ----------------
     A linha desenhada define os quadrados vermelhos: as células 20×10
     atravessadas pelos segmentos viram bloqueio (mode "block") ou são
     liberadas (mode "free", inclusive da máscara original). A ordem das
     linhas importa: máscara final = original + block − free, em ordem.
     A mesma rasterização roda no app (prévia) e na simulação do host. */
  const DEBUG_MAX_LINES = 200, DEBUG_MAX_POINTS = 200;
  function validateDebugLines(lines, map) {
    if (!Array.isArray(lines)) return [];
    const maxX = map && map.map_px ? map.map_px[0] : 10000;
    const maxY = map && map.map_px ? map.map_px[1] : 10000;
    const out = [], seen = new Set();
    for (const raw of lines.slice(0, DEBUG_MAX_LINES)) {
      if (!raw || typeof raw !== "object") continue;
      if (raw.mode !== "block" && raw.mode !== "free") continue;
      if (!Array.isArray(raw.points) || !raw.points.length) continue;
      const points = [];
      for (const pt of raw.points.slice(0, DEBUG_MAX_POINTS)) {
        const x = Array.isArray(pt) ? +pt[0] : +pt.x;
        const y = Array.isArray(pt) ? +pt[1] : +pt.y;
        if (!Number.isFinite(x) || !Number.isFinite(y)) { points.length = 0; break; }
        const p = [Math.round(clamp(x, 0, maxX)), Math.round(clamp(y, 0, maxY))];
        const last = points[points.length - 1];
        if (!last || last[0] !== p[0] || last[1] !== p[1]) points.push(p);
      }
      if (!points.length) continue;
      let id = typeof raw.id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(raw.id)
        ? raw.id : "line-" + (out.length + 1);
      while (seen.has(id)) id += "-x";
      seen.add(id);
      out.push({ id, mode: raw.mode,
        width: [1, 2, 3].includes(raw.width | 0) ? raw.width | 0 : 1,
        points });
    }
    return out;
  }
  function rasterizeDebugLine(line, gw, gh) {
    const cells = new Set();
    if (!line || !Array.isArray(line.points) || !line.points.length) return cells;
    const width = [1, 2, 3].includes(line.width | 0) ? line.width | 0 : 1;
    const offsets = width === 1 ? [[0, 0]]
      : width === 2 ? [[0, 0], [1, 0], [0, 1], [1, 1]]
      : [[-1, -1], [0, -1], [1, -1], [-1, 0], [0, 0], [1, 0],
         [-1, 1], [0, 1], [1, 1]];
    const mark = (x, y) => {
      const gx = Math.floor(x / CW), gy = Math.floor(y / CH);
      for (const [dx, dy] of offsets) {
        const nx = gx + dx, ny = gy + dy;
        if (nx >= 0 && ny >= 0 && nx < gw && ny < gh) cells.add(ny * gw + nx);
      }
    };
    const pts = line.points.map(pt => Array.isArray(pt) ? pt : [pt.x, pt.y]);
    if (pts.length === 1) mark(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) {
      const [ax, ay] = pts[i - 1], [bx, by] = pts[i];
      const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 2));
      for (let k = 0; k <= n; k++)
        mark(ax + (bx - ax) * k / n, ay + (by - ay) * k / n);
    }
    return cells;
  }
  function applyDebugLines(baseWalk, lines, gw, gh) {
    const walk = Uint8Array.from(baseWalk);
    for (const line of lines || []) {
      const v = line.mode === "free" ? 1 : 0;
      for (const idx of rasterizeDebugLine(line, gw, gh)) walk[idx] = v;
    }
    return walk;
  }

  /* -------- colisão diagonal isométrica (0.7.5, Diego) --------
     "as colisões devem ser diagonais, pois o jogo é isométrico.
     Alguns mapas tem colisões fantasma"
     Causas dos fantasmas: (1) retângulos extras da simulação em volta
     da âncora de prédio (3×4 células) e da grade (3 células) — a
     âncora muitas vezes fica na calçada, então bloqueava chão livre;
     (2) pegada do prédio rasterizada em células 20×10 — a faixa da
     fachada diagonal virava escada e a célula inteira bloqueava;
     (3) células isoladas/xadrez do KM (lampião, árvore, objeto
     pequeno) bloqueando o retângulo todo em rua/praça.
     Correção: map.walk volta a ser a máscara KM pura e a pegada vem
     como polígono diagonal em map.coll (paralelogramo isométrico da
     fachada, estruturas e estação de tile). O teste de ponto
     (walkableAt) interpola a máscara entre centros de célula
     (campo bilinear, limiar 0,5): a fronteira vira diagonal — o
     canto livre da célula bloqueada abre, o canto da célula livre
     encostado no prédio fecha (não corta a quina), e célula isolada
     vira um losango pequeno em volta do objeto. Grade/muro/mureta
     viram segmento fino diagonal (âncora até a outra ponta da base
     do sprite), não retângulo. A* continua na grade de centros
     (cellOK = KM sem centro dentro de polígono), determinístico. */
  function collPolys(map) {
    if (Array.isArray(map.coll) && map.coll.length) return map.coll;
    // mapas sintéticos/antigos sem coll: deriva da base+dir dos prédios
    const out = [];
    for (const prop of map.props || []) {
      if (!["shop", "pub", "weapon", "service", "building"].includes(prop.t) || !prop.base)
        continue;
      const [x0, , x1, y1] = prop.base;
      let p0, p1, vec;
      if (prop.dir === 1) { p0 = [x0, y1 - 40]; p1 = [x1, y1]; vec = [40, -20]; }
      else if (prop.dir === 7) { p0 = [x0, y1]; p1 = [x1, y1 - 40]; vec = [-40, -20]; }
      else { p0 = [x0, y1]; p1 = [x1, y1]; vec = [0, -40]; }
      out.push([p0, p1, [p1[0] + vec[0], p1[1] + vec[1]], [p0[0] + vec[0], p0[1] + vec[1]]]);
    }
    return out;
  }
  function pointInPoly(x, y, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i], [xj, yj] = poly[j];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi)
        inside = !inside;
    }
    return inside;
  }
  // índice espacial simples (baldes de 100 px) p/ polígonos e segmentos
  const EMPTY = [];
  function bucketIndex(items, bboxOf) {
    const B = 100, buckets = new Map();
    items.forEach((it, idx) => {
      const [x0, y0, x1, y1] = bboxOf(it);
      it._bb = [x0, y0, x1, y1];
      for (let by = Math.floor(y0 / B); by <= Math.floor(y1 / B); by++)
        for (let bx = Math.floor(x0 / B); bx <= Math.floor(x1 / B); bx++) {
          const k = (bx + 64) * 4096 + (by + 64);
          if (!buckets.has(k)) buckets.set(k, []);
          buckets.get(k).push(it);
        }
    });
    return (x, y) => buckets.get((Math.floor(x / B) + 64) * 4096 +
      (Math.floor(y / B) + 64)) || EMPTY;
  }
  function fenceSegs(map) {
    // grade/muro/mureta: segmento diagonal da âncora até a outra ponta
    // da base do sprite (inclinação isométrica ±1/2), espessura fina.
    const segs = [];
    for (const prop of map.props || []) {
      if (!/hek|muur|fence|barbwire|ruinwall|germanbridge/i.test(prop.res || ""))
        continue;
      const bb = prop.bb || [prop.ax - 20, prop.ay - 40, prop.ax + 20, prop.ay];
      const ex = (prop.ax - bb[0] > bb[2] - prop.ax) ? bb[0] : bb[2];
      segs.push([prop.ax, prop.ay, ex, prop.ay - Math.abs(ex - prop.ax) / 2]);
    }
    return segs;
  }
  function segDist(x, y, seg) {
    const dx = seg[2] - seg[0], dy = seg[3] - seg[1];
    const len2 = dx * dx + dy * dy || 1;
    const t = clamp(((x - seg[0]) * dx + (y - seg[1]) * dy) / len2, 0, 1);
    return Math.hypot(x - (seg[0] + dx * t), y - (seg[1] + dy * t));
  }
  function navBaseWalk(map, opts) {
    const gw = map.grid.w, gh = map.grid.h;
    const base = new Uint8Array(gw * gh);
    map.walk.forEach((row, y) => {
      for (let x = 0; x < gw; x++) base[y * gw + x] = row[x] === "1" ? 1 : 0;
    });
    const polys = collPolys(map);
    if (polys.length) {
      const near = bucketIndex(polys, poly => [
        Math.min(...poly.map(pt => pt[0])), Math.min(...poly.map(pt => pt[1])),
        Math.max(...poly.map(pt => pt[0])), Math.max(...poly.map(pt => pt[1]))]);
      for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) {
        if (!base[gy * gw + gx]) continue;
        const cx = gx * CW + CW / 2, cy = gy * CH + CH / 2;
        if (near(cx, cy).some(poly => cx >= poly._bb[0] && cx <= poly._bb[2] && cy >= poly._bb[1] && cy <= poly._bb[3] && pointInPoly(cx, cy, poly)))
          base[gy * gw + gx] = 0;
      }
    }
    // grade/muro fino: célula tocada pelo segmento sai do A*, senão a
    // aresta entre dois centros livres cruza a grade na diagonal
    const segs = (opts && opts.noFence) ? [] : fenceSegs(map);
    if (segs.length) {
      const nearSeg = bucketIndex(segs, seg => [
        Math.min(seg[0], seg[2]) - 12, Math.min(seg[1], seg[3]) - 12,
        Math.max(seg[0], seg[2]) + 12, Math.max(seg[1], seg[3]) + 12]);
      for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) {
        if (!base[gy * gw + gx]) continue;
        const cx = gx * CW + CW / 2, cy = gy * CH + CH / 2;
        if (nearSeg(cx, cy).some(seg => segDist(cx, cy, seg) <= 10))
          base[gy * gw + gx] = 0;
      }
    }
    // portas/spawns nunca nascem dentro do bloqueio
    for (const prop of map.props || []) if (prop.door) {
      const gx = Math.floor(prop.door[0] / CW), gy = Math.floor(prop.door[1] / CH);
      if (gx >= 0 && gy >= 0 && gx < gw && gy < gh) base[gy * gw + gx] = 1;
    }
    for (const sp of map.spawns || []) {
      const gx = Math.floor(sp.x / CW), gy = Math.floor(sp.y / CH);
      if (gx >= 0 && gy >= 0 && gx < gw && gy < gh) base[gy * gw + gx] = 1;
    }
    return base;
  }
  function debugWalkRows(map, lines) {
    const gw = map.grid.w, gh = map.grid.h;
    const walk = applyDebugLines(navBaseWalk(map), validateDebugLines(lines, map), gw, gh);
    const rows = [];
    for (let y = 0; y < gh; y++) {
      let row = "";
      for (let x = 0; x < gw; x++) row += walk[y * gw + x] ? "1" : "0";
      rows.push(row);
    }
    return rows;
  }
  /* Aviso do depurador: as linhas desconectaram algum spawn ou porta de
     pub acessível? Não impede a edição, só avisa no painel. */
  function debugConnectivity(map, lines) {
    const nav = makeNav(map, lines), gw = nav.gw, gh = nav.gh;
    const targets = [];
    (map.spawns || []).forEach((s, i) =>
      targets.push({ kind: "spawn", index: i, x: s.x, y: s.y }));
    let pubIdx = -1;
    for (const p of map.props || []) {
      if (p.t !== "pub") continue;
      pubIdx++;
      if (p.access !== false)
        targets.push({ kind: "pub", index: pubIdx, x: p.door[0], y: p.door[1] });
    }
    const cellOf = t => [Math.floor(t.x / CW), Math.floor(t.y / CH)];
    const start = targets.find(t => nav.cellOK(...cellOf(t)));
    const seen = new Set();
    if (start) {
      const [sx, sy] = cellOf(start), stack = [[sx, sy]];
      seen.add(sy * gw + sx);
      while (stack.length) {
        const [cx, cy] = stack.pop();
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const nx = cx + dx, ny = cy + dy;
          if (nav.cellOK(nx, ny) && !seen.has(ny * gw + nx)) {
            seen.add(ny * gw + nx); stack.push([nx, ny]);
          }
        }
      }
    }
    const disconnected = targets.filter(t => {
      const [gx, gy] = cellOf(t);
      return !nav.cellOK(gx, gy) || !seen.has(gy * gw + gx);
    });
    return { ok: disconnected.length === 0, disconnected };
  }

  /* ---------------- navegação (colisão diagonal + A*) ----------------
     map.walk = máscara KM pura (terreno andável E setor E sem
     ocupante); map.coll = polígonos diagonais da pegada. cellOK é o
     centro da célula (A*); walkableAt é o ponto exato com fronteira
     diagonal (ver bloco da colisão diagonal acima). As linhas do
     depurador F2 entram por cima da máscara de centros. */
  function makeNav(map, debugLines) {
    const gw = map.grid.w, gh = map.grid.h;
    const baseWalk = navBaseWalk(map);
    const sightWalk = navBaseWalk(map, { noFence: true }); // grade não cega tijolo/aggro
    const polys = collPolys(map);
    const nearPoly = bucketIndex(polys, poly => [
      Math.min(...poly.map(pt => pt[0])), Math.min(...poly.map(pt => pt[1])),
      Math.max(...poly.map(pt => pt[0])), Math.max(...poly.map(pt => pt[1]))]);
    const segs = fenceSegs(map);
    const exempt = [];
    for (const prop of map.props || []) if (prop.door) exempt.push(prop.door);
    for (const sp of map.spawns || []) exempt.push([sp.x, sp.y]);
    const nearExempt = bucketIndex(exempt, pt => [pt[0] - 14, pt[1] - 14, pt[0] + 14, pt[1] + 14]);
    const nearSeg = bucketIndex(segs, sg => [
      Math.min(sg[0], sg[2]) - 8, Math.min(sg[1], sg[3]) - 8,
      Math.max(sg[0], sg[2]) + 8, Math.max(sg[1], sg[3]) + 8]);
    let lines = validateDebugLines(debugLines, map);
    let walk = applyDebugLines(baseWalk, lines, gw, gh);
    function setDebugLines(next) {
      lines = validateDebugLines(next, map);
      walk = applyDebugLines(baseWalk, lines, gw, gh);
      return lines;
    }
    const cellOK = (gx, gy) => gx >= 0 && gy >= 0 && gx < gw && gy < gh && walk[gy * gw + gx] === 1;
    const walkableAt = (x, y) => {
      if (!(x >= 0 && y >= 0 && x < gw * CW && y < gh * CH)) return false;
      const gx = Math.floor(x / CW), gy = Math.floor(y / CH);
      // linha free do depurador libera o ponto mesmo dentro de polígono
      if (walk[gy * gw + gx] === 1 && baseWalk[gy * gw + gx] === 0) return true;
      // porta/spawn encostados na fachada diagonal continuam acessíveis
      if (nearExempt(x, y).some(pt => Math.hypot(x - pt[0], y - pt[1]) <= 14))
        return true;
      if (nearPoly(x, y).some(poly => x >= poly._bb[0] && x <= poly._bb[2] && y >= poly._bb[1] && y <= poly._bb[3] && pointInPoly(x, y, poly))) return false;
      for (const [ax, ay, bx, by] of nearSeg(x, y)) {
        const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy || 1;
        const t = clamp(((x - ax) * dx + (y - ay) * dy) / len2, 0, 1);
        if (Math.hypot(x - (ax + dx * t), y - (ay + dy * t)) <= 7) return false;
      }
      // campo diagonal: interpola a máscara entre centros de célula;
      // fronteira reta entre centros vira diagonal isométrica e célula
      // isolada bloqueada vira losango pequeno (sem fantasma retangular)
      const fx = x / CW - 0.5, fy = y / CH - 0.5;
      const x0 = Math.floor(fx), y0 = Math.floor(fy);
      const tx = fx - x0, ty = fy - y0;
      const at = (cx, cy) => walk[clamp(cy, 0, gh - 1) * gw + clamp(cx, 0, gw - 1)];
      const v = at(x0, y0) * (1 - tx) * (1 - ty) + at(x0 + 1, y0) * tx * (1 - ty) +
                at(x0, y0 + 1) * (1 - tx) * ty + at(x0 + 1, y0 + 1) * tx * ty;
      return v > 0.5;
    };
    function snap(x, y) {
      const gx = clamp(Math.floor(x / CW), 0, gw - 1), gy = clamp(Math.floor(y / CH), 0, gh - 1);
      if (cellOK(gx, gy)) return [gx, gy];
      let best = null, bd = 1e18;
      for (let r = 1; r < 90 && !best; r++)
        for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          if (cellOK(gx + dx, gy + dy)) {
            const d = (dx * CW) ** 2 + (dy * CH) ** 2;
            if (d < bd) { bd = d; best = [gx + dx, gy + dy]; }
          }
        }
      return best || [gx, gy];
    }
    function los(ax, ay, bx, by, stepPx) {
      // amostragem a cada ~3 px: não cortar o canto diagonal da
      // pegada nem a grade fina (14 px de espessura) sem custar 1px
      const d = Math.hypot(bx - ax, by - ay), n = Math.ceil(d / (stepPx || 3));
      for (let i = 1; i < n; i++) if (!walkableAt(ax + (bx - ax) * i / n, ay + (by - ay) * i / n)) return false;
      return true;
    }
    // Linha de visão para aggro/torre/polícia: prédio/muro/container
    // (trecho bloqueado longo) esconde; pilha de tijolos, lampião, árvore
    // ou grade fina (trecho curto) não — o tijolo voa em arco por cima.
    function sight(ax, ay, bx, by) {
      const d = Math.hypot(bx - ax, by - ay), n = Math.ceil(d / 3);
      let run = 0;
      for (let i = 1; i < n; i++) {
        const sx2 = Math.floor((ax + (bx - ax) * i / n) / CW);
        const sy2 = Math.floor((ay + (by - ay) * i / n) / CH);
        if (!(sx2 >= 0 && sy2 >= 0 && sx2 < gw && sy2 < gh &&
              sightWalk[sy2 * gw + sx2] === 1)) {
          if (++run > 6) return false; // > ~18 px bloqueados seguidos
        } else run = 0;
      }
      return true;
    }
    function findPath(sx, sy, tx, ty) {
      const s = snap(sx, sy), t = snap(tx, ty), start = s[1] * gw + s[0], goal = t[1] * gw + t[0];
      const N = gw * gh, g = new Float32Array(N).fill(1e18), f = new Float32Array(N);
      const from = new Int32Array(N).fill(-1), closed = new Uint8Array(N);
      const hh = i => Math.hypot(((i % gw) - t[0]) * CW, (((i / gw) | 0) - t[1]) * CH);
      const heap = [start]; g[start] = 0; f[start] = hh(start);
      const up = i => { while (i > 0) { const p = (i - 1) >> 1; if (f[heap[p]] <= f[heap[i]]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
      const down = i => { for (;;) { let m = i, l = 2 * i + 1, r = l + 1; if (l < heap.length && f[heap[l]] < f[heap[m]]) m = l; if (r < heap.length && f[heap[r]] < f[heap[m]]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } };
      while (heap.length) {
        const cur = heap[0], last = heap.pop();
        if (heap.length) { heap[0] = last; down(0); }
        if (closed[cur]) continue;
        closed[cur] = 1;
        if (cur === goal) break;
        const cx = cur % gw, cy = (cur / gw) | 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const nx = cx + dx, ny = cy + dy;
          if (!cellOK(nx, ny)) continue;
          // diagonal permitida mesmo com as ortogonais bloqueadas: as
          // calçadas diagonais do original são faixas de 1 célula e o
          // segmento entre centros só toca o canto das ortogonais.
          // A suavização por LOS é que impede cortar parede.
          const ni = ny * gw + nx;
          if (closed[ni]) continue;
          // diagonal espremida entre duas ortogonais bloqueadas (canto de
          // pegada de prédio) só se não houver volta: penalidade alta
          const squeezed = dx && dy && !cellOK(cx + dx, cy) && !cellOK(cx, cy + dy);
          const ng = g[cur] + Math.hypot(dx * CW, dy * CH) + (squeezed ? 60 : 0);
          if (ng < g[ni]) { g[ni] = ng; from[ni] = cur; f[ni] = ng + hh(ni); heap.push(ni); up(heap.length - 1); }
        }
      }
      if (from[goal] === -1 && goal !== start) return [];
      const chain = []; let k = goal;
      while (k !== start && k !== -1) { chain.push([(k % gw) * CW + CW / 2, ((k / gw) | 0) * CH + CH / 2]); k = from[k]; }
      chain.reverse();
      chain.push(walkableAt(tx, ty) ? [tx, ty] : [t[0] * CW + CW / 2, t[1] * CH + CH / 2]);
      let cur = [sx, sy], i = 0; const out = [];
      while (i < chain.length) {
        let j = chain.length - 1;
        while (j > i && !los(cur[0], cur[1], chain[j][0], chain[j][1], 1.5)) j--;
        out.push(chain[j]); cur = chain[j]; i = j + 1;
      }
      return out;
    }
    return { gw, gh, cellOK, walkableAt, snap, los, sight, findPath,
      setDebugLines, get walk() { return walk; },
      get baseWalk() { return baseWalk; },
      get debugLines() { return lines; } };
  }

  /* ---------------- criação da partida ---------------- */
  function createGame(map, config, players) {
    // config: {leaders, cash, police, debugLines}; players: [{id,name,team,shirt,cpu}]
    const nav = makeNav(map, config && config.debugLines);
    const st = {
      mapId: map.id, map, nav, debugLines: nav.debugLines,
      tick: 0, time: 0, over: false, winner: null,
      story: !!(config && config.story), storyBroken: {}, storyPubsPeak: 0,
      config: Object.assign({ leaders: 1, cash: 1000, police: true, mode: "lastman", scoreLimit: 1000000, timeLimit: 0 }, config || {}),
      players: players.map((p, i) => ({
        id: p.id, slot: i, name: p.name, team: p.team || p.name, shirt: p.shirt,
        emblem: Number.isInteger(p.emblem) ? p.emblem : 0,
        cpu: !!p.cpu, connected: true, cash: 0, eliminated: false, frags: 0, score: 0,
        cupTime: 0, beerSpent: 0,
        cpuT: i * 0.2, // escalonado, sem Math.random (0.9 determinístico)
      })),
      units: [], events: [], nextUnitId: 1,
      rng: mulberry32((config && config.seed) || 1234567),
      bricks: (map.bricks || []).filter(b => b.playable !== false)
        .map((b, i) => Object.assign({}, b, { idx: i, r: TURRET_RADIUS })),
      projectiles: [], nextProjectileId: 1,
      cars: map.props.filter(p => p.t === "car").map((p, i) => ({
        idx: i, propId: p.id, x: p.ax, y: p.ay, dir: p.dir || 0, res: p.res,
        owner: null, hp: CAR_HP, dest: null, path: [],
      })),
      pushes: map.props.filter(p => p.t === "push").map((p, i) => ({
        idx: i, propId: p.id, x: p.ax, y: p.ay, res: p.res,
      })),
      buses: map.props.filter(p => p.t === "bus").map((p, i) => ({
        idx: i, propId: p.id, x: p.ax, y: p.ay, res: p.res, hp: 600,
      })),
      // vans-prisão: sprites MEbus do mapa (t="van") + uma no spawn da
      // polícia (manual: presos levados para as vans); sem polícia, sem van
      vans: [], gas: [],
      // Hold The Cup: taça no meio do nível (manual), em célula andável
      cup: (config && config.mode === "holdcup") ? (() => {
        const c = nav.snap((map.map_px ? map.map_px[0] : 1600) / 2,
                           (map.map_px ? map.map_px[1] : 800) / 2);
        return { x: c[0] * CW + CW / 2, y: c[1] * CH + CH / 2, holder: null };
      })() : null,
      // access=false: fachada sobreposta/sem piso plano à frente — é só
      // cenário, não domina/saqueia/recruta (build: access_metrics).
      pubs: map.props.filter(p => p.t === "pub").map((p, i) => ({
        idx: i, propId: p.id, x: p.door[0], y: p.door[1], ax: p.ax, ay: p.ay,
        access: p.access !== false,
        owner: null, capBy: null, cap: 0, recruitAt: 0,
        money: 1, supporterBeer: 0, beerAmount: BEER_DEFAULT, state: "intact",
        // saque/quebra do pub (menu ao segurar, Diego 20 dez 2026):
        // hp/armor como loja comercial (palpite), caixa = money
        kind: "pub", label: "Pub", hp: SHOP_HP, maxHp: SHOP_HP,
        armor: SHOP_ARMOR, broken: false, loot: 1, totalLoot: 1,
        occupant: null, repairT: 0,
      })),
      // lojas comerciais + prédios genéricos (casa/prédio/dope/
      // bordel/hotel/delegacia): todos saqueáveis do mesmo jeito,
      // com armour/loot por tipo (BUILDING_STATS). Pub e loja de
      // armas ficam fora daqui, com a função especial deles.
      shops: map.props.filter(p => p.t === "shop" || p.t === "building")
        .map((p, i) => {
          const kind = p.kind || (p.t === "shop" ? "shop" : "misc");
          const bs = buildingStats(kind);
          return {
            idx: i, propId: p.id, x: p.door[0], y: p.door[1],
            ax: p.ax, ay: p.ay, kind, label: bs.label,
            access: p.access !== false,
            isWeapon: false,
            hp: SHOP_HP, maxHp: SHOP_HP, armor: bs.armor,
            broken: false, loot: 1, money: 1, totalLoot: 1, state: "intact", repairT: 0,
            occupant: null, // time com gente dentro saqueando
            ownerUnit: null, ownerAlert: false, service: kind === "dope" || kind === "sex",
          };
        }),
      // lojas de armas originais (HLTWeaponShop): serviço neutro, vários
      // times podem estar dentro ao mesmo tempo comprando
      weaponShops: map.props.filter(p => p.t === "weapon").map((p, i) => ({
        idx: i, propId: p.id, x: p.door[0], y: p.door[1], ax: p.ax, ay: p.ay,
        access: p.access !== false, isWeapon: true,
        hp: WEAPON_SHOP_HP, maxHp: WEAPON_SHOP_HP, armor: WEAPON_SHOP_ARMOR, broken: false, loot: 1, money: 1,
        totalLoot: 1, state: "intact", repairT: 0, occupant: null,
        ownerUnit: null, ownerAlert: false, upgraded: new Set(),
      })),
    };
    st.players.forEach(p => {
      p.cash = st.config.cashById && st.config.cashById[p.id] !== undefined
        ? st.config.cashById[p.id] : st.config.cash;
    });
    const usedCells = new Set();
    function spawnPos(cx, cy, k) {
      // formação em volta do spawn original, só em célula andável
      const offs = [[0, 0], [-26, 8], [26, 8], [-14, 20], [14, 20], [0, 30],
                    [-40, 20], [40, 20], [-26, 34], [26, 34], [0, -16], [-40, -4], [40, -4]];
      for (let tries = 0; tries < 40; tries++) {
        const o = offs[(k + tries) % offs.length];
        const ring = Math.floor((k + tries) / offs.length);
        const x = cx + o[0] * (1 + ring * 0.7), y = cy + o[1] + ring * 12;
        const c = nav.snap(x, y), key = c[0] + "," + c[1];
        if (!usedCells.has(key) || tries > 20) {
          usedCells.add(key);
          return [c[0] * CW + CW / 2, c[1] * CH + CH / 2];
        }
      }
      const c = nav.snap(cx, cy);
      return [c[0] * CW + CW / 2, c[1] * CH + CH / 2];
    }
    function addUnit(owner, kind, x, y, group) {
      const u = {
        id: st.nextUnitId++, owner, kind, x, y, hp: 100, cons: 100, stam: 100, down: 0, dead: false,
        state: "idle", dir: 4, fr: 0, run: false, path: [], order: null,
        cool: 0, repath: 0, group: group || 0, home: [x, y],
        insideShop: null, insideWeapon: null, insideLootWeapon: null,
        insidePub: null, insideService: null, insideCar: null, insideVan: null, beer: 0, loyalty: LOYALTY_START,
        pills: 0, dopeT: 0, charmT: 0,
        lootT: 0, turret: null, bricks: 0, // tijolos na mão (coleta na pilha)
        throwT: 0, holdT: 0, weapon: 0, ammo: 0, // nível 0–3 + munição
      };
      st.units.push(u);
      return u;
    }
    st.addUnit = addUnit;
    if (st.story && Array.isArray(map.units) && map.units.length) {
      // História: unidades originais da fase nas posições do arquivo
      // (equipe 1 jogador, 2 rival CPU, MEUnit polícia), ajustadas
      // para a célula andável mais próxima da máscara de colisão.
      let leaderGroup = {};
      for (const su of map.units) {
        if (!TYPES[su.kind]) continue;
        const c = nav.snap(su.x, su.y);
        const g = su.kind === "leader"
          ? (leaderGroup[su.owner] = (leaderGroup[su.owner] || 0) + 1) - 1 : 0;
        addUnit(su.owner, su.kind, c[0] * CW + CW / 2, c[1] * CH + CH / 2, g);
      }
    } else {
      st.players.forEach((p, pi) => {
        const sp = map.spawns[pi % map.spawns.length];
        let k = 0;
        for (let g = 0; g < st.config.leaders; g++)
          for (const kind of GROUP) {
            const [x, y] = spawnPos(sp.x, sp.y, k++);
            addUnit(p.id, kind, x, y, g);
          }
      });
    }
    if (st.config.police && !st.story) {
      for (let i = 0; i < POLICE_COUNT; i++) {
        const [x, y] = spawnPos(map.police.x, map.police.y, i);
        addUnit("police", "police", x, y, 0);
      }
      for (let i = 0; i < RIOT_COUNT; i++) {
        const [x, y] = spawnPos(map.police.x, map.police.y, POLICE_COUNT + i);
        addUnit("police", "riot", x, y, 0);
      }
    }
    if (st.story && st.units.some(u => u.owner === "police")) {
      for (let i = 0; i < 2; i++) {
        const [x, y] = spawnPos(map.police.x, map.police.y, 20 + i);
        addUnit("police", "riot", x, y, 0);
      }
    }
    if (st.units.some(u => u.owner === "police")) {
      map.props.filter(pr => pr.t === "van").forEach(pr => {
        st.vans.push({ idx: st.vans.length, propId: pr.id, x: pr.ax, y: pr.ay,
          res: pr.res, hp: VAN_HP, maxHp: VAN_HP, broken: false });
      });
      const c = nav.snap(map.police.x, map.police.y);
      st.vans.push({ idx: st.vans.length, propId: null,
        x: c[0] * CW + CW / 2, y: c[1] * CH + CH / 2,
        res: "Vehicle020-mebus", hp: VAN_HP, maxHp: VAN_HP, broken: false });
    }
    // inocentes andando/comprando (0.6): nascem perto de lojas/pubs
    // acessíveis e passeiam comprando; caixa dinâmico enche com eles.
    {
      const spots = [...st.shops.filter(x => x.access), ...st.weaponShops.filter(x => x.access),
                     ...st.pubs.filter(x => x.access)];
      const n = config && config.innocents === false ? 0 : innocentCount(spots.length);
      for (let i = 0; i < n && spots.length; i++) {
        const spot = spots[Math.floor(st.rng() * spots.length)];
        const c = nav.snap(spot.x + (st.rng() - 0.5) * 160, spot.y + 20 + st.rng() * 60);
        const u = addUnit("innocent", "innocent", c[0] * CW + CW / 2, c[1] * CH + CH / 2, 0);
        u.inn = { phase: "walk", t: st.rng() * 4, tx: null, ty: null, shop: null };
      }
    }
    return st;
  }

  const playerById = (st, id) => st.players.find(p => p.id === id);
  /* Strategic Battle (manual): maior score vence; limite padrão
     1000 x1000 = 1 milhão, tempo opcional. Pesos decifrados do
     Logix: money 50, casa/coisa 50000, loja saqueada 75000, pub
     100000, armas/dope/sexo 150000. Kill e quebrar: palpite. */
  const SCORE = { kill: 10000, trash: 10000, home: 50000, shop: 75000,
    pub: 100000, special: 150000, money: 50 };
  function addScore(st, pid, pts) { const pl = playerById(st, pid); if (pl) pl.score = (pl.score || 0) + pts; }
  const totalScore = (st, pl) => (pl.score || 0) + Math.floor(pl.cash) * SCORE.money;
  const unitById = (st, id) => st.units.find(u => u.id === id);
  const aliveHardcore = (st, pid) =>
    st.units.filter(u => u.owner === pid && !u.dead && TYPES[u.kind].hardcore).length;
  const isEnemy = (st, a, b) => a.owner !== b.owner;
  const insideUnits = (st, shopIdx) =>
    st.units.filter(u => !u.dead && u.insideShop === shopIdx);
  const insideWeaponUnits = (st, shopIdx) =>
    st.units.filter(u => !u.dead && u.insideWeapon === shopIdx);
  const insideLootWeaponUnits = (st, shopIdx) =>
    st.units.filter(u => !u.dead && u.insideLootWeapon === shopIdx);
  const insidePubUnits = (st, pubIdx) =>
    st.units.filter(u => !u.dead && u.insidePub === pubIdx);
  const insideServiceUnits = (st, shopIdx) =>
    st.units.filter(u => !u.dead && u.insideService === shopIdx);
  const shopOf = (st, cmd) => cmd && cmd.pub !== undefined && cmd.pub !== null
    ? st.pubs[cmd.pub]
    : cmd && cmd.weapon
    ? st.weaponShops[cmd.shop] : st.shops[cmd && cmd.shop];
  /* Arma à distância pronta para usar (líder pistola / hooligan
     explosivos, com nível e munição); null = corpo a corpo. */
  function rangedWeapon(u) {
    const w = weaponOf(u.kind);
    if (!w || !w.ranged || u.weapon < 1 || u.ammo <= 0) return null;
    return w;
  }

  const vanPrisoners = (st, idx) =>
    st.units.filter(u => !u.dead && u.insideVan === idx);
  function arrestUnit(st, target, by) {
    // preso vai para a van intacta mais próxima com vaga (manual);
    // sem van/vaga, sai do jogo como antes. Na van conta vivo.
    let best = null, bd = 1e18;
    for (const v of st.vans) {
      if (v.broken || v.hp <= 0) continue;
      if (vanPrisoners(st, v.idx).length >= VAN_CAPACITY) continue;
      const d = dist2(target.x, target.y, v.x, v.y);
      if (d < bd) { bd = d; best = v; }
    }
    target.order = null; target.path = []; target.turret = null;
    target.run = false; target.down = 0;
    if (best) {
      target.insideVan = best.idx; target.state = "arrested";
      target.x = best.x; target.y = best.y;
    } else {
      target.dead = true; target.state = "arrested";
    }
    st.events.push({ t: "arrested", x: target.x, y: target.y, by: by || "police",
      victim: target.owner, kind: target.kind,
      van: best ? best.idx : -1, prisoners: best ? vanPrisoners(st, best.idx).length : 0 });
    return best;
  }
  function damageVan(st, by, kind, van, dmg) {
    if (!van || van.broken) return false;
    van.hp -= dmg;
    st.events.push({ t: "vanHit", x: van.x, y: van.y, by, kind, van: van.idx,
      hp: Math.max(0, Math.ceil(van.hp)) });
    if (van.hp <= 0) {
      van.hp = 0; van.broken = true;
      const freed = vanPrisoners(st, van.idx);
      freed.forEach((u, i) => {
        u.insideVan = null; u.state = "idle"; u.order = null; u.path = [];
        u.hp = Math.max(FREED_HP, u.hp); u.cons = FREED_HP; u.down = 0;
        const c = st.nav.snap(van.x + (i % 4 - 1.5) * 26,
                              van.y + 18 + Math.floor(i / 4) * 14);
        u.x = c[0] * CW + CW / 2; u.y = c[1] * CH + CH / 2;
      });
      st.events.push({ t: "vanBroken", x: van.x, y: van.y, by, kind,
        van: van.idx, freed: freed.length });
    }
    return true;
  }

  /* Dano com defesa já aplicada por quem chama; centraliza morte/eventos. */
  function dropCup(st, u, why) {
    if (!st.cup || st.cup.holder !== u.id) return;
    st.cup.holder = null; st.cup.x = u.x; st.cup.y = u.y;
    st.events.push({ t: "cupDrop", x: u.x, y: u.y, by: u.owner, why: why || "drop" });
  }
  function damageUnit(st, by, kind, target, dmg, eventT, attackerId, consDmg) {
    if (!target || target.dead || isInside(target)) return false;
    // Hold The Cup (manual): atacar rouba a taça no primeiro contato
    // corporal — tiro/tijolo de longe não rouba.
    if (st.cup && st.cup.holder === target.id && attackerId && by !== target.owner) {
      const atk = unitById(st, attackerId);
      if (atk && !atk.dead && !(atk.down > 0) && !isInside(atk) &&
          TYPES[atk.kind] && TYPES[atk.kind].hardcore && playerById(st, by) &&
          dist2(atk.x, atk.y, target.x, target.y) <= CUP_STEAL_R) {
        st.cup.holder = atk.id; st.cup.x = atk.x; st.cup.y = atk.y;
        st.events.push({ t: "cupSteal", x: atk.x, y: atk.y, by, victim: target.owner });
      }
    }
    target.hp -= dmg * beerDamageMult(target) * (target.down > 0 ? 2 : 1); // Beer palpite; desmaiado leva dobro (palpite, finalização)
    target.cons = Math.max(0, (target.cons ?? 100) -
      (consDmg || 0) * beerDamageMult(target));
    target.lastHurtAt = st.time;
    if (attackerId && by !== target.owner) {
      target.lastAttackerId = attackerId;
      target.lastAttackAt = st.time;
      target.retaliateAt = st.time + PROTECT_REACT_S;
    }
    st.events.push({ t: eventT, x: target.x, y: target.y, by,
      kind, victim: target.owner, victimKind: target.kind });
    if (target.hp > 0 && target.cons <= 0 && !(target.down > 0)) {
      // consciência zerou: desmaia (não morre), larga ordens/torre
      dropCup(st, target, "knockout");
      target.down = DOWN_S; target.state = "down";
      target.order = null; target.path = []; target.turret = null; target.run = false;
      st.events.push({ t: "knockout", x: target.x, y: target.y, by,
        victim: target.owner, kind: target.kind, attackerKind: kind });
      if (by === "police" && target.owner !== "police" &&
          target.owner !== "shopowner")
        arrestUnit(st, target, by); // desmaiado pela polícia: preso na van
    }
    if (target.hp <= 0 && !target.dead) {
      dropCup(st, target, "death");
      target.hp = 0; target.dead = true; target.state = "dead";
      const killer = playerById(st, by);
      if (killer && target.owner !== by) { killer.frags = (killer.frags || 0) + 1; if (target.owner !== "police") addScore(st, by, SCORE.kill); }
      target.order = null; target.path = []; target.turret = null;
      st.events.push({ t: "kill", x: target.x, y: target.y, by,
        victim: target.owner, kind: target.kind, attackerKind: kind });
    }
    return true;
  }

  /* ---------------- torre de tijolos (Brickturret) ---------------- */
  function brickAt(st, x, y) {
    let best = null, bd = 1e18;
    for (const b of st.bricks) {
      const d = dist2(x, y, b.x, b.y);
      if (d <= (b.r || TURRET_RADIUS) && d < bd) { bd = d; best = b; }
    }
    return best;
  }
  function turretOccupant(st, brickIdx) {
    const u = st.units.find(x => !x.dead && !isInside(x) &&
      (x.turret === brickIdx ||
       (x.order && x.order.t === "turret" && x.order.brick === brickIdx)));
    return u ? u.owner : null;
  }
  function turretSlots(st, brick, count, reserved) {
    const candidates = [];
    for (let dx = -92; dx <= 92; dx += 14)
      for (let dy = -46; dy <= 46; dy += 7) {
        const d = dist2(brick.x + dx, brick.y + dy, brick.x, brick.y);
        if (d <= BRICK_COLLECT_RADIUS) candidates.push([brick.x + dx, brick.y + dy, d]);
      }
    candidates.sort((a, b) => a[2] - b[2]);
    const used = new Set(reserved || []);
    const slots = [];
    for (const [x, y] of candidates) {
      const c = st.nav.snap(x, y);
      const key = c[0] + "," + c[1];
      if (used.has(key)) continue;
      used.add(key);
      slots.push([c[0] * CW + CW / 2, c[1] * CH + CH / 2]);
      if (slots.length >= Math.max(count, 1)) break;
    }
    while (slots.length < count) {
      const c = st.nav.snap(brick.x, brick.y);
      slots.push([c[0] * CW + CW / 2, c[1] * CH + CH / 2]);
    }
    return slots;
  }
  function assignTurret(st, playerId, units, brick, run) {
    const occupant = turretOccupant(st, brick.idx);
    if (occupant && occupant !== playerId)
      return { ok: false, error: "pilha de tijolos ocupada por outro time em torre — ataque os ocupantes ou escolha outra pilha" };
    const staying = units.filter(u => u.turret === brick.idx);
    const moving = units.filter(u => u.turret !== brick.idx);
    const reserved = staying.map(u =>
      Math.floor(u.x / CW) + "," + Math.floor(u.y / CH));
    const slots = turretSlots(st, brick, moving.length, reserved);
    moving.forEach(u => {
      let best = 0, bd = 1e18;
      slots.forEach((s, i) => {
        const d = dist2(u.x, u.y, s[0], s[1]);
        if (d < bd) { bd = d; best = i; }
      });
      const [x, y] = slots.splice(best, 1)[0];
      u.turret = null;
      u.order = { t: "turret", brick: brick.idx, x, y, run: !!run, target: null };
      u.path = []; u.repath = 0;
    });
    staying.forEach(u => {
      if (!u.order || u.order.t !== "turretHold")
        u.order = { t: "turretHold", brick: brick.idx, target: null };
    });
    return { ok: true };
  }

  /* Sai da loja: aparece na porta, em célula andável, e limpa o ocupante
     quando o último saqueador sai. */
  function exitShop(st, u, slotHint) {
    if (u.insideShop === null || u.insideShop === undefined) return false;
    const shop = st.shops[u.insideShop];
    const slot = slotHint !== undefined ? slotHint
      : (u.order && u.order.slot !== undefined ? u.order.slot : 0);
    u.insideShop = null;
    u.lootT = 0;
    if (shop) {
      const dx = shop.x + ((slot % 4) - 1.5) * 14;
      const dy = shop.y + 4 + Math.floor(slot / 4) * 10;
      const c = st.nav.snap(dx, dy);
      u.x = c[0] * CW + CW / 2;
      u.y = c[1] * CH + CH / 2;
      if (!insideUnits(st, shop.idx).length) shop.occupant = null;
      st.events.push({ t: "exitShop", x: shop.x, y: shop.y, by: u.owner,
        kind: u.kind, shop: shop.idx, unit: u.id });
    }
    if (u.state === "inside") u.state = "idle";
    u.path = [];
    return true;
  }
  function exitAllFromShop(st, shop) {
    insideUnits(st, shop.idx).forEach((u, i) => {
      exitShop(st, u, i);
      u.order = null;
      u.state = "idle";
    });
    shop.occupant = null;
  }

  /* Sai da loja de armas: aparece na porta, em célula andável (mesma
     mecânica da loja saqueada/bar, mas sem dono: serviço neutro). */
  function exitWeapon(st, u, slotHint) {
    if (u.insideWeapon === null || u.insideWeapon === undefined) return false;
    const shop = st.weaponShops[u.insideWeapon];
    const slot = slotHint !== undefined ? slotHint
      : (u.order && u.order.slot !== undefined ? u.order.slot : 0);
    u.insideWeapon = null;
    if (shop) {
      const dx = shop.x + ((slot % 4) - 1.5) * 14;
      const dy = shop.y + 4 + Math.floor(slot / 4) * 10;
      const c = st.nav.snap(dx, dy);
      u.x = c[0] * CW + CW / 2;
      u.y = c[1] * CH + CH / 2;
      st.events.push({ t: "exitWeapon", x: shop.x, y: shop.y, by: u.owner,
        kind: u.kind, shop: shop.idx, unit: u.id });
    }
    if (u.state === "inside") u.state = "idle";
    u.path = [];
    return true;
  }

  /* Sai do pub: aparece na porta, em célula andável. */
  function exitPub(st, u, slotHint) {
    if (u.insidePub === null || u.insidePub === undefined) return false;
    const pub = st.pubs[u.insidePub];
    const slot = slotHint !== undefined ? slotHint
      : (u.order && u.order.slot !== undefined ? u.order.slot : 0);
    u.insidePub = null; u.lootingPub = false; u.lootT = 0;
    if (pub) {
      const c = st.nav.snap(pub.x + ((slot % 4) - 1.5) * 14,
        pub.y + 4 + Math.floor(slot / 4) * 10);
      u.x = c[0] * CW + CW / 2;
      u.y = c[1] * CH + CH / 2;
      st.events.push({ t: "exitPub", x: pub.x, y: pub.y, by: u.owner,
        kind: u.kind, pub: pub.idx, unit: u.id });
    }
    if (u.state === "inside") u.state = "idle";
    u.path = [];
    return true;
  }
  function exitAllFromPub(st, pub) {
    insidePubUnits(st, pub.idx).forEach((u, i) => {
      exitPub(st, u, i); u.order = null; u.state = "idle";
    });
  }

  function exitService(st, u, slot) {
    if (u.insideService === null || u.insideService === undefined) return false;
    const shop = st.shops[u.insideService]; slot = slot || 0;
    u.insideService = null;
    if (shop) {
      const c = st.nav.snap(shop.x + ((slot % 4) - 1.5) * 14, shop.y + 4 + Math.floor(slot / 4) * 10);
      u.x = c[0] * CW + CW / 2; u.y = c[1] * CH + CH / 2;
      st.events.push({ t: "exitService", x: shop.x, y: shop.y, by: u.owner, kind: u.kind, shop: shop.idx, unit: u.id });
    }
    if (u.state === "inside") u.state = "idle";
    return true;
  }
  function exitLootWeapon(st, u, slotHint) {
    if (u.insideLootWeapon === null || u.insideLootWeapon === undefined) return false;
    const shop = st.weaponShops[u.insideLootWeapon];
    const slot = slotHint !== undefined ? slotHint
      : (u.order && u.order.slot !== undefined ? u.order.slot : 0);
    u.insideLootWeapon = null; u.lootT = 0;
    if (shop) {
      const c = st.nav.snap(shop.x + ((slot % 4) - 1.5) * 14,
        shop.y + 4 + Math.floor(slot / 4) * 10);
      u.x = c[0] * CW + CW / 2; u.y = c[1] * CH + CH / 2;
      if (!insideLootWeaponUnits(st, shop.idx).length) shop.occupant = null;
      st.events.push({ t: "exitShop", x: shop.x, y: shop.y, by: u.owner,
        kind: u.kind, shop: shop.idx, weapon: true, unit: u.id });
    }
    if (u.state === "inside") u.state = "idle";
    u.path = [];
    return true;
  }
  function exitAllFromLootWeapon(st, shop) {
    insideLootWeaponUnits(st, shop.idx).forEach((u, i) => {
      exitLootWeapon(st, u, i); u.order = null; u.state = "idle";
    });
    shop.occupant = null;
  }
  /* Dono da loja de armas: aparece na porta no primeiro dano e defende
     com espingarda. Compradores dentro saem na hora (serviço fecha). */
  function alertWeaponOwner(st, shop, by) {
    if (!shop || !shop.isWeapon || shop.ownerAlert) return null;
    shop.ownerAlert = true;
    insideWeaponUnits(st, shop.idx).forEach((u, i) => {
      exitWeapon(st, u, i); u.order = null; u.state = "idle";
    });
    const c = st.nav.snap(shop.x, shop.y + 6);
    const owner = st.addUnit("shopowner", "owner",
      c[0] * CW + CW / 2, c[1] * CH + CH / 2, 0);
    owner.weapon = 1; owner.ammo = 999; owner.home = [owner.x, owner.y];
    owner.shopIdx = shop.idx;
    shop.ownerUnit = owner.id;
    st.events.push({ t: "weaponOwner", x: shop.x, y: shop.y, by,
      kind: "owner", shop: shop.idx, unit: owner.id });
    return owner;
  }

  /* Aplica linhas do depurador na simulação autoritativa: máscara nova
     na hora, quem ficou dentro de quadrado vermelho é empurrado para a
     célula livre mais próxima e caminhos em curso replanejam. */
  function setDebugLines(st, lines) {
    st.debugLines = st.nav.setDebugLines(lines);
    for (const u of st.units) {
      if (u.dead || isInside(u)) continue;
      if (!st.nav.walkableAt(u.x, u.y)) {
        const c = st.nav.snap(u.x, u.y);
        u.x = c[0] * CW + CW / 2;
        u.y = c[1] * CH + CH / 2;
      }
      u.path = [];
      u.repath = 0;
    }
    return st.debugLines;
  }

  /* Dano a uma loja (punho/tijolo): quebra sem entrar nem saquear; o
     saque continua disponível para assaltar depois. */
  function damageShop(st, by, kind, shop, dmg) {
    if (!shop || shop.broken) return false;
    if (shop.isWeapon) alertWeaponOwner(st, shop, by);
    else if (shop.service && !shop.ownerAlert) {
      shop.ownerAlert = true;
      insideServiceUnits(st, shop.idx).forEach((u, i) => { exitService(st, u, i); u.order = null; u.state = "idle"; });
      const c = st.nav.snap(shop.x, shop.y + 6);
      const owner = st.addUnit("shopowner", "owner", c[0] * CW + CW / 2, c[1] * CH + CH / 2, 0);
      owner.weapon = 1; owner.ammo = 999; owner.home = [owner.x, owner.y];
      owner.shopIdx = shop.idx; owner.serviceShop = true; shop.ownerUnit = owner.id;
      st.events.push({ t: "serviceOwner", x: shop.x, y: shop.y, by, kind: "owner", shop: shop.idx, unit: owner.id });
    }
    // Hp -= (1-armour)×dano, como no HLTBuilding original
    shop.hp -= dmg * (1 - (shop.armor || 0));
    st.events.push({ t: "shopHit", x: shop.x, y: shop.y, by, kind,
      shop: shop.idx, weapon: !!shop.isWeapon });
    if (shop.hp <= 0) {
      shop.hp = 0;
      shop.broken = true; shop.state = "opened"; addScore(st, by, SCORE.trash);
      if (by) st.storyBroken[by] = (st.storyBroken[by] || 0) + 1;
      st.events.push({ t: "shopBroken", x: shop.x, y: shop.y, by, kind,
        shop: shop.idx, weapon: !!shop.isWeapon });
    }
    return true;
  }
  /* Posições em volta de uma pilha de onde dá para arremessar na loja:
     dentro da área da pilha, andável, no alcance e com linha de visão. */
  function brickShopSlots(st, anchor, shop, count) {
    const candidates = [];
    for (let dx = -96; dx <= 96; dx += 14)
      for (let dy = -48; dy <= 48; dy += 7) {
        const x = anchor.x + dx, y = anchor.y + dy;
        if (dist2(x, y, anchor.x, anchor.y) > BRICK_PILE_NEAR) continue;
        if (dist2(x, y, shop.x, shop.y) > TURRET_RANGE) continue;
        const c = st.nav.snap(x, y);
        const sx = c[0] * CW + CW / 2, sy = c[1] * CH + CH / 2;
        if (!st.nav.walkableAt(sx, sy)) continue;
        if (!st.nav.sight(sx, sy, shop.x, shop.y)) continue;
        candidates.push([sx, sy, dist2(sx, sy, shop.x, shop.y)]);
      }
    candidates.sort((a, b) => a[2] - b[2]);
    const used = new Set(), slots = [];
    for (const [x, y] of candidates) {
      const key = Math.floor(x / CW) + "," + Math.floor(y / CH);
      if (used.has(key)) continue;
      used.add(key);
      slots.push([x, y]);
      if (slots.length >= Math.max(count, 1)) break;
    }
    return slots;
  }
  function brickShopPlan(st, units, shop) {
    // só arremessa quem tem tijolo na mão (coletado numa pilha/
    // torre); o prédio precisa estar ao alcance a partir de onde a
    // unidade consegue se posicionar com visão da fachada
    const withBricks = units.filter(u => (u.bricks || 0) > 0);
    if (!withBricks.length)
      return { error: "sem pedra na mão — pegue uma na pilha/torre de tijolos primeiro" };
    const plan = [];
    for (const u of withBricks) {
      if (dist2(u.x, u.y, shop.x, shop.y) <= TURRET_RANGE &&
          st.nav.sight(u.x, u.y, shop.x, shop.y)) {
        plan.push({ u, slot: [u.x, u.y] });
        continue;
      }
      const slots = brickShopSlots(st, shop, shop, 1);
      if (slots.length) plan.push({ u, slot: slots[0] });
    }
    if (!plan.length)
      return { error: "prédio fora do alcance dos tijolos / sem linha de visão para a fachada" };
    return { plan };
  }
  /* Coleta de tijolos: perto de uma pilha (ou em torre nela) a
     unidade enche a mão até a capacidade. Evento só quando coleta
     de verdade, para o cliente mostrar/feedback. */
  function collectBricks(st, u) {
    if (u.dead || isInside(u) || (u.bricks || 0) >= BRICK_CAPACITY)
      return false;
    const near = u.turret !== null || st.bricks.some(b =>
      dist2(u.x, u.y, b.x, b.y) <= BRICK_COLLECT_RADIUS);
    if (!near) return false;
    u.bricks = BRICK_CAPACITY;
    st.events.push({ t: "collectBricks", x: u.x, y: u.y, by: u.owner,
      kind: u.kind, unit: u.id, bricks: u.bricks });
    return true;
  }

  /* ---------------- comandos (validados no host) ---------------- */
  function applyCommand(st, playerId, cmd) {
    if (st.over) return { ok: false, error: "partida terminada" };
    const player = playerById(st, playerId);
    if (!player || player.eliminated) return { ok: false, error: "jogador inválido/eliminado" };
    if (!cmd || typeof cmd.t !== "string") return { ok: false, error: "comando inválido" };
    if (cmd.t === "recruit") {
      const pub = st.pubs[cmd.pub];
      const kind = cmd.kind;
      if (!pub || !TYPES[kind] || kind === "innocent" || kind === "owner") return { ok: false, error: "recrutamento inválido" };
      if (!pub.access) return { ok: false, error: "pub sem acesso (fachada sobreposta) — não dá para dominar nem recrutar" };
      if (pub.owner !== playerId) return { ok: false, error: "o pub não é seu" };
      if (st.time < pub.recruitAt) return { ok: false, error: "o pub ainda está a juntar gente (aguarde uns segundos)" };
      const price = TYPES[kind].price;
      if (player.cash < price) return { ok: false, error: "dinheiro insuficiente" };
      player.cash -= price;
      pub.recruitAt = st.time + 5; // intervalo entre recrutamentos no mesmo pub — palpite
      const c = st.nav.snap(pub.x + (st.rng() * 30 - 15), pub.y + 6 + st.rng() * 10);
      const u = st.addUnit(playerId, kind, c[0] * CW + CW / 2, c[1] * CH + CH / 2, 0);
      st.events.push({ t: "recruit", player: playerId, kind, x: u.x, y: u.y });
      return { ok: true };
    }
    if (cmd.t === "giveBeer") {
      // rodada de cerveja (Logix HLTPub::GiveBeer, ver constantes)
      const pub = st.pubs[cmd.pub];
      if (!pub || !pub.access) return { ok: false, error: "pub sem acesso" };
      if (pub.owner !== playerId) return { ok: false, error: "o pub não é seu" };
      const amount = Math.round(Number(cmd.amount) || 0);
      if (amount < BEER_STEP || amount > BEER_MAX || amount % BEER_STEP !== 0)
        return { ok: false, error: "rodada deve ser €" + BEER_STEP +
          "–€" + BEER_MAX + " em passos de €" + BEER_STEP };
      if (player.cash < amount)
        return { ok: false, error: "dinheiro insuficiente para a rodada (€" + amount + ")" };
      player.cash -= amount;
      // Drink It! (manual): placar = dinheiro gasto em cerveja dos
      // hardcore dentro do pub; rodada sem hardcore dentro não pontua.
      if (insidePubUnits(st, pub.idx).some(u => u.owner === playerId &&
          TYPES[u.kind] && TYPES[u.kind].hardcore))
        player.beerSpent = (player.beerSpent || 0) + amount;
      pub.beerAmount = amount;
      pub.money += Math.floor(amount / 4);
      pub.supporterBeer += amount;
      const inside = insidePubUnits(st, pub.idx)
        .filter(u => u.owner === playerId);
      if (inside.length) {
        const perUnit = Math.floor(amount / inside.length);
        for (const u of inside)
          u.beer = Math.min(1, (u.beer || 0) +
            (BEER_FACTOR[u.kind] || 2.0) * perUnit * 0.02);
      }
      let supporters = 0;
      while (pub.supporterBeer >= 100) {
        pub.supporterBeer -= 100;
        const c = st.nav.snap(pub.x + (st.rng() * 30 - 15),
          pub.y + 6 + st.rng() * 10);
        const u = st.addUnit(playerId, "supporter",
          c[0] * CW + CW / 2, c[1] * CH + CH / 2, 0);
        supporters++;
        st.events.push({ t: "beerSupporter", player: playerId,
          kind: "supporter", x: u.x, y: u.y, pub: pub.idx, unit: u.id });
      }
      st.events.push({ t: "giveBeer", x: pub.x, y: pub.y, by: playerId,
        pub: pub.idx, amount, inside: inside.length, supporters,
        supporterBeer: pub.supporterBeer, money: pub.money });
      return { ok: true, amount, supporters,
               supporterBeer: pub.supporterBeer, inside: inside.length };
    }
    if (cmd.t === "buyWeapon" || cmd.t === "buyAmmo") {
      // compra dentro da loja de armas, validada no host
      const shop = st.weaponShops[cmd.shop];
      const u = unitById(st, cmd.unit);
      if (!shop || !shop.access) return { ok: false, error: "loja de armas sem acesso" };
      if (shop.broken || shop.ownerAlert)
        return { ok: false, error: "loja de armas sendo saqueada/quebrada — o dono fechou o serviço" };
      if (!u || u.owner !== playerId || u.dead)
        return { ok: false, error: "unidade inválida" };
      if (u.insideWeapon !== shop.idx)
        return { ok: false, error: "a unidade precisa estar dentro da loja de armas para comprar" };
      const w = weaponOf(u.kind);
      if (!w) return { ok: false, error: TYPES[u.kind].name + " não compra arma" };
      if (cmd.t === "buyAmmo") {
        if (!w.ammoMax || u.weapon < 1)
          return { ok: false, error: "só líder (pistola), biker (corrente) e hooligan (explosivos) usam munição — compre a arma primeiro; corpo a corpo dos outros é infinito" };
        if (u.ammo >= w.ammoMax) return { ok: false, error: "munição já está cheia (" + w.ammoMax + ")" };
        if (player.cash < AMMO_COST)
          return { ok: false, error: "dinheiro insuficiente para munição (€" + AMMO_COST + ")" };
        player.cash -= AMMO_COST;
        u.ammo = w.ammoMax; // repõe até o teto (teto é palpite declarado)
        st.events.push({ t: "buyAmmo", x: shop.x, y: shop.y, by: playerId,
          kind: u.kind, unit: u.id, ammo: u.ammo, price: AMMO_COST, shop: shop.idx });
        return { ok: true };
      }
      if (u.weapon >= 3)
        return { ok: false, error: TYPES[u.kind].name + " já está com " + w.name + " nível máximo (3)" };
      const price = w.price[u.weapon];
      if (player.cash < price)
        return { ok: false, error: "dinheiro insuficiente: " + w.name +
          " nível " + (u.weapon + 1) + " custa €" + price };
      player.cash -= price;
      u.weapon += 1;
      if (w.ammoMax) u.ammo = w.ammoMax; // arma vem carregada (palpite)
      st.events.push({ t: "buyWeapon", x: shop.x, y: shop.y, by: playerId,
        kind: u.kind, unit: u.id, level: u.weapon, weapon: w.name,
        dmg: w.dmg[u.weapon - 1], price, shop: shop.idx });
      return { ok: true };
    }
    if (cmd.t === "buyPills" || cmd.t === "dopeUp" || cmd.t === "hireChick" || cmd.t === "restore") {
      const shop = st.shops[cmd.shop];
      if (!shop || !shop.service || !shop.access) return { ok: false, error: "estabelecimento inválido/sem acesso" };
      if (shop.broken || shop.ownerAlert) return { ok: false, error: shop.label + " sendo atacado(a) — serviço fechado, dono defendendo" };
      const insideMine = insideServiceUnits(st, shop.idx).filter(u => u.owner === playerId);
      if (!insideMine.length) return { ok: false, error: "entre no estabelecimento primeiro (direito simples)" };
      if (cmd.t === "buyPills") {
        if (shop.kind !== "dope") return { ok: false, error: "pílulas só na loja de dope" };
        const leader = insideMine.find(u => u.kind === "leader" && (cmd.unit === undefined || u.id === cmd.unit));
        if (!leader) return { ok: false, error: "o painel de dope só abre com um líder dentro (manual)" };
        const amount = [1,5,10].includes(cmd.amount) ? cmd.amount : 1;
        if (player.cash < PILL_COST * amount) return { ok: false, error: "dinheiro insuficiente: " + amount + " pílula(s) custam €" + PILL_COST * amount };
        player.cash -= PILL_COST * amount; leader.pills = (leader.pills || 0) + amount;
        st.events.push({ t: "buyPills", x: shop.x, y: shop.y, by: playerId, kind: "leader", unit: leader.id, amount, pills: leader.pills, shop: shop.idx });
        return { ok: true, pills: leader.pills };
      }
      if (cmd.t === "dopeUp") {
        if (shop.kind !== "dope") return { ok: false, error: "dopar a seleção só dentro da loja de dope" };
        const targets = insideMine.filter(u => u.kind !== "chick");
        if (player.cash < PILL_COST * targets.length) return { ok: false, error: "dinheiro insuficiente para dopar " + targets.length + " (€" + PILL_COST * targets.length + ")" };
        player.cash -= PILL_COST * targets.length;
        targets.forEach(u => { u.dopeT = DOPE_S; });
        st.events.push({ t: "dopeUp", x: shop.x, y: shop.y, by: playerId, shop: shop.idx, amount: targets.length });
        return { ok: true, amount: targets.length };
      }
      if (cmd.t === "hireChick") {
        if (shop.kind !== "sex") return { ok: false, error: "chick só no bordel" };
        if (player.cash < TYPES.chick.price) return { ok: false, error: "dinheiro insuficiente: chick custa €" + TYPES.chick.price };
        player.cash -= TYPES.chick.price;
        const c = st.nav.snap(shop.x + (st.rng() * 30 - 15), shop.y + 6 + st.rng() * 10);
        const u = st.addUnit(playerId, "chick", c[0] * CW + CW / 2, c[1] * CH + CH / 2, 0);
        st.events.push({ t: "hireChick", x: u.x, y: u.y, by: playerId, kind: "chick", unit: u.id, shop: shop.idx });
        return { ok: true, unit: u.id };
      }
      // restore
      if (shop.kind !== "sex") return { ok: false, error: "restaurar saúde só no bordel" };
      const u = insideMine.find(x => x.id === cmd.unit) || insideMine[0];
      if (u.hp >= 100) return { ok: false, error: TYPES[u.kind].name + " já está com saúde cheia" };
      if (player.cash < RESTORE_COST) return { ok: false, error: "dinheiro insuficiente: restaurar custa €" + RESTORE_COST + " (palpite)" };
      player.cash -= RESTORE_COST; u.hp = 100; u.cons = 100; u.down = 0;
      u.stam = Math.max(0, (u.stam ?? 100) - RESTORE_STAM_COST);
      st.events.push({ t: "restore", x: shop.x, y: shop.y, by: playerId, kind: u.kind, unit: u.id, shop: shop.idx });
      return { ok: true };
    }
    if (cmd.t === "driveCar") {
      const car = st.cars[cmd.car];
      if (!car || car.hp <= 0) return { ok: false, error: "carro inválido/quebrado" };
      const inside = st.units.filter(u => u.insideCar === car.idx && !u.dead);
      if (!inside.length || inside[0].owner !== playerId)
        return { ok: false, error: "coloque suas unidades dentro do carro primeiro (direito no carro)" };
      car.owner = playerId;
      car.dest = [Number(cmd.x) || car.x, Number(cmd.y) || car.y];
      car.path = st.nav.findPath(car.x, car.y, car.dest[0], car.dest[1]);
      return { ok: true };
    }
    const ids = Array.isArray(cmd.units) ? cmd.units.slice(0, 64) : [];
    const units = ids.map(id => unitById(st, id)).filter(u => u && u.owner === playerId && !u.dead);
    if (!units.length) return { ok: false, error: "nenhuma unidade sua selecionada" };
    if (cmd.t === "enterCar") {
      const car = st.cars[cmd.car];
      if (!car || car.hp <= 0) return { ok: false, error: "carro inválido/quebrado" };
      const inside = st.units.filter(u => u.insideCar === car.idx && !u.dead);
      if (inside.length && inside[0].owner !== playerId)
        return { ok: false, error: "carro ocupado por outra torcida" };
      const room = CAR_CAPACITY - inside.length;
      if (room <= 0) return { ok: false, error: "carro cheio (" + CAR_CAPACITY + ")" };
      units.filter(u => !isInside(u)).slice(0, room).forEach(u => {
        u.order = { t: "enterCar", car: car.idx, run: true };
        u.path = []; u.repath = 0; u.turret = null;
      });
      return { ok: true };
    }
    if (cmd.t === "exitCar") {
      const inside = units.filter(u => u.insideCar !== null && u.insideCar !== undefined);
      if (!inside.length) return { ok: false, error: "ninguém seu está dentro de carro" };
      inside.forEach((u, i) => {
        const car = st.cars[u.insideCar];
        u.insideCar = null; u.order = null; u.state = "idle";
        const c = st.nav.snap((car ? car.x : u.x) + (i % 3 - 1) * 24,
                              (car ? car.y : u.y) + 14 + Math.floor(i / 3) * 12);
        u.x = c[0] * CW + CW / 2; u.y = c[1] * CH + CH / 2;
      });
      return { ok: true };
    }
    if (cmd.t === "push") {
      const box = st.pushes[cmd.push];
      if (!box) return { ok: false, error: "container inválido" };
      const bulches = units.filter(u => u.kind === "bulch" && !isInside(u));
      if (!bulches.length)
        return { ok: false, error: "só o bulch empurra o container verde" };
      const busy = st.units.some(u => u.order && u.order.t === "push" &&
        u.order.push === box.idx && u.owner !== playerId);
      if (busy) return { ok: false, error: "o bulch rival já está empurrando esse container" };
      bulches[0].order = { t: "push", push: box.idx,
        x: Number(cmd.x) || box.x, y: Number(cmd.y) || box.y };
      bulches[0].path = []; bulches[0].repath = 0; bulches[0].turret = null;
      return { ok: true };
    }
    if (cmd.t === "attackVan") {
      const van = st.vans[cmd.van];
      if (!van) return { ok: false, error: "van inválida" };
      if (van.broken) return { ok: false, error: "van já quebrada — presos libertados" };
      units.filter(u => !isInside(u)).forEach((u, k) => {
        u.turret = null;
        u.order = { t: "attackVan", van: van.idx, slot: k, run: !!cmd.run };
        u.path = []; u.repath = 0;
      });
      return { ok: true, prisoners: vanPrisoners(st, van.idx).length };
    }
    if (cmd.t === "leaveShop") {
      const shop = shopOf(st, cmd);
      if (cmd.weapon) {
        const insideW = units.filter(u => u.insideLootWeapon !== null &&
          (cmd.shop === undefined || u.insideLootWeapon === cmd.shop));
        if (!insideW.length && cmd.shop !== undefined && shop)
          insideW.push(...insideLootWeaponUnits(st, shop.idx)
            .filter(u => u.owner === playerId));
        if (!insideW.length) return { ok: false, error: "ninguém seu está saqueando essa loja de armas" };
        insideW.forEach((u, i) => { exitLootWeapon(st, u, i); u.order = null; u.state = "idle"; });
        return { ok: true };
      }
      const inside = units.filter(u => u.insideShop !== null &&
        (cmd.shop === undefined || u.insideShop === cmd.shop));
      if (!inside.length && cmd.shop !== undefined && shop) {
        inside.push(...insideUnits(st, shop.idx).filter(u => u.owner === playerId));
      }
      if (!inside.length) return { ok: false, error: "ninguém seu está dentro dessa loja" };
      inside.forEach((u, i) => { exitShop(st, u, i); u.order = null; u.state = "idle"; });
      return { ok: true };
    }
    if (cmd.t === "leavePub") {
      const pub = st.pubs[cmd.pub];
      const inside = units.filter(u => u.insidePub !== null &&
        (cmd.pub === undefined || u.insidePub === cmd.pub));
      if (!inside.length && cmd.pub !== undefined && pub)
        inside.push(...insidePubUnits(st, pub.idx)
          .filter(u => u.owner === playerId));
      if (!inside.length)
        return { ok: false, error: "ninguém seu está dentro desse pub" };
      inside.forEach((u, i) => { exitPub(st, u, i); u.order = null; u.state = "idle"; });
      return { ok: true };
    }
    if (cmd.t === "leaveWeapon") {
      const shop = st.weaponShops[cmd.shop];
      const inside = units.filter(u => u.insideWeapon !== null &&
        (cmd.shop === undefined || u.insideWeapon === cmd.shop));
      if (!inside.length && cmd.shop !== undefined && shop)
        inside.push(...insideWeaponUnits(st, shop.idx)
          .filter(u => u.owner === playerId));
      if (!inside.length)
        return { ok: false, error: "ninguém seu está dentro dessa loja de armas" };
      inside.forEach((u, i) => { exitWeapon(st, u, i); u.order = null; u.state = "idle"; });
      return { ok: true };
    }
    if (cmd.t === "stop") {
      units.forEach(u => {
        if (u.insideShop !== null) exitShop(st, u);
        if (u.insideWeapon !== null) exitWeapon(st, u);
        if (u.insideLootWeapon !== null) exitLootWeapon(st, u);
        if (u.insidePub !== null) exitPub(st, u);
        if (u.insideService !== null && u.insideService !== undefined) exitService(st, u);
        if (u.turret !== null) u.holdT = 2.5; // sai da torre ficando no lugar
        u.turret = null;
        u.order = null; u.path = []; u.state = "idle";
      });
      return { ok: true };
    }
    // ordens para fora tiram a unidade da loja primeiro (aparece na porta)
    const exitsForOrder = () => units.forEach(u => {
      u.holdT = 0;
      if (u.insideShop !== null &&
          !(cmd.t === "loot" && u.insideShop === cmd.shop)) exitShop(st, u);
      if (u.insideWeapon !== null &&
          !(cmd.t === "enterWeapon" && u.insideWeapon === cmd.shop))
        exitWeapon(st, u);
      if (u.insideLootWeapon !== null &&
          !(cmd.weapon && cmd.t === "loot" && u.insideLootWeapon === cmd.shop))
        exitLootWeapon(st, u);
      if (u.insidePub !== null &&
          !(cmd.t === "enterPub" && u.insidePub === cmd.pub))
        exitPub(st, u);
      if (u.insideService !== null && u.insideService !== undefined &&
          !(cmd.t === "enterService" && u.insideService === cmd.shop))
        exitService(st, u);
    });
    if (cmd.t === "enterService" || cmd.t === "leaveService") {
      const shop = st.shops[cmd.shop];
      if (!shop || !shop.service) return { ok: false, error: "só loja de dope/bordel têm serviço" };
      if (cmd.t === "leaveService") {
        const inside = units.filter(u => u.insideService === shop.idx);
        if (!inside.length) inside.push(...insideServiceUnits(st, shop.idx).filter(u => u.owner === playerId));
        if (!inside.length) return { ok: false, error: "ninguém seu está dentro" };
        inside.forEach((u, i) => { exitService(st, u, i); u.order = null; u.state = "idle"; });
        return { ok: true };
      }
      if (!shop.access) return { ok: false, error: shop.label + " sem acesso (fachada sobreposta)" };
      if (shop.broken || shop.ownerAlert || shop.occupant) return { ok: false, error: shop.label + " sendo saqueado/atacado — serviço fechado" };
      exitsForOrder();
      units.forEach((u, k) => {
        if (u.insideService === shop.idx) { u.order = null; u.state = "inside"; return; }
        u.turret = null; u.order = { t: "service", shop: shop.idx, slot: k, run: !!cmd.run };
        u.path = []; u.repath = 0;
      });
      return { ok: true };
    }
    if (cmd.t === "giveDope") {
      const leader = units.find(u => u.kind === "leader" && (u.pills || 0) > 0 && !isInside(u));
      if (!leader) return { ok: false, error: "selecione um líder com pílulas (compre na loja de dope)" };
      const targets = units.filter(u => u !== leader && !isInside(u) && dist2(u.x, u.y, leader.x, leader.y) <= 260);
      if (!targets.length) return { ok: false, error: "nenhum colega selecionado perto do líder para receber dope" };
      let given = 0;
      for (const u of targets) { if (leader.pills <= 0) break; leader.pills--; u.dopeT = DOPE_S; given++; }
      st.events.push({ t: "giveDope", x: leader.x, y: leader.y, by: playerId, kind: "leader", unit: leader.id, amount: given, pills: leader.pills });
      return { ok: true, amount: given, pills: leader.pills };
    }
    if (cmd.t === "flirt") {
      const chick = units.find(u => u.kind === "chick" && !isInside(u));
      const target = unitById(st, cmd.target);
      if (!chick) return { ok: false, error: "flirt é especial da chick (contrate no bordel)" };
      if (!target || target.dead || target.owner === playerId || isInside(target)) return { ok: false, error: "alvo inválido" };
      exitsForOrder();
      chick.turret = null; chick.order = { t: "flirt", target: target.id, run: !!cmd.run }; chick.path = []; chick.repath = 0;
      return { ok: true };
    }
    if (cmd.t === "breakIn") {
      const shop = st.shops[cmd.shop];
      if (!shop || shop.kind !== "home") return { ok: false, error: "break-in do rat é em casa/residência (manual)" };
      if (!shop.access) return { ok: false, error: "casa sem acesso (fachada sobreposta)" };
      if (shop.loot <= 0) return { ok: false, error: "casa esgotada" };
      if (shop.occupant && shop.occupant !== playerId) return { ok: false, error: "casa ocupada por outro time" };
      const rats = units.filter(u => u.kind === "rat");
      if (!rats.length) return { ok: false, error: "break-in é especial do rat — selecione um rat" };
      exitsForOrder();
      rats.forEach((u, k) => { u.turret = null; u.order = { t: "breakIn", shop: shop.idx, slot: k, run: !!cmd.run }; u.path = []; u.repath = 0; });
      return { ok: true, rats: rats.length };
    }
    if (cmd.t === "chant") {
      // cantar: param onde estão e fazem a animação C; qualquer outra
      // ordem (mover/atacar/…) substitui e cancela o canto
      exitsForOrder();
      units.forEach(u => {
        u.turret = null; u.path = []; u.run = false;
        u.order = { t: "chant" }; u.state = "chant";
      });
      st.events.push({ t: "chant", by: playerId,
        units: units.map(u => u.id), kinds: units.map(u => u.kind),
        kind: units.length ? units[0].kind : null,
        x: units.length ? units[0].x : 0, y: units.length ? units[0].y : 0 });
      return { ok: true };
    }
    if (cmd.t === "turret") {
      const brick = st.bricks[cmd.brick];
      if (!brick) return { ok: false, error: "pilha de tijolos inválida" };
      const occupant = turretOccupant(st, brick.idx);
      if (occupant && occupant !== playerId)
        return { ok: false, error: "pilha de tijolos ocupada por outro time em torre — ataque os ocupantes ou escolha outra pilha" };
      exitsForOrder();
      return assignTurret(st, playerId, units, brick, cmd.run);
    }
    if (cmd.t === "move") {
      const x = clamp(+cmd.x || 0, 0, st.map.map_px[0]), y = clamp(+cmd.y || 0, 0, st.map.map_px[1]);
      // clicar no chão dentro da área do entulho posiciona em torre
      const brick = brickAt(st, x, y);
      if (brick) {
        const occupant = turretOccupant(st, brick.idx);
        if (occupant && occupant !== playerId)
          return { ok: false, error: "pilha de tijolos ocupada por outro time em torre — ataque os ocupantes ou escolha outra pilha" };
        exitsForOrder();
        return assignTurret(st, playerId, units, brick, cmd.run);
      }
      exitsForOrder();
      units.forEach((u, k) => {
        const ang = k * 2.4, rad = k ? 9 + 7 * Math.sqrt(k) : 0;
        // destino/formação dentro de colisão: para na célula andável
        // mais próxima, sem atravessar parede para chegar lá
        let tx = x + Math.cos(ang) * rad, ty = y + Math.sin(ang) * rad * 0.55;
        if (!st.nav.walkableAt(tx, ty)) {
          const c = st.nav.snap(tx, ty);
          tx = c[0] * CW + CW / 2; ty = c[1] * CH + CH / 2;
        }
        u.turret = null; // clicar fora da área sai da torre
        u.order = { t: "move", x: tx, y: ty, run: !!cmd.run };
        u.path = []; u.repath = 0;
      });
      return { ok: true };
    }
    if (cmd.t === "attack") {
      const target = unitById(st, cmd.target);
      if (!target || target.dead || target.owner === playerId)
        return { ok: false, error: "alvo inválido" };
      if (isInside(target))
        return { ok: false, error: "o alvo está dentro de um estabelecimento — espere ele sair" };
      exitsForOrder();
      units.forEach(u => {
        if (u.turret !== null) {
          // em torre, ordem manual só foca o alvo: não sai da posição
          u.order = { t: "turretHold", brick: u.turret, target: target.id };
          u.path = [];
        } else {
          u.order = { t: "attack", target: target.id, run: !!cmd.run };
          u.path = []; u.repath = 0;
        }
      });
      return { ok: true };
    }
    if (cmd.t === "enterWeapon") {
      const shop = st.weaponShops[cmd.shop];
      if (!shop) return { ok: false, error: "loja de armas inválida" };
      if (!shop.access)
        return { ok: false, error: "loja de armas sem acesso (fachada sobreposta, sem piso plano à frente)" };
      if (shop.broken || shop.ownerAlert || shop.occupant)
        return { ok: false, error: "loja de armas sendo saqueada/quebrada — serviço fechado, o dono está defendendo" };
      exitsForOrder();
      units.forEach((u, k) => {
        if (u.insideWeapon === shop.idx) { u.order = null; u.state = "inside"; return; }
        u.turret = null;
        u.order = { t: "weapon", shop: shop.idx, slot: k, run: !!cmd.run };
        u.path = []; u.repath = 0;
      });
      return { ok: true };
    }
    if (cmd.t === "loot" || cmd.t === "thrashShop" || cmd.t === "brickShop") {
      // menu radial da loja: assaltar € (loot, padrão), quebrar sem
      // assaltar (punho) e jogar tijolo (só perto de pilha)
      const shop = shopOf(st, cmd);
      if (!shop) return { ok: false, error: "prédio inválido" };
      const isPub = cmd.pub !== undefined && cmd.pub !== null;
      if (isPub) shop.loot = Math.floor(shop.money || 0);
      const shopLabel = cmd.weapon ? "loja de armas"
        : isPub ? "pub" : (shop.label || "loja").toLowerCase();
      if (!shop.access)
        return { ok: false, error: shopLabel + " sem acesso (fachada sobreposta, sem piso plano à frente) — não dá para saquear" };
      if (shop.loot <= 0) return { ok: false, error: shopLabel + " esgotado(a)" };
      if (shop.occupant && shop.occupant !== playerId)
        return { ok: false, error: shopLabel + " ocupado(a) por outro time saqueando — espere eles saírem" };
      if (cmd.t === "brickShop") {
        if (shop.broken)
          return { ok: false, error: shopLabel + " já quebrado(a) — assalte (€) para pegar o dinheiro" };
        const planned = brickShopPlan(st, units, shop);
        if (planned.error) return { ok: false, error: planned.error };
        exitsForOrder();
        for (const { u, slot } of planned.plan) {
          u.turret = null;
          u.order = { t: "brickShop", shop: shop.idx, weapon: !!cmd.weapon,
                      pub: isPub, x: slot[0], y: slot[1], run: !!cmd.run };
          u.path = []; u.repath = 0;
        }
        return { ok: true };
      }
      if (cmd.t === "thrashShop" && shop.broken)
        return { ok: false, error: shopLabel + " já quebrado(a) — assalte (€) para pegar o dinheiro" };
      exitsForOrder();
      const orderT = cmd.t === "loot" ? "loot" : "thrash";
      units.forEach((u, k) => { u.turret = null; u.order = { t: orderT, shop: shop.idx, weapon: !!cmd.weapon, pub: isPub, slot: k, run: !!cmd.run }; u.path = []; u.repath = 0; });
      return { ok: true };
    }
    if (cmd.t === "enterPub") {
      const pub = st.pubs[cmd.pub];
      if (!pub) return { ok: false, error: "pub inválido" };
      if (!pub.access)
        return { ok: false, error: "pub sem acesso (fachada sobreposta) — não dá para entrar" };
      if (pub.owner !== playerId)
        return { ok: false, error: "só dá para entrar no seu pub — domine ele primeiro" };
      const inside = insidePubUnits(st, pub.idx);
      const heading = st.units.filter(u => !u.dead && u.owner === playerId &&
        u.order && u.order.t === "pub" && u.order.pub === pub.idx &&
        !units.includes(u)).length;
      let free = PUB_CAPACITY - inside.length - heading;
      const already = units.filter(u => u.insidePub === pub.idx);
      const candidates = units.filter(u => u.insidePub !== pub.idx);
      if (free <= 0 && !already.length)
        return { ok: false, error: "pub cheio (" + inside.length + "/" +
          PUB_CAPACITY + " — capacidade é palpite declarado)" };
      exitsForOrder();
      let accepted = 0;
      units.forEach((u, k) => {
        if (u.insidePub === pub.idx) { u.order = null; u.state = "inside"; return; }
        if (free <= 0) return; // excedente fica fora, sem ordem nova
        free--; accepted++;
        u.turret = null;
        u.order = { t: "pub", pub: pub.idx, slot: k, run: !!cmd.run };
        u.path = []; u.repath = 0;
      });
      return { ok: true, accepted, rejected: candidates.length - accepted,
               capacity: PUB_CAPACITY, inside: inside.length };
    }
    if (cmd.t === "capture") {
      const pub = st.pubs[cmd.pub];
      if (!pub) return { ok: false, error: "pub inválido" };
      if (!pub.access)
        return { ok: false, error: "pub sem acesso (fachada sobreposta) — não dá para dominar" };
      exitsForOrder();
      units.forEach((u, k) => {
        const ang = k * 2.4, rad = k ? 12 + 8 * Math.sqrt(k) : 0;
        let tx = pub.x + Math.cos(ang) * rad, ty = pub.y + 8 + Math.sin(ang) * rad * 0.55;
        if (!st.nav.walkableAt(tx, ty)) {
          const c = st.nav.snap(tx, ty);
          tx = c[0] * CW + CW / 2; ty = c[1] * CH + CH / 2;
        }
        u.turret = null;
        u.order = { t: "move", x: tx, y: ty, run: !!cmd.run };
        u.path = []; u.repath = 0;
      });
      return { ok: true };
    }
    return { ok: false, error: "comando desconhecido" };
  }

  /* ---------------- CPU simples (teste solo / desconexão) ---------------- */
  function cpuThink(st, player) {
    const allMine = st.units.filter(u => u.owner === player.id && !u.dead);
    // fase 1 (Diego): o bulch rival empurra o container verde em
    // direção à torcida do jogador, para atrapalhar
    if (st.story && st.map.id === "st1" && player.id === "p2" && st.pushes.length) {
      const bulch = allMine.find(u => u.kind === "bulch" && !isInside(u) &&
        (!u.order || u.order.t !== "push"));
      const mine = st.units.filter(u => u.owner === "p1" && !u.dead);
      if (bulch && mine.length) {
        const cx = mine.reduce((a, u) => a + u.x, 0) / mine.length;
        const cy = mine.reduce((a, u) => a + u.y, 0) / mine.length;
        applyCommand(st, player.id, { t: "push", units: [bulch.id],
          push: 0, x: cx, y: cy });
      }
    }
    // quem está dentro da loja saqueia até esgotar/sair sozinho: a CPU não
    // comanda essas unidades nem as conta para decidir (não fica presa).
    // Idem para quem está em torre/a caminho dela: defende sem ser puxado.
    // dentro da loja de armas: compra o nível 1 se der e sai na hora
    // (nunca fica presa lá dentro esperando dinheiro)
    for (const u of allMine.filter(x => x.insideWeapon !== null)) {
      const w = weaponOf(u.kind);
      if (w && u.weapon === 0 && player.cash >= w.price[0] + 100)
        applyCommand(st, player.id,
          { t: "buyWeapon", unit: u.id, shop: u.insideWeapon });
      applyCommand(st, player.id,
        { t: "leaveWeapon", units: [u.id], shop: u.insideWeapon });
    }
    if (st.config.mode === "drinkit") {
      // Drink It!: CPU fica dentro bebendo e paga rodada quando dá
      const pub = st.pubs.find(pb => pb.access && pb.owner === player.id &&
        allMine.some(u => u.insidePub === pb.idx && TYPES[u.kind].hardcore));
      if (pub && player.cash >= BEER_STEP && st.time >= (player.cpuBeerAt || 0)) {
        player.cpuBeerAt = st.time + 4; // ritmo da CPU: palpite
        applyCommand(st, player.id, { t: "giveBeer", pub: pub.idx,
          amount: Math.min(BEER_MAX, Math.floor(player.cash / BEER_STEP) * BEER_STEP) });
      }
    } else for (const u of allMine.filter(x => x.insidePub !== null))
      applyCommand(st, player.id,
        { t: "leavePub", units: [u.id], pub: u.insidePub });
    for (const u of allMine.filter(x => x.insideService !== null && x.insideService !== undefined))
      applyCommand(st, player.id, { t: "leaveService", units: [u.id], shop: u.insideService });
    const available = allMine.filter(u => !isInside(u));
    const turretUnits = available.filter(u => u.turret !== null ||
      (u.order && u.order.t === "turret"));
    const weaponUnits = available.filter(u => u.order && u.order.t === "weapon");
    const protectUnits = available.filter(u => u.order && u.order.protect &&
      (!u.order.until || st.time < u.order.until) &&
      unitById(st, u.order.target) && !unitById(st, u.order.target).dead);
    let mine = available.filter(u => (st.time > 240 || !turretUnits.includes(u)) &&
      !weaponUnits.includes(u) && !protectUnits.includes(u));
    // resgate: CPU com presos na van manda quem está livre quebrar a van
    const prisonVan = st.vans.find(v => !v.broken &&
      vanPrisoners(st, v.idx).some(u => u.owner === player.id));
    if (prisonVan && mine.length) {
      applyCommand(st, player.id, { t: "attackVan",
        units: mine.map(u => u.id), van: prisonVan.idx, run: true });
      return;
    }
    const enemies = st.units.filter(u => u.owner !== player.id && u.owner !== "police" && u.owner !== "innocent" &&
      !u.dead && !isInside(u));
    // recruta se tem pub e dinheiro
    const myPub = st.pubs.find(p => p.access && p.owner === player.id);
    if (st.time <= 240 && myPub && player.cash >= 250 && allMine.length < 12) {
      const kind = player.cash >= 400 ? "bulch" : player.cash >= 300 ? "biker" : "hool";
      applyCommand(st, player.id, { t: "recruit", pub: myPub.idx, kind });
    }
    if (!mine.length) {
      // só restam defensores: se ninguém está ao alcance, saem para lutar
      // (a CPU nunca fica presa em torre nem trava a partida).
      const enRoute = turretUnits.some(u => u.turret === null);
      const inRange = turretUnits.some(u => u.turret !== null &&
        enemies.some(e => dist2(u.x, u.y, e.x, e.y) <= TURRET_RANGE));
      if (!enRoute && !inRange && enemies.length) {
        const cx0 = turretUnits.reduce((a, u) => a + u.x, 0) / turretUnits.length;
        const cy0 = turretUnits.reduce((a, u) => a + u.y, 0) / turretUnits.length;
        const target = enemies.slice().sort((a, b) =>
          dist2(cx0, cy0, a.x, a.y) - dist2(cx0, cy0, b.x, b.y))[0];
        applyCommand(st, player.id, { t: "attack",
          units: turretUnits.map(u => u.id), target: target.id, run: true });
      }
      return;
    }
    // com pub dominado e pilha perto, deixa 2 defensores em torre
    if (myPub && !turretUnits.length && mine.length >= 5 && st.bricks.length) {
      const brick = st.bricks
        .filter(b => { const occ = turretOccupant(st, b.idx);
                       return !occ || occ === player.id; })
        .sort((a, b) => dist2(myPub.x, myPub.y, a.x, a.y) -
                        dist2(myPub.x, myPub.y, b.x, b.y))[0];
      if (brick && dist2(myPub.x, myPub.y, brick.x, brick.y) <= 300) {
        const defenders = mine.slice().sort((a, b) =>
          dist2(brick.x, brick.y, a.x, a.y) - dist2(brick.x, brick.y, b.x, b.y))
          .slice(0, 2);
        const r = applyCommand(st, player.id, { t: "turret",
          units: defenders.map(u => u.id), brick: brick.idx, run: false });
        if (r.ok) mine = mine.filter(u => !defenders.includes(u));
      }
    }
    if (!mine.length) return;
    const cx = mine.reduce((a, u) => a + u.x, 0) / mine.length;
    const cy = mine.reduce((a, u) => a + u.y, 0) / mine.length;
    if (st.config.mode === "holdcup" && st.cup) {
      const holder = st.cup.holder !== null ? unitById(st, st.cup.holder) : null;
      if (holder && holder.owner !== player.id && !holder.dead) {
        applyCommand(st, player.id, { t: "attack",
          units: mine.map(u => u.id), target: holder.id, run: true });
        return;
      }
      if (!holder) {
        applyCommand(st, player.id, { t: "move",
          units: mine.map(u => u.id), x: st.cup.x, y: st.cup.y, run: true });
        return;
      }
      // segurando a taça: os outros protegem atacando quem chega perto
    }
    if (st.config.mode === "drinkit" && myPub && mine.length) {
      const hardcore = mine.filter(u => TYPES[u.kind].hardcore);
      if (hardcore.length) {
        applyCommand(st, player.id, { t: "enterPub",
          units: hardcore.map(u => u.id), pub: myPub.idx, run: true });
        return;
      }
    }
    // todo mundo é inimigo de todo mundo (Diego): alvo entre TODAS as
    // outras torcidas, com sorteio entre os próximos — sem focar o humano
    let near = null, nd = 1e18;
    for (const e of enemies) {
      const d = dist2(cx, cy, e.x, e.y);
      if (d < nd) { nd = d; near = e; }
    }
    if (near) {
      const cand = enemies.filter(e => dist2(cx, cy, e.x, e.y) <= nd + 140);
      near = cand[Math.floor(st.rng() * cand.length)];
      nd = dist2(cx, cy, near.x, near.y);
    }
    const idle = mine.filter(u => !u.order || u.order.t === "move");
    if (near && (nd < 520 || st.time > 150)) { // tarde na partida: caça
      applyCommand(st, player.id, { t: "attack", units: mine.map(u => u.id), target: near.id, run: nd > 160 });
      return;
    }
    // com pub, dinheiro sobrando e loja de armas perto: manda 2 sem arma
    // comprar o nível 1 (os mais baratos) e voltar — sem esvaziar o caixa
    if (myPub && player.cash >= 500 && mine.length >= 5 && !weaponUnits.length &&
        st.weaponShops.length) {
      const shop = st.weaponShops.filter(w => w.access && !w.broken && !w.ownerAlert)
        .sort((a, b) => dist2(myPub.x, myPub.y, a.x, a.y) -
                        dist2(myPub.x, myPub.y, b.x, b.y))[0];
      const candidates = mine.filter(u => weaponOf(u.kind) && u.weapon === 0)
        .sort((a, b) => weaponOf(a.kind).price[0] - weaponOf(b.kind).price[0]);
      if (shop && candidates.length &&
          dist2(myPub.x, myPub.y, shop.x, shop.y) <= 950) {
        const buyers = candidates.slice(0, 2);
        const cost = buyers.reduce((a, u) => a + weaponOf(u.kind).price[0], 0);
        if (player.cash >= cost + 300) {
          const r = applyCommand(st, player.id, { t: "enterWeapon",
            units: buyers.map(u => u.id), shop: shop.idx, run: true });
          if (r.ok) {
            mine = mine.filter(u => !buyers.includes(u));
            if (!mine.length) return;
          }
        }
      }
    }
    // sem dinheiro e com loja livre por perto: quebra, entra e saqueia
    if (st.time <= 240 && player.cash < 150) {
      // CPU saqueia loja comercial quando pobre; prédio genérico
      // (casa/prédio) ela não quebra sem necessidade (regra nossa)
      const shops = st.shops.filter(sh => sh.kind === "shop" &&
          sh.access && sh.loot > 0 && dist2(cx, cy, sh.x, sh.y) < 520 &&
          (!sh.occupant || sh.occupant === player.id))
        .sort((a, b) => (b.loot - a.loot) ||
          dist2(cx, cy, a.x, a.y) - dist2(cx, cy, b.x, b.y));
      const alreadyLooting = mine.some(u => u.order && u.order.t === "loot");
      if (shops.length && dist2(cx, cy, shops[0].x, shops[0].y) < 520 && !alreadyLooting) {
        applyCommand(st, player.id,
          { t: "loot", units: mine.map(u => u.id), shop: shops[0].idx, run: true });
        return;
      }
      if (alreadyLooting) return;
    }
    // senão: pub mais próximo que não é seu (capturar/renda), com o grupo junto
    const pubs = st.pubs.filter(p => p.access && p.owner !== player.id)
      .sort((a, b) => dist2(cx, cy, a.x, a.y) - dist2(cx, cy, b.x, b.y));
    if (pubs.length && idle.length) {
      // só reordena se ainda não está a caminho desse pub
      const dest = pubs[0];
      const going = mine.some(u => u.order && u.order.t === "move" &&
        dist2(u.order.x, u.order.y, dest.x, dest.y) < 90);
      if (!going || dist2(cx, cy, dest.x, dest.y) < PUB_RADIUS) {
        if (!going) applyCommand(st, player.id, { t: "capture", units: mine.map(u => u.id), pub: dest.idx, run: true });
        return;
      }
      return;
    }
    if (near && idle.length) {
      // sem pub para capturar: briga aleatória com qualquer torcida
      const alvo = enemies[Math.floor(st.rng() * enemies.length)];
      applyCommand(st, player.id, { t: "attack", units: mine.map(u => u.id), target: alvo.id, run: true });
    }
  }

  /* ---------------- passo da simulação ---------------- */
  function stepUnit(st, u, dt) {
    if (u.dead) { u.state = "dead"; return; }
    collectBricks(st, u); // perto de pilha/torre: enche a mão
    u.cool = Math.max(0, u.cool - dt);
    u.throwT = Math.max(0, (u.throwT || 0) - dt);
    u.holdT = Math.max(0, (u.holdT || 0) - dt);
    const t = TYPES[u.kind];
    if (u.down > 0) { // desmaiado: conta e levanta com cons 30 (palpite)
      u.down -= dt; u.state = "down"; u.path = []; u.run = false;
      if (u.down <= 0) { u.down = 0; u.cons = DOWN_WAKE_CONS; u.state = "idle";
        st.events.push({ t: "wakeup", x: u.x, y: u.y, by: u.owner, kind: u.kind }); }
      return;
    }
    if ((u.cons ?? 100) < 100 && st.time - (u.lastHurtAt || -99) > CONS_REGEN_DELAY)
      u.cons = Math.min(100, u.cons + CONS_REGEN * dt);
    const exhausted = (u.stam ?? 100) <= 0;
    u.dopeT = Math.max(0, (u.dopeT || 0) - dt);
    if ((u.charmT || 0) > 0) { // flirt: apaixonado/distraído (palpite)
      u.charmT -= dt; u.state = "idle"; u.path = []; u.run = false; return;
    }
    const speed = t.spd * SPEED_PX * MOVE_SPEED_MULT *
      (u.run && !exhausted ? RUN_MULT : 1) * (u.dopeT > 0 ? DOPE_SPD_MULT : 1);

    if (!u.path.length && (!u.order || u.order.t === "chant"))
      u.stam = clamp((u.stam ?? 100) + STAM_REGEN * (t.stam || 1) * dt, 0, 100);
    // preso em canto diagonal bloqueado (formação/destino exato encostado
    // na fachada): sai para o centro andável mais próximo, sem teleporte
    if (!isInside(u) && u.turret === null && !st.nav.walkableAt(u.x, u.y)) {
      const c = st.nav.snap(u.x, u.y);
      const tx = c[0] * CW + CW / 2, ty = c[1] * CH + CH / 2;
      const dx = tx - u.x, dy = ty - u.y, d = Math.hypot(dx, dy);
      if (d > 0.5) {
        const sp = Math.min(speed * dt, d);
        u.x += dx / d * sp; u.y += dy / d * sp;
        u.state = "walk"; u.dir = dirOf(dx, dy); u.path = [];
        return;
      }
    }
    function followPath() {
      if (!u.path.length) return true;
      const [tx, ty] = u.path[0];
      const dx = tx - u.x, dy = ty - u.y, d = Math.hypot(dx, dy);
      const sp = speed * dt;
      u.state = "walk";
      // stamina (palpite): correr drena, andar regenera metade
      u.stam = clamp((u.stam ?? 100) + (u.run
        ? (exhausted ? 0 : -STAM_RUN_DRAIN / (t.stam || 1) * dt)
        : STAM_REGEN * (t.stam || 1) / 2 * dt), 0, 100);
      u.dir = dirOf(dx, dy);
      u.fr += sp / (u.run ? 7 : 5);
      if (d <= Math.max(sp, 2) && st.nav.walkableAt(tx, ty)) {
        u.x = tx; u.y = ty; u.path.shift(); return u.path.length === 0;
      }
      // colisão diagonal: desliza ao longo da face em vez de entrar
      // no polígono/canto cortado (destino final pode ser ponto exato
      // de inimigo/porta encostado na fachada). Perpendicular incluído:
      // encostado na quina, o deslize em X/Y pode não sair do bolso.
      const nx = u.x + dx / d * sp, ny = u.y + dy / d * sp;
      const px = -dy / d * sp, py = dx / d * sp;
      if (st.nav.walkableAt(nx, ny)) { u.x = nx; u.y = ny; }
      else if (Math.abs(nx - u.x) > 0.01 && st.nav.walkableAt(nx, u.y)) u.x = nx;
      else if (Math.abs(ny - u.y) > 0.01 && st.nav.walkableAt(u.x, ny)) u.y = ny;
      else if (st.nav.walkableAt(u.x + px, u.y + py)) { u.x += px; u.y += py; }
      else if (st.nav.walkableAt(u.x - px, u.y - py)) { u.x -= px; u.y -= py; }
      else if (d < 26 && u.path.length === 1) { u.path.shift(); }
      else { u.path = []; u.repath = 0.7; }
      return false;
    }
    function goTo(x, y, run) {
      u.run = !!run;
      u.repath -= dt;
      // destino exato em canto diagonal bloqueado (inimigo/porta encostado
      // na fachada): chegar no centro andável mais próximo já é chegar —
      // sem isso a unidade replaneja para sempre a poucos px do alvo
      if (!st.nav.walkableAt(x, y)) {
        const c = st.nav.snap(x, y);
        if (dist2(u.x, u.y, c[0] * CW + CW / 2, c[1] * CH + CH / 2) <= 16) {
          u.path = []; u.state = "idle"; return true;
        }
      }
      if (!u.path.length && dist2(u.x, u.y, x, y) > 14) {
        if (u.repath <= 0) {
          u.path = st.nav.findPath(u.x, u.y, x, y);
          u.repath = 0.7;
          if (!u.path.length) {
            // destino inalcançável (ex.: dentro de prédio/rio): para
            // onde está, perto do obstáculo, sem tremer tentando passar
            u.state = "idle";
            return true;
          }
        }
      }
      if (u.path.length) return followPath();
      u.state = "idle";
      return dist2(u.x, u.y, x, y) <= 16;
    }
    function hit(target) {
      if (isInside(target)) return; // dentro de estabelecimento não é alvo
      u.state = "fight";
      u.dir = dirOf(target.x - u.x, target.y - u.y);
      u.fr += dt * 9;
      if (u.cool <= 0) {
        u.cool = ATK_COOL * (exhausted ? 1.5 : 1); // exausto: palpite
        u.stam = clamp((u.stam ?? 100) - STAM_HIT_COST / (t.stam || 1), 0, 100);
        // arma corpo a corpo comprada troca o ataque base pelo dano de
        // saúde da arma no nível (faca/cassetete/corrente/clava)
        const w = weaponOf(u.kind);
        // corrente do biker consome munição (6, pedido de Diego); as
        // outras armas corpo a corpo são infinitas
        const usaArma = w && !w.ranged && u.weapon >= 1 &&
          (!w.ammoMax || u.ammo > 0);
        if (usaArma && w.ammoMax) u.ammo -= 1;
        const base = (usaArma ? w.dmg[u.weapon - 1] : t.atk) * (u.dopeT > 0 ? DOPE_DMG_MULT : 1);
        const dmg = base * (1 - TYPES[target.kind].def / 100);
        const consBase = usaArma ? (w.cons ? w.cons[u.weapon - 1] : 0) : t.cons;
        damageUnit(st, u.owner, u.kind, target, dmg, "hit", u.id,
          consBase * (1 - TYPES[target.kind].def / 100));
      }
    }
    /* Tiro de pistola / arremesso explosivo: consome munição, projétil
       visível, dano de saúde da arma com defesa. Sem munição, o chamador
       volta ao corpo a corpo base. */
    function fireRanged(target) {
      const w = rangedWeapon(u);
      if (!w || u.cool > 0) return false;
      u.state = "fight";
      u.dir = dirOf(target.x - u.x, target.y - u.y);
      u.fr += 1; u.throwT = 0.35;
      u.ammo -= 1;
      if (w.ranged === "gun") {
        u.cool = GUN_COOL;
        const d = Math.hypot(target.x - u.x, target.y - u.y);
        st.projectiles.push({
          id: st.nextProjectileId++, type: "bullet", owner: u.owner,
          kind: u.kind, from: u.id, target: target.id,
          sx: u.x, sy: u.y - 34, x: u.x, y: u.y - 34, h: 0,
          tx: target.x, ty: target.y - 26, t: 0,
          dur: Math.max(0.08, d / 900), dmg: w.dmg[u.weapon - 1], cons: w.cons ? w.cons[u.weapon - 1] : 0, radius: 0,
        });
        st.events.push({ t: "gunShot", x: u.x, y: u.y, by: u.owner,
          kind: u.kind, unit: u.id, target: target.id, ammo: u.ammo,
          victim: target.owner, victimKind: target.kind });
      } else {
        u.cool = EXP_COOL;
        st.projectiles.push({
          id: st.nextProjectileId++, type: "explosive", owner: u.owner,
          kind: u.kind, from: u.id, target: target.id,
          sx: u.x, sy: u.y - 34, x: u.x, y: u.y - 34, h: 0,
          tx: target.x, ty: target.y, t: 0, dur: 0.7,
          dmg: w.dmg[u.weapon - 1], cons: w.cons ? w.cons[u.weapon - 1] : 0, radius: EXP_RADIUS_PX[u.weapon - 1],
        });
        st.events.push({ t: "explosiveThrow", x: u.x, y: u.y, by: u.owner,
          kind: u.kind, unit: u.id, target: target.id, ammo: u.ammo,
          victim: target.owner, victimKind: target.kind });
      }
      return true;
    }
    /* Ataca o alvo do jeito certo: à distância se tiver arma/munição e
       alcance+visão; senão aproxima e bate corpo a corpo. */
    function engage(target, run) {
      const d = dist2(u.x, u.y, target.x, target.y);
      // pedra na mão (Diego): apedreja o inimigo à distância e consome a
      // pedra; sem pedra (ou colado no alvo) volta ao corpo a corpo
      if (!rangedWeapon(u) && (u.bricks || 0) > 0 && d > ATK_RANGE &&
          d <= TURRET_RANGE && st.nav.sight(u.x, u.y, target.x, target.y)) {
        u.path = []; u.run = false; u.state = "fight";
        u.dir = dirOf(target.x - u.x, target.y - u.y);
        if (u.cool <= 0) {
          u.bricks -= 1;
          u.cool = TURRET_COOL; u.throwT = 0.35; u.fr += 1;
          st.projectiles.push({
            id: st.nextProjectileId++, type: "brick", owner: u.owner,
            kind: u.kind, from: u.id, target: target.id,
            sx: u.x, sy: u.y - 34, x: u.x, y: u.y - 34, h: 0,
            tx: target.x, ty: target.y - 26, t: 0, dur: TURRET_FLIGHT,
            dmg: TURRET_DMG, cons: 40 * TURRET_DMG / 18, radius: 0,
          });
          st.events.push({ t: "brickThrow", x: u.x, y: u.y, by: u.owner,
            kind: u.kind, unit: u.id, target: target.id, bricks: u.bricks,
            victim: target.owner, victimKind: target.kind });
        }
        return;
      }
      if (rangedWeapon(u) && d <= WEAPON_RANGE &&
          st.nav.sight(u.x, u.y, target.x, target.y)) {
        u.path = []; u.run = false;
        if (!fireRanged(target)) {
          u.state = "fight";
          u.dir = dirOf(target.x - u.x, target.y - u.y);
        }
        return;
      }
      // alvo encostado em canto diagonal bloqueado: alcance ganha a
      // folga do canto, senão o atacante para a poucos px sem bater
      if (d <= ATK_RANGE || (d <= ATK_RANGE + 16 &&
          !st.nav.walkableAt(target.x, target.y))) { u.path = []; hit(target); }
      else goTo(target.x, target.y, run);
    }

    if (u.owner === "innocent") {
      // passeia, compra (enche caixa) e foge de briga perto
      if (!u.inn) u.inn = { phase: "walk", t: 0, tx: null, ty: null, shop: null };
      if (!st.nav.walkableAt(u.x, u.y)) { const c = st.nav.snap(u.x, u.y); u.x = c[0] * CW + CW / 2; u.y = c[1] * CH + CH / 2; u.path = []; }
      const inn = u.inn;
      const threat = st.units.find(e => e.owner !== "innocent" && e.owner !== "police" &&
        !e.dead && !isInside(e) && e.state === "fight" &&
        dist2(u.x, u.y, e.x, e.y) <= INNOCENT_FLEE_R);
      if (threat) {
        inn.phase = "flee"; inn.t = 2.5;
        inn.tx = u.x + (u.x - threat.x); inn.ty = u.y + (u.y - threat.y) / 2;
        u.path = [];
      }
      if (inn.phase === "flee") {
        inn.t -= dt;
        if (inn.tx !== null) goTo(inn.tx, inn.ty, true);
        if (inn.t <= 0) { inn.phase = "walk"; inn.shop = null; u.path = []; }
        return;
      }
      if (inn.phase === "buy") {
        u.state = "idle"; u.path = []; inn.t -= dt;
        if (inn.t <= 0) { inn.phase = "walk"; inn.shop = null; }
        return;
      }
      if (!inn.shop) {
        const spots = [...st.shops.filter(x => x.access && x.state === "intact"),
          ...st.weaponShops.filter(x => x.access && x.state === "intact"),
          ...st.pubs.filter(x => x.access)]
          .sort((a, b) => dist2(u.x, u.y, a.x, a.y) - dist2(u.x, u.y, b.x, b.y))
          .slice(0, 8);
        if (!spots.length) { u.state = "idle"; return; }
        inn.shop = spots[Math.floor(st.rng() * spots.length)];
        u.path = [];
      }
      const shop = inn.shop;
      if (shop.state && shop.state !== "intact") { inn.shop = null; u.path = []; return; }
      if (dist2(u.x, u.y, shop.x, shop.y) > 40) { goTo(shop.x, shop.y + 6, false); return; }
      // compra €10–55 (decifrado); especial só 1/4 ao caixa
      const amount = BUY_MIN + Math.floor(st.rng() * (BUY_MAX - BUY_MIN + 1));
      const special = shop.isWeapon || shop.kind === "dope" || shop.kind === "sex" ||
        shop.supporterBeer !== undefined;
      const gain = special ? amount * SPECIAL_SHARE : amount;
      shop.money = (shop.money || 0) + gain;
      if (shop.loot !== undefined) { shop.loot = shop.money; shop.totalLoot = Math.max(shop.totalLoot || 1, shop.loot); }
      st.events.push({ t: "buy", x: shop.x, y: shop.y, by: "innocent",
        kind: "innocent", amount, gain: Math.round(gain * 100) / 100, unit: u.id });
      inn.phase = "buy"; inn.t = 6 + st.rng() * 8; // ritmo de compra: palpite
      return;
    }
    if (u.insideCar !== null && u.insideCar !== undefined) {
      const car = st.cars[u.insideCar];
      u.state = "inside"; u.path = [];
      if (car) { u.x = car.x; u.y = car.y; }
      return;
    }
    if (u.insideVan !== null && u.insideVan !== undefined) {
      const van = st.vans[u.insideVan];
      u.state = "arrested"; u.path = []; u.run = false;
      if (van) { u.x = van.x; u.y = van.y; }
      return;
    }
    if (u.order && u.order.t === "attackVan") {
      const van = st.vans[u.order.van];
      if (!van || van.broken) { u.order = null; u.state = "idle"; return; }
      if (dist2(u.x, u.y, van.x, van.y) > 52) {
        const arrived = goTo(van.x, van.y + 14, u.order.run);
        // van encostada em grade/canto diagonal: chegou no centro
        // andável mais próximo e está perto — bate daí mesmo
        if (!arrived || dist2(u.x, u.y, van.x, van.y) > 140) return;
      }
      u.path = []; u.run = false; u.state = "fight";
      u.dir = dirOf(van.x - u.x, van.y - u.y); u.fr += dt * 9;
      if (u.cool <= 0) {
        u.cool = ATK_COOL;
        u.stam = clamp((u.stam ?? 100) - STAM_HIT_COST / (t.stam || 1), 0, 100);
        damageVan(st, u.owner, u.kind, van, SHOP_HIT);
        if (van.broken) { u.order = null; u.state = "idle"; }
      }
      return;
    }
    if (u.order && u.order.t === "enterCar") {
      const car = st.cars[u.order.car];
      if (!car || car.hp <= 0) { u.order = null; u.state = "idle"; return; }
      if (dist2(u.x, u.y, car.x, car.y) <= 46) {
        const inside = st.units.filter(x => x.insideCar === car.idx && !x.dead);
        if (inside.length < CAR_CAPACITY &&
            (!inside.length || inside[0].owner === u.owner)) {
          u.insideCar = car.idx; u.order = null; u.state = "inside";
          u.x = car.x; u.y = car.y;
          st.events.push({ t: "enterCar", x: car.x, y: car.y, by: u.owner,
            kind: u.kind, car: car.idx, unit: u.id });
        } else { u.order = null; u.state = "idle"; }
        return;
      }
      goTo(car.x, car.y, true);
      return;
    }
    if (u.order && u.order.t === "push") {
      const box = st.pushes[u.order.push];
      if (!box) { u.order = null; u.state = "idle"; return; }
      const tx = u.order.x, ty = u.order.y;
      if (dist2(box.x, box.y, tx, ty) <= 30) {
        u.order = null; u.state = "idle";
        st.events.push({ t: "pushDone", x: box.x, y: box.y, by: u.owner,
          kind: u.kind, push: box.idx });
        return;
      }
      // bulch fica atrás do container, do lado oposto ao destino
      const dx = tx - box.x, dy = (ty - box.y) * 2, d = Math.hypot(dx, dy) || 1;
      const behindX = box.x - dx / d * 34, behindY = box.y - dy / d * 17;
      if (dist2(u.x, u.y, behindX, behindY) > 26) { goTo(behindX, behindY, false); return; }
      u.state = "fight"; u.dir = dirOf(dx, dy); u.fr += dt * 6;
      const stepPx = PUSH_SPEED * dt;
      const nx = box.x + dx / d * stepPx, ny = box.y + dy / d * stepPx / 2;
      // a célula do container é bloqueada na máscara original (ocupante),
      // então empurrar não pode exigir célula andável — só limites do mapa
      if (nx > 20 && ny > 10 && nx < st.map.map_px[0] - 20 &&
          ny < st.map.map_px[1] - 10) {
        box.x = nx; box.y = ny;
        u.x = box.x - dx / d * 34; u.y = box.y - dy / d * 17;
      } else { u.order = null; u.state = "idle"; }
      return;
    }
    if (u.insideShop !== null) {
      const shop = st.shops[u.insideShop];
      u.state = "inside";
      u.path = [];
      if (!shop || shop.loot <= 0) {
        if (shop) exitAllFromShop(st, shop);
        else { u.insideShop = null; u.order = null; u.state = "idle"; }
        return;
      }
      u.lootT += dt;
      if (u.lootT >= (u.lootNeed || 3)) {
        // saque INTEGRAL (tempo dentro proporcional ao caixa: palpite) do caixa dinâmico (decifrado), de uma vez
        const player = playerById(st, u.owner);
        const take = Math.floor(shop.loot);
        shop.loot = 0; shop.money = 0; shop.state = "trashed"; shop.repairT = REPAIR_S;
        if (player) player.cash += take;
        st.events.push({ t: "loot", x: shop.x, y: shop.y, by: u.owner,
          kind: u.kind, shop: shop.idx, amount: take, inside: insideUnits(st, shop.idx).length });
        addScore(st, u.owner, shop.kind === "shop" ? SCORE.shop : (shop.kind === "dope" || shop.kind === "sex") ? SCORE.special : SCORE.home);
        st.events.push({ t: "lootDone", x: shop.x, y: shop.y, by: u.owner, shop: shop.idx });
        exitAllFromShop(st, shop);
      }
      return;
    }

    if (u.insideLootWeapon !== null) {
      const shop = st.weaponShops[u.insideLootWeapon];
      u.state = "inside"; u.path = [];
      if (!shop || shop.loot <= 0) {
        if (shop) exitAllFromLootWeapon(st, shop);
        else { u.insideLootWeapon = null; u.order = null; u.state = "idle"; }
        return;
      }
      u.lootT += dt;
      if (u.lootT >= (u.lootNeed || 3)) {
        const player = playerById(st, u.owner);
        const take = Math.floor(shop.loot);
        shop.loot = 0; shop.money = 0; shop.state = "trashed"; shop.repairT = REPAIR_S;
        if (player) player.cash += take;
        st.events.push({ t: "loot", x: shop.x, y: shop.y, by: u.owner,
          kind: u.kind, shop: shop.idx, weapon: true, amount: take,
          inside: insideLootWeaponUnits(st, shop.idx).length });
        addScore(st, u.owner, SCORE.special);
        st.events.push({ t: "lootDone", x: shop.x, y: shop.y, by: u.owner,
          shop: shop.idx, weapon: true });
        exitAllFromLootWeapon(st, shop);
      }
      return;
    }
    if (u.insideWeapon !== null) {
      u.state = "inside";
      u.path = [];
      return;
    }
    if (u.insidePub !== null && u.lootingPub) {
      const pub = st.pubs[u.insidePub];
      u.state = "inside"; u.path = [];
      if (!pub || (pub.money || 0) <= 0) {
        if (pub) { pub.occupant = null; }
        exitPub(st, u); u.order = null; u.state = "idle";
        return;
      }
      u.lootT += dt;
      if (u.lootT >= (u.lootNeed || 3)) {
        const player = playerById(st, u.owner);
        const take = Math.floor(pub.money || 0);
        pub.money = 0; pub.loot = 0; pub.state = "trashed";
        pub.repairT = REPAIR_S; pub.owner = null; pub.cap = 0; pub.capBy = null;
        if (player) player.cash += take;
        st.events.push({ t: "loot", x: pub.x, y: pub.y, by: u.owner,
          kind: u.kind, shop: pub.idx, pub: true, amount: take,
          inside: insidePubUnits(st, pub.idx).length });
        addScore(st, u.owner, SCORE.special);
        st.events.push({ t: "lootDone", x: pub.x, y: pub.y, by: u.owner,
          shop: pub.idx, pub: true });
        pub.occupant = null;
        insidePubUnits(st, pub.idx).forEach((w, i) => {
          exitPub(st, w, i); w.order = null; w.state = "idle";
        });
      }
      return;
    }
    if (u.insidePub !== null) {
      u.state = "inside";
      u.path = [];
      return;
    }
    if (u.insideService !== null && u.insideService !== undefined) {
      u.state = "inside"; u.path = []; return;
    }

    // a caminho da pilha: ao chegar ao slot, entra em posição de torre
    if (u.order && u.order.t === "turret") {
      const o = u.order;
      if (goTo(o.x, o.y, o.run) && dist2(u.x, u.y, o.x, o.y) <= 28) {
        u.turret = o.brick;
        u.order = { t: "turretHold", brick: o.brick, target: null };
        u.path = []; u.state = "turret"; u.run = false;
        st.events.push({ t: "turretEnter", x: u.x, y: u.y, by: u.owner,
          kind: u.kind, brick: o.brick, unit: u.id });
      }
      return;
    }
    // em torre: NÃO se move nem persegue; arremessa no rival mais próximo
    // dentro do alcance. Polícia só é alvo por ordem manual explícita.
    if (u.turret !== null) {
      u.state = "turret"; u.path = []; u.run = false;
      if (u.order && u.order.t !== "turretHold" && u.order.t !== "turret") {
        u.turret = null; // ordem nova (atacar/mover) sai da torre
      } else {
      if (!u.order || u.order.t !== "turretHold")
        u.order = { t: "turretHold", brick: u.turret, target: null };
      const reach = Math.max(TURRET_RANGE,
        rangedWeapon(u) ? WEAPON_RANGE : 0);
      let target = u.order.target ? unitById(st, u.order.target) : null;
      if (target && (target.dead || target.owner === u.owner ||
                     isInside(target))) {
        target = null; u.order.target = null;
      }
      if (!target || dist2(u.x, u.y, target.x, target.y) > reach ||
          !st.nav.sight(u.x, u.y, target.x, target.y)) {
        // foco manual fora do alcance/atrás de prédio espera; automático
        // pega o rival mais perto com linha de visão (não arremessa
        // através de prédio/muro)
        let best = null, bd = reach;
        for (const e of st.units) {
          if (e.owner === u.owner || e.owner === "police" ||
              e.owner === "shopowner" || e.owner === "innocent" || e.dead ||
              isInside(e)) continue;
          const d = dist2(u.x, u.y, e.x, e.y);
          if (d <= bd && st.nav.sight(u.x, u.y, e.x, e.y)) { bd = d; best = e; }
        }
        if (best) target = best;
        else target = null; // focado ainda longe/oculto: espera sem sair da torre
      }
      if (target) {
        u.dir = dirOf(target.x - u.x, target.y - u.y);
        // com pistola/explosivos e munição, a torre usa a arma; sem
        // munição volta ao tijolo da pilha
        if (rangedWeapon(u) &&
            dist2(u.x, u.y, target.x, target.y) <= WEAPON_RANGE) {
          fireRanged(target);
        } else if (u.cool <= 0 && (u.bricks || 0) > 0 &&
                   dist2(u.x, u.y, target.x, target.y) <= TURRET_RANGE) {
          u.bricks -= 1; // consome; a pilha da torre repõe no próximo passo
          u.cool = TURRET_COOL;
          u.throwT = 0.35; u.fr += 1;
          st.projectiles.push({
            id: st.nextProjectileId++, type: "brick", owner: u.owner,
            kind: u.kind, from: u.id, target: target.id,
            sx: u.x, sy: u.y - 34, x: u.x, y: u.y - 34, h: 0,
            tx: target.x, ty: target.y - 26, t: 0, dur: TURRET_FLIGHT,
            dmg: TURRET_DMG, cons: 40 * TURRET_DMG / 18, radius: 0,
          });
          st.events.push({ t: "brickThrow", x: u.x, y: u.y, by: u.owner,
            kind: u.kind, brick: u.turret, unit: u.id, target: target.id,
            victim: target.owner, victimKind: target.kind });
        }
      }
      return;
      }
    }

    if (u.owner === "shopowner") {
      const shop = u.serviceShop ? st.shops[u.shopIdx] : st.weaponShops[u.shopIdx];
      let target = null, bd = WEAPON_RANGE;
      const aggressor = u.lastAttackerId ? unitById(st, u.lastAttackerId) : null;
      if (aggressor && !aggressor.dead && !isInside(aggressor) &&
          dist2(u.x, u.y, aggressor.x, aggressor.y) <= WEAPON_RANGE &&
          st.nav.sight(u.x, u.y, aggressor.x, aggressor.y))
        { target = aggressor; bd = -1; }
      for (const e of st.units) {
        if (e.owner === "shopowner" || e.owner === "police" || e.owner === "innocent" || e.dead ||
            isInside(e)) continue;
        const attacking = e.order && shop &&
          (e.order.t === "loot" || e.order.t === "thrash" ||
           e.order.t === "brickShop" || e.order.t === "breakIn") &&
          e.order.shop === shop.idx && (!!e.order.weapon === !!shop.isWeapon);
        const nearShop = shop && dist2(e.x, e.y, shop.x, shop.y) <= 170;
        if (!attacking && !nearShop) continue;
        const d = dist2(u.x, u.y, e.x, e.y);
        if (d <= bd && st.nav.sight(u.x, u.y, e.x, e.y)) { bd = d; target = e; }
      }
      if (target) {
        u.path = []; u.run = false; u.state = "fight";
        u.dir = dirOf(target.x - u.x, target.y - u.y);
        if (u.cool <= 0) {
          u.cool = OWNER_COOL; u.throwT = 0.35; u.fr += 1;
          const d = Math.hypot(target.x - u.x, target.y - u.y);
          st.projectiles.push({
            id: st.nextProjectileId++, type: "bullet", owner: u.owner,
            kind: u.kind, from: u.id, target: target.id,
            sx: u.x, sy: u.y - 34, x: u.x, y: u.y - 34, h: 0,
            tx: target.x, ty: target.y - 26, t: 0,
            dur: Math.max(0.08, d / 900), dmg: OWNER_SHOT_DMG, radius: 0,
          });
          st.events.push({ t: "gunShot", x: u.x, y: u.y, by: u.owner,
            kind: u.kind, unit: u.id, target: target.id,
            victim: target.owner, victimKind: target.kind, owner: true });
        }
      } else if (dist2(u.x, u.y, u.home[0], u.home[1]) > 30)
        goTo(u.home[0], u.home[1], false);
      else u.state = "idle";
      return;
    }
    if (u.owner === "police") {
      // polícia prende desmaiado perto: vai até ele e leva para a van
      let downed = null, dd = 340;
      for (const e of st.units) {
        if (e.owner === "police" || e.owner === "shopowner" || e.owner === "innocent" || e.dead ||
            isInside(e) || !(e.down > 0)) continue;
        const d = dist2(u.x, u.y, e.x, e.y);
        if (d < dd) { dd = d; downed = e; }
      }
      if (downed) {
        if (dist2(u.x, u.y, downed.x, downed.y) <= 36) {
          u.path = []; u.state = "fight";
          u.dir = dirOf(downed.x - u.x, downed.y - u.y);
          arrestUnit(st, downed, "police");
        } else goTo(downed.x, downed.y, true);
        return;
      }
      // polícia neutra: guarda o spawn, reage a briga perto ou a agressão
      let target = u.order && u.order.t === "attack" ? unitById(st, u.order.target) : null;
      if (target && target.dead) { target = null; u.order = null; }
      if (!target) {
        let best = null, bd = 300;
        for (const e of st.units) {
          if (e.owner === "police" || e.owner === "shopowner" || e.owner === "innocent" || e.dead || isInside(e)) continue;
          const fighting = e.state === "fight" ||
            (e.order && e.order.t === "attack") ||
            (e.turret !== null && e.throwT > 0);
          const d = dist2(u.x, u.y, e.x, e.y);
          if (fighting && d < bd && st.nav.sight(u.x, u.y, e.x, e.y)) { bd = d; best = e; }
        }
        if (best) { u.order = { t: "attack", target: best.id, run: true }; target = best; }
      }
      if (target) {
        const td = dist2(u.x, u.y, target.x, target.y);
        // riot squad: granada de gás lacrimogêneo à distância (manual)
        if (u.kind === "riot" && td > 60 && td <= GAS_RANGE &&
            st.nav.sight(u.x, u.y, target.x, target.y)) {
          u.path = []; u.run = false; u.state = "fight";
          u.dir = dirOf(target.x - u.x, target.y - u.y);
          if (u.cool <= 0) {
            u.cool = GAS_COOL; u.throwT = 0.35; u.fr += 1;
            st.projectiles.push({
              id: st.nextProjectileId++, type: "teargas", owner: u.owner,
              kind: u.kind, from: u.id, target: target.id,
              sx: u.x, sy: u.y - 34, x: u.x, y: u.y - 34, h: 0,
              tx: target.x, ty: target.y, t: 0, dur: 0.7,
              dmg: 0, cons: GAS_BURST_CONS, radius: GAS_RADIUS,
            });
            st.events.push({ t: "teargasThrow", x: u.x, y: u.y, by: u.owner,
              kind: u.kind, unit: u.id, target: target.id,
              victim: target.owner, victimKind: target.kind });
          }
        }
        else if (td <= ATK_RANGE) { u.path = []; hit(target); }
        else goTo(target.x, target.y, true);
      } else if (dist2(u.x, u.y, u.home[0], u.home[1]) > 36) goTo(u.home[0], u.home[1], false);
      else u.state = "idle";
      return;
    }

    const o = u.order;
    if (o && o.t === "chant") {
      u.state = "chant"; u.run = false; u.path = [];
      u.fr += dt * 6; // ritmo da animação C — palpite
      return;
    }
    if (!o) {
      if (u.holdT > 0) { u.state = "idle"; return; }
      // reação automática: inimigo perto (ou no alcance da arma) e
      // unidade parada; sem linha de visão não reage sozinho
      let best = null, bd = rangedWeapon(u) ? WEAPON_RANGE : AGGRO_RANGE;
      for (const e of st.units) {
        if (e.owner === u.owner || e.owner === "innocent" || e.dead || isInside(e)) continue;
        const d = dist2(u.x, u.y, e.x, e.y);
        if (d < bd && st.nav.sight(u.x, u.y, e.x, e.y)) { bd = d; best = e; }
      }
      if (best) engage(best, false);
      else u.state = "idle";
      return;
    }
    if (o.t === "move") {
      if (goTo(o.x, o.y, o.run)) { u.order = null; u.state = "idle"; }
    } else if (o.t === "attack") {
      const target = unitById(st, o.target);
      if (!target || target.dead || isInside(target)) {
        u.order = null; u.state = "idle"; return;
      }
      engage(target, o.run);
    } else if (o.t === "brickShop") {
      const shop = o.pub ? st.pubs[o.shop]
        : o.weapon ? st.weaponShops[o.shop] : st.shops[o.shop];
      if (o.pub && shop) shop.loot = Math.floor(shop.money || 0);
      if (!shop || !shop.access || shop.broken || shop.loot <= 0 ||
          (u.bricks || 0) <= 0) {
        u.order = null; u.state = "idle"; return; // sem pedra na mão: para
      }
      if (dist2(u.x, u.y, o.x, o.y) > 24) { goTo(o.x, o.y, o.run); return; }
      u.path = []; u.run = false;
      u.state = "fight";
      u.dir = dirOf(shop.ax - u.x, shop.ay - u.y);
      if (dist2(u.x, u.y, shop.x, shop.y) > TURRET_RANGE ||
          !st.nav.sight(u.x, u.y, shop.x, shop.y)) {
        u.state = "idle"; return; // sem alcance/visão a partir da pilha: espera
      }
      if (u.cool <= 0) {
        u.bricks -= 1; // cada arremesso consome 1 tijolo da mão
        u.cool = TURRET_COOL;
        u.throwT = 0.35; u.fr += 1;
        st.projectiles.push({
          id: st.nextProjectileId++, type: "brick", owner: u.owner,
          kind: u.kind, from: u.id, target: null, targetShop: shop.idx,
          targetWeapon: !!o.weapon, targetPub: !!o.pub,
          sx: u.x, sy: u.y - 34, x: u.x, y: u.y - 34, h: 0,
          tx: shop.x, ty: shop.y - 26, t: 0, dur: TURRET_FLIGHT,
          dmg: BRICK_SHOP_DMG, radius: 0,
        });
        st.events.push({ t: "brickThrow", x: u.x, y: u.y, by: u.owner,
          kind: u.kind, unit: u.id, shop: shop.idx, bricks: u.bricks });
      }
    } else if (o.t === "service") {
      const shop = st.shops[o.shop];
      if (!shop || !shop.access || shop.broken || shop.ownerAlert) { u.order = null; u.state = "idle"; return; }
      let dx = shop.x + ((o.slot % 4) - 1.5) * 12, dy = shop.y + Math.floor(o.slot / 4) * 9;
      if (!st.nav.walkableAt(dx, dy)) { const c = st.nav.snap(dx, dy); dx = c[0] * CW + CW / 2; dy = c[1] * CH + CH / 2; }
      if (dist2(u.x, u.y, dx, dy) > 34 && dist2(u.x, u.y, shop.x, shop.y) > 42) {
        if (goTo(dx, dy, o.run) && dist2(u.x, u.y, shop.x, shop.y) > 64) { u.order = null; u.state = "idle"; }
        return;
      }
      u.insideService = shop.idx; u.state = "inside"; u.x = shop.x; u.y = shop.y; u.order = null; u.path = [];
      st.events.push({ t: "enterService", x: shop.x, y: shop.y, by: u.owner, kind: u.kind, shop: shop.idx, unit: u.id, inside: insideServiceUnits(st, shop.idx).length });
    } else if (o.t === "flirt") {
      const target = unitById(st, o.target);
      if (!target || target.dead || isInside(target)) { u.order = null; u.state = "idle"; return; }
      if (dist2(u.x, u.y, target.x, target.y) > FLIRT_RANGE) { goTo(target.x, target.y, o.run); return; }
      u.path = []; u.state = "chant"; u.dir = dirOf(target.x - u.x, target.y - u.y); u.fr += dt * 6;
      target.charmT = FLIRT_S; target.order = null; target.path = []; target.turret = null;
      st.events.push({ t: "flirt", x: target.x, y: target.y, by: u.owner, kind: "chick", unit: u.id, target: target.id, victim: target.owner, victimKind: target.kind });
      u.order = null;
    } else if (o.t === "loot" || o.t === "thrash" || o.t === "breakIn") {
      const shop = o.pub ? st.pubs[o.shop]
        : o.weapon ? st.weaponShops[o.shop] : st.shops[o.shop];
      if (o.pub && shop) shop.loot = Math.floor(shop.money || 0);
      if (!shop || !shop.access || shop.loot <= 0) { u.order = null; u.state = "idle"; return; }
      // slot à frente da porta, ajustado para célula andável (a formação
      // pode cair dentro da fachada/colisão)
      let dx = shop.x + ((o.slot % 4) - 1.5) * 12, dy = shop.y + Math.floor(o.slot / 4) * 9;
      if (!st.nav.walkableAt(dx, dy)) {
        const c = st.nav.snap(dx, dy);
        dx = c[0] * CW + CW / 2; dy = c[1] * CH + CH / 2;
      }
      if (dist2(u.x, u.y, dx, dy) > 34 && dist2(u.x, u.y, shop.x, shop.y) > 42) {
        goTo(dx, dy, o.run); return;
      }
      u.path = [];
      if (shop.broken || o.t === "breakIn") {
        if (o.t === "thrash") {
          // quebrou sem assaltar: não entra, saque fica para depois
          u.order = null; u.state = "idle"; return;
        }
        if (shop.occupant && shop.occupant !== u.owner) {
          // outro time dentro: espera fora, sem misturar (entra quando liberar)
          u.state = "idle";
          u.dir = dirOf(shop.ax - u.x, shop.ay - u.y);
          return;
        }
        // entra pela porta e desaparece do mapa saqueando lá dentro
        shop.occupant = u.owner;
        if (o.pub) { u.insidePub = shop.idx; u.lootingPub = true; }
        else if (o.weapon) u.insideLootWeapon = shop.idx;
        else u.insideShop = shop.idx;
        u.state = "inside";
        u.x = shop.x; u.y = shop.y;
        u.lootT = 0; u.lootNeed = Math.max(3, Math.min(30, shop.loot / 20));
        // manual (dicas): saquear a loja de armas dá upgrade grátis
        if (o.weapon && !shop.upgraded.has(u.id)) {
          shop.upgraded.add(u.id);
          const w = weaponOf(u.kind);
          if (w && u.weapon < 3) {
            u.weapon += 1;
            if (w.ranged) u.ammo = w.ammoMax;
            st.events.push({ t: "buyWeapon", x: shop.x, y: shop.y,
              by: u.owner, kind: u.kind, unit: u.id, level: u.weapon,
              weapon: w.name, dmg: w.dmg[u.weapon - 1], price: 0,
              shop: shop.idx, free: true });
          }
        }
        st.events.push({ t: "enterShop", x: shop.x, y: shop.y, by: u.owner,
          kind: u.kind, shop: shop.idx, weapon: !!o.weapon, pub: !!o.pub, unit: u.id,
          inside: o.pub ? insidePubUnits(st, shop.idx).length
            : o.weapon ? insideLootWeaponUnits(st, shop.idx).length
                           : insideUnits(st, shop.idx).length });
        return;
      }
      u.state = "fight"; u.dir = dirOf(shop.ax - u.x, shop.ay - u.y); u.fr += dt * 9;
      if (u.cool <= 0) {
        u.cool = ATK_COOL;
        damageShop(st, u.owner, u.kind, shop, SHOP_HIT);
        if (shop.broken && o.t === "thrash") {
          u.order = null; u.state = "idle";
        }
      }
    } else if (o.t === "pub") {
      const pub = st.pubs[o.pub];
      if (!pub || !pub.access || pub.owner !== u.owner) {
        u.order = null; u.state = "idle"; return;
      }
      let dx = pub.x + ((o.slot % 4) - 1.5) * 12,
          dy = pub.y + Math.floor(o.slot / 4) * 9;
      if (!st.nav.walkableAt(dx, dy)) {
        const c = st.nav.snap(dx, dy);
        dx = c[0] * CW + CW / 2; dy = c[1] * CH + CH / 2;
      }
      if (dist2(u.x, u.y, dx, dy) > 34 && dist2(u.x, u.y, pub.x, pub.y) > 42) {
        if (goTo(dx, dy, o.run) && dist2(u.x, u.y, pub.x, pub.y) > 64) {
          u.order = null; u.state = "idle";
        }
        return;
      }
      if (insidePubUnits(st, pub.idx).length >= PUB_CAPACITY) {
        u.order = null; u.state = "idle"; return; // encheu no caminho
      }
      u.insidePub = pub.idx;
      u.state = "inside";
      u.x = pub.x; u.y = pub.y;
      u.order = null; u.path = [];
      st.events.push({ t: "enterPub", x: pub.x, y: pub.y, by: u.owner,
        kind: u.kind, pub: pub.idx, unit: u.id,
        inside: insidePubUnits(st, pub.idx).length });
    } else if (o.t === "weapon") {
      const shop = st.weaponShops[o.shop];
      if (!shop || !shop.access) { u.order = null; u.state = "idle"; return; }
      let dx = shop.x + ((o.slot % 4) - 1.5) * 12,
          dy = shop.y + Math.floor(o.slot / 4) * 9;
      if (!st.nav.walkableAt(dx, dy)) {
        const c = st.nav.snap(dx, dy);
        dx = c[0] * CW + CW / 2; dy = c[1] * CH + CH / 2;
      }
      if (dist2(u.x, u.y, dx, dy) > 34 && dist2(u.x, u.y, shop.x, shop.y) > 42) {
        if (goTo(dx, dy, o.run) && dist2(u.x, u.y, shop.x, shop.y) > 64) {
          u.order = null; u.state = "idle"; // porta inalcançável: desiste
        }
        return;
      }
      // entra pela porta e desaparece dentro comprando (serviço neutro)
      u.insideWeapon = shop.idx;
      u.state = "inside";
      u.x = shop.x; u.y = shop.y;
      u.order = null; u.path = [];
      st.events.push({ t: "enterWeapon", x: shop.x, y: shop.y, by: u.owner,
        kind: u.kind, shop: shop.idx, unit: u.id,
        inside: insideWeaponUnits(st, shop.idx).length });
    }
  }


  /* História: objetivo da fase (map.objective, lido dos gatilhos no
     build) + derrota por perder os líderes (param 16) ou todos os
     hardcore. Área: TODA a torcida viva do jogador dentro das células
     do setor (regra de Diego). Progresso vai no snapshot. */
  function storyProgressArea(st, obj) {
    const cells = new Set((obj.cells || []).map(c => c[0] + "," + c[1]));
    const mine = st.units.filter(u => u.owner === "p1" && !u.dead &&
      TYPES[u.kind].hardcore);
    const inside = mine.filter(u => !isInside(u) &&
      cells.has(Math.floor(u.x / CW) + "," + Math.floor(u.y / CH))).length;
    return { cur: inside, target: mine.length };
  }
  function storyProgress(st) {
    const obj = st.map.objective || {};
    const mine = st.units.filter(u => u.owner === "p1" && !u.dead);
    if (obj.type === "area") {
      const cells = st._objCells || (st._objCells =
        new Set((obj.cells || []).map(c => c[0] + "," + c[1])));
      const inside = mine.filter(u => !isInside(u) &&
        cells.has(Math.floor(u.x / CW) + "," + Math.floor(u.y / CH))).length;
      return { cur: inside, target: mine.length,
               text: "Torcida na área-objetivo: " + inside + "/" + mine.length +
               (obj.train_timer && !st._trainArrived
                 ? " · trem em " + Math.max(0, Math.ceil(obj.train_timer - st.time)) + "s" : "") };
    }
    if (obj.type === "trash") {
      const cur = st.storyBroken.p1 || 0;
      return { cur, target: obj.target,
               text: "Prédios quebrados: " + cur + "/" + obj.target };
    }
    if (obj.type === "pubs") {
      const cur = st.pubs.filter(p => p.owner === "p1").length;
      const left = obj.time_limit
        ? " · tempo " + Math.max(0, Math.ceil(obj.time_limit - st.time)) + "s" : "";
      return { cur, target: obj.target,
               text: "Pubs dominados: " + cur + "/" + obj.target + left };
    }
    if (obj.type === "bus" || obj.type === "busarea") {
      const bus = st.buses[0];
      const left = obj.time_limit
        ? Math.max(0, Math.ceil(obj.time_limit - st.time)) : 0;
      const area = obj.type === "busarea" ? storyProgressArea(st, obj) : null;
      return { cur: bus ? Math.ceil(bus.hp) : 0, target: 600,
               text: "Ônibus: vida " + (bus ? Math.ceil(bus.hp) : 0) +
                 " · timer " + left + "s · proteja o ônibus" +
                 (area ? " · torcida na área " + area.cur + "/" + area.target : "") };
    }
    if (obj.type === "eliminate") {
      const left = aliveHardcore(st, "p2");
      return { cur: left, target: 0,
               text: "Hardcore rivais vivos: " + left };
    }
    return { cur: 0, target: 0, text: "" };
  }
  function storyStep(st) {
    if (!st.story || st.over) return false;
    const obj = st.map.objective || {};
    const leadersAlive = st.units.filter(u =>
      u.owner === "p1" && u.kind === "leader" && !u.dead).length;
    const prog = storyProgress(st);
    let win = false, lose = false;
    if (obj.train_timer && !st._trainArrived && st.time >= obj.train_timer) {
      st._trainArrived = true;
      const sp = st.map.spawns[0];
      for (const kind of GROUP) {
        const c = st.nav.snap(sp.x + (st.rng() * 60 - 30), sp.y + st.rng() * 30);
        st.addUnit("p1", kind, c[0] * CW + CW / 2, c[1] * CH + CH / 2, 9);
      }
      st.events.push({ t: "train", x: sp.x, y: sp.y, by: "p1" });
    }
    if (obj.type === "bus" || obj.type === "busarea") {
      const bus = st.buses[0];
      if (!bus || bus.hp <= 0) lose = true;
      else {
        // ônibus atravessa até o centro da área-objetivo; rivais perto
        // batem nele — proteger é o trabalho da torcida (Diego)
        const dest = obj.center || [bus.x, bus.y];
        if (!bus.path) bus.path = st.nav.findPath(bus.x, bus.y, dest[0], dest[1]);
        if (bus.path && bus.path.length) {
          const [tx, ty] = bus.path[0];
          const dx = tx - bus.x, dy = ty - bus.y, d = Math.hypot(dx, dy);
          const sp = 42 * 0.05; // chamado a cada tick de 0,05s no host
          if (d <= Math.max(sp, 2)) { bus.x = tx; bus.y = ty; bus.path.shift(); }
          else { bus.x += dx / d * sp; bus.y += dy / d * sp; }
        }
        for (const e of st.units) {
          if (e.owner !== "p2" || e.dead || isInside(e)) continue;
          if (dist2(e.x, e.y, bus.x, bus.y) <= 95) bus.hp -= 1.6 * 0.05 * 4;
        }
        if (dist2(bus.x, bus.y, dest[0], dest[1]) <= 90) {
          if (obj.type === "busarea") {
            const area = storyProgressArea(st, obj);
            win = area.target > 0 && area.cur >= area.target;
          } else win = true;
        }
        if (obj.time_limit && st.time > obj.time_limit) lose = true;
      }
    }
    if (obj.type === "area")
      win = prog.target > 0 && prog.cur >= prog.target;
    else if (obj.type === "trash" || obj.type === "pubs")
      win = prog.cur >= prog.target;
    else if (obj.type === "eliminate")
      win = prog.cur === 0;
    if (obj.type === "pubs") {
      st.storyPubsPeak = Math.max(st.storyPubsPeak || 0, prog.cur);
      if (st.storyPubsPeak >= 2 && prog.cur < 2) lose = true; // gatilho 20
      if (obj.time_limit && st.time > obj.time_limit) lose = true;
    }
    if (leadersAlive === 0 || aliveHardcore(st, "p1") === 0) lose = true;
    if (win || lose) {
      st.over = true;
      st.winner = win ? "p1" : "p2";
      st.events.push({ t: "win", player: st.winner, story: true });
      return true;
    }
    return false;
  }

  function step(st, dt) {
    if (st.over) return;
    st.tick++; st.time += dt;
    for (const p of st.players) {
      if (p.cpu && !p.eliminated) {
        p.cpuT -= dt;
        if (p.cpuT <= 0) { p.cpuT = 1.0; cpuThink(st, p); }
      }
    }
    // 0.9 anti-travamento: ordem de deslocamento sem sair do lugar por
    // 6 s força novo caminho; CPU larga a ordem e repensa (nunca fica
    // presa num alvo inalcançável). Captura/canto/torre/briga parados
    // são legítimos e ficam de fora. Proteção da IA expira em 20 s.
    for (const u of st.units) {
      if (u.order && u.order.protect && u.order.until && st.time >= u.order.until) {
        u.order = null; u.path = []; u.repath = 0;
      }
      const moving = u.order && ["move", "attack", "loot", "thrash",
        "weapon", "turret", "enterCar", "attackVan", "brickShop",
        "breakIn"].includes(u.order.t);
      if (u.dead || u.down > 0 || isInside(u) || !moving ||
          u.state === "fight" || u.turret !== null) {
        u._stillT = 0; u._px = u.x; u._py = u.y; continue;
      }
      if (Math.hypot(u.x - (u._px ?? u.x), u.y - (u._py ?? u.y)) > 2) {
        u._stillT = 0; u._px = u.x; u._py = u.y; continue;
      }
      u._stillT = (u._stillT || 0) + dt;
      if (u._stillT >= 6) {
        u._stillT = 0; u.path = []; u.repath = 0;
        const pl = playerById(st, u.owner);
        if (pl && pl.cpu) u.order = null;
        st.events.push({ t: "unstuck", x: u.x, y: u.y, by: u.owner, kind: u.kind });
      }
    }
    // proteção da IA: vítima NPC/CPU/polícia/dono revida; aliados do
    // mesmo time no raio vão proteger. Jogador humano nunca é controlado
    // (nem a vítima nem os aliados dele). Torre só foca, não sai; quem
    // está dentro de loja/pub não reage; ordens de saque/compra/torre
    // em curso não são sequestradas.
    for (const victim of st.units) {
      if (!victim.retaliateAt || st.time < victim.retaliateAt) continue;
      victim.retaliateAt = 0;
      const attacker = victim.lastAttackerId
        ? unitById(st, victim.lastAttackerId) : null;
      if (!attacker || attacker.dead || isInside(attacker) ||
          attacker.owner === victim.owner) continue;
      const victimPlayer = playerById(st, victim.owner);
      const npcTeam = victim.owner === "police" ||
        victim.owner === "shopowner" || (victimPlayer && victimPlayer.cpu);
      if (!npcTeam) continue; // humano: a IA não manda nas unidades dele
      for (const ally of st.units) {
        if (ally.owner !== victim.owner || ally.dead || isInside(ally)) continue;
        if (ally !== victim &&
            dist2(ally.x, ally.y, victim.x, victim.y) > PROTECT_RADIUS) continue;
        if (ally.turret !== null) {
          ally.order = { t: "turretHold", brick: ally.turret,
                         target: attacker.id, protect: true, until: st.time + 20 };
          continue;
        }
        const o = ally.order;
        if (o && (o.t === "loot" || o.t === "thrash" || o.t === "weapon" ||
                  o.t === "turret" || o.t === "brickShop")) continue;
        ally.order = { t: "attack", target: attacker.id, run: true,
                       protect: true, until: st.time + 20 };
        ally.path = []; ally.repath = 0;
      }
      st.events.push({ t: "protect", x: victim.x, y: victim.y,
        by: victim.owner, kind: victim.kind, target: attacker.id });
    }
    // lealdade: supporter perto de líder do mesmo time cantando sobe
    // (manual); taxa/raio palpite declarado, teto 100, sem deserção
    for (const u of st.units) {
      if (u.kind !== "supporter" || u.dead || isInside(u)) continue;
      const leaderChanting = st.units.some(l =>
        l.kind === "leader" && l.owner === u.owner && !l.dead &&
        !isInside(l) && l.order && l.order.t === "chant" &&
        dist2(l.x, l.y, u.x, u.y) <= CHANT_RADIUS);
      if (leaderChanting)
        u.loyalty = Math.min(100, (u.loyalty ?? LOYALTY_START) +
          CHANT_LOYALTY_RATE * dt);
    }
    for (const u of st.units) stepUnit(st, u, dt);
    // projéteis: tijolo/explosivo em arco, bala rápida e reta. Alvo que
    // entra num estabelecimento ou morre deixa de ser atingido.
    for (const pr of st.projectiles) {
      pr.t += dt;
      const target = unitById(st, pr.target);
      if (target && !target.dead && !isInside(target) && pr.type !== "explosive") {
        pr.tx = target.x; pr.ty = target.y - 26;
      }
      const k = Math.min(1, pr.t / pr.dur);
      pr.x = pr.sx + (pr.tx - pr.sx) * k;
      pr.y = pr.sy + (pr.ty - pr.sy) * k;
      pr.h = pr.type === "bullet" ? 0 : Math.sin(k * Math.PI) * 38;
      if (k >= 1) {
        pr.done = true;
        if (pr.type === "teargas") {
          st.gas.push({ x: pr.tx, y: pr.ty, r: pr.radius || GAS_RADIUS,
            until: st.time + GAS_CLOUD_S });
          st.events.push({ t: "teargas", x: pr.tx, y: pr.ty, by: pr.owner,
            kind: pr.kind, radius: pr.radius || GAS_RADIUS });
          for (const e of st.units) {
            if (e.owner === "police" || e.owner === "shopowner" || e.owner === "innocent" ||
                e.dead || isInside(e)) continue;
            if (dist2(pr.tx, pr.ty, e.x, e.y) <= (pr.radius || GAS_RADIUS))
              damageUnit(st, pr.owner, pr.kind, e, 0, "teargasHit", pr.from,
                (pr.cons || 0) * (1 - TYPES[e.kind].def / 100));
          }
        } else if (pr.type === "explosive") {
          // explosão em área: rivais e polícia, nunca o próprio time
          // (regra nossa declarada); dentro de loja não é atingido
          st.events.push({ t: "explosion", x: pr.tx, y: pr.ty, by: pr.owner,
            kind: pr.kind, radius: pr.radius });
          for (const e of st.units) {
            if (e.owner === pr.owner || e.dead || isInside(e)) continue;
            if (dist2(pr.tx, pr.ty, e.x, e.y) <= pr.radius) {
              const dmg = pr.dmg * (1 - TYPES[e.kind].def / 100);
              damageUnit(st, pr.owner, pr.kind, e, dmg, "explosionHit", pr.from,
                (pr.cons || 0) * (1 - TYPES[e.kind].def / 100));
            }
          }
        } else if (pr.targetShop !== undefined && pr.targetShop !== null) {
          // tijolo na loja: danifica o prédio, sem entrar nem saquear
          damageShop(st, pr.owner, pr.kind,
            pr.targetPub ? st.pubs[pr.targetShop]
            : pr.targetWeapon ? st.weaponShops[pr.targetShop]
                            : st.shops[pr.targetShop], pr.dmg);
        } else if (target && !target.dead && !isInside(target)) {
          const dmg = pr.dmg * (1 - TYPES[target.kind].def / 100);
          damageUnit(st, pr.owner, pr.kind, target, dmg,
            pr.type === "bullet" ? "gunHit" : "brickHit", pr.from,
            (pr.cons || 0) * (1 - TYPES[target.kind].def / 100));
        }
      }
    }
    st.projectiles = st.projectiles.filter(pr => !pr.done);
    // nuvens de gás lacrimogêneo: drenam consciência/stamina de quem
    // fica dentro (polícia/riot imunes — palpite); desmaio dentro do
    // gás leva à prisão pela polícia perto, como o resto
    st.gas = st.gas.filter(g => st.time < g.until);
    for (const g of st.gas) {
      for (const e of st.units) {
        if (e.owner === "police" || e.owner === "shopowner" || e.owner === "innocent" ||
            e.dead || isInside(e) || e.down > 0) continue;
        if (dist2(g.x, g.y, e.x, e.y) > g.r) continue;
        e.cons = Math.max(0, (e.cons ?? 100) - GAS_CONS_DRAIN * dt);
        e.stam = clamp((e.stam ?? 100) - GAS_STAM_DRAIN * dt, 0, 100);
        e.lastHurtAt = st.time;
        if (e.cons <= 0 && e.hp > 0) {
          e.down = DOWN_S; e.state = "down"; e.order = null;
          e.path = []; e.turret = null; e.run = false;
          st.events.push({ t: "knockout", x: e.x, y: e.y, by: "police",
            victim: e.owner, kind: e.kind, attackerKind: "riot" });
        }
      }
    }
    // reparo (0.6): trashed -> repairing -> intact (caixa volta a €1)
    for (const shop of [...st.shops, ...st.weaponShops, ...st.pubs]) {
      if (shop.state === "trashed" || shop.state === "repairing") {
        if (insideUnits(st, shop.idx).length || insideLootWeaponUnits(st, shop.idx).length || insidePubUnits(st, shop.idx).length) continue;
        shop.state = "repairing";
        shop.repairT = (shop.repairT || REPAIR_S) - dt;
        shop.hp = Math.min(shop.maxHp, shop.hp + shop.maxHp * dt / REPAIR_S);
        if (shop.repairT <= 0) {
          shop.state = "intact"; shop.broken = false; shop.hp = shop.maxHp;
          shop.loot = 1; shop.money = 1; shop.totalLoot = 1;
          shop.ownerAlert = false; shop.ownerUnit = null; shop.occupant = null;
          if (shop.upgraded) shop.upgraded.clear();
          st.events.push({ t: "repaired", x: shop.x, y: shop.y, shop: shop.idx, weapon: !!shop.isWeapon });
        }
      }
    }
    // pubs: renda + captura (sem acesso = cenário, nunca domina/rende)
    for (const pub of st.pubs) {
      if (!pub.access) continue;
      if (pub.owner) {
        const owner = playerById(st, pub.owner);
        if (owner && !owner.eliminated) owner.cash += PUB_INCOME * dt;
      }
      const present = new Map();
      for (const u of st.units) {
        if (u.dead || u.owner === "police" || u.owner === "innocent" || isInside(u)) continue;
        if (u.turret !== null || (u.order && u.order.t === "turret")) continue;
        if (dist2(u.x, u.y, pub.x, pub.y) <= PUB_RADIUS)
          present.set(u.owner, (present.get(u.owner) || 0) + 1);
      }
      const contenders = [...present.keys()].filter(pid => pid !== pub.owner);
      if (contenders.length === 1 && present.size === 1) {
        const pid = contenders[0];
        if (pub.capBy !== pid) { pub.capBy = pid; pub.cap = 0; }
        pub.cap += dt / PUB_CAPTURE_S;
        if (pub.cap >= 1) {
          exitAllFromPub(st, pub); // quem estava dentro sai ao perder o pub
          pub.owner = pid; pub.cap = 0; pub.capBy = null; addScore(st, pid, SCORE.pub);
          st.events.push({ t: "pub", x: pub.x, y: pub.y, by: pid });
        }
      } else if (contenders.length === 0) {
        pub.cap = Math.max(0, pub.cap - dt / PUB_CAPTURE_S);
        if (pub.cap === 0) pub.capBy = null;
      }
      // contestado (2+ times): captura congela
    }
    // carros pilotados seguem o caminho; passageiros vão junto
    for (const car of st.cars) {
      if (!car.dest || car.hp <= 0) continue;
      if (!car.path.length)
        car.path = st.nav.findPath(car.x, car.y, car.dest[0], car.dest[1]);
      if (!car.path.length) { car.dest = null; continue; }
      const [tx, ty] = car.path[0];
      const dx = tx - car.x, dy = ty - car.y, d = Math.hypot(dx, dy);
      const sp = CAR_SPEED * dt;
      car.dir = dirOf(dx, dy);
      if (d <= Math.max(sp, 2)) { car.x = tx; car.y = ty; car.path.shift(); }
      else { car.x += dx / d * sp; car.y += dy / d * sp; }
      if (!car.path.length && dist2(car.x, car.y, car.dest[0], car.dest[1]) <= 30)
        car.dest = null;
      for (const u of st.units)
        if (u.insideCar === car.idx) { u.x = car.x; u.y = car.y; }
    }
    // Hold The Cup: coleta, posse (1 ponto/s) e queda
    if (st.cup && !st.story) {
      const holder = st.cup.holder !== null ? unitById(st, st.cup.holder) : null;
      if (holder && (holder.dead || holder.down > 0 || isInside(holder) ||
          !playerById(st, holder.owner) || playerById(st, holder.owner).eliminated))
        dropCup(st, holder, "lost");
      else if (holder) {
        st.cup.x = holder.x; st.cup.y = holder.y;
        const pl = playerById(st, holder.owner);
        if (pl) pl.cupTime = (pl.cupTime || 0) + dt;
      } else {
        let best = null, bd = 1e18;
        for (const u of st.units) {
          if (u.dead || u.down > 0 || isInside(u) || !TYPES[u.kind].hardcore) continue;
          if (!playerById(st, u.owner)) continue;
          const d = dist2(u.x, u.y, st.cup.x, st.cup.y);
          if (d <= CUP_PICKUP_R && d < bd) { bd = d; best = u; }
        }
        if (best) {
          st.cup.holder = best.id;
          st.events.push({ t: "cupPickup", x: best.x, y: best.y, by: best.owner });
        }
      }
    }
    if (storyStep(st)) return;
    // eliminação / vitória Last Man Standing (hardcore vivos)
    let alivePlayers = 0, lastAlive = null;
    for (const p of st.players) {
      const free = st.units.some(u => u.owner === p.id && !u.dead &&
        u.insideVan === null);
      const n = free ? aliveHardcore(st, p.id) : 0;
      if (n === 0 && !p.eliminated) {
        p.eliminated = true;
        st.events.push({ t: "eliminated", player: p.id });
        for (const pub of st.pubs) if (pub.owner === p.id) { pub.owner = null; pub.cap = 0; pub.capBy = null; }
        st.units.filter(u => u.owner === p.id && isInside(u))
          .forEach((u, i) => {
            if (u.insideShop !== null) exitShop(st, u, i);
            if (u.insideWeapon !== null) exitWeapon(st, u, i);
            if (u.insideLootWeapon !== null) exitLootWeapon(st, u, i);
            if (u.insidePub !== null) exitPub(st, u, i);
            if (u.insideService !== null && u.insideService !== undefined)
              exitService(st, u, i);
            if (u.insideCar !== null && u.insideCar !== undefined)
              u.insideCar = null;
            u.order = null; u.state = "idle";
          });
      }
      if (n > 0) { alivePlayers++; lastAlive = p; }
    }
    if (!st.story && st.players.length >= 2 &&
        ["strategic", "holdcup", "drinkit"].includes(st.config.mode)) {
      // manual: os três modos aceitam limite de score e de tempo;
      // métrica: pontos (strategic), segundos de taça (holdcup),
      // € gastos em cerveja (drinkit)
      const metric = pl => st.config.mode === "holdcup" ? Math.floor(pl.cupTime || 0)
        : st.config.mode === "drinkit" ? (pl.beerSpent || 0) : totalScore(st, pl);
      const ranked = [...st.players].sort((a, b) => metric(b) - metric(a));
      const hitLimit = st.config.scoreLimit > 0 && metric(ranked[0]) >= st.config.scoreLimit;
      const hitTime = st.config.timeLimit > 0 && st.time >= st.config.timeLimit;
      if (hitLimit || hitTime || alivePlayers <= 1) {
        st.over = true; st.winner = ranked[0].id;
        st.events.push({ t: "win", player: st.winner, mode: st.config.mode });
      }
    } else if (!st.story && st.players.length >= 2 && alivePlayers <= 1) {
      st.over = true;
      st.winner = lastAlive ? lastAlive.id : null;
      st.events.push({ t: "win", player: st.winner });
    }
  }

  function snapshot(st) {
    return {
      tick: st.tick, time: Math.round(st.time * 10) / 10,
      over: st.over, winner: st.winner, mode: st.config.mode || "lastman",
      cup: st.cup ? [Math.round(st.cup.x), Math.round(st.cup.y), st.cup.holder] : null,
      story: st.story ? Object.assign({ objective: st.map.objective || null },
        storyProgress(st)) : null,
      players: st.players.map(p => ({
        id: p.id, cash: Math.floor(p.cash), alive: aliveHardcore(st, p.id),
        eliminated: p.eliminated, connected: p.connected, cpu: p.cpu,
        frags: p.frags || 0, score: totalScore(st, p),
        cupTime: Math.floor(p.cupTime || 0), beerSpent: p.beerSpent || 0,
      })),
      units: st.units.map(u => [
        u.id, u.owner, u.kind, Math.round(u.x * 10) / 10, Math.round(u.y * 10) / 10,
        Math.ceil(u.hp), u.state, u.dir, Math.round(u.fr * 10) / 10, u.run ? 1 : 0, u.group,
        u.insideShop === null ? -1 : u.insideShop,
        u.turret === null ? -1 : u.turret,
        u.weapon, u.ammo,
        u.insideWeapon === null ? -1 : u.insideWeapon,
        u.insideLootWeapon === null || u.insideLootWeapon === undefined
          ? -1 : u.insideLootWeapon,
        u.insidePub === null || u.insidePub === undefined ? -1 : u.insidePub,
        Math.round((u.beer || 0) * 100) / 100,
        Math.round(u.loyalty ?? LOYALTY_START),
        u.bricks || 0,
        u.insideCar === null || u.insideCar === undefined ? -1 : u.insideCar,
        Math.ceil(u.cons ?? 100), Math.round(u.stam ?? 100), u.down > 0 ? 1 : 0,
        u.insideService === null || u.insideService === undefined ? -1 : u.insideService,
        u.pills || 0, Math.ceil(u.dopeT || 0), Math.ceil(u.charmT || 0),
        u.insideVan === null || u.insideVan === undefined ? -1 : u.insideVan,
        st.cup && st.cup.holder === u.id ? 1 : 0,
      ]),
      bricks: st.bricks.map(b => turretOccupant(st, b.idx)),
      cars: st.cars.map(c => [Math.round(c.x), Math.round(c.y), c.dir,
        c.owner, Math.ceil(c.hp),
        st.units.filter(u => u.insideCar === c.idx && !u.dead).length]),
      pushes: st.pushes.map(b => [Math.round(b.x), Math.round(b.y)]),
      vans: st.vans.map(v => [Math.round(v.x), Math.round(v.y),
        Math.max(0, Math.ceil(v.hp)), v.maxHp, v.broken ? 1 : 0,
        vanPrisoners(st, v.idx).length, v.propId]),
      gas: st.gas.map(g => [Math.round(g.x), Math.round(g.y), g.r,
        Math.max(0, Math.round((g.until - st.time) * 10) / 10)]),
      buses: st.buses.map(b => [Math.round(b.x), Math.round(b.y), Math.ceil(b.hp)]),
      story: st.story ? { objective: st.map.objective,
                          progress: storyProgress(st) } : null,
      projectiles: st.projectiles.map(pr => [
        pr.id, pr.owner, Math.round(pr.x * 10) / 10, Math.round(pr.y * 10) / 10,
        Math.round(pr.h * 10) / 10, pr.target, pr.kind, pr.type || "brick",
        pr.radius || 0,
      ]),
      pubs: st.pubs.map(p => [p.owner, p.capBy, Math.round(p.cap * 100) / 100,
        p.access ? 1 : 0, Math.floor(p.money || 0), p.supporterBeer || 0,
        insidePubUnits(st, p.idx).length, PUB_CAPACITY,
        p.beerAmount || BEER_DEFAULT]),
      shops: st.shops.map(s => [Math.max(0, Math.ceil(s.hp)), s.broken ? 1 : 0,
        s.access ? s.loot : 0,
        s.occupant, insideUnits(st, s.idx).length, s.totalLoot,
        s.access ? 1 : 0, insideServiceUnits(st, s.idx).length,
        s.ownerAlert ? 1 : 0, s.state || "intact", Math.floor(s.money || 0)]),
      weaponShops: st.weaponShops.map(w => {
        const inside = insideWeaponUnits(st, w.idx);
        const owners = {};
        for (const u of inside) owners[u.owner] = (owners[u.owner] || 0) + 1;
        const ownerU = w.ownerUnit ? unitById(st, w.ownerUnit) : null;
        return [w.access ? 1 : 0, inside.length, owners,
          Math.max(0, Math.ceil(w.hp)), w.broken ? 1 : 0,
          w.access ? w.loot : 0, w.totalLoot, w.occupant,
          insideLootWeaponUnits(st, w.idx).length,
          ownerU && !ownerU.dead ? 1 : 0, w.ownerAlert ? 1 : 0,
          w.state || "intact", Math.floor(w.money || 0)];
      }),
      events: st.events.splice(0, st.events.length),
    };
  }

  const api = {
    TYPES, GROUP, PUB_INCOME, PUB_CAPTURE_S, PUB_RADIUS, PUB_CAPACITY,
    BEER_DEFAULT, BEER_STEP, BEER_MAX, BEER_FACTOR, BEER_RESIST_MAX,
    beerDamageMult, ATK_RANGE,
    SPEED_PX, MOVE_SPEED_MULT, RUN_MULT, SHOP_LOOT, LOOT_TICK_S, LOOT_PER_TICK,
    TURRET_RADIUS, TURRET_RANGE, TURRET_COOL, TURRET_DMG, TURRET_FLIGHT,
    BRICK_SHOP_DMG, BRICK_PILE_NEAR, BRICK_CAPACITY, BRICK_COLLECT_RADIUS,
    BUILDING_STATS, PILL_COST, DOPE_S, DOPE_DMG_MULT, DOPE_SPD_MULT,
    RESTORE_COST, RESTORE_STAM_COST, FLIRT_S, FLIRT_RANGE, CAR_CAPACITY, CAR_SPEED, CAR_HP, PUSH_SPEED,
    WEAPONS, AMMO_COST, WEAPON_RANGE, GUN_COOL, EXP_COOL, EXP_RADIUS_PX,
    OWNER_SHOT_DMG, OWNER_COOL, WEAPON_SHOP_HP, WEAPON_SHOP_LOOT, SHOP_HP, SHOP_ARMOR, WEAPON_SHOP_ARMOR, SHOP_HIT,
    PROTECT_RADIUS, PROTECT_REACT_S, CHANT_RADIUS, CHANT_LOYALTY_RATE, LOYALTY_START,
    DOWN_S, DOWN_WAKE_CONS, CONS_REGEN, STAM_RUN_DRAIN, STAM_HIT_COST, STAM_REGEN,
    BUY_MIN, BUY_MAX, SPECIAL_SHARE, REPAIR_S, innocentCount,
    RIOT_COUNT, VAN_HP, VAN_CAPACITY, FREED_HP, GAS_RANGE, GAS_RADIUS,
    GAS_CLOUD_S, GAS_COOL, GAS_CONS_DRAIN, GAS_STAM_DRAIN,
    makeNav, createGame, applyCommand, step, snapshot, aliveHardcore, dirOf, dist2, storyProgress,
    validateDebugLines, rasterizeDebugLine, applyDebugLines, debugWalkRows,
    collPolys, fenceSegs, pointInPoly, navBaseWalk,
    debugConnectivity, setDebugLines, DEBUG_MAX_LINES, DEBUG_MAX_POINTS,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.HMP_SIM = api;
})(typeof window !== "undefined" ? window : globalThis);
