/*
 * Contrôleur principal de l'émulateur Atari ST (Hatari v2)
 * Interface inspirée de EmulateurORICJS & emu_js_v2, responsive PC & Smartphone.
 */
'use strict';

var configAdditional = { dbUrl: 'data:text/javascript,', dbUpdateUrl: 'data:application/json,{"database":[]}' };
var database = [];
var database_date = '';
var scroller = { init: function () {}, update: function () {}, destroy: function () {} };

// Hook AudioContext avant le chargement de hatari.js pour contrôler le volume et débloquer l'audio
(function () {
  var audioState = {
    contexts: [],
    gains: [],
    volume: 0.75,
    muted: false
  };
  window.__atariAudio = audioState;

  function applyGain() {
    var v = audioState.muted ? 0.0 : audioState.volume;
    for (var i = 0; i < audioState.gains.length; i++) {
      try {
        audioState.gains[i].gain.value = v;
      } catch (e) {}
    }
  }

  audioState.setVolume = function (vol) {
    audioState.volume = Math.max(0, Math.min(1, Number(vol) || 0));
    applyGain();
    audioState.resumeAll();
  };

  audioState.setMuted = function (m) {
    audioState.muted = !!m;
    applyGain();
    if (!audioState.muted) audioState.resumeAll();
  };

  audioState.resumeAll = function () {
    if (typeof Module !== 'undefined' && Module.SDL2 && Module.SDL2.audioContext) {
      if (audioState.contexts.indexOf(Module.SDL2.audioContext) === -1) {
        audioState.contexts.push(Module.SDL2.audioContext);
      }
    }
    for (var i = 0; i < audioState.contexts.length; i++) {
      var c = audioState.contexts[i];
      if (c && c.state === 'suspended') {
        try { c.resume().catch(function () {}); } catch (e) {}
      }
    }
  };

  var OrigAudioContext = window.AudioContext || window.webkitAudioContext;
  if (OrigAudioContext) {
    var WrappedAudioContext = function () {
      var ctx = new OrigAudioContext();
      if (audioState.contexts.indexOf(ctx) === -1) {
        audioState.contexts.push(ctx);
      }
      return ctx;
    };
    WrappedAudioContext.prototype = OrigAudioContext.prototype;
    if (window.AudioContext) window.AudioContext = WrappedAudioContext;
    if (window.webkitAudioContext) window.webkitAudioContext = WrappedAudioContext;
  }

  var origConnect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (dest) {
    if (dest && dest.context && dest === dest.context.destination) {
      var ctx = dest.context;
      if (audioState.contexts.indexOf(ctx) === -1) {
        audioState.contexts.push(ctx);
      }
      if (!ctx.__masterGain) {
        var g = ctx.createGain();
        g.gain.value = audioState.muted ? 0.0 : audioState.volume;
        origConnect.call(g, dest);
        ctx.__masterGain = g;
        audioState.gains.push(g);
      }
      if (this !== ctx.__masterGain) {
        return origConnect.call(this, ctx.__masterGain);
      }
    }
    return origConnect.apply(this, arguments);
  };

  function unlock() {
    audioState.resumeAll();
  }
  document.addEventListener('pointerdown', unlock, true);
  document.addEventListener('click', unlock, true);
  document.addEventListener('keydown', unlock, true);
})();

function b64ToUint8Array(b64) {
  var bin = atob(b64);
  var len = bin.length;
  var u8 = new Uint8Array(len);
  for (var i = 0; i < len; i++) {
    u8[i] = bin.charCodeAt(i);
  }
  return u8;
}

// Configuration Emscripten Module avant le chargement de hatari.js
var Module = {
  preRun: [],
  postRun: [],
  wasmBinary: (typeof HATARI_WASM_B64 !== 'undefined') ? b64ToUint8Array(HATARI_WASM_B64) : undefined,
  getPreloadedPackage: function (name) {
    if (name === 'hatari.data' && typeof HATARI_DATA_B64 !== 'undefined') {
      return b64ToUint8Array(HATARI_DATA_B64).buffer;
    }
    return null;
  },
  print: function (text) {
    if (arguments.length > 1) text = Array.prototype.slice.call(arguments).join(' ');
    console.log('[Hatari]', text);
  },
  printErr: function (text) {
    if (arguments.length > 1) text = Array.prototype.slice.call(arguments).join(' ');
    console.warn('[Hatari]', text);
  },
  canvas: (function () {
    var c = document.getElementById('canvas');
    if (c) {
      c.addEventListener('webglcontextlost', function (e) {
        alert('Contexte WebGL perdu. Veuillez recharger la page.');
        e.preventDefault();
      }, false);
    }
    return c;
  })(),
  setStatus: function (text) {
    var statusEl = document.getElementById('emuStatus');
    var loadText = document.getElementById('loadingText');
    var overlay = document.getElementById('loadingOverlay');
    if (statusEl) statusEl.textContent = text || 'Prêt';
    if (loadText && text) loadText.textContent = text;
    if (overlay && (!text || text === 'All downloads complete.')) {
      overlay.classList.add('hidden');
    }
  },
  totalDependencies: 0,
  monitorRunDependencies: function (left) {
    this.totalDependencies = Math.max(this.totalDependencies, left);
    if (left) {
      Module.setStatus('Chargement Atari ST... (' + (this.totalDependencies - left) + '/' + this.totalDependencies + ')');
    } else {
      Module.setStatus('');
    }
  },
  onRuntimeInitialized: function () {
    if (window.__atariInitDone) window.__atariInitDone();
  }
};

(function () {
  var state = {
    ready: false,
    fastForward: false,
    hdEnabled: true,
    hdFiles: [],
    drives: ['', ''],
    gamepad: null
  };

  function el(id) {
    return document.getElementById(id);
  }

  function updateUI() {
    var ledPwr = el('ledPower');
    var ledHd = el('ledHd');
    var ledA = el('ledDriveA');
    var ledB = el('ledDriveB');

    if (ledPwr) ledPwr.className = 'led' + (state.ready ? ' on-green' : '');
    if (ledHd) ledHd.className = 'led' + (state.hdEnabled ? ' on-orange' : '');

    if (ledA) {
      ledA.textContent = state.drives[0] ? ('A: ' + state.drives[0].slice(0, 14)) : 'A: --';
      ledA.className = 'led' + (state.drives[0] ? ' on-green' : '');
    }
    if (ledB) {
      ledB.textContent = state.drives[1] ? ('B: ' + state.drives[1].slice(0, 14)) : 'B: --';
      ledB.className = 'led' + (state.drives[1] ? ' on-green' : '');
    }

    var stA = el('driveAStatus');
    if (stA) {
      stA.textContent = state.drives[0] ? ('Lecteur A: ' + state.drives[0]) : 'Lecteur A: Vide';
      stA.classList.toggle('empty', !state.drives[0]);
    }

    var stB = el('driveBStatus');
    if (stB) {
      stB.textContent = state.drives[1] ? ('Lecteur B: ' + state.drives[1]) : 'Lecteur B: Vide';
      stB.classList.toggle('empty', !state.drives[1]);
    }

    var stHd = el('hdStatus');
    if (stHd) {
      if (state.hdFiles.length > 0) {
        stHd.textContent = 'C: (/share/hatari/_hd) · ' + state.hdFiles.length + ' fichier(s) : ' + state.hdFiles.join(', ');
        stHd.classList.remove('empty');
      } else {
        stHd.textContent = state.hdEnabled ? 'C: activé (aucun fichier ajouté)' : 'Disque Dur C: désactivé';
        stHd.classList.toggle('empty', !state.hdEnabled);
      }
    }

    var btnFf = el('btnFastForward');
    if (btnFf) btnFf.classList.toggle('active-toggle', state.fastForward);
  }

  function ensureReady() {
    if (!state.ready) {
      alert('Hatari est encore en cours de chargement, veuillez patienter quelques secondes.');
      return false;
    }
    return true;
  }

  function writeVirtualFile(path, uint8Data) {
    try {
      try { Module.FS_unlink(path); } catch (e) {}
      var slash = path.lastIndexOf('/');
      var dir = slash > 0 ? path.substring(0, slash) : '/';
      var name = path.substring(slash + 1);
      Module.FS_createDataFile(dir, name, uint8Data, true, true, true);
      return true;
    } catch (err) {
      console.error('FS write error:', path, err);
      return false;
    }
  }

  function mountFloppyBytes(unit, filename, uint8Data, resetAfter) {
    if (!ensureReady()) return;
    var vpath = '/share/hatari/disk_' + unit + '_' + filename.replace(/[^a-zA-Z0-9._-]/g, '_');
    if (!writeVirtualFile(vpath, uint8Data)) return;

    Module.ccall('Floppy_EjectDiskFromDrive', 'number', ['number'], [unit]);
    Module.ccall('Floppy_SetDiskFileName', 'number', ['number', 'string'], [unit, vpath]);
    Module.ccall('Floppy_InsertDiskIntoDrive', 'number', ['number'], [unit]);
    state.drives[unit] = filename;

    if (resetAfter) {
      Module.ccall('Main_UnPauseEmulation');
      Module.ccall('Reset_Cold');
    }
    Module.ccall('Statusbar_UpdateInfo');
    updateUI();
  }

  function mountHdFile(filename, uint8Data) {
    if (!ensureReady()) return;
    var cleanName = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
    var vpath = '/share/hatari/_hd/' + cleanName;
    if (!writeVirtualFile(vpath, uint8Data)) return;

    if (state.hdFiles.indexOf(cleanName) === -1) {
      state.hdFiles.push(cleanName);
    }
    if (!state.hdEnabled) {
      state.hdEnabled = true;
      Module.ccall('Configuration_ChangeUseHardDiskDirectories', null, ['boolean'], [true]);
      Module.ccall('Configuration_Apply', null, ['boolean'], [true]);
    }
    updateUI();
  }

  function handleDiskOrZipBytes(unit, filename, buf, resetAfter) {
    if (!ensureReady()) return;
    var lower = filename.toLowerCase();
    if (lower.endsWith('.zip') && typeof JSZip !== 'undefined') {
      JSZip.loadAsync(buf).then(function (zip) {
        var diskEntry = null;
        var execEntries = [];
        zip.forEach(function (relPath, entry) {
          if (entry.dir) return;
          var n = relPath.toLowerCase();
          if (!diskEntry && (n.endsWith('.st') || n.endsWith('.msa') || n.endsWith('.stx') || n.endsWith('.dim'))) {
            diskEntry = entry;
          } else if (n.endsWith('.prg') || n.endsWith('.tos') || n.endsWith('.ttp')) {
            execEntries.push(entry);
          }
        });
        if (diskEntry) {
          diskEntry.async('uint8array').then(function (u8) {
            var baseName = diskEntry.name.split('/').pop();
            mountFloppyBytes(unit, baseName, u8, resetAfter);
          });
        } else if (execEntries.length > 0) {
          var promises = [];
          zip.forEach(function (relPath, entry) {
            if (!entry.dir) {
              promises.push(entry.async('uint8array').then(function (u8) {
                mountHdFile(entry.name.split('/').pop(), u8);
              }));
            }
          });
          Promise.all(promises).then(function () {
            if (resetAfter) {
              Module.ccall('Main_UnPauseEmulation');
              Module.ccall('Reset_Cold');
            }
          });
        } else {
          alert('Aucune image disque (.st, .msa, .stx) ou programme (.prg, .tos) trouvé dans l\'archive ZIP.');
        }
      }).catch(function (err) {
        alert('Erreur lors de la lecture du ZIP : ' + err.message);
      });
    } else if (lower.endsWith('.prg') || lower.endsWith('.tos') || lower.endsWith('.ttp')) {
      mountHdFile(filename, buf);
    } else {
      mountFloppyBytes(unit, filename, buf, resetAfter);
    }
  }

  function handleDiskOrZipFile(unit, file, resetAfter) {
    if (!ensureReady() || !file) return;
    var reader = new FileReader();
    reader.onload = function (ev) {
      handleDiskOrZipBytes(unit, file.name, new Uint8Array(ev.target.result), resetAfter);
    };
    reader.readAsArrayBuffer(file);
  }

  function handleHdUpload(files) {
    if (!ensureReady() || !files || !files.length) return;
    for (var i = 0; i < files.length; i++) {
      (function (f) {
        var lower = f.name.toLowerCase();
        var r = new FileReader();
        r.onload = function (ev) {
          var buf = new Uint8Array(ev.target.result);
          if (lower.endsWith('.zip') && typeof JSZip !== 'undefined') {
            JSZip.loadAsync(buf).then(function (zip) {
              zip.forEach(function (relPath, entry) {
                if (!entry.dir) {
                  entry.async('uint8array').then(function (u8) {
                    mountHdFile(entry.name.split('/').pop(), u8);
                  });
                }
              });
            });
          } else {
            mountHdFile(f.name, buf);
          }
        };
        r.readAsArrayBuffer(f);
      })(files[i]);
    }
  }

  function clearHdDirectory() {
    if (!ensureReady()) return;
    for (var i = 0; i < state.hdFiles.length; i++) {
      try { Module.FS_unlink('/share/hatari/_hd/' + state.hdFiles[i]); } catch (e) {}
    }
    state.hdFiles = [];
    updateUI();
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
      var resetChk = el('resetOnDiskLoad');
      handleDiskOrZipFile(0, file, resetChk ? resetChk.checked : true);
    });
  }

  function captureScreenshot() {
    var canvas = el('canvas');
    if (!canvas) return;
    canvas.toBlob(function (blob) {
      if (!blob) return;
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = 'atari_st_capture.png';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    }, 'image/png');
  }

  function setupMouseCapture() {
    var canvasEl = el('canvas');
    var hintEl = el('mouseLockHint');
    if (!canvasEl) return;

    canvasEl.addEventListener('click', function () {
      this.focus();
      if (state.ready && document.pointerLockElement !== this && this.requestPointerLock) {
        try {
          var res = this.requestPointerLock();
          if (res && typeof res.catch === 'function') res.catch(function () {});
        } catch (e) {}
      }
    });

    function onLockChange() {
      var locked = (document.pointerLockElement === canvasEl);
      if (hintEl) {
        hintEl.textContent = locked
          ? 'Souris Atari active (Échap pour sortir)'
          : 'Cliquer sur l\'écran : souris Atari (Échap pour sortir)';
        hintEl.style.color = locked ? '#69db7c' : '';
      }
    }
    document.addEventListener('pointerlockchange', onLockChange);
    document.addEventListener('mozpointerlockchange', onLockChange);
    document.addEventListener('webkitpointerlockchange', onLockChange);
  }

  function ejectDriveA() {
    if (!ensureReady()) return;
    Module.ccall('Floppy_EjectDiskFromDrive', 'number', ['number'], [0]);
    // Monter blank.msa pour que TOS revienne immédiatement sur le bureau vert lors d'un Reset
    Module.ccall('Floppy_SetDiskFileName', 'number', ['number', 'string'], [0, '/share/hatari/blank.msa']);
    Module.ccall('Floppy_InsertDiskIntoDrive', 'number', ['number'], [0]);
    state.drives[0] = '';
    Module.ccall('Statusbar_UpdateInfo');
    updateUI();
  }

  function initUI() {
    state.gamepad = new AtariGamepad(function () { return state.ready; });
    state.gamepad.initUI();
    setupDragAndDrop();
    setupMouseCapture();

    // Actions rapides barre supérieure
    el('btnResetWarm').addEventListener('click', function () {
      this.blur();
      if (!ensureReady()) return;
      Module.ccall('Main_UnPauseEmulation');
      Module.ccall('Reset_Warm');
    });

    el('btnResetCold').addEventListener('click', function () {
      this.blur();
      if (!ensureReady()) return;
      Module.ccall('Main_UnPauseEmulation');
      Module.ccall('Reset_Cold');
    });

    el('btnFastForward').addEventListener('click', function () {
      this.blur();
      if (!ensureReady()) return;
      state.fastForward = !state.fastForward;
      Module.ccall('Configuration_ChangeFastForward', null, ['boolean'], [state.fastForward]);
      updateUI();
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

    el('btnCapture').addEventListener('click', function () {
      this.blur();
      captureScreenshot();
    });

    // Machine, Vidéo & Audio
    el('machineSystem').addEventListener('change', function () {
      this.blur();
      if (!ensureReady()) return;
      var sys = parseInt(this.value, 10);
      Module.ccall('Configuration_ChangeSystem', null, ['number'], [sys]);
      Module.ccall('Configuration_ChangeTos', null, ['string'], [sys === 1 ? '/share/hatari/tos162.img' : '/share/hatari/tos.img']);
      el('tosSelect').value = sys === 1 ? '/share/hatari/tos162.img' : '/share/hatari/tos.img';
      Module.ccall('Configuration_Apply', null, ['boolean'], [true]);
      Module.ccall('Reset_Cold');
    });

    el('machineMemory').addEventListener('change', function () {
      this.blur();
      if (!ensureReady()) return;
      var kb = parseInt(this.value, 10);
      Module.ccall('Configuration_ChangeMemory', null, ['number'], [kb]);
      Module.ccall('Configuration_Apply', null, ['boolean'], [true]);
      Module.ccall('Reset_Cold');
    });

    el('tosSelect').addEventListener('change', function () {
      this.blur();
      if (!ensureReady()) return;
      if (this.value === 'custom') {
        el('customTosInput').click();
        return;
      }
      Module.ccall('Configuration_ChangeTos', null, ['string'], [this.value]);
      Module.ccall('Configuration_Apply', null, ['boolean'], [true]);
      Module.ccall('Reset_Cold');
    });

    el('customTosInput').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      if (!f || !ensureReady()) return;
      var r = new FileReader();
      r.onload = function (ev) {
        var vpath = '/share/hatari/custom_tos.img';
        if (writeVirtualFile(vpath, new Uint8Array(ev.target.result))) {
          Module.ccall('Configuration_ChangeTos', null, ['string'], [vpath]);
          Module.ccall('Configuration_Apply', null, ['boolean'], [true]);
          Module.ccall('Reset_Cold');
        }
      };
      r.readAsArrayBuffer(f);
      e.target.value = '';
    });

    el('scanlinesToggle').addEventListener('change', function () {
      var overlay = el('scanlinesOverlay');
      if (overlay) overlay.classList.toggle('active', this.checked);
    });

    el('muteAudio').addEventListener('change', function () {
      window.__atariAudio.setMuted(this.checked);
    });

    el('audioVolume').addEventListener('input', function () {
      var pct = parseInt(this.value, 10);
      var lbl = el('audioVolumeVal');
      if (lbl) lbl.textContent = pct + '%';
      window.__atariAudio.setVolume(pct / 100);
    });

    // Lecteurs A: et B:
    el('driveAInput').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      if (f) {
        var rst = el('resetOnDiskLoad');
        handleDiskOrZipFile(0, f, rst ? rst.checked : true);
      }
      e.target.value = '';
    });

    el('driveBInput').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      if (f) handleDiskOrZipFile(1, f, false);
      e.target.value = '';
    });

    el('btnEjectA').addEventListener('click', function () {
      ejectDriveA();
    });

    el('btnEjectB').addEventListener('click', function () {
      if (!ensureReady()) return;
      Module.ccall('Floppy_EjectDiskFromDrive', 'number', ['number'], [1]);
      state.drives[1] = '';
      Module.ccall('Statusbar_UpdateInfo');
      updateUI();
    });

    // Disque Dur (GEMDOS C:)
    el('hdEnabledToggle').addEventListener('change', function () {
      if (!ensureReady()) return;
      state.hdEnabled = this.checked;
      Module.ccall('Configuration_ChangeUseHardDiskDirectories', null, ['boolean'], [state.hdEnabled]);
      Module.ccall('Configuration_Apply', null, ['boolean'], [true]);
      updateUI();
    });

    el('hdFilesInput').addEventListener('change', function (e) {
      if (e.target.files && e.target.files.length) {
        handleHdUpload(e.target.files);
      }
      e.target.value = '';
    });

    el('btnBootHd').addEventListener('click', function () {
      this.blur();
      if (!ensureReady()) return;
      ejectDriveA();
      state.hdEnabled = true;
      el('hdEnabledToggle').checked = true;
      Module.ccall('Configuration_ChangeUseHardDiskDirectories', null, ['boolean'], [true]);
      Module.ccall('Configuration_Apply', null, ['boolean'], [true]);
      Module.ccall('Main_UnPauseEmulation');
      Module.ccall('Reset_Cold');
      updateUI();
    });

    el('btnClearHd').addEventListener('click', function () {
      clearHdDirectory();
    });

    updateUI();
  }

  window.__atariInitDone = function () {
    state.ready = true;
    var overlay = el('loadingOverlay');
    if (overlay) overlay.classList.add('hidden');
    var statusEl = el('emuStatus');
    if (statusEl) statusEl.textContent = 'Prêt (Hatari WASM)';
    updateUI();
  };

  window.addEventListener('DOMContentLoaded', initUI);
})();
