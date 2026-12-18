"""Parser de dados de fase: arquivo 'Level' (texto) e objetos do stream 'Logix' (XIII).

Level (CRLF): 'Level' / titulo / 'R G B' (tint ambiente) / depois blocos de 3 linhas:
    nome_da_equipe / classe ('' = neutros, 'Player', 'Bot', 'Police') / 'x y dinheiro'
  (x,y = ponto de camera/inicio da equipe em pixels do mapa; dinheiro inicial, ex. 1000)
Logix: sequencia de registros XIII. Cada objeto HL* e seguido por um registro *Info cujos 2 primeiros u32 (BE)
  sao a posicao na grade logica (gx, gy). Conversao para pixels: px = (gx*20+10, gy*10+5).
  Em UnitInfo/LeaderInfo o byte 32 e a equipe (1=jogador, 2=bot, 0=policia/neutros).
"""
import re, struct
from xiii import records

CELL_W, CELL_H = 20, 10
STRUCT = ('HLSector', 'HLSectorBorder', 'HLVertex', 'HLSectors', 'HLKnowledgeMap')

def parse_level_text(raw):
    t = raw.split(b'\r\n')
    # corta no primeiro marcador XIII (slots vazios de equipe)
    lines = []
    for ln in t:
        if b'XIII' in ln:
            break
        lines.append(ln.decode('latin-1'))
    title = lines[1] if len(lines) > 1 else ''
    tint = [int(v) for v in lines[2].split()] if len(lines) > 2 else [128, 128, 128]
    teams, i = [], 3
    while i + 2 < len(lines) + 1 and i + 2 <= len(lines):
        if i + 2 >= len(lines) + 0 and i + 2 > len(lines) - 1:
            break
        name, cls, pos = lines[i], lines[i+1], lines[i+2]
        m = re.match(r'^\s*(-?\d+)\s+(-?\d+)\s+(-?\d+)\s*$', pos)
        if not m:
            break
        teams.append(dict(name=name.strip('\x06'), cls=cls.strip('\x06'), x=int(m[1]), y=int(m[2]), cash=int(m[3])))
        i += 3
    return dict(title=title, tint=tint, teams=teams)

def grid_size(logix):
    i = logix.find(b'HLKnowledgeMap')
    return struct.unpack_from('>II', logix, i + 14) if i >= 0 else (0, 0)

def parse_logix_objects(logix, table=None, hg=None, rdefs=None, g13names=None, bmpnames=None):
    R = records(logix)
    table = table or []
    objs = []
    for i, r in enumerate(R[:-1]):
        c = r['cls']
        if not c.startswith('HL') or c in STRUCT or c.startswith('HLTrigger') or c.startswith('HLCustom'):
            continue
        nxt = R[i+1]
        if not nxt['cls'].endswith('Info') or len(nxt['payload']) < 36:
            continue
        q, p = nxt['payload'], r['payload']
        gx, gy = struct.unpack_from('>II', q, 0)
        if gx > 4096 or gy > 4096:
            continue
        o = dict(cls=c, info=nxt['cls'], gx=gx, gy=gy)
        if c == 'HLTPub' and len(p) > 8:
            n = struct.unpack_from('>I', p, 4)[0]
            o['name'] = p[8:8+n].decode('latin-1')
            if len(p) >= 8 + n + 8:
                o['id'] = struct.unpack_from('>I', p, 8 + n + 4)[0]
        elif len(p) >= 16:
            o['id'] = struct.unpack_from('>I', p, 12)[0]
        if nxt['cls'] in ('UnitInfo', 'LeaderInfo'):
            o['team'] = q[32]
        elif len(q) >= 37 and table:
            idx = struct.unpack_from('>H', q, 35)[0]
            o['dir'] = q[16]
            if idx < len(table):
                o['res'] = table[idx]
                layers = None
                if rdefs:
                    mv = rdefs.get(table[idx])
                    if mv and mv[0]:
                        layers = mv[0]
                if layers is None and hg is not None:
                    from hgt import lookup
                    mv = lookup(hg, table[idx])
                    if mv and mv[0]:
                        layers = [(g, 0, 0) for g in mv[0]]
                if layers:
                    gs, bs = g13names or set(), bmpnames or set()
                    o['gfx'] = [[g, x, y, 'b' if (g.lower() in bs and g.lower() not in gs) else 'g'] for g, x, y in layers]
        objs.append(o)
    return objs


def _hull(points):
    """Fecho convexo (monotone chain). points: lista de (x,y)."""
    pts = sorted(set(points))
    if len(pts) < 3:
        return pts
    def cross(o, a, b):
        return (a[0]-o[0])*(b[1]-o[1]) - (a[1]-o[1])*(b[0]-o[0])
    lo, up = [], []
    for p in pts:
        while len(lo) >= 2 and cross(lo[-2], lo[-1], p) <= 0:
            lo.pop()
        lo.append(p)
    for p in reversed(pts):
        while len(up) >= 2 and cross(up[-2], up[-1], p) <= 0:
            up.pop()
        up.append(p)
    return lo[:-1] + up[:-1]


def walk_mask(logix, gw, gh):
    """Mascara de transitabilidade em celulas (gw x gh) a partir da malha de setores do Logix.
    HLVertex: u32 x, u32 y (grade). HLSectorBorder (37 bytes): u32 v1, u32 v2, u32 setorA, i32 setorB, 'pas:' 0xCF 'fid:' u32.
    HLSector: u32 n, n ids de BORDAS, 2 bytes de flags. Cada setor = fecho convexo dos vertices das suas bordas.
    Retorna lista de strings '0'/'1' (uma por linha) ou None se nao houver setores."""
    from PIL import Image, ImageDraw
    R = records(logix)
    V = [struct.unpack_from('>II', r['payload'], 0) for r in R if r['cls'] == 'HLVertex' and len(r['payload']) >= 8]
    B = [struct.unpack_from('>IIII', r['payload'], 0)[:2] for r in R if r['cls'] == 'HLSectorBorder' and len(r['payload']) >= 16]
    secs = [r for r in R if r['cls'] == 'HLSector' and len(r['payload']) >= 4]
    if not V or not B or not secs or not gw or not gh:
        return None
    img = Image.new('L', (gw, gh), 0)
    d = ImageDraw.Draw(img)
    for r in secs:
        p = r['payload']
        n = struct.unpack_from('>I', p, 0)[0]
        if n < 3 or 4 + 4*n > len(p):
            continue
        bids = struct.unpack_from('>' + 'I'*n, p, 4)
        if max(bids) >= len(B):
            continue
        vs = {v for b in bids for v in B[b] if v < len(V)}
        poly = _hull([V[v] for v in vs])
        if len(poly) >= 3:
            d.polygon(poly, fill=255)
    px = img.load()
    return [''.join('1' if px[x, y] else '0' for x in range(gw)) for y in range(gh)]
