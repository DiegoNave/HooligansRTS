"""Decodificador de XIIIGraphicNode (.g13) - Hooligans: Storm Over Europe.

Estrutura (big endian). Ver docs/FORMATS.md.
  'XIII' ver[4] u32 len, classe ("XIIIGraphicNode"), u32 obj_id, u32 len, nome
  ... bytes de cabecalho ...  'Y13' (tag do chunk de imagem)
  Y13+8   u32 width        Y13+12 u32 height     Y13+16 u32 bpp (=16)   Y13+20 u32 bytes/pixel
  Y13+24  u32 pitch        Y13+28 u32 data_size  Y13+36/40/44/48 mascaras R,G,B,A (F800,07E0,001F,0)
  Y13+56  pixels RGB565 little-endian (data_size bytes)
  depois: i32 hotspot_x, i32 hotspot_y (deslocamento do canto sup. esq. em relacao ao ponto de ancora/pes)
Cor-chave (transparencia): magenta RGB565 0xF81F.
"""
import struct
import numpy as np
from PIL import Image

COLORKEY = 0xF81F

def parse_g13(d):
    if d[:4] != b'XIII':
        raise ValueError('nao e XIII')
    n = struct.unpack_from('>I', d, 8)[0]
    cls = d[12:12+n].decode('latin-1')
    p = 12 + n
    obj_id, slen = struct.unpack_from('>II', d, p)
    name = d[p+8:p+8+slen].decode('latin-1')
    i = d.find(b'Y13')
    if i < 0:
        return dict(cls=cls, name=name, obj_id=obj_id, width=0, height=0, pixels=None, ox=0, oy=0)
    w, h, bpp, bypp, pitch, dsz = struct.unpack_from('>6I', d, i+8)
    rm, gm, bm, am = struct.unpack_from('>4I', d, i+36)
    if (bpp, rm, gm, bm) != (16, 0xF800, 0x07E0, 0x001F) or dsz != pitch*h:
        raise ValueError(f'formato Y13 inesperado em {name}')
    off = i + 56
    px = np.frombuffer(d, dtype='<u2', count=dsz//2, offset=off).reshape(h, pitch//2)[:, :w]
    t = off + dsz
    ox, oy = struct.unpack_from('>ii', d, t) if len(d) >= t+8 else (0, 0)
    return dict(cls=cls, name=name, obj_id=obj_id, width=w, height=h, pixels=px, ox=ox, oy=oy)

def to_rgba(px):
    r = ((px >> 11) & 31).astype(np.uint8); g = ((px >> 5) & 63).astype(np.uint8); b = (px & 31).astype(np.uint8)
    rgba = np.empty(px.shape + (4,), np.uint8)
    rgba[..., 0] = (r << 3) | (r >> 2)
    rgba[..., 1] = (g << 2) | (g >> 4)
    rgba[..., 2] = (b << 3) | (b >> 2)
    rgba[..., 3] = np.where(px == COLORKEY, 0, 255)
    return rgba

def g13_to_image(data):
    g = parse_g13(data)
    if g['pixels'] is None:
        return None, g
    return Image.fromarray(to_rgba(g['pixels']), 'RGBA'), g
