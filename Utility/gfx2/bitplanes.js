/*
 * newGFX — Génération des Bitplanes Amiga (Planar / Interleaved), Palette & Copperlist
 * Règle stricte : COLOR00 (index 0) est TOUJOURS $000 (noir).
 */
'use strict';

window.NewGfxBitplanes = (function () {
  function rgb4ToWord(c, index) {
    if (index === 0) return 0x000;
    return ((c.r & 0x0f) << 8) | ((c.g & 0x0f) << 4) | (c.b & 0x0f);
  }

  function hexWord(v) {
    return '$' + (v & 0xffff).toString(16).toUpperCase().padStart(4, '0');
  }

  function hexColorWord(v) {
    return '$' + (v & 0x0fff).toString(16).toUpperCase().padStart(3, '0');
  }

  function generateBitplanes(indices, width, height, depth) {
    var bytesPerLine = Math.ceil(width / 8);
    var planeSize = bytesPerLine * height;
    var planes = [];
    for (var p = 0; p < depth; p++) {
      planes.push(new Uint8Array(planeSize));
    }

    for (var y = 0; y < height; y++) {
      var rowOff = y * width;
      var lineOff = y * bytesPerLine;
      for (var x = 0; x < width; x++) {
        var colorIdx = indices[rowOff + x];
        var byteIdx = lineOff + (x >> 3);
        var mask = 1 << (7 - (x & 7));
        for (var pl = 0; pl < depth; pl++) {
          if ((colorIdx >> pl) & 1) {
            planes[pl][byteIdx] |= mask;
          }
        }
      }
    }
    return { planes: planes, bytesPerLine: bytesPerLine, planeSize: planeSize };
  }

  function createRawPlanar(planes) {
    var total = 0;
    for (var i = 0; i < planes.length; i++) total += planes[i].length;
    var out = new Uint8Array(total);
    var off = 0;
    for (var j = 0; j < planes.length; j++) {
      out.set(planes[j], off);
      off += planes[j].length;
    }
    return out;
  }

  function createRawInterleaved(planes, bytesPerLine, height) {
    var depth = planes.length;
    var out = new Uint8Array(bytesPerLine * height * depth);
    var off = 0;
    for (var y = 0; y < height; y++) {
      var start = y * bytesPerLine;
      for (var p = 0; p < depth; p++) {
        out.set(planes[p].subarray(start, start + bytesPerLine), off);
        off += bytesPerLine;
      }
    }
    return out;
  }

  function createPaletteBinary(palette) {
    var count = Math.min(32, palette.length);
    var out = new Uint8Array(count * 2);
    for (var i = 0; i < count; i++) {
      var w = rgb4ToWord(palette[i], i);
      out[i * 2] = (w >> 8) & 0xff;
      out[i * 2 + 1] = w & 0xff;
    }
    return out;
  }

  function generateCopperText(palette, opts) {
    var fmt = (opts && opts.format) || 'asm';
    var includeRegs = !!(opts && opts.includeRegs);
    var hires = !!(opts && opts.hires);
    var depth = (opts && opts.depth) || 5;
    var width = (opts && opts.width) || 320;
    var interleaved = !!(opts && opts.interleaved);
    var bytesPerLine = Math.ceil(width / 8);
    var bplcon0 = ((depth & 7) << 12) | 0x0200 | (hires ? 0x8000 : 0);
    var mod = interleaved ? bytesPerLine * (depth - 1) : 0;

    var lines = [];
    lines.push('; ========================================');
    lines.push('; newGFX — Copperlist Amiga OCS/ECS');
    lines.push('; COLOR00 toujours noir ($000)');
    lines.push('; ========================================');

    if (includeRegs) {
      var diwstrt = (opts && opts.diwstrt) || '2C81';
      var diwstop = (opts && opts.diwstop) || '2CC1';
      var ddfstrt = (opts && opts.ddfstrt) || (hires ? '003C' : '0038');
      var ddfstop = (opts && opts.ddfstop) || (hires ? '00D4' : '00D0');
      lines.push('');
      lines.push('\tdc.w\t$008E,$' + diwstrt.replace('$', '').toUpperCase() + '\t; DIWSTRT');
      lines.push('\tdc.w\t$0090,$' + diwstop.replace('$', '').toUpperCase() + '\t; DIWSTOP');
      lines.push('\tdc.w\t$0092,$' + ddfstrt.replace('$', '').toUpperCase() + '\t; DDFSTRT');
      lines.push('\tdc.w\t$0094,$' + ddfstop.replace('$', '').toUpperCase() + '\t; DDFSTOP');
      lines.push('\tdc.w\t$0100,' + hexWord(bplcon0) + '\t; BPLCON0 (' + depth + ' plans' + (hires ? ', HiRes' : ', LoRes') + ')');
      lines.push('\tdc.w\t$0102,$0000\t; BPLCON1');
      lines.push('\tdc.w\t$0104,$0000\t; BPLCON2');
      lines.push('\tdc.w\t$0108,' + hexWord(mod) + '\t; BPL1MOD');
      lines.push('\tdc.w\t$010A,' + hexWord(mod) + '\t; BPL2MOD');
    }

    lines.push('');
    var palCount = Math.min(32, palette.length);
    for (var i = 0; i < palCount; i++) {
      var w = rgb4ToWord(palette[i], i);
      var reg = 0x180 + i * 2;
      var cName = 'COLOR' + (i < 10 ? '0' : '') + i;
      if (fmt === 'cmove') {
        lines.push(cName + ' = ' + hexColorWord(w));
      } else {
        lines.push('\tdc.w\t' + hexWord(reg) + ',' + hexColorWord(w) + '\t; ' + cName + (i === 0 ? ' (Noir force)' : ''));
      }
    }

    lines.push('');
    lines.push('\tdc.w\t$FFFF,$FFFE\t; Fin Copperlist');
    return lines.join('\n');
  }

  function createCopperBinary(palette, opts) {
    var words = [];
    if (opts && opts.includeRegs) {
      var hires = !!(opts && opts.hires);
      var depth = (opts && opts.depth) || 5;
      var width = (opts && opts.width) || 320;
      var interleaved = !!(opts && opts.interleaved);
      var bytesPerLine = Math.ceil(width / 8);
      var bplcon0 = ((depth & 7) << 12) | 0x0200 | (hires ? 0x8000 : 0);
      var mod = interleaved ? bytesPerLine * (depth - 1) : 0;
      words.push(0x008e, parseInt(((opts && opts.diwstrt) || '2C81').replace('$', ''), 16) & 0xffff);
      words.push(0x0090, parseInt(((opts && opts.diwstop) || '2CC1').replace('$', ''), 16) & 0xffff);
      words.push(0x0092, parseInt(((opts && opts.ddfstrt) || (hires ? '003C' : '0038')).replace('$', ''), 16) & 0xffff);
      words.push(0x0094, parseInt(((opts && opts.ddfstop) || (hires ? '00D4' : '00D0')).replace('$', ''), 16) & 0xffff);
      words.push(0x0100, bplcon0);
      words.push(0x0102, 0x0000);
      words.push(0x0104, 0x0000);
      words.push(0x0108, mod);
      words.push(0x010a, mod);
    }
    var palCount = Math.min(32, palette.length);
    for (var i = 0; i < palCount; i++) {
      words.push(0x0180 + i * 2, rgb4ToWord(palette[i], i));
    }
    words.push(0xffff, 0xfffe);
    var out = new Uint8Array(words.length * 2);
    for (var j = 0; j < words.length; j++) {
      out[j * 2] = (words[j] >> 8) & 0xff;
      out[j * 2 + 1] = words[j] & 0xff;
    }
    return out;
  }

  function generateFullAsm(imageName, width, height, depth, rawBytes, palette, opts) {
    var safeName = (imageName || 'image').replace(/[^a-zA-Z0-9_]/g, '_');
    var lines = [];
    lines.push('; ========================================================');
    lines.push('; newGFX — Export Assembleur 68000 Amiga (Devpac)');
    lines.push('; Image : ' + width + 'x' + height + ' | ' + depth + ' bitplanes | COLOR00 = $000');
    lines.push('; ========================================================');
    lines.push('');
    lines.push('\tSECTION\tCOPPER,DATA_C');
    lines.push(safeName + '_copper:');
    lines.push(generateCopperText(palette, Object.assign({}, opts, { format: 'asm', includeRegs: true, depth: depth, width: width })));
    lines.push('');
    lines.push('\tSECTION\tBITPLANES,DATA_C');
    lines.push(safeName + '_gfx:');
    for (var i = 0; i < rawBytes.length; i += 16) {
      var chunk = [];
      for (var j = i; j < Math.min(i + 16, rawBytes.length); j++) {
        chunk.push('$' + rawBytes[j].toString(16).toUpperCase().padStart(2, '0'));
      }
      lines.push('\tdc.b\t' + chunk.join(','));
    }
    lines.push('');
    return lines.join('\n');
  }

  return {
    rgb4ToWord: rgb4ToWord,
    hexColorWord: hexColorWord,
    generateBitplanes: generateBitplanes,
    createRawPlanar: createRawPlanar,
    createRawInterleaved: createRawInterleaved,
    createPaletteBinary: createPaletteBinary,
    generateCopperText: generateCopperText,
    createCopperBinary: createCopperBinary,
    generateFullAsm: generateFullAsm
  };
})();
