/*
 * Cross-Assembleur Motorola 68000 / 68010 / 68020 compatible Devpac (Amiga)
 * Génère un exécutable Amiga Hunk (0x3F3) + table des symboles + source-map ligne <-> offset.
 */
'use strict';

var Asm68k = (function () {
  var CC_MAP = {
    'T': 0, 'F': 1, 'HI': 2, 'LS': 3, 'CC': 4, 'HS': 4, 'CS': 5, 'LO': 5,
    'NE': 6, 'EQ': 7, 'VC': 8, 'VS': 9, 'PL': 10, 'MI': 11,
    'GE': 12, 'LT': 13, 'GT': 14, 'LE': 15, 'RA': 0, 'SR': 1
  };

  function stripComment(line) {
    var inSq = false, inDq = false;
    for (var i = 0; i < line.length; i++) {
      var ch = line[i];
      if (ch === "'" && !inDq) inSq = !inSq;
      else if (ch === '"' && !inSq) inDq = !inDq;
      else if (ch === ';' && !inSq && !inDq) return line.slice(0, i);
      else if (ch === '*' && i === 0) return '';
    }
    return line;
  }

  function splitOperands(str) {
    var res = [], cur = '', depth = 0, inSq = false, inDq = false;
    for (var i = 0; i < str.length; i++) {
      var ch = str[i];
      if (ch === "'" && !inDq) inSq = !inSq;
      else if (ch === '"' && !inSq) inDq = !inDq;
      else if (!inSq && !inDq) {
        if (ch === '(') depth++;
        else if (ch === ')') depth--;
        else if (ch === ',' && depth === 0) {
          res.push(cur.trim());
          cur = '';
          continue;
        }
      }
      cur += ch;
    }
    if (cur.trim().length > 0 || res.length > 0) res.push(cur.trim());
    return res;
  }

  function parseExpression(expr, symbols, curSecIdx, curPc, pass) {
    var pos = 0;
    var reloc = null; // { secIdx, count }

    function skipWs() {
      while (pos < expr.length && /\s/.test(expr[pos])) pos++;
    }

    function parseOr() {
      var v = parseXor();
      while (true) {
        skipWs();
        if (expr[pos] === '|') { pos++; v = (v | parseXor()) | 0; }
        else break;
      }
      return v;
    }

    function parseXor() {
      var v = parseAnd();
      while (true) {
        skipWs();
        if (expr[pos] === '^') { pos++; v = (v ^ parseAnd()) | 0; }
        else break;
      }
      return v;
    }

    function parseAnd() {
      var v = parseShift();
      while (true) {
        skipWs();
        if (expr[pos] === '&') { pos++; v = (v & parseShift()) | 0; }
        else break;
      }
      return v;
    }

    function parseShift() {
      var v = parseAdd();
      while (true) {
        skipWs();
        if (expr.slice(pos, pos + 2) === '<<') { pos += 2; v = (v << parseAdd()) | 0; }
        else if (expr.slice(pos, pos + 2) === '>>') { pos += 2; v = (v >> parseAdd()) | 0; }
        else break;
      }
      return v;
    }

    function parseAdd() {
      var v = parseMul();
      while (true) {
        skipWs();
        if (expr[pos] === '+') { pos++; v = (v + parseMul()) | 0; }
        else if (expr[pos] === '-') { pos++; v = (v - parseMul()) | 0; }
        else break;
      }
      return v;
    }

    function parseMul() {
      var v = parseUnary();
      while (true) {
        skipWs();
        if (expr[pos] === '*') { pos++; v = Math.imul(v, parseUnary()); }
        else if (expr[pos] === '/') {
          pos++;
          var d = parseUnary();
          if (d === 0) { if (pass === 2) throw new Error('Division par zéro'); v = 0; }
          else v = (v / d) | 0;
        }
        else break;
      }
      return v;
    }

    function parseUnary() {
      skipWs();
      if (expr[pos] === '-') { pos++; return (-parseUnary()) | 0; }
      if (expr[pos] === '+') { pos++; return parseUnary(); }
      if (expr[pos] === '~' || expr[pos] === '!') { pos++; return (~parseUnary()) | 0; }
      return parsePrimary();
    }

    function parsePrimary() {
      skipWs();
      if (pos >= expr.length) throw new Error('Expression incomplète : ' + expr);
      if (expr[pos] === '(') {
        pos++;
        var v = parseOr();
        skipWs();
        if (expr[pos] !== ')') throw new Error('Parenthèse fermante manquante : ' + expr);
        pos++;
        return v;
      }
      if (expr[pos] === '*') {
        pos++;
        reloc = { secIdx: curSecIdx };
        return curPc | 0;
      }
      if (expr[pos] === '$') {
        pos++;
        var start = pos;
        while (pos < expr.length && /[0-9a-fA-F]/.test(expr[pos])) pos++;
        if (pos === start) throw new Error('Constante hexadécimale invalide');
        return parseInt(expr.slice(start, pos), 16) | 0;
      }
      if (expr[pos] === '%') {
        pos++;
        var bstart = pos;
        while (pos < expr.length && /[01]/.test(expr[pos])) pos++;
        if (pos === bstart) throw new Error('Constante binaire invalide');
        return parseInt(expr.slice(bstart, pos), 2) | 0;
      }
      if (expr[pos] === "'" || expr[pos] === '"') {
        var q = expr[pos++];
        var val = 0;
        while (pos < expr.length && expr[pos] !== q) {
          val = (val << 8) | (expr.charCodeAt(pos++) & 0xff);
        }
        if (expr[pos] !== q) throw new Error('Chaîne non fermée');
        pos++;
        return val | 0;
      }
      if (/[0-9]/.test(expr[pos])) {
        var nstart = pos;
        while (pos < expr.length && /[0-9]/.test(expr[pos])) pos++;
        return parseInt(expr.slice(nstart, pos), 10) | 0;
      }
      if (/[a-zA-Z_.]/.test(expr[pos])) {
        var istart = pos;
        while (pos < expr.length && /[a-zA-Z0-9_.$]/.test(expr[pos])) pos++;
        var name = expr.slice(istart, pos);
        if (name[0] === '.' && symbols.__lastGlobal) name = symbols.__lastGlobal + name;
        var key = name.toLowerCase();
        if (key in symbols) {
          var sym = symbols[key];
          if (sym.secIdx >= 0) reloc = { secIdx: sym.secIdx };
          return sym.value | 0;
        }
        if (pass === 2) throw new Error('Symbole inconnu : ' + name);
        return 0;
      }
      throw new Error('Caractère inattendu dans expression : ' + expr.slice(pos));
    }

    var val = parseOr();
    skipWs();
    if (pos < expr.length) throw new Error('Fin d\'expression inattendue : ' + expr.slice(pos));
    return { value: val, reloc: reloc };
  }

  function parseReg(str) {
    var s = str.trim().toUpperCase();
    if (s === 'SP') return { kind: 'A', num: 7 };
    var m = /^([DA])([0-7])$/.exec(s);
    if (m) return { kind: m[1], num: parseInt(m[2], 10) };
    return null;
  }

  function parseRegList(str) {
    // Ex: d0-d7/a0-a6 ou d0/d2/a1-a3
    var mask = 0;
    var parts = str.split('/');
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i].trim();
      if (!p) continue;
      var dash = p.indexOf('-');
      if (dash >= 0) {
        var r1 = parseReg(p.slice(0, dash));
        var r2 = parseReg(p.slice(dash + 1));
        if (!r1 || !r2 || r1.kind !== r2.kind) throw new Error('Liste de registres invalide : ' + str);
        var idx1 = (r1.kind === 'A' ? 8 : 0) + r1.num;
        var idx2 = (r2.kind === 'A' ? 8 : 0) + r2.num;
        var lo = Math.min(idx1, idx2), hi = Math.max(idx1, idx2);
        for (var k = lo; k <= hi; k++) mask |= (1 << k);
      } else {
        var r = parseReg(p);
        if (!r) throw new Error('Registre invalide dans liste : ' + p);
        mask |= (1 << ((r.kind === 'A' ? 8 : 0) + r.num));
      }
    }
    return mask;
  }

  function reverseMask16(m) {
    var r = 0;
    for (var i = 0; i < 16; i++) {
      if (m & (1 << i)) r |= (1 << (15 - i));
    }
    return r;
  }

  function parseEA(str, sizeBytes, symbols, curSecIdx, curPc, pass) {
    var s = str.trim();
    var up = s.toUpperCase();

    if (up === 'CCR') return { mode: 7, reg: 4, special: 'CCR', ext: [] };
    if (up === 'SR') return { mode: 7, reg: 4, special: 'SR', ext: [] };
    if (up === 'USP') return { mode: 7, reg: 4, special: 'USP', ext: [] };

    var r = parseReg(s);
    if (r) {
      return { mode: r.kind === 'D' ? 0 : 1, reg: r.num, ext: [] };
    }

    if (s[0] === '#') {
      var ev = parseExpression(s.slice(1).trim(), symbols, curSecIdx, curPc, pass);
      var ext = [];
      if (sizeBytes === 1) ext.push({ val: ev.value & 0xff, reloc: null, size: 2 });
      else if (sizeBytes === 2) ext.push({ val: ev.value & 0xffff, reloc: null, size: 2 });
      else ext.push({ val: ev.value >>> 0, reloc: ev.reloc, size: 4 });
      return { mode: 7, reg: 4, ext: ext, immVal: ev.value };
    }

    // (An)+
    var mPost = /^\(\s*([aAsS][0-7pP])\s*\)\+$/.exec(s);
    if (mPost) {
      var rp = parseReg(mPost[1]);
      if (rp && rp.kind === 'A') return { mode: 3, reg: rp.num, ext: [] };
    }

    // -(An)
    var mPre = /^-\(\s*([aAsS][0-7pP])\s*\)$/.exec(s);
    if (mPre) {
      var rm = parseReg(mPre[1]);
      if (rm && rm.kind === 'A') return { mode: 4, reg: rm.num, ext: [] };
    }

    // (An)
    var mInd = /^\(\s*([aAsS][0-7pP])\s*\)$/.exec(s);
    if (mInd) {
      var ri = parseReg(mInd[1]);
      if (ri && ri.kind === 'A') return { mode: 2, reg: ri.num, ext: [] };
    }

    // d8(An,Xn[.W|.L]) ou (d8,An,Xn)
    var mIdx = /^(.*)\(\s*([aAsS][0-7pP]|[pP][cC])\s*,\s*([dDaAsS][0-7pP])(?:\.([wWlL]))?\s*\)$/.exec(s);
    if (mIdx) {
      var dispStr = mIdx[1].trim();
      var baseStr = mIdx[2].trim().toUpperCase();
      var xn = parseReg(mIdx[3]);
      var xnLong = (mIdx[4] && mIdx[4].toUpperCase() === 'L') ? 1 : 0;
      var dispVal = 0;
      if (dispStr) {
        var dev = parseExpression(dispStr, symbols, curSecIdx, curPc, pass);
        dispVal = dev.value;
      }
      var extWord = ((xn.kind === 'A' ? 1 : 0) << 15) | (xn.num << 12) | (xnLong << 11) | (dispVal & 0xff);
      if (baseStr === 'PC') {
        if (dispStr && !/^-?[0-9$%]/.test(dispStr)) {
          // label(PC,Xn) -> PC-relative offset (curPc = adresse du mot d'extension)
          var pev = parseExpression(dispStr, symbols, curSecIdx, curPc, pass);
          extWord = ((xn.kind === 'A' ? 1 : 0) << 15) | (xn.num << 12) | (xnLong << 11) | ((pev.value - curPc) & 0xff);
        }
        return { mode: 7, reg: 3, ext: [{ val: extWord, reloc: null, size: 2 }] };
      }
      var rb = parseReg(baseStr);
      return { mode: 6, reg: rb.num, ext: [{ val: extWord, reloc: null, size: 2 }] };
    }

    // d16(An) ou d16(PC)
    var mDisp = /^(.+)\(\s*([aAsS][0-7pP]|[pP][cC])\s*\)$/.exec(s);
    if (mDisp) {
      var dStr = mDisp[1].trim();
      var bStr = mDisp[2].trim().toUpperCase();
      var evd = parseExpression(dStr, symbols, curSecIdx, curPc, pass);
      if (bStr === 'PC') {
        var rel = (evd.value - curPc) & 0xffff;
        return { mode: 7, reg: 2, ext: [{ val: rel, reloc: null, size: 2 }] };
      }
      var rba = parseReg(bStr);
      return { mode: 5, reg: rba.num, ext: [{ val: evd.value & 0xffff, reloc: null, size: 2 }] };
    }

    // Absolu court (.W) ou long (.L)
    var forceWord = false, forceLong = false;
    var exprStr = s;
    if (/\.w$/i.test(s)) { forceWord = true; exprStr = s.slice(0, -2); }
    else if (/\.l$/i.test(s)) { forceLong = true; exprStr = s.slice(0, -2); }

    var eva = parseExpression(exprStr, symbols, curSecIdx, curPc, pass);
    if (forceWord) {
      return { mode: 7, reg: 0, ext: [{ val: eva.value & 0xffff, reloc: null, size: 2 }] };
    }
    return { mode: 7, reg: 1, ext: [{ val: eva.value >>> 0, reloc: eva.reloc, size: 4 }] };
  }

  function assemble(sourceText, options) {
    options = options || {};
    var vfs = options.vfs || {}; // { filename_lower: Uint8Array }
    var cpuTarget = options.cpu || 68000;

    // 1. Pré-processeur : INCLUDE & MACRO/ENDM (avec \@ et \1..\9)
    var macros = {};
    var macroCallSeq = 0;

    function preprocess(text, includeDepth, isMainOverride, origLineOverride) {
      if (includeDepth > 12) throw new Error('Profondeur INCLUDE trop grande');
      var rawLines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
      var out = [];
      for (var i = 0; i < rawLines.length; i++) {
        var line = rawLines[i];
        var clean = stripComment(line).trim();
        var curOrigLine = origLineOverride || (i + 1);
        var curIsMain = (isMainOverride !== undefined) ? isMainOverride : (includeDepth === 0);

        // Définition MACRO : "name MACRO" ou "MACRO name"
        var mMac1 = /^([a-zA-Z_][a-zA-Z0-9_]*)\s+MACRO\b/i.exec(clean);
        var mMac2 = /^MACRO\s+([a-zA-Z_][a-zA-Z0-9_]*)/i.exec(clean);
        if (mMac1 || mMac2) {
          var mName = (mMac1 ? mMac1[1] : mMac2[1]).toLowerCase();
          var mBody = [];
          i++;
          while (i < rawLines.length) {
            var bc = stripComment(rawLines[i]).trim();
            if (/^ENDM\b/i.test(bc)) break;
            mBody.push(rawLines[i]);
            i++;
          }
          macros[mName] = mBody;
          continue;
        }

        // INCLUDE
        var mInc = /^INCLUDE\s+["']?([^"'\s;]+)["']?/i.exec(clean);
        if (mInc) {
          var fname = mInc[1].replace(/\\/g, '/').split('/').pop().toLowerCase();
          var incData = vfs[fname];
          if (!incData) throw new Error('Ligne ' + curOrigLine + ' : fichier INCLUDE introuvable dans le disque virtuel : ' + mInc[1]);
          var incStr = '';
          for (var c = 0; c < incData.length; c++) incStr += String.fromCharCode(incData[c]);
          var incLines = preprocess(incStr, includeDepth + 1, false, curOrigLine);
          for (var j = 0; j < incLines.length; j++) out.push(incLines[j]);
          continue;
        }

        // Appel MACRO (éventuellement précédé d'un label en colonne 0 : "label macro [args]")
        var macLabelPrefix = '';
        var macClean = clean;
        var mFirst = /^([a-zA-Z_.][a-zA-Z0-9_.]*):?\s+([a-zA-Z_][a-zA-Z0-9_]*)(?:\s+(.*))?$/.exec(clean);
        if (mFirst && !macros[mFirst[1].toLowerCase()] && macros[mFirst[2].toLowerCase()] && !/^\s/.test(line)) {
          macLabelPrefix = mFirst[1] + ':';
          macClean = mFirst[2] + (mFirst[3] ? ' ' + mFirst[3] : '');
        }
        var mCall = /^([a-zA-Z_][a-zA-Z0-9_]*)(?:\s+(.*))?$/.exec(macClean);
        if (mCall && macros[mCall[1].toLowerCase()]) {
          if (macLabelPrefix) out.push({ text: macLabelPrefix, origLine: curOrigLine, isMain: curIsMain });
          var mArgs = mCall[2] ? splitOperands(mCall[2]) : [];
          var uniq = '_' + (++macroCallSeq);
          var body = macros[mCall[1].toLowerCase()];
          var expanded = [];
          for (var b = 0; b < body.length; b++) {
            var bl = body[b].replace(/\\@/g, uniq);
            for (var a = 0; a < 9; a++) {
              bl = bl.split('\\' + (a + 1)).join(mArgs[a] || '');
            }
            expanded.push(bl);
          }
          var expLines = preprocess(expanded.join('\n'), includeDepth + 1, curIsMain, curOrigLine);
          for (var e = 0; e < expLines.length; e++) out.push(expLines[e]);
          continue;
        }

        out.push({ text: line, origLine: curOrigLine, isMain: curIsMain });
      }
      return out;
    }

    var lines = preprocess(sourceText, 0);

    // 2. Deux passes d'assemblage
    var symbols = {};
    var sections = [];
    var errors = [];
    var sourceMap = []; // { line, secIdx, offset, size }

    function runPass(pass) {
      sections = [{ name: 'CODE', type: 'CODE', mem: 0, bytes: [], relocs: [] }];
      var curSecIdx = 0;
      var rsCounter = 0;
      var lastGlobalLabel = '';
      var condStack = []; // booleans
      if (pass === 2) sourceMap = [];

      function emitByte(b) {
        sections[curSecIdx].bytes.push(b & 0xff);
      }
      function emitWord(w) {
        emitByte((w >>> 8) & 0xff);
        emitByte(w & 0xff);
      }
      function emitLong(l, relocInfo) {
        var off = sections[curSecIdx].bytes.length;
        if (pass === 2 && relocInfo) {
          sections[curSecIdx].relocs.push({ offset: off, targetSec: relocInfo.secIdx });
        }
        emitWord((l >>> 16) & 0xffff);
        emitWord(l & 0xffff);
      }
      function emitExtList(extList) {
        for (var i = 0; i < extList.length; i++) {
          var e = extList[i];
          if (e.size === 2) emitWord(e.val);
          else emitLong(e.val, e.reloc);
        }
      }
      function curPc() {
        return sections[curSecIdx].bytes.length;
      }
      function alignWord() {
        if (curPc() & 1) emitByte(0);
      }

      for (var li = 0; li < lines.length; li++) {
        var entry = lines[li];
        var raw = stripComment(entry.text);
        var trimmed = raw.trim();
        if (!trimmed) continue;

        // Conditions IFEQ / IFNE / ELSE / ENDC
        var mCond = /^(IFEQ|IFNE|IFGT|IFLT|ELSE|ENDC)\b\s*(.*)$/i.exec(trimmed);
        if (mCond) {
          var kw = mCond[1].toUpperCase();
          if (kw === 'ENDC') {
            condStack.pop();
          } else if (kw === 'ELSE') {
            if (condStack.length > 0) condStack[condStack.length - 1] = !condStack[condStack.length - 1];
          } else {
            var cv = parseExpression(mCond[2].trim(), symbols, curSecIdx, curPc(), pass).value;
            var ok = (kw === 'IFEQ' && cv === 0) || (kw === 'IFNE' && cv !== 0) ||
                     (kw === 'IFGT' && cv > 0) || (kw === 'IFLT' && cv < 0);
            condStack.push(ok);
          }
          continue;
        }
        if (condStack.indexOf(false) !== -1) continue;

        try {
          // Équivalences : name = expr ou name EQU expr ou name RS.x expr
          var mEqu = /^([a-zA-Z_.][a-zA-Z0-9_.$]*)\s*(?:=|\bEQU\b|\bSET\b)\s*(.+)$/i.exec(trimmed);
          if (mEqu) {
            var eqVal = parseExpression(mEqu[2].trim(), symbols, curSecIdx, curPc(), pass);
            symbols[mEqu[1].toLowerCase()] = { value: eqVal.value, secIdx: eqVal.reloc ? eqVal.reloc.secIdx : -1 };
            continue;
          }

          if (/^RSRESET\b/i.test(trimmed)) { rsCounter = 0; continue; }
          var mRs = /^([a-zA-Z_.][a-zA-Z0-9_.$]*)\s+RS\.([BWL])\s+(.+)$/i.exec(trimmed);
          if (mRs) {
            var rsz = mRs[2].toUpperCase() === 'B' ? 1 : (mRs[2].toUpperCase() === 'W' ? 2 : 4);
            var cnt = parseExpression(mRs[3].trim(), symbols, curSecIdx, curPc(), pass).value;
            symbols[mRs[1].toLowerCase()] = { value: rsCounter, secIdx: -1 };
            rsCounter += rsz * cnt;
            continue;
          }

          // Labels (avec ":" ou en colonne 0)
          var rest = trimmed;
          var mLbl = /^([a-zA-Z_.][a-zA-Z0-9_.$]*):(.*)$/.exec(trimmed);
          if (mLbl) {
            var lname = mLbl[1];
            if (lname[0] === '.') lname = lastGlobalLabel + lname;
            else { lastGlobalLabel = lname; symbols.__lastGlobal = lname; }
            symbols[lname.toLowerCase()] = { value: curPc(), secIdx: curSecIdx };
            rest = mLbl[2].trim();
            if (!rest) continue;
          } else if (!/^\s/.test(raw)) {
            var spIdx = trimmed.search(/\s/);
            var firstTok = spIdx >= 0 ? trimmed.slice(0, spIdx) : trimmed;
            var upTok = firstTok.toUpperCase().split('.')[0];
            if (!isDirectiveOrMnemonic(upTok)) {
              var l2 = firstTok;
              if (l2[0] === '.') l2 = lastGlobalLabel + l2;
              else { lastGlobalLabel = l2; symbols.__lastGlobal = l2; }
              symbols[l2.toLowerCase()] = { value: curPc(), secIdx: curSecIdx };
              rest = spIdx >= 0 ? trimmed.slice(spIdx).trim() : '';
              if (!rest) continue;
            }
          }

          // Découper mnémonique et opérandes
          var mOp = /^([a-zA-Z][a-zA-Z0-9.]*)\s*(.*)$/.exec(rest);
          if (!mOp) throw new Error('Syntaxe invalide : ' + rest);
          var fullMnem = mOp[1].toUpperCase();
          var opStr = mOp[2].trim();
          var dotIdx = fullMnem.indexOf('.');
          var mnem = dotIdx >= 0 ? fullMnem.slice(0, dotIdx) : fullMnem;
          var sizeChar = dotIdx >= 0 ? fullMnem.slice(dotIdx + 1) : '';
          var sizeBytes = sizeChar === 'B' ? 1 : (sizeChar === 'L' ? 4 : 2);

          if (mnem === 'OPT' || mnem === 'INCDIR' || mnem === 'END') {
            if (mnem === 'END') break;
            continue;
          }
          if (mnem === 'EVEN') { alignWord(); continue; }
          if (mnem === 'CNOP') {
            var cn = splitOperands(opStr);
            var off = parseExpression(cn[0], symbols, curSecIdx, curPc(), pass).value;
            var al = parseExpression(cn[1], symbols, curSecIdx, curPc(), pass).value;
            while ((curPc() % al) !== off) emitByte(0);
            continue;
          }
          if (mnem === 'SECTION') {
            var sp = splitOperands(opStr);
            var sName = sp[0] || 'CODE';
            var sType = (sp[1] || 'CODE').toUpperCase();
            var sMem = 0;
            if (sp[2] && sp[2].toUpperCase() === 'CHIP') sMem = 1;
            else if (sp[2] && sp[2].toUpperCase() === 'FAST') sMem = 2;
            else if (sType === 'CODE_C' || sType === 'DATA_C' || sType === 'BSS_C') { sMem = 1; sType = sType.slice(0, -2); }
            var found = -1;
            for (var si = 0; si < sections.length; si++) {
              if (sections[si].name.toUpperCase() === sName.toUpperCase() && sections[si].type === sType) { found = si; break; }
            }
            if (found >= 0) {
              curSecIdx = found;
              if (sMem !== 0) sections[found].mem = sMem;
            } else {
              if (sections.length === 1 && sections[0].bytes.length === 0 && sections[0].name === 'CODE') {
                sections[0].name = sName; sections[0].type = sType; sections[0].mem = sMem;
                curSecIdx = 0;
              } else {
                sections.push({ name: sName, type: sType, mem: sMem, bytes: [], relocs: [] });
                curSecIdx = sections.length - 1;
              }
            }
            continue;
          }
          if (mnem === 'INCBIN') {
            var ibName = opStr.replace(/^["']|["']$/g, '').replace(/\\/g, '/').split('/').pop().toLowerCase();
            var ibData = vfs[ibName];
            if (!ibData) throw new Error('Fichier INCBIN introuvable dans le disque virtuel : ' + opStr);
            for (var ib = 0; ib < ibData.length; ib++) emitByte(ibData[ib]);
            continue;
          }
          if (mnem === 'DC') {
            var dops = splitOperands(opStr);
            for (var di = 0; di < dops.length; di++) {
              var dop = dops[di];
              if (sizeBytes === 1 && (dop[0] === '"' || dop[0] === "'")) {
                var q = dop[0];
                var endQ = dop.lastIndexOf(q);
                var str = dop.slice(1, endQ);
                for (var sc = 0; sc < str.length; sc++) emitByte(str.charCodeAt(sc));
              } else {
                var dev = parseExpression(dop, symbols, curSecIdx, curPc(), pass);
                if (sizeBytes === 1) emitByte(dev.value);
                else if (sizeBytes === 2) emitWord(dev.value);
                else emitLong(dev.value, dev.reloc);
              }
            }
            continue;
          }
          if (mnem === 'DS') {
            var cntDs = parseExpression(opStr, symbols, curSecIdx, curPc(), pass).value;
            for (var ds = 0; ds < cntDs * sizeBytes; ds++) emitByte(0);
            continue;
          }
          if (mnem === 'DCB') {
            var dcbOps = splitOperands(opStr);
            var dcbCnt = parseExpression(dcbOps[0], symbols, curSecIdx, curPc(), pass).value;
            var dcbVal = parseExpression(dcbOps[1] || '0', symbols, curSecIdx, curPc(), pass);
            for (var k = 0; k < dcbCnt; k++) {
              if (sizeBytes === 1) emitByte(dcbVal.value);
              else if (sizeBytes === 2) emitWord(dcbVal.value);
              else emitLong(dcbVal.value, dcbVal.reloc);
            }
            continue;
          }

          // Instructions 68k (alignées sur mot pair)
          alignWord();
          var startOff = curPc();
          var ops = opStr ? splitOperands(opStr) : [];
          assembleInstruction(mnem, sizeChar, sizeBytes, ops, symbols, curSecIdx, startOff, pass, emitWord, emitExtList, cpuTarget);
          if (pass === 2 && entry.isMain) {
            sourceMap.push({ line: entry.origLine, secIdx: curSecIdx, offset: startOff, size: curPc() - startOff });
          }
        } catch (err) {
          if (pass === 2) {
            errors.push('Ligne ' + entry.origLine + ' : ' + err.message);
          }
        }
      }
    }

    runPass(1);
    runPass(2);

    if (errors.length > 0) {
      return { ok: false, errors: errors, sections: sections, symbols: symbols, sourceMap: sourceMap };
    }

    // 3. Générer le fichier exécutable Amiga Hunk
    var hunkBytes = buildAmigaHunk(sections);
    return {
      ok: true,
      errors: [],
      hunkBytes: hunkBytes,
      sections: sections,
      symbols: symbols,
      sourceMap: sourceMap
    };
  }

  function isDirectiveOrMnemonic(up) {
    var known = {
      'SECTION':1,'OPT':1,'INCDIR':1,'INCLUDE':1,'INCBIN':1,'EVEN':1,'CNOP':1,'ORG':1,'END':1,
      'DC':1,'DS':1,'DCB':1,'RSRESET':1,'RS':1,'EQU':1,'SET':1,'IFEQ':1,'IFNE':1,'ELSE':1,'ENDC':1,
      'MOVE':1,'MOVEA':1,'MOVEQ':1,'MOVEM':1,'MOVEP':1,'MOVEC':1,'LEA':1,'PEA':1,'EXG':1,'SWAP':1,
      'LINK':1,'UNLK':1,'ADD':1,'ADDA':1,'ADDI':1,'ADDQ':1,'ADDX':1,'SUB':1,'SUBA':1,'SUBI':1,'SUBQ':1,'SUBX':1,
      'MULU':1,'MULS':1,'DIVU':1,'DIVS':1,'NEG':1,'NEGX':1,'CLR':1,'TST':1,'EXT':1,'EXTB':1,
      'CMP':1,'CMPA':1,'CMPI':1,'CMPM':1,'AND':1,'ANDI':1,'OR':1,'ORI':1,'EOR':1,'EORI':1,'NOT':1,
      'ASL':1,'ASR':1,'LSL':1,'LSR':1,'ROL':1,'ROR':1,'ROXL':1,'ROXR':1,
      'BTST':1,'BSET':1,'BCLR':1,'BCHG':1,'BRA':1,'BSR':1,'JMP':1,'JSR':1,'RTS':1,'RTE':1,'RTR':1,'RTD':1,
      'NOP':1,'RESET':1,'STOP':1,'TRAP':1,'ILLEGAL':1,'CHK':1,'TAS':1
    };
    if (known[up]) return true;
    if (/^(B|DB|S)(T|F|HI|LS|CC|HS|CS|LO|NE|EQ|VC|VS|PL|MI|GE|LT|GT|LE|RA|SR)$/.test(up)) return true;
    return false;
  }

  function sizeBits00(sz) { return sz === 1 ? 0 : (sz === 2 ? 1 : 2); }
  function moveSizeBits(sz) { return sz === 1 ? 1 : (sz === 2 ? 3 : 2); }

  function assembleInstruction(mnem, sizeChar, sz, ops, symbols, secIdx, pc, pass, emitWord, emitExt, cpuTarget) {
    function ea(str, curPcOffset, immSz) {
      return parseEA(str, immSz || sz, symbols, secIdx, pc + curPcOffset, pass);
    }

    if (mnem === 'NOP') { emitWord(0x4e71); return; }
    if (mnem === 'RTS') { emitWord(0x4e75); return; }
    if (mnem === 'RTE') { emitWord(0x4e73); return; }
    if (mnem === 'RTR') { emitWord(0x4e77); return; }
    if (mnem === 'RESET') { emitWord(0x4e70); return; }
    if (mnem === 'ILLEGAL') { emitWord(0x4afc); return; }

    if (mnem === 'TRAP') {
      var tv = parseExpression(ops[0].replace(/^#/, ''), symbols, secIdx, pc, pass).value & 0x0f;
      emitWord(0x4e40 | tv); return;
    }
    if (mnem === 'STOP') {
      var sv = parseExpression(ops[0].replace(/^#/, ''), symbols, secIdx, pc, pass).value & 0xffff;
      emitWord(0x4e72); emitWord(sv); return;
    }

    if (mnem === 'MOVEQ') {
      var dq = parseReg(ops[1]);
      var qv = parseExpression(ops[0].replace(/^#/, ''), symbols, secIdx, pc, pass).value & 0xff;
      emitWord(0x7000 | (dq.num << 9) | qv); return;
    }

    if (mnem === 'MOVE' || mnem === 'MOVEA') {
      var src = ea(ops[0], 2, sz);
      var dst = ea(ops[1], 2 + extBytes(src), sz);
      if (src.special === 'SR') { emitWord(0x40c0 | (dst.mode << 3) | dst.reg); emitExt(dst.ext); return; }
      if (src.special === 'CCR') { emitWord(0x42c0 | (dst.mode << 3) | dst.reg); emitExt(dst.ext); return; }
      if (dst.special === 'CCR') { emitWord(0x44c0 | (src.mode << 3) | src.reg); emitExt(src.ext); return; }
      if (dst.special === 'SR') { emitWord(0x46c0 | (src.mode << 3) | src.reg); emitExt(src.ext); return; }
      if (src.special === 'USP') { emitWord(0x4e68 | dst.reg); return; }
      if (dst.special === 'USP') { emitWord(0x4e60 | src.reg); return; }
      var ms = moveSizeBits(sz);
      emitWord((ms << 12) | (dst.reg << 9) | (dst.mode << 6) | (src.mode << 3) | src.reg);
      emitExt(src.ext);
      emitExt(dst.ext);
      return;
    }

    if (mnem === 'LEA') {
      var ls = ea(ops[0], 2, 4);
      var la = parseReg(ops[1]);
      emitWord(0x41c0 | (la.num << 9) | (ls.mode << 3) | ls.reg);
      emitExt(ls.ext); return;
    }

    if (mnem === 'PEA') {
      var ps = ea(ops[0], 2, 4);
      emitWord(0x4840 | (ps.mode << 3) | ps.reg);
      emitExt(ps.ext); return;
    }

    if (mnem === 'SWAP') { emitWord(0x4840 | parseReg(ops[0]).num); return; }
    if (mnem === 'EXT') {
      var er = parseReg(ops[0]).num;
      emitWord(sz === 4 ? (0x48c0 | er) : (0x4880 | er)); return;
    }
    if (mnem === 'EXTB' && cpuTarget >= 68020) {
      emitWord(0x49c0 | parseReg(ops[0]).num); return;
    }

    if (mnem === 'ADDX' || mnem === 'SUBX') {
      var xBase = (mnem === 'ADDX') ? 0xd100 : 0x9100;
      var xSrc = ea(ops[0], 2, sz);
      var xDst = ea(ops[1], 2, sz);
      var rm = (xSrc.mode === 4 && xDst.mode === 4) ? 1 : 0;
      emitWord(xBase | (xDst.reg << 9) | (sizeBits00(sz) << 6) | (rm << 3) | xSrc.reg);
      return;
    }

    if (mnem === 'EXG') {
      var r1 = parseReg(ops[0]), r2 = parseReg(ops[1]);
      if (r1.kind === 'D' && r2.kind === 'D') emitWord(0xc140 | (r1.num << 9) | r2.num);
      else if (r1.kind === 'A' && r2.kind === 'A') emitWord(0xc148 | (r1.num << 9) | r2.num);
      else {
        var dx = r1.kind === 'D' ? r1.num : r2.num;
        var ax = r1.kind === 'A' ? r1.num : r2.num;
        emitWord(0xc188 | (dx << 9) | ax);
      }
      return;
    }

    if (mnem === 'LINK') {
      var lr = parseReg(ops[0]).num;
      var lv = parseExpression(ops[1].replace(/^#/, ''), symbols, secIdx, pc, pass).value & 0xffff;
      emitWord(0x4e50 | lr); emitWord(lv); return;
    }
    if (mnem === 'UNLK') { emitWord(0x4e58 | parseReg(ops[0]).num); return; }

    if (mnem === 'CLR' || mnem === 'NEG' || mnem === 'NEGX' || mnem === 'NOT' || mnem === 'TST') {
      var base1 = mnem === 'NEGX' ? 0x4000 : (mnem === 'CLR' ? 0x4200 : (mnem === 'NEG' ? 0x4400 : (mnem === 'NOT' ? 0x4600 : 0x4a00)));
      var t1 = ea(ops[0], 2, sz);
      emitWord(base1 | (sizeBits00(sz) << 6) | (t1.mode << 3) | t1.reg);
      emitExt(t1.ext); return;
    }

    if (mnem === 'JSR' || mnem === 'JMP') {
      var jop = ea(ops[0], 2, 4);
      emitWord((mnem === 'JSR' ? 0x4e80 : 0x4ec0) | (jop.mode << 3) | jop.reg);
      emitExt(jop.ext); return;
    }

    // Branches Bcc / BRA / BSR
    if (mnem[0] === 'B' && CC_MAP.hasOwnProperty(mnem.slice(1))) {
      var cc = CC_MAP[mnem.slice(1)];
      var target = parseExpression(ops[0], symbols, secIdx, pc, pass).value;
      var disp = target - (pc + 2);
      var isShort = (sizeChar === 'S' || sizeChar === 'B');
      if (isShort || (!sizeChar && disp !== 0 && disp >= -128 && disp <= 127 && pass === 2)) {
        if (sizeChar === 'S' || sizeChar === 'B') {
          emitWord(0x6000 | (cc << 8) | (disp & 0xff));
          return;
        }
      }
      if (isShort) {
        emitWord(0x6000 | (cc << 8) | (disp & 0xff));
      } else {
        emitWord(0x6000 | (cc << 8));
        emitWord(disp & 0xffff);
      }
      return;
    }

    // DBcc
    if (mnem.slice(0, 2) === 'DB' && (mnem.slice(2) === 'RA' || CC_MAP.hasOwnProperty(mnem.slice(2)))) {
      var dcc = mnem.slice(2) === 'RA' ? 1 : CC_MAP[mnem.slice(2)];
      var dr = parseReg(ops[0]).num;
      var dtgt = parseExpression(ops[1], symbols, secIdx, pc, pass).value;
      emitWord(0x50c8 | (dcc << 8) | dr);
      emitWord((dtgt - (pc + 2)) & 0xffff);
      return;
    }

    // Scc
    if (mnem[0] === 'S' && CC_MAP.hasOwnProperty(mnem.slice(1)) && mnem !== 'STOP' && mnem !== 'SWAP' && mnem !== 'SUB') {
      var scc = CC_MAP[mnem.slice(1)];
      var sea = ea(ops[0], 2, 1);
      emitWord(0x50c0 | (scc << 8) | (sea.mode << 3) | sea.reg);
      emitExt(sea.ext); return;
    }

    // MOVEM
    if (mnem === 'MOVEM') {
      var wl = sz === 4 ? 1 : 0;
      if (ops[0].indexOf('-') >= 0 || ops[0].indexOf('/') >= 0 || parseReg(ops[0])) {
        // Regs -> Mem
        var msk = parseRegList(ops[0]);
        var mdst = ea(ops[1], 4, 4);
        if (mdst.mode === 4) msk = reverseMask16(msk);
        emitWord(0x4880 | (wl << 6) | (mdst.mode << 3) | mdst.reg);
        emitWord(msk);
        emitExt(mdst.ext);
      } else {
        // Mem -> Regs
        var msrc = ea(ops[0], 4, 4);
        var msk2 = parseRegList(ops[1]);
        emitWord(0x4c80 | (wl << 6) | (msrc.mode << 3) | msrc.reg);
        emitWord(msk2);
        emitExt(msrc.ext);
      }
      return;
    }

    // ADDQ / SUBQ
    if (mnem === 'ADDQ' || mnem === 'SUBQ') {
      var qdata = parseExpression(ops[0].replace(/^#/, ''), symbols, secIdx, pc, pass).value & 7;
      var qea = ea(ops[1], 2, sz);
      emitWord((mnem === 'ADDQ' ? 0x5000 : 0x5100) | (qdata << 9) | (sizeBits00(sz) << 6) | (qea.mode << 3) | qea.reg);
      emitExt(qea.ext); return;
    }

    // ADDI / SUBI / CMPI / ANDI / ORI / EORI
    if (mnem === 'ADDI' || mnem === 'SUBI' || mnem === 'CMPI' || mnem === 'ANDI' || mnem === 'ORI' || mnem === 'EORI') {
      var immBase = { ORI: 0x0000, ANDI: 0x0200, SUBI: 0x0400, ADDI: 0x0600, EORI: 0x0a00, CMPI: 0x0c00 }[mnem];
      var iv = ea(ops[0], 2, sz);
      var idst = ea(ops[1], 2 + extBytes(iv), sz);
      emitWord(immBase | (sizeBits00(sz) << 6) | (idst.mode << 3) | idst.reg);
      emitExt(iv.ext);
      emitExt(idst.ext);
      return;
    }

    // ADD / ADDA / SUB / SUBA / CMP / CMPA / AND / OR / EOR
    if (mnem === 'ADD' || mnem === 'ADDA' || mnem === 'SUB' || mnem === 'SUBA' || mnem === 'CMP' || mnem === 'CMPA' || mnem === 'AND' || mnem === 'OR' || mnem === 'EOR') {
      if (ops[0].trim()[0] === '#' && mnem !== 'ADDA' && mnem !== 'SUBA' && mnem !== 'CMPA') {
        var rD = parseReg(ops[1]);
        if (!rD || rD.kind === 'D') {
          var equiv = mnem + 'I';
          assembleInstruction(equiv, sizeChar, sz, ops, symbols, secIdx, pc, pass, emitWord, emitExt, cpuTarget);
          return;
        }
      }
      var s0 = ea(ops[0], 2, sz);
      var d0 = ea(ops[1], 2, sz);
      if (d0.mode === 1) { // An destination -> ADDA/SUBA/CMPA
        var abase = (mnem === 'ADD' || mnem === 'ADDA') ? 0xd0c0 : ((mnem === 'SUB' || mnem === 'SUBA') ? 0x90c0 : 0xb0c0);
        var wl0 = sz === 4 ? 1 : 0;
        emitWord(abase | (d0.reg << 9) | (wl0 << 8) | (s0.mode << 3) | s0.reg);
        emitExt(s0.ext); return;
      }
      var opBase = (mnem === 'ADD' ? 0xd000 : (mnem === 'SUB' ? 0x9000 : (mnem === 'CMP' ? 0xb000 : (mnem === 'AND' ? 0xc000 : (mnem === 'OR' ? 0x8000 : 0xb000)))));
      if (d0.mode === 0 && mnem !== 'EOR') {
        emitWord(opBase | (d0.reg << 9) | (sizeBits00(sz) << 6) | (s0.mode << 3) | s0.reg);
        emitExt(s0.ext); return;
      } else {
        // Dn -> <ea> (including EOR)
        var dreg = s0.reg;
        var dstEa = ea(ops[1], 2, sz);
        emitWord(opBase | (dreg << 9) | 0x0100 | (sizeBits00(sz) << 6) | (dstEa.mode << 3) | dstEa.reg);
        emitExt(dstEa.ext); return;
      }
    }

    // MULU / MULS / DIVU / DIVS
    if (mnem === 'MULU' || mnem === 'MULS' || mnem === 'DIVU' || mnem === 'DIVS') {
      var mBase = mnem === 'MULU' ? 0xc0c0 : (mnem === 'MULS' ? 0xc1c0 : (mnem === 'DIVU' ? 0x80c0 : 0x81c0));
      var ms0 = ea(ops[0], 2, 2);
      var md0 = parseReg(ops[1]);
      emitWord(mBase | (md0.num << 9) | (ms0.mode << 3) | ms0.reg);
      emitExt(ms0.ext); return;
    }

    // BTST / BCHG / BCLR / BSET
    if (mnem === 'BTST' || mnem === 'BCHG' || mnem === 'BCLR' || mnem === 'BSET') {
      var bType = mnem === 'BTST' ? 0 : (mnem === 'BCHG' ? 1 : (mnem === 'BCLR' ? 2 : 3));
      if (ops[0].trim()[0] === '#') {
        var bitNum = parseExpression(ops[0].trim().slice(1), symbols, secIdx, pc, pass).value & 0xff;
        var bea = ea(ops[1], 4, 1);
        emitWord(0x0800 | (bType << 6) | (bea.mode << 3) | bea.reg);
        emitWord(bitNum);
        emitExt(bea.ext);
      } else {
        var breg = parseReg(ops[0]).num;
        var bea2 = ea(ops[1], 2, 1);
        emitWord(0x0100 | (breg << 9) | (bType << 6) | (bea2.mode << 3) | bea2.reg);
        emitExt(bea2.ext);
      }
      return;
    }

    // Shifts & Rotates: ASL/ASR/LSL/LSR/ROL/ROR/ROXL/ROXR
    if (/^(AS|LS|ROX|RO)([LR])$/.test(mnem)) {
      var sKind = mnem.slice(0, -1);
      var dir = mnem.slice(-1) === 'L' ? 1 : 0;
      var kCode = sKind === 'AS' ? 0 : (sKind === 'LS' ? 1 : (sKind === 'ROX' ? 2 : 3));
      if (ops.length === 1) {
        var sea1 = ea(ops[0], 2, 2);
        emitWord(0xe0c0 | (kCode << 9) | (dir << 8) | (sea1.mode << 3) | sea1.reg);
        emitExt(sea1.ext);
      } else {
        var dstR = parseReg(ops[1]).num;
        if (ops[0].trim()[0] === '#') {
          var cnt = parseExpression(ops[0].trim().slice(1), symbols, secIdx, pc, pass).value & 7;
          emitWord(0xe000 | (cnt << 9) | (dir << 8) | (sizeBits00(sz) << 6) | (kCode << 3) | dstR);
        } else {
          var cntR = parseReg(ops[0]).num;
          emitWord(0xe020 | (cntR << 9) | (dir << 8) | (sizeBits00(sz) << 6) | (kCode << 3) | dstR);
        }
      }
      return;
    }

    throw new Error('Instruction non supportée : ' + mnem);
  }

  function extBytes(eaObj) {
    var total = 0;
    for (var i = 0; i < eaObj.ext.length; i++) total += eaObj.ext[i].size;
    return total;
  }

  function buildAmigaHunk(sections) {
    var out = [];
    function pushU32(v) {
      out.push((v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff);
    }

    // HUNK_HEADER (0x3F3)
    pushU32(0x3f3);
    pushU32(0); // no resident library names
    pushU32(sections.length);
    pushU32(0); // first hunk
    pushU32(sections.length - 1); // last hunk
    for (var i = 0; i < sections.length; i++) {
      var longs = Math.ceil(sections[i].bytes.length / 4);
      var memFlag = sections[i].mem === 1 ? 0x40000000 : (sections[i].mem === 2 ? 0x80000000 : 0);
      pushU32((longs | memFlag) >>> 0);
    }

    for (var s = 0; s < sections.length; s++) {
      var sec = sections[s];
      var longs = Math.ceil(sec.bytes.length / 4);
      var hunkId = sec.type === 'DATA' ? 0x3ea : (sec.type === 'BSS' ? 0x3eb : 0x3e9);
      pushU32(hunkId);
      pushU32(longs);
      if (hunkId !== 0x3eb) {
        for (var b = 0; b < longs * 4; b++) {
          out.push(b < sec.bytes.length ? sec.bytes[b] : 0);
        }
      }

      // HUNK_RELOC32 (0x3EC) si relocations
      if (sec.relocs.length > 0) {
        var byTarget = {};
        for (var r = 0; r < sec.relocs.length; r++) {
          var t = sec.relocs[r].targetSec;
          if (!byTarget[t]) byTarget[t] = [];
          byTarget[t].push(sec.relocs[r].offset);
        }
        pushU32(0x3ec);
        for (var tgt in byTarget) {
          var offs = byTarget[tgt];
          pushU32(offs.length);
          pushU32(parseInt(tgt, 10));
          for (var k = 0; k < offs.length; k++) pushU32(offs[k]);
        }
        pushU32(0);
      }
      pushU32(0x3f2); // HUNK_END
    }
    return new Uint8Array(out);
  }

  return {
    assemble: assemble
  };
})();
