"""Fatiador genérico de streams XIII (Logix, MasterMind, ResourceSet...).
Cada registro: 'XIII' + 4 bytes versão + u32 BE len + nome da classe + payload (até o próximo 'XIII' marker)."""
import re, struct
MAG = re.compile(rb'XIII(.{4})\x00\x00\x00([\x04-\x30])', re.S)
def records(d):
    ms=[]
    for m in MAG.finditer(d):
        n=m.group(2)[0]; name=d[m.end():m.end()+n]
        if re.fullmatch(rb'[A-Za-z0-9_]+',name):
            ms.append((m.start(), m.end()+n, name.decode(), m.group(1)))
    out=[]
    for i,(s,pe,name,ver) in enumerate(ms):
        e = ms[i+1][0] if i+1<len(ms) else len(d)
        out.append(dict(cls=name, ver=ver.hex(), start=s, payload=d[pe:e]))
    return out
