#!/usr/bin/env python3
"""Verifica os dados gerados contra a cópia original (../game):
7 mapas, dimensões, slots/spawns, máscara KM, pubs/lojas, pilhas de tijolos, camisas, emblemas,
SFX pontuais sem música/loops, atlas, assets do menu (5 funções)
e assets do HUD/radial (retratos ifup* e ícones de comando).
Uso: python3 build/verify_mp.py  (exit != 0 se algo falhar)"""
import base64, glob, io, json, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
GAME = os.environ.get('GAME', os.path.join(ROOT, '..', 'game'))
V3 = os.path.join(ROOT, '..', 'engine_v3')
sys.path.insert(0, os.path.join(V3, 'tools'))
sys.path.insert(0, os.path.join(ROOT, 'build'))
if os.path.isdir(os.path.join(ROOT, 'tools')):
    sys.path.insert(0, os.path.join(ROOT, 'tools'))
import x13
import hgt as hgtmod
from levelparse import parse_logix_objects
from build_mp import parse_slots, km_data, walk_components, footprint_cells
from PIL import Image

fails = []
def check(cond, msg):
    print(('PASS ' if cond else 'FAIL ') + msg)
    if not cond:
        fails.append(msg)

def load_const(file, name):
    src = open(os.path.join(ROOT, file)).read()
    assert src.startswith('const ' + name + '=')
    return json.loads(src[len('const ' + name + '='):].rstrip().rstrip(';'))

maps = load_const('data/maps.js', 'MP_MAPS')
shirts = load_const('data/shirts.js', 'MP_SHIRTS')
emblems = load_const('data/emblems.js', 'MP_EMBLEMS')
sfx = load_const('data/sounds.js', 'MP_SFX')
sprites = load_const('data/sprites.js', 'MP_SPRITES')
manifest = json.load(open(os.path.join(ROOT, 'data/manifest.json')))

check(len(maps) == 7, '7 mapas gerados')
expected = {'mp1': ('MultiMayhem', [3000, 1440]), 'mp2': ('Small Brawl', [2320, 1080]),
            'mp3': ('River Crossings', [3200, 1960]), 'mp4': ('Violent Forces', [2560, 1800]),
            'mp5': ('Island Hopping', [3200, 1600]), 'mp6': ('Mixing up', [3200, 1600]),
            'mp7': ('OperationMarket', [2320, 1160])}

mp_files = {}
for path in glob.glob(os.path.join(GAME, 'MPlevel', '*.x13')):
    n = int(re.search(r'(\d+)\.x13$', os.path.basename(path), re.I).group(1))
    mp_files[n] = path
check(sorted(mp_files) == [1, 2, 3, 4, 5, 6, 7], '7 arquivos MPlevel na cópia original')
expected_bricks = {'mp1': 9, 'mp2': 0, 'mp3': 13, 'mp4': 16,
                   'mp5': 12, 'mp6': 4, 'mp7': 4}
# acesso à fachada (face para piso plano, sem gráfico sobreposto):
# acessíveis/total por mapa, auditado visualmente com overlay
expected_shops_access = {'mp1': (29, 39), 'mp2': (9, 10), 'mp3': (59, 64),
                         'mp4': (32, 33), 'mp5': (100, 100), 'mp6': (48, 48),
                         'mp7': (51, 53)}
expected_pubs_access = {'mp1': (4, 4), 'mp2': (4, 4), 'mp3': (8, 8),
                        'mp4': (4, 4), 'mp5': (6, 6), 'mp6': (7, 8),
                        'mp7': (4, 4)}
# lojas de armas originais HLTWeaponShop: 27 no total; acessíveis pelo
# mesmo critério de fachada (1 carro de armas em OperationMarket sem acesso)
expected_weapons = {'mp1': 4, 'mp2': 1, 'mp3': 5, 'mp4': 5,
                    'mp5': 4, 'mp6': 4, 'mp7': 4}
expected_weapons_access = {'mp1': (4, 4), 'mp2': (1, 1), 'mp3': (5, 5),
                           'mp4': (5, 5), 'mp5': (4, 4), 'mp6': (4, 4),
                           'mp7': (3, 4)}
# prédios/casas genéricos saqueáveis (Diego, 18 dez 2026): todo sprite de
# edifício (casa/prédio/delegacia/bordel/dope/hotel) com o mesmo critério
# de fachada; acessíveis/total auditados no build
expected_buildings_access = {'mp1': (26, 50), 'mp2': (13, 30), 'mp3': (30, 43),
                             'mp4': (35, 42), 'mp5': (6, 6), 'mp6': (73, 74),
                             'mp7': (31, 45)}
resfiles = x13.load(os.path.join(GAME, 'resource.x13'))
hg = {n[:-4].lower(): hgtmod.parse_hgt(b)
      for n, b in resfiles.items() if n.lower().endswith('.hgt')}
g13names = {n[:-4].lower() for n in resfiles if n.lower().endswith('.g13')}
bmpnames = {n[:-4].lower() for n in resfiles if n.lower().endswith('.bmp')}
del resfiles

for m in maps:
    title, px = expected[m['id']]
    check(m['title'] == title and m['map_px'] == px, f"{m['id']} {title} {px}")
    files = x13.load(mp_files[m['num']])
    t2, tint, slots = parse_slots(files['Level'])
    check(t2 == title and len(slots) == 8, f"{m['id']} Level: título e 8 slots (ordem posicional)")
    check([s['orig'] for s in m['spawns']] ==
          [[slots[i]['x'], slots[i]['y']] for i in (1, 2, 4, 5)],
          f"{m['id']} spawns = slots Player1/2/3/4 do original")
    check(m['police']['orig'] == [slots[3]['x'], slots[3]['y']],
          f"{m['id']} spawn da polícia = slot Police do original")
    gw, gh, km_walk, _water, terrain, _sectors = km_data(files['Logix'])
    # pegada/base dos edifícios (Diego): nenhuma célula andável dentro do
    # paralelogramo atrás da fachada de prédio/loja/casa/pub/armas
    foot = set()
    for prop in m['props']:
        if prop['t'] in ('shop', 'building', 'pub', 'weapon') and prop.get('base'):
            foot |= footprint_cells(prop['base'], prop.get('dir'), gw, gh)
    walk = [''.join('0' if (x, y) in foot else km_walk[y][x]
                    for x in range(gw)) for y in range(gh)]
    walk_n = sum(r.count('1') for r in walk)
    check([gw, gh] == [m['grid']['w'], m['grid']['h']] and km_walk == m['walk'],
          f"{m['id']} máscara KM pura idêntica à gerada (0.7.5: pegada vai "
          f"como polígono diagonal em coll; nav {walk_n} células, "
          f"{walk_n / (gw * gh):.0%} do mapa; pegada {len(foot)} células)")
    check(len(m.get('coll') or []) >= 20 and
          all(len(poly) >= 4 for poly in m['coll']),
          f"{m['id']} polígonos diagonais de colisão exportados "
          f"({len(m.get('coll') or [])} polígonos)")
    check(all(walk[y][x] == '0' for x, y in foot),
          f"{m['id']} nenhuma célula andável dentro de pegada de edifício")
    check(terrain['base_walkable'] == 0 and terrain['water_walkable'] == 0,
          f"{m['id']} base cinza-esverdeada (bit32, {terrain['base_cells']} células) "
          f"e rio (byte2=3, {terrain['water_cells']} células) sem célula andável; "
          f"pontes byte2=64: {terrain['bridge_cells']}")
    mm = next(x for x in manifest['maps'] if x['id'] == m['id'])
    check(mm['terrain'] == terrain and mm['footprint_walkable'] == 0,
          f"{m['id']} manifest registra terreno/pegada auditados")
    comps = walk_components(walk, gw, gh)
    check(comps and comps[0] >= walk_n - 20,
          f"{m['id']} componente principal viável {comps} (ilhas mínimas fora das rotas)")
    check(all(walk[s['y'] // 10][s['x'] // 20] == '1' for s in m['spawns'] + [m['police']]),
          f"{m['id']} spawns andáveis (ajustes: {[s['adj'] for s in m['spawns']]})")
    pubs = [p for p in m['props'] if p['t'] == 'pub']
    shops = [p for p in m['props'] if p['t'] == 'shop']
    buildings = [p for p in m['props'] if p['t'] == 'building']
    weapons = [p for p in m['props'] if p['t'] == 'weapon']
    check(len(pubs) >= 4 and len(shops) >= 5, f"{m['id']} pubs={len(pubs)} lojas={len(shops)}")
    check(all(0 <= p['door'][0] < px[0] and 0 <= p['door'][1] < px[1]
              for p in pubs + shops + buildings + weapons),
          f"{m['id']} portas dentro do mapa")
    shops_acc = sum(1 for p in shops if p.get('access'))
    pubs_acc = sum(1 for p in pubs if p.get('access'))
    check((shops_acc, len(shops)) == expected_shops_access[m['id']],
          f"{m['id']} lojas acessíveis {shops_acc}/{len(shops)} "
          f"(face para piso plano; resto é cenário sem acesso)")
    check((pubs_acc, len(pubs)) == expected_pubs_access[m['id']],
          f"{m['id']} pubs acessíveis {pubs_acc}/{len(pubs)}")
    weapons_acc = sum(1 for p in weapons if p.get('access'))
    check((weapons_acc, len(weapons)) == expected_weapons_access[m['id']] and
          len(weapons) == expected_weapons[m['id']],
          f"{m['id']} lojas de armas acessíveis {weapons_acc}/{len(weapons)} "
          f"(HLTWeaponShop do original)")
    buildings_acc = sum(1 for p in buildings if p.get('access'))
    check((buildings_acc, len(buildings)) == expected_buildings_access[m['id']],
          f"{m['id']} prédios/casas saqueáveis acessíveis "
          f"{buildings_acc}/{len(buildings)} (resto cenário sem acesso)")
    check(all(walk[p['door'][1] // 10][p['door'][0] // 20] == '1'
              for p in pubs + shops + buildings + weapons if p.get('access')),
          f"{m['id']} portas acessíveis em célula andável da máscara nova")
    check(all(p.get('access_seg', 0) >= 32
              for p in pubs + shops + buildings + weapons if p.get('access')) and
          all(p.get('access_seg', 99) < 32
              for p in pubs + shops + buildings + weapons if not p.get('access')),
          f"{m['id']} segmento livre de fachada separa acessível (>=32px) de sem acesso")
    table = hgtmod.logix_resource_table(files['Logix'])
    rdefs = hgtmod.resource_defs(files['ResourceSet'])
    objs = parse_logix_objects(files['Logix'], table, hg, rdefs, g13names, bmpnames)
    orig_weapons = sum(1 for o in objs if o['cls'] == 'HLTWeaponShop')
    check(orig_weapons == expected_weapons[m['id']] == len(weapons),
          f"{m['id']} HLTWeaponShop no Logix = geradas ({orig_weapons})")
    orig_bricks = sorted(
        (o['res'], o['gx'] * 20 + 10, o['gy'] * 10 + 5)
        for o in objs if re.fullmatch(r'BrickB701-bricks2[0-7]', str(o.get('res', ''))))
    gen_bricks = sorted((b['res'], b['x'], b['y']) for b in m.get('bricks', []))
    check(gen_bricks == orig_bricks and len(gen_bricks) == expected_bricks[m['id']],
          f"{m['id']} pilhas de tijolos = original ({len(gen_bricks)}; "
          f"esperado {expected_bricks[m['id']]})")
    check(all(b.get('r') == 56 and len(b.get('bb', [])) == 4 and
              (not b.get('playable') or
               (0 <= b['x'] < px[0] and 0 <= b['y'] < px[1]))
              for b in m.get('bricks', [])),
          f"{m['id']} pilhas jogáveis com bbox/raio de área válidos "
          f"({sum(1 for b in m.get('bricks', []) if b.get('playable'))} jogáveis)")
    for rel in (m['bg'], m['prev']):
        p = os.path.join(ROOT, 'data', rel)
        check(os.path.getsize(p) > 10000, f"{m['id']} {rel} ({os.path.getsize(p)//1024} KB)")
    bg = Image.open(os.path.join(ROOT, 'data', m['bg']))
    check(list(bg.size) == px, f"{m['id']} fundo nas dimensões do mapa {bg.size}")
    # todos os quadros referenciados existem no atlas
    refs = [f for p in m['props'] for f, _, _ in p['L'] + p.get('S', [])]
    check(all(0 <= f < len(sprites['frames']) for f in refs),
          f"{m['id']} {len(refs)} referências de quadro válidas")

check(len(shirts) == 24 and len({s['family'] for s in shirts}) == 6,
      '24 camisas, 6 famílias de cor')
main_pack = x13.load(os.path.join(GAME, 'Hooligans.x13'))
check(all(f'mnshirt{i:02d}.bmp' in main_pack for i in range(24)),
      'mnshirt00..23.bmp existem no Hooligans.x13 original')
check(all(s['img'].startswith('data:image/png;base64,') for s in shirts),
      'imagens das camisas embutidas')
check(len(emblems) == 22, '22 emblemas originais gerados')
check(all(os.path.exists(os.path.join(GAME, 'Logos', f'team{i:02d}.bmp'))
          for i in range(22)),
      'team00..21.bmp existem em game/Logos')
def png_of(data_uri):
    return Image.open(io.BytesIO(base64.b64decode(data_uri.split(',', 1)[1])))
emb_ok = True
for e in emblems:
    im = png_of(e['img']).convert('RGBA')
    opaque_magenta = any(a > 0 and (r, g, b) == (255, 0, 255)
                         for r, g, b, a in im.getdata())
    transparent = any(a == 0 for _, _, _, a in im.getdata())
    if im.size != (98, 98) or opaque_magenta:
        emb_ok = False
    e['_transparent'] = transparent
check(emb_ok, 'emblemas 98x98 sem magenta opaco (transparência correta)')
check(sum(1 for e in emblems if e['_transparent']) >= 20,
      'magenta virou transparente nos emblemas que o tinham')
check(os.path.getsize(os.path.join(ROOT, 'data/emblems_check.png')) > 10000,
      'emblems_check.png existe')
BANNED = {'audioloop', 'fightloop', 'stadium1', 'stadium3', 'mnvictory',
          'mndefeat', 'mnvictoryloop', 'mndefeatloop', 'mnpubsplash', 'defeat'}
check(not (set(sfx) & BANNED), 'nenhuma música/loop no pacote SFX')
check(not any(re.fullmatch(r'crowd\d+', sid) for sid in sfx),
      'sem crowd/ambiente contínuo no pacote SFX')
required_sfx = ['hs01select0', 'hs01move0', 'hs02enter0', 'hs07loot0',
                'hs09fight0', 'hs10select0', 'hs12die0', 'hs00die0', 'hs05die0',
                'u001p', 'u002k', 'u005p', 'u007h', 'u009f', 'u010p', 'u012k',
                'alarm', 'bell', 'brick1', 'mnbtclick2', 'mnbtclick3',
                'obstglass1', 'spb1', 'spc1', 'spd1', 'polkick1',
                'shotgun', 'explode', 'bomb', 'molotov',
                'u001c', 'u002c', 'u003c', 'u007c', 'u009c', 'u010c', 'u012c']
check(all(sid in sfx for sid in required_sfx),
      f'SFX essenciais presentes ({len(sfx)} no pacote)')
check(all(len(v) > 1000 for v in sfx.values()), 'SFX em mp3/base64 não vazios')
check(manifest.get('emblems') == 22 and manifest.get('sfx', {}).get('count') == len(sfx),
      'manifest registra emblemas e SFX')
check({m['id']: m.get('bricks') for m in manifest['maps']} == expected_bricks and
      sum(expected_bricks.values()) == 58,
      'manifest registra 58 pilhas de tijolos (nenhuma em Small Brawl)')
expected_playable = dict(expected_bricks, mp4=14)
check({m['id']: m.get('bricks_playable') for m in manifest['maps']} == expected_playable,
      'manifest registra pilhas jogáveis (2 fora do mapa em Violent Forces)')
check({m['id']: (m.get('shops_accessible'), m.get('shops'))
       for m in manifest['maps']} == expected_shops_access and
      {m['id']: (m.get('pubs_accessible'), m.get('pubs'))
       for m in manifest['maps']} == expected_pubs_access and
      {m['id']: (m.get('weapons_accessible'), m.get('weapons'))
       for m in manifest['maps']} == expected_weapons_access,
      'manifest registra acessíveis por mapa (328/347 lojas, 37/38 pubs, '
      '26/27 lojas de armas)')
check(all(m.get('walk_components') and
          m['walk_components'][0] >= m.get('walk_cells', 0) - 20 and
          m.get('footprint_walkable') == 0 and
          m.get('terrain', {}).get('base_walkable') == 0 and
          m.get('terrain', {}).get('water_walkable') == 0
          for m in manifest['maps']),
      'manifest: rotas viáveis, pegada/base cinza/rio sem célula andável nos 7 mapas')
check(len(manifest.get('story', [])) == 11 and all(
          m.get('footprint_walkable') == 0 and
          m.get('terrain', {}).get('base_walkable') == 0 and
          m.get('terrain', {}).get('water_walkable') == 0
          for m in manifest['story']),
      'manifest: pegada/base cinza/rio sem célula andável nas 11 fases da História')
_story = load_const('data/story.js', 'MP_STORY')
check(len(_story) == 11 and all(len(m.get('coll') or []) >= 5
      for m in _story),
      'colisão diagonal 0.7.5: polígonos coll nas 11 fases da História')
check(all(k in open('build/build_mp.py').read() for k in
          ('stationlvl', 'stationloods', 'treinloods', 'havenloods',
           'busstation', 'gasstationsides', 'minigarage')),
      'colisão: estação/telhado e galpões semelhantes na pegada profunda')
_st1 = next(m for m in manifest.get('story', []) if m['id'] == 'st1')
check(_st1.get('tile_structure_cells', 0) > 1000 and
      _st1.get('tile_structure_walkable') == 0,
      'colisão 1.0.2: estação STATION NOORD (só-de-tile) sem célula '
      f"andável ({_st1.get('tile_structure_cells')} células de pegada)")
# Menu no layout original: assets gerados dos arquivos de menu do jogo,
# exatamente 5 funções em português e nenhum controle removido pelo Diego.
menu = manifest.get('menu') or {}
check(menu.get('labels') == ['Torcida', 'História', 'Briga MP', 'Opções', 'Sobre'],
      'manifest registra as 5 funções do menu em português')
check(all(src in main_pack for src in menu.get('sources', [])) and
      len(menu.get('sources', [])) >= 14,
      'fontes do menu existem no Hooligans.x13 original '
      '(mnback/mnbt*/máscaras .a13/mncredits)')
menu_files = []
def collect_menu_files(obj):
    if isinstance(obj, dict):
        for v in obj.values():
            collect_menu_files(v)
    elif isinstance(obj, str):
        menu_files.append(obj)
collect_menu_files(menu.get('files', {}))
check(len(menu_files) == 19 and
      all(os.path.getsize(os.path.join(ROOT, rel)) > 1000 for rel in menu_files),
      f'19 assets de menu gerados em data/menu/ ({len(menu_files)} no manifest)')
expected_menu_size = {
    'background.jpg': (1024, 768), 'title.png': (820, 168),
    'shield.png': (710, 760),
}
for key in ('torcida', 'historia', 'briga', 'opcoes', 'sobre'):
    expected_menu_size[f'button-{key}-normal.png'] = (526, 108)
    expected_menu_size[f'button-{key}-active.png'] = (526, 108)
    expected_menu_size[f'panel-{key}.png'] = (710, 520)
check(all(Image.open(os.path.join(ROOT, 'data/menu', name)).size == size
          for name, size in expected_menu_size.items()),
      'dimensões dos assets do menu (fundo/título/escudo/botões/painéis)')
index_html = open(os.path.join(ROOT, 'index.html')).read()
style_css = open(os.path.join(ROOT, 'style.css')).read()
check(re.findall(r'data-menu-panel="([^"]+)"', index_html) ==
      ['torcida', 'historia', 'briga', 'opcoes', 'sobre'],
      'menu com exatamente Torcida/História/Briga MP/Opções/Sobre, nesta ordem')
check(all(f'src="data/menu/{name}"' in index_html
          for name in expected_menu_size),
      'index referencia fundo, título, escudo, botões e artes por <img> '
      '(caminho que o empacotador reescreve para assets/data/menu/)')
# Regressão 18 dez 2026: botões clicáveis mas invisíveis na página
# empacotada — dependiam só de background-image do CSS. Rótulo em texto
# visível + <img> sempre; CSS do menu sem url() para data/menu.
check(all(f'<span class="menuBtnLabel">{label}</span>' in index_html
          for label in menu.get('labels', [])) and
      'class="menuBtn"><span class="srOnly">' not in index_html and
      not re.search(r'url\(\s*"?data/menu/', style_css),
      'botões do menu com rótulo em texto visível, sem depender de '
      'background-image do CSS')
check(not re.search(r'game\s*speed|scroll\s*speed', index_html, re.I),
      'sem controle de velocidade de jogo/rolagem no menu')
check('id="optVolume"' in index_html and 'id="btnProfileConfirm"' in index_html and
      'id="storyPrev"' in index_html and 'id="storyNext"' in index_html and
      'storyWindow' not in index_html and 'Last Man Standing' in index_html and
      index_html.count('data-arrow-for=') >= 18,
      'menu tem Confirmar, missão por setas (sem janela suspensa), Briga MP, volume e todo seletor em setas')
# Regressão 18 dez 2026: zip só-código sem data/ gerado abria com menu morto
# (app.js morria em MP_MAPS). Sem dados: aviso + menu vivo + começar travado.
app_js_early = open(os.path.join(ROOT, 'app.js')).read()
check('id="dataMissingNotice"' in index_html and
      'python build/build_mp.py' in index_html and
      'document.addEventListener("error"' in index_html and
      index_html.index('document.addEventListener("error"') <
        index_html.index('src="data/maps.js?v=0.7.6"') and
      'typeof MP_MAPS !== "undefined"' in app_js_early and
      'applyDataState' in app_js_early,
      'sem data/ gerado: fallback de imagem cedo, aviso com passo a passo '
      'e app tolerante a MP_* ausentes')

# HUD dentro do jogo + radial da loja: retratos e ícones originais.
hud = manifest.get('hud') or {}
check(all(src in main_pack for src in hud.get('sources', [])) and
      len(hud.get('sources', [])) == 25,
      'fontes do HUD existem no Hooligans.x13 original '
      '(ifup01/02/03/05/06/07/09/10/11/12 + brck/loot/att e versões claras)')
hud_files = []
collect_menu_files(hud.get('files', {}))
# collect_menu_files acumula em menu_files; separa os de HUD pelo caminho
hud_files = [rel for rel in menu_files if rel.startswith('data/hud/')]
check(len(hud_files) == 30 and
      all(os.path.getsize(os.path.join(ROOT, rel)) > 60 for rel in hud_files),
      f'30 assets de HUD gerados em data/hud/ ({len(hud_files)} no manifest)')
check(all(os.path.exists(os.path.join(ROOT, 'data/hud', f'drunk-{n}.png'))
          for n in range(2, 11)) and
      hud.get('drunk') == [str(n) for n in range(2, 11)],
      'emoticon DRUNK original drunkicn0002-0010 gerado em data/hud/')
check(os.path.exists(os.path.join(ROOT, 'data/hud/icon-cup.png')),
      'ícone da taça original cup.gif gerado em data/hud/ (Hold The Cup)')
check(all(Image.open(os.path.join(ROOT, 'data/hud', f'portrait-{kind}.png')).size == (42, 42)
          for kind in ('leader', 'rat', 'raver', 'hool', 'biker', 'bulch',
                       'supporter', 'police', 'owner', 'chick')) and
      all(Image.open(os.path.join(ROOT, 'data/hud', f'icon-{name}.png')).size == (29, 29)
          for name in ('brick', 'brick-light', 'loot', 'loot-light',
                       'thrash', 'thrash-light')),
      'retratos do HUD 42x42 e ícones radiais originais 29x29')
app_js = open(os.path.join(ROOT, 'app.js')).read()
net_js = open(os.path.join(ROOT, 'net.js')).read()
check(re.findall(r'data-radial="([^"]+)"', index_html) ==
      ['brick', 'loot', 'chant', 'breakIn', 'thrash'] and
      all(f'data/hud/icon-{name}.png' in index_html
          for name in ('brick', 'loot', 'chant', 'breakin', 'thrash')) and
      'data/hud/portrait-' in app_js and
      '<span>Jogar tijolo</span>' not in index_html and
      '<span>Assaltar €</span>' not in index_html and
      '<span>Quebrar</span>' not in index_html and
      'id="radialHint"' not in index_html and
      '.radialBtn span' not in style_css and
      '#radialHint' not in style_css and
      all(f'aria-label="{label}"' in index_html for label in
          ('Jogar tijolo', 'Assaltar', 'Cantar', 'Break-in do rat', 'Quebrar sem assaltar')),
      'radial só com desenhos (sem textos visíveis) e retratos no HUD')
check('function openBrickRadial' in app_js
      and '#radialMenu.pileOnly{width:43px;height:43px' in style_css
      and '#radialMenu.pileOnly .radialLoot' in style_css
      and 'openBrickRadial(brick, sel, run, p.x, p.y)' in app_js,
      'pilha de tijolos: radial mínimo só com o botão do tijolo')
check(all(x in index_html for x in
          ('id="leaderBar"', 'id="bottomBar"', 'id="minimap"',
           'id="unitPortraits"', 'id="fragsValue"', 'id="unitsValue"',
           'id="netModeSelect"', '<option value="lan" selected>LAN</option>',
           '<option value="internet">Web</option>')) and
      'Ctrl+Shift+D' in index_html and 'Ctrl+Shift+D' in app_js,
      'HUD com líderes/minimapa/infobox/FRAGS/#UNITS, caixa LAN/Web '
      'e atalho Ctrl+Shift+D documentado')
check('stun:stun.l.google.com:19302' in net_js and
      'iceServersForMode' in net_js and 'srflx' in net_js,
      'Internet com STUN público e candidato srflx no código manual')

atlas = Image.open(os.path.join(ROOT, 'data/sprites.png'))
check(atlas.size[0] == 4096 and len(sprites['frames']) > 1000,
      f"atlas {atlas.size}, {len(sprites['frames'])} quadros")
# atlas embutido (data URI): recolorizar em file:// sem canvas tainted,
# que abortava o desenho e deixava prédios como pegada preta
atlas_uri = sprites.get('img', '')
atlas_raw = (base64.b64decode(atlas_uri.split(',', 1)[1])
             if atlas_uri.startswith('data:image/png;base64,') else b'')
check(atlas_raw == open(os.path.join(ROOT, 'data/sprites.png'), 'rb').read()
      and 'SPR.img' in app_js and 'recolorUnavailable' in app_js,
      'atlas embutido em sprites.js e recolorização blindada (file://)')
check('id="btnDebugger"' in index_html and 'btnDebugger' in app_js,
      'botão visível do depurador no HUD (editar colisões jogando)')
# tela inteira: página em 100dvh sem rolagem, HUD sempre dentro da janela
# (1920x1080 inclusive) e vista do canvas acompanhando o palco/DPR
check('main{height:100dvh' in style_css and 'body{overflow:hidden}' in style_css
      and 'height:clamp(154px,21dvh,190px)' in style_css
      and '#game .help{display:none}' in style_css
      and 'min-height:620px' not in style_css
      and 'function resizeCanvas' in app_js and 'devicePixelRatio' in app_js
      and 'ResizeObserver' in app_js,
      'layout fullscreen 100dvh com HUD na janela e resize do canvas/DPR')
# menu do pub próprio em popup central com fechar (×/Fechar/Esc)
check(all(x in index_html for x in
          ('id="pubPopup"', 'id="pubPopupBody"',
           'id="btnPubPopupClose"', 'id="btnPubPopupClose2"'))
      and 'function openPubPopup' in app_js
      and 'function closePubPopup' in app_js
      and '#pubPopup,#weaponPopup{position:absolute;inset:0' in style_css
      and 'place-items:center' in style_css,
      'popup central do pub próprio com botões de fechar')
# texto flutuante sobre o bar capturado (Clique para abrir / dono rival)
check('function drawPubFloatLabel' in app_js
      and 'Clique para abrir' in app_js
      and 'hoverPub' in app_js and '_pubSig' in app_js
      and 'data-layout' in app_js and 'id="optLayout"' in index_html
      and 'body[data-layout="vertical"]' in style_css,
      'texto flutuante+seta no hover do bar e popup com DOM estável')
# popup vertical em tela cheia no smartphone; horizontal segue 510px
check('body[data-layout="vertical"] #pubPopup,body[data-layout="vertical"] #weaponPopup{\n  position:fixed;inset:0;padding:0' in style_css
      and 'body[data-layout="vertical"] .pubPopupCard{width:100vw;height:100dvh' in style_css
      and 'width:56px;height:56px;margin-left:auto' in style_css
      and 'min-height:52px;padding:10px 14px;font-size:16px' in style_css
      and 'width:min(510px,100%)' in style_css,
      'popup vertical em tela cheia com × grande; horizontal de 510px')
check(all(x in index_html for x in
          ('id="weaponPopup"', 'id="weaponPopupBody"',
           'id="btnWeaponPopupClose"', 'id="btnWeaponPopupClose2"'))
      and 'function openWeaponPopup' in app_js
      and 'renderWeaponPanel' in app_js
      and 'width:119px;height:119px' in style_css
      and '.radialBtn{position:absolute;width:43px;height:43px' in style_css
      and 'width:min(510px,100%)' in style_css
      and 'Ctrl+direito' in index_html
      and 'segurar o direito' in index_html  # loja de armas: segurar abre radial
      and 'draggable="false"' in index_html
      and '-webkit-user-drag:none' in style_css
      and '$("game").addEventListener("contextmenu"' in app_js
      and '$("radialMenu").addEventListener("contextmenu"' in app_js,
      'menus menores (radial -10%), radial no clique direito, contextmenu suprimido')
# layouts sem rolagem: painéis encaixam em 16:9 e no vertical 9:16,
# mapa/camisa/emblema em caixas suspensas (vertical: mapas só nomes)
check('.panelScroll{overflow:hidden;padding:24px 52px 62px;' in style_css
      and 'overflow:auto;padding:34px' not in style_css
      and all(x in index_html for x in
              ('id="mapPick"', 'id="shirtPick"', 'id="emblemPick"',
               'id="btnInviteClose"', 'id="btnShowInvite"'))
      and 'function cycleMap' in app_js and 'namesOnly' in app_js
      and '.brigaGrid{display:grid' in style_css
      and 'body[data-layout="vertical"] .menuNav{grid-template-columns:repeat(3,1fr)' in style_css
      and 'body[data-layout="vertical"] .mapPreview{display:none}' in style_css,
      'menu sem rolagem 16:9/vertical, setas avançar/voltar, mapa só nome no smartphone')
sim_js = open(os.path.join(ROOT, 'sim.js')).read()
check('shopowner' in sim_js and 'OWNER_SHOT_DMG = 100' in sim_js
      and 'PROTECT_RADIUS' in sim_js and 'mnshirt00' in app_js
      and 'owner' in sprites['anims'],
      'dono de camiseta vermelha com espingarda + proteção da IA no sim')
for kind in ('leader', 'rat', 'raver', 'hool', 'biker', 'bulch', 'supporter', 'police', 'owner', 'chick'):
    check(kind in sprites['anims'] and 'S4' in sprites['anims'][kind],
          f'animações de {kind}')
check(os.path.getsize(os.path.join(ROOT, 'data/recolor_check.png')) > 10000,
      'recolor_check.png existe')
excluded = {m['id']: m['excluded_playable'] for m in manifest['maps'] if m['excluded_playable']}
print('  objetos jogáveis fora do mapa excluídos:', excluded or 'nenhum')


check('#mapGrid.mapList{display:grid;grid-template-columns:minmax(0,1fr)' in style_css
      and '#mapGrid.mapList .mapCard img{width:66px;height:34px' in style_css
      and '.players .who span{display:block;white-space:nowrap' in style_css
      and '.brigaGrid{grid-template-columns:minmax(0,.94fr) minmax(0,1.06fr)}' in style_css,
      'caixa de mapas em lista compacta de linhas e Jogadores sem corte')
sim_js = open(os.path.join(ROOT, 'sim.js')).read()
check('cmd.t === "chant"' in sim_js and 'chant: ["C"]' in app_js
      and 'function openChantRadial' in app_js
      and os.path.exists(os.path.join(ROOT, 'data/hud/icon-chant.png'))
      and Image.open(os.path.join(ROOT, 'data/hud/icon-chant.png')).size == (29, 29),
      'canto: radial ibtchant original, animação C e comando na simulação')

check('.menuBtn:has(.menuBtnImgNormal[hidden]) .menuBtnLabel{opacity:1}' in style_css
      and 'body[data-layout="vertical"] .pickList{position:fixed' in style_css
      and 'Camisa da torcida' in index_html
      and 'Escudo/emblema da torcida' in index_html,
      'vertical sem texto duplicado e seletores suspensos cabendo na tela')

# 1.0.6: multi-broker rápido, cache-busting, convite recolhido, touch
check('Promise.allSettled' not in net_js
      and '_onFirstConnected' in net_js
      and 'onBrokerConnected' in net_js
      and 'setInterval(() => this._publishPresence(), 5000)' in net_js
      and index_html.count('?v=0.7.6') >= 12
      and 'versão 0.7.6' in index_html
      and 'id="manualInvite"' in index_html
      and 'id="manualInviteClient"' in index_html
      and '#inviteBox{position:static;inset:auto' in style_css
      and '4 dígitos' not in index_html
      and 'Confira os 4 dígitos' not in net_js,
      '1.0.6: primeiro broker resolve, presença 5s/republicada, cache-busting, convite manual recolhido')
# 0.7.6: TURN static auth, host morto fora da lista ICE
check('staticauth.openrelay.metered.ca' in net_js
      and 'turn:openrelay.metered.ca' not in net_js
      and 'turns:openrelay.metered.ca' not in net_js
      and 'turnCredential' in net_js
      and 'hmacSha1Base64' in net_js
      and 'relay local' in net_js,
      '0.7.6: TURN staticauth com credencial HMAC fresca, sem host morto')
check(all(f'id="btnTouch{b}"' in index_html
          for b in ('Run', 'Stop', 'Chant', 'SelectAll', 'Release'))
      and 'Soltar seleção' in index_html
      and 'function touchTapAt' in app_js
      and 'function orderAt' in app_js
      and 'function releaseSelection' in app_js
      and 'body[data-layout="vertical"] #touchBar{position:absolute' in style_css,
      '1.0.6 touch: toque seleciona/chão move/longo radial + botões na tela')

# 1.0.8 prints Diego: entrar na sala nunca silencioso + touch compacto
check('id="btnTouchSelectAll"' in index_html
      and 'id="btnTouchDebug"' not in index_html
      and 'Selecionar todas' in index_html
      and index_html.index('id="joinStatus"') <
          index_html.index('id="manualInviteClient"')
      and 'function selectAllUnits()' in app_js
      and 'depurador desligado no vertical smartphone' in app_js
      and 'armJoinWatchdog' in app_js
      and '_lastSig' in net_js
      and 'body[data-layout="vertical"] #touchBar{right:5px' in style_css
      and 'background:rgba(18,20,24,.88)' in style_css
      and 'body[data-layout="vertical"] #btnDebugger,' in style_css,
      '1.0.8: join com feedback/watchdog, touch pequeno legível, '
      'sem depurador no vertical e Selecionar todas')
check('function syncTouchBarVisibility()' in app_js
      and '#overlay{z-index:20}' in style_css
      and '#touchBar[hidden]{display:none!important}' in style_css
      and 'grid-template-columns:minmax(0,108px) minmax(0,1fr);' in style_css
      and 'body[data-layout="vertical"] #btnSfxGame{white-space:normal}'
          in style_css
      and 'body[data-layout="vertical"] #btnBackGame{grid-column:1/-1}'
          in style_css,
      '1.0.8 fim/HUD: touch some no overlay/popup, HUD vertical sem corte')

print(f"\n{len(fails)} falhas" if fails else "\nTudo confere.")
sys.exit(1 if fails else 0)
