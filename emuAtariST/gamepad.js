/*
 * Support Manette / Joystick USB (HTML5 Gamepad API) pour Atari ST (Hatari v2)
 * Simule les touches Joystick de Hatari (Flèches + Ctrl Droit / Espace) avec apprentissage bouton par bouton.
 */
'use strict';

function AtariGamepad(isReadyFn) {
  var STORAGE_KEY = 'atari_hatari_v2_gamepad_v1';

  var ACTIONS = [
    { id: 'up',    label: 'Haut',        defaultBtn: 12, key: 'ArrowUp',      code: 'ArrowUp',      keyCode: 38 },
    { id: 'down',  label: 'Bas',         defaultBtn: 13, key: 'ArrowDown',    code: 'ArrowDown',    keyCode: 40 },
    { id: 'left',  label: 'Gauche',      defaultBtn: 14, key: 'ArrowLeft',    code: 'ArrowLeft',    keyCode: 37 },
    { id: 'right', label: 'Droite',      defaultBtn: 15, key: 'ArrowRight',   code: 'ArrowRight',   keyCode: 39 },
    { id: 'fire',  label: 'Fire (Bouton A)', defaultBtn: 0, key: 'Control',   code: 'ControlRight', keyCode: 17 },
    { id: 'space', label: 'Espace (Bouton B)', defaultBtn: 1, key: ' ',       code: 'Space',        keyCode: 32 },
    { id: 'enter', label: 'Entrée (Start)', defaultBtn: 9,  key: 'Enter',     code: 'Enter',        keyCode: 13 },
    { id: 'f1',    label: 'Touche F1 (Sel)', defaultBtn: 8, key: 'F1',        code: 'F1',           keyCode: 112 }
  ];

  var PRESETS = {
    arrows_ctrl: { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', fire: 'ControlRight' },
    arrows_space: { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', fire: 'Space' },
    wasd_space: { up: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD', fire: 'Space' }
  };

  var CODE_INFO = {
    ArrowUp:      { key: 'ArrowUp',    keyCode: 38 },
    ArrowDown:    { key: 'ArrowDown',  keyCode: 40 },
    ArrowLeft:    { key: 'ArrowLeft',  keyCode: 37 },
    ArrowRight:   { key: 'ArrowRight', keyCode: 39 },
    ControlRight: { key: 'Control',    keyCode: 17 },
    Space:        { key: ' ',          keyCode: 32 },
    Enter:        { key: 'Enter',      keyCode: 13 },
    F1:           { key: 'F1',         keyCode: 112 },
    KeyW:         { key: 'w',          keyCode: 87 },
    KeyA:         { key: 'a',          keyCode: 65 },
    KeyS:         { key: 's',          keyCode: 83 },
    KeyD:         { key: 'd',          keyCode: 68 }
  };

  var mapping = {};
  var enabled = true;
  var currentPreset = 'arrows_ctrl';
  var connectedName = '';
  var learnTargetId = null;
  var prevRawButtons = [];
  var activeStates = {};

  function resetDefaults() {
    for (var i = 0; i < ACTIONS.length; i++) {
      mapping[ACTIONS[i].id] = ACTIONS[i].defaultBtn;
    }
  }
  resetDefaults();

  function loadSaved() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      var parsed = JSON.parse(raw);
      if (typeof parsed.enabled === 'boolean') enabled = parsed.enabled;
      if (parsed.preset && PRESETS[parsed.preset]) currentPreset = parsed.preset;
      if (parsed.map) {
        for (var k in parsed.map) {
          if (typeof mapping[k] === 'number' && typeof parsed.map[k] === 'number') {
            mapping[k] = parsed.map[k];
          }
        }
      }
    } catch (e) {}
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        enabled: enabled,
        preset: currentPreset,
        map: mapping
      }));
    } catch (e) {}
  }

  loadSaved();

  function getTargetKey(act) {
    var preset = PRESETS[currentPreset] || PRESETS.arrows_ctrl;
    var code = preset[act.id] || act.code;
    var info = CODE_INFO[code] || { key: act.key, keyCode: act.keyCode };
    return { key: info.key, code: code, keyCode: info.keyCode };
  }

  function dispatchKey(act, pressed) {
    var prev = !!activeStates[act.id];
    if (prev === pressed) return;
    activeStates[act.id] = pressed;

    if (!isReadyFn()) return;
    var t = getTargetKey(act);
    var evType = pressed ? 'keydown' : 'keyup';
    var ev = new KeyboardEvent(evType, {
      key: t.key,
      code: t.code,
      keyCode: t.keyCode,
      which: t.keyCode,
      bubbles: true,
      cancelable: true
    });
    var canvas = document.getElementById('canvas');
    (canvas || document).dispatchEvent(ev);
    document.dispatchEvent(new KeyboardEvent(evType, {
      key: t.key,
      code: t.code,
      keyCode: t.keyCode,
      which: t.keyCode,
      bubbles: true,
      cancelable: true
    }));
  }

  function releaseAll() {
    for (var i = 0; i < ACTIONS.length; i++) {
      dispatchKey(ACTIONS[i], false);
    }
  }

  function getFirstGamepad() {
    var pads = null;
    if (navigator.getGamepads) pads = navigator.getGamepads();
    else if (navigator.webkitGetGamepads) pads = navigator.webkitGetGamepads();
    if (!pads) return null;
    for (var i = 0; i < pads.length; i++) {
      if (pads[i] && pads[i].connected) return pads[i];
    }
    return null;
  }

  function updateStatusUI() {
    var badge = document.getElementById('gamepadStatus');
    if (!badge) return;
    if (connectedName) {
      badge.textContent = 'Connectée : ' + connectedName;
      badge.classList.add('connected');
    } else {
      badge.textContent = 'Aucune manette USB détectée (branchez et appuyez sur un bouton)';
      badge.classList.remove('connected');
    }
  }

  function renderGrid() {
    var grid = document.getElementById('gamepadMapGrid');
    if (!grid) return;
    grid.innerHTML = '';
    for (var i = 0; i < ACTIONS.length; i++) {
      (function (act) {
        var row = document.createElement('div');
        row.className = 'gamepad-row';

        var lbl = document.createElement('span');
        lbl.className = 'gp-lbl';
        lbl.textContent = act.label;

        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'gp-btn' + (learnTargetId === act.id ? ' learning' : '');
        btn.textContent = learnTargetId === act.id ? '...' : ('B' + mapping[act.id]);
        btn.title = 'Cliquer puis appuyer sur le bouton de la manette';
        btn.addEventListener('click', function () {
          this.blur();
          learnTargetId = (learnTargetId === act.id) ? null : act.id;
          renderGrid();
        });

        row.appendChild(lbl);
        row.appendChild(btn);
        grid.appendChild(row);
      })(ACTIONS[i]);
    }
  }

  function poll() {
    var pad = getFirstGamepad();
    var newName = pad ? pad.id : '';
    if (newName !== connectedName) {
      connectedName = newName;
      updateStatusUI();
      if (!pad) releaseAll();
    }

    if (pad && learnTargetId) {
      for (var b = 0; b < pad.buttons.length; b++) {
        var isPressed = !!(pad.buttons[b] && pad.buttons[b].pressed);
        var wasPressed = !!prevRawButtons[b];
        if (isPressed && !wasPressed) {
          mapping[learnTargetId] = b;
          learnTargetId = null;
          saveState();
          renderGrid();
          break;
        }
      }
    }

    if (pad) {
      for (var j = 0; j < pad.buttons.length; j++) {
        prevRawButtons[j] = !!(pad.buttons[j] && pad.buttons[j].pressed);
      }
    } else {
      prevRawButtons = [];
    }

    if (enabled && pad && isReadyFn()) {
      var deadzone = 0.45;
      var axX = pad.axes.length > 0 ? pad.axes[0] : 0;
      var axY = pad.axes.length > 1 ? pad.axes[1] : 0;

      var up = (axY < -deadzone) || !!(pad.buttons[mapping.up] && pad.buttons[mapping.up].pressed);
      var down = (axY > deadzone) || !!(pad.buttons[mapping.down] && pad.buttons[mapping.down].pressed);
      var left = (axX < -deadzone) || !!(pad.buttons[mapping.left] && pad.buttons[mapping.left].pressed);
      var right = (axX > deadzone) || !!(pad.buttons[mapping.right] && pad.buttons[mapping.right].pressed);

      if (left && right) right = false;
      if (up && down) down = false;

      dispatchKey(ACTIONS[0], up);
      dispatchKey(ACTIONS[1], down);
      dispatchKey(ACTIONS[2], left);
      dispatchKey(ACTIONS[3], right);
      for (var a = 4; a < ACTIONS.length; a++) {
        var act = ACTIONS[a];
        dispatchKey(act, !!(pad.buttons[mapping[act.id]] && pad.buttons[mapping[act.id]].pressed));
      }
    } else if (!enabled) {
      releaseAll();
    }

    window.requestAnimationFrame(poll);
  }

  this.initUI = function () {
    var chkEnabled = document.getElementById('gamepadEnabled');
    var selPreset = document.getElementById('gamepadPreset');
    var btnReset = document.getElementById('btnResetGamepad');

    if (chkEnabled) {
      chkEnabled.checked = enabled;
      chkEnabled.addEventListener('change', function () {
        enabled = this.checked;
        if (!enabled) releaseAll();
        saveState();
      });
    }

    if (selPreset) {
      selPreset.value = currentPreset;
      selPreset.addEventListener('change', function () {
        releaseAll();
        currentPreset = this.value;
        saveState();
      });
    }

    if (btnReset) {
      btnReset.addEventListener('click', function () {
        this.blur();
        resetDefaults();
        learnTargetId = null;
        saveState();
        renderGrid();
      });
    }

    window.addEventListener('gamepadconnected', function () { poll(); });
    window.addEventListener('gamepaddisconnected', function () { releaseAll(); });

    updateStatusUI();
    renderGrid();
    window.requestAnimationFrame(poll);
  };

  this.releaseAll = releaseAll;
}
