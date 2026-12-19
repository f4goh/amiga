/*
 * newGFX — Contrôleur principal Amiga Graphic Studio v2
 */
'use strict';

(function () {
  var Q = window.NewGfxQuantize;
  var B = window.NewGfxBitplanes;

  var state = {
    sourceImage: null,
    imageName: 'amiga_gfx',
    width: 320,
    height: 256,
    adjustedRgba: null,
    palette: [],
    indices: null,
    bitplanes: [],
    bytesPerLine: 40,
    rawBytes: new Uint8Array(0),
    selectedColor: 0
  };

  function el(id) { return document.getElementById(id); }

  function downloadBytes(u8, filename) {
    var blob = new Blob([u8], { type: 'application/octet-stream' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  function downloadText(txt, filename) {
    var bytes = new Uint8Array(txt.length);
    for (var i = 0; i < txt.length; i++) bytes[i] = txt.charCodeAt(i) & 0xff;
    downloadBytes(bytes, filename);
  }

  function getTargetSize() {
    var preset = el('resPreset').value;
    if (preset === 'orig' && state.sourceImage) {
      var w = Math.max(8, Math.ceil(state.sourceImage.width / 8) * 8);
      var h = Math.max(8, state.sourceImage.height);
      return { w: w, h: h };
    }
    if (preset === 'custom') {
      var cw = Math.max(16, Math.ceil((parseInt(el('customW').value, 10) || 320) / 8) * 8);
      var ch = Math.max(16, parseInt(el('customH').value, 10) || 256);
      return { w: cw, h: ch };
    }
    var parts = (preset === 'orig' ? '320x256' : preset).split('x');
    return { w: parseInt(parts[0], 10), h: parseInt(parts[1], 10) };
  }

  function getOptions() {
    var depth = parseInt(el('depthMode').value, 10) || 5;
    var isEhb = (depth === 6);
    var colors = isEhb ? 64 : (1 << depth);
    return {
      depth: depth,
      ehb: isEhb,
      colors: colors,
      interleaved: el('interleavedCheck').checked,
      quantizer: el('quantizerSelect').value,
      space: el('spaceSelect').value,
      chromaWeight: parseFloat(el('chromaWeight').value) || 1.0,
      dither: el('ditherSelect').value,
      ditherStrength: parseFloat(el('ditherStrength').value) || 0.85,
      serpentine: el('serpentineCheck').checked,
      autoLevels: el('autoLevelsCheck').checked,
      exposure: parseFloat(el('adjExposure').value) || 0,
      gamma: parseFloat(el('adjGamma').value) || 1,
      contrast: parseFloat(el('adjContrast').value) || 0,
      saturation: parseFloat(el('adjSaturation').value) || 1,
      sharpen: parseFloat(el('adjSharpen').value) || 0,
      hires: state.width >= 512,
      includeRegs: el('copperRegsCheck').checked,
      format: el('copperFormatSelect').value
    };
  }

  function renderSourceCanvas(rgba, w, h) {
    var zoom = parseInt(el('zoomSelect').value, 10) || 2;
    var c = el('originalCanvas');
    c.width = w;
    c.height = h;
    c.style.width = (w * zoom) + 'px';
    c.style.height = (h * zoom) + 'px';
    var ctx = c.getContext('2d');
    var img = ctx.createImageData(w, h);
    img.data.set(rgba);
    ctx.putImageData(img, 0, 0);
  }

  function renderAmigaCanvas() {
    var w = state.width, h = state.height;
    var zoom = parseInt(el('zoomSelect').value, 10) || 2;
    var c = el('amigaCanvas');
    c.width = w;
    c.height = h;
    c.style.width = (w * zoom) + 'px';
    c.style.height = (h * zoom) + 'px';
    var ctx = c.getContext('2d');
    var img = ctx.createImageData(w, h);
    var pal888 = state.palette.map(Q.rgb4To888);

    for (var i = 0; i < w * h; i++) {
      var idx = state.indices[i];
      var col = (idx === 0) ? [0, 0, 0] : (pal888[idx] || [0, 0, 0]);
      var o = i * 4;
      img.data[o] = col[0];
      img.data[o + 1] = col[1];
      img.data[o + 2] = col[2];
      img.data[o + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);

    if (el('gridCheck').checked && zoom >= 2) {
      ctx.strokeStyle = 'rgba(255,255,255,0.16)';
      ctx.lineWidth = 1;
      for (var gx = 0; gx < w; gx += 8) {
        ctx.beginPath(); ctx.moveTo(gx + 0.5, 0); ctx.lineTo(gx + 0.5, h); ctx.stroke();
      }
      for (var gy = 0; gy < h; gy += 8) {
        ctx.beginPath(); ctx.moveTo(0, gy + 0.5); ctx.lineTo(w, gy + 0.5); ctx.stroke();
      }
    }
  }

  function renderBitplaneCanvases() {
    var w = state.width, h = state.height, bpl = state.bytesPerLine;
    for (var p = 0; p < 6; p++) {
      var canvas = el('plane' + p + 'Canvas');
      if (!canvas) continue;
      canvas.width = w;
      canvas.height = h;
      var ctx = canvas.getContext('2d');
      var img = ctx.createImageData(w, h);
      if (p >= state.bitplanes.length) {
        ctx.putImageData(img, 0, 0);
        canvas.parentElement.style.opacity = '0.3';
        continue;
      }
      canvas.parentElement.style.opacity = '1';
      var planeData = state.bitplanes[p];
      for (var y = 0; y < h; y++) {
        var lineOff = y * bpl;
        var rowOff = y * w;
        for (var x = 0; x < w; x++) {
          var bit = (planeData[lineOff + (x >> 3)] >> (7 - (x & 7))) & 1;
          var o = (rowOff + x) * 4;
          var v = bit ? 255 : 0;
          img.data[o] = v; img.data[o + 1] = v; img.data[o + 2] = v; img.data[o + 3] = 255;
        }
      }
      ctx.putImageData(img, 0, 0);
    }
  }

  function renderPaletteGrid() {
    var grid = el('paletteGrid');
    grid.innerHTML = '';
    for (var i = 0; i < state.palette.length; i++) {
      (function (idx) {
        var c = idx === 0 ? { r: 0, g: 0, b: 0 } : state.palette[idx];
        var cell = document.createElement('div');
        cell.className = 'pal-cell' + (idx === 0 ? ' locked' : '') + (idx === state.selectedColor ? ' selected' : '');
        cell.style.background = 'rgb(' + (c.r * 17) + ',' + (c.g * 17) + ',' + (c.b * 17) + ')';
        cell.title = 'COLOR' + (idx < 10 ? '0' : '') + idx + ' = ' + B.hexColorWord(B.rgb4ToWord(c, idx)) + (idx === 0 ? ' (Noir verrouillé)' : '');
        cell.textContent = idx === 0 ? '00*' : String(idx);
        cell.addEventListener('click', function () {
          state.selectedColor = idx;
          syncColorEditor();
          renderPaletteGrid();
        });
        grid.appendChild(cell);
      })(i);
    }
    syncColorEditor();
  }

  function syncColorEditor() {
    var idx = state.selectedColor;
    var c = (idx === 0 || !state.palette[idx]) ? { r: 0, g: 0, b: 0 } : state.palette[idx];
    var isLocked = (idx === 0 || idx >= 32);
    el('editColorLabel').textContent = 'COLOR' + (idx < 10 ? '0' : '') + idx + ' (' + B.hexColorWord(B.rgb4ToWord(c, idx)) + ')' +
      (idx === 0 ? ' — Verrouillé Noir' : (idx >= 32 ? ' — EHB (auto)' : ''));
    el('editR').value = c.r;
    el('editG').value = c.g;
    el('editB').value = c.b;
    el('editR').disabled = isLocked;
    el('editG').disabled = isLocked;
    el('editB').disabled = isLocked;
  }

  function rebuildOutputs(keepPalette) {
    if (!state.sourceImage) return;
    var size = getTargetSize();
    state.width = size.w;
    state.height = size.h;

    var off = document.createElement('canvas');
    off.width = size.w;
    off.height = size.h;
    var octx = off.getContext('2d');
    octx.fillStyle = '#000000';
    octx.fillRect(0, 0, size.w, size.h);

    var sw = state.sourceImage.width, sh = state.sourceImage.height;
    var fit = el('fitMode').value;
    var dx = 0, dy = 0, dw = size.w, dh = size.h;
    if (fit === 'contain') {
      var s1 = Math.min(size.w / sw, size.h / sh);
      dw = Math.round(sw * s1); dh = Math.round(sh * s1);
      dx = Math.floor((size.w - dw) / 2); dy = Math.floor((size.h - dh) / 2);
    } else if (fit === 'cover') {
      var s2 = Math.max(size.w / sw, size.h / sh);
      dw = Math.round(sw * s2); dh = Math.round(sh * s2);
      dx = Math.floor((size.w - dw) / 2); dy = Math.floor((size.h - dh) / 2);
    }
    octx.imageSmoothingEnabled = true;
    octx.imageSmoothingQuality = 'high';
    octx.drawImage(state.sourceImage, dx, dy, dw, dh);

    var srcData = octx.getImageData(0, 0, size.w, size.h).data;
    var opts = getOptions();
    state.adjustedRgba = Q.applyAdjustments(srcData, size.w, size.h, opts);
    renderSourceCanvas(state.adjustedRgba, size.w, size.h);

    if (!keepPalette) {
      state.palette = Q.buildAmigaPalette(state.adjustedRgba, size.w, size.h, opts);
    }
    // Toujours forcer COLOR00 = noir
    state.palette[0] = { r: 0, g: 0, b: 0 };

    state.indices = Q.mapImageToPalette(state.adjustedRgba, size.w, size.h, state.palette, opts);
    var bp = B.generateBitplanes(state.indices, size.w, size.h, opts.depth);
    state.bitplanes = bp.planes;
    state.bytesPerLine = bp.bytesPerLine;
    state.rawBytes = opts.interleaved
      ? B.createRawInterleaved(state.bitplanes, state.bytesPerLine, size.h)
      : B.createRawPlanar(state.bitplanes);

    renderAmigaCanvas();
    renderBitplaneCanvases();
    renderPaletteGrid();
    el('copperPreview').value = B.generateCopperText(state.palette, opts);

    el('infoRes').textContent = size.w + '×' + size.h;
    el('infoPlanes').textContent = String(opts.depth);
    el('infoColors').textContent = String(opts.colors);
    el('infoRawSize').textContent = state.rawBytes.length.toLocaleString('fr-FR') + ' o';

    el('btnExportRaw').disabled = false;
    el('btnExportPal').disabled = false;
    el('btnExportCop').disabled = false;
    el('btnExportAsm').disabled = false;
  }

  function loadImageFromElement(img, name) {
    state.sourceImage = img;
    state.imageName = (name || 'image').replace(/\.[^.]+$/, '');
    state.selectedColor = 0;
    rebuildOutputs(false);
  }

  function loadFile(file) {
    if (!file) return;
    var url = URL.createObjectURL(file);
    var img = new Image();
    img.onload = function () {
      URL.revokeObjectURL(url);
      loadImageFromElement(img, file.name);
    };
    img.src = url;
  }

  function generateSampleTestImage() {
    var c = document.createElement('canvas');
    c.width = 320;
    c.height = 256;
    var ctx = c.getContext('2d');
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, 320, 256);

    var sky = ctx.createLinearGradient(0, 0, 0, 150);
    sky.addColorStop(0, '#091540');
    sky.addColorStop(0.6, '#431259');
    sky.addColorStop(1, '#ff5e3a');
    ctx.fillStyle = sky;
    ctx.fillRect(16, 16, 288, 134);

    var sphere = ctx.createRadialGradient(135, 75, 8, 160, 95, 58);
    sphere.addColorStop(0, '#ffffff');
    sphere.addColorStop(0.35, '#ffaa00');
    sphere.addColorStop(0.75, '#cc1133');
    sphere.addColorStop(1, '#220011');
    ctx.fillStyle = sphere;
    ctx.beginPath();
    ctx.arc(160, 95, 56, 0, Math.PI * 2);
    ctx.fill();

    // Damier perspective style Amiga Boing
    for (var y = 154; y < 240; y += 14) {
      for (var x = 16; x < 304; x += 24) {
        var even = (((x / 24) | 0) + ((y / 14) | 0)) & 1;
        ctx.fillStyle = even ? '#1e3a8a' : '#38bdf8';
        ctx.fillRect(x, y, 24, 14);
      }
    }
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 20px monospace';
    ctx.fillText('AMIGA newGFX', 84, 215);

    var img = new Image();
    img.onload = function () { loadImageFromElement(img, 'amiga_test'); };
    img.src = c.toDataURL('image/png');
  }

  function init() {
    el('imageFileInput').addEventListener('change', function (e) {
      if (e.target.files && e.target.files[0]) loadFile(e.target.files[0]);
      e.target.value = '';
    });

    el('btnSampleTest').addEventListener('click', generateSampleTestImage);

    // Drag & drop + Coller Ctrl+V
    var dz = el('dropZone');
    dz.addEventListener('dragover', function (e) { e.preventDefault(); });
    dz.addEventListener('drop', function (e) {
      e.preventDefault();
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) {
        loadFile(e.dataTransfer.files[0]);
      }
    });
    window.addEventListener('paste', function (e) {
      var items = e.clipboardData && e.clipboardData.items;
      if (!items) return;
      for (var i = 0; i < items.length; i++) {
        if (items[i].type.indexOf('image/') === 0) {
          loadFile(items[i].getAsFile());
          break;
        }
      }
    });

    el('resPreset').addEventListener('change', function () {
      el('customResRow').style.display = (this.value === 'custom') ? 'flex' : 'none';
      rebuildOutputs(false);
    });

    var reQuantIds = ['customW', 'customH', 'fitMode', 'depthMode', 'quantizerSelect', 'spaceSelect',
      'chromaWeight', 'ditherSelect', 'ditherStrength', 'serpentineCheck', 'autoLevelsCheck',
      'adjExposure', 'adjGamma', 'adjContrast', 'adjSaturation', 'adjSharpen', 'interleavedCheck'];
    reQuantIds.forEach(function (id) {
      var node = el(id);
      if (!node) return;
      node.addEventListener('input', function () {
        el('chromaVal').textContent = parseFloat(el('chromaWeight').value).toFixed(2);
        el('ditherStrVal').textContent = Math.round(parseFloat(el('ditherStrength').value) * 100) + '%';
        el('expVal').textContent = parseFloat(el('adjExposure').value).toFixed(2);
        el('gammaVal').textContent = parseFloat(el('adjGamma').value).toFixed(2);
        el('contrastVal').textContent = parseFloat(el('adjContrast').value).toFixed(2);
        el('satVal').textContent = parseFloat(el('adjSaturation').value).toFixed(2);
        el('sharpVal').textContent = parseFloat(el('adjSharpen').value).toFixed(2);
        rebuildOutputs(false);
      });
    });

    ['zoomSelect', 'gridCheck'].forEach(function (id) {
      el(id).addEventListener('change', function () {
        if (!state.sourceImage) return;
        renderSourceCanvas(state.adjustedRgba, state.width, state.height);
        renderAmigaCanvas();
      });
    });

    ['copperRegsCheck', 'copperFormatSelect'].forEach(function (id) {
      el(id).addEventListener('change', function () {
        if (!state.palette.length) return;
        el('copperPreview').value = B.generateCopperText(state.palette, getOptions());
      });
    });

    ['editR', 'editG', 'editB'].forEach(function (id) {
      el(id).addEventListener('input', function () {
        var idx = state.selectedColor;
        if (idx <= 0 || idx >= 32 || !state.palette[idx]) return;
        state.palette[idx] = {
          r: Q.clamp4(parseInt(el('editR').value, 10) || 0),
          g: Q.clamp4(parseInt(el('editG').value, 10) || 0),
          b: Q.clamp4(parseInt(el('editB').value, 10) || 0)
        };
        if (state.palette.length === 64) {
          state.palette[idx + 32] = {
            r: state.palette[idx].r >> 1,
            g: state.palette[idx].g >> 1,
            b: state.palette[idx].b >> 1
          };
        }
        rebuildOutputs(true);
      });
    });

    el('btnResetAdj').addEventListener('click', function () {
      el('autoLevelsCheck').checked = false;
      el('adjExposure').value = 0;
      el('adjGamma').value = 1;
      el('adjContrast').value = 0;
      el('adjSaturation').value = 1;
      el('adjSharpen').value = 0.2;
      el('expVal').textContent = '0.00';
      el('gammaVal').textContent = '1.00';
      el('contrastVal').textContent = '0.00';
      el('satVal').textContent = '1.00';
      el('sharpVal').textContent = '0.20';
      rebuildOutputs(false);
    });

    el('btnCopyCopper').addEventListener('click', function () {
      if (navigator.clipboard && el('copperPreview').value) {
        navigator.clipboard.writeText(el('copperPreview').value);
      }
    });

    el('btnExportRaw').addEventListener('click', function () {
      if (state.rawBytes.length) downloadBytes(state.rawBytes, state.imageName + '.raw');
    });
    el('btnExportPal').addEventListener('click', function () {
      if (state.palette.length) downloadBytes(B.createPaletteBinary(state.palette), state.imageName + '.pal');
    });
    el('btnExportCop').addEventListener('click', function () {
      if (state.palette.length) downloadBytes(B.createCopperBinary(state.palette, getOptions()), state.imageName + '.cop');
    });
    el('btnExportAsm').addEventListener('click', function () {
      if (state.rawBytes.length) {
        var opts = getOptions();
        var asm = B.generateFullAsm(state.imageName, state.width, state.height, opts.depth, state.rawBytes, state.palette, opts);
        downloadText(asm, state.imageName + '.s');
      }
    });

    generateSampleTestImage();
  }

  window.addEventListener('DOMContentLoaded', init);
})();
