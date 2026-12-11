/*
 * Support Manette / Joystick USB (HTML5 Gamepad API) pour SAE Amiga v2
 * Inspiré de EmulateurORICJS/gamepad.js avec routage direct vers SAER.input
 */
'use strict';

function AmigaGamepad(getRunningFn) {
  var STORAGE_KEY = 'amiga_sae_v2_gamepad_v1';

  var ACTIONS = [
    { id: 'up',    label: 'Haut',   type: 'dir', defaultBtn: 12, dir: SAEC_Input_Direction_Up },
    { id: 'down',  label: 'Bas',    type: 'dir', defaultBtn: 13, dir: SAEC_Input_Direction_Down },
    { id: 'left',  label: 'Gauche', type: 'dir', defaultBtn: 14, dir: SAEC_Input_Direction_Left },
    { id: 'right', label: 'Droite', type: 'dir', defaultBtn: 15, dir: SAEC_Input_Direction_Right },
    { id: 'fire1', label: 'Fire 1 (Bouton A)', type: 'btn', defaultBtn: 0, mask: 1 << 0 },
    { id: 'fire2', label: 'Fire 2 (Bouton B)', type: 'btn', defaultBtn: 1, mask: 1 << 1 },
    { id: 'fire3', label: 'Fire 3 (Bouton X)', type: 'btn', defaultBtn: 2, mask: 1 << 2 }
  ];

  var mapping = {};
  var enabled = true;
  var targetPort = 1; // 1 = Port 2 (Joystick Amiga standard), 0 = Port 1 (Souris/Joy)
  var connectedName = '';
  var learnTargetId = null;
  var prevRawButtons = [];

  var activeDir = { up: false, down: false, left: false, right: false };
  var activeBtn = { fire1: false, fire2: false, fire3: false };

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
      if (parsed && typeof parsed.port === 'number') {
        targetPort = parsed.port === 0 ? 0 : 1;
      }
      if (parsed && typeof parsed.enabled === 'boolean') {
        enabled = parsed.enabled;
      }
      if (parsed && parsed.map) {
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
        port: targetPort,
        map: mapping
      }));
    } catch (e) {}
  }

  loadSaved();

  function sendDir(action, pressed) {
    if (activeDir[action.id] === pressed) return;
    activeDir[action.id] = pressed;
    if (getRunningFn() && typeof SAER !== 'undefined' && SAER.input) {
      SAER.input.registerEvent(targetPort, SAEC_Input_Event_JoystickMove, action.dir, pressed);
    }
  }

  function sendBtn(action, pressed) {
    if (activeBtn[action.id] === pressed) return;
    activeBtn[action.id] = pressed;
    if (getRunningFn() && typeof SAER !== 'undefined' && SAER.input) {
      SAER.input.registerEvent(targetPort, SAEC_Input_Event_Press, action.mask, pressed);
    }
  }

  function releaseAll() {
    for (var i = 0; i < ACTIONS.length; i++) {
      var a = ACTIONS[i];
      if (a.type === 'dir') sendDir(a, false);
      else sendBtn(a, false);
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

    if (enabled && pad && getRunningFn()) {
      var deadzone = 0.45;
      var axX = pad.axes.length > 0 ? pad.axes[0] : 0;
      var axY = pad.axes.length > 1 ? pad.axes[1] : 0;

      var up = (axY < -deadzone) || !!(pad.buttons[mapping.up] && pad.buttons[mapping.up].pressed);
      var down = (axY > deadzone) || !!(pad.buttons[mapping.down] && pad.buttons[mapping.down].pressed);
      var left = (axX < -deadzone) || !!(pad.buttons[mapping.left] && pad.buttons[mapping.left].pressed);
      var right = (axX > deadzone) || !!(pad.buttons[mapping.right] && pad.buttons[mapping.right].pressed);

      if (left && right) right = false;
      if (up && down) down = false;

      sendDir(ACTIONS[0], up);
      sendDir(ACTIONS[1], down);
      sendDir(ACTIONS[2], left);
      sendDir(ACTIONS[3], right);

      sendBtn(ACTIONS[4], !!(pad.buttons[mapping.fire1] && pad.buttons[mapping.fire1].pressed));
      sendBtn(ACTIONS[5], !!(pad.buttons[mapping.fire2] && pad.buttons[mapping.fire2].pressed));
      sendBtn(ACTIONS[6], !!(pad.buttons[mapping.fire3] && pad.buttons[mapping.fire3].pressed));
    } else if (!enabled) {
      releaseAll();
    }

    window.requestAnimationFrame(poll);
  }

  this.initUI = function () {
    var chkEnabled = document.getElementById('gamepadEnabled');
    var selPort = document.getElementById('gamepadPort');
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

    if (selPort) {
      selPort.value = String(targetPort);
      selPort.addEventListener('change', function () {
        releaseAll();
        targetPort = parseInt(this.value, 10) === 0 ? 0 : 1;
        saveState();
      });
    }

    if (selPreset) {
      selPreset.addEventListener('change', function () {
        if (this.value === 'std') {
          mapping.fire1 = 0; mapping.fire2 = 1; mapping.fire3 = 2;
        } else if (this.value === 'alt') {
          mapping.fire1 = 1; mapping.fire2 = 0; mapping.fire3 = 3;
        } else if (this.value === 'retro') {
          mapping.fire1 = 2; mapping.fire2 = 1; mapping.fire3 = 0;
        }
        saveState();
        renderGrid();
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

  this.getPort = function () { return targetPort; };
  this.releaseAll = releaseAll;
}
