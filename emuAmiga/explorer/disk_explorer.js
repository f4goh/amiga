/*
 * Explorateur ADF / HDF intégré à emu_js_v2
 * Utilise ADFDisk (adf.js) et HDFDisk (hdf.js) issus de WebADF Explorer.
 * Permet d'explorer, extraire, ajouter des fichiers, créer des dossiers,
 * renommer, supprimer et sauvegarder/monter l'image modifiée.
 */
'use strict';

(function () {
  window.initDiskExplorer = function (app) {
    var state = {
      fileName: '',
      rawBuffer: null, // ArrayBuffer complet (utile pour RDB HDF)
      disk: null,      // instance ADFDisk
      isHDF: false,
      dirStack: [],    // [{ blockNum, name }]
      modified: false
    };

    function el(id) { return document.getElementById(id); }

    function setStatus(msg, isErr) {
      var st = el('expStatus');
      if (!st) return;
      st.textContent = msg;
      st.style.color = isErr ? '#ff8787' : '#69db7c';
    }

    function escapeHtml(s) {
      return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }

    function formatBytes(n) {
      if (n < 1024) return n + ' o';
      if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' Ko';
      return (n / (1024 * 1024)).toFixed(2) + ' Mo';
    }

    function openImageBuffer(name, arrayBuffer) {
      try {
        var isHdf = /\.hdf$/i.test(name) || arrayBuffer.byteLength > 2 * 1024 * 1024;
        var disk;
        if (isHdf) {
          disk = HDFDisk.open(arrayBuffer);
        } else {
          disk = new ADFDisk(arrayBuffer);
          disk.parse();
        }
        state.fileName = name;
        state.rawBuffer = arrayBuffer;
        state.disk = disk;
        state.isHDF = !!disk.isHDF || isHdf;
        state.dirStack = [{ blockNum: disk.rootBlock, name: disk.diskName || 'Root' }];
        state.modified = false;
        renderExplorer();
        setStatus('Image "' + name + '" ouverte (' + (disk.isFFS ? 'FFS' : 'OFS') + ').', false);
      } catch (err) {
        setStatus('Erreur ouverture "' + name + '" : ' + err.message, true);
      }
    }

    function getExportUint8() {
      if (!state.disk) return null;
      if (state.disk._partStart !== undefined && state.rawBuffer) {
        var full = new Uint8Array(state.rawBuffer);
        full.set(state.disk.u8, state.disk._partStart);
        return full;
      }
      return state.disk.u8;
    }

    function currentDirBlock() {
      if (!state.dirStack.length) return state.disk ? state.disk.rootBlock : 0;
      return state.dirStack[state.dirStack.length - 1].blockNum;
    }

    function renderBreadcrumbs() {
      var bc = el('expBreadcrumbs');
      if (!bc) return;
      bc.innerHTML = '';
      for (var i = 0; i < state.dirStack.length; i++) {
        (function (idx) {
          if (idx > 0) {
            var sep = document.createElement('span');
            sep.textContent = ' / ';
            sep.style.color = '#6c757d';
            bc.appendChild(sep);
          }
          var btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'exp-crumb-btn';
          btn.textContent = state.dirStack[idx].name + (idx === 0 ? ':' : '');
          btn.addEventListener('click', function () {
            state.dirStack = state.dirStack.slice(0, idx + 1);
            renderExplorer();
          });
          bc.appendChild(btn);
        })(i);
      }
    }

    function renderExplorer() {
      var hasDisk = !!state.disk;
      if (el('expBtnParent')) el('expBtnParent').disabled = !hasDisk || state.dirStack.length <= 1;
      if (el('expBtnAddFiles')) el('expBtnAddFiles').disabled = !hasDisk;
      if (el('expBtnMkdir')) el('expBtnMkdir').disabled = !hasDisk;
      if (el('expBtnExport')) el('expBtnExport').disabled = !hasDisk;
      if (el('expBtnMountDf0')) el('expBtnMountDf0').disabled = !hasDisk || state.isHDF;
      if (el('expBtnMountHd0')) el('expBtnMountHd0').disabled = !hasDisk || !state.isHDF;
      if (el('expBtnClose')) el('expBtnClose').disabled = !hasDisk;

      var infoEl = el('expDiskInfo');
      if (!hasDisk) {
        if (infoEl) infoEl.textContent = 'Aucune image chargée. Ouvrez un .ADF / .HDF ou importez depuis DF0/DF1/HD0.';
        if (el('expBreadcrumbs')) el('expBreadcrumbs').innerHTML = '';
        if (el('expFileList')) el('expFileList').innerHTML = '<tr><td colspan="5" class="exp-empty">Aucun fichier</td></tr>';
        return;
      }

      var disk = state.disk;
      var freeBlocks = disk.countFreeBlocks();
      var bs = disk.BS || 512;
      var freeBytes = freeBlocks * (disk.isFFS ? bs : (bs - 24));
      if (infoEl) {
        infoEl.textContent =
          state.fileName + (state.modified ? ' [Modifié]' : '') +
          ' · Volume : ' + (disk.diskName || 'Sans nom') +
          ' · Format : ' + (state.isHDF ? 'HDF' : 'ADF') + ' ' + (disk.isFFS ? 'FFS' : 'OFS') +
          ' · Libre : ' + freeBlocks + ' blocs (' + formatBytes(freeBytes) + ')';
      }

      renderBreadcrumbs();

      var tbody = el('expFileList');
      if (!tbody) return;
      var entries = disk.listDir(currentDirBlock());
      entries.sort(function (a, b) {
        if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
        return a.name.localeCompare(b.name);
      });

      if (!entries.length) {
        tbody.innerHTML = '<tr><td colspan="5" class="exp-empty">(Dossier vide)</td></tr>';
        return;
      }

      tbody.innerHTML = '';
      for (var i = 0; i < entries.length; i++) {
        (function (entry) {
          var tr = document.createElement('tr');
          tr.className = entry.isDir ? 'exp-row-dir' : 'exp-row-file';

          var tdName = document.createElement('td');
          tdName.innerHTML = (entry.isDir ? '📁 ' : '📄 ') + escapeHtml(entry.name);
          if (entry.isDir) {
            tdName.style.cursor = 'pointer';
            tdName.style.fontWeight = '600';
            tdName.style.color = '#74c0fc';
            tdName.addEventListener('click', function () {
              state.dirStack.push({ blockNum: entry.blockNum, name: entry.name });
              renderExplorer();
            });
          }

          var tdType = document.createElement('td');
          tdType.textContent = entry.isDir ? 'Dossier' : 'Fichier';

          var tdSize = document.createElement('td');
          tdSize.textContent = entry.isDir ? '--' : formatBytes(entry.size);

          var tdDate = document.createElement('td');
          tdDate.textContent = disk.dateStr ? disk.dateStr(entry.days, entry.mins, entry.ticks) : '';

          var tdAct = document.createElement('td');
          tdAct.className = 'exp-actions-cell';

          if (!entry.isDir) {
            var bExt = document.createElement('button');
            bExt.type = 'button';
            bExt.textContent = 'Extraire';
            bExt.addEventListener('click', function () {
              var res = disk.readFile(entry.blockNum);
              var blob = new Blob([res.data], { type: 'application/octet-stream' });
              var url = URL.createObjectURL(blob);
              var a = document.createElement('a');
              a.href = url;
              a.download = entry.name;
              document.body.appendChild(a);
              a.click();
              document.body.removeChild(a);
              setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
            });
            tdAct.appendChild(bExt);
          } else {
            var bOpen = document.createElement('button');
            bOpen.type = 'button';
            bOpen.textContent = 'Ouvrir';
            bOpen.addEventListener('click', function () {
              state.dirStack.push({ blockNum: entry.blockNum, name: entry.name });
              renderExplorer();
            });
            tdAct.appendChild(bOpen);
          }

          var bRen = document.createElement('button');
          bRen.type = 'button';
          bRen.textContent = 'Renommer';
          bRen.addEventListener('click', function () {
            var nn = prompt('Nouveau nom (30 car. max) :', entry.name);
            if (!nn || nn === entry.name) return;
            try {
              disk.renameEntry(entry.blockNum, nn.trim());
              state.modified = true;
              renderExplorer();
              setStatus('"' + entry.name + '" renommé en "' + nn.trim() + '".', false);
            } catch (e) {
              setStatus('Erreur renommage : ' + e.message, true);
            }
          });
          tdAct.appendChild(bRen);

          var bDel = document.createElement('button');
          bDel.type = 'button';
          bDel.className = 'danger';
          bDel.textContent = 'Supprimer';
          bDel.addEventListener('click', function () {
            if (!confirm('Supprimer "' + entry.name + '" de l\'image ?')) return;
            try {
              disk.deleteEntry(entry.blockNum);
              state.modified = true;
              renderExplorer();
              setStatus('"' + entry.name + '" supprimé.', false);
            } catch (e) {
              setStatus('Erreur suppression : ' + e.message, true);
            }
          });
          tdAct.appendChild(bDel);

          tr.appendChild(tdName);
          tr.appendChild(tdType);
          tr.appendChild(tdSize);
          tr.appendChild(tdDate);
          tr.appendChild(tdAct);
          tbody.appendChild(tr);
        })(entries[i]);
      }
    }

    // Événements UI
    if (el('expFileInput')) {
      el('expFileInput').addEventListener('change', function (e) {
        var f = e.target.files && e.target.files[0];
        if (!f) return;
        var r = new FileReader();
        r.onload = function (ev) { openImageBuffer(f.name, ev.target.result); };
        r.readAsArrayBuffer(f);
        e.target.value = '';
      });
    }

    if (el('expFromDf0')) {
      el('expFromDf0').addEventListener('click', function () {
        var d = app.getMountedFloppyBytes(0);
        if (!d) { setStatus('Aucune disquette montée dans DF0:.', true); return; }
        openImageBuffer(d.name, d.bytes.buffer.slice(0));
      });
    }
    if (el('expFromDf1')) {
      el('expFromDf1').addEventListener('click', function () {
        var d = app.getMountedFloppyBytes(1);
        if (!d) { setStatus('Aucune disquette montée dans DF1:.', true); return; }
        openImageBuffer(d.name, d.bytes.buffer.slice(0));
      });
    }
    if (el('expFromHd0')) {
      el('expFromHd0').addEventListener('click', function () {
        var d = app.getMountedHdfBytes();
        if (!d) { setStatus('Aucun disque dur monté dans HD0:.', true); return; }
        openImageBuffer(d.name, d.bytes.buffer.slice(0));
      });
    }

    if (el('expBtnClose')) {
      el('expBtnClose').addEventListener('click', function () {
        state.fileName = '';
        state.rawBuffer = null;
        state.disk = null;
        state.isHDF = false;
        state.dirStack = [];
        state.modified = false;
        renderExplorer();
        setStatus('Disque fermé.', false);
      });
    }

    if (el('expBtnParent')) {
      el('expBtnParent').addEventListener('click', function () {
        if (state.dirStack.length > 1) {
          state.dirStack.pop();
          renderExplorer();
        }
      });
    }

    if (el('expBtnAddFiles') && el('expAddFilesInput')) {
      el('expBtnAddFiles').addEventListener('click', function () {
        el('expAddFilesInput').click();
      });
      el('expAddFilesInput').addEventListener('change', function (e) {
        if (!state.disk) return;
        var files = Array.prototype.slice.call(e.target.files || []);
        e.target.value = '';
        if (!files.length) return;
        var added = 0;
        var idx = 0;
        function nextFile() {
          if (idx >= files.length) {
            state.modified = state.modified || (added > 0);
            renderExplorer();
            if (added > 0) setStatus(added + ' fichier(s) ajouté(s) dans le dossier courant.', false);
            return;
          }
          var f = files[idx++];
          var r = new FileReader();
          r.onload = function (ev) {
            try {
              state.disk.addFile(currentDirBlock(), f.name, new Uint8Array(ev.target.result));
              added++;
            } catch (err) {
              setStatus('Erreur ajout "' + f.name + '" : ' + err.message, true);
            }
            nextFile();
          };
          r.readAsArrayBuffer(f);
        }
        nextFile();
      });
    }

    if (el('expBtnMkdir')) {
      el('expBtnMkdir').addEventListener('click', function () {
        if (!state.disk) return;
        var name = prompt('Nom du nouveau dossier (30 car. max) :', 'NouveauDossier');
        if (!name || !name.trim()) return;
        try {
          state.disk.addDirectory(currentDirBlock(), name.trim());
          state.modified = true;
          renderExplorer();
          setStatus('Dossier "' + name.trim() + '" créé.', false);
        } catch (err) {
          setStatus('Erreur création dossier : ' + err.message, true);
        }
      });
    }

    if (el('expBtnExport')) {
      el('expBtnExport').addEventListener('click', function () {
        var u8 = getExportUint8();
        if (!u8) return;
        var blob = new Blob([u8], { type: 'application/octet-stream' });
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url;
        a.download = state.fileName || (state.isHDF ? 'disk_mod.hdf' : 'disk_mod.adf');
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
        setStatus('Image "' + a.download + '" exportée (' + formatBytes(u8.length) + ').', false);
      });
    }

    if (el('expBtnMountDf0')) {
      el('expBtnMountDf0').addEventListener('click', function () {
        var u8 = getExportUint8();
        if (!u8 || state.isHDF) return;
        app.mountFloppyBytes(0, state.fileName || 'explorer.adf', u8, true);
        app.switchTab('emulator');
      });
    }

    if (el('expBtnMountHd0')) {
      el('expBtnMountHd0').addEventListener('click', function () {
        var u8 = getExportUint8();
        if (!u8 || !state.isHDF) return;
        app.mountHdfBytes(state.fileName || 'explorer.hdf', u8, true);
        app.switchTab('emulator');
      });
    }

    var dropZone = el('tabDiskExplorer');
    if (dropZone) {
      dropZone.addEventListener('dragover', function (e) { e.preventDefault(); });
      dropZone.addEventListener('drop', function (e) {
        e.preventDefault();
        var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
        if (!f) return;
        var r = new FileReader();
        r.onload = function (ev) { openImageBuffer(f.name, ev.target.result); };
        r.readAsArrayBuffer(f);
      });
    }

    renderExplorer();
  };
})();
