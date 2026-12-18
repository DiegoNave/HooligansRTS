"use strict";
/* Recolorização das camisas nos sprites.
   Máscara por tipo de unidade (faixa do torso + classe de cor original),
   preservando pele/cabelo/calça; a cor nova é amostrada da própria imagem
   mnshirtNN.bmp (corpo central), o que aproxima o layout (listras, metades,
   faixa central) mantendo o sombreamento original pela luminância.
   A mesma máscara existe em build/build_mp.py (recolor_check.png). */
(function (root) {
  function isSkin(r, g, b) { return r > 90 && r > g + 18 && g >= b - 5 && r > b + 35; }
  function maskPixel(kind, r, g, b, ry) {
    const sat = Math.max(r, g, b) - Math.min(r, g, b);
    const lum = (r + g + b) / 3;
    if (isSkin(r, g, b)) return false;
    switch (kind) {
      case "leader":    return ry > 0.18 && ry < 0.52 && sat < 45 && lum > 15 && lum < 215;
      case "rat":       return ry > 0.20 && ry < 0.50 && sat < 50 && lum > 70 && lum < 215;
      case "raver":     return ry > 0.18 && ry < 0.52 && ((sat < 45 && lum > 110) || (g > 120 && g > r + 40));
      case "hool":      return ry > 0.15 && ry < 0.68 && sat < 55 && lum > 95;
      case "biker":     return ry > 0.18 && ry < 0.52 && sat < 50 && lum < 190;
      case "bulch":     return ry > 0.20 && ry < 0.52 && sat < 45 && lum > 60 && lum < 200;
      case "supporter": case "owner": return ry > 0.20 && ry < 0.50 && sat < 55 && lum > 60 && lum < 215;
      default: return false; // police nunca recoloriza
    }
  }
  /* data: ImageData-like {data:Uint8ClampedArray,width,height} do quadro;
     shirt: {data,width,height} da mnshirt (98x98, alfa 0 = fundo).
     Modifica data no lugar; devolve nº de pixels recoloridos. */
  function recolorImageData(img, kind, shirt) {
    const w = img.width, h = img.height, d = img.data;
    const sd = shirt.data, sw = shirt.width;
    let changed = 0;
    for (let y = 0; y < h; y++) {
      const ry = y / h;
      const sy = Math.min(shirt.height - 1, Math.floor(18 + ry * 70));
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const r = d[i], g = d[i + 1], b = d[i + 2], a = d[i + 3];
        if (a < 200 || !maskPixel(kind, r, g, b, ry)) continue;
        const sx = Math.min(sw - 1, Math.floor(28 + (x / Math.max(1, w - 1)) * 42));
        const si = (sy * sw + sx) * 4;
        if (sd[si + 3] === 0) continue;
        const sr = sd[si], sg = sd[si + 1], sb = sd[si + 2];
        const lum = (r + g + b) / 3;
        const factor = 0.45 + (lum / 255) * 0.85;
        const add = (sr > 200 && sg > 200 && sb > 200) ? lum * 0.12 : 0;
        d[i]     = Math.min(255, sr * factor + add);
        d[i + 1] = Math.min(255, sg * factor + add);
        d[i + 2] = Math.min(255, sb * factor + add);
        changed++;
      }
    }
    return changed;
  }
  const api = { isSkin, maskPixel, recolorImageData };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.HMP_RECOLOR = api;
})(typeof window !== "undefined" ? window : globalThis);
