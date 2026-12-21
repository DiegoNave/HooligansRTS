#!/usr/bin/env python3
"""Auditoria visual da colisão diagonal (0.7.5, pedido de Diego).

Para cada mapa (7 MP + 11 História) gera em collision_audit/:
  <id>_colisao.jpg  visual completo (fundo + props) com overlay:
                    vermelho translúcido = ponto bloqueado no teste
                    diagonal atual (amostrado a cada 5 px), contorno
                    ciano = polígonos da pegada (map.coll), amarelo =
                    segmentos de grade/muro/mureta.
  AUDIT.md          contagens antes/depois por mapa.

"Antes" = comportamento 0.7.4: célula 20x10 da máscara antiga
(KM menos pegada rasterizada) + retângulos extras da simulação
(âncora de prédio 3x4, grade 3 células), portas/spawns forçados.
"Depois" = 0.7.5: campo diagonal bilinear sobre a máscara KM +
polígonos da pegada + segmento fino de grade/muro.
Amostragem a cada 5 px nos dois casos (mesmos pontos).

Uso: python3 build/audit_collision.py
"""
import json, os, re, sys
from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'collision_audit')
CW, CH = 20, 10
STEP = 5


def load_const(file):
    src = open(os.path.join(ROOT, file)).read()
    return json.loads(src[src.index('=') + 1:].rstrip().rstrip(';'))


def point_in_poly(x, y, poly):
    inside = False
    j = len(poly) - 1
    for i in range(len(poly)):
        xi, yi = poly[i]
        xj, yj = poly[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            inside = not inside
        j = i
    return inside


class Buckets:
    def __init__(self, items, bbox):
        self.items = items
        self.map = {}
        for idx, it in enumerate(items):
            x0, y0, x1, y1 = bbox(it)
            for by in range(int(y0 // 100), int(y1 // 100) + 1):
                for bx in range(int(x0 // 100), int(x1 // 100) + 1):
                    self.map.setdefault((bx, by), []).append(idx)

    def near(self, x, y):
        return [self.items[i] for i in
                self.map.get((int(x // 100), int(y // 100)), [])]


def fence_segs(m):
    segs = []
    for p in m['props']:
        if not re.search(r'hek|muur|fence|barbwire|ruinwall|germanbridge',
                         p.get('res') or '', re.I):
            continue
        bb = p.get('bb') or [p['ax'] - 20, p['ay'] - 40, p['ax'] + 20, p['ay']]
        ex = bb[0] if p['ax'] - bb[0] > bb[2] - p['ax'] else bb[2]
        segs.append((p['ax'], p['ay'], ex, p['ay'] - abs(ex - p['ax']) / 2))
    return segs


def old_extra_cells(m):
    """Retângulos extras da simulação 0.7.4 (fantasmas)."""
    gw, gh = m['grid']['w'], m['grid']['h']
    extra = set()
    for p in m['props']:
        res = p.get('res') or ''
        gx, gy = int(p['ax'] // CW), int(p['ay'] // CH)
        if re.search(r'hek|muur|fence|barbwire|ruinwall|germanbridge', res, re.I):
            for dx in (-1, 0, 1):
                extra.add((gx + dx, gy))
        if p['t'] in ('shop', 'pub', 'weapon', 'service', 'building'):
            for dy in range(-3, 1):
                for dx in (-1, 0, 1):
                    extra.add((gx + dx, gy + dy))
    return {(x, y) for x, y in extra if 0 <= x < gw and 0 <= y < gh}


def main():
    os.makedirs(OUT, exist_ok=True)
    maps = load_const('data/maps.js') + load_const('data/story.js')
    sprites = load_const('data/sprites.js')
    frames = sprites['frames']
    atlas = Image.open(os.path.join(ROOT, 'data/sprites.png')).convert('RGBA')
    lines = [
        '# Auditoria de colisão diagonal — 0.7.5',
        '',
        'Overlay vermelho = ponto bloqueado no teste diagonal atual '
        '(amostra a cada 5 px); contorno ciano = polígonos da pegada; '
        'amarelo = grade/muro/mureta (segmento fino).',
        '',
        '| mapa | células fantasma removidas (retângulos 0.7.4 sobre '
        'célula andável) | pontos liberados (antes bloqueado, agora '
        'livre) | pontos fechados (antes livre, agora bloqueado: '
        'quina/polígono) | células isoladas bloqueadas (KM) |',
        '|---|---|---|---|---|',
    ]
    for m in maps:
        gw, gh = m['grid']['w'], m['grid']['h']
        km = m['walk']
        polys = m.get('coll') or []
        poly_idx = Buckets(polys, lambda poly: (
            min(p[0] for p in poly), min(p[1] for p in poly),
            max(p[0] for p in poly), max(p[1] for p in poly)))
        segs = fence_segs(m)
        seg_idx = Buckets(segs, lambda sg: (
            min(sg[0], sg[2]) - 8, min(sg[1], sg[3]) - 8,
            max(sg[0], sg[2]) + 8, max(sg[1], sg[3]) + 8))
        # máscara antiga: KM menos centro dentro de polígono (raster da
        # pegada) menos retângulos extras; portas/spawns forçados
        old = [[km[y][x] == '1' for x in range(gw)] for y in range(gh)]
        for gy in range(gh):
            for gx in range(gw):
                if not old[gy][gx]:
                    continue
                cx, cy = gx * CW + 10, gy * CH + 5
                if any(point_in_poly(cx, cy, poly)
                       for poly in poly_idx.near(cx, cy)):
                    old[gy][gx] = False
        extra = old_extra_cells(m)
        ghost_cells = sum(1 for x, y in extra if old[y][x])
        for x, y in extra:
            old[y][x] = False
        forced = [(p['door'][0], p['door'][1]) for p in m['props']
                  if p.get('door')] + [(s['x'], s['y']) for s in m['spawns']]
        for fx, fy in forced:
            gx, gy = int(fx // CW), int(fy // CH)
            if 0 <= gx < gw and 0 <= gy < gh:
                old[gy][gx] = True
        # máscara de centros nova (cellOK): KM menos polígono, forçados
        nav = [[km[y][x] == '1' for x in range(gw)] for y in range(gh)]
        for gy in range(gh):
            for gx in range(gw):
                if not nav[gy][gx]:
                    continue
                cx, cy = gx * CW + 10, gy * CH + 5
                if any(point_in_poly(cx, cy, poly)
                       for poly in poly_idx.near(cx, cy)):
                    nav[gy][gx] = False
        for fx, fy in forced:
            gx, gy = int(fx // CW), int(fy // CH)
            if 0 <= gx < gw and 0 <= gy < gh:
                nav[gy][gx] = True

        def new_walkable(x, y):
            if any(point_in_poly(x, y, poly) for poly in poly_idx.near(x, y)):
                return False
            for ax, ay, bx, by in seg_idx.near(x, y):
                dx, dy = bx - ax, by - ay
                len2 = dx * dx + dy * dy or 1
                t = max(0.0, min(1.0, ((x - ax) * dx + (y - ay) * dy) / len2))
                if ((x - (ax + dx * t)) ** 2 + (y - (ay + dy * t)) ** 2) ** .5 <= 7:
                    return False
            fx, fy = x / CW - 0.5, y / CH - 0.5
            x0, y0 = int(fx // 1), int(fy // 1)
            tx, ty = fx - x0, fy - y0

            def at(cx, cy):
                return 1 if nav[max(0, min(gh - 1, cy))][max(0, min(gw - 1, cx))] else 0
            v = (at(x0, y0) * (1 - tx) * (1 - ty) + at(x0 + 1, y0) * tx * (1 - ty)
                 + at(x0, y0 + 1) * (1 - tx) * ty + at(x0 + 1, y0 + 1) * tx * ty)
            return v > 0.5

        # visual completo
        im = Image.open(os.path.join(ROOT, 'data', m['bg'])).convert('RGBA')
        for p in sorted(m['props'], key=lambda p: p['ay']):
            for fidx, lx, ly in p['L']:
                x, y, w, h = frames[fidx]
                im.alpha_composite(atlas.crop((x, y, x + w, y + h)),
                                   (int(p['ax'] + lx), int(p['ay'] + ly)))
        ov = Image.new('RGBA', im.size, (0, 0, 0, 0))
        d = ImageDraw.Draw(ov)
        freed = closed = 0
        for y in range(STEP // 2, m['map_px'][1], STEP):
            for x in range(STEP // 2, m['map_px'][0], STEP):
                new = new_walkable(x, y)
                was = old[min(gh - 1, y // CH)][min(gw - 1, x // CW)]
                if was and not new:
                    closed += 1
                elif new and not was:
                    freed += 1
                if not new:
                    d.rectangle([x - STEP // 2, y - STEP // 2,
                                 x + STEP // 2, y + STEP // 2],
                                fill=(255, 0, 0, 105))
        for poly in polys:
            d.line([tuple(pt) for pt in poly] + [tuple(poly[0])],
                   fill=(0, 255, 255, 220), width=2)
        for ax, ay, bx, by in segs:
            d.line([ax, ay, bx, by], fill=(255, 220, 0, 255), width=3)
        im.alpha_composite(ov)
        im.convert('RGB').save(os.path.join(OUT, f"{m['id']}_colisao.jpg"),
                               quality=82)
        isolated = 0
        for y in range(gh):
            for x in range(gw):
                if km[y][x] == '1':
                    continue
                nb = sum(1 for dy in (-1, 0, 1) for dx in (-1, 0, 1)
                         if (dx or dy) and 0 <= x + dx < gw and 0 <= y + dy < gh
                         and km[y + dy][x + dx] == '1')
                if nb == 8:
                    isolated += 1
        lines.append(f"| {m['id']} {m['title']} | {ghost_cells} | {freed} "
                     f"| {closed} | {isolated} |")
        print(m['id'], m['title'], 'fantasma', ghost_cells,
              'liberados', freed, 'fechados', closed, 'isoladas', isolated,
              flush=True)
    lines += ['', 'Pontos amostrados a cada 5 px. "Liberados" é chão que '
              'o retângulo/escada bloqueava sem visual que justificasse; '
              '"fechados" é quina de prédio/polígono que a célula antiga '
              'deixava atravessar. Conferência final é no aparelho (Diego).']
    open(os.path.join(OUT, 'AUDIT.md'), 'w').write('\n'.join(lines) + '\n')
    print('imagens + AUDIT.md em', OUT)


if __name__ == '__main__':
    main()
