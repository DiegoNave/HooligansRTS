"""Extrator do container PACK (.x13) do Hooligans: Storm Over Europe (engine Logix / XIII).

Formato (little endian), sem compressao e sem criptografia:
  0x00  "PACK"
  0x04  u32 toc_offset
  0x08  u32 toc_size           (toc_offset + toc_size == tamanho do arquivo)
  0x0C  dados dos arquivos concatenados (sem padding)
  toc_offset: toc_size/64 entradas de 64 bytes:
      0x00 char name[56]       (terminado em NUL; o resto e lixo de memoria)
      0x38 u32 offset          (absoluto)
      0x3C u32 size
"""
import struct, sys, os

def read_toc(d):
    if d[:4] != b'PACK':
        raise ValueError('nao e um arquivo PACK')
    toc_off, toc_size = struct.unpack_from('<II', d, 4)
    if toc_off + toc_size != len(d):
        raise ValueError('TOC inconsistente')
    out = []
    for i in range(toc_size // 64):
        e = d[toc_off + i*64: toc_off + (i+1)*64]
        name = e[:56].split(b'\0', 1)[0].decode('latin-1')
        off, size = struct.unpack_from('<II', e, 56)
        out.append((name, off, size))
    return out

def load(path):
    """Retorna dict nome -> bytes (nomes duplicados recebem sufixo __dupN)."""
    d = open(path, 'rb').read()
    res, seen = {}, {}
    for name, off, size in read_toc(d):
        n = name
        if n in res:
            seen[name] = seen.get(name, 0) + 1
            b, e = os.path.splitext(name); n = f'{b}__dup{seen[name]}{e}'
        res[n] = d[off:off+size]
    return res

def extract(path, outdir):
    os.makedirs(outdir, exist_ok=True)
    files = load(path)
    for n, b in files.items():
        open(os.path.join(outdir, n), 'wb').write(b)
    return len(files)

if __name__ == '__main__':
    print(extract(sys.argv[1], sys.argv[2]), 'arquivos extraidos')
