"""Parser de HGThingResource (.hgt) e do indice de recursos do ResourceSet.

.hgt = registros XIII: HGThingResource, depois varios HGResourceMove; cada Move tem XIIISequenceList(s) com
XIIISequenceNode(s) cujo payload contem o NOME do grafico (string com u32 de tamanho) e, as vezes, um nome de som/efeito (spb1...).
Move 0 = estado intacto (A); moves seguintes = estagios de dano (B, C, D).
"""
import re, struct
from xiii import records

def _strs(p):
    out, i = [], 0
    while i < len(p) - 4:
        n = struct.unpack_from('>I', p, i)[0]
        if 3 <= n <= 48 and i + 4 + n <= len(p) and re.fullmatch(rb'[ -~]+', p[i+4:i+4+n]):
            out.append(p[i+4:i+4+n].decode('latin-1')); i += 4 + n
        else:
            i += 1
    return out

def parse_hgt(d):
    """Retorna lista de moves; cada move = lista de nomes de graficos (na ordem)."""
    moves = []
    for r in records(d):
        if r['cls'] == 'HGResourceMove':
            moves.append([])
        elif r['cls'] == 'XIIISequenceNode' and moves:
            s = _strs(r['payload'])
            if s:
                moves[-1].append(s[0])
    return moves

def node_names(resource_set_bytes):
    """Lista ordenada dos nomes dos HGResourceNode (indice usado por ThingInfo/BuildingInfo)."""
    out = []
    for r in records(resource_set_bytes):
        if r['cls'] == 'HGResourceNode':
            s = _strs(r['payload'])
            out.append(s[0] if s else None)
    return out

def info_index(info_payload):
    """Indice do no (u16 BE) = 2 bytes antes do primeiro 0xFF depois do offset 30 do *Info."""
    k = info_payload.find(b'\xff', 30)
    return struct.unpack_from('>H', info_payload, k - 2)[0] if k >= 2 else None


def logix_resource_table(logix):
    """Tabela de recursos da fase (no Logix): u32 contagem, depois N strings (u32 len + texto) consecutivas,
    comecando em 'not_used'. Os indices (u16 @ offset 35) dos *Info apontam para esta tabela."""
    i = logix.find(b'\x00\x00\x00\x08not_used')
    if i < 4:
        return []
    n = struct.unpack_from('>I', logix, i - 4)[0]
    out, p = [], i
    for _ in range(n):
        ln = struct.unpack_from('>I', logix, p)[0]
        out.append(logix[p+4:p+4+ln].decode('latin-1'))
        p += 4 + ln
    return out


def lookup(hg, name):
    """hg: dict nome_minusculo -> moves. Nome da tabela = nome do .hgt + digitos de variante; tenta exato, depois maior prefixo."""
    if not name:
        return None
    l = name.lower()
    if l in hg:
        return hg[l]
    for k in range(len(l) - 1, 5, -1):
        if l[:k] in hg:
            return hg[l[:k]]
    return None


def resource_defs(resource_set_bytes):
    """Definicoes por fase (ResourceSet): nome_do_no -> lista de moves; cada move = lista de (grafico, x, y).
    (x,y) = deslocamento do canto sup. esquerdo do grafico em relacao a ancora do objeto (usado pelos .bmp de andares/telhados;
    para g13 e 0,0 porque o hotspot esta no proprio g13)."""
    cur, defs = None, {}
    for r in records(resource_set_bytes):
        c, p = r['cls'], r['payload']
        if c == 'HGResourceNode':
            s = _strs(p)
            cur = s[0] if s else None
            if cur is not None:
                defs[cur] = []
        elif c == 'HGResourceMove' and cur is not None:
            defs[cur].append([])
        elif c == 'XIIISequenceNode' and cur is not None and defs.get(cur):
            m = re.search(rb'\x00\x00\x00([\x02-\x30])([ -~]{2,})', p[4:])
            if not m:
                continue
            n = m.group(1)[0]
            s0 = 4 + m.end(1)
            name = p[s0:s0 + n].decode('latin-1')
            rest = p[s0 + n:]
            if len(rest) >= 12:
                _, x, y = struct.unpack_from('>iii', rest, 0)
                defs[cur][-1].append((name, x, y))
    return {k: v for k, v in defs.items() if v}
