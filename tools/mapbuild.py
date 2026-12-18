"""Formato Map: u16 W_tiles, u16 H_tiles, u16 (num_tiles-1), depois W*H u16 big-endian (indice do TILEnnnn.g13). Tiles 40x40."""
import struct, numpy as np
from PIL import Image
from g13 import parse_g13, to_rgba

def read_map(d):
    w, h, nt = struct.unpack_from('>HHH', d, 0)
    idx = np.frombuffer(d, dtype='>u2', count=w*h, offset=6).reshape(h, w)
    assert 6 + w*h*2 == len(d)
    return w, h, nt + 1, idx

def stitch(map_bytes, tiles):
    """tiles: dict nome->bytes (g13). Retorna PIL RGBA com o cenario completo (magenta = alfa 0)."""
    w, h, n, idx = read_map(map_bytes)
    cache = {}
    img = np.zeros((h*40, w*40, 4), np.uint8)
    for y in range(h):
        for x in range(w):
            i = int(idx[y, x])
            if i not in cache:
                cache[i] = to_rgba(parse_g13(tiles[f'TILE{i:04d}.g13'])['pixels'])
            img[y*40:(y+1)*40, x*40:(x+1)*40] = cache[i]
    return Image.fromarray(img, 'RGBA'), (w, h, n)
