/*
 * Contrôleur principal de amiga_asm_js
 * IDE Assembleur 68000/68010/68020 Devpac + Disque Virtuel INCBIN + Générateur Hunk/ADF + SAE Debugger.
 */
'use strict';

(function () {
  var app = {
    sae: null,
    cfg: null,
    running: false,
    paused: false,
    cpuTarget: 68000,
    lastHunkBytes: null,
    lastAdfBytes: null,
    vfs: {}, // filename_lower -> Uint8Array
    dbg: null,
    activeDebugLine: null
  };

  function el(id) { return document.getElementById(id); }

  function b64ToUint8(b64) {
    var bin = atob(b64);
    var u8 = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return u8;
  }

  function uint8ToBinaryString(u8) {
    var chunks = [];
    for (var i = 0; i < u8.length; i += 8192) {
      chunks.push(String.fromCharCode.apply(null, u8.subarray(i, i + 8192)));
    }
    return chunks.join('');
  }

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

  function crc32(str) {
    var table = crc32.t;
    if (!table) {
      table = crc32.t = new Uint32Array(256);
      for (var n = 0; n < 256; n++) {
        var c = n;
        for (var k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
        table[n] = c;
      }
    }
    var crc = -1;
    for (var i = 0; i < str.length; i++) crc = (crc >>> 8) ^ table[(crc ^ str.charCodeAt(i)) & 0xff];
    return (crc ^ -1) >>> 0;
  }

  function applyRomForProfile(profile) {
    var cfg = app.cfg;
    if (profile === 'A1200_68020') {
      app.sae.setModel(SAEC_Model_A1200, 0);
      app.cpuTarget = 68020;
      if (typeof KICK30_ROM_B64 !== 'undefined') {
        var k30 = atob(KICK30_ROM_B64);
        cfg.memory.rom.name = 'KICK30.rom';
        cfg.memory.rom.data = k30;
        cfg.memory.rom.size = k30.length;
        cfg.memory.rom.crc32 = crc32(k30);
        cfg.memory.extRom.clr();
      }
    } else {
      app.sae.setModel(SAEC_Model_A500, 0);
      app.cpuTarget = (profile === 'A500_68010') ? 68010 : 68000;
      cfg.cpu.model = (profile === 'A500_68010') ? SAEC_Config_CPU_Model_68010 : SAEC_Config_CPU_Model_68000;
      if (typeof KICK13_ROM_B64 !== 'undefined') {
        var k13 = atob(KICK13_ROM_B64);
        cfg.memory.rom.name = 'KICK13.rom';
        cfg.memory.rom.data = k13;
        cfg.memory.rom.size = k13.length;
        cfg.memory.rom.crc32 = crc32(k13);
        cfg.memory.extRom.clr();
      }
    }

    cfg.video.id = 'amigaScreen';
    cfg.video.api = SAEC_Config_Video_API_WebGL;
    cfg.video.hresolution = SAEC_Config_Video_HResolution_HiRes;
    cfg.video.vresolution = SAEC_Config_Video_VResolution_NonDouble;
    cfg.video.size_win.width = SAEC_Video_DEF_AMIGA_WIDTH << cfg.video.hresolution;
    cfg.video.size_win.height = SAEC_Video_DEF_AMIGA_HEIGHT << cfg.video.vresolution;
    cfg.floppy.speed = 0; // Turbo
    cfg.audio.api = SAEC_Config_Audio_API_ScriptProcessor;
    cfg.audio.mode = SAEC_Config_Audio_Mode_On_Best;
    cfg.audio.freq = SAEC_Config_Audio_Freq_22050;
    cfg.audio.channels = SAEC_Config_Audio_Channels_Stereo;
    cfg.audio.interpol = SAEC_Config_Audio_Interpol_None;
    cfg.ports[0].type = SAEC_Config_Ports_Type_Mouse;
    cfg.ports[1].type = SAEC_Config_Ports_Type_JoyEmu;
    setupHooks();
  }

  function setupHooks() {
    var cfg = app.cfg;
    cfg.hook.log.error = function (err, msg) {
      logConsole('Erreur SAE (' + err + ') : ' + (msg || ''), 'err');
    };
    cfg.hook.event.started = function () {
      app.running = true;
      app.paused = false;
      syncUI();
    };
    cfg.hook.event.stopped = function () {
      app.running = false;
      app.paused = false;
      syncUI();
      if (app.pendingStart) {
        app.pendingStart = false;
        setTimeout(function () { app.sae.start(); }, 20);
      }
    };
    cfg.hook.event.paused = function (p) {
      app.paused = !!p;
      if (app.paused) app.dbg.updateUI();
      syncUI();
    };
    cfg.hook.led.power = function (on) {
      var l = el('ledPower');
      if (l) l.className = 'led' + (on ? ' on-green' : '');
    };
    cfg.hook.led.df = function (unit, dis, cyl) {
      if (unit !== 0) return;
      var l = el('ledDf0');
      if (l) {
        l.textContent = dis ? 'DF0: --' : ('DF0:' + (cyl < 10 ? '0' : '') + cyl);
        l.className = 'led' + (dis ? '' : ' on-green');
      }
    };
    cfg.hook.led.fps = function (fps, p) {
      var l = el('ledFps');
      if (l) l.textContent = p ? 'PAUSE' : (fps.toFixed(1) + ' FPS');
    };
  }

  function logConsole(text, cls) {
    var c = el('asmConsole');
    if (!c) return;
    c.textContent = text;
    c.className = 'asm-console' + (cls ? (' ' + cls) : '');
  }

  function renderHighlight() {
    var layer = el('editorHighlightLayer');
    var editor = el('asmEditor');
    if (!layer || !editor) return;
    if (!app.activeDebugLine) {
      layer.innerHTML = '';
      return;
    }
    var topPx = 6 + (app.activeDebugLine - 1) * 20 - editor.scrollTop;
    if (topPx < -20 || topPx > editor.clientHeight) {
      layer.innerHTML = '';
      return;
    }
    layer.innerHTML = '<div class="editor-active-bar" style="top:' + topPx + 'px;"></div>';
  }

  function renderGutter() {
    var editor = el('asmEditor');
    var gutter = el('editorGutter');
    if (!editor || !gutter) return;
    var linesCount = editor.value.split('\n').length;
    var bps = app.dbg.getLineBreakpoints();
    var html = '';
    for (var i = 1; i <= linesCount; i++) {
      var cls = 'gutter-line';
      if (bps[i]) cls += ' bp';
      if (app.activeDebugLine === i) cls += ' active-pc';
      html += '<div class="' + cls + '" data-line="' + i + '">' + i + '</div>';
    }
    gutter.innerHTML = html;
    gutter.scrollTop = editor.scrollTop;
    renderHighlight();
  }

  var currentVfsEditKey = null;

  function guessVfsType(name) {
    var low = name.toLowerCase();
    if (/\.(s|asm|i|inc|txt)$/.test(low)) return 'Texte / Source';
    if (/\.(raw|b|bin|dat|gfx)$/.test(low)) return 'Binaire / Gfx';
    if (/\.(mod)$/.test(low)) return 'Module ProTracker';
    return 'Données';
  }

  function isTextVfsFile(name) {
    return /\.(s|asm|i|inc|txt)$/i.test(name);
  }

  function openVfsTextEditor(key) {
    var panel = el('vfsTextEditorPanel');
    var nameEl = el('vfsEditName');
    var area = el('vfsTextEditor');
    if (!panel || !area || !app.vfs[key]) return;
    currentVfsEditKey = key;
    if (nameEl) nameEl.textContent = key;
    var u8 = app.vfs[key];
    var txt = '';
    for (var i = 0; i < u8.length; i++) txt += String.fromCharCode(u8[i]);
    area.value = txt;
    panel.style.display = 'block';
  }

  function renderVfsList() {
    var tbody = el('vfsTableBody');
    var summary = el('vfsSummary');
    var filterEl = el('vfsSearchInput');
    var filter = filterEl ? filterEl.value.trim().toLowerCase() : '';
    var keys = Object.keys(app.vfs).sort();
    var totalBytes = 0;
    for (var t = 0; t < keys.length; t++) totalBytes += app.vfs[keys[t]].length;
    if (summary) {
      summary.textContent = keys.length + ' fichier(s) sur le disque virtuel (' + totalBytes.toLocaleString('fr-FR') + ' octets)';
    }
    if (!tbody) return;
    tbody.innerHTML = '';

    var shown = 0;
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (filter && k.toLowerCase().indexOf(filter) === -1) continue;
      shown++;
      (function (key) {
        var u8 = app.vfs[key];
        var tr = document.createElement('tr');

        var tdName = document.createElement('td');
        tdName.textContent = key;
        tdName.style.fontFamily = 'ui-monospace, monospace';
        tdName.style.color = '#93c5fd';

        var tdType = document.createElement('td');
        tdType.textContent = guessVfsType(key);

        var tdSize = document.createElement('td');
        tdSize.textContent = u8.length.toLocaleString('fr-FR') + ' o';
        tdSize.style.fontFamily = 'ui-monospace, monospace';

        var tdAct = document.createElement('td');
        var actWrap = document.createElement('div');
        actWrap.className = 'vfs-row-actions';

        if (isTextVfsFile(key)) {
          var btnEdit = document.createElement('button');
          btnEdit.type = 'button';
          btnEdit.className = 'btn';
          btnEdit.textContent = 'Éditer';
          btnEdit.addEventListener('click', function () { openVfsTextEditor(key); });
          actWrap.appendChild(btnEdit);
        }

        var btnDl = document.createElement('button');
        btnDl.type = 'button';
        btnDl.className = 'btn';
        btnDl.textContent = 'Télécharger';
        btnDl.addEventListener('click', function () { downloadBytes(u8, key); });
        actWrap.appendChild(btnDl);

        var btnRen = document.createElement('button');
        btnRen.type = 'button';
        btnRen.className = 'btn';
        btnRen.textContent = 'Renommer';
        btnRen.addEventListener('click', function () {
          var nn = window.prompt('Nouveau nom pour "' + key + '" :', key);
          if (!nn) return;
          nn = nn.trim().toLowerCase();
          if (!nn || nn === key) return;
          app.vfs[nn] = app.vfs[key];
          delete app.vfs[key];
          if (currentVfsEditKey === key) currentVfsEditKey = nn;
          renderVfsList();
        });
        actWrap.appendChild(btnRen);

        var btnDel = document.createElement('button');
        btnDel.type = 'button';
        btnDel.className = 'btn btn-danger';
        btnDel.textContent = 'Supprimer';
        btnDel.addEventListener('click', function () {
          delete app.vfs[key];
          if (currentVfsEditKey === key && el('vfsTextEditorPanel')) {
            el('vfsTextEditorPanel').style.display = 'none';
            currentVfsEditKey = null;
          }
          renderVfsList();
        });
        actWrap.appendChild(btnDel);

        tdAct.appendChild(actWrap);
        tr.appendChild(tdName);
        tr.appendChild(tdType);
        tr.appendChild(tdSize);
        tr.appendChild(tdAct);
        tbody.appendChild(tr);
      })(k);
    }

    if (shown === 0) {
      var emptyTr = document.createElement('tr');
      var emptyTd = document.createElement('td');
      emptyTd.colSpan = 4;
      emptyTd.style.color = '#64748b';
      emptyTd.style.textAlign = 'center';
      emptyTd.textContent = keys.length === 0 ? 'Disque virtuel vide. Ajoutez des fichiers ou sélectionnez un exemple.' : 'Aucun fichier ne correspond au filtre.';
      emptyTr.appendChild(emptyTd);
      tbody.appendChild(emptyTr);
    }
  }

  function bootAdfBytes(adfBytes) {
    app.lastAdfBytes = adfBytes;
    var wasRunning = app.running;
    if (wasRunning) {
      app.pendingStart = true;
      app.sae.eject(0);
      app.sae.stop();
    }
    var bin = uint8ToBinaryString(adfBytes);
    var f = app.cfg.floppy.drive[0].file;
    f.name = 'asm_boot.adf';
    f.data = bin;
    f.size = bin.length;
    f.crc32 = crc32(bin);
    app.cfg.floppy.drive[0].type = SAEC_Config_Floppy_Type_35_DD;

    if (!wasRunning || !app.running) {
      app.pendingStart = false;
      app.sae.start();
    }
    syncUI();
  }

  function assembleOnly() {
    var src = el('asmEditor').value;
    var res = Asm68k.assemble(src, { vfs: app.vfs, cpu: app.cpuTarget });
    if (!res.ok) {
      logConsole('Échec assemblage :\n' + res.errors.join('\n'), 'err');
      return null;
    }
    app.lastHunkBytes = res.hunkBytes;
    app.lastAdfBytes = AdfBuilder.buildBootableAdf(res.hunkBytes, 'ASM_DISK', 'prog');
    app.dbg.setSourceMap(res.sourceMap, res.sections, res.symbols, src);

    var summary = 'Assemblage réussi (CPU ' + app.cpuTarget + ') !\n';
    for (var i = 0; i < res.sections.length; i++) {
      summary += '  SECTION ' + res.sections[i].name + ' (' + res.sections[i].type + ') : ' + res.sections[i].bytes.length + ' octets, ' + res.sections[i].relocs.length + ' relocations\n';
    }
    summary += 'Exécutable Amiga Hunk : ' + res.hunkBytes.length + ' octets | ADF bootable : 901 120 octets.';
    logConsole(summary, 'ok');
    syncUI();
    return res;
  }

  function syncUI() {
    el('btnContinue').disabled = !app.running || !app.paused;
    el('btnPause').disabled = !app.running;
    el('btnPause').textContent = app.paused ? 'Reprendre (F5)' : 'Pause (F5)';
    el('btnStep').disabled = !app.running;
    el('btnStepOver').disabled = !app.running;
    el('btnReset').disabled = !app.running;
    el('btnScanProg').disabled = !app.running;
    el('btnExportHunk').disabled = !app.lastHunkBytes;
    el('btnExportAdf').disabled = !app.lastAdfBytes;
  }

  app.pauseEmulation = function (p) {
    if (!app.running) return;
    app.sae.pause(p);
  };

  app.setActiveDebugLine = function (lineNum) {
    app.activeDebugLine = lineNum;
    if (lineNum) {
      var editor = el('asmEditor');
      if (editor) {
        var lineTop = 6 + (lineNum - 1) * 20;
        if (lineTop < editor.scrollTop || lineTop + 20 > editor.scrollTop + editor.clientHeight) {
          editor.scrollTop = Math.max(0, lineTop - Math.floor(editor.clientHeight / 2));
        }
      }
    }
    renderGutter();
  };

  app.onDebuggerBreak = function (pc) {
    app.sae.pause(true);
    app.dbg.updateUI();
    logConsole('Point d\'arrêt atteint à PC = $' + (pc >>> 0).toString(16).toUpperCase().padStart(8, '0'), 'ok');
  };

  function init() {
    app.sae = new ScriptedAmigaEmulator();
    app.cfg = app.sae.getConfig();
    app.dbg = new AmigaAsmDebugger(app);

    applyRomForProfile('A500_68000');

    // Précharger les fichiers VFS du SDK (datasurfg...)
    if (typeof SDK_VFS_FILES !== 'undefined') {
      for (var k in SDK_VFS_FILES) {
        app.vfs[k.toLowerCase()] = b64ToUint8(SDK_VFS_FILES[k]);
      }
    }
    renderVfsList();

    // Peupler exemples SDK par groupe
    var sampleSel = el('sampleSelect');
    var samplesList = window.SDK_SAMPLES || window.SDK_ASM_SAMPLES || [];
    function loadSampleDeps(sample) {
      if (!sample || !sample.deps || !window.SDK_VFS_FILES) return;
      var loaded = [];
      for (var d = 0; d < sample.deps.length; d++) {
        var key = sample.deps[d].toLowerCase();
        if (window.SDK_VFS_FILES[key]) {
          app.vfs[key] = b64ToUint8(window.SDK_VFS_FILES[key]);
          loaded.push(key);
        }
      }
      renderVfsList();
      if (loaded.length > 0) {
        logConsole('Source "' + sample.label + '" chargé (+ disque virtuel : ' + loaded.join(', ') + ').', 'ok');
      } else {
        logConsole('Source "' + sample.label + '" chargé.', 'ok');
      }
    }

    if (sampleSel && samplesList.length > 0) {
      var groups = {};
      for (var i = 0; i < samplesList.length; i++) {
        var s = samplesList[i];
        var gName = s.group || 'Exemples';
        if (!groups[gName]) {
          var og = document.createElement('optgroup');
          og.label = gName;
          groups[gName] = og;
          sampleSel.appendChild(og);
        }
        var opt = document.createElement('option');
        opt.value = s.id;
        opt.textContent = s.label;
        groups[gName].appendChild(opt);
      }
      el('asmEditor').value = samplesList[0].source || samplesList[0].code || '';
      loadSampleDeps(samplesList[0]);
    }

    // Peupler exécutables SDK
    var exeSel = el('sdkExeSelect');
    if (exeSel && typeof SDK_EXECUTABLES !== 'undefined') {
      for (var j = 0; j < SDK_EXECUTABLES.length; j++) {
        var opt2 = document.createElement('option');
        opt2.value = SDK_EXECUTABLES[j].file;
        opt2.textContent = SDK_EXECUTABLES[j].label;
        exeSel.appendChild(opt2);
      }
    }

    var editor = el('asmEditor');
    editor.addEventListener('input', renderGutter);
    editor.addEventListener('scroll', function () {
      el('editorGutter').scrollTop = this.scrollTop;
      renderHighlight();
    });
    editor.addEventListener('keydown', function (e) {
      if (e.key === 'Tab') {
        e.preventDefault();
        var s = this.selectionStart, end = this.selectionEnd;
        this.value = this.value.substring(0, s) + '    ' + this.value.substring(end);
        this.selectionStart = this.selectionEnd = s + 4;
        renderGutter();
      }
    });

    el('editorGutter').addEventListener('click', function (e) {
      var ln = e.target && e.target.getAttribute('data-line');
      if (ln) {
        app.dbg.toggleLineBreakpoint(parseInt(ln, 10));
        renderGutter();
      }
    });

    sampleSel.addEventListener('change', function () {
      for (var i = 0; i < samplesList.length; i++) {
        if (samplesList[i].id === this.value) {
          editor.value = samplesList[i].source || samplesList[i].code || '';
          app.activeDebugLine = null;
          loadSampleDeps(samplesList[i]);
          renderGutter();
          break;
        }
      }
    });

    el('btnRunSdkExe').addEventListener('click', function () {
      var fn = exeSel.value;
      if (!fn) return;
      for (var i = 0; i < SDK_EXECUTABLES.length; i++) {
        if (SDK_EXECUTABLES[i].file === fn) {
          var u8 = b64ToUint8(SDK_EXECUTABLES[i].b64);
          app.lastHunkBytes = u8;
          app.dbg.setSourceMap([], null);
          app.activeDebugLine = null;
          renderGutter();
          var adf = AdfBuilder.buildBootableAdf(u8, 'SDK_DISK', 'prog');
          logConsole('Exécutable SDK "' + fn + '" (' + u8.length + ' o) encapsulé dans un .ADF bootable.', 'ok');
          bootAdfBytes(adf);
          break;
        }
      }
    });

    el('cpuProfile').addEventListener('change', function () {
      var prof = this.value;
      if (app.running) app.sae.stop();
      applyRomForProfile(prof);
      logConsole('Profil matériel sélectionné : ' + prof, 'ok');
    });

    el('btnAssembleOnly').addEventListener('click', function () { assembleOnly(); });
    el('btnAssembleRun').addEventListener('click', function () {
      var res = assembleOnly();
      if (res && app.lastAdfBytes) bootAdfBytes(app.lastAdfBytes);
    });

    el('btnContinue').addEventListener('click', function () { app.dbg.continueExec(); });
    el('btnPause').addEventListener('click', function () {
      if (app.running) app.sae.pause(!app.paused);
    });
    el('btnStep').addEventListener('click', function () { app.dbg.stepInto(); });
    el('btnStepOver').addEventListener('click', function () { app.dbg.stepOver(); });
    el('btnReset').addEventListener('click', function () { if (app.running) app.sae.reset(false, false); });
    el('btnScanProg').addEventListener('click', function () {
      var found = app.dbg.scanProgram();
      if (found === null) logConsole('Programme non encore localisé en Chip RAM (attendez la fin du boot AmigaDOS).', 'err');
    });

    el('btnExportHunk').addEventListener('click', function () {
      if (app.lastHunkBytes) downloadBytes(app.lastHunkBytes, 'prog');
    });
    el('btnExportAdf').addEventListener('click', function () {
      if (app.lastAdfBytes) downloadBytes(app.lastAdfBytes, 'prog.adf');
    });

    // Onglets principaux Studio / Disque Virtuel
    function switchMainTab(tab) {
      var isStudio = tab === 'studio';
      el('tabBtnStudio').classList.toggle('active', isStudio);
      el('tabBtnVfs').classList.toggle('active', !isStudio);
      el('tabStudio').style.display = isStudio ? '' : 'none';
      el('tabVfs').style.display = isStudio ? 'none' : '';
      if (!isStudio) renderVfsList();
    }
    el('tabBtnStudio').addEventListener('click', function () { switchMainTab('studio'); });
    el('tabBtnVfs').addEventListener('click', function () { switchMainTab('vfs'); });

    // Sous-onglets Débogueur Ami9000
    var dbgBtns = document.querySelectorAll('.dbg-tab-btn');
    var dbgPanes = {
      cpu: el('dbgPaneCpu'),
      mem: el('dbgPaneMem'),
      copper: el('dbgPaneCopper'),
      dma: el('dbgPaneDma')
    };
    for (var di = 0; di < dbgBtns.length; di++) {
      dbgBtns[di].addEventListener('click', function () {
        var target = this.getAttribute('data-dbgtab');
        for (var j = 0; j < dbgBtns.length; j++) {
          dbgBtns[j].classList.toggle('active', dbgBtns[j] === this);
        }
        for (var k in dbgPanes) {
          if (dbgPanes[k]) dbgPanes[k].style.display = (k === target) ? '' : 'none';
        }
        if (target === 'copper' || target === 'dma') {
          app.dbg.updateHardwareUI();
        }
      });
    }

    // Boutons d'accès rapide Mémoire Hex
    var jumpBtns = document.querySelectorAll('.mem-jump');
    for (var ji = 0; ji < jumpBtns.length; ji++) {
      jumpBtns[ji].addEventListener('click', function () {
        var addrSpec = this.getAttribute('data-addr');
        if (el('dbgMemAddr')) el('dbgMemAddr').value = addrSpec;
        app.dbg.setMemAddress(addrSpec);
      });
    }

    // Clic sur une ligne du désassembleur -> Point d'arrêt adresse
    el('dbgDisasm').addEventListener('click', function (e) {
      var row = e.target.closest ? e.target.closest('.dis-row') : null;
      if (!row) return;
      var addrStr = row.getAttribute('data-addr');
      if (!addrStr) return;
      var addr = parseInt(addrStr, 10);
      if (!isNaN(addr)) app.dbg.toggleAddrBreakpoint(addr);
    });

    // Gestion avancée du Disque Virtuel
    el('btnVfsAdd').addEventListener('click', function () {
      el('vfsUploadInput').click();
    });

    el('btnVfsNewText').addEventListener('click', function () {
      var fname = window.prompt('Nom du fichier texte (.i, .s, .txt) :', 'custom.i');
      if (!fname) return;
      fname = fname.trim().toLowerCase();
      if (!fname) return;
      if (!app.vfs[fname]) app.vfs[fname] = new Uint8Array(0);
      renderVfsList();
      openVfsTextEditor(fname);
    });

    el('btnVfsClear').addEventListener('click', function () {
      if (!Object.keys(app.vfs).length) return;
      app.vfs = {};
      if (el('vfsTextEditorPanel')) el('vfsTextEditorPanel').style.display = 'none';
      currentVfsEditKey = null;
      renderVfsList();
    });

    el('vfsSearchInput').addEventListener('input', function () {
      renderVfsList();
    });

    el('btnVfsSaveText').addEventListener('click', function () {
      if (!currentVfsEditKey || !el('vfsTextEditor')) return;
      var txt = el('vfsTextEditor').value;
      var u8 = new Uint8Array(txt.length);
      for (var i = 0; i < txt.length; i++) u8[i] = txt.charCodeAt(i) & 0xff;
      app.vfs[currentVfsEditKey] = u8;
      renderVfsList();
      logConsole('Fichier virtuel "' + currentVfsEditKey + '" enregistré (' + u8.length + ' o).', 'ok');
    });

    el('btnVfsCloseText').addEventListener('click', function () {
      if (el('vfsTextEditorPanel')) el('vfsTextEditorPanel').style.display = 'none';
      currentVfsEditKey = null;
    });

    el('vfsUploadInput').addEventListener('change', function (e) {
      var files = e.target.files;
      for (var i = 0; i < files.length; i++) {
        (function (f) {
          var r = new FileReader();
          r.onload = function (ev) {
            app.vfs[f.name.toLowerCase()] = new Uint8Array(ev.target.result);
            renderVfsList();
          };
          r.readAsArrayBuffer(f);
        })(files[i]);
      }
      e.target.value = '';
    });

    el('btnMemGo').addEventListener('click', function () {
      app.dbg.setMemAddress(el('dbgMemAddr').value);
    });

    el('sourceFileInput').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      if (!f) return;
      var r = new FileReader();
      r.onload = function (ev) {
        editor.value = ev.target.result;
        renderGutter();
      };
      r.readAsText(f, 'ISO-8859-1');
      e.target.value = '';
    });

    el('btnSaveSource').addEventListener('click', function () {
      var bytes = new Uint8Array(editor.value.length);
      for (var i = 0; i < editor.value.length; i++) bytes[i] = editor.value.charCodeAt(i) & 0xff;
      downloadBytes(bytes, 'source.s');
    });

    // Raccourcis clavier F5 / F7 / F8 / F9
    window.addEventListener('keydown', function (e) {
      if (e.key === 'F7' && app.running) { e.preventDefault(); app.dbg.stepInto(); }
      else if (e.key === 'F8' && app.running) { e.preventDefault(); app.dbg.stepOver(); }
      else if (e.key === 'F9' && app.running) { e.preventDefault(); app.dbg.continueExec(); }
      else if (e.key === 'F5' && app.running) { e.preventDefault(); app.sae.pause(!app.paused); }
    });

    renderGutter();
    syncUI();
  }

  window.addEventListener('DOMContentLoaded', init);
})();
