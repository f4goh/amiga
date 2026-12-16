/*
 * Générateur d'image disquette AmigaDOS OFS bootable (.ADF, 901 120 octets)
 * Crée un bootblock DOS\0 valide, le répertoire S/Startup-Sequence et l'exécutable "prog".
 */
'use strict';

var AdfBuilder = (function () {
  var SECTORS = 1760;
  var SECTOR_SIZE = 512;
  var ROOT_SECTOR = 880;
  var BITMAP_SECTOR = 881;
  var OFS_DATA_PER_BLOCK = 488;

  function writeU32(buf, off, val) {
    buf[off] = (val >>> 24) & 0xff;
    buf[off + 1] = (val >>> 16) & 0xff;
    buf[off + 2] = (val >>> 8) & 0xff;
    buf[off + 3] = val & 0xff;
  }

  function readU32(buf, off) {
    return ((buf[off] << 24) | (buf[off + 1] << 16) | (buf[off + 2] << 8) | buf[off + 3]) >>> 0;
  }

  function writeBCPLString(buf, off, str, maxLen) {
    var len = Math.min(str.length, maxLen || 30);
    buf[off] = len;
    for (var i = 0; i < len; i++) {
      buf[off + 1 + i] = str.charCodeAt(i) & 0xff;
    }
  }

  function amigaHash(name) {
    var hash = name.length;
    for (var i = 0; i < name.length; i++) {
      var c = name.charCodeAt(i);
      if (c >= 97 && c <= 122) c -= 32; // toupper
      hash = ((hash * 13 + c) & 0x7ff) >>> 0;
    }
    return hash % 72;
  }

  function blockChecksum(buf, sector) {
    var base = sector * SECTOR_SIZE;
    writeU32(buf, base + 20, 0);
    var sum = 0;
    for (var i = 0; i < 128; i++) {
      sum = (sum + readU32(buf, base + i * 4)) >>> 0;
    }
    var chk = ((~sum) + 1) >>> 0;
    writeU32(buf, base + 20, chk);
  }

  function bitmapChecksum(buf, sector) {
    var base = sector * SECTOR_SIZE;
    writeU32(buf, base, 0);
    var sum = 0;
    for (var i = 1; i < 128; i++) {
      sum = (sum + readU32(buf, base + i * 4)) >>> 0;
    }
    var chk = ((~sum) + 1) >>> 0;
    writeU32(buf, base, chk);
  }

  function bootblockChecksum(buf) {
    writeU32(buf, 4, 0);
    var sum = 0;
    for (var i = 0; i < 256; i++) {
      var v = readU32(buf, i * 4);
      var next = sum + v;
      if (next > 0xffffffff) {
        next = (next - 0x100000000) + 1;
      }
      sum = next >>> 0;
    }
    var chk = (~sum) >>> 0;
    writeU32(buf, 4, chk);
  }

  function markSectorUsed(buf, sector) {
    if (sector < 2 || sector >= SECTORS) return;
    var bitIdx = sector - 2;
    var wordIdx = bitIdx >>> 5;
    var bit = bitIdx & 31;
    var off = BITMAP_SECTOR * SECTOR_SIZE + 4 + wordIdx * 4;
    var val = readU32(buf, off);
    val = (val & ~(1 << bit)) >>> 0;
    writeU32(buf, off, val);
  }

  function buildBootableAdf(exeBytes, volumeName, progName) {
    var adf = new Uint8Array(SECTORS * SECTOR_SIZE);
    var vol = volumeName || 'ASM_DISK';
    var exeName = progName || 'prog';

    // 1. Bootblock DOS\0 (secteurs 0-1)
    adf[0] = 0x44; adf[1] = 0x4f; adf[2] = 0x53; adf[3] = 0x00; // "DOS\0"
    writeU32(adf, 8, ROOT_SECTOR);
    var bootCode = [
      0x43, 0xfa, 0x00, 0x18, // lea dosname(pc),a1
      0x4e, 0xae, 0xff, 0xa0, // jsr -96(a6) FindResident
      0x4a, 0x80,             // tst.l d0
      0x67, 0x0a,             // beq.s err
      0x20, 0x40,             // move.l d0,a0
      0x20, 0x68, 0x00, 0x16, // move.l 22(a0),a0 (rt_Init)
      0x70, 0x00,             // moveq #0,d0
      0x4e, 0x75,             // rts
      0x70, 0xff,             // moveq #-1,d0
      0x4e, 0x75,             // rts
      // "dos.library\0"
      0x64, 0x6f, 0x73, 0x2e, 0x6c, 0x69, 0x62, 0x72, 0x61, 0x72, 0x79, 0x00
    ];
    for (var b = 0; b < bootCode.length; b++) {
      adf[12 + b] = bootCode[b];
    }
    bootblockChecksum(adf);

    // 2. Initialiser Bitmap (tous les secteurs libres = 1)
    var bmBase = BITMAP_SECTOR * SECTOR_SIZE;
    for (var w = 1; w <= 55; w++) {
      writeU32(adf, bmBase + w * 4, 0xffffffff);
    }
    markSectorUsed(adf, ROOT_SECTOR);
    markSectorUsed(adf, BITMAP_SECTOR);

    // Allocateur séquentiel simple à partir du secteur 882 (puis wrap vers 2..879)
    var nextFree = 882;
    function allocSector() {
      var s = nextFree;
      if (nextFree === SECTORS - 1) nextFree = 2;
      else nextFree++;
      markSectorUsed(adf, s);
      return s;
    }

    // 3. Root Block (secteur 880)
    var rb = ROOT_SECTOR * SECTOR_SIZE;
    writeU32(adf, rb + 0, 2);           // T_HEADER
    writeU32(adf, rb + 12, 72);         // ht_size
    writeU32(adf, rb + 312, 0xffffffff);// bm_flag = valid
    writeU32(adf, rb + 316, BITMAP_SECTOR);
    writeBCPLString(adf, rb + 432, vol, 30);
    writeU32(adf, rb + 508, 1);         // ST_ROOT

    function addEntryToDir(dirSector, entryName, entrySector) {
      var h = amigaHash(entryName);
      var slotOff = dirSector * SECTOR_SIZE + 24 + h * 4;
      var existing = readU32(adf, slotOff);
      if (existing === 0) {
        writeU32(adf, slotOff, entrySector);
      } else {
        // Chaînage hash_chain (+496)
        var cur = existing;
        while (true) {
          var next = readU32(adf, cur * SECTOR_SIZE + 496);
          if (next === 0) {
            writeU32(adf, cur * SECTOR_SIZE + 496, entrySector);
            blockChecksum(adf, cur);
            break;
          }
          cur = next;
        }
      }
    }

    function createFile(parentSector, fileName, dataBytes) {
      var hdrSec = allocSector();
      var hb = hdrSec * SECTOR_SIZE;
      var numBlocks = Math.max(1, Math.ceil(dataBytes.length / OFS_DATA_PER_BLOCK));
      var dataSectors = [];
      for (var i = 0; i < numBlocks; i++) {
        dataSectors.push(allocSector());
      }

      writeU32(adf, hb + 0, 2); // T_HEADER
      writeU32(adf, hb + 4, hdrSec);
      writeU32(adf, hb + 8, numBlocks);
      writeU32(adf, hb + 16, dataSectors[0]); // first_data
      writeU32(adf, hb + 324, dataBytes.length); // byte_size
      writeBCPLString(adf, hb + 432, fileName, 30);
      writeU32(adf, hb + 472, parentSector);
      writeU32(adf, hb + 508, 0xfffffffd); // ST_FILE (-3)

      // Liste des pointeurs de blocs dans le header (max 72 blocs directs : +308 descendant vers +24)
      var directCount = Math.min(numBlocks, 72);
      for (var d = 0; d < directCount; d++) {
        writeU32(adf, hb + 308 - d * 4, dataSectors[d]);
      }

      // Blocs d'extension si fichier > 72 * 488 octets (~35 Ko)
      var curHdr = hdrSec;
      var idx = 72;
      while (idx < numBlocks) {
        var extSec = allocSector();
        var eb = extSec * SECTOR_SIZE;
        writeU32(adf, curHdr * SECTOR_SIZE + 500, extSec); // extension
        blockChecksum(adf, curHdr);

        var chunk = Math.min(numBlocks - idx, 72);
        writeU32(adf, eb + 0, 16); // T_LIST
        writeU32(adf, eb + 4, hdrSec);
        writeU32(adf, eb + 8, chunk);
        writeU32(adf, eb + 472, hdrSec);
        writeU32(adf, eb + 508, 0xfffffffd);
        for (var k = 0; k < chunk; k++) {
          writeU32(adf, eb + 308 - k * 4, dataSectors[idx + k]);
        }
        curHdr = extSec;
        idx += chunk;
      }
      blockChecksum(adf, curHdr);

      // Écrire les blocs de données OFS
      for (var s = 0; s < numBlocks; s++) {
        var ds = dataSectors[s];
        var db = ds * SECTOR_SIZE;
        var start = s * OFS_DATA_PER_BLOCK;
        var len = Math.min(OFS_DATA_PER_BLOCK, dataBytes.length - start);
        writeU32(adf, db + 0, 8); // T_DATA
        writeU32(adf, db + 4, hdrSec);
        writeU32(adf, db + 8, s + 1); // seq_num (1-based)
        writeU32(adf, db + 12, len);
        writeU32(adf, db + 16, s + 1 < numBlocks ? dataSectors[s + 1] : 0);
        for (var p = 0; p < len; p++) {
          adf[db + 24 + p] = dataBytes[start + p];
        }
        blockChecksum(adf, ds);
      }

      addEntryToDir(parentSector, fileName, hdrSec);
      blockChecksum(adf, hdrSec);
      return hdrSec;
    }

    // 4. Répertoire S/ (secteur 882+)
    var sDirSec = allocSector();
    var sb = sDirSec * SECTOR_SIZE;
    writeU32(adf, sb + 0, 2); // T_HEADER
    writeU32(adf, sb + 4, sDirSec);
    writeBCPLString(adf, sb + 432, 'S', 30);
    writeU32(adf, sb + 472, ROOT_SECTOR);
    writeU32(adf, sb + 508, 2); // ST_USERDIR
    addEntryToDir(ROOT_SECTOR, 'S', sDirSec);

    // 5. Fichier S/Startup-Sequence
    var startupCmd = exeName + '\n';
    var startupBytes = new Uint8Array(startupCmd.length);
    for (var i = 0; i < startupCmd.length; i++) {
      startupBytes[i] = startupCmd.charCodeAt(i) & 0xff;
    }
    createFile(sDirSec, 'Startup-Sequence', startupBytes);
    blockChecksum(adf, sDirSec);

    // 6. Exécutable principal à la racine
    createFile(ROOT_SECTOR, exeName, exeBytes);

    // 7. Checksums finaux Root & Bitmap
    blockChecksum(adf, ROOT_SECTOR);
    bitmapChecksum(adf, BITMAP_SECTOR);

    return adf;
  }

  return {
    buildBootableAdf: buildBootableAdf
  };
})();
