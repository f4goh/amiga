/*
 * Débogueur pas-à-pas Motorola 68000 / 68010 / 68020 + Inspecteur Matériel Ami9000
 * Désassembleur 68k complet (sans "...") corrélé au code source,
 * points d'arrêt avant/pendant exécution, Trace Into (F7), Trace Over (F8), Continuer (F9),
 * et inspecteur Copperlist / Palette / Bitplanes / DMA inspiré d'Engine9000 (ami9000).
 */
'use strict';

function AmigaAsmDebugger(app) {
  var prevRegs = { d: [], a: [], pc: 0, sr: 0 };
  var breakpoints = {};     // addr (number) -> true
  var tempBreakpoint = null; // point d'arrêt temporaire pour Trace Over (F8)
  var lineBreakpoints = {}; // 1-based line -> true
  var progBaseAddr = null;
  var sourceMap = [];
  var sourceLines = [];
  var symByOffset = {};     // offset (sec 0) -> [name, ...]
  var codeSignature = null;
  var memViewAddr = 0xdff000;

  var CUSTOM_REG_NAMES = {
    0x080:'COP1LCH',0x082:'COP1LCL',0x084:'COP2LCH',0x086:'COP2LCL',
    0x088:'COPJMP1',0x08a:'COPJMP2',0x08e:'DIWSTRT',0x090:'DIWSTOP',
    0x092:'DDFSTRT',0x094:'DDFSTOP',0x096:'DMACON',0x098:'CLXCON',
    0x09a:'INTENA',0x09c:'INTREQ',0x09e:'ADKCON',
    0x0e0:'BPL1PTH',0x0e2:'BPL1PTL',0x0e4:'BPL2PTH',0x0e6:'BPL2PTL',
    0x0e8:'BPL3PTH',0x0ea:'BPL3PTL',0x0ec:'BPL4PTH',0x0ee:'BPL4PTL',
    0x0f0:'BPL5PTH',0x0f2:'BPL5PTL',0x0f4:'BPL6PTH',0x0f6:'BPL6PTL',
    0x100:'BPLCON0',0x102:'BPLCON1',0x104:'BPLCON2',0x106:'BPLCON3',0x108:'BPL1MOD',0x10a:'BPL2MOD',
    0x120:'SPR0PTH',0x122:'SPR0PTL',0x124:'SPR1PTH',0x126:'SPR1PTL',
    0x128:'SPR2PTH',0x12a:'SPR2PTL',0x12c:'SPR3PTH',0x12e:'SPR3PTL',
    0x130:'SPR4PTH',0x132:'SPR4PTL',0x134:'SPR5PTH',0x136:'SPR5PTL',
    0x138:'SPR6PTH',0x13a:'SPR6PTL',0x13c:'SPR7PTH',0x13e:'SPR7PTL',
    0x1fc:'FMODE'
  };
  for (var cr = 0; cr < 32; cr++) CUSTOM_REG_NAMES[0x180 + cr * 2] = 'COLOR' + (cr < 10 ? '0' : '') + cr;

  function el(id) { return document.getElementById(id); }
  function hex32(v) { return '$' + (v >>> 0).toString(16).toUpperCase().padStart(8, '0'); }
  function hex16(v) { return '$' + (v & 0xffff).toString(16).toUpperCase().padStart(4, '0'); }
  function hex8(v) { return (v & 0xff).toString(16).toUpperCase().padStart(2, '0'); }
  function s16(v) { v &= 0xffff; return (v & 0x8000) ? (v - 65536) : v; }
  function s8(v) { v &= 0xff; return (v & 0x80) ? (v - 256) : v; }
  function fmtSignedHex(n) { return (n < 0 ? '-$' + (-n).toString(16).toUpperCase() : '$' + n.toString(16).toUpperCase()); }

  function getSR() {
    if (typeof SAER_CPU_regs === 'undefined' || !SAER_CPU_regs) return 0;
    var r = SAER_CPU_regs;
    return ((r.t1 ? 1 : 0) << 15) | ((r.t0 ? 1 : 0) << 14) | ((r.s ? 1 : 0) << 13) |
           ((r.m ? 1 : 0) << 12) | ((r.intmask & 7) << 8) |
           ((r.x ? 1 : 0) << 4) | ((r.n ? 1 : 0) << 3) | ((r.z ? 1 : 0) << 2) |
           ((r.v ? 1 : 0) << 1) | (r.c ? 1 : 0);
  }

  function memGet8(addr) {
    if (typeof SAER_Memory_get8 === 'function') {
      try { return SAER_Memory_get8(addr >>> 0) & 0xff; } catch (e) {}
    }
    return 0;
  }

  function memGet16(addr) {
    if (typeof SAER_Memory_get16 === 'function') {
      try { return SAER_Memory_get16(addr >>> 0) & 0xffff; } catch (e) {}
    }
    return 0;
  }

  function memGet32(addr) {
    return ((memGet16(addr) << 16) | memGet16(addr + 2)) >>> 0;
  }

  function symForAddr(addr) {
    if (progBaseAddr === null) return '';
    var rel = (addr >>> 0) - progBaseAddr;
    if (rel >= 0 && symByOffset[rel] && symByOffset[rel].length) {
      return symByOffset[rel][0];
    }
    return '';
  }

  // Décodeur complet des modes d'adressage 68000
  function decodeEA(mode, reg, szBytes, extAddr) {
    var len = 0;
    var text = '';
    if (mode === 0) text = 'D' + reg;
    else if (mode === 1) text = 'A' + reg;
    else if (mode === 2) text = '(A' + reg + ')';
    else if (mode === 3) text = '(A' + reg + ')+';
    else if (mode === 4) text = '-(A' + reg + ')';
    else if (mode === 5) {
      var d16 = s16(memGet16(extAddr));
      len = 2;
      text = fmtSignedHex(d16) + '(A' + reg + ')';
    } else if (mode === 6) {
      var ext = memGet16(extAddr);
      len = 2;
      var xn = ((ext & 0x8000) ? 'A' : 'D') + ((ext >> 12) & 7) + ((ext & 0x0800) ? '.L' : '.W');
      text = fmtSignedHex(s8(ext & 0xff)) + '(A' + reg + ',' + xn + ')';
    } else if (mode === 7) {
      if (reg === 0) {
        var w = s16(memGet16(extAddr));
        len = 2;
        text = '$' + ((w >>> 0) & 0xffff).toString(16).toUpperCase().padStart(4, '0') + '.W';
      } else if (reg === 1) {
        var l = memGet32(extAddr);
        len = 4;
        var sym = symForAddr(l);
        text = sym ? (sym + ' (' + hex32(l) + ')') : hex32(l);
      } else if (reg === 2) {
        var pcd = s16(memGet16(extAddr));
        var tgt = (extAddr + pcd) >>> 0;
        len = 2;
        var psym = symForAddr(tgt);
        text = (psym || hex32(tgt)) + '(PC)';
      } else if (reg === 3) {
        var pext = memGet16(extAddr);
        len = 2;
        var pxn = ((pext & 0x8000) ? 'A' : 'D') + ((pext >> 12) & 7) + ((pext & 0x0800) ? '.L' : '.W');
        var ptgt = (extAddr + s8(pext & 0xff)) >>> 0;
        text = hex32(ptgt) + '(PC,' + pxn + ')';
      } else if (reg === 4) {
        if (szBytes === 1) { len = 2; text = '#$' + (memGet16(extAddr) & 0xff).toString(16).toUpperCase().padStart(2, '0'); }
        else if (szBytes === 4) { len = 4; text = '#' + hex32(memGet32(extAddr)); }
        else { len = 2; text = '#' + hex16(memGet16(extAddr)); }
      } else {
        text = '?EA(' + mode + ',' + reg + ')';
      }
    }
    return { text: text, len: len };
  }

  function formatMovemList(mask, predec) {
    var regs = [];
    for (var i = 0; i < 16; i++) {
      var bit = predec ? (15 - i) : i;
      if (mask & (1 << bit)) regs.push((i < 8 ? 'D' : 'A') + (i & 7));
    }
    return regs.length ? regs.join('/') : '#0';
  }

  // Désassembleur 68000 complet (sans "...")
  function disasmOne(addr) {
    addr = addr >>> 0;
    var op = memGet16(addr);
    var len = 2;
    var text = '';
    var ccNames = ['T','F','HI','LS','CC','CS','NE','EQ','VC','VS','PL','MI','GE','LT','GT','LE'];
    var bccNames = ['BRA','BSR','BHI','BLS','BCC','BCS','BNE','BEQ','BVC','BVS','BPL','BMI','BGE','BLT','BGT','BLE'];
    var szNames = ['.B', '.W', '.L'];
    var szBytesArr = [1, 2, 4];
    var top4 = (op >> 12) & 15;
    var eaMode = (op >> 3) & 7;
    var eaReg = op & 7;

    if (op === 0x4e71) text = 'NOP';
    else if (op === 0x4e75) text = 'RTS';
    else if (op === 0x4e73) text = 'RTE';
    else if (op === 0x4e77) text = 'RTR';
    else if (op === 0x4e70) text = 'RESET';
    else if (op === 0x4e76) text = 'TRAPV';
    else if (op === 0x4afc) text = 'ILLEGAL';
    else if (op === 0x4e72) { text = 'STOP #' + hex16(memGet16(addr + 2)); len = 4; }
    else if ((op & 0xfff0) === 0x4e40) text = 'TRAP #' + (op & 15);
    else if ((op & 0xfff8) === 0x4e50) { text = 'LINK A' + eaReg + ',#' + s16(memGet16(addr + 2)); len = 4; }
    else if ((op & 0xfff8) === 0x4e58) text = 'UNLK A' + eaReg;
    else if ((op & 0xfff8) === 0x4e60) text = 'MOVE.L A' + eaReg + ',USP';
    else if ((op & 0xfff8) === 0x4e68) text = 'MOVE.L USP,A' + eaReg;
    else if ((op & 0xfff8) === 0x4840) text = 'SWAP D' + eaReg;
    else if ((op & 0xfff8) === 0x4880) text = 'EXT.W D' + eaReg;
    else if ((op & 0xfff8) === 0x48c0) text = 'EXT.L D' + eaReg;
    else if ((op & 0xf100) === 0x7000) {
      text = 'MOVEQ #' + s8(op & 0xff) + ',D' + ((op >> 9) & 7);
    } else if (top4 === 6) {
      var cc = (op >> 8) & 15;
      var disp = s8(op & 0xff);
      var suf = '.S';
      if (disp === 0) { disp = s16(memGet16(addr + 2)); len = 4; suf = ''; }
      var btgt = (addr + 2 + disp) >>> 0;
      var bsym = symForAddr(btgt);
      text = bccNames[cc] + suf + ' ' + (bsym ? (bsym + ' (' + hex32(btgt) + ')') : hex32(btgt));
    } else if (top4 === 1 || top4 === 2 || top4 === 3) {
      var mSz = (top4 === 1) ? 1 : ((top4 === 3) ? 2 : 4);
      var mSuf = (top4 === 1) ? '.B' : ((top4 === 3) ? '.W' : '.L');
      var dstMode = (op >> 6) & 7;
      var dstReg = (op >> 9) & 7;
      var src = decodeEA(eaMode, eaReg, mSz, addr + 2);
      var dst = decodeEA(dstMode, dstReg, mSz, addr + 2 + src.len);
      len = 2 + src.len + dst.len;
      text = (dstMode === 1 ? 'MOVEA' : 'MOVE') + mSuf + ' ' + src.text + ',' + dst.text;
    } else if ((op & 0xf1c0) === 0x41c0) {
      var leaEa = decodeEA(eaMode, eaReg, 4, addr + 2);
      len = 2 + leaEa.len;
      text = 'LEA ' + leaEa.text + ',A' + ((op >> 9) & 7);
    } else if ((op & 0xffc0) === 0x4840) {
      var peaEa = decodeEA(eaMode, eaReg, 4, addr + 2);
      len = 2 + peaEa.len;
      text = 'PEA ' + peaEa.text;
    } else if ((op & 0xffc0) === 0x4e80 || (op & 0xffc0) === 0x4ec0) {
      var jEa = decodeEA(eaMode, eaReg, 4, addr + 2);
      len = 2 + jEa.len;
      text = ((op & 0xffc0) === 0x4e80 ? 'JSR ' : 'JMP ') + jEa.text;
    } else if ((op & 0xfb80) === 0x4880 && eaMode >= 2) {
      var dirMem = (op >> 10) & 1;
      var mvmSz = (op & 0x0040) ? '.L' : '.W';
      var mask = memGet16(addr + 2);
      var mvmEa = decodeEA(eaMode, eaReg, 4, addr + 4);
      len = 4 + mvmEa.len;
      var rList = formatMovemList(mask, eaMode === 4 && dirMem === 0);
      text = 'MOVEM' + mvmSz + ' ' + (dirMem ? (mvmEa.text + ',' + rList) : (rList + ',' + mvmEa.text));
    } else if (top4 === 4) {
      var fSz = (op >> 6) & 3;
      if ((op & 0xffc0) === 0x40c0) { var e0 = decodeEA(eaMode, eaReg, 2, addr + 2); len = 2 + e0.len; text = 'MOVE.W SR,' + e0.text; }
      else if ((op & 0xffc0) === 0x44c0) { var e1 = decodeEA(eaMode, eaReg, 2, addr + 2); len = 2 + e1.len; text = 'MOVE.W ' + e1.text + ',CCR'; }
      else if ((op & 0xffc0) === 0x46c0) { var e2 = decodeEA(eaMode, eaReg, 2, addr + 2); len = 2 + e2.len; text = 'MOVE.W ' + e2.text + ',SR'; }
      else if (fSz <= 2 && ((op >> 8) & 0x0f) === 0) { var ec = decodeEA(eaMode, eaReg, szBytesArr[fSz], addr + 2); len = 2 + ec.len; text = 'NEGX' + szNames[fSz] + ' ' + ec.text; }
      else if (fSz <= 2 && ((op >> 8) & 0x0f) === 2) { var ecl = decodeEA(eaMode, eaReg, szBytesArr[fSz], addr + 2); len = 2 + ecl.len; text = 'CLR' + szNames[fSz] + ' ' + ecl.text; }
      else if (fSz <= 2 && ((op >> 8) & 0x0f) === 4) { var en = decodeEA(eaMode, eaReg, szBytesArr[fSz], addr + 2); len = 2 + en.len; text = 'NEG' + szNames[fSz] + ' ' + en.text; }
      else if (fSz <= 2 && ((op >> 8) & 0x0f) === 6) { var eno = decodeEA(eaMode, eaReg, szBytesArr[fSz], addr + 2); len = 2 + eno.len; text = 'NOT' + szNames[fSz] + ' ' + eno.text; }
      else if (fSz <= 2 && ((op >> 8) & 0x0f) === 10) { var ets = decodeEA(eaMode, eaReg, szBytesArr[fSz], addr + 2); len = 2 + ets.len; text = 'TST' + szNames[fSz] + ' ' + ets.text; }
      else if ((op & 0xffc0) === 0x4ac0) { var eta = decodeEA(eaMode, eaReg, 1, addr + 2); len = 2 + eta.len; text = 'TAS.B ' + eta.text; }
      else text = 'DC.W ' + hex16(op);
    } else if (top4 === 5) {
      if ((op & 0xf0f8) === 0x50c8) {
        var ddisp = s16(memGet16(addr + 2));
        var dtgt = (addr + 2 + ddisp) >>> 0;
        len = 4;
        var dcc = (op >> 8) & 15;
        text = (dcc === 1 ? 'DBRA' : ('DB' + ccNames[dcc])) + ' D' + eaReg + ',' + (symForAddr(dtgt) || hex32(dtgt));
      } else if ((op & 0xc0) === 0xc0) {
        var sea = decodeEA(eaMode, eaReg, 1, addr + 2);
        len = 2 + sea.len;
        text = 'S' + ccNames[(op >> 8) & 15] + ' ' + sea.text;
      } else {
        var qSz = (op >> 6) & 3;
        var qData = (op >> 9) & 7; if (qData === 0) qData = 8;
        var qEa = decodeEA(eaMode, eaReg, szBytesArr[qSz], addr + 2);
        len = 2 + qEa.len;
        text = ((op & 0x0100) ? 'SUBQ' : 'ADDQ') + szNames[qSz] + ' #' + qData + ',' + qEa.text;
      }
    } else if (top4 === 0) {
      if (op === 0x003c || op === 0x023c || op === 0x0a3c) {
        var crOp = (op >> 9) & 7;
        text = (crOp === 0 ? 'ORI' : (crOp === 1 ? 'ANDI' : 'EORI')) + '.B #$' + (memGet16(addr + 2) & 0xff).toString(16).toUpperCase().padStart(2, '0') + ',CCR';
        len = 4;
      } else if (op === 0x007c || op === 0x027c || op === 0x0a7c) {
        var srOp = (op >> 9) & 7;
        text = (srOp === 0 ? 'ORI' : (srOp === 1 ? 'ANDI' : 'EORI')) + '.W #' + hex16(memGet16(addr + 2)) + ',SR';
        len = 4;
      } else if ((op & 0xf100) === 0x0100 && eaMode !== 1) {
        var bNames = ['BTST', 'BCHG', 'BCLR', 'BSET'];
        var bOp = (op >> 6) & 3;
        var bEa = decodeEA(eaMode, eaReg, 1, addr + 2);
        len = 2 + bEa.len;
        text = bNames[bOp] + ' D' + ((op >> 9) & 7) + ',' + bEa.text;
      } else if ((op & 0xff00) === 0x0800) {
        var sbNames = ['BTST', 'BCHG', 'BCLR', 'BSET'];
        var sbOp = (op >> 6) & 3;
        var bitNum = memGet16(addr + 2) & 0xff;
        var sbEa = decodeEA(eaMode, eaReg, 1, addr + 4);
        len = 4 + sbEa.len;
        text = sbNames[sbOp] + ' #' + bitNum + ',' + sbEa.text;
      } else {
        var immMap = { 0:'ORI', 1:'ANDI', 2:'SUBI', 3:'ADDI', 5:'EORI', 6:'CMPI' };
        var iWhich = (op >> 9) & 7;
        var iSz = (op >> 6) & 3;
        if (immMap[iWhich] && iSz <= 2) {
          var immVal = (iSz === 2) ? hex32(memGet32(addr + 2)) : ((iSz === 1) ? hex16(memGet16(addr + 2)) : ('#$' + (memGet16(addr + 2) & 0xff).toString(16).toUpperCase().padStart(2, '0')));
          var immLen = (iSz === 2) ? 4 : 2;
          var iEa = decodeEA(eaMode, eaReg, szBytesArr[iSz], addr + 2 + immLen);
          len = 2 + immLen + iEa.len;
          text = immMap[iWhich] + szNames[iSz] + ' #' + immVal.replace(/^#/, '') + ',' + iEa.text;
        } else {
          text = 'DC.W ' + hex16(op);
        }
      }
    } else if (top4 === 9 || top4 === 11 || top4 === 13 || top4 === 8 || top4 === 12) {
      var opmode = (op >> 6) & 7;
      var regN = (op >> 9) & 7;
      if (top4 === 12 && (op & 0xf1f8) === 0xc140) text = 'EXG D' + regN + ',D' + eaReg;
      else if (top4 === 12 && (op & 0xf1f8) === 0xc148) text = 'EXG A' + regN + ',A' + eaReg;
      else if (top4 === 12 && (op & 0xf1f8) === 0xc188) text = 'EXG D' + regN + ',A' + eaReg;
      else if ((top4 === 8 || top4 === 12) && (opmode === 3 || opmode === 7)) {
        var mName = (top4 === 8) ? (opmode === 3 ? 'DIVU.W' : 'DIVS.W') : (opmode === 3 ? 'MULU.W' : 'MULS.W');
        var mEa = decodeEA(eaMode, eaReg, 2, addr + 2);
        len = 2 + mEa.len;
        text = mName + ' ' + mEa.text + ',D' + regN;
      } else if ((top4 === 9 || top4 === 11 || top4 === 13) && (opmode === 3 || opmode === 7)) {
        var aName = (top4 === 9 ? 'SUBA' : (top4 === 11 ? 'CMPA' : 'ADDA')) + (opmode === 3 ? '.W' : '.L');
        var aEa = decodeEA(eaMode, eaReg, opmode === 3 ? 2 : 4, addr + 2);
        len = 2 + aEa.len;
        text = aName + ' ' + aEa.text + ',A' + regN;
      } else if ((opmode & 3) <= 2) {
        var aluNames = { 8:'OR', 9:'SUB', 11:(opmode >= 4 ? 'EOR' : 'CMP'), 12:'AND', 13:'ADD' };
        var aSz = opmode & 3;
        var aluEa = decodeEA(eaMode, eaReg, szBytesArr[aSz], addr + 2);
        len = 2 + aluEa.len;
        if (opmode < 4) text = aluNames[top4] + szNames[aSz] + ' ' + aluEa.text + ',D' + regN;
        else text = aluNames[top4] + szNames[aSz] + ' D' + regN + ',' + aluEa.text;
      } else {
        text = 'DC.W ' + hex16(op);
      }
    } else if (top4 === 14) {
      var shNames = ['AS', 'LS', 'ROX', 'RO'];
      var shDir = (op & 0x0100) ? 'L' : 'R';
      var shSz = (op >> 6) & 3;
      if (shSz === 3) {
        var mShEa = decodeEA(eaMode, eaReg, 2, addr + 2);
        len = 2 + mShEa.len;
        text = shNames[(op >> 9) & 3] + shDir + '.W ' + mShEa.text;
      } else {
        var cntReg = (op >> 9) & 7;
        var shSrc = (op & 0x0020) ? ('D' + cntReg) : ('#' + (cntReg === 0 ? 8 : cntReg));
        text = shNames[(op >> 3) & 3] + shDir + szNames[shSz] + ' ' + shSrc + ',D' + eaReg;
      }
    } else {
      text = 'DC.W ' + hex16(op);
    }

    return { addr: addr, len: len, opcode: op, text: text };
  }

  function hasAnyLineBp() {
    for (var k in lineBreakpoints) { if (lineBreakpoints[k]) return true; }
    for (var b in breakpoints) { if (breakpoints[b]) return true; }
    return false;
  }

  function resolveBreakpoints() {
    // Conserver les breakpoints posés directement sur adresse si hors sourceMap
    var nextBp = {};
    for (var b in breakpoints) {
      if (breakpoints[b]) nextBp[b] = true;
    }
    if (progBaseAddr !== null && sourceMap.length) {
      // Recalculer tous les breakpoints de lignes source
      for (var l in lineBreakpoints) {
        var lineNum = parseInt(l, 10);
        for (var i = 0; i < sourceMap.length; i++) {
          if (sourceMap[i].line === lineNum) {
            var targetAddr = (progBaseAddr + sourceMap[i].offset) >>> 0;
            if (lineBreakpoints[l]) nextBp[targetAddr] = true;
            else delete nextBp[targetAddr];
            break;
          }
        }
      }
    }
    breakpoints = nextBp;
  }

  function scanProgramInRam() {
    if (!codeSignature || codeSignature.length < 6) return null;
    if (typeof SAER === 'undefined' || !SAER.memory) return null;
    var b0 = codeSignature[0], b1 = codeSignature[1], b2 = codeSignature[2], b3 = codeSignature[3];
    for (var addr = 0x400; addr < 0x7ff00; addr += 2) {
      if (memGet8(addr) === b0 && memGet8(addr + 1) === b1 && memGet8(addr + 2) === b2 && memGet8(addr + 3) === b3) {
        var match = true;
        for (var k = 4; k < codeSignature.length; k++) {
          if (memGet8(addr + k) !== codeSignature[k]) { match = false; break; }
        }
        if (match) {
          progBaseAddr = addr >>> 0;
          resolveBreakpoints();
          return progBaseAddr;
        }
      }
    }
    return null;
  }

  function findSourceInfoForAddr(addr) {
    if (progBaseAddr === null || !sourceMap.length) return null;
    var rel = (addr >>> 0) - progBaseAddr;
    if (rel < 0) return null;
    for (var s = 0; s < sourceMap.length; s++) {
      if (rel >= sourceMap[s].offset && rel < sourceMap[s].offset + Math.max(2, sourceMap[s].size)) {
        return {
          line: sourceMap[s].line,
          labels: symByOffset[sourceMap[s].offset] || [],
          text: (sourceLines[sourceMap[s].line - 1] || '').trim()
        };
      }
    }
    return null;
  }

  function updateUI() {
    if (typeof SAER_CPU_regs === 'undefined' || !SAER_CPU_regs || typeof SAER_CPU_getPC !== 'function') return;
    var r = SAER_CPU_regs;
    var pc = SAER_CPU_getPC() >>> 0;
    var sr = getSR();

    var grid = el('dbgRegsGrid');
    if (grid) {
      var html = '';
      for (var i = 0; i < 8; i++) {
        var dv = r.d[i] >>> 0;
        var dChg = prevRegs.d[i] !== dv;
        html += '<div class="reg-cell' + (dChg ? ' changed' : '') + '"><span>D' + i + '</span><b>' + hex32(dv) + '</b></div>';
        prevRegs.d[i] = dv;
      }
      for (var j = 0; j < 8; j++) {
        var av = r.a[j] >>> 0;
        var aChg = prevRegs.a[j] !== av;
        html += '<div class="reg-cell' + (aChg ? ' changed' : '') + '"><span>A' + j + '</span><b>' + hex32(av) + '</b></div>';
        prevRegs.a[j] = av;
      }
      html += '<div class="reg-cell' + (prevRegs.pc !== pc ? ' changed' : '') + '"><span>PC</span><b>' + hex32(pc) + '</b></div>';
      html += '<div class="reg-cell' + (prevRegs.sr !== sr ? ' changed' : '') + '"><span>SR</span><b>' + hex16(sr) + '</b></div>';
      prevRegs.pc = pc;
      prevRegs.sr = sr;
      grid.innerHTML = html;
    }

    var flagsEl = el('dbgFlags');
    if (flagsEl) {
      flagsEl.textContent =
        'T:' + (r.t1 ? 1 : 0) + ' S:' + (r.s ? 1 : 0) + ' I:' + (r.intmask & 7) +
        '  X:' + (r.x ? 1 : 0) + ' N:' + (r.n ? 1 : 0) + ' Z:' + (r.z ? 1 : 0) +
        ' V:' + (r.v ? 1 : 0) + ' C:' + (r.c ? 1 : 0);
    }

    // Désassembleur corrélé au code source (cliquable pour poser un point d'arrêt)
    var disEl = el('dbgDisasm');
    if (disEl) {
      var rowsHtml = '';
      var cur = pc;
      for (var n = 0; n < 12; n++) {
        var ins = disasmOne(cur);
        var isCur = (n === 0);
        var isBp = !!breakpoints[cur];
        var mark = isCur ? '▶' : (isBp ? '●' : ' ');
        var srcInfo = findSourceInfoForAddr(cur);
        var srcTag = srcInfo ? (' <span class="dis-src">[L' + srcInfo.line + (srcInfo.labels.length ? ' ' + srcInfo.labels[0] : '') + '] ' + escHtml(srcInfo.text.slice(0, 32)) + '</span>') : '';
        rowsHtml += '<div class="dis-row' + (isCur ? ' dis-cur' : '') + (isBp ? ' dis-bp' : '') + '" data-addr="' + cur + '">' +
          '<span class="dis-mark">' + mark + '</span> ' +
          '<span class="dis-addr">' + hex32(ins.addr) + '</span> ' +
          '<span class="dis-op">' + hex16(ins.opcode) + '</span> ' +
          '<span class="dis-mnem">' + escHtml(ins.text) + '</span>' +
          srcTag + '</div>';
        cur = (cur + ins.len) >>> 0;
      }
      disEl.innerHTML = rowsHtml;
    }

    // Surligner la ligne source si PC correspond au programme assemblé
    if (progBaseAddr !== null && sourceMap.length > 0) {
      var rel = (pc - progBaseAddr) >>> 0;
      var activeLine = null;
      for (var s = 0; s < sourceMap.length; s++) {
        if (rel >= sourceMap[s].offset && rel < sourceMap[s].offset + Math.max(2, sourceMap[s].size)) {
          activeLine = sourceMap[s].line;
          break;
        }
      }
      app.setActiveDebugLine(activeLine);
    }

    updateMemDump();
    updateHardwareUI();
  }

  function escHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function updateMemDump() {
    var memEl = el('dbgMemDump');
    if (!memEl) return;
    var base = memViewAddr >>> 0;
    var lines = [];
    for (var row = 0; row < 6; row++) {
      var a = (base + row * 16) >>> 0;
      var hexPart = '';
      var ascPart = '';
      for (var c = 0; c < 16; c++) {
        var b = memGet8(a + c);
        hexPart += hex8(b) + ' ';
        ascPart += (b >= 32 && b < 127) ? String.fromCharCode(b) : '.';
      }
      lines.push(hex32(a) + ': ' + hexPart + ' ' + ascPart);
    }
    memEl.textContent = lines.join('\n');
  }

  // Inspecteur Matériel Ami9000 (Palette, Copperlist, DMA, Bitplanes, Raster)
  function updateHardwareUI() {
    var palEl = el('amiPaletteGrid');
    var bplEl = el('amiBitplaneInfo');
    if (typeof SAER !== 'undefined' && SAER.playfield && SAER.playfield.getDebugInfo) {
      var pf = SAER.playfield.getDebugInfo();
      if (palEl && pf.colors) {
        var pHtml = '';
        for (var c = 0; c < 32; c++) {
          var v = pf.colors[c] & 0xfff;
          var r4 = (v >> 8) & 15, g4 = (v >> 4) & 15, b4 = v & 15;
          var css = 'rgb(' + (r4 * 17) + ',' + (g4 * 17) + ',' + (b4 * 17) + ')';
          pHtml += '<div class="pal-swatch" title="COLOR' + (c < 10 ? '0' : '') + c + ' = $' + v.toString(16).toUpperCase().padStart(3, '0') + '" style="background:' + css + '"><span>' + c + '</span></div>';
        }
        palEl.innerHTML = pHtml;
      }
      if (bplEl) {
        var bLines = 'BPLCON0: ' + hex16(pf.bplcon0) + ' (' + pf.planes + ' plans' + (pf.res ? ', HiRes' : ', LoRes') + (pf.bplcon0 & 0x800 ? ', HAM' : '') + (pf.bplcon0 & 4 ? ', LACE' : '') + ')  MOD1=' + s16(pf.bpl1mod) + ' MOD2=' + s16(pf.bpl2mod) + '\n';
        for (var p = 0; p < 6; p++) {
          bLines += 'BPL' + (p + 1) + 'PT: ' + hex32(pf.bplpt[p]) + (p % 2 === 1 ? '\n' : '   ');
        }
        bplEl.textContent = bLines.trim();
      }
    }

    var copEl = el('amiCopperDisasm');
    if (copEl && typeof SAER !== 'undefined' && SAER.copper && SAER.copper.getDebugInfo) {
      var ci = SAER.copper.getDebugInfo();
      var copPtr = ci.cop1lc >>> 0;
      var bodyLines = [];
      var waitCount = 0;
      var endReached = false;
      var maxCopInstr = 2000;
      if (copPtr >= 0x400 && copPtr < 0x200000) {
        for (var k = 0; k < maxCopInstr; k++) {
          var a = (copPtr + k * 4) >>> 0;
          var w1 = memGet16(a);
          var w2 = memGet16(a + 2);
          var pfx = (a === (ci.ip >>> 0)) ? '▶ ' : '  ';
          if (w1 === 0xffff && w2 === 0xfffe) {
            bodyLines.push(pfx + hex32(a) + ': FFFF FFFE  END (Fin Copperlist)');
            endReached = true;
            break;
          } else if (w1 & 1) {
            var vp = (w1 >> 8) & 0xff, hp = w1 & 0xfe;
            var opName = (w2 & 1) ? 'SKIP' : 'WAIT';
            if (opName === 'WAIT') waitCount++;
            bodyLines.push(pfx + hex32(a) + ': ' + hex16(w1).slice(1) + ' ' + hex16(w2).slice(1) + '  ── ' + opName + ' V=$' + hex8(vp) + ' (' + vp + ') H=$' + hex8(hp) + ' (mask $' + hex16(w2).slice(1) + ') ──');
          } else {
            var regOff = w1 & 0x1fe;
            var rName = CUSTOM_REG_NAMES[regOff] || ('$DFF' + hex16(regOff).slice(2));
            bodyLines.push(pfx + hex32(a) + ': ' + hex16(w1).slice(1) + ' ' + hex16(w2).slice(1) + '  MOVE ' + rName + ', #' + hex16(w2));
          }
        }
        if (!endReached) {
          bodyLines.push('  ... (tronqué à ' + maxCopInstr + ' instructions sans FFFF FFFE)');
        }
      }
      var header = 'COP1LC = ' + hex32(copPtr) + '  COP2LC = ' + hex32(ci.cop2lc) + '  IP = ' + hex32(ci.ip) + (ci.enabled ? ' [ON]' : ' [OFF]') +
                   ' | ' + bodyLines.length + ' instr., ' + waitCount + ' WAIT';
      copEl.textContent = header + '\n' + bodyLines.join('\n');
    }

    var dmaEl = el('amiDmaInfo');
    if (dmaEl) {
      var dmacon = memGet16(0xdff002);
      var vposr = memGet32(0xdff004);
      var intena = memGet16(0xdff01c);
      var intreq = memGet16(0xdff01e);
      var vBeam = (vposr >> 8) & 0x1ff;
      var hBeam = vposr & 0xff;
      var flags = [
        ['DMAEN', 9], ['BPL', 8], ['COP', 7], ['BLT', 6], ['SPR', 5], ['DSK', 4],
        ['AUD3', 3], ['AUD2', 2], ['AUD1', 1], ['AUD0', 0]
      ].map(function (it) { return it[0] + ':' + ((dmacon & (1 << it[1])) ? 'ON' : 'off'); }).join(' ');
      dmaEl.textContent =
        'Raster: V=' + vBeam + ' ($' + vBeam.toString(16).toUpperCase() + ')  H=' + hBeam + ' ($' + hBeam.toString(16).toUpperCase() + ')\n' +
        'DMACONR: ' + hex16(dmacon) + '  [' + flags + ']\n' +
        'INTENAR: ' + hex16(intena) + '   INTREQR: ' + hex16(intreq);
    }
  }

  window.SAE_DEBUGGER = {
    enabled: false,
    autoAttach: false,
    sigW0: 0,
    tryAutoAttach: function (pc) {
      if (!codeSignature || codeSignature.length < 4) return false;
      for (var k = 0; k < codeSignature.length; k++) {
        if (memGet8(pc + k) !== codeSignature[k]) return false;
      }
      progBaseAddr = pc >>> 0;
      this.autoAttach = false;
      resolveBreakpoints();
      var baseEl = el('dbgProgBase');
      if (baseEl) baseEl.textContent = 'Programme en RAM : ' + hex32(progBaseAddr);
      return true;
    },
    shouldBreak: function (pc) {
      var u = pc >>> 0;
      if (tempBreakpoint !== null && u === tempBreakpoint) {
        tempBreakpoint = null;
        return true;
      }
      return !!breakpoints[u];
    },
    onBreak: function (pc) {
      app.onDebuggerBreak(pc);
    }
  };

  this.setSourceMap = function (map, sections, symbols, srcText) {
    sourceMap = map || [];
    sourceLines = (srcText || '').replace(/\r\n/g, '\n').split('\n');
    symByOffset = {};
    if (symbols) {
      for (var name in symbols) {
        if (name === '__lastGlobal') continue;
        var sym = symbols[name];
        if (sym && sym.secIdx === 0) {
          if (!symByOffset[sym.value]) symByOffset[sym.value] = [];
          symByOffset[sym.value].push(name);
        }
      }
    }
    progBaseAddr = null;
    tempBreakpoint = null;
    if (sections && sections[0] && sections[0].bytes && sections[0].bytes.length >= 6) {
      codeSignature = sections[0].bytes.slice(0, Math.min(16, sections[0].bytes.length));
      window.SAE_DEBUGGER.sigW0 = ((codeSignature[0] << 8) | codeSignature[1]) & 0xffff;
    } else {
      codeSignature = null;
      window.SAE_DEBUGGER.sigW0 = 0;
    }
    breakpoints = {};
    var anyBp = hasAnyLineBp();
    window.SAE_DEBUGGER.autoAttach = !!(anyBp && codeSignature);
    window.SAE_DEBUGGER.enabled = anyBp;
  };

  this.toggleLineBreakpoint = function (lineNum) {
    lineBreakpoints[lineNum] = !lineBreakpoints[lineNum];
    if (progBaseAddr === null && codeSignature && app.running) scanProgramInRam();
    resolveBreakpoints();
    var anyBp = hasAnyLineBp();
    window.SAE_DEBUGGER.autoAttach = !!(anyBp && progBaseAddr === null && codeSignature);
    window.SAE_DEBUGGER.enabled = !!(anyBp || tempBreakpoint !== null);
    return !!lineBreakpoints[lineNum];
  };

  this.toggleAddrBreakpoint = function (addr) {
    addr = addr >>> 0;
    breakpoints[addr] = !breakpoints[addr];
    window.SAE_DEBUGGER.enabled = !!(hasAnyLineBp() || tempBreakpoint !== null);
    updateUI();
  };

  this.getLineBreakpoints = function () { return lineBreakpoints; };

  this.stepInto = function () {
    if (!app.running) return;
    if (!app.paused) app.pauseEmulation(true);
    if (typeof SAER !== 'undefined' && SAER.cpu && SAER.cpu.stepOne) {
      SAER.cpu.stepOne();
      if (progBaseAddr === null && codeSignature) scanProgramInRam();
      updateUI();
    }
  };

  this.stepOver = function () {
    if (!app.running) return;
    if (!app.paused) app.pauseEmulation(true);
    if (typeof SAER_CPU_getPC !== 'function') return;
    var pc = SAER_CPU_getPC() >>> 0;
    var ins = disasmOne(pc);
    var isCall = ((ins.opcode & 0xffc0) === 0x4e80) || ((ins.opcode & 0xff00) === 0x6100);
    if (isCall) {
      tempBreakpoint = (pc + ins.len) >>> 0;
      window.SAE_DEBUGGER.enabled = true;
      app.pauseEmulation(false);
    } else {
      this.stepInto();
    }
  };

  this.continueExec = function () {
    if (!app.running) return;
    if (progBaseAddr === null && codeSignature) scanProgramInRam();
    resolveBreakpoints();
    window.SAE_DEBUGGER.enabled = !!(hasAnyLineBp() || tempBreakpoint !== null);
    if (app.paused && typeof SAER_CPU_getPC === 'function' && typeof SAER !== 'undefined' && SAER.cpu && SAER.cpu.stepOne) {
      var pc = SAER_CPU_getPC() >>> 0;
      if (breakpoints[pc]) {
        SAER.cpu.stepOne();
      }
    }
    app.pauseEmulation(false);
  };

  this.scanProgram = function () {
    var found = scanProgramInRam();
    if (found !== null) {
      var baseEl = el('dbgProgBase');
      if (baseEl) baseEl.textContent = 'Programme en RAM : ' + hex32(found);
      window.SAE_DEBUGGER.enabled = true;
      updateUI();
      return found;
    }
    return null;
  };

  this.setMemAddress = function (addrStr) {
    var clean = (addrStr || '').trim().toUpperCase();
    if (clean === 'PC' && typeof SAER_CPU_getPC === 'function') memViewAddr = SAER_CPU_getPC();
    else if (clean === 'PROG' && progBaseAddr !== null) memViewAddr = progBaseAddr;
    else if (clean === 'COP1LC' && typeof SAER !== 'undefined' && SAER.copper && SAER.copper.getDebugInfo) {
      memViewAddr = SAER.copper.getDebugInfo().cop1lc;
    } else if (/^A[0-7]$/.test(clean) && typeof SAER_CPU_regs !== 'undefined' && SAER_CPU_regs) {
      memViewAddr = SAER_CPU_regs.a[parseInt(clean[1], 10)] >>> 0;
    } else if (/^SP$/.test(clean) && typeof SAER_CPU_regs !== 'undefined' && SAER_CPU_regs) {
      memViewAddr = SAER_CPU_regs.a[7] >>> 0;
    } else {
      var v = parseInt(clean.replace(/^\$|^0X/i, ''), 16);
      if (!isNaN(v)) memViewAddr = v >>> 0;
    }
    updateMemDump();
  };

  this.updateUI = updateUI;
  this.updateHardwareUI = updateHardwareUI;
}
