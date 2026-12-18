"""
hooligans_extract.py - converte os arquivos ORIGINAIS de "Hooligans: Storm Over Europe"
em dados intermediários usados pelo build deste repositório.

Uso:
    python3 tools/hooligans_extract.py <PASTA_DO_JOGO | pasta com Hooligans_zip.001 ...> <PASTA_SAIDA> [--videos] [--skip-sprites]

Requisitos: Python 3.9+, pillow, numpy.  (--videos exige ffmpeg com libtheora/libvorbis no PATH)

Os assets gerados sao material protegido por direitos autorais: eles sao gerados A PARTIR da sua copia do jogo
e nao devem ser redistribuidos junto com este projeto.
"""
import argparse, glob, json, os, re, shutil, struct, subprocess, sys, tempfile, time, zipfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from PIL import Image

import x13
from g13 import g13_to_image, parse_g13, to_rgba
from a13 import a13_to_image
from mapbuild import stitch
from levelparse import parse_level_text, parse_logix_objects, grid_size, walk_mask
import hgt as hgtmod
import compose

ATLAS = 2048


def log(*a):
    print(*a, flush=True)


# --------------------------------------------------------------------------- localizar o jogo
def locate_game(src):
    """Aceita a pasta do jogo ja extraida, ou uma pasta com as partes Hooligans_zip.001, .002 ... (zip dividido)."""
    if os.path.isfile(src):
        src = os.path.dirname(os.path.abspath(src))
    if os.path.isfile(os.path.join(src, 'Hooligans.x13')):
        return src, None
    parts = sorted(glob.glob(os.path.join(src, '*.zip.0*')) + glob.glob(os.path.join(src, '*_zip.0*')))
    zips = glob.glob(os.path.join(src, '*.zip'))
    tmp = tempfile.mkdtemp(prefix='hooligans_')
    if parts:
        log(f'Juntando {len(parts)} partes do zip dividido...')
        joined = os.path.join(tmp, 'joined.zip')
        with open(joined, 'wb') as out:
            for p in parts:
                with open(p, 'rb') as f:
                    shutil.copyfileobj(f, out, 1 << 20)
        zips = [joined]
    if not zips:
        sys.exit('Nao encontrei Hooligans.x13 nem arquivos zip em: ' + src)
    dst = os.path.join(tmp, 'game')
    log('Descompactando zip (pode levar um minuto)...')
    with zipfile.ZipFile(zips[0]) as z:
        z.extractall(dst)
    return dst, tmp


# --------------------------------------------------------------------------- helpers de imagem
def bmp_to_png(data, path):
    from io import BytesIO
    im = Image.open(BytesIO(data)).convert('RGB')
    a = np.array(im)
    key = (a[..., 0] == 255) & (a[..., 1] == 0) & (a[..., 2] == 255)
    rgba = np.dstack([a, np.where(key, 0, 255).astype(np.uint8)])
    Image.fromarray(rgba, 'RGBA').save(path)


class Packer:
    """Empacotador 'shelf' simples em atlas 2048x2048."""
    def __init__(self):
        self.atlases, self.cur, self.x, self.y, self.rowh = [], None, 0, 0, 0
        self._new()

    def _new(self):
        self.cur = Image.new('RGBA', (ATLAS, ATLAS), (0, 0, 0, 0))
        self.atlases.append(self.cur)
        self.x = self.y = self.rowh = 0

    def add(self, im):
        w, h = im.size
        if self.x + w + 1 > ATLAS:
            self.x, self.y, self.rowh = 0, self.y + self.rowh + 1, 0
        if self.y + h + 1 > ATLAS:
            self._new()
        self.cur.paste(im, (self.x, self.y))
        r = (len(self.atlases) - 1, self.x, self.y, w, h)
        self.x += w + 1
        self.rowh = max(self.rowh, h)
        return r


# --------------------------------------------------------------------------- etapas
def export_levels(game, out):
    resfiles = x13.load(os.path.join(game, 'resource.x13'))
    hg = {n[:-4].lower(): hgtmod.parse_hgt(b) for n, b in resfiles.items() if n.lower().endswith('.hgt')}
    g13names = {n[:-4].lower() for n in resfiles if n.lower().endswith('.g13')}
    bmpnames = {n[:-4].lower() for n in resfiles if n.lower().endswith('.bmp')}
    del resfiles
    S = compose.Sprites(out) if os.path.exists(os.path.join(out, 'sprites', 'sprites.json')) else None
    if S is None:
        log('  aviso: sem sprites.json -> fundo sem objetos embutidos (rode sem --skip-sprites)')
    index = []
    packs = [('level', p) for p in sorted(glob.glob(os.path.join(game, 'level', '*.x13')))] + \
            [('mp', p) for p in sorted(glob.glob(os.path.join(game, 'MPlevel', '*.x13')))]
    for kind, path in packs:
        base = os.path.splitext(os.path.basename(path))[0].lower()
        m = re.search(r'(\d+)$', base)
        num = int(m.group(1)) if m else 0
        lid = f'{"mp" if kind == "mp" else "level"}{num:02d}'
        t0 = time.time()
        files = x13.load(path)
        bg, (mw, mh, ntiles) = stitch(files['Map'], files)
        d = os.path.join(out, 'levels', lid)
        os.makedirs(d, exist_ok=True)
        if 'minimap.g13' in files:
            mm, _ = g13_to_image(files['minimap.g13'])
            if mm:
                mm.save(os.path.join(d, 'minimap.png'))
        info = parse_level_text(files['Level'])
        gw, gh = grid_size(files['Logix'])
        table = hgtmod.logix_resource_table(files['Logix'])
        rdefs = hgtmod.resource_defs(files['ResourceSet'])
        objs = parse_logix_objects(files['Logix'], table, hg, rdefs, g13names, bmpnames)
        if S is not None:
            for o in objs:
                if 'gfx' in o:
                    o['rt'] = compose.needs_runtime(o, S)
            baked = compose.bake(objs, bg, S, (mw * 40, mh * 40))
            baked.save(os.path.join(d, 'background.png'))
            bg.save(os.path.join(d, 'ground.png'))
        else:
            bg.save(os.path.join(d, 'background.png'))
        j = dict(id=lid, kind=kind, number=num, title=info['title'], tint=info['tint'], teams=info['teams'],
                 grid=dict(w=gw, h=gh, cell_w=20, cell_h=10), walk=walk_mask(files['Logix'], gw, gh), map_px=[mw * 40, mh * 40], tiles=ntiles, objects=objs)
        with open(os.path.join(d, 'level.json'), 'w', encoding='utf-8') as f:
            json.dump(j, f, ensure_ascii=False)
        index.append(dict(id=lid, kind=kind, number=num, title=info['title'], map_px=j['map_px']))
        title = repr(info['title'])
        n_spr = sum(1 for o in objs if 'gfx' in o)
        elapsed = time.time() - t0
        log(f'  {lid:9s} {title:34s} {mw*40}x{mh*40}px  grid {gw}x{gh}  {len(objs)} objetos, {n_spr} com sprite  ({elapsed:.1f}s)')
    index.sort(key=lambda e: (e['kind'] != 'level', e['number']))
    with open(os.path.join(out, 'levels', 'index.json'), 'w', encoding='utf-8') as f:
        json.dump(index, f, ensure_ascii=False, indent=1)
    return len(index)


def export_sprites(game, out):
    """Todos os .g13 de resource.x13 (unidades, veiculos, objetos) -> atlas + sprites.json (animacoes por stem)."""
    files = x13.load(os.path.join(game, 'resource.x13'))
    anims = {}
    packer = Packer()
    frames = []
    for name, data in files.items():
        if not name.lower().endswith('.g13'):
            continue
        try:
            im, g = g13_to_image(data)
        except Exception as e:
            log('  aviso:', name, e)
            continue
        if im is None:
            continue
        stem = name[:-4]
        m = re.match(r'^(.*?)(\d{4})$', stem)
        key, fr = (m.group(1), int(m.group(2))) if m else (stem, 0)
        frames.append((key, fr, im, g['ox'], g['oy']))
    # bitmaps de andares/telhados (usados pelas camadas dos predios): chave 'bmp:<nome minusculo>', quadro unico, sem hotspot
    from io import BytesIO
    for name, data in files.items():
        if name.lower().endswith('.bmp'):
            try:
                im = Image.open(BytesIO(data)).convert('RGB')
                a = np.array(im)
                key = (a[..., 0] == 255) & (a[..., 1] == 0) & (a[..., 2] == 255)
                rgba = np.dstack([a, np.where(key, 0, 255).astype(np.uint8)])
                frames.append(('bmp:' + name[:-4].lower(), 0, Image.fromarray(rgba, 'RGBA'), 0, 0))
            except Exception as e:
                log('  aviso bmp', name, e)
    # empacota por altura decrescente dentro de cada stem para um atlas mais compacto
    order = sorted(range(len(frames)), key=lambda i: -frames[i][2].size[1])
    placed = {}
    for i in order:
        placed[i] = packer.add(frames[i][2])
    tmp = {}
    for i, (key, fr, im, ox, oy) in enumerate(frames):
        a, x, y, w, h = placed[i]
        tmp.setdefault(key, []).append((fr, [a, x, y, w, h, ox, oy]))
    for key, lst in tmp.items():
        lst.sort()
        anims[key] = [v for _, v in lst]
    d = os.path.join(out, 'sprites')
    os.makedirs(d, exist_ok=True)
    names = []
    for k, im in enumerate(packer.atlases):
        n = f'atlas_{k:02d}.png'
        im.save(os.path.join(d, n))
        names.append(n)
    with open(os.path.join(d, 'sprites.json'), 'w') as f:
        json.dump(dict(atlases=names, anims=anims), f, separators=(',', ':'))
    log(f'  {len(frames)} frames, {len(anims)} animacoes, {len(names)} atlas(es)')

    # nomes referenciados pelas definicoes de "coisas" (.hgt) -> things.json
    things = {}
    for name, data in files.items():
        if name.lower().endswith('.hgt'):
            strs = [s.decode('latin-1') for s in re.findall(rb'[A-Za-z0-9_\-\. ]{3,40}', data)
                    if not s.startswith((b'XIII', b'HG', b'Sequence'))]
            things[name[:-4]] = strs
    with open(os.path.join(d, 'things.json'), 'w') as f:
        json.dump(things, f, separators=(',', ':'))

    # bmps e wavs do resource.x13
    export_bmp_wav(files, out, 'resource')


def export_bmp_wav(files, out, tag):
    nb = nw = 0
    for name, data in files.items():
        low = name.lower()
        if low.endswith('.bmp'):
            d = os.path.join(out, 'ui', tag)
            os.makedirs(d, exist_ok=True)
            try:
                bmp_to_png(data, os.path.join(d, name[:-4] + '.png'))
                nb += 1
            except Exception as e:
                log('  aviso bmp', name, e)
        elif low.endswith('.wav'):
            d = os.path.join(out, 'audio', tag)
            os.makedirs(d, exist_ok=True)
            open(os.path.join(d, name), 'wb').write(data)
            nw += 1
    log(f'  [{tag}] {nb} bmp -> png, {nw} wav')


def export_main_pack(game, out):
    files = x13.load(os.path.join(game, 'Hooligans.x13'))
    export_bmp_wav(files, out, 'main')
    na = 0
    for name, data in files.items():
        low = name.lower()
        if low.endswith('.a13'):
            d = os.path.join(out, 'ui', 'alpha')
            os.makedirs(d, exist_ok=True)
            a13_to_image(data).save(os.path.join(d, name[:-4] + '.png'))
            na += 1
        elif low.endswith(('.txt', '.q13', '.sfk')):
            d = os.path.join(out, 'misc')
            os.makedirs(d, exist_ok=True)
            open(os.path.join(d, name), 'wb').write(data)
    # g13 de interface com pixels proprios (sem Y13 = so referencia o .bmp de mesmo nome)
    ui_g13 = {}
    for name, data in files.items():
        if name.lower().endswith('.g13'):
            g = parse_g13(data)
            ui_g13[name[:-4]] = dict(w=g['width'], h=g['height'], has_pixels=g['pixels'] is not None)
    with open(os.path.join(out, 'ui', 'g13_index.json'), 'w') as f:
        json.dump(ui_g13, f)
    log(f'  {na} imagens alfa (.a13) -> png')


def export_videos(game, out):
    d = os.path.join(out, 'video')
    os.makedirs(d, exist_ok=True)
    vids = sorted(glob.glob(os.path.join(game, '*.m13')))
    for i, v in enumerate(vids, 1):
        dst = os.path.join(d, os.path.splitext(os.path.basename(v))[0] + '.ogv')
        if os.path.exists(dst):
            continue
        log(f'  [{i}/{len(vids)}] {os.path.basename(v)}')
        cmd = ['ffmpeg', '-v', 'error', '-y', '-i', v, '-c:v', 'libtheora', '-q:v', '6', '-c:a', 'libvorbis', '-q:a', '4', dst]
        subprocess.run(cmd, check=True)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('game')
    ap.add_argument('out')
    ap.add_argument('--videos', action='store_true', help='converte os .m13 (AVI Indeo 5) para .ogv (lento, ~500MB)')
    ap.add_argument('--skip-sprites', action='store_true')
    a = ap.parse_args()

    game, tmp = locate_game(a.game)
    os.makedirs(a.out, exist_ok=True)
    t0 = time.time()
    if not a.skip_sprites:
        log('[1/4] Sprites (resource.x13)'); export_sprites(game, a.out)
    log('[2/4] Fases (com os objetos embutidos no fundo)'); n = export_levels(game, a.out)
    log('[3/4] Interface e audio (Hooligans.x13)'); export_main_pack(game, a.out)
    if a.videos:
        log('[4/4] Videos'); export_videos(game, a.out)
    # copia o texto de ajuda e o manual (ja em HTML puro)
    for f in ('settingsHelp.txt',):
        if os.path.exists(os.path.join(game, f)):
            os.makedirs(os.path.join(a.out, 'misc'), exist_ok=True)
            shutil.copy(os.path.join(game, f), os.path.join(a.out, 'misc', f))
    with open(os.path.join(a.out, 'manifest.json'), 'w') as f:
        json.dump(dict(format=1, levels=n, generator='hooligans_extract.py'), f)
    log(f'Pronto em {time.time()-t0:.0f}s -> {a.out}')
    if tmp:
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == '__main__':
    main()
