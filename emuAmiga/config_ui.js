/*
 * Configurateur complet SAE (Amiga) pour emu_js_v2
 * Gère toutes les sections de configuration : Modèle, CPU, Chipset, RAM, ROM,
 * Disquettes (DF0-DF3), Disque Dur / Mount (.HDF), Vidéo, Audio, Ports.
 */
'use strict';

function AmigaConfigUI(app) {
  var currentTab = 'model';
  var isOpen = false;
  var editingMountSlot = 0;

  var crc32Table = (function () {
    var table = new Uint32Array(256);
    for (var n = 0; n < 256; n++) {
      var c = n;
      for (var k = 0; k < 8; k++) {
        c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      }
      table[n] = c;
    }
    return table;
  })();

  function crc32(str) {
    var crc = -1;
    for (var i = 0; i < str.length; i++) {
      crc = (crc >>> 8) ^ crc32Table[(crc ^ str.charCodeAt(i)) & 0xff];
    }
    return (crc ^ -1) >>> 0;
  }

  function b64ToBinaryString(b64) {
    return atob(b64);
  }

  function el(id) {
    return document.getElementById(id);
  }

  function getVal(id) {
    var e = el(id);
    return e ? parseInt(e.value, 10) : 0;
  }

  function setVal(id, v) {
    var e = el(id);
    if (e) e.value = String(v);
  }

  function getChk(id) {
    var e = el(id);
    return e ? !!e.checked : false;
  }

  function setChk(id, v) {
    var e = el(id);
    if (e) e.checked = !!v;
  }

  function getRadio(name) {
    var list = document.getElementsByName(name);
    for (var i = 0; i < list.length; i++) {
      if (list[i].checked) return list[i].value;
    }
    return '';
  }

  function setRadio(name, val) {
    var list = document.getElementsByName(name);
    for (var i = 0; i < list.length; i++) {
      list[i].checked = (String(list[i].value) === String(val));
    }
  }

  function applyRomBySource(cfg, source) {
    if (source === 'kick13' && typeof KICK13_ROM_B64 !== 'undefined') {
      var k13 = b64ToBinaryString(KICK13_ROM_B64);
      cfg.memory.rom.name = 'KICK13.rom';
      cfg.memory.rom.data = k13;
      cfg.memory.rom.size = k13.length;
      cfg.memory.rom.crc32 = crc32(k13);
      cfg.memory.extRom.clr();
      return true;
    }
    if (source === 'kick30' && typeof KICK30_ROM_B64 !== 'undefined') {
      var k30 = b64ToBinaryString(KICK30_ROM_B64);
      cfg.memory.rom.name = 'KICK30.rom';
      cfg.memory.rom.data = k30;
      cfg.memory.rom.size = k30.length;
      cfg.memory.rom.crc32 = crc32(k30);
      cfg.memory.extRom.clr();
      return true;
    }
    if (source === 'aros' && typeof AROS_ROM_B64 !== 'undefined' && typeof AROS_EXT_B64 !== 'undefined') {
      var romBin = b64ToBinaryString(AROS_ROM_B64);
      var extBin = b64ToBinaryString(AROS_EXT_B64);

      cfg.memory.rom.name = 'aros-amiga-m68k-rom.bin';
      cfg.memory.rom.data = romBin;
      cfg.memory.rom.size = romBin.length;
      cfg.memory.rom.crc32 = crc32(romBin);

      cfg.memory.extRom.name = 'aros-amiga-m68k-ext.bin';
      cfg.memory.extRom.data = extBin;
      cfg.memory.extRom.size = extBin.length;
      cfg.memory.extRom.crc32 = crc32(extBin);
      return true;
    }
    return false;
  }

  function getRomSummary(romFile) {
    if (!romFile || !romFile.size) return 'Aucune';
    var info = new SAEO_RomInfo();
    var err = app.sae.getRomInfo(info, romFile);
    if (err === SAEE_None && info.name) {
      return romFile.name + ' (' + info.name + ')';
    }
    return romFile.name + ' (' + Math.round(romFile.size / 1024) + ' Ko)';
  }

  function updateRomStatusLabels() {
    var cfg = app.cfg;
    var src = getRadio('cfg_rom_source') || app.romSource;
    var romEl = el('cfg_rom_status');
    var extEl = el('cfg_ext_status');
    var keyEl = el('cfg_key_status');

    if (src === 'kick13') {
      if (romEl) romEl.textContent = 'Kickstart 1.3 intégrée (KICK13.rom · 512 Ko)';
      if (extEl) extEl.textContent = 'Aucune (non requise)';
    } else if (src === 'kick30') {
      if (romEl) romEl.textContent = 'Kickstart 3.0 intégrée (KICK30.rom · 512 Ko)';
      if (extEl) extEl.textContent = 'Aucune (non requise)';
    } else if (src === 'aros') {
      if (romEl) romEl.textContent = 'AROS Kickstart intégré (512 Ko)';
      if (extEl) extEl.textContent = 'AROS Extended ROM intégré (512 Ko)';
    } else {
      if (romEl) romEl.textContent = getRomSummary(cfg.memory.rom);
      if (extEl) extEl.textContent = getRomSummary(cfg.memory.extRom);
    }
    if (keyEl) keyEl.textContent = cfg.memory.romKey.size ? cfg.memory.romKey.name : 'Aucune';

    var customGroup = el('cfg_rom_custom_group');
    if (customGroup) customGroup.style.opacity = (src === 'custom') ? '1' : '0.55';
  }

  function updateFloppyLabels() {
    var cfg = app.cfg;
    for (var i = 0; i < 4; i++) {
      var st = el('cfg_df' + i + '_status');
      var drv = cfg.floppy.drive[i];
      if (st) {
        if (drv.file && drv.file.size) {
          st.textContent = drv.file.name + ' (' + Math.round(drv.file.size / 1024) + ' Ko)';
          st.classList.remove('empty');
        } else {
          st.textContent = 'Vide';
          st.classList.add('empty');
        }
      }
    }
  }

  function updateMountLabels() {
    var cfg = app.cfg;
    for (var i = 0; i < 6; i++) {
      var st = el('cfg_mount_' + i + '_status');
      var ci = cfg.mount.config[i].ci;
      if (st) {
        if (ci.file && ci.file.size) {
          var mb = (ci.file.size / (1024 * 1024)).toFixed(2);
          st.textContent = ci.file.name + ' (' + mb + ' Mo · ' + (ci.devname || ('IDE' + i)) + ')';
          st.classList.remove('empty');
        } else {
          st.textContent = 'Aucun disque monté';
          st.classList.add('empty');
        }
      }
    }
  }

  function syncFromConfig() {
    var cfg = app.cfg;

    // Modèle
    var modelMap = {};
    modelMap[SAEC_Model_A500] = 'A500';
    modelMap[SAEC_Model_A500P] = 'A500P';
    modelMap[SAEC_Model_A600] = 'A600';
    modelMap[SAEC_Model_A1000] = 'A1000';
    modelMap[SAEC_Model_A1200] = 'A1200';
    modelMap[SAEC_Model_A2000] = 'A2000';
    modelMap[SAEC_Model_A3000] = 'A3000';
    modelMap[SAEC_Model_A4000] = 'A4000';
    setRadio('cfg_model', modelMap[app.selectedModel] || 'A500');

    // CPU
    setRadio('cfg_cpu_model', cfg.cpu.model);
    if (cfg.cpu.speed === SAEC_Config_CPU_Speed_Maximum) setRadio('cfg_cpu_speed', -1);
    else if (cfg.cpu.speed === SAEC_Config_CPU_Speed_Original) setRadio('cfg_cpu_speed', 0);
    else {
      setRadio('cfg_cpu_speed', 1);
      setVal('cfg_cpu_speed_perc', cfg.cpu.speed);
    }
    setRadio('cfg_cpu_method', cfg.cpu.compatible ? 1 : (cfg.cpu.cycleExact ? 2 : 0));
    setChk('cfg_cpu_24bit', cfg.cpu.addressSpace24);
    setRadio('cfg_fpu_model', cfg.cpu.fpu ? 1 : 0);

    // Chipset
    setRadio('cfg_chipset_mask', cfg.chipset.mask);
    setRadio('cfg_chipset_col', cfg.chipset.cl);
    setChk('cfg_chipset_blitter_imm', cfg.chipset.blitter.immediate);
    setChk('cfg_chipset_blitter_wait', cfg.chipset.blitter.wait);
    setRadio('cfg_chipset_ntsc', cfg.chipset.ntsc ? 1 : 0);
    setVal('cfg_chipset_rtc', cfg.chipset.rtc);
    setVal('cfg_chipset_ide', cfg.chipset.ide);

    // RAM
    setVal('cfg_ram_chip', cfg.memory.chipSize);
    setVal('cfg_ram_slow', cfg.memory.bogoSize);
    setVal('cfg_ram_fast', cfg.memory.fastSize);
    setVal('cfg_ram_z3', cfg.memory.z3Size);

    // ROM
    setRadio('cfg_rom_source', app.romSource || 'kick13');
    updateRomStatusLabels();

    // Floppy
    setVal('cfg_floppy_speed', cfg.floppy.speed);
    for (var i = 0; i < 4; i++) {
      var drv = cfg.floppy.drive[i];
      setChk('cfg_df' + i + '_enabled', drv.type !== SAEC_Config_Floppy_Type_None);
      setVal('cfg_df' + i + '_type', drv.type === SAEC_Config_Floppy_Type_None ? SAEC_Config_Floppy_Type_35_DD : drv.type);
      setChk('cfg_df' + i + '_ro', drv.file.prot);
    }
    updateFloppyLabels();

    // Mount / Hardfile
    for (var m = 0; m < 6; m++) {
      var ci = cfg.mount.config[m].ci;
      setChk('cfg_mount_' + m + '_enabled', ci.controller_type !== 0);
    }
    updateMountLabels();

    // Vidéo
    setVal('cfg_video_api', cfg.video.api);
    setVal('cfg_video_res', cfg.video.hresolution);
    var lineMode = cfg.video.pscanlines ? 2 : cfg.video.vresolution;
    setVal('cfg_video_linemode', lineMode);
    setChk('cfg_video_lace', cfg.video.interlace);
    setVal('cfg_video_color', cfg.video.colorMode);
    setChk('cfg_video_antialias', cfg.video.antialias);
    setChk('cfg_video_frameskip', cfg.video.skip);
    setVal('cfg_video_lum', cfg.video.luminance);
    setVal('cfg_video_con', cfg.video.contrast);
    setVal('cfg_video_gam', cfg.video.gamma);
    setVal('cfg_video_hpos', cfg.video.hshift);
    setVal('cfg_video_vpos', cfg.video.vshift);

    // Audio
    setVal('cfg_audio_mode', cfg.audio.mode);
    setVal('cfg_audio_channels', cfg.audio.channels);
    setVal('cfg_audio_freq', cfg.audio.freq);
    setVal('cfg_audio_interpol', cfg.audio.interpol);
    setVal('cfg_audio_filter', cfg.audio.filter);
    setVal('cfg_audio_filtertype', cfg.audio.filterType);
    setVal('cfg_audio_sep', cfg.audio.stereoSeparation);

    // Ports
    setVal('cfg_port0_type', cfg.ports[0].type);
    setVal('cfg_port1_type', cfg.ports[1].type);
    setChk('cfg_keyboard_enabled', cfg.keyboard.enabled);
    setVal('cfg_dongle', cfg.dongle);
  }

  function applyToConfig() {
    var cfg = app.cfg;

    // CPU
    cfg.cpu.model = parseInt(getRadio('cfg_cpu_model'), 10) || SAEC_Config_CPU_Model_68000;
    var spd = parseInt(getRadio('cfg_cpu_speed'), 10);
    if (spd === -1) cfg.cpu.speed = SAEC_Config_CPU_Speed_Maximum;
    else if (spd === 0) cfg.cpu.speed = SAEC_Config_CPU_Speed_Original;
    else cfg.cpu.speed = Math.max(1, Math.min(500, getVal('cfg_cpu_speed_perc') || 100));

    var meth = parseInt(getRadio('cfg_cpu_method'), 10);
    cfg.cpu.compatible = (meth === 1);
    cfg.cpu.cycleExact = (meth === 2);
    cfg.cpu.addressSpace24 = getChk('cfg_cpu_24bit');
    cfg.cpu.fpu = (parseInt(getRadio('cfg_fpu_model'), 10) === 1);

    // Chipset
    cfg.chipset.mask = parseInt(getRadio('cfg_chipset_mask'), 10) || 0;
    cfg.chipset.cl = parseInt(getRadio('cfg_chipset_col'), 10) || 0;
    cfg.chipset.blitter.immediate = getChk('cfg_chipset_blitter_imm');
    cfg.chipset.blitter.wait = getChk('cfg_chipset_blitter_wait');
    cfg.chipset.ntsc = (parseInt(getRadio('cfg_chipset_ntsc'), 10) === 1);
    cfg.chipset.rtc = getVal('cfg_chipset_rtc');
    cfg.chipset.ide = getVal('cfg_chipset_ide');

    // RAM
    cfg.memory.chipSize = getVal('cfg_ram_chip');
    cfg.memory.bogoSize = getVal('cfg_ram_slow');
    cfg.memory.fastSize = getVal('cfg_ram_fast');
    cfg.memory.z3Size = getVal('cfg_ram_z3');

    // ROM
    app.romSource = getRadio('cfg_rom_source') || 'kick13';
    if (app.romSource !== 'custom') {
      applyRomBySource(cfg, app.romSource);
    }

    // Floppy
    cfg.floppy.speed = getVal('cfg_floppy_speed');
    for (var i = 0; i < 4; i++) {
      var drv = cfg.floppy.drive[i];
      if (getChk('cfg_df' + i + '_enabled')) {
        drv.type = getVal('cfg_df' + i + '_type');
      } else {
        drv.type = SAEC_Config_Floppy_Type_None;
      }
      drv.file.prot = getChk('cfg_df' + i + '_ro');
    }

    // Vidéo (résolution interne proportionnelle fixe, sans zoom utilisateur)
    cfg.video.id = 'amigaScreen';
    cfg.video.api = getVal('cfg_video_api');
    cfg.video.hresolution = getVal('cfg_video_res');
    var lm = getVal('cfg_video_linemode');
    if (lm === 0) {
      cfg.video.vresolution = SAEC_Config_Video_VResolution_NonDouble;
      cfg.video.pscanlines = 0;
    } else if (lm === 1) {
      cfg.video.vresolution = SAEC_Config_Video_VResolution_Double;
      cfg.video.pscanlines = 0;
    } else {
      cfg.video.vresolution = SAEC_Config_Video_VResolution_Double;
      cfg.video.pscanlines = 1;
    }
    cfg.video.interlace = getChk('cfg_video_lace');
    cfg.video.colorMode = getVal('cfg_video_color');
    cfg.video.antialias = getChk('cfg_video_antialias');
    cfg.video.skip = getChk('cfg_video_frameskip');
    cfg.video.luminance = getVal('cfg_video_lum');
    cfg.video.contrast = getVal('cfg_video_con');
    cfg.video.gamma = getVal('cfg_video_gam');
    cfg.video.hshift = getVal('cfg_video_hpos');
    cfg.video.vshift = getVal('cfg_video_vpos');
    cfg.video.size_win.width = SAEC_Video_DEF_AMIGA_WIDTH << cfg.video.hresolution;
    cfg.video.size_win.height = SAEC_Video_DEF_AMIGA_HEIGHT << cfg.video.vresolution;

    // Audio
    cfg.audio.mode = getVal('cfg_audio_mode');
    cfg.audio.channels = getVal('cfg_audio_channels');
    cfg.audio.freq = getVal('cfg_audio_freq');
    cfg.audio.interpol = getVal('cfg_audio_interpol');
    cfg.audio.filter = getVal('cfg_audio_filter');
    cfg.audio.filterType = getVal('cfg_audio_filtertype');
    cfg.audio.stereoSeparation = getVal('cfg_audio_sep');

    // Ports
    cfg.ports[0].type = getVal('cfg_port0_type');
    cfg.ports[1].type = getVal('cfg_port1_type');
    cfg.keyboard.enabled = getChk('cfg_keyboard_enabled');
    cfg.dongle = getVal('cfg_dongle');
  }

  function loadBinaryFile(file, cb) {
    var reader = new FileReader();
    reader.onload = function (ev) {
      cb(file.name, ev.target.result);
    };
    reader.readAsBinaryString(file);
  }

  function setupMountGeometry(slot, name, data) {
    var cfg = app.cfg;
    var ci = cfg.mount.config[slot].ci;
    if (data.length < 512) {
      alert('Le fichier disque dur est trop petit (512 octets minimum).');
      return false;
    }
    SAER.setMountInfoDefaults(slot);
    if (slot < 4) {
      ci.controller_type = SAEC_Config_Mount_Controller_Type_MB_IDE;
      ci.controller_unit = slot;
      if (cfg.chipset.ide === 0) {
        cfg.chipset.ide = SAEC_Config_Chipset_IDE_A600A1200;
      }
    } else if (slot === 4) {
      if (data.length > 4 * 1024 * 1024) {
        alert('Carte SRAM PCMCIA limitée à 4 Mo maximum.');
        return false;
      }
      ci.controller_type = SAEC_Config_Mount_Controller_Type_PCMCIA_SRAM;
      ci.controller_unit = 0;
    } else {
      ci.controller_type = SAEC_Config_Mount_Controller_Type_PCMCIA_IDE;
      ci.controller_unit = 0;
    }

    ci.file.name = name;
    ci.file.data = data;
    ci.file.size = data.length;
    ci.file.crc32 = false;

    if (slot < 4) {
      var haveRDB = data.substr(0, 4) === 'RDSK';
      if (!haveRDB) {
        var blocks = Math.floor(ci.file.size / ci.blocksize);
        ci.highcyl = Math.floor(blocks / (ci.surfaces * ci.sectors));
        ci.devname = 'DH' + slot;
        ci.bootpri = 0;
      }
    }
    return true;
  }

  function switchTab(tabName) {
    currentTab = tabName;
    var tabs = document.querySelectorAll('.cfg-tab');
    for (var i = 0; i < tabs.length; i++) {
      tabs[i].classList.toggle('active', tabs[i].getAttribute('data-tab') === tabName);
    }
    var pages = document.querySelectorAll('.cfg-page');
    for (var j = 0; j < pages.length; j++) {
      pages[j].classList.toggle('active', pages[j].id === 'cfg_page_' + tabName);
    }
  }

  this.open = function (tabName) {
    syncFromConfig();
    if (tabName) switchTab(tabName);
    else switchTab(currentTab);
    var modal = el('configModal');
    if (modal) modal.classList.add('open');
    isOpen = true;
  };

  this.close = function (apply) {
    if (apply) {
      applyToConfig();
      app.syncMainUI();
    }
    var modal = el('configModal');
    if (modal) modal.classList.remove('open');
    isOpen = false;
  };

  this.isOpen = function () { return isOpen; };
  this.applyRomBySource = applyRomBySource;
  this.setupMountGeometry = setupMountGeometry;
  this.syncFromConfig = syncFromConfig;
  this.applyToConfig = applyToConfig;
  this.crc32 = crc32;

  this.init = function () {
    // Tabs
    var tabs = document.querySelectorAll('.cfg-tab');
    for (var i = 0; i < tabs.length; i++) {
      tabs[i].addEventListener('click', function () {
        switchTab(this.getAttribute('data-tab'));
      });
    }

    // Boutons modal
    el('btnCfgCloseX').addEventListener('click', function () { app.configUI.close(false); });
    el('btnCfgCancel').addEventListener('click', function () { app.configUI.close(false); });
    el('btnCfgApply').addEventListener('click', function () { app.configUI.close(true); });
    el('btnCfgApplyRestart').addEventListener('click', function () {
      app.configUI.close(true);
      app.restartEmulation();
    });

    // Modèles Amiga (Defaults)
    var modelRadios = document.getElementsByName('cfg_model');
    var codeToConst = {
      A500: SAEC_Model_A500,
      A500P: SAEC_Model_A500P,
      A600: SAEC_Model_A600,
      A1000: SAEC_Model_A1000,
      A1200: SAEC_Model_A1200,
      A2000: SAEC_Model_A2000,
      A3000: SAEC_Model_A3000,
      A4000: SAEC_Model_A4000
    };
    for (var r = 0; r < modelRadios.length; r++) {
      modelRadios[r].addEventListener('change', function () {
        if (this.checked && codeToConst[this.value]) {
          app.selectModel(codeToConst[this.value], false);
          syncFromConfig();
        }
      });
    }

    // ROMs
    var romRadios = document.getElementsByName('cfg_rom_source');
    for (var rs = 0; rs < romRadios.length; rs++) {
      romRadios[rs].addEventListener('change', function () {
        if (this.checked) {
          app.romSource = this.value;
          if (app.romSource !== 'custom') {
            applyRomBySource(app.cfg, app.romSource);
          }
          updateRomStatusLabels();
        }
      });
    }

    el('cfg_rom_file').addEventListener('change', function (e) {
      var f = e.target.files[0];
      if (!f) return;
      loadBinaryFile(f, function (name, data) {
        app.romSource = 'custom';
        setRadio('cfg_rom_source', 'custom');
        app.cfg.memory.rom.name = name;
        app.cfg.memory.rom.data = data;
        app.cfg.memory.rom.size = data.length;
        app.cfg.memory.rom.crc32 = crc32(data);
        updateRomStatusLabels();
      });
      e.target.value = '';
    });

    el('cfg_ext_file').addEventListener('change', function (e) {
      var f = e.target.files[0];
      if (!f) return;
      loadBinaryFile(f, function (name, data) {
        app.cfg.memory.extRom.name = name;
        app.cfg.memory.extRom.data = data;
        app.cfg.memory.extRom.size = data.length;
        app.cfg.memory.extRom.crc32 = crc32(data);
        updateRomStatusLabels();
      });
      e.target.value = '';
    });

    el('cfg_key_file').addEventListener('change', function (e) {
      var f = e.target.files[0];
      if (!f) return;
      loadBinaryFile(f, function (name, data) {
        app.cfg.memory.romKey.name = name;
        app.cfg.memory.romKey.data = data;
        app.cfg.memory.romKey.size = data.length;
        app.cfg.memory.romKey.crc32 = crc32(data);
        updateRomStatusLabels();
      });
      e.target.value = '';
    });

    el('btnClearCustomRom').addEventListener('click', function () {
      app.cfg.memory.rom.clr();
      app.cfg.memory.extRom.clr();
      app.cfg.memory.romKey.clr();
      updateRomStatusLabels();
    });

    // Floppy DF0-DF3 dans Config
    for (var d = 0; d < 4; d++) {
      (function (unit) {
        el('cfg_df' + unit + '_file').addEventListener('change', function (e) {
          var f = e.target.files[0];
          if (!f) return;
          loadBinaryFile(f, function (name, data) {
            app.insertFloppyData(unit, name, data, false);
            updateFloppyLabels();
          });
          e.target.value = '';
        });
        el('cfg_df' + unit + '_eject').addEventListener('click', function () {
          app.ejectFloppy(unit);
          updateFloppyLabels();
        });
        el('cfg_df' + unit + '_save').addEventListener('click', function () {
          app.saveFloppy(unit);
        });
      })(d);
    }

    // Mount / Hardfile dans Config
    for (var m = 0; m < 6; m++) {
      (function (slot) {
        el('cfg_mount_' + slot + '_file').addEventListener('change', function (e) {
          var f = e.target.files[0];
          if (!f) return;
          loadBinaryFile(f, function (name, data) {
            if (setupMountGeometry(slot, name, data)) {
              setChk('cfg_mount_' + slot + '_enabled', true);
              updateMountLabels();
              app.syncMainUI();
            }
          });
          e.target.value = '';
        });
        el('cfg_mount_' + slot + '_eject').addEventListener('click', function () {
          app.ejectMount(slot);
          setChk('cfg_mount_' + slot + '_enabled', false);
          updateMountLabels();
        });
        var setupBtn = el('cfg_mount_' + slot + '_setup');
        if (setupBtn) {
          setupBtn.addEventListener('click', function () {
            editingMountSlot = slot;
            var ci = app.cfg.mount.config[slot].ci;
            el('mountGeomTitle').textContent = 'Géométrie IDE ' + slot;
            el('cfg_mount_surfaces').value = ci.surfaces || 1;
            el('cfg_mount_sectors').value = ci.sectors || 32;
            el('cfg_mount_blocksize').value = ci.blocksize || 512;
            el('cfg_mount_reserved').value = ci.reserved || 2;
            el('cfg_mount_bootpri').value = ci.bootpri || 0;
            el('cfg_mount_devname').value = ci.devname || ('DH' + slot);
            el('mountGeomBox').style.display = 'block';
          });
        }
      })(m);
    }

    el('btnMountGeomSave').addEventListener('click', function () {
      var ci = app.cfg.mount.config[editingMountSlot].ci;
      ci.surfaces = Math.max(1, parseInt(el('cfg_mount_surfaces').value, 10) || 1);
      ci.sectors = Math.max(1, parseInt(el('cfg_mount_sectors').value, 10) || 32);
      ci.blocksize = parseInt(el('cfg_mount_blocksize').value, 10) || 512;
      ci.reserved = Math.max(0, parseInt(el('cfg_mount_reserved').value, 10) || 2);
      ci.bootpri = parseInt(el('cfg_mount_bootpri').value, 10) || 0;
      ci.devname = (el('cfg_mount_devname').value || ('DH' + editingMountSlot)).trim();
      if (ci.file.size > 0) {
        var blocks = Math.floor(ci.file.size / ci.blocksize);
        ci.highcyl = Math.floor(blocks / (ci.surfaces * ci.sectors));
      }
      el('mountGeomBox').style.display = 'none';
      updateMountLabels();
    });

    el('btnMountGeomCancel').addEventListener('click', function () {
      el('mountGeomBox').style.display = 'none';
    });
  };
}
