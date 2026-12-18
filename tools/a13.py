"""AI13: imagem de 8 bits sem paleta (mascara/alfa) usada em overlays de vitoria/derrota e respingos de sangue.
Header (big endian): 'AI13' u8 maj u8 min u16 ?  u32 header_size(24)  u32 data_size  u32 width  u32 height ; pixels 1 byte cada.
Exportamos como PNG branco com canal alfa = valor (o jogo usa como opacidade)."""
import struct, numpy as np
from PIL import Image

def a13_to_image(d):
    assert d[:4] == b'AI13'
    hsz, dsz, w, h = struct.unpack_from('>4I', d, 8)
    assert dsz == w*h and hsz + dsz <= len(d), 'tamanho AI13 inesperado'
    a = np.frombuffer(d, np.uint8, count=dsz, offset=hsz).reshape(h, w)
    rgba = np.zeros((h, w, 4), np.uint8); rgba[..., :3] = 255; rgba[..., 3] = a
    return Image.fromarray(rgba, 'RGBA')
