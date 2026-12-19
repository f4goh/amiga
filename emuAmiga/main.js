/*
 * Contrôleur principal de l'émulateur Amiga SAE v2 (emu_js_v2)
 * Architecture inspirée de EmulateurORICJS, moteur SAE (Scripted Amiga Emulator).
 */
'use strict';

(function () {
  var app = {
    sae: null,
    cfg: null,
    inf: null,
    selectedModel: SAEC_Model_A500,
    romSource: 'kick13',
    running: false,
    paused: false,
    muted: false,
    volume: 0.7,
    audioFreq: 22050,
    frameskip: (window.location.protocol === 'file:'),
    configUI: null,
    gamepad: null
  };

  function el(id) {
    return document.getElementById(id);
  }

  function downloadBlob(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  function setupHooks() {
    var cfg = app.cfg;

    cfg.hook.log.error = function (err, msg) {
      if (msg) alert('Erreur SAE : ' + msg);
      else alert('Erreur SAE (' + err + ')');
    };

    cfg.hook.event.started = function () {
      app.running = true;
      app.paused = false;
      syncMainUI();
    };

    cfg.hook.event.stopped = function () {
      app.running = false;
      app.paused = false;
      if (app.gamepad) app.gamepad.releaseAll();
      resetLeds();
      syncMainUI();
    };

    cfg.hook.event.reseted = function () {
      app.paused = false;
      syncMainUI();
    };

    cfg.hook.event.paused = function (p) {
      app.paused = !!p;
      syncMainUI();
    };

    cfg.hook.event.screened = function () {
      syncMainUI();
    };

    cfg.hook.led.power = function (on) {
      var l = el('ledPower');
      if (l) l.className = 'led' + (on ? ' on-green' : '');
    };

    cfg.hook.led.hd = function (rw) {
      var l = el('ledHd');
      if (!l) return;
      l.className = 'led' + (rw === 1 ? ' on-green' : (rw === 2 ? ' on-red' : ''));
    };

    cfg.hook.led.df = function (unit, dis, cyl, side, rw) {
      var l = el('ledDf' + unit);
      if (!l) return;
      if (dis) {
        l.textContent = 'DF' + unit + ': --';
        l.className = 'led';
      } else {
        l.textContent = 'DF' + unit + ':' + (cyl < 10 ? '0' : '') + cyl;
        l.className = 'led' + (rw === 1 ? ' on-green' : (rw === 2 ? ' on-red' : ''));
      }
    };

    cfg.hook.led.fps = function (fps, pausedState) {
      var l = el('ledFps');
      if (!l) return;
      l.textContent = pausedState ? 'PAUSE' : (fps.toFixed(1) + ' FPS');
      l.className = 'led' + (pausedState ? ' on-orange' : (fps >= 45 ? ' on-green' : ' on-orange'));
    };

    cfg.hook.led.cpu = function (usage) {
      var l = el('ledCpu');
      if (!l) return;
      l.textContent = 'CPU ' + usage.toFixed(0) + '%';
      l.className = 'led' + (usage < 90 ? ' on-green' : (usage < 110 ? ' on-orange' : ' on-red'));
    };
  }

  function resetLeds() {
    var ids = ['ledPower', 'ledHd', 'ledDf0', 'ledDf1', 'ledFps', 'ledCpu'];
    for (var i = 0; i < ids.length; i++) {
      var l = el(ids[i]);
      if (l) l.className = 'led';
    }
    if (el('ledFps')) el('ledFps').textContent = '0.0 FPS';
    if (el('ledCpu')) el('ledCpu').textContent = 'CPU 0%';
  }

  app.selectModel = function (modelConst, preserveMedia) {
    app.selectedModel = modelConst;
    var savedFloppies = [];
    var savedMounts = [];
    if (preserveMedia) {
      for (var i = 0; i < 4; i++) {
        var f = app.cfg.floppy.drive[i].file;
        savedFloppies.push({ name: f.name, data: f.data, size: f.size, crc32: f.crc32, prot: f.prot });
      }
      for (var m = 0; m < 6; m++) {
        var ci = app.cfg.mount.config[m].ci;
        savedMounts.push({
          controller_type: ci.controller_type,
          controller_unit: ci.controller_unit,
          surfaces: ci.surfaces,
          sectors: ci.sectors,
          blocksize: ci.blocksize,
          highcyl: ci.highcyl,
          reserved: ci.reserved,
          bootpri: ci.bootpri,
          devname: ci.devname,
          name: ci.file.name,
          data: ci.file.data,
          size: ci.file.size
        });
      }
    }

    app.sae.setModel(modelConst, 0);
    app.cfg.video.id = 'amigaScreen';
    app.cfg.video.api = SAEC_Config_Video_API_WebGL;
    app.cfg.video.hresolution = SAEC_Config_Video_HResolution_HiRes;
    app.cfg.video.vresolution = SAEC_Config_Video_VResolution_NonDouble;
    app.cfg.video.size_win.width = SAEC_Video_DEF_AMIGA_WIDTH << app.cfg.video.hresolution;
    app.cfg.video.size_win.height = SAEC_Video_DEF_AMIGA_HEIGHT << app.cfg.video.vresolution;
    app.cfg.floppy.speed = 0; // Mode Turbo par défaut pour un chargement rapide des disquettes
    app.cfg.audio.freq = app.audioFreq;
    app.cfg.audio.filter = SAEC_Config_Audio_Filter_Off;
    app.cfg.audio.latency = 60;
    if (window.location.protocol === 'file:') {
      app.cfg.audio.api = SAEC_Config_Audio_API_ScriptProcessor;
      app.cfg.audio.bufferFrames = 2048;
    } else {
      app.cfg.audio.bufferFrames = (app.audioFreq > 0 && app.audioFreq <= 12000) ? 128 : ((app.audioFreq > 0 && app.audioFreq <= 24000) ? 256 : 512);
    }
    app.cfg.video.skip = app.frameskip;

    // Ports par défaut : Port 1 = Souris, Port 2 = Clavier/Joystick (pour ne pas bloquer le démarrage si aucune manette branchée)
    app.cfg.ports[0].type = SAEC_Config_Ports_Type_Mouse;
    app.cfg.ports[1].type = SAEC_Config_Ports_Type_JoyEmu;

    if (app.romSource !== 'custom') {
      if (modelConst === SAEC_Model_A500 || modelConst === SAEC_Model_A1000 || modelConst === SAEC_Model_A2000) {
        app.romSource = 'kick13';
      } else if (modelConst === SAEC_Model_A1200 || modelConst === SAEC_Model_A4000) {
        app.romSource = 'kick30';
      } else {
        app.romSource = 'aros';
      }
      app.configUI.applyRomBySource(app.cfg, app.romSource);
    }

    if (preserveMedia) {
      for (var j = 0; j < 4; j++) {
        if (savedFloppies[j].size > 0) {
          var dst = app.cfg.floppy.drive[j].file;
          dst.name = savedFloppies[j].name;
          dst.data = savedFloppies[j].data;
          dst.size = savedFloppies[j].size;
          dst.crc32 = savedFloppies[j].crc32;
          dst.prot = savedFloppies[j].prot;
        }
      }
      for (var k = 0; k < 6; k++) {
        if (savedMounts[k].size > 0) {
          app.configUI.setupMountGeometry(k, savedMounts[k].name, savedMounts[k].data);
        }
      }
    }

    setupHooks();
    syncMainUI();
  };

  app.startEmulation = function () {
    if (app.running) return;
    if (app.romSource !== 'custom' && app.cfg.memory.rom.size === 0) {
      app.configUI.applyRomBySource(app.cfg, app.romSource);
    }
    if (app.cfg.memory.rom.size === 0) {
      alert('Aucune ROM Kickstart chargée. Sélectionnez une ROM dans Config complète > ROM.');
      app.configUI.open('rom');
      return;
    }

    // Si un disque dur est monté :
    // - Sur Kickstart 1.3 (Amiga 500), laisser chipset.ide = 0 pour utiliser uaehf.device (Zorro-II AutoConfig)
    // - Sur Kickstart 2.0/3.0/AROS, activer le contrôleur IDE Gayle A600/A1200 si non actif
    var hasHD = false;
    for (var m = 0; m < 4; m++) {
      if (app.cfg.mount.config[m].ci.file.size > 0) hasHD = true;
    }
    if (hasHD) {
      if (app.romSource === 'kick13') {
        app.cfg.chipset.ide = 0;
      } else if (app.cfg.chipset.ide === 0) {
        app.cfg.chipset.ide = SAEC_Config_Chipset_IDE_A600A1200;
      }
    }

    app.cfg.video.id = 'amigaScreen';
    setupHooks();

    app.sae.start().then(function (err) {
      if (err !== SAEE_None) {
        alert('Impossible de démarrer l\'émulateur (code ' + err + ').');
      } else {
        app.sae.mute(app.muted);
        if (typeof SAER !== 'undefined' && SAER.audio && SAER.audio.setVolume) {
          SAER.audio.setVolume(app.volume);
        }
        if (!hasHD && typeof SAER !== 'undefined' && SAER.actionReplay && SAER.actionReplay.isEnabled() && !SAER.actionReplay.isInitialized()) {
          setTimeout(function () {
            if (!app.running || !SAER.actionReplay || !SAER.actionReplay.isEnabled() || SAER.actionReplay.isInitialized()) return;
            SAER.actionReplay.triggerFreeze();
            var arWaitTries = 0;
            var arWaitTimer = setInterval(function () {
              arWaitTries++;
              if (!app.running || arWaitTries > 35) { clearInterval(arWaitTimer); return; }
              if (typeof SAER_Memory_get32 === 'function' && (SAER_Memory_get32(0x68) >>> 0) === 0x400080) {
                clearInterval(arWaitTimer);
                if (!SAER.input || !SAER.input.keyboard) return;
                if (SAER.input.keyboard.setCaptured) SAER.input.keyboard.setCaptured(true);
                SAER.input.keyboard.keyPress({ code: 'KeyX', preventDefault: function () {} }, true);
                setTimeout(function () {
                  if (app.running && SAER.input && SAER.input.keyboard) {
                    SAER.input.keyboard.keyPress({ code: 'KeyX', preventDefault: function () {} }, false);
                    setTimeout(function () {
                      if (app.running && SAER.input && SAER.input.keyboard) {
                        SAER.input.keyboard.keyPress({ code: 'Enter', preventDefault: function () {} }, true);
                        setTimeout(function () {
                          if (app.running && SAER.input && SAER.input.keyboard) {
                            SAER.input.keyboard.keyPress({ code: 'Enter', preventDefault: function () {} }, false);
                            setTimeout(function () {
                              if (app.running && app.cfg.floppy.drive[0].file.size > 0) {
                                app.sae.reset(false, false);
                              }
                            }, 350);
                          }
                        }, 80);
                      }
                    }, 120);
                  }
                }, 80);
              }
            }, 200);
          }, 1200);
        }
      }
      syncMainUI();
    });
  };

  app.stopEmulation = function () {
    if (!app.running) return;
    app.sae.stop();
  };

  app.restartEmulation = function () {
    if (app.running) {
      app.sae.stop();
      setTimeout(function () {
        app.startEmulation();
      }, 150);
    } else {
      app.startEmulation();
    }
  };

  app.insertFloppyData = function (unit, name, binaryData, autoBoot) {
    if (app.running) {
      app.sae.eject(unit);
    }

    var f = app.cfg.floppy.drive[unit].file;
    f.name = name;
    f.data = binaryData;
    f.size = binaryData.length;
    f.crc32 = app.configUI.crc32(binaryData);

    if (app.cfg.floppy.drive[unit].type === SAEC_Config_Floppy_Type_None) {
      app.cfg.floppy.drive[unit].type = SAEC_Config_Floppy_Type_35_DD;
    }

    if (app.running) {
      setTimeout(function () {
        if (app.running) app.sae.insert(unit);
      }, 150);
    } else if (autoBoot) {
      app.startEmulation();
    }

    syncMainUI();
  };

  app.ejectFloppy = function (unit) {
    app.cfg.floppy.drive[unit].file.clr();
    if (app.running) {
      app.sae.eject(unit);
    }
    syncMainUI();
  };

  app.saveFloppy = function (unit) {
    var disk = app.running ? app.sae.getDisk(unit) : null;
    var data = disk ? disk.data : app.cfg.floppy.drive[unit].file.data;
    var name = disk ? disk.name : app.cfg.floppy.drive[unit].file.name;
    if (!data || !data.length) {
      alert('Aucune disquette dans DF' + unit + ':');
      return;
    }
    var bytes = new Uint8Array(data.length);
    for (var i = 0; i < data.length; i++) {
      bytes[i] = data.charCodeAt(i) & 0xff;
    }
    var blob = new Blob([bytes], { type: 'application/octet-stream' });
    downloadBlob(blob, name || ('DF' + unit + '.adf'));
  };

  app.ejectMount = function (slot) {
    var ci = app.cfg.mount.config[slot].ci;
    ci.file.clr();
    ci.controller_type = 0;
    syncMainUI();
  };

  function uint8ToBin(u8) {
    var chunks = [];
    for (var i = 0; i < u8.length; i += 8192) {
      chunks.push(String.fromCharCode.apply(null, u8.subarray(i, i + 8192)));
    }
    return chunks.join('');
  }

  function binToUint8(bin) {
    if (bin instanceof Uint8Array) return new Uint8Array(bin);
    if (typeof ArrayBuffer !== 'undefined' && ArrayBuffer.isView(bin)) {
      return new Uint8Array(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength));
    }
    if (typeof ArrayBuffer !== 'undefined' && bin instanceof ArrayBuffer) return new Uint8Array(bin.slice(0));
    if (typeof bin === 'string') {
      var u8 = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i) & 0xff;
      return u8;
    }
    return new Uint8Array(bin);
  }

  app.mountHdfBytes = function (name, u8, bootNow) {
    var bin = uint8ToBin(u8);
    if (app.configUI.setupMountGeometry(0, name, bin)) {
      if (bootNow) {
        app.ejectFloppy(0);
        app.restartEmulation();
      }
      syncMainUI();
      return true;
    }
    return false;
  };

  app.mountFloppyBytes = function (unit, name, u8, bootNow) {
    app.insertFloppyData(unit, name, uint8ToBin(u8), !!bootNow);
  };

  app.getMountedFloppyBytes = function (unit) {
    var disk = app.running ? app.sae.getDisk(unit) : null;
    var f = app.cfg.floppy.drive[unit].file;
    var data = disk ? disk.data : (f ? f.data : null);
    var name = disk ? disk.name : (f ? f.name : '');
    if (!data || !data.length) return null;
    return { name: name || ('DF' + unit + '.adf'), bytes: binToUint8(data) };
  };

  app.getMountedHdfBytes = function () {
    if (app.running && typeof SAER !== 'undefined' && SAER.uaehf && SAER.uaehf.getLiveBytes) {
      var live = SAER.uaehf.getLiveBytes();
      if (live) return live;
    }
    var ci = app.cfg.mount.config[0].ci;
    if (!ci || !ci.file || !ci.file.size || !ci.file.data) return null;
    return { name: ci.file.name || 'HD0.hdf', bytes: binToUint8(ci.file.data) };
  };

  app.saveHdf = function () {
    var d = app.getMountedHdfBytes();
    if (!d) {
      alert('Aucun disque dur (.HDF) monté dans HD0:');
      return;
    }
    var blob = new Blob([d.bytes], { type: 'application/octet-stream' });
    downloadBlob(blob, d.name || 'HD0.hdf');
  };

  app.switchTab = function (tab) {
    var isExp = (tab === 'explorer');
    var emuSec = el('tabEmulator');
    var expSec = el('tabDiskExplorer');
    var bEmu = el('tabBtnEmulator');
    var bExp = el('tabBtnExplorer');
    if (emuSec) emuSec.style.display = isExp ? 'none' : '';
    if (expSec) expSec.style.display = isExp ? '' : 'none';
    if (bEmu) bEmu.classList.toggle('active', !isExp);
    if (bExp) bExp.classList.toggle('active', isExp);
  };

  function loadCatalogEntry(b64Map, filename) {
    if (!filename || !b64Map || !b64Map[filename]) {
      alert('Fichier introuvable dans le catalogue : ' + filename);
      return;
    }
    var bin = atob(b64Map[filename]);
    var autoStart = el('autoStartOnLoad') ? el('autoStartOnLoad').checked : true;
    app.insertFloppyData(0, filename, bin, autoStart);
  }

  function loadLocalFileForFloppy(unit, file) {
    var reader = new FileReader();
    reader.onload = function (ev) {
      var autoStart = el('autoStartOnLoad') ? el('autoStartOnLoad').checked : true;
      app.insertFloppyData(unit, file.name, ev.target.result, autoStart && unit === 0);
    };
    reader.readAsBinaryString(file);
  }

  function loadLocalFileForHdf(file, bootNow) {
    var reader = new FileReader();
    reader.onload = function (ev) {
      if (app.configUI.setupMountGeometry(0, file.name, ev.target.result)) {
        if (bootNow) {
          app.ejectFloppy(0);
          app.restartEmulation();
        }
        syncMainUI();
      }
    };
    reader.readAsBinaryString(file);
  }

  function syncMainUI() {
    var btnStart = el('btnStartStop');
    var btnReset = el('btnReset');
    var btnPause = el('btnPause');
    var btnFull = el('btnFullscreen');

    if (btnStart) {
      btnStart.textContent = app.running ? 'Arrêter' : 'Démarrer';
      btnStart.className = app.running ? 'danger' : 'success';
    }
    if (btnReset) btnReset.disabled = !app.running;
    if (btnPause) {
      btnPause.disabled = !app.running;
      btnPause.textContent = app.paused ? 'Reprendre' : 'Pause';
    }
    if (btnFull) btnFull.disabled = !app.running;
    var arReady = (typeof SAER !== 'undefined' && SAER.actionReplay && SAER.actionReplay.isEnabled());
    if (el('btnFreezeAR')) el('btnFreezeAR').disabled = !app.running || !arReady;
    if (el('btnArFreezePanel')) el('btnArFreezePanel').disabled = !app.running || !arReady;

    var quickModel = el('quickModel');
    if (quickModel) quickModel.value = String(app.selectedModel);

    var turboToggle = el('floppyTurboToggle');
    if (turboToggle) turboToggle.checked = (app.cfg.floppy.speed === 0);

    var freqSel = el('quickAudioFreq');
    if (freqSel) freqSel.value = String(app.cfg.audio.freq);

    var fsToggle = el('frameskipToggle');
    if (fsToggle) fsToggle.checked = !!app.cfg.video.skip;

    // DF0 / DF1 status
    for (var u = 0; u < 2; u++) {
      var st = el('df' + u + 'Status');
      var f = app.cfg.floppy.drive[u].file;
      if (st) {
        if (f && f.size > 0) {
          st.textContent = 'DF' + u + ': ' + f.name;
          st.classList.remove('empty');
        } else {
          st.textContent = 'DF' + u + ': Vide';
          st.classList.add('empty');
        }
      }
      var saveBtn = el('btnSaveDf' + u);
      if (saveBtn) saveBtn.disabled = !(f && f.size > 0);
    }

    // HD0 status
    var hdSt = el('hd0Status');
    var ci0 = app.cfg.mount.config[0].ci;
    if (hdSt) {
      if (ci0.file && ci0.file.size > 0) {
        var mb = (ci0.file.size / (1024 * 1024)).toFixed(2);
        hdSt.textContent = 'HD0 (' + (ci0.devname || 'DH0') + ') : ' + ci0.file.name + ' (' + mb + ' Mo)';
        hdSt.classList.remove('empty');
      } else {
        hdSt.textContent = 'Aucun disque dur (.HDF) chargé';
        hdSt.classList.add('empty');
      }
    }
    var hasHdf = !!(ci0.file && ci0.file.size > 0);
    var btnBootHd = el('btnBootHd');
    if (btnBootHd) btnBootHd.disabled = !hasHdf;
    var btnSaveHd = el('btnSaveHd');
    if (btnSaveHd) btnSaveHd.disabled = !hasHdf;
  }

  app.syncMainUI = syncMainUI;

  function populateCatalogs() {
    var gameSel = el('gamePresetSelect');
    if (gameSel && typeof AMIGA_GAMES_LIST !== 'undefined') {
      for (var i = 0; i < AMIGA_GAMES_LIST.length; i++) {
        var g = AMIGA_GAMES_LIST[i];
        var opt = document.createElement('option');
        opt.value = g.file;
        opt.textContent = g.file.replace(/\.(adf|adz|dms|ipf)$/i, '');
        gameSel.appendChild(opt);
      }
    }

    var hdfSel = el('hdfPresetSelect');
    if (hdfSel && typeof AMIGA_HDF_LIST !== 'undefined') {
      for (var h = 0; h < AMIGA_HDF_LIST.length; h++) {
        var hd = AMIGA_HDF_LIST[h];
        var optH = document.createElement('option');
        optH.value = hd.file;
        optH.textContent = hd.label || hd.file;
        hdfSel.appendChild(optH);
      }
    }

    var demoSel = el('demoPresetSelect');
    if (demoSel && typeof AMIGA_DEMOS_LIST !== 'undefined') {
      for (var j = 0; j < AMIGA_DEMOS_LIST.length; j++) {
        var d = AMIGA_DEMOS_LIST[j];
        var opt2 = document.createElement('option');
        opt2.value = d.file;
        opt2.textContent = d.file.replace(/\.(adf|adz|dms|ipf)$/i, '');
        demoSel.appendChild(opt2);
      }
    }
  }

  function setupDragAndDrop() {
    var bezel = el('monitorBezel');
    if (!bezel) return;

    bezel.addEventListener('dragover', function (e) {
      e.preventDefault();
      bezel.classList.add('drag-over');
    });
    bezel.addEventListener('dragleave', function () {
      bezel.classList.remove('drag-over');
    });
    bezel.addEventListener('drop', function (e) {
      e.preventDefault();
      bezel.classList.remove('drag-over');
      var file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (!file) return;
      var lower = file.name.toLowerCase();
      if (lower.endsWith('.hdf') || lower.endsWith('.img') || lower.endsWith('.vhd')) {
        loadLocalFileForHdf(file, true);
      } else if (lower.endsWith('.rom')) {
        var r = new FileReader();
        r.onload = function (ev) {
          app.romSource = 'custom';
          app.cfg.memory.rom.name = file.name;
          app.cfg.memory.rom.data = ev.target.result;
          app.cfg.memory.rom.size = ev.target.result.length;
          app.cfg.memory.rom.crc32 = app.configUI.crc32(ev.target.result);
          syncMainUI();
          alert('Kickstart ROM chargée : ' + file.name);
        };
        r.readAsBinaryString(file);
      } else {
        loadLocalFileForFloppy(0, file);
      }
    });
  }

  function captureScreenshot() {
    var canvas = el('amigaScreen');
    if (!canvas) return;
    canvas.toBlob(function (blob) {
      if (blob) downloadBlob(blob, 'amiga_capture.png');
    }, 'image/png');
  }

  function init() {
    app.sae = new ScriptedAmigaEmulator();
    app.inf = app.sae.getInfo();
    app.cfg = app.sae.getConfig();

    app.configUI = new AmigaConfigUI(app);
    app.configUI.init();

    app.gamepad = new AmigaGamepad(function () { return app.running && !app.paused; });
    app.gamepad.initUI();

    app.selectModel(SAEC_Model_A500, false);
    populateCatalogs();
    setupDragAndDrop();

    // Topbar
    el('btnStartStop').addEventListener('click', function () {
      this.blur();
      if (app.running) app.stopEmulation();
      else app.startEmulation();
    });

    el('btnReset').addEventListener('click', function () {
      this.blur();
      if (app.running) app.sae.reset(false, false);
    });

    el('btnPause').addEventListener('click', function () {
      this.blur();
      if (app.running) app.sae.pause(!app.paused);
    });

    el('btnFullscreen').addEventListener('click', function () {
      this.blur();
      var bezel = el('monitorBezel');
      if (!bezel) return;
      if (document.fullscreenElement || document.webkitFullscreenElement || document.mozFullScreenElement) {
        if (document.exitFullscreen) document.exitFullscreen();
        else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
        else if (document.mozCancelFullScreen) document.mozCancelFullScreen();
      } else {
        if (bezel.requestFullscreen) bezel.requestFullscreen();
        else if (bezel.webkitRequestFullscreen) bezel.webkitRequestFullscreen();
        else if (bezel.mozRequestFullScreen) bezel.mozRequestFullScreen();
      }
    });

    el('btnConfig').addEventListener('click', function () {
      this.blur();
      app.configUI.open();
    });

    el('btnCapture').addEventListener('click', function () {
      this.blur();
      captureScreenshot();
    });

    // Machine, Vidéo & Audio rapides
    el('quickModel').addEventListener('change', function () {
      this.blur();
      var m = parseInt(this.value, 10);
      app.selectModel(m, true);
      if (app.running) app.restartEmulation();
    });

    el('scanlinesToggle').addEventListener('change', function () {
      var overlay = el('scanlinesOverlay');
      if (overlay) overlay.classList.toggle('active', this.checked);
    });

    el('muteAudio').addEventListener('change', function () {
      app.muted = this.checked;
      if (app.running) {
        app.sae.mute(app.muted);
        if (!app.muted && typeof SAER !== 'undefined' && SAER.audio && SAER.audio.resumeContext) {
          SAER.audio.resumeContext();
        }
      }
    });

    el('audioVolume').addEventListener('input', function () {
      var pct = parseInt(this.value, 10);
      app.volume = pct / 100;
      var lbl = el('audioVolumeVal');
      if (lbl) lbl.textContent = pct + '%';
      if (typeof SAER !== 'undefined' && SAER.audio && SAER.audio.setVolume) {
        SAER.audio.setVolume(app.volume);
      }
    });

    el('quickAudioFreq').addEventListener('change', function () {
      this.blur();
      app.audioFreq = parseInt(this.value, 10);
      app.cfg.audio.freq = app.audioFreq;
      if (window.location.protocol !== 'file:') {
        app.cfg.audio.bufferFrames = (app.audioFreq > 0 && app.audioFreq <= 12000) ? 128 : ((app.audioFreq > 0 && app.audioFreq <= 24000) ? 256 : 512);
      }
      if (app.running) app.restartEmulation();
    });

    el('frameskipToggle').addEventListener('change', function () {
      app.frameskip = this.checked;
      app.cfg.video.skip = app.frameskip;
    });

    el('floppyTurboToggle').addEventListener('change', function () {
      app.cfg.floppy.speed = this.checked ? 0 : 100;
    });

    // Combo box Jeux
    el('btnLoadGame').addEventListener('click', function () {
      this.blur();
      var sel = el('gamePresetSelect');
      if (sel && sel.value) loadCatalogEntry(AMIGA_GAMES_B64, sel.value);
    });
    el('gamePresetSelect').addEventListener('change', function () {
      this.blur();
      if (this.value) loadCatalogEntry(AMIGA_GAMES_B64, this.value);
    });

    // Combo box Démos
    el('btnLoadDemo').addEventListener('click', function () {
      this.blur();
      var sel = el('demoPresetSelect');
      if (sel && sel.value) loadCatalogEntry(AMIGA_DEMOS_B64, sel.value);
    });
    el('demoPresetSelect').addEventListener('change', function () {
      this.blur();
      if (this.value) loadCatalogEntry(AMIGA_DEMOS_B64, this.value);
    });

    // Disquettes personnelles DF0 / DF1
    el('df0Input').addEventListener('change', function (e) {
      if (e.target.files && e.target.files[0]) loadLocalFileForFloppy(0, e.target.files[0]);
      e.target.value = '';
    });
    el('df1Input').addEventListener('change', function (e) {
      if (e.target.files && e.target.files[0]) loadLocalFileForFloppy(1, e.target.files[0]);
      e.target.value = '';
    });
    el('btnEjectDf0').addEventListener('click', function () { app.ejectFloppy(0); });
    el('btnEjectDf1').addEventListener('click', function () { app.ejectFloppy(1); });
    el('btnSaveDf0').addEventListener('click', function () { app.saveFloppy(0); });
    el('btnSaveDf1').addEventListener('click', function () { app.saveFloppy(1); });

    // Disque Dur (.HDF)
    el('hdfInput').addEventListener('change', function (e) {
      if (e.target.files && e.target.files[0]) {
        var autoBoot = el('autoStartOnLoad') ? el('autoStartOnLoad').checked : true;
        loadLocalFileForHdf(e.target.files[0], autoBoot);
      }
      e.target.value = '';
    });
    el('btnBootHd').addEventListener('click', function () {
      this.blur();
      // Éjecter DF0 pour forcer le démarrage sur le disque dur HD0
      app.ejectFloppy(0);
      app.restartEmulation();
    });
    el('btnSaveHd').addEventListener('click', function () {
      app.saveHdf();
    });
    el('btnLoadHdfPreset').addEventListener('click', function () {
      var fn = el('hdfPresetSelect') ? el('hdfPresetSelect').value : '';
      if (!fn || typeof AMIGA_HDF_DATA === 'undefined' || !AMIGA_HDF_DATA[fn]) {
        alert('Sélectionnez un disque dur (.HDF) dans la liste.');
        return;
      }
      var bin = atob(AMIGA_HDF_DATA[fn]);
      if (app.configUI.setupMountGeometry(0, fn, bin)) {
        var autoBoot = el('autoStartOnLoad') ? el('autoStartOnLoad').checked : true;
        if (autoBoot) {
          app.ejectFloppy(0);
          app.restartEmulation();
        }
        syncMainUI();
      }
    });
    el('btnEjectHd').addEventListener('click', function () {
      app.ejectMount(0);
    });
    el('btnHdConfig').addEventListener('click', function () {
      app.configUI.open('mount');
    });

    if (el('tabBtnEmulator')) {
      el('tabBtnEmulator').addEventListener('click', function () { app.switchTab('emulator'); });
    }
    if (el('tabBtnExplorer')) {
      el('tabBtnExplorer').addEventListener('click', function () { app.switchTab('explorer'); });
    }
    if (typeof window.initDiskExplorer === 'function') {
      window.initDiskExplorer(app);
    }

<<<<<<< Updated upstream
=======
    // Cartouche Action Replay 5 (DeMoN v1 / AR3)
    function initActionReplay() {
      if (typeof SAER === 'undefined' || !SAER.actionReplay) return;
      if (typeof window.AR5_ROM_B64 === 'string' && window.AR5_ROM_B64.length > 0) {
        var bin = atob(window.AR5_ROM_B64);
        var u8 = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
        SAER.actionReplay.setRom(u8);
      }
      var chk = el('arEnabled');
      SAER.actionReplay.setEnabled(chk ? chk.checked : true);

      if (chk) {
        chk.addEventListener('change', function () {
          SAER.actionReplay.setEnabled(this.checked);
          syncMainUI();
          if (app.running) app.restartEmulation();
        });
      }

      function triggerArFreeze() {
        if (!app.running || !SAER.actionReplay || !SAER.actionReplay.isEnabled()) return;
        if (app.paused) app.sae.pause(false);
        SAER.actionReplay.triggerFreeze();
        setTimeout(function () {
          if (el('amigaScreen')) el('amigaScreen').focus();
          if (SAER.input && SAER.input.keyboard && SAER.input.keyboard.setCaptured) {
            SAER.input.keyboard.setCaptured(true);
          }
        }, 50);
      }

      if (el('btnFreezeAR')) el('btnFreezeAR').addEventListener('click', function () { this.blur(); triggerArFreeze(); });
      if (el('btnArFreezePanel')) el('btnArFreezePanel').addEventListener('click', function () { this.blur(); triggerArFreeze(); });

      window.addEventListener('keydown', function (e) {
        if (e.key === 'PageUp' && app.running && SAER.actionReplay && SAER.actionReplay.isEnabled()) {
          e.preventDefault();
          triggerArFreeze();
        }
      });

      if (el('arRomFile')) {
        el('arRomFile').addEventListener('change', function (e) {
          var f = e.target.files && e.target.files[0];
          if (!f) return;
          var r = new FileReader();
          r.onload = function (ev) {
            var u8 = new Uint8Array(ev.target.result);
            if (SAER.actionReplay.setRom(u8)) {
              if (el('arRomStatus')) el('arRomStatus').textContent = 'ROM chargée : ' + f.name + ' (' + u8.length + ' o).';
              if (app.running) app.restartEmulation();
            } else {
              alert('ROM Action Replay invalide (taille minimum 64 Ko).');
            }
          };
          r.readAsArrayBuffer(f);
          e.target.value = '';
        });
      }
    }
    initActionReplay();

>>>>>>> Stashed changes
    syncMainUI();
  }

  window.addEventListener('DOMContentLoaded', init);
})();
