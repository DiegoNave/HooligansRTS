"""Composicao do cenario: cola os objetos (predios, arvores, cercas...) sobre o fundo de tiles.
Usado pelo extrator e pelo build multiplayer."""
import json, os
from PIL import Image

TALL = -40   # objeto cujo topo passa de 40 px acima da ancora pode cobrir unidades -> continua como objeto runtime (y-sort)

def stem(s):
    return s.rstrip('0123456789')

def is_animation(gfx):
    return len(gfx) > 1 and len({stem(g[0]) for g in gfx}) == 1 and len({(g[1], g[2]) for g in gfx}) == 1

def pick_layers(gfx, d):
    """8 direcoes -> escolhe 1; mesmo tronco e mesmos offsets -> animacao (1o quadro); senao camadas empilhadas."""
    names = [g[0] for g in gfx]
    if len(gfx) == 8 and all(n.endswith(str(i)) for i, n in enumerate(names)):
        return [gfx[d % 8]]
    if is_animation(gfx):
        return [gfx[0]]
    return gfx

class Sprites:
    def __init__(self, data):
        sp = json.load(open(os.path.join(data, 'sprites', 'sprites.json')))
        self.an = sp['anims']
        self.at = [Image.open(os.path.join(data, 'sprites', n)).convert('RGBA') for n in sp['atlases']]

    def frame(self, name, kind, idx=0):
        a = self.an.get('bmp:' + name.lower()) if kind == 'b' else (self.an.get(name) or self.an.get(name[:-4]))
        if not a:
            return None
        ai, sx, sy, w, h, ox, oy = a[min(idx, len(a) - 1)]
        return self.at[ai].crop((sx, sy, sx + w, sy + h)), ox, oy, len(a)

def object_layers(o, S):
    """Lista de (imagem, x, y) em relacao a ancora, ja com hotspot somado."""
    out = []
    for name, lx, ly, kind in pick_layers(o['gfx'], o.get('dir', 0)):
        f = S.frame(name, kind)
        if f:
            im, ox, oy, _ = f
            out.append((im, lx + ox, ly + oy))
    return out

def needs_runtime(o, S):
    """True se o objeto deve continuar runtime: e alto (pode cobrir unidades) ou animado."""
    layers = object_layers(o, S)
    if not layers:
        return False
    if min(y for _, _, y in layers) < TALL:
        return True
    if is_animation(o['gfx']):
        return True
    for name, lx, ly, kind in o['gfx']:      # animacao dentro do atlas (quadros numerados do mesmo grafico)
        if kind == 'g' and name not in S.an and S.an.get(name[:-4]) and len(S.an[name[:-4]]) > 1:
            return True
    return False

def bake(objs, ground, S, map_px):
    """ground: imagem RGBA dos tiles (magenta transparente). Retorna RGB opaco com todos os objetos colados."""
    canvas = Image.new('RGBA', tuple(map_px), (25, 25, 25, 255))
    canvas.alpha_composite(ground.convert('RGBA'))
    props = sorted((o for o in objs if 'gfx' in o and 0 <= o['gx'] < 2000 and 0 <= o['gy'] < 2000),
                   key=lambda o: (o['gy'], o['gx']))
    for o in props:
        x, y = o['gx'] * 20 + 10, o['gy'] * 10 + 5
        for im, lx, ly in object_layers(o, S):
            canvas.paste(im, (x + lx, y + ly), im)
    return canvas.convert('RGB')
