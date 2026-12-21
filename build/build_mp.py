#!/usr/bin/env python3
"""Gera os dados da variante multiplayer a partir da cópia original (../game).

Reaproveita as ferramentas já verificadas do engine_v3 (../engine_v3/tools):
x13 (container PACK), xiii (registros), hgt (tabela de recursos do Logix),
levelparse (objetos), compose (camadas/ordenação), mapbuild (tiles).
Não altera nada do engine_v3: só lê game/ e engine_v3/work/hdata (sprites),
e escreve em engine_mp/data/.

Saídas:
  data/maps.js       metadados dos 7 mapas MP (walk KM, spawns, props, pubs, lojas, pilhas de tijolos)
  data/maps/mpN.jpg  fundo (tiles + objetos baixos colados), objetos altos ficam runtime
  data/maps/mpN_prev.jpg  prévia para o seletor (fundo reduzido + objetos altos)
  data/sprites.js/png atlas único (unidades + objetos runtime dos 7 mapas)
  data/shirts.js     24 camisas mnshirt00..23 (imagem, cor primária/secundária)
  data/emblems.js    22 emblemas originais team00..21 (magenta = transparente)
  data/emblems_check.png  folha de conferência dos emblemas
  data/menu/*.png    fundo, título, escudo, botões PT e artes dos 5 painéis
                     do menu (mnback/mnbt*/máscaras .a13/mncredits originais)
  data/hud/*.png     retratos ifup* e ícones do menu radial (brck/loot/att
                     originais) para o HUD dentro do jogo
  data/sounds.js     SFX originais pontuais em mp3/base64 (sem música/loops)
  data/recolor_check.png  conferência visual da recolorização (mesma máscara do JS)
  data/manifest.json contagens e exclusões (objetos jogáveis fora do mapa)

Uso: python3 build/build_mp.py   (GAME=../game por omissão)
"""
import base64, collections, concurrent.futures, glob, hashlib, io, json, os, re, struct, subprocess, sys, tempfile, time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
GAME = os.environ.get('GAME', os.path.join(ROOT, '..', 'game'))
V3 = os.path.join(ROOT, '..', 'engine_v3')
HDATA = os.environ.get('HDATA', os.path.join(V3, 'work', 'hdata'))
OUT = os.path.join(ROOT, 'data')
sys.path.insert(0, os.path.join(V3, 'tools'))
if os.path.isdir(os.path.join(ROOT, 'tools')):
    sys.path.insert(0, os.path.join(ROOT, 'tools'))  # alfa só-código

import x13
import hgt as hgtmod
import compose
from g13 import g13_to_image
from mapbuild import stitch
from levelparse import parse_logix_objects, grid_size
from xiii import records
from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont, ImageOps

WALKABLE_B2 = {0, 1, 2, 64}   # HLKnowledgeMap byte2 andável (decodificado na v1.3/v3)
# Colisão (18 dez 2026, pedido do Diego): só o terreno b2 deixava 92–99% do
# mapa andável e os bonecos atravessavam prédios/muros/rio. A máscara de
# navegação usa os três campos decifrados do HLKnowledgeMap (reverse/LOGIX.md
# §2): terreno andável (b2) E dentro de um setor de navegação (b3 != 255)
# E sem ocupante/pegada de objeto na célula (b0|b1<<8 == 0). Nos 7 mapas
# isso dá um único componente conexo (8 direções), spawns e portas de pub
# dentro, e bloqueia interiores de prédio, rio, muros, grades, containers,
# carros e árvores, mantendo ruas/calçadas/pontes/praças abertas.
ACCESS_MIN_SEG = 32  # px de fachada livre com piso plano à frente (ver access_metrics)
UNIT_CODES = {'leader': 'U010', 'rat': 'U001', 'raver': 'U002', 'hool': 'U012',
              'biker': 'U007', 'bulch': 'U009', 'supporter': 'U000', 'police': 'U005', 'riot': 'U006', 'chick': 'U011',
              'owner': 'U000', 'innocent': 'U000'}  # dono da loja de armas: corpo innocent/supporter original
UNIT_ACTIONS = 'SWRFPKDHUC'   # parado, andar, correr, lutar, soco, chute, morrer, levar, usar, cantar
FAMILIES = ['Vermelho', 'Azul', 'Verde', 'Laranja', 'Amarelo', 'Roxo']

# SFX pontuais apenas. Diego pediu efeitos sem música de fundo: ficam fora
# loops de ambiente/luta/estádio, crowd contínuo e trilhas de vitória/derrota.
MUSIC_EXCLUDED = {
    'audioloop', 'fightloop', 'stadium1', 'stadium3', 'mnvictory', 'mndefeat',
    'mnvictoryloop', 'mndefeatloop', 'mnpubsplash', 'defeat',
}
VOICE_CODES = ('00', '01', '02', '05', '07', '09', '10', '12')
VOICE_TYPES = ('select', 'move', 'fight', 'loot', 'enter', 'die', 'brick')
EFFECT_CODES = ('001', '002', '005', '007', '009', '010', '012')
EFFECT_SUFFIXES = ('p', 'k', 'h', 'f', 'x')
# canto pontual por tipo (uNNNc, ~4,3s): entra como SFX do chant a
# pedido de Diego — raver u002c é o som de estéreo, os outros cantam.
# Não é música de fundo nem crowd contínuo (crowd01..10 seguem fora).
CHANT_SFX = {'u001c', 'u002c', 'u003c', 'u007c', 'u009c', 'u010c', 'u012c'}


def select_sfx():
    """Seleciona wavs originais de Hooligans.x13 + resource.x13.

    Mesma base do engine_v3/build/build_sounds.py (vozes hsNN, efeitos uNNN,
    alarm/bell/brick/click/glass/sp*/polkick), mas sem MUSIC_EXCLUDED e sem
    crowd01..10 (ambiente longo). Devolve {id: bytes_wav}.
    """
    src = {}
    main_pack = x13.load(os.path.join(GAME, 'Hooligans.x13'))
    for name, data in main_pack.items():
        if not name.lower().endswith('.wav') or '__dup' in name:
            continue
        sid = os.path.splitext(name)[0].lower()
        if sid in MUSIC_EXCLUDED or re.fullmatch(r'crowd\d+', sid):
            continue
        m = re.fullmatch(r'hs(\d\d)([a-z]+)(\d)', sid)
        if m and m.group(1) in VOICE_CODES and m.group(2) in VOICE_TYPES:
            src[sid] = data
        elif sid in ('alarm', 'bell', 'brick1', 'brick2', 'brick3', 'brick4',
                     'mnbtclick', 'mnbtclick2', 'mnbtclick3', 'runaway',
                     'bomb', 'molotov'):
            src[sid] = data
    res_pack = x13.load(os.path.join(GAME, 'resource.x13'))
    for name, data in res_pack.items():
        if not name.lower().endswith('.wav') or '__dup' in name:
            continue
        sid = os.path.splitext(name)[0].lower()
        if sid in MUSIC_EXCLUDED:
            continue
        m = re.fullmatch(r'u(\d\d\d)([a-z])', sid)
        if sid in CHANT_SFX:
            src.setdefault(sid, data)
        elif m and m.group(1) in EFFECT_CODES and m.group(2) in EFFECT_SUFFIXES:
            src.setdefault(sid, data)
        elif sid in ('obstglass1', 'spb1', 'spc1', 'spd1', 'polkick1',
                     'shotgun', 'explode'):
            src.setdefault(sid, data)
    assert not (set(src) & MUSIC_EXCLUDED), set(src) & MUSIC_EXCLUDED
    assert not any(re.fullmatch(r'crowd\d+', sid) for sid in src)
    return src


def build_sfx():
    src = select_sfx()
    log(f'SFX selecionados: {len(src)} wavs pontuais '
        f"({sum(len(b) for b in src.values()) // 1024} KB), sem música/loops")

    def transcode(item):
        sid, wav = item
        with tempfile.TemporaryDirectory() as td:
            inp = os.path.join(td, 'in.wav')
            outp = os.path.join(td, 'out.mp3')
            open(inp, 'wb').write(wav)
            r = subprocess.run(
                ['ffmpeg', '-y', '-loglevel', 'error', '-i', inp,
                 '-ac', '1', '-ar', '22050', '-b:a', '32k', outp],
                capture_output=True, text=True)
            if r.returncode:
                raise RuntimeError(f'ffmpeg falhou em {sid}: {r.stderr[:200]}')
            return sid, open(outp, 'rb').read()

    out = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        for sid, mp3 in pool.map(transcode, sorted(src.items())):
            out[sid] = base64.b64encode(mp3).decode()
    with open(os.path.join(OUT, 'sounds.js'), 'w') as f:
        f.write('const MP_SFX=' + json.dumps(out, separators=(',', ':')) + ';\n')
    log(f"sounds.js: {len(out)} SFX, "
        f"{os.path.getsize(os.path.join(OUT, 'sounds.js')) // 1024} KB")
    return sorted(out)


def log(*a):
    print(*a, flush=True)


def parse_slots(raw):
    """Arquivo Level: título, tint e 8 blocos nome/classe/'x y dinheiro'.
    Ordem confirmada: 0 neutros, 1 Player1, 2 Player2, 3 Police, 4 Player3,
    5 Player4, 6-7 vazios. Nomes podem vir como lixo 'XIII\\x01\\x06' (MP4/6/7):
    o parser do v3 cortava no primeiro XIII; aqui lê-se por posição, sem cortar."""
    lines = raw.split(b'\r\n')
    title = lines[1].decode('latin-1').strip() if len(lines) > 1 else ''
    tint = [int(v) for v in lines[2].split()] if len(lines) > 2 else [128, 128, 128]
    slots = []
    for i in range(3, 3 + 8 * 3, 3):
        if i + 2 >= len(lines):
            break
        m = re.match(rb'^\s*(-?\d+)\s+(-?\d+)\s+(-?\d+)\s*$', lines[i + 2])
        if not m:
            break
        name = lines[i].decode('latin-1').strip('\x06 ').strip()
        cls = lines[i + 1].decode('latin-1').strip('\x06 ').strip()
        if 'XIII' in name:
            name = ''
        slots.append(dict(name=name, cls=cls, x=int(m[1]), y=int(m[2]), cash=int(m[3])))
    return title, tint, slots


def km_data(logix):
    """Máscara de colisão/navegação + células de água (byte2==3) do HLKnowledgeMap.

    Andável = terreno b2 ∈ {0,1,2,64} E setor b3 != 255 E ocupante
    b0|b1<<8 == 0 (fórmula nos comentários de WALKABLE_B2)."""
    for r in records(logix):
        if r['cls'] == 'HLKnowledgeMap':
            p = r['payload']
            w, h = struct.unpack_from('>II', p, 0)
            cells = p[8:8 + w * h * 4]
            assert len(cells) == w * h * 4, 'HLKnowledgeMap truncado'

            def cell_walk(x, y):
                i = (y * w + x) * 4
                occupant = cells[i] | (cells[i + 1] << 8)
                return cells[i + 2] in WALKABLE_B2 and cells[i + 3] != 255 \
                    and occupant == 0
            walk = [''.join('1' if cell_walk(x, y) else '0'
                            for x in range(w)) for y in range(h)]
            water = [(x, y) for y in range(h) for x in range(w)
                     if cells[(y * w + x) * 4 + 2] == 3]
            # Auditoria de terreno (Diego, 18 dez 2026): o losango
            # cinza-esverdeado onde vão os sprites de loja/prédio é o
            # terreno com o bit 32 do byte2 (32/33/48/49/96/112...);
            # a água/rio é o byte2 == 3. Nenhum dos dois é andável
            # (só 0/1/2/64 andam; 64 é ponte/passagem) — contamos para
            # o manifest/verify provarem bloqueio total nos 7 mapas.
            terrain = dict(
                base_cells=sum(1 for i in range(w * h)
                               if cells[i * 4 + 2] & 32),
                base_walkable=sum(1 for y in range(h) for x in range(w)
                                  if cells[(y * w + x) * 4 + 2] & 32
                                  and walk[y][x] == '1'),
                water_cells=len(water),
                water_walkable=sum(1 for x, y in water
                                   if walk[y][x] == '1'),
                bridge_cells=sum(1 for i in range(w * h)
                                 if cells[i * 4 + 2] == 64))
            sectors = [[cells[(y * w + x) * 4 + 3] for x in range(w)]
                       for y in range(h)]
            return w, h, walk, water, terrain, sectors
    raise SystemExit('HLKnowledgeMap não encontrado')


def walk_components(walk, gw, gh):
    """Componentes conexos da máscara (8 direções, como o A* do sim.js:
    a diagonal entre centros de célula só toca o canto das ortogonais,
    e as calçadas diagonais do original são faixas de 1 célula)."""
    seen = [[False] * gw for _ in range(gh)]
    comps = []
    for sy in range(gh):
        for sx in range(gw):
            if walk[sy][sx] != '1' or seen[sy][sx]:
                continue
            stack = [(sx, sy)]
            seen[sy][sx] = True
            n = 0
            while stack:
                x, y = stack.pop()
                n += 1
                for dy in (-1, 0, 1):
                    for dx in (-1, 0, 1):
                        nx, ny = x + dx, y + dy
                        if 0 <= nx < gw and 0 <= ny < gh and not seen[ny][nx] \
                                and walk[ny][nx] == '1':
                            seen[ny][nx] = True
                            stack.append((nx, ny))
            comps.append(n)
    return sorted(comps, reverse=True)


def snap_walk(walk, gw, gh, x, y):
    """Célula andável mais próxima do ponto (px); devolve (px, py, ajustou)."""
    gx = min(gw - 1, max(0, int(x // 20)))
    gy = min(gh - 1, max(0, int(y // 10)))
    if walk[gy][gx] == '1':
        return x, y, False
    best, bd = None, 1e18
    for r in range(1, 80):
        for dy in range(-r, r + 1):
            for dx in range(-r, r + 1):
                if max(abs(dx), abs(dy)) != r:
                    continue
                nx, ny = gx + dx, gy + dy
                if 0 <= nx < gw and 0 <= ny < gh and walk[ny][nx] == '1':
                    d = (dx * 20) ** 2 + (dy * 10) ** 2
                    if d < bd:
                        bd, best = d, (nx, ny)
        if best:
            break
    if not best:
        return x, y, False
    return best[0] * 20 + 10, best[1] * 10 + 5, True


# ---------------------------------------------------------------- atlas
class Atlas:
    def __init__(self):
        self.frames = []
        self.index = {}

    def add(self, im):
        im = im.convert('RGBA')
        k = (im.size, hashlib.md5(im.tobytes()).hexdigest())
        if k not in self.index:
            self.index[k] = len(self.frames)
            self.frames.append(im)
        return self.index[k]

    def pack(self, path_png, width=4096):
        order = sorted(range(len(self.frames)), key=lambda i: -self.frames[i].size[1])
        x = y = rowh = 0
        pos = {}
        for i in order:
            w, h = self.frames[i].size
            if x + w + 1 > width:
                x, y, rowh = 0, y + rowh + 1, 0
            pos[i] = (x, y)
            x += w + 1
            rowh = max(rowh, h)
        sheet = Image.new('RGBA', (width, y + rowh + 1), (0, 0, 0, 0))
        for i, im in enumerate(self.frames):
            sheet.paste(im, pos[i])
        q = sheet.quantize(colors=200, method=Image.Quantize.FASTOCTREE,
                           dither=Image.Dither.NONE)
        q.save(path_png, optimize=True)
        return [[pos[i][0], pos[i][1], self.frames[i].size[0], self.frames[i].size[1]]
                for i in range(len(self.frames))], sheet.size


def state_names(name):
    m = re.match(r'^([SP]\d{3})A(\d)$', name)
    return [m.group(1) + c + m.group(2) for c in 'ABCD'] if m else None


# Prédios saqueáveis (Diego, 18 dez 2026): tudo que usa sprite de
# edifício — prédio, loja e casa — é saqueável (quebrar/assaltar/
# tijolo), respeitando o acesso pela fachada. Classes do Logix:
# HLTBuilding é Shop* (comercial) ou Home* (residencial, manual:
# armour 0.6/0.5); HLTSexShop/HLTDopeHouse/HLTSuitHangout são
# prédios especiais sem mecânica própria ainda (saque genérico);
# HLThing Misc*/PDept* com sprite de edifício (palácio, escritório,
# bombeiros, templo, igreja, obra, delegacia) idem. Pub e loja de
# armas mantêm a função especial. Árvore/muro/grade/container/
# veículo/estátua não são edifício: continuam cenário/colisão.
_MISC_BUILDING_WORDS = ('palace', 'office-building', 'firefighters',
                        'italy-bild', 'italy_temple', 'church',
                        'undercontruction', 'construction-addon',
                        'classicpillars')


def building_kind(o):
    """Subtipo de edifício ou None se não for sprite de prédio."""
    res = str(o.get('res', ''))
    low = res.lower()
    if o['cls'] == 'HLTPub':
        return 'pub'
    if o['cls'] == 'HLTWeaponShop':
        return 'weapon'
    if o['cls'] == 'HLTBuilding':
        return 'shop' if low.startswith('shop') else 'home'
    if o['cls'] == 'HLTDopeHouse':
        return 'dope'
    if o['cls'] == 'HLTSexShop':
        return 'sex'
    if o['cls'] == 'HLTSuitHangout':
        return 'hotel'
    if res.startswith('PDept'):
        return 'pdept'
    if res.startswith('Misc') and any(k in low
                                      for k in _MISC_BUILDING_WORDS):
        return 'misc'
    return None


def classify(o, map_id=None):
    """Tipo jogável: pub, weapon, shop (comercial), building (casa/
    prédio genérico saqueável) ou prop (cenário)."""
    if o['cls'] == 'HLTCar':
        # Diego (19 dez 2026): só o veículo da cor bronze é veículo
        # de verdade — Vehicle022-manta, dourado/bronze. Todos os
        # outros modelos HLTCar (golf, bmwblue, babybenz, jeep,
        # trabant, 2cv, boxer, biker, tram, bus2...) são cenário:
        # prop estático com a colisão da máscara KM, sem entrar/
        # dirigir/selecionar como carro.
        if str(o.get('res', '')) == 'Vehicle022-manta':
            return 'car'  # transporte pilotável (só o bronze)
        return 'prop'
    # Diego (correção): ônibus e container são só da primeira fase;
    # nos outros mapas esses sprites são cenário.
    if o['cls'] == 'HLTPushableThing' and map_id == 'st1':
        return 'push'     # container verde que o bulch empurra
    if o['cls'] == 'HLTMEBus' and map_id == 'st1':
        return 'bus'
    if str(o.get('res', '')) == 'Vehicle020-mebus':
        return 'van'      # van da polícia: prisão quebrável (manual)
    kind = building_kind(o)
    if kind in ('pub', 'weapon', 'shop'):
        return kind
    return 'building' if kind else 'prop'


# Pegada do edifício (Diego, 18 dez 2026): nenhum sprite de
# prédio/loja/casa é atravessável e a base cinza onde ele fica
# posicionado também é colisão. A pegada é o paralelogramo
# isométrico atrás da aresta inferior da fachada (a mesma aresta do
# access_metrics): profundidade de 40 px (2 células) para trás —
# ajuste nosso declarado, guiado pela auditoria: com 40 px as
# rotas/spawns dos 7 mapas continuam viáveis e a porta fica fora,
# alcançável pela frente. As células da pegada saem da máscara
# andável mesmo quando o setor KM deixava passar por dentro.
FOOTPRINT_DEPTH = 40

# Estruturas desenhadas só nos tiles do fundo (sem objeto no Logix):
# a estação de metrô STATION NOORD da fase 1 é tile — o núcleo dela
# já é setor 255 no KM, mas o desenho (tubo lateral, fachada e
# telhado do prédiozinho, trilhos elevados) avança para sudeste
# sobre células que o KM deixava andáveis, e as unidades apareciam
# em cima da borda/telhado (print do Diego, 18 dez 2026, depois da
# 1.0.1). Polígonos em px do mapa cobrindo a pegada visual completa
# da via elevada + prédio da estação; a praça em frente e a rua sob
# a via a leste ficam livres. Ajuste nosso guiado pelo print/overlay.
TILE_STRUCTURE_POLYGONS = {
    'st1': [
        # via elevada: plataforma, telhado, tubo lateral e trilhos
        [(1380, 840), (1750, 610), (2560, 430), (2560, 590),
         (2180, 690), (2040, 790), (1700, 970), (1480, 1070),
         (1100, 1080), (1250, 950), (1360, 900)],
        # prédio STATION NOORD (fachada + telhado)
        [(1740, 900), (1850, 815), (2010, 885), (1990, 965),
         (1850, 1020), (1740, 970)],
    ],
}


def _point_in_polygon(px, py, poly):
    inside = False
    for i in range(len(poly)):
        x1, y1 = poly[i]
        x2, y2 = poly[(i + 1) % len(poly)]
        if (y1 > py) != (y2 > py) and \
                px < (x2 - x1) * (py - y1) / (y2 - y1) + x1:
            inside = not inside
    return inside


def tile_structure_cells(map_id, gw, gh):
    """Células da pegada visual das estruturas só-de-tile do mapa."""
    cells = set()
    for poly in TILE_STRUCTURE_POLYGONS.get(map_id, []):
        xs = [p[0] for p in poly]
        ys = [p[1] for p in poly]
        for gy in range(max(0, min(ys) // 10), min(gh, max(ys) // 10 + 1)):
            for gx in range(max(0, min(xs) // 20),
                            min(gw, max(xs) // 20 + 1)):
                if _point_in_polygon(gx * 20 + 10, gy * 10 + 5, poly):
                    cells.add((gx, gy))
    return cells


def footprint_polygon(base, direction, depth=FOOTPRINT_DEPTH):
    """Paralelogramo isométrico da pegada (px): aresta inferior diagonal
    da fachada + profundidade para trás. É a colisão diagonal exportada
    em map.coll (0.7.5, Diego): a unidade encosta na face diagonal sem
    bater no canto invisível do retângulo da grade."""
    x0, y0, x1, y1 = base
    if direction == 1:
        p0, p1, vec = (x0, y1 - 40), (x1, y1), (depth, -depth // 2)
    elif direction == 7:
        p0, p1, vec = (x0, y1), (x1, y1 - 40), (-depth, -depth // 2)
    else:
        p0, p1, vec = (x0, y1), (x1, y1), (0, -depth)
    return [p0, p1, (p1[0] + vec[0], p1[1] + vec[1]),
            (p0[0] + vec[0], p0[1] + vec[1])]


def footprint_cells(base, direction, gw, gh, depth=FOOTPRINT_DEPTH):
    """Células (gx, gy) da pegada do edifício a partir da base."""
    x0, y0, x1, y1 = base
    if direction == 1:
        p0, p1, vec = (x0, y1 - 40), (x1, y1), (depth, -depth // 2)
    elif direction == 7:
        p0, p1, vec = (x0, y1), (x1, y1 - 40), (-depth, -depth // 2)
    else:
        p0, p1, vec = (x0, y1), (x1, y1), (0, -depth)
    v1 = (p1[0] - p0[0], p1[1] - p0[1])
    det = v1[0] * vec[1] - v1[1] * vec[0]
    if not det:
        return set()
    xs = [p0[0], p1[0], p0[0] + vec[0], p1[0] + vec[0]]
    ys = [p0[1], p1[1], p0[1] + vec[1], p1[1] + vec[1]]
    cells = set()
    for gy in range(max(0, min(ys) // 10), min(gh, max(ys) // 10 + 1)):
        for gx in range(max(0, min(xs) // 20), min(gw, max(xs) // 20 + 1)):
            px, py = gx * 20 + 10, gy * 10 + 5
            u = ((px - p0[0]) * vec[1] - (py - p0[1]) * vec[0]) / det
            w = (v1[0] * (py - p0[1]) - v1[1] * (px - p0[0])) / det
            if 0 <= u < 1 and 0 <= w < 1:
                cells.add((gx, gy))
    return cells


# Acesso de loja/pub (pedido do Diego, 18 dez 2026): furtável/dominável só
# com a face para um piso plano; gráfico sobreposto na fachada = sem acesso.
# Critério derivado dos dados (auditoria visual dos 7 mapas): a fachada
# baixa (faixa de 30 px acima da aresta inferior diagonal conforme dir
# 1/7) precisa de um segmento contínuo livre de >= ACCESS_MIN_SEG px,
# onde "livre" = no máximo 35% da coluna coberta por gráfico bloqueador
# desenhado na frente (muro em ruína XRay, outra loja/pub/prédio, grade,
# container, veículo...) E piso andável da máscara nova logo à frente
# (amostras a +8/+18 px da aresta). Árvore/lampião/poste/banco/arbusto/
# placa na frente não bloqueiam. A distribuição é bimodal: lojas comuns
# têm segmento >= 36 px; as sem acesso, <= 28 px (muro do rio no mp1,
# loja atrás de outra loja/pub, banca atrás de telhado no mp7, fachada
# fora da borda do mapa...). O limiar de 32 px e os 35% são ajuste nosso
# (palpite declarado); posições/gráficos/máscara são do original.
_ACCESS_IGNORE = ('tree', 'lantaarn', 'streetlight', 'pole', 'bench',
                  'bankje', 'parkbank', 'bush', 'shrubbery', 'trash',
                  'roadsign', 'richting', 'flag', 'statue', 'beelden',
                  'monument', 'pion', 'reclamezuil', 'birdtree', 'palm')
_ACCESS_BLOCK_WORDS = ('muur', 'hek', 'fence', 'schutting', 'container',
                       'truck', 'trailer', 'ruinwall', 'barbwire',
                       'graafmachine', 'hwstuff', 'electr', 'mallxtra',
                       'burger', 'speeltuin', 'glijbaan', 'klimrek',
                       'motor-boot', 'bridge', 'stairs')


def _is_access_blocker(o):
    res = str(o.get('res', ''))
    low = res.lower()
    if any(k in low for k in _ACCESS_IGNORE):
        return False
    if o['cls'] in ('HLTBuilding', 'HLTPub', 'HLTWeaponShop', 'HLTSexShop',
                    'HLTDopeHouse', 'HLTCar', 'HLTBaricade',
                    'HLTPushableThing'):
        return True
    if res.startswith(('Home', 'Shop', 'Pub', 'Misc', 'PDept', 'Girls',
                       'Weapon', 'Dope', 'Hotel', 'XRay', 'Move', 'Push',
                       'Vehicle')):
        return True
    if res.startswith('Obst') and any(k in low for k in
                                      ('container', 'teras', 'customs',
                                       'gastank', 'reclamebord', 'bushokje',
                                       'icecart')):
        return True
    if res.startswith('Scene') and any(k in low for k in _ACCESS_BLOCK_WORDS):
        return True
    return False


def access_metrics(obj, base, walk, gw, gh, all_objs):
    """Mede acesso à fachada de uma loja/pub.

    Devolve dict(access, seg, cover, front, door_point): seg = maior
    segmento contínuo de fachada livre com piso plano à frente (px);
    cover = fração da fachada baixa coberta por bloqueador na frente;
    front = fração das amostras de piso à frente andáveis; door_point =
    ponto no meio do melhor segmento, logo à frente da aresta (ou None).
    """
    x0, y0, x1, y1 = base
    direction = obj.get('dir', 0)

    def edge_y(x):
        u = (x - x0) / max(1, x1 - x0)
        if direction == 1:      # aresta inferior desce para a direita
            return y1 - 40 + 40 * u
        if direction == 7:      # aresta inferior sobe para a direita
            return y1 - 40 * u
        return y1

    def walkable_px(x, y):
        gx, gy = int(x // 20), int(y // 10)
        return 0 <= gx < gw and 0 <= gy < gh and walk[gy][gx] == '1'

    # bloqueadores desenhados na frente (ordem de desenho: gy, depois gx)
    others = [o for o in all_objs
              if o is not obj and '_bb' in o and _is_access_blocker(o)
              and (o['gy'], o['gx']) > (obj['gy'], obj['gx'])
              and o['_bb'][0] < x1 and o['_bb'][2] > x0
              and o['_bb'][1] < y1 and o['_bb'][3] > y0]

    def covered(x, y):
        for o in others:
            for im, lx, ly in o['_lay']:
                px, py = x - (o['_ax'] + lx), y - (o['_ay'] + ly)
                if 0 <= px < im.size[0] and 0 <= py < im.size[1] \
                        and im.getpixel((px, py))[3] > 20:
                    return True
        return False

    cols = []          # (x, fração coberta da coluna, piso à frente 0..1)
    cover_n = cover_total = 0
    for x in range(int(x0) + 2, int(x1), 2):
        edge = edge_y(x)
        hits = total = 0
        for y in range(int(edge) - 30, int(edge) - 1, 4):
            total += 1
            if covered(x, y):
                hits += 1
        cover_n += hits
        cover_total += total
        front = sum(1 for off in (8, 18) if walkable_px(x, edge + off)) / 2
        cols.append((x, hits / total if total else 0, front))
    best_seg = 0
    best_span = None
    run_start = None
    for i, (x, cov, front) in enumerate(cols + [(None, 1, 0)]):
        if x is not None and cov <= 0.35 and front >= 0.5:
            if run_start is None:
                run_start = i
        elif run_start is not None:
            seg = (i - run_start) * 2
            if seg > best_seg:
                best_seg = seg
                best_span = (cols[run_start][0], cols[i - 1][0])
            run_start = None
    front_frac = (sum(c[2] for c in cols) / len(cols)) if cols else 0
    door_point = None
    if best_span:
        mid_x = (best_span[0] + best_span[1]) // 2
        door_point = [mid_x, int(edge_y(mid_x)) + 13]
    return dict(access=best_seg >= ACCESS_MIN_SEG, seg=best_seg,
                cover=round(cover_n / cover_total, 3) if cover_total else 0,
                front=round(front_frac, 3), door_point=door_point)



# ---------------------------------------------------------------- História
# Objetivos por fase lidos dos gatilhos do Logix (18 dez 2026). Confirmado:
# condições/ações serializadas (TeamInSector/WholeTeamInSector secs:,
# Param PID/Param/Operator/Value com tabela de parâmetros decifrada,
# Victory verdadeiro = corpo de 8 bytes, falso = 13/14 bytes).
# Adaptação declarada: onde o gatilho real depende de mecânica ainda não
# modelada (ônibus, taça, banco, score), o objetivo jogável usa a área de
# setor do próprio gatilho ou o contador equivalente do motor MP, e o
# texto da fase diz isso. Regra de Diego: área-objetivo com TODA a torcida
# dentro vence; rivais da IA atrapalham.
STORY_OBJECTIVES = {
    1: dict(type='busarea', sectors=[43, 42, 15, 16], train_timer=388, time_limit=420,
            text='Leve toda a sua torcida para dentro da área do estádio (setores 43/42/15/16 do gatilho 2). Perder os líderes é derrota (gatilhos 5/6). O trem de reforço chega com timer (TriggerTrainArrival; 4.651 frames ≈ 388 s a 12 fps, hipótese). O moinho gigante é o Ambient801-windmill0 desta fase.',
            source='confirmado: TeamInSector secs 43,42,15,16; derrota leaders alive (param 16)'),
    2: dict(type='area', sectors=[27],
            text='Leve toda a sua torcida para a área de fuga (setor 27 do gatilho 85). Ônibus/container são só da fase 1 (Diego); aqui a mecânica é a fuga em grupo contra a torcida rival.',
            source='confirmado: TeamInSector setor 27; TriggerPlayerBus existe no arquivo mas não é usado (correção de Diego)'),
    3: dict(type='area', sectors=[11],
            text='Leve toda a sua torcida para dentro do setor 11 — é a condição WholeTeamInSector do arquivo. Perder líderes é derrota.',
            source='confirmado: HLTriggerConditionWholeTeamInSector setor 11, equipe 1'),
    4: dict(type='trash', target=20,
            text='Quebre 20 prédios/lojas (a fase é de destruição: 18 gatilhos BuildingsTrashed e vitória por ThingStatus de prédios). Contagem adaptada ao motor.',
            source='adaptado: BuildingsTrashed x18 + Victory ThingStatus; alvo numérico nosso'),
    5: dict(type='trash', target=5,
            text='Quebre/saqueie 5 prédios (gatilho 1: building taken, param 5, maior que 4).',
            source='confirmado: Param equipe1 param5>4; contador = prédios quebrados por você'),
    6: dict(type='trash', target=2,
            text='Saqueie 2 pubs/prédios (gatilho 26: pubs loot, param 30, maior que 1; a vitória original é por score, param 13).',
            source='adaptado: param 30>1 confirmado; score completo não modelado'),
    7: dict(type='area', sectors=[67],
            text='Leve toda a sua torcida para a área do setor 67 (gatilho 22). No original há ainda o assalto ao banco (BankRobberStatus) — não modelado, vale a área.',
            source='adaptado: TeamInSector setor 67; BankRobberStatus sem mecânica'),
    8: dict(type='eliminate',
            text='Elimine os hardcore da torcida rival (gatilho 45: hardcore units da equipe 2, param 18, menor que 1 = vitória).',
            source='confirmado: Param equipe2 param18<1 -> Victory verdadeiro'),
    9: dict(type='pubs', target=3, time_limit=900,
            text='Domine 3 pubs antes do tempo acabar (vitória: owned pubs, param 12, maior que 2; GameOverTimeLimit no arquivo — limite de 15 min é adaptação nossa). Cair para menos de 2 pubs depois de dominar é derrota no original (gatilho 20).',
            source='confirmado: param 12>2 vitória, param 12<2 derrota, GameOverTimeLimit; duração adaptada'),
    10: dict(type='trash', target=10,
             text='Quebre/saqueie 10 prédios para passar o rival no placar (vitória original por score, param 13, maior que 99; score completo não modelado, vale a destruição).',
             source='adaptado: Param equipe1 param13>99 -> Victory; contador nosso'),
    11: dict(type='area', sectors=[39, 15],
             text='Leve toda a sua torcida para a área dos setores 39/15 (gatilho 31). No original a vitória é pela taça (CupOwnerStatus) — taça não modelada, vale a área.',
             source='adaptado: TeamInSector secs 39,15; CupOwnerStatus sem mecânica'),
}
STORY_KIND = {'HLUnitLeader': 'leader', 'HLUnitRat': 'rat',
              'HLUnitRaver': 'raver', 'HLUnitHool': 'hool',
              'HLUnitBiker': 'biker', 'HLUnitBulch': 'bulch',
              'HLUnitSupporter': 'supporter', 'HLUnitChick': 'chick',
              'HLUnitSuit': 'supporter'}


def story_units(objs, logix):
    """Unidades originais da fase: equipe 1 = jogador, 2 (e 4) = rival CPU,
    MEUnit = polícia (equipe 3 no UnitInfo). Inocentes (HLUnit equipe 0),
    motoristas, donos de loja e condutores ficam fora — declarado."""
    units = []
    for o in objs:
        kind = STORY_KIND.get(o['cls'])
        if not kind or 'team' not in o:
            continue
        owner = 'p1' if o['team'] == 1 else 'p2' if o['team'] in (2, 4) else None
        if owner:
            units.append(dict(owner=owner, kind=kind,
                              x=o['gx'] * 20 + 10, y=o['gy'] * 10 + 5))
    R = records(logix)
    for i, r in enumerate(R[:-1]):
        if r['cls'] != 'MEUnit':
            continue
        q = R[i + 1]['payload']
        if R[i + 1]['cls'] != 'UnitInfo' or len(q) < 36:
            continue
        gx, gy = struct.unpack_from('>II', q, 0)
        if gx <= 4096 and gy <= 4096:
            units.append(dict(owner='police', kind='police',
                              x=gx * 20 + 10, y=gy * 10 + 5))
    return units


def story_objective(num, sector_grid, gw, gh):
    obj = dict(STORY_OBJECTIVES[num])
    if obj['type'] in ('area', 'bus', 'busarea'):
        cells = [[x, y] for y in range(gh) for x in range(gw)
                 if sector_grid[y][x] in obj['sectors']]
        obj['cells'] = cells
        if cells:
            obj['center'] = [sum(c[0] for c in cells) // len(cells) * 20 + 10,
                             sum(c[1] for c in cells) // len(cells) * 10 + 5]
            obj['bbox'] = [min(c[0] for c in cells) * 20,
                           min(c[1] for c in cells) * 10,
                           max(c[0] for c in cells) * 20 + 20,
                           max(c[1] for c in cells) * 10 + 10]
    return obj


def build_menu(pack):
    """Menu no layout original (pedido do Diego, 18 dez 2026).

    Recria — sem usar os prints dele como asset — fundo vermelho com mapa,
    título, botões-pílula e painel-escudo a partir dos arquivos de menu da
    cópia original: mnback1024.bmp (mapa em tons de cinza; o vermelho é o
    tint do menu), mnbt*c.bmp (formas dos botões), máscaras .a13 MNBT*
    (ícones/contornos), mntmp.bmp (forma do escudo), MNSEASON/mnphead/
    mnpriot.a13 (arte dos painéis) e mncredits.bmp (Sobre). Os rótulos
    ingleses das máscaras são substituídos pelos nomes em português:
    Torcida, História, Briga MP, Opções e Sobre.
    """
    out = os.path.join(OUT, 'menu')
    os.makedirs(out, exist_ok=True)

    def bmp(name):
        return Image.open(io.BytesIO(pack[name])).convert('RGBA')

    def a13(name):
        d = pack[name]
        assert d[:4] == b'AI13', name
        hsz, dsz, w, h = struct.unpack_from('>4I', d, 8)
        assert dsz == w * h and hsz + dsz <= len(d), name
        return Image.frombytes('L', (w, h), d[hsz:hsz + dsz])

    def font(size):
        for path in ('/usr/share/fonts/truetype/noto/NotoSans-CondensedBold.ttf',
                     '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'):
            if os.path.exists(path):
                return ImageFont.truetype(path, size)
        return ImageFont.load_default()

    def save(im, name, quality=None):
        path = os.path.join(out, name)
        if name.endswith('.jpg'):
            im.convert('RGB').save(path, quality=quality or 88, optimize=True)
        else:
            im.save(path, optimize=True)
        return 'data/menu/' + name

    files = {}
    back = bmp('mnback1024.bmp').convert('L')
    # Fundo: mapa original com o tint vermelho do menu + faixa clara do
    # título, como nos prints (o BMP sozinho é cinza).
    bg = Image.new('RGB', back.size)
    bp, gp = back.load(), bg.load()
    for y in range(back.height):
        for x in range(back.width):
            lum = bp[x, y]
            r, g, b = 92 + lum * 0.72, 10 + lum * 0.17, 12 + lum * 0.17
            if 76 <= y < 178:  # faixa do título
                r = r * 0.18 + 218 * 0.82
                g = g * 0.18 + 216 * 0.82
                b = b * 0.18 + 212 * 0.82
            gp[x, y] = (min(255, int(r)), min(255, int(g)), min(255, int(b)))
    files['background'] = save(bg, 'background.jpg')

    # Título HOOLIGANS / STORM OVER EUROPE.
    title = Image.new('RGBA', (820, 168), (0, 0, 0, 0))
    td = ImageDraw.Draw(title)
    td.text((410, 4), 'HOOLIGANS', font=font(104), anchor='ma',
            fill=(12, 12, 14, 255))
    td.rectangle((118, 116, 702, 158), fill=(178, 18, 24, 255))
    td.text((410, 121), 'S T O R M   O V E R   E U R O P E', font=font(34),
            anchor='ma', fill=(255, 255, 255, 255))
    files['title'] = save(title, 'title.png')

    # Escudo: forma de mntmp.bmp (magenta = interior, preto = borda)
    # preenchida com o mapa claro; fora da forma fica transparente.
    tmp = bmp('mntmp.bmp').resize((710, 760), Image.NEAREST)
    interior = Image.new('L', tmp.size, 0)
    border = Image.new('L', tmp.size, 0)
    ip, bp2, tp = interior.load(), border.load(), tmp.load()
    for y in range(tmp.height):
        for x in range(tmp.width):
            r, g, b, _a = tp[x, y]
            if r > 200 and g < 80 and b > 200:
                ip[x, y] = 255
            elif r < 45 and g < 45 and b < 45:
                bp2[x, y] = 255
    tex = ImageOps.fit(back, tmp.size).point(lambda v: 196 + v // 5)
    # A borda é só o contorno do interior (o preto fora da forma no BMP é
    # fundo, não parte do escudo).
    border = ImageChops.subtract(
        interior.filter(ImageFilter.MaxFilter(17)), interior)
    shield = Image.new('RGBA', tmp.size, (0, 0, 0, 0))
    shield.paste(Image.merge('RGBA', (tex, tex, tex,
                                      Image.new('L', tmp.size, 255))),
                 (0, 0), interior)
    shield.paste(Image.new('RGBA', tmp.size, (8, 8, 10, 255)), (0, 0), border)
    files['shield'] = save(shield, 'shield.png')

    # Botões-pílula: forma mnbt*c.bmp + ícone da máscara MNBT*.a13, com o
    # rótulo em português redesenhado (normal = cinza, ativo = branco).
    buttons = [
        ('torcida', 'TORCIDA', 'mnbtidc.bmp', 'MNBTID.a13'),
        ('historia', 'HISTÓRIA', 'mnbtseasonc.bmp', 'MNBTSEASON.a13'),
        ('briga', 'BRIGA MP', 'mnbtriotc.bmp', 'MNBTRIOT.a13'),
        ('opcoes', 'OPÇÕES', 'mnbtoptionc.bmp', 'MNBTOPTION.a13'),
        # Sobre ocupa o lugar do EXIT, mas sem o ícone R.I.P.: usa a cabeça.
        ('sobre', 'SOBRE', 'mnbtexitc.bmp', 'MNBTID.a13'),
    ]
    files['buttons'] = {}
    for key, label, shape_name, mask_name in buttons:
        shape = bmp(shape_name)
        mask = a13(mask_name)
        icon = mask.crop((0, 0, min(50, mask.width), mask.height))
        for state, base in (('normal', 205), ('active', 252)):
            canvas = Image.new('RGBA', (526, 108), (0, 0, 0, 0))
            form = Image.new('L', shape.size, 0)
            fp, sp = form.load(), shape.load()
            for y in range(shape.height):
                for x in range(shape.width):
                    r, g, b, _a = sp[x, y]
                    if not (r > 200 and g < 80 and b > 200):
                        fp[x, y] = 255
            form = form.resize((shape.width * 2, 108), Image.NEAREST)
            texture = ImageOps.fit(back, form.size).point(
                lambda v, base=base: max(0, min(255, base - 28 + v // 9)))
            canvas.paste(Image.merge('RGBA', (texture, texture, texture,
                                              Image.new('L', form.size, 255))),
                         (0, 0), form)
            edge = ImageChops.subtract(form, form.filter(ImageFilter.MinFilter(7)))
            canvas.paste(Image.new('RGBA', form.size, (10, 10, 12, 255)),
                         (0, 0), edge)
            icon_big = icon.resize((icon.width * 2, 108), Image.NEAREST)
            ink = (12, 12, 14, 255) if state == 'active' else (70, 70, 74, 255)
            canvas.paste(Image.new('RGBA', icon_big.size, ink), (0, 0), icon_big)
            d = ImageDraw.Draw(canvas)
            d.text((128, 54), label, font=font(40), anchor='lm', fill=ink)
            files['buttons'][key + '_' + state] = save(
                canvas, f'button-{key}-{state}.png')

    # Arte de cada painel (decorativa, atrás do conteúdo rolável).
    files['panels'] = {}

    def panel_art(name, draw_fn):
        art = Image.new('RGBA', (710, 520), (0, 0, 0, 0))
        draw_fn(art)
        files['panels'][name] = save(art, f'panel-{name}.png')

    def art_torcida(art):
        head = a13('mnphead.a13').resize((470, 503), Image.NEAREST)
        art.paste(Image.new('RGBA', head.size, (120, 16, 20, 42)),
                  (220, 8), head)

    def art_historia(art):
        season = a13('MNSEASON.a13').crop((14, 12, 341, 184))
        season = season.resize((654, 344), Image.NEAREST)
        art.paste(Image.new('RGBA', season.size, (128, 20, 24, 88)),
                  (28, 18), season)
        d = ImageDraw.Draw(art)
        d.rectangle((28, 18, 681, 361), outline=(20, 20, 22, 150), width=4)

    def art_briga(art):
        riot = a13('mnpriot.a13').resize((710, 760), Image.NEAREST)
        art.paste(Image.new('RGBA', riot.size, (120, 16, 20, 34)),
                  (0, -120), riot)

    def art_opcoes(art):
        wrench = a13('MNBTOPTION.a13').crop((0, 0, 58, 54))
        wrench = wrench.resize((348, 324), Image.NEAREST)
        art.paste(Image.new('RGBA', wrench.size, (120, 16, 20, 40)),
                  (330, 120), wrench)
        d = ImageDraw.Draw(art)
        for i, y in enumerate((110, 190, 270)):
            d.line((70, y, 430, y), fill=(30, 30, 34, 70), width=5)
            d.ellipse((150 + i * 70, y - 13, 176 + i * 70, y + 13),
                      fill=(178, 18, 24, 110))

    def art_sobre(art):
        credits = bmp('mncredits.bmp')
        credits = ImageOps.fit(credits, (640, 420))
        art.paste(credits, (35, 28))
        d = ImageDraw.Draw(art)
        d.rectangle((35, 28, 674, 447), outline=(12, 12, 14, 255), width=6)

    panel_art('torcida', art_torcida)
    panel_art('historia', art_historia)
    panel_art('briga', art_briga)
    panel_art('opcoes', art_opcoes)
    panel_art('sobre', art_sobre)

    # Folha de conferência visual dos assets gerados.
    check = Image.new('RGB', (900, 760), (150, 18, 22))
    check.paste(bg.resize((440, 330)), (12, 12))
    check.paste(title.resize((410, 84)), (466, 12),
                title.resize((410, 84)))
    check.paste(shield.resize((222, 238)), (466, 108),
                shield.resize((222, 238)))
    y = 356
    for key, _label, _s, _m in buttons:
        for x, state in ((12, 'normal'), (466, 'active')):
            im = Image.open(os.path.join(out, f'button-{key}-{state}.png'))
            im = im.resize((422, 87))
            check.paste(im, (x, y), im)
        y += 80
    files['check'] = save(check, 'menu-check.png')
    log(f"menu: fundo/título/escudo, {len(buttons)} botões ×2 estados e "
        f"5 artes de painel em data/menu/")
    return dict(files=files, sources=[
        'mnback1024.bmp', 'mntmp.bmp', 'mnbtidc.bmp', 'mnbtseasonc.bmp',
        'mnbtriotc.bmp', 'mnbtoptionc.bmp', 'mnbtexitc.bmp', 'MNBTID.a13',
        'MNBTSEASON.a13', 'MNBTRIOT.a13', 'MNBTOPTION.a13', 'MNSEASON.a13',
        'mnphead.a13', 'mnpriot.a13', 'mncredits.bmp'],
        labels=['Torcida', 'História', 'Briga MP', 'Opções', 'Sobre'])

def build_hud(pack):
    """HUD dentro do jogo (pedido do Diego, 18 dez 2026).

    Retratos por tipo dos arquivos originais ifupNN.bmp (enum de tipo do
    Logix: rat 01, raver 02, supporter 03, police 05, biker 07, bulch 09,
    leader 10, hooligan 12) e ícones circulares do menu radial
    brck/loot/att (+ variantes lght) com magenta = transparente.
    As molduras metálicas/faixas laranja/contadores do HUD são CSS
    inspirado nos prints; nenhum print do Diego vira asset.
    """
    out = os.path.join(OUT, 'hud')
    os.makedirs(out, exist_ok=True)

    def bmp(name):
        return Image.open(io.BytesIO(pack[name])).convert('RGBA')

    def save(im, name):
        im.save(os.path.join(out, name), optimize=True)
        return 'data/hud/' + name

    files = {}
    portraits = {
        'leader': 'ifup10.bmp', 'rat': 'ifup01.bmp', 'raver': 'ifup02.bmp',
        'hool': 'ifup12.bmp', 'biker': 'ifup07.bmp', 'bulch': 'ifup09.bmp',
        'supporter': 'ifup03.bmp', 'police': 'ifup05.bmp', 'riot': 'ifup06.bmp', 'owner': 'ifup03.bmp', 'chick': 'ifup11.bmp',
    }
    files['portraits'] = {}
    for kind, src in portraits.items():
        im = bmp(src)
        # retrato original 50x93 sobre preto: recorta o rosto/ombros
        im = im.crop((4, 0, im.width - 4, min(42, im.height)))
        if im.size != (42, 42):  # ifup11 (chick) é mais estreito: completa sem deformar
            canvas = Image.new('RGBA', (42, 42), (0, 0, 0, 255))
            canvas.alpha_composite(im, ((42 - im.width) // 2, 0)); im = canvas
        files['portraits'][kind] = save(im, f'portrait-{kind}.png')
    icons = {
        'brick': 'brck.bmp', 'brick-light': 'brcklght.bmp',
        'loot': 'loot.bmp', 'loot-light': 'lootlght.bmp',
        'thrash': 'att.bmp', 'thrash-light': 'attlght.bmp',
    }
    files['icons'] = {}
    for key, src in icons.items():
        im = bmp(src)
        px = im.load()
        for y in range(im.height):
            for x in range(im.width):
                r, g, b, _a = px[x, y]
                if r > 200 and g < 80 and b > 200:
                    px[x, y] = (0, 0, 0, 0)
        files['icons'][key] = save(im, f'icon-{key}.png')
    # folha de conferência visual
    check = Image.new('RGB', (len(portraits) * 64, 150), (18, 18, 20))
    d = ImageDraw.Draw(check)
    for i, kind in enumerate(portraits):
        im = Image.open(os.path.join(out, f'portrait-{kind}.png'))
        check.paste(im, (i * 64 + 7, 6), im)
        d.text((i * 64 + 7, 72), kind, fill=(255, 180, 80))
    for i, key in enumerate(icons):
        im = Image.open(os.path.join(out, f'icon-{key}.png')).resize((58, 58), Image.NEAREST)
        bg = Image.new('RGBA', (58, 58), (242, 150, 30, 255))
        bg.alpha_composite(im)
        check.paste(bg, (i * 64 + 3, 88), bg)
    # emoticon DRUNK original (manual EMOTICONS): drunkicn0002-0010,
    # magenta = transparente; sem animação corporal de bêbado nos U0xx
    drunk = {}
    for n in range(2, 11):
        src = f'drunkicn{n:04d}.bmp'
        im = bmp(src)
        px = im.load()
        for y in range(im.height):
            for x in range(im.width):
                r, g, b, _a = px[x, y]
                if r > 200 and g < 80 and b > 200:
                    px[x, y] = (0, 0, 0, 0)
        drunk[str(n)] = save(im, f'drunk-{n}.png')
    files['drunk'] = drunk
    # ícone original de canto (ibtchant.gif do manual do jogo, 29x29):
    # botão Chant do radial; não existe bmp equivalente no Hooligans.x13
    chant_src = os.path.join(GAME, 'Manual', 'Images', 'ibtchant.gif')
    chant = Image.open(chant_src).convert('RGBA')
    px = chant.load()
    for y in range(chant.height):
        for x in range(chant.width):
            r, g, bl, _a = px[x, y]
            if r > 200 and g < 80 and bl > 200:
                px[x, y] = (0, 0, 0, 0)
    files['chant'] = save(chant, 'icon-chant.png')
    # ícone original de break-in (ibtbreakin.gif do manual, 29x29)
    brk = Image.open(os.path.join(GAME, 'Manual', 'Images', 'ibtbreakin.gif')).convert('RGBA')
    px = brk.load()
    for y in range(brk.height):
        for x in range(brk.width):
            r, g, bl, _a = px[x, y]
            if r > 200 and g < 80 and bl > 200:
                px[x, y] = (0, 0, 0, 0)
    files['breakin'] = save(brk, 'icon-breakin.png')
    # ícone original da taça (cup.gif do manual, emoticon CUP)
    cup = Image.open(os.path.join(GAME, 'Manual', 'Images', 'cup.gif')).convert('RGBA')
    px = cup.load()
    for y in range(cup.height):
        for x in range(cup.width):
            r, g, bl, _a = px[x, y]
            if r > 200 and g < 80 and bl > 200:
                px[x, y] = (0, 0, 0, 0)
    files['cup'] = save(cup, 'icon-cup.png')
    files['check'] = save(check, 'hud-check.png')
    log(f"hud: {len(portraits)} retratos ifup*, {len(icons)} ícones "
        f"brck/loot/att e {len(drunk)} emoticons drunkicn em data/hud/")
    return dict(files=files, sources=sorted(set(
        list(portraits.values()) + list(icons.values()) +
        [f'drunkicn{int(n):04d}.bmp' for n in drunk])),
        portraits=sorted(portraits), icons=sorted(icons),
        drunk=sorted(drunk, key=int), chant='ibtchant.gif')


def main():
    t0 = time.time()
    os.makedirs(os.path.join(OUT, 'maps'), exist_ok=True)
    if not os.path.exists(os.path.join(HDATA, 'sprites', 'sprites.json')):
        log('sprites do v3 não encontrados; a extrair de resource.x13 (pode demorar)…')
        import hooligans_extract as hx
        hx.export_bmp_wav = lambda files, out, tag: None
        os.makedirs(HDATA, exist_ok=True)
        hx.export_sprites(GAME, HDATA)
    S = compose.Sprites(HDATA)

    resfiles = x13.load(os.path.join(GAME, 'resource.x13'))
    hg = {n[:-4].lower(): hgtmod.parse_hgt(b) for n, b in resfiles.items()
          if n.lower().endswith('.hgt')}
    g13names = {n[:-4].lower() for n in resfiles if n.lower().endswith('.g13')}
    bmpnames = {n[:-4].lower() for n in resfiles if n.lower().endswith('.bmp')}
    del resfiles

    atlas = Atlas()
    # animações das unidades
    anims = {}
    for kind, code in UNIT_CODES.items():
        d = {}
        for k, v in S.an.items():
            if re.fullmatch(code + r'[A-Z]\d', k) and k[4] in UNIT_ACTIONS:
                d[k[4:]] = [[atlas.add(S.at[ai].crop((sx, sy, sx + w, sy + h))), ox, oy]
                            for ai, sx, sy, w, h, ox, oy in v]
        anims[kind] = d
        log(f'unidade {kind} ({code}): {len(d)} animações')

    mp_files = []
    for path in glob.glob(os.path.join(GAME, 'MPlevel', '*.x13')):
        m = re.search(r'(\d+)\.x13$', os.path.basename(path), re.I)
        mp_files.append((int(m.group(1)), path, 'mp'))
    mp_files.sort()
    assert [n for n, _, _ in mp_files] == [1, 2, 3, 4, 5, 6, 7], mp_files
    story_files = []
    for path in glob.glob(os.path.join(GAME, 'level', '*.x13')):
        m = re.search(r'(\d+)\.x13$', os.path.basename(path), re.I)
        story_files.append((int(m.group(1)), path, 'st'))
    story_files.sort()
    assert [n for n, _, _ in story_files] == list(range(1, 12)), story_files

    maps, manifest_maps = [], []
    story_maps, manifest_story = [], []
    for num, path, kind in mp_files + story_files:
        files = x13.load(path)
        title, tint, slots = parse_slots(files['Level'])
        gw, gh, walk, water, terrain, sector_grid = km_data(files['Logix'])
        ground, (tw, th, ntiles) = stitch(files['Map'], files)
        map_px = [tw * 40, th * 40]
        assert (gw * 20, gh * 10) == tuple(map_px), (title, gw, gh, map_px)
        table = hgtmod.logix_resource_table(files['Logix'])
        rdefs = hgtmod.resource_defs(files['ResourceSet'])
        objs = parse_logix_objects(files['Logix'], table, hg, rdefs, g13names, bmpnames)
        if kind == 'st' and num == 1 and not any(
                o['cls'] == 'HLTPushableThing' for o in objs):
            # container verde da fase 1 (Diego): o sprite Move840 existe
            # nos arquivos; posicionado perto do spawn rival para o
            # bulch rival empurrar. Posição nossa, declarada.
            import copy as _copy
            _f2 = x13.load(os.path.join(GAME, 'level', 'level2.x13'))
            _t2 = hgtmod.logix_resource_table(_f2['Logix'])
            _r2 = hgtmod.resource_defs(_f2['ResourceSet'])
            _objs2 = parse_logix_objects(_f2['Logix'], _t2, hg, _r2,
                                         g13names, bmpnames)
            _tpl = next((o for o in _objs2
                         if o['cls'] == 'HLTPushableThing' and 'gfx' in o), None)
            if _tpl is not None:
                _box = _copy.deepcopy(_tpl)
                _box['gx'] = max(2, slots[2]['x'] // 20 + 4)
                _box['gy'] = max(2, slots[2]['y'] // 10 + 2)
                objs.append(_box)
        for o in objs:
            if 'gfx' in o:
                # jogáveis (pub/loja/loja de armas) são sempre runtime:
                # algumas lojas de armas são baixas e ficariam coladas
                # no fundo, sem porta/click (27 no total nos mapas MP)
                # HLTCar cenário (não-bronze) também fica runtime:
                # desenhado na ordem Y como os outros props, sem
                # colar no fundo (unidade atrás do carro some certo)
                o['rt'] = (compose.needs_runtime(o, S)
                           or classify(o, kind + str(num)) != 'prop'
                           or o['cls'] == 'HLTCar')
                # cache de camadas/bbox (fundo, pilhas, props e acesso)
                o['_ax'], o['_ay'] = o['gx'] * 20 + 10, o['gy'] * 10 + 5
                o['_lay'] = compose.object_layers(o, S)
                if o['_lay']:
                    o['_bb'] = [min(o['_ax'] + lx for _, lx, _ in o['_lay']),
                                min(o['_ay'] + ly for _, _, ly in o['_lay']),
                                max(o['_ax'] + lx + im.size[0]
                                    for im, lx, _ in o['_lay']),
                                max(o['_ay'] + ly + im.size[1]
                                    for im, _, ly in o['_lay'])]

        # pegada dos edifícios fora da máscara andável (ver
        # footprint_cells): bloqueia antes do acesso/portas/spawns,
        # para a face de saque ser medida com piso livre de verdade
        # e a porta nascer fora da pegada, alcançável pela frente.
        footprint = set()
        coll = []  # polígonos diagonais de colisão (0.7.5)
        for o in objs:
            if 'gfx' not in o or not o.get('_lay'):
                continue
            # estruturas grandes sem classe de edifício (estação/telhado,
            # galpões loods): pegada profunda, telhado não é acessível (Diego)
            low = str(o.get('res', '')).lower()
            structure = any(k in low for k in
                            ('stationlvl', 'stationloods', 'treinloods',
                             'havenloods', 'busstation',
                             'gasstationsides', 'minigarage'))
            if not building_kind(o) and not structure:
                continue
            if structure and o.get('_bb'):
                base = list(o['_bb'])
                footprint |= footprint_cells(base, o.get('dir', 0), gw, gh,
                                             depth=180)
                coll.append(footprint_polygon(base, o.get('dir', 0), depth=180))
                continue
            im, lx, ly = o['_lay'][0]
            base = [o['_ax'] + lx, o['_ay'] + ly,
                    o['_ax'] + lx + im.size[0], o['_ay'] + ly + im.size[1]]
            footprint |= footprint_cells(base, o.get('dir', 0), gw, gh)
            coll.append(footprint_polygon(base, o.get('dir', 0)))
        # estruturas só-de-tile (estação STATION NOORD da fase 1):
        # pegada visual completa fora da máscara andável
        tile_structure = tile_structure_cells(kind + str(num), gw, gh)
        footprint |= tile_structure
        coll.extend(TILE_STRUCTURE_POLYGONS.get(kind + str(num), []))
        km_walk = walk  # máscara KM pura; a pegada vai como polígono em coll
        walk_grid = [list(row) for row in walk]
        footprint_blocked = 0
        for gx, gy in footprint:
            if walk_grid[gy][gx] == '1':
                walk_grid[gy][gx] = '0'
                footprint_blocked += 1
        walk = [''.join(row) for row in walk_grid]
        footprint_walkable = sum(1 for gx, gy in footprint
                                 if walk[gy][gx] == '1')

        # fundo: água KM por baixo dos tiles transparentes (como no v3) + tiles + objetos baixos
        canvas = Image.new('RGBA', tuple(map_px), (25, 25, 25, 255))
        if water:
            d = ImageDraw.Draw(canvas)
            for (x, y) in water:
                d.rectangle([x * 20, y * 10, x * 20 + 19, y * 10 + 9], fill=(42, 106, 143, 255))
        canvas.alpha_composite(ground)
        baked = 0
        for o in sorted((o for o in objs if 'gfx' in o and not o.get('rt')),
                        key=lambda o: (o['gy'], o['gx'])):
            x, y = o['gx'] * 20 + 10, o['gy'] * 10 + 5
            for im, lx, ly in o['_lay']:
                if x + lx + im.size[0] > 0 and y + ly + im.size[1] > 0 and x + lx < map_px[0] and y + ly < map_px[1]:
                    canvas.paste(im, (x + lx, y + ly), im)
            baked += 1
        bg_name = f'maps/{kind}{num}.jpg'
        canvas.convert('RGB').save(os.path.join(OUT, bg_name), 'JPEG', quality=84)

        # Pilhas de tijolos/entulho (BrickB701-bricks20..27): continuam
        # coladas no fundo como antes; aqui só exportamos a posição para a
        # mecânica Brickturret do manual (torre de tijolos).
        bricks = []
        for o in objs:
            res = str(o.get('res', ''))
            if not re.fullmatch(r'BrickB701-bricks2[0-7]', res):
                continue
            ax, ay = o['gx'] * 20 + 10, o['gy'] * 10 + 5
            lay = o.get('_lay', [])
            if lay:
                bb = [min(ax + lx for _, lx, _ in lay),
                      min(ay + ly for _, _, ly in lay),
                      max(ax + lx + im.size[0] for im, lx, _ in lay),
                      max(ay + ly + im.size[1] for im, _, ly in lay)]
            else:
                bb = [ax - 24, ay - 18, ax + 24, ay + 10]
            # Violent Forces tem 2 pilhas totalmente fora do mapa (como
            # pubs/lojas já excluídos): exporta o dado original, mas marca
            # playable=False para não virarem torre inalcançável.
            playable = bb[2] > 0 and bb[0] < map_px[0] and bb[3] > 0 and bb[1] < map_px[1]
            bricks.append(dict(id=o.get('id'), x=ax, y=ay, res=res, bb=bb, r=56,
                               playable=playable))
        bricks.sort(key=lambda b: (b['y'], b['x']))

        # objetos runtime (altos / jogáveis), ordenados por Y no cliente
        props, excluded = [], []
        for o in sorted((o for o in objs if 'gfx' in o and o.get('rt')),
                        key=lambda o: (o['gy'], o['gx'])):
            ax, ay = o['gx'] * 20 + 10, o['gy'] * 10 + 5
            lay = o['_lay']
            if not lay:
                continue
            x0 = min(ax + lx for _, lx, _ in lay); x1 = max(ax + lx + im.size[0] for im, lx, _ in lay)
            y0 = min(ay + ly for _, _, ly in lay); y1 = max(ay + ly + im.size[1] for im, _, ly in lay)
            t = classify(o, kind + str(num))
            inside = x1 > 0 and y1 > 0 and x0 < map_px[0] and y0 < map_px[1]
            if not inside:
                if t in ('pub', 'shop', 'weapon', 'building'):
                    excluded.append(dict(cls=o['cls'], res=o.get('res'), gx=o['gx'], gy=o['gy'],
                                         motivo='bbox totalmente fora do mapa'))
                continue
            e = dict(id=o.get('id'), t=t, ax=ax, ay=ay, res=o.get('res'),
                     L=[[atlas.add(im), lx, ly] for im, lx, ly in lay],
                     bb=[x0, y0, x1, y1])
            if building_kind(o):
                e['kind'] = building_kind(o)
            if t in ('pub', 'shop', 'weapon', 'building'):
                e['dir'] = o.get('dir', 0)
                if o.get('name'):
                    e['name'] = o['name']
                st = state_names(o['gfx'][0][0])
                if st:
                    sts = []
                    for n in st:
                        f = S.frame(n, 'g')
                        if f:
                            sts.append([atlas.add(f[0]), f[1] + o['gfx'][0][1], f[2] + o['gfx'][0][2]])
                    if len(sts) == 4:
                        e['S'] = sts
                # base do sprite principal + acesso à fachada: furtável/
                # dominável só com face para piso plano (access_metrics).
                # A porta fica no meio do segmento livre da fachada,
                # ajustada para célula andável da máscara de colisão.
                im, lx, ly = lay[0]
                bx0, by0 = ax + lx, ay + ly
                bx1, by1 = bx0 + im.size[0], by0 + im.size[1]
                e['base'] = [bx0, by0, bx1, by1]
                acc = access_metrics(o, e['base'], walk, gw, gh, objs)
                e['access'] = acc['access']
                e['access_seg'] = acc['seg']
                e['access_cover'] = acc['cover']
                e['access_front'] = acc['front']
                if acc['access'] and acc['door_point']:
                    door_x, door_y = acc['door_point']
                else:
                    door_x, door_y = (bx0 + bx1) // 2, by1 + 10
                door_x = min(max(door_x, 10), map_px[0] - 10)
                door_y = min(max(door_y, 10), map_px[1] - 10)
                if acc['access']:
                    dx, dy, adj = snap_walk(walk, gw, gh, door_x, door_y)
                else:
                    dx, dy, adj = door_x, door_y, False
                e['door'] = [dx, dy]
                e['door_adj'] = adj
            props.append(e)

        # prévia: fundo + objetos runtime por cima, reduzido
        prev = canvas.copy()
        for e in props:
            for fidx, lx, ly in e['L']:
                im = atlas.frames[fidx]
                prev.paste(im, (e['ax'] + lx, e['ay'] + ly), im)
        pw = 520
        prev.convert('RGB').resize((pw, max(1, round(pw * map_px[1] / map_px[0]))),
                                   Image.LANCZOS).save(
            os.path.join(OUT, f'maps/{kind}{num}_prev.jpg'), 'JPEG', quality=80)
        # minimapa original, se existir (referência; o jogo usa a prévia)
        if 'minimap.g13' in files:
            mm, _ = g13_to_image(files['minimap.g13'])
            if mm:
                mm.save(os.path.join(OUT, f'maps/{kind}{num}_minimap.png'))

        # spawns por posição de slot: 1,2,4,5 jogadores; 3 polícia; 0 neutros
        def spawn_of(idx):
            s = slots[idx]
            x, y, adj = snap_walk(walk, gw, gh, s['x'], s['y'])
            return dict(x=x, y=y, orig=[s['x'], s['y']], adj=adj, cash=s['cash'],
                        slot_name=s['name'], slot_cls=s['cls'])
        if kind == 'mp':
            spawns = [spawn_of(i) for i in (1, 2, 4, 5)]
        else:
            # História: slot 1 = Player, 2 = Bot rival, 3 = Police
            spawns = [spawn_of(i) for i in (1, 2, 1, 2)]
        police = spawn_of(3)
        pubs = [p for p in props if p['t'] == 'pub']
        shops = [p for p in props if p['t'] == 'shop']
        weapons = [p for p in props if p['t'] == 'weapon']
        buildings = [p for p in props if p['t'] == 'building']
        entry = dict(
            id=f'{kind}{num}', num=num, file=os.path.basename(path),
            title=title or f'Fase {num}', tint=tint,
            map_px=map_px, grid=dict(w=gw, h=gh), walk=km_walk,
            coll=[[list(pt) for pt in poly] for poly in coll],
            bg=bg_name, prev=f'maps/{kind}{num}_prev.jpg',
            spawns=spawns, police=police, neutral=spawn_of(0) if slots else None,
            props=props, bricks=bricks, table_size=len(table), tiles=ntiles)
        if kind == 'st':
            entry['story'] = True
            entry['teams'] = [dict(name=slots[i]['name'], cls=slots[i]['cls'],
                                   cash=slots[i]['cash'])
                              for i in (0, 1, 2, 3) if i < len(slots)]
            entry['units'] = story_units(objs, files['Logix'])
            entry['objective'] = story_objective(num, sector_grid, gw, gh)
            story_maps.append(entry)
        else:
            maps.append(entry)
        comps = walk_components(walk, gw, gh)
        (manifest_story if kind == 'st' else manifest_maps).append(dict(
            id=f'{kind}{num}', title=title, map_px=map_px, grid=[gw, gh],
            walk_cells=sum(r.count('1') for r in walk),
            walk_components=comps, objects=len(objs),
            baked=baked, runtime=len(props), pubs=len(pubs), shops=len(shops),
            pubs_accessible=sum(1 for p in pubs if p.get('access')),
            shops_accessible=sum(1 for p in shops if p.get('access')),
            weapons=len(weapons),
            cars=sum(1 for p in props if p['t'] == 'car'),
            vehicles_scenario=sum(1 for p in props
                              if p['t'] == 'prop'
                              and str(p.get('res', '')).startswith('Vehicle')
                              and p.get('res') != 'Vehicle022-manta'),
            weapons_accessible=sum(1 for p in weapons if p.get('access')),
            buildings=len(buildings),
            buildings_accessible=sum(1 for p in buildings
                                     if p.get('access')),
            footprint_cells=len(footprint),
            footprint_blocked=footprint_blocked,
            footprint_walkable=footprint_walkable,
            tile_structure_cells=len(tile_structure),
            tile_structure_walkable=sum(
                1 for gx, gy in tile_structure if walk[gy][gx] == '1'),
            terrain=terrain,
            bricks=len(bricks),
            bricks_playable=sum(1 for b in bricks if b['playable']),
            spawns=[[s['x'], s['y']] for s in spawns],
            spawn_adj=[s['adj'] for s in spawns], police=[police['x'], police['y']],
            excluded_playable=excluded,
            bg_kb=os.path.getsize(os.path.join(OUT, bg_name)) // 1024,
            story_units=(len(entry['units']) if kind == 'st' else None),
            objective=(entry['objective']['type'] if kind == 'st' else None)))
        log(f"{kind}{num} {title}: {map_px[0]}x{map_px[1]} grade {gw}x{gh} "
            f"andável {sum(r.count('1') for r in walk)} células "
            f"(componentes {comps}) "
            f"objetos {len(objs)} (colados {baked}, runtime {len(props)}) "
            f"pubs {sum(1 for p in pubs if p.get('access'))}/{len(pubs)} acessíveis "
            f"lojas {sum(1 for p in shops if p.get('access'))}/{len(shops)} acessíveis "
            f"armas {sum(1 for p in weapons if p.get('access'))}/{len(weapons)} acessíveis "
            f"prédios {sum(1 for p in buildings if p.get('access'))}/{len(buildings)} acessíveis "
            f"pegada {len(footprint)} células ({footprint_blocked} bloqueadas) "
            f"tijolos {len(bricks)} "
            f"(jogáveis {sum(1 for b in bricks if b['playable'])}) "
            f"excluídos {len(excluded)}")

    frames, sheet_size = atlas.pack(os.path.join(OUT, 'sprites.png'))
    # Atlas também embutido como data URI: em file:// (zip jogável), ler
    # pixels de imagem local para recolorir a camisa lança SecurityError
    # (canvas tainted) e abortava o desenho dos prédios. Data URI não
    # contamina o canvas, igual às camisas/emblemas já embutidos.
    with open(os.path.join(OUT, 'sprites.png'), 'rb') as fh:
        atlas_uri = ('data:image/png;base64,' +
                     base64.b64encode(fh.read()).decode())
    with open(os.path.join(OUT, 'sprites.js'), 'w') as f:
        van_frame = None
        for _m in maps + story_maps:
            for _p in _m['props']:
                if _p['t'] in ('van', 'bus') and _p.get('L'):
                    van_frame = _p['L'][0]; break
            if van_frame: break
        f.write('const MP_SPRITES=' + json.dumps(
            dict(frames=frames, anims=anims, img=atlas_uri, vanFrame=van_frame),
            separators=(',', ':')) + ';\n')
    with open(os.path.join(OUT, 'maps.js'), 'w') as f:
        f.write('const MP_MAPS=' + json.dumps(maps, separators=(',', ':')) + ';\n')
    with open(os.path.join(OUT, 'story.js'), 'w') as f:
        f.write('const MP_STORY=' + json.dumps(story_maps, separators=(',', ':')) + ';\n')
    log(f"história: {len(story_maps)} fases, story.js "
        f"{os.path.getsize(os.path.join(OUT, 'story.js')) // 1024} KB")
    log(f'atlas: {len(frames)} quadros {sheet_size} '
        f"{os.path.getsize(os.path.join(OUT, 'sprites.png')) // 1024} KB; "
        f"maps.js {os.path.getsize(os.path.join(OUT, 'maps.js')) // 1024} KB")

    # ------------------------------------------------------------ camisas
    main_pack = x13.load(os.path.join(GAME, 'Hooligans.x13'))
    shirts = []
    shirt_imgs = []
    for i in range(24):
        im = Image.open(io.BytesIO(main_pack[f'mnshirt{i:02d}.bmp'])).convert('RGBA')
        px = im.load()
        for y in range(im.size[1]):
            for x in range(im.size[0]):
                if px[x, y][:3] == (255, 0, 255):
                    px[x, y] = (0, 0, 0, 0)
        shirt_imgs.append(im)
        counts = collections.Counter(p[:3] for p in im.getdata() if p[3] > 0)
        # agrupa cores próximas (anti-alias) em baldes de 32
        buckets = collections.Counter()
        for (r, g, b), n in counts.items():
            buckets[(r // 32 * 32 + 16, g // 32 * 32 + 16, b // 32 * 32 + 16)] += n
        # cor primária: balde colorido mais comum (não preto/branco/cinzento)
        def colorful(c):
            return max(c) - min(c) > 45
        ranked = [c for c, _ in buckets.most_common() if colorful(c)]
        primary = ranked[0] if ranked else buckets.most_common(1)[0][0]
        # cor exata mais comum dentro do balde primário
        exact = max(((c, n) for c, n in counts.items()
                     if tuple(v // 32 * 32 + 16 for v in c) == primary),
                    key=lambda t: t[1])[0]
        others = [c for c, _ in buckets.most_common()
                  if c != primary and sum(abs(c[k] - primary[k]) for k in range(3)) > 90]
        secondary = others[0] if others else (255, 255, 255)
        buf = io.BytesIO()
        im.save(buf, 'PNG', optimize=True)
        shirts.append(dict(
            id=i, family=i // 4, layout=i % 4,
            name=f'{FAMILIES[i // 4]} {i % 4 + 1}',
            primary='#%02x%02x%02x' % exact,
            secondary='#%02x%02x%02x' % secondary,
            img='data:image/png;base64,' + base64.b64encode(buf.getvalue()).decode()))
    with open(os.path.join(OUT, 'shirts.js'), 'w') as f:
        f.write('const MP_SHIRTS=' + json.dumps(shirts, separators=(',', ':')) + ';\n')
    log(f"camisas: 24, shirts.js {os.path.getsize(os.path.join(OUT, 'shirts.js')) // 1024} KB")

    # ------------------------------------------------------------ emblemas
    # game/Logos/team00..21.bmp (98x98; magenta = transparente, manual I.D. Menu)
    emblems, emblem_imgs = [], []
    for i in range(22):
        path = os.path.join(GAME, 'Logos', f'team{i:02d}.bmp')
        im = Image.open(path).convert('RGBA')
        assert im.size == (98, 98), (path, im.size)
        px = im.load()
        for y in range(im.size[1]):
            for x in range(im.size[0]):
                if px[x, y][:3] == (255, 0, 255):
                    px[x, y] = (0, 0, 0, 0)
        emblem_imgs.append(im)
        buf = io.BytesIO()
        im.save(buf, 'PNG', optimize=True)
        emblems.append(dict(
            id=i, name=f'Emblema {i + 1}', file=f'team{i:02d}.bmp',
            img='data:image/png;base64,' + base64.b64encode(buf.getvalue()).decode()))
    with open(os.path.join(OUT, 'emblems.js'), 'w') as f:
        f.write('const MP_EMBLEMS=' + json.dumps(emblems, separators=(',', ':')) + ';\n')
    # folha de conferência sobre fundo escuro (transparência sem magenta)
    cols, cell_e = 6, 112
    rows = (len(emblem_imgs) + cols - 1) // cols
    sheet_e = Image.new('RGBA', (cols * cell_e, rows * (cell_e + 16)), (35, 38, 44, 255))
    draw_e = ImageDraw.Draw(sheet_e)
    for i, im in enumerate(emblem_imgs):
        x = (i % cols) * cell_e + 7
        y = (i // cols) * (cell_e + 16) + 4
        sheet_e.alpha_composite(im, (x, y))
        draw_e.text((x + 34, y + 100), f'team{i:02d}', fill=(228, 230, 234, 255))
    sheet_e.convert('RGB').save(os.path.join(OUT, 'emblems_check.png'))
    log(f"emblemas: 22, emblems.js {os.path.getsize(os.path.join(OUT, 'emblems.js')) // 1024} KB")

    # ------------------------------------------------------------ SFX
    sfx_ids = build_sfx()

    # ------------------------------------------------------------ menu
    menu = build_menu(main_pack)

    # ------------------------------------------------------------ HUD
    hud = build_hud(main_pack)

    # ------------------------------------------- conferência de recolorização
    # Mesma máscara de recolor.js (manter em sincronia).
    def is_skin(r, g, b):
        return r > 90 and r > g + 18 and g >= b - 5 and r > b + 35

    def mask(kind, r, g, b, ry):
        sat = max(r, g, b) - min(r, g, b)
        lum = (r + g + b) / 3
        if is_skin(r, g, b):
            return False
        if kind == 'leader':
            return 0.18 < ry < 0.52 and sat < 45 and 15 < lum < 215
        if kind == 'rat':
            return 0.20 < ry < 0.50 and sat < 50 and 70 < lum < 215
        if kind == 'raver':
            return 0.18 < ry < 0.52 and ((sat < 45 and lum > 110) or (g > 120 and g > r + 40))
        if kind == 'hool':
            return 0.15 < ry < 0.68 and sat < 55 and lum > 95
        if kind == 'biker':
            return 0.18 < ry < 0.52 and sat < 50 and lum < 190
        if kind == 'bulch':
            return 0.20 < ry < 0.52 and sat < 45 and 60 < lum < 200
        if kind in ('supporter', 'owner'):
            return 0.20 < ry < 0.50 and sat < 55 and 60 < lum < 215
        return False

    def recolor(im, kind, shirt):
        im = im.convert('RGBA')
        w, h = im.size
        px, sp = im.load(), shirt.load()
        for y in range(h):
            for x in range(w):
                r, g, b, a = px[x, y]
                if a < 200 or not mask(kind, r, g, b, y / h):
                    continue
                sx = int(28 + (x / max(1, w - 1)) * 42)
                sy = int(18 + (y / h) * 70)
                sr, sg, sb, sa = sp[sx, sy]
                if sa == 0:
                    continue
                lum = (r + g + b) / 3
                factor = 0.45 + (lum / 255) * 0.85
                add = lum * 0.12 if (sr > 200 and sg > 200 and sb > 200) else 0
                px[x, y] = (min(255, int(sr * factor + add)),
                            min(255, int(sg * factor + add)),
                            min(255, int(sb * factor + add)), a)
        return im

    kinds = ['leader', 'rat', 'raver', 'hool', 'biker', 'bulch', 'supporter', 'chick']
    shirt_ids = [0, 1, 5, 9, 13, 18, 22]
    cell, scale = 64, 3
    sheet = Image.new('RGBA', (len(kinds) * cell, (len(shirt_ids) + 1) * cell), (45, 45, 45, 255))
    for i, kind in enumerate(kinds):
        code = UNIT_CODES[kind]
        f = S.frame(code + 'W2', 'g', 3) or S.frame(code + 'S0', 'g', 0)
        base = f[0]
        sheet.alpha_composite(base, (i * cell + 24, 8))
        for j, sid in enumerate(shirt_ids):
            sheet.alpha_composite(recolor(base, kind, shirt_imgs[sid]),
                                  (i * cell + 24, (j + 1) * cell + 8))
    sheet.resize((sheet.width * scale, sheet.height * scale), Image.NEAREST).save(
        os.path.join(OUT, 'recolor_check.png'))
    log('recolor_check.png gerado (linha 1 = original; depois camisas '
        + ', '.join(str(s) for s in shirt_ids) + ')')

    manifest = dict(generated_from='../game (cópia original do Diego)',
                    maps=manifest_maps, story=manifest_story,
                    atlas_frames=len(frames), atlas_size=sheet_size,
                    shirts=24, emblems=22, menu=menu, hud=hud,
                    sfx=dict(count=len(sfx_ids), ids=sfx_ids,
                             excluded_music=sorted(MUSIC_EXCLUDED)))
    with open(os.path.join(OUT, 'manifest.json'), 'w') as f:
        json.dump(manifest, f, ensure_ascii=False, indent=1)
    log(f'Pronto em {time.time() - t0:.0f}s -> {OUT}')


if __name__ == '__main__':
    main()
