/*
 * newGFX — Moteur de quantification perceptuelle, ajustements image et tramage Amiga
 * Inspiré de RetroPix (OkLab, CIELAB, YUV, RGB, k-means, Wu, Median Cut, Octree, Floyd-Steinberg, etc.)
 * Règle stricte : COLOR00 (index 0) est TOUJOURS noir (#000 / RGB4 0,0,0).
 */
'use strict';

window.NewGfxQuantize = (function () {
  function clamp8(v) { return v < 0 ? 0 : (v > 255 ? 255 : (v | 0)); }
  function clamp4(v) { return v < 0 ? 0 : (v > 15 ? 15 : (v | 0)); }

  function srgbToLin(c) {
    var x = c / 255;
    return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
  }

  function linToSrgb(v) {
    if (v <= 0) return 0;
    if (v >= 1) return 255;
    return v <= 0.0031308 ? Math.round(v * 12.92 * 255) : Math.round((1.055 * Math.pow(v, 1 / 2.4) - 0.055) * 255);
  }

  function toOKLAB(r, g, b) {
    var lr = srgbToLin(r), lg = srgbToLin(g), lb = srgbToLin(b);
    var l = 0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb;
    var m = 0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb;
    var s = 0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb;
    var l_ = Math.cbrt(l), m_ = Math.cbrt(m), s_ = Math.cbrt(s);
    return [
      0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_,
      1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_,
      0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_
    ];
  }

  function toLAB(r, g, b) {
    var lr = srgbToLin(r), lg = srgbToLin(g), lb = srgbToLin(b);
    var x = (0.4124564 * lr + 0.3575761 * lg + 0.1804375 * lb) / 0.95047;
    var y = (0.2126729 * lr + 0.7151522 * lg + 0.0721750 * lb) / 1.00000;
    var z = (0.0193339 * lr + 0.1191920 * lg + 0.9503041 * lb) / 1.08883;
    function f(t) { return t > 0.008856 ? Math.cbrt(t) : (7.787 * t + 16 / 116); }
    var fx = f(x), fy = f(y), fz = f(z);
    return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
  }

  function toYUV(r, g, b) {
    return [
      0.299 * r + 0.587 * g + 0.114 * b,
      -0.14713 * r - 0.28886 * g + 0.436 * b,
      0.615 * r - 0.51499 * g - 0.10001 * b
    ];
  }

  function makeConverter(space, chromaWeight) {
    var w = chromaWeight || 1.0;
    if (space === 'oklab') return function (r, g, b) { var c = toOKLAB(r, g, b); return [c[0], c[1] * w, c[2] * w]; };
    if (space === 'lab') return function (r, g, b) { var c = toLAB(r, g, b); return [c[0], c[1] * w, c[2] * w]; };
    if (space === 'yuv') return function (r, g, b) { var c = toYUV(r, g, b); return [c[0], c[1] * w, c[2] * w]; };
    return function (r, g, b) { return [r, g, b]; };
  }

  function dist2(a, b) {
    var d0 = a[0] - b[0], d1 = a[1] - b[1], d2 = a[2] - b[2];
    return d0 * d0 + d1 * d1 + d2 * d2;
  }

  // Quantification matérielle Amiga RGB4 (0..15 -> 0..255)
  function snapToRgb4(r, g, b) {
    return {
      r: clamp4(Math.round(clamp8(r) / 17)),
      g: clamp4(Math.round(clamp8(g) / 17)),
      b: clamp4(Math.round(clamp8(b) / 17))
    };
  }

  function rgb4To888(c) {
    return [c.r * 17, c.g * 17, c.b * 17];
  }

  // Ajustements d'image (Exposition, Gamma, Contraste, Saturation, Auto-levels, Netteté)
  function applyAdjustments(rgba, w, h, adj) {
    var out = new Uint8ClampedArray(rgba);
    var n = w * h;
    var i;

    if (adj.autoLevels) {
      var minR = 255, minG = 255, minB = 255;
      var maxR = 0, maxG = 0, maxB = 0;
      for (i = 0; i < n; i++) {
        var o = i * 4;
        if (out[o + 3] < 128) continue;
        if (out[o] < minR) minR = out[o];
        if (out[o] > maxR) maxR = out[o];
        if (out[o + 1] < minG) minG = out[o + 1];
        if (out[o + 1] > maxG) maxG = out[o + 1];
        if (out[o + 2] < minB) minB = out[o + 2];
        if (out[o + 2] > maxB) maxB = out[o + 2];
      }
      var sR = maxR > minR ? 255 / (maxR - minR) : 1;
      var sG = maxG > minG ? 255 / (maxG - minG) : 1;
      var sB = maxB > minB ? 255 / (maxB - minB) : 1;
      for (i = 0; i < n; i++) {
        var o2 = i * 4;
        out[o2] = clamp8((out[o2] - minR) * sR);
        out[o2 + 1] = clamp8((out[o2 + 1] - minG) * sG);
        out[o2 + 2] = clamp8((out[o2 + 2] - minB) * sB);
      }
    }

    var expMul = Math.pow(2, adj.exposure || 0);
    var gammaInv = 1 / (adj.gamma || 1);
    var contrast = adj.contrast || 0;
    var cFactor = (1 + contrast) / (1 - Math.min(0.95, contrast) * 0.5);
    var sat = adj.saturation !== undefined ? adj.saturation : 1;

    for (i = 0; i < n; i++) {
      var idx = i * 4;
      if (out[idx + 3] < 128) {
        out[idx] = 0; out[idx + 1] = 0; out[idx + 2] = 0; out[idx + 3] = 255;
        continue;
      }
      var r = (out[idx] / 255) * expMul;
      var g = (out[idx + 1] / 255) * expMul;
      var b = (out[idx + 2] / 255) * expMul;

      r = Math.pow(Math.max(0, Math.min(1, r)), gammaInv);
      g = Math.pow(Math.max(0, Math.min(1, g)), gammaInv);
      b = Math.pow(Math.max(0, Math.min(1, b)), gammaInv);

      if (contrast !== 0) {
        r = (r - 0.5) * cFactor + 0.5;
        g = (g - 0.5) * cFactor + 0.5;
        b = (b - 0.5) * cFactor + 0.5;
      }

      if (sat !== 1) {
        var lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        r = lum + (r - lum) * sat;
        g = lum + (g - lum) * sat;
        b = lum + (b - lum) * sat;
      }

      out[idx] = clamp8(r * 255);
      out[idx + 1] = clamp8(g * 255);
      out[idx + 2] = clamp8(b * 255);
      out[idx + 3] = 255;
    }

    var sharp = adj.sharpen || 0;
    if (sharp > 0.01) {
      var copy = new Uint8ClampedArray(out);
      for (var y = 1; y < h - 1; y++) {
        for (var x = 1; x < w - 1; x++) {
          var p = (y * w + x) * 4;
          for (var ch = 0; ch < 3; ch++) {
            var center = copy[p + ch];
            var blur = (copy[p - 4 + ch] + copy[p + 4 + ch] + copy[p - w * 4 + ch] + copy[p + w * 4 + ch]) * 0.25;
            out[p + ch] = clamp8(center + (center - blur) * sharp);
          }
        }
      }
    }

    return out;
  }

  // Histogramme quantifié 5 bits/canal (32768 bins max) pour quantification rapide
  function buildBins(rgba, w, h) {
    var map = new Map();
    var n = w * h;
    for (var i = 0; i < n; i++) {
      var o = i * 4;
      var r = rgba[o], g = rgba[o + 1], b = rgba[o + 2];
      // Ignorer les pixels quasi-noirs lors de la sélection des couleurs 1..N-1 (car COLOR00 = noir)
      if (r < 9 && g < 9 && b < 9) continue;
      var key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
      var bin = map.get(key);
      if (!bin) {
        bin = { rSum: 0, gSum: 0, bSum: 0, count: 0, r: 0, g: 0, b: 0 };
        map.set(key, bin);
      }
      bin.rSum += r;
      bin.gSum += g;
      bin.bSum += b;
      bin.count++;
    }
    var bins = Array.from(map.values());
    for (var j = 0; j < bins.length; j++) {
      bins[j].r = bins[j].rSum / bins[j].count;
      bins[j].g = bins[j].gSum / bins[j].count;
      bins[j].b = bins[j].bSum / bins[j].count;
    }
    return bins;
  }

  // Median Cut / Wu (variance)
  function cutQuantize(bins, k, useVariance) {
    if (k <= 0 || bins.length === 0) return [];
    if (bins.length <= k) return bins.map(function (b) { return [b.r, b.g, b.b]; });

    function boxStats(arr) {
      var rMin = 255, gMin = 255, bMin = 255, rMax = 0, gMax = 0, bMax = 0;
      var rSum = 0, gSum = 0, bSum = 0, cnt = 0;
      for (var i = 0; i < arr.length; i++) {
        var b = arr[i];
        if (b.r < rMin) rMin = b.r; if (b.r > rMax) rMax = b.r;
        if (b.g < gMin) gMin = b.g; if (b.g > gMax) gMax = b.g;
        if (b.b < bMin) bMin = b.b; if (b.b > b.bMax) bMax = b.b;
        if (b.b > bMax) bMax = b.b;
        rSum += b.r * b.count; gSum += b.g * b.count; bSum += b.b * b.count; cnt += b.count;
      }
      var rMean = rSum / cnt, gMean = gSum / cnt, bMean = bSum / cnt;
      var score = Math.max(rMax - rMin, gMax - gMin, bMax - bMin);
      if (useVariance) {
        var vr = 0, vg = 0, vb = 0;
        for (var j = 0; j < arr.length; j++) {
          var c = arr[j];
          vr += (c.r - rMean) * (c.r - rMean) * c.count;
          vg += (c.g - gMean) * (c.g - gMean) * c.count;
          vb += (c.b - bMean) * (c.b - bMean) * c.count;
        }
        score = vr + vg + vb;
      }
      var ch = (rMax - rMin >= gMax - gMin && rMax - rMin >= bMax - bMin) ? 'r' : ((gMax - gMin >= bMax - bMin) ? 'g' : 'b');
      return { bins: arr, score: score, ch: ch, mean: [rMean, gMean, bMean] };
    }

    var boxes = [boxStats(bins)];
    while (boxes.length < k) {
      boxes.sort(function (a, b) { return b.score - a.score; });
      var best = boxes[0];
      if (best.bins.length < 2) break;
      boxes.shift();
      var ch = best.ch;
      best.bins.sort(function (a, b) { return a[ch] - b[ch]; });
      var mid = Math.floor(best.bins.length / 2);
      boxes.push(boxStats(best.bins.slice(0, mid)));
      boxes.push(boxStats(best.bins.slice(mid)));
    }
    return boxes.map(function (b) { return b.mean; });
  }

  // Octree
  function octreeQuantize(bins, k) {
    if (k <= 0 || bins.length === 0) return [];
    var root = { rSum: 0, gSum: 0, bSum: 0, count: 0, children: new Array(8), isLeaf: false };
    var levels = [[], [], [], [], [], [], [], []];

    function insert(node, r, g, b, cnt, depth) {
      if (depth === 8) {
        node.isLeaf = true;
        node.rSum += r * cnt; node.gSum += g * cnt; node.bSum += b * cnt; node.count += cnt;
        return;
      }
      var shift = 7 - depth;
      var idx = (((r >> shift) & 1) << 2) | (((g >> shift) & 1) << 1) | ((b >> shift) & 1);
      if (!node.children[idx]) {
        node.children[idx] = { rSum: 0, gSum: 0, bSum: 0, count: 0, children: new Array(8), isLeaf: false };
        levels[depth].push(node.children[idx]);
      }
      insert(node.children[idx], r, g, b, cnt, depth + 1);
    }

    for (var i = 0; i < bins.length; i++) {
      insert(root, Math.round(bins[i].r), Math.round(bins[i].g), Math.round(bins[i].b), bins[i].count, 0);
    }

    function countLeaves(n) {
      if (n.isLeaf) return 1;
      var c = 0;
      for (var i = 0; i < 8; i++) if (n.children[i]) c += countLeaves(n.children[i]);
      return c;
    }

    var leaves = countLeaves(root);
    for (var d = 6; d >= 0 && leaves > k; d--) {
      var arr = levels[d];
      for (var j = 0; j < arr.length && leaves > k; j++) {
        var nd = arr[j];
        if (nd.isLeaf) continue;
        var merged = 0;
        for (var c = 0; c < 8; c++) {
          var ch = nd.children[c];
          if (ch) {
            nd.rSum += ch.rSum; nd.gSum += ch.gSum; nd.bSum += ch.bSum; nd.count += ch.count;
            nd.children[c] = null;
            merged++;
          }
        }
        if (merged > 0) {
          nd.isLeaf = true;
          leaves -= (merged - 1);
        }
      }
    }

    var res = [];
    (function collect(n) {
      if (n.isLeaf && n.count > 0) {
        res.push([n.rSum / n.count, n.gSum / n.count, n.bSum / n.count]);
        return;
      }
      for (var i = 0; i < 8; i++) if (n.children[i]) collect(n.children[i]);
    })(root);
    return res.slice(0, k);
  }

  // K-means perceptuel (dans l'espace choisi)
  function kmeansQuantize(bins, k, conv, iterations) {
    if (k <= 0 || bins.length === 0) return [];
    var seeds = cutQuantize(bins, k, true);
    var centers = seeds.map(function (c) { return conv(c[0], c[1], c[2]); });
    var binPts = bins.map(function (b) { return conv(b.r, b.g, b.b); });
    var iters = iterations || 10;

    for (var it = 0; it < iters; it++) {
      var sums = [];
      for (var c = 0; c < centers.length; c++) sums.push([0, 0, 0, 0, 0, 0, 0]); // c0,c1,c2,r,g,b,cnt
      for (var i = 0; i < bins.length; i++) {
        var pt = binPts[i];
        var best = 0, bestD = Infinity;
        for (var j = 0; j < centers.length; j++) {
          var d = dist2(pt, centers[j]);
          if (d < bestD) { bestD = d; best = j; }
        }
        var cnt = bins[i].count;
        sums[best][0] += pt[0] * cnt; sums[best][1] += pt[1] * cnt; sums[best][2] += pt[2] * cnt;
        sums[best][3] += bins[i].r * cnt; sums[best][4] += bins[i].g * cnt; sums[best][5] += bins[i].b * cnt;
        sums[best][6] += cnt;
      }
      for (var m = 0; m < centers.length; m++) {
        if (sums[m][6] > 0) {
          centers[m] = [sums[m][0] / sums[m][6], sums[m][1] / sums[m][6], sums[m][2] / sums[m][6]];
          seeds[m] = [sums[m][3] / sums[m][6], sums[m][4] / sums[m][6], sums[m][5] / sums[m][6]];
        }
      }
    }
    return seeds;
  }

  // Génère la palette Amiga RGB4 avec COLOR00 = TOUJOURS NOIR (#000)
  function buildAmigaPalette(rgba, w, h, opts) {
    var totalColors = opts.colors || 32;
    var isEhb = !!opts.ehb;
    var baseSlots = isEhb ? 32 : totalColors;
    var freeSlots = Math.max(1, baseSlots - 1); // Slots 1 .. baseSlots-1
    var conv = makeConverter(opts.space || 'oklab', opts.chromaWeight || 1.0);
    var bins = buildBins(rgba, w, h);

    var rawColors = [];
    if (opts.quantizer === 'wu') rawColors = cutQuantize(bins, freeSlots, true);
    else if (opts.quantizer === 'mediancut') rawColors = cutQuantize(bins, freeSlots, false);
    else if (opts.quantizer === 'octree') rawColors = octreeQuantize(bins, freeSlots);
    else rawColors = kmeansQuantize(bins, freeSlots, conv, 10);

    // Slot 0 = TOUJOURS NOIR
    var palette = [{ r: 0, g: 0, b: 0 }];
    var seen = new Set(['0,0,0']);
    for (var i = 0; i < rawColors.length && palette.length < baseSlots; i++) {
      var c = snapToRgb4(rawColors[i][0], rawColors[i][1], rawColors[i][2]);
      var key = c.r + ',' + c.g + ',' + c.b;
      if (!seen.has(key)) {
        seen.add(key);
        palette.push(c);
      }
    }
    while (palette.length < baseSlots) {
      palette.push({ r: 0, g: 0, b: 0 });
    }

    // En mode EHB (64 couleurs), les couleurs 32..63 sont la moitié de 0..31
    if (isEhb) {
      for (var e = 0; e < 32; e++) {
        palette.push({
          r: palette[e].r >> 1,
          g: palette[e].g >> 1,
          b: palette[e].b >> 1
        });
      }
    }
    return palette;
  }

  var DIFFUSION_KERNELS = {
    floyd: { div: 16, taps: [[1,0,7],[-1,1,3],[0,1,5],[1,1,1]] },
    jarvis: { div: 48, taps: [[1,0,7],[2,0,5],[-2,1,3],[-1,1,5],[0,1,7],[1,1,5],[2,1,3],[-2,2,1],[-1,2,3],[0,2,5],[1,2,3],[2,2,1]] },
    stucki: { div: 42, taps: [[1,0,8],[2,0,4],[-2,1,2],[-1,1,4],[0,1,8],[1,1,4],[2,1,2],[-2,2,1],[-1,2,2],[0,2,4],[1,2,2],[2,2,1]] },
    atkinson: { div: 8, taps: [[1,0,1],[2,0,1],[-1,1,1],[0,1,1],[1,1,1],[0,2,1]] },
    sierralite: { div: 4, taps: [[1,0,2],[-1,1,1],[0,1,1]] }
  };

  var BAYER4 = [
    [ 0/16,  8/16,  2/16, 10/16],
    [12/16,  4/16, 14/16,  6/16],
    [ 3/16, 11/16,  1/16,  9/16],
    [15/16,  7/16, 13/16,  5/16]
  ];

  // Convertit une image RGBA en indices palette (0..N-1) avec tramage optionnel
  function mapImageToPalette(rgba, w, h, palette, opts) {
    var conv = makeConverter(opts.space || 'oklab', opts.chromaWeight || 1.0);
    var pal888 = palette.map(rgb4To888);
    var palSpace = pal888.map(function (c) { return conv(c[0], c[1], c[2]); });
    var indices = new Uint8Array(w * h);
    var dith = opts.dither || 'none';
    var strength = opts.ditherStrength !== undefined ? opts.ditherStrength : 1.0;
    var serpentine = opts.serpentine !== false;

    function nearest(r, g, b) {
      var pt = conv(clamp8(r), clamp8(g), clamp8(b));
      var best = 0, bestD = Infinity;
      for (var i = 0; i < palSpace.length; i++) {
        var d = dist2(pt, palSpace[i]);
        if (d < bestD) { bestD = d; best = i; }
      }
      return best;
    }

    if (dith === 'none') {
      for (var i = 0; i < w * h; i++) {
        var o = i * 4;
        indices[i] = nearest(rgba[o], rgba[o + 1], rgba[o + 2]);
      }
      return indices;
    }

    if (dith === 'bayer4') {
      var spread = 48 * strength;
      for (var y = 0; y < h; y++) {
        for (var x = 0; x < w; x++) {
          var o2 = (y * w + x) * 4;
          var t = (BAYER4[y & 3][x & 3] - 0.5) * spread;
          indices[y * w + x] = nearest(rgba[o2] + t, rgba[o2 + 1] + t, rgba[o2 + 2] + t);
        }
      }
      return indices;
    }

    var kernel = DIFFUSION_KERNELS[dith] || DIFFUSION_KERNELS.floyd;
    var buf = new Float32Array(w * h * 3);
    for (var k = 0; k < w * h; k++) {
      buf[k * 3] = rgba[k * 4];
      buf[k * 3 + 1] = rgba[k * 4 + 1];
      buf[k * 3 + 2] = rgba[k * 4 + 2];
    }

    for (var y2 = 0; y2 < h; y2++) {
      var rev = serpentine && (y2 & 1);
      var xStart = rev ? w - 1 : 0;
      var xEnd = rev ? -1 : w;
      var xStep = rev ? -1 : 1;
      for (var x2 = xStart; x2 !== xEnd; x2 += xStep) {
        var p = (y2 * w + x2) * 3;
        var or = buf[p], og = buf[p + 1], ob = buf[p + 2];
        var bestIdx = nearest(or, og, ob);
        indices[y2 * w + x2] = bestIdx;
        var qr = pal888[bestIdx][0], qg = pal888[bestIdx][1], qb = pal888[bestIdx][2];
        var er = (or - qr) * strength, eg = (og - qg) * strength, eb = (ob - qb) * strength;
        for (var tIdx = 0; tIdx < kernel.taps.length; tIdx++) {
          var tap = kernel.taps[tIdx];
          var nx = x2 + (rev ? -tap[0] : tap[0]);
          var ny = y2 + tap[1];
          if (nx >= 0 && nx < w && ny >= 0 && ny < h) {
            var np = (ny * w + nx) * 3;
            var factor = tap[2] / kernel.div;
            buf[np] += er * factor;
            buf[np + 1] += eg * factor;
            buf[np + 2] += eb * factor;
          }
        }
      }
    }
    return indices;
  }

  return {
    applyAdjustments: applyAdjustments,
    buildAmigaPalette: buildAmigaPalette,
    mapImageToPalette: mapImageToPalette,
    rgb4To888: rgb4To888,
    clamp4: clamp4
  };
})();
