/* adf.js – AmigaDOS ADF disk image parser. No DOM dependencies.
 *
 * Supports OFS and FFS (+ International variants), DD disks only (901,120 bytes).
 *
 * Block layout (512-byte blocks, big-endian):
 *   Root block  : total / 2  (= 880 for a standard DD disk)
 *   Hash table  : 72 slots at byte offset 24 of any dir/root block
 *   Data-block table in file headers: 72 slots, filled top-down
 *     slot[71] = 1st data block, highSeq (offset 8) = valid count
 *   OFS data blocks: 24-byte header, data payload starts at byte 24
 *   FFS data blocks: raw 512 bytes
 *   Date epoch  : 1 Jan 1978 00:00:00 UTC
 */
'use strict';

class ADFDisk {
  constructor(buffer) {
    this.buf    = buffer;
    this.u8     = new Uint8Array(buffer);
    this.dv     = new DataView(buffer);
    this.BS     = 512;                              // bytes per block
    this.total  = Math.floor(buffer.byteLength / 512);

    this.isFFS      = false;
    this.isIntl     = false;
    this.isDirCache = false;
    this.diskName   = 'Unnamed';
    this.rootBlock  = 0;
  }

  /* ── Low-level readers ───────────────────────────────────────── */

  u32(off)      { return this.dv.getUint32(off, false); }
  i32(off)      { return this.dv.getInt32 (off, false); }
  u8b(off)      { return this.u8[off]; }
  blockOff(n)   { return n * this.BS; }            // block number → byte offset

  str(off, len) {
    let s = '';
    for (let i = 0; i < len; i++) {
      const c = this.u8[off + i];
      if (!c) break;
      s += String.fromCharCode(c);
    }
    return s;
  }

  /* ── Parse boot + root block ─────────────────────────────────── */

  parse() {
    if (this.buf.byteLength !== 901120)
      throw new Error(
        'This does not look like a standard DD ADF file.\n' +
        'Only 880 KB double-density disk images (901,120 bytes) are supported.'
      );
    return this._parseFSRoot();
  }

  /* Reads the AmigaDOS boot block flags and locates the root block.
   * Called by parse() for ADF files, and directly by HDFDisk for HDF partitions. */
  _parseFSRoot() {
    if (this.u8[0] !== 0x44 || this.u8[1] !== 0x4F || this.u8[2] !== 0x53) {
      // Try to give a helpful hint about what the disk actually is
      const sig = String.fromCharCode(this.u8[0], this.u8[1], this.u8[2], this.u8[3]);
      let hint = '';
      if (sig.startsWith('PFS'))
        hint = 'The disk uses the Professional File System (PFS), which is not supported.';
      else if (sig.startsWith('SFS'))
        hint = 'The disk uses the Smart File System (SFS), which is not supported.';
      else if (sig.startsWith('muFS') || sig.startsWith('muF'))
        hint = 'The disk uses muFS (multi-user AmigaDOS), which is not supported.';
      else
        hint = 'This looks like a non-filing-system disk — a bootloaded game or demo.\n' +
               'Such disks have a custom boot block and no directory structure to browse.';
      throw new Error('This disk does not carry an AmigaDOS filesystem.\n' + hint);
    }

    const flags     = this.u8[3];
    this.isFFS      = !!(flags & 1);
    this.isIntl     = !!(flags & 2);
    this.isDirCache = !!(flags & 4);

    this.rootBlock  = Math.floor(this.total / 2);
    const rb        = this.blockOff(this.rootBlock);

    const rbType    = this.i32(rb);
    const rbSubType = this.i32(rb + 508);
    if (rbType !== 2 || rbSubType !== 1) {
      // Boot block says "DOS" but the root block isn't a valid filesystem root.
      // This is common with game/demo disks that put a DOS signature in the boot
      // block but write a custom loader — there is no real filesystem to browse.
      const fsType = this.isFFS ? 'FFS' : 'OFS';
      throw new Error(
        `The boot block claims to be AmigaDOS (${fsType}) but the root block at block ` +
        `${this.rootBlock} is not a valid filesystem root ` +
        `(type=${rbType}, subtype=${rbSubType}).\n` +
        'This is typical of a bootloaded game or demo that uses the DOS signature\n' +
        'without actually formatting a filesystem. There are no files to browse.'
      );
    }

    const nameLen = Math.min(this.u8b(rb + 432), 30);
    this.diskName = this.str(rb + 433, nameLen) || 'Unnamed';
    return this;
  }

  /* ── Free block count (reads the allocation bitmap) ─────────── */

  countFreeBlocks() {
    const rb = this.blockOff(this.rootBlock);
    let free       = 0;
    let found      = false;
    let blockStart = 0;   // block number of the first bit in the current 32-bit long

    // bm_pages[0..24] start at root block offset 316 (right after bm_flag at 312)
    for (let i = 0; i < 25; i++) {
      const bmBlock = this.u32(rb + 316 + i * 4);
      if (!bmBlock || bmBlock < 2 || bmBlock >= this.total) break;

      found = true;
      const base = this.blockOff(bmBlock);

      // Each bitmap block: 4-byte checksum, then 127 LONGs (bit n = block n is free)
      for (let j = 0; j < 127; j++) {
        if (blockStart >= this.total) break;   // past the end of the disk — stop

        let word = this.u32(base + 4 + j * 4);

        // Mask out bits that correspond to block numbers beyond the disk size.
        // This prevents phantom free-block counts from unused bitmap area.
        const validBits = this.total - blockStart;
        if (validBits < 32) {
          word &= (1 << validBits) - 1;
        }

        // Popcount: every set bit represents one free block
        let w = word >>> 0;
        while (w) { free += w & 1; w >>>= 1; }

        blockStart += 32;
      }
    }

    // Clamp to the actual usable range (can't be more than disk minus boot + root)
    return found ? Math.min(free, this.total - 3) : null;
  }

  /* ── Directory listing ───────────────────────────────────────── */

  listDir(blockNum) {
    if (blockNum < 2 || blockNum >= this.total) return [];

    const base    = this.blockOff(blockNum);
    const entries = [];

    for (let slot = 0; slot < 72; slot++) {
      try {
        let   chain = this.i32(base + 24 + slot * 4);
        const seen  = new Set();
        while (chain > 1 && chain < this.total && !seen.has(chain)) {
          seen.add(chain);
          const entry = this._parseEntry(chain);
          if (entry) entries.push(entry);
          chain = this.i32(this.blockOff(chain) + 496);
        }
      } catch { /* skip corrupt hash slot */ }
    }

    entries.sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      return a.name.toLowerCase().localeCompare(b.name.toLowerCase());
    });
    return entries;
  }

  _parseEntry(bNum) {
    try {
      if (bNum < 2 || bNum >= this.total) return null;

      const base  = this.blockOff(bNum);
      const ptype = this.i32(base);
      const stype = this.i32(base + 508);

      if (ptype !== 2) return null;                 // must be T_SHORT

      const isDir  = stype ===  2;                  // ST_USERDIR
      const isFile = stype === -3;                  // ST_FILE
      if (!isDir && !isFile) return null;

      const nameLen    = Math.min(this.u8b(base + 432), 30);
      if (!nameLen) return null;

      const commentLen = Math.min(this.u8b(base + 328), 79);

      return {
        blockNum:   bNum,
        name:       this.str(base + 433, nameLen),
        isDir,
        isFile,
        size:       isFile ? this.u32(base + 324) : 0,
        days:       this.u32(base + 420),
        mins:       this.u32(base + 424),
        ticks:      this.u32(base + 428),
        protection: this.u32(base + 320),
        comment:    commentLen ? this.str(base + 329, commentLen) : '',
      };
    } catch { return null; }
  }

  /* ── File reading ────────────────────────────────────────────── */

  readFile(fileHeaderBlock) {
    const badBlocks = [];
    try {
      if (fileHeaderBlock < 2 || fileHeaderBlock >= this.total)
        return { data: new Uint8Array(0), badBlocks };

      const hb       = this.blockOff(fileHeaderBlock);

      // Verify the file-header block checksum.
      if (!this._verifyChecksum(hb)) badBlocks.push(fileHeaderBlock);

      const rawSize  = this.u32(hb + 324);
      const fileSize = Math.min(rawSize, this.total * this.BS); // guard against corrupt headers
      if (!fileSize) return { data: new Uint8Array(0), badBlocks };

      const out    = new Uint8Array(fileSize);
      let   pos    = 0;
      const { blocks, badExtBlocks } = this._collectDataBlocks(fileHeaderBlock);
      badBlocks.push(...badExtBlocks);

      for (const dbNum of blocks) {
        if (pos >= fileSize) break;
        if (dbNum < 2 || dbNum >= this.total) continue;
        try {
          const db = this.blockOff(dbNum);
          if (this.isFFS) {
            // FFS data blocks are raw — no checksum to verify.
            const n = Math.min(this.BS, fileSize - pos);
            out.set(this.u8.subarray(db, db + n), pos);
            pos += n;
          } else {
            // OFS: 24-byte block header with checksum at offset 20, data payload follows.
            if (!this._verifyChecksum(db)) badBlocks.push(dbNum);
            const dataLen = Math.min(this.u32(db + 12), 488);
            const n       = Math.min(dataLen, fileSize - pos);
            if (n > 0) {
              out.set(this.u8.subarray(db + 24, db + 24 + n), pos);
              pos += n;
            }
          }
        } catch { /* leave this block as zeroes and continue */ }
      }
      return { data: out, badBlocks };
    } catch { return { data: new Uint8Array(0), badBlocks }; }
  }

  _collectDataBlocks(headerBlock) {
    const HASH_SLOTS   = 72;
    const blocks       = [];
    const badExtBlocks = [];
    let   current      = headerBlock;
    const visited      = new Set();
    let   first        = true;

    try {
      while (current > 1 && current < this.total && !visited.has(current)) {
        visited.add(current);
        const blockNum = current;
        const b        = this.blockOff(current);

        // highSeq can be corrupt on protection-copied disks — clamp it
        const highSeq = Math.min(Math.max(this.i32(b + 8), 0), HASH_SLOTS);
        for (let i = 0; i < highSeq; i++) {
          const blk = this.i32(b + 24 + (HASH_SLOTS - 1 - i) * 4);
          if (blk > 1 && blk < this.total) blocks.push(blk);
        }

        const ext = this.i32(b + 504);
        current   = (ext > 1 && ext < this.total) ? ext : 0;

        // Check checksum of extension blocks (skip the first/header block — readFile handles that).
        if (!first && !this._verifyChecksum(b)) badExtBlocks.push(blockNum);
        first = false;
      }
    } catch { /* return whatever was collected */ }

    return { blocks, badExtBlocks };
  }

  /* Returns the header block + all data blocks for a file. */
  fileBlocks(headerBlock) {
    try {
      return { header: headerBlock, data: this._collectDataBlocks(headerBlock).blocks };
    } catch {
      return { header: headerBlock, data: [] };
    }
  }

  /* Verifies the standard AmigaDOS block checksum: sum of all 128 LONGs must equal 0. */
  _verifyChecksum(base) {
    try {
      let sum = 0;
      for (let i = 0; i < 128; i++) sum = (sum + this.i32(base + i * 4)) | 0;
      return sum === 0;
    } catch { return false; }
  }

  /* Traverses the entire live filesystem and verifies the checksum of every block
   * that carries one: root, bitmap pages, directory blocks, file header blocks,
   * file extension blocks, and — for OFS — data blocks (FFS data blocks are raw
   * with no checksum field and are therefore skipped).
   * Returns { checked: <number of blocks tested>, bad: [<block numbers>],
   *           corruptFileHeaders: Set<blockNum> — file header blocks whose file
   *           has at least one block with a failed checksum }. */
  verifyDisk() {
    const bad     = [];
    const checked = new Set();
    const corruptFileHeaders = new Set();

    const check = (bn) => {
      if (bn < 2 || bn >= this.total || checked.has(bn)) return false;
      checked.add(bn);
      const ok = this._verifyChecksum(this.blockOff(bn));
      if (!ok) bad.push(bn);
      return !ok; // returns true if block is bad
    };

    try {
      // Root block and bitmap blocks
      check(this.rootBlock);
      const rb = this.blockOff(this.rootBlock);
      for (let i = 0; i < 25; i++) {
        const bm = this.u32(rb + 316 + i * 4);
        if (!bm || bm < 2 || bm >= this.total) break;
        check(bm);
      }

      // Walk the live directory tree
      const queue   = [this.rootBlock];
      const visited = new Set();
      while (queue.length) {
        const dir = queue.shift();
        if (visited.has(dir)) continue;
        visited.add(dir);

        try {
          for (const e of this.listDir(dir)) {
            if (e.isDir) {
              check(e.blockNum);
              queue.push(e.blockNum);
            } else {
              // Walk the header → extension chain; check each block.
              // For OFS also check every data block (FFS data blocks have no checksum).
              const HASH_SLOTS  = 72;
              const fileHeader  = e.blockNum;
              let   fileHasBad  = false;
              let   cur         = fileHeader;
              const seen        = new Set();
              while (cur > 1 && cur < this.total && !seen.has(cur)) {
                seen.add(cur);
                if (check(cur)) fileHasBad = true;
                const b       = this.blockOff(cur);
                const highSeq = Math.min(Math.max(this.i32(b + 8), 0), HASH_SLOTS);
                if (!this.isFFS) {
                  for (let i = 0; i < highSeq; i++) {
                    const blk = this.i32(b + 24 + (HASH_SLOTS - 1 - i) * 4);
                    if (blk > 1 && blk < this.total && check(blk)) fileHasBad = true;
                  }
                }
                const ext = this.i32(b + 504);
                cur = (ext > 1 && ext < this.total) ? ext : 0;
              }
              if (fileHasBad) corruptFileHeaders.add(fileHeader);
            }
          }
        } catch { /* skip unreadable directory */ }
      }
    } catch { /* return whatever was gathered */ }

    return { checked: checked.size, bad, corruptFileHeaders };
  }

  /* Builds a Set of every block number currently claimed by the live filesystem.
   * Always includes boot blocks, root block, and all bitmap page blocks. */
  _buildActiveBlockSet() {
    const active  = new Set([0, 1, this.rootBlock]);

    // Protect bitmap page blocks — on corrupt disks these may be marked free
    const rb = this.blockOff(this.rootBlock);
    for (let i = 0; i < 25; i++) {
      const bm = this.u32(rb + 316 + i * 4);
      if (!bm || bm < 2 || bm >= this.total) break;
      active.add(bm);
    }

    const visited = new Set();
    const queue   = [this.rootBlock];

    while (queue.length) {
      const dir = queue.shift();
      if (visited.has(dir)) continue;
      visited.add(dir);
      active.add(dir);

      try {
        for (const e of this.listDir(dir)) {
          active.add(e.blockNum);
          if (e.isDir) {
            queue.push(e.blockNum);
          }
          if (e.isFile) {
            try {
              for (const b of this._collectDataBlocks(e.blockNum).blocks) active.add(b);
            } catch { /* skip unreadable file */ }
          }
        }
      } catch { /* skip corrupt directory */ }
    }
    return active;
  }

  /* Returns a Set of every block that must be preserved for a valid disk image:
   * boot blocks, root block, bitmap page blocks, and for every live file its
   * header block + all extension blocks + all data blocks. */
  liveBlockSet() {
    const keep = new Set([0, 1, this.rootBlock]);

    // Add all bitmap page blocks listed in the root block (offset 316)
    const rb = this.blockOff(this.rootBlock);
    for (let i = 0; i < 25; i++) {
      const bm = this.u32(rb + 316 + i * 4);
      if (!bm || bm < 2 || bm >= this.total) break;
      keep.add(bm);
    }

    // Walk the filesystem tree
    const visited = new Set();
    const queue   = [this.rootBlock];

    while (queue.length) {
      const dir = queue.shift();
      if (visited.has(dir)) continue;
      visited.add(dir);
      keep.add(dir);

      try {
        for (const e of this.listDir(dir)) {
          keep.add(e.blockNum);
          if (e.isDir) {
            queue.push(e.blockNum);
          }
          if (e.isFile) {
            // Walk file header → extension blocks → data blocks
            let current = e.blockNum;
            const seen  = new Set();
            while (current > 1 && current < this.total && !seen.has(current)) {
              seen.add(current);
              keep.add(current);   // file header or extension block
              try {
                const b       = this.blockOff(current);
                const highSeq = Math.min(Math.max(this.i32(b + 8), 0), 72);
                for (let i = 0; i < highSeq; i++) {
                  const blk = this.i32(b + 24 + (72 - 1 - i) * 4);
                  if (blk > 1 && blk < this.total) keep.add(blk);  // data block
                }
                const ext = this.i32(b + 504);
                current   = (ext > 1 && ext < this.total) ? ext : 0;
              } catch { break; }
            }
          }
        }
      } catch { /* skip corrupt directory */ }
    }

    return keep;
  }

  /* Returns 'full', 'partial', or 'none' based on how many of the deleted
   * file's data blocks are still unclaimed by the live filesystem. */
  _checkRecovery(headerBlock, activeBlocks) {
    try {
      const fileSize = this.u32(this.blockOff(headerBlock) + 324);
      if (fileSize === 0) return 'full';

      const { blocks: dataBlocks } = this._collectDataBlocks(headerBlock);
      if (!dataBlocks.length) return 'none';

      const overwritten = dataBlocks.filter(b => activeBlocks.has(b)).length;
      if (overwritten === 0)               return 'full';
      if (overwritten < dataBlocks.length) return 'partial';
      return 'none';
    } catch { return 'partial'; }
  }

  /* Stamps isDeleted + recoverable onto an entry in-place and returns it. */
  _markDeleted(entry, blockNum, activeBlocks) {
    entry.isDeleted   = true;
    entry.recoverable = entry.isFile
      ? this._checkRecovery(blockNum, activeBlocks)
      : (activeBlocks.has(blockNum) ? 'none' : 'full');
    return entry;
  }

  /* Scans every block for deleted file/dir candidates whose parent = dirBlock. */
  listDeletedFiles(dirBlock) {
    const activeBlocks = this._buildActiveBlockSet();
    const liveBlocks   = new Set(this.listDir(dirBlock).map(e => e.blockNum));
    const deleted      = [];

    for (let bn = 2; bn < this.total; bn++) {
      if (liveBlocks.has(bn)) continue;
      try {
        const base  = this.blockOff(bn);
        const stype = this.i32(base + 508);

        if (this.i32(base)       !== 2)            continue; // must be T_SHORT
        if (stype !== -3 && stype !== 2)           continue; // ST_FILE or ST_USERDIR
        if (this.i32(base + 4)   !== bn)           continue; // header_key must be self-referential
        if (this.i32(base + 500) !== dirBlock)     continue; // parent must match
        if (!this._verifyChecksum(base))           continue;

        const entry = this._parseEntry(bn);
        if (entry) deleted.push(this._markDeleted(entry, bn, activeBlocks));
      } catch { /* skip unreadable block */ }
    }

    deleted.sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      return a.name.toLowerCase().localeCompare(b.name.toLowerCase());
    });
    return deleted;
  }

  /* Lists the surviving contents of a deleted directory.
   * Reads whatever remains in its hash table, then does an orphan scan
   * for entries whose parent points here but aren't in the hash table. */
  listDeletedDirContents(dirBlock) {
    const activeBlocks = this._buildActiveBlockSet();
    const entries      = [];
    const seen         = new Set();

    // The hash table may still be intact even after deletion
    try {
      for (const e of this.listDir(dirBlock)) {
        entries.push(this._markDeleted(e, e.blockNum, activeBlocks));
        seen.add(e.blockNum);
      }
    } catch { /* hash table unreadable, proceed to orphan scan */ }

    // Orphan scan: check every block for entries that claim this dir as parent
    for (let bn = 2; bn < this.total; bn++) {
      if (seen.has(bn)) continue;
      try {
        const base  = this.blockOff(bn);
        const stype = this.i32(base + 508);

        if (this.i32(base)       !== 2)        continue;
        if (stype !== -3 && stype !== 2)       continue;
        if (this.i32(base + 4)   !== bn)       continue;
        if (this.i32(base + 500) !== dirBlock) continue;
        if (!this._verifyChecksum(base))       continue;

        const entry = this._parseEntry(bn);
        if (entry) {
          entries.push(this._markDeleted(entry, bn, activeBlocks));
          seen.add(bn);
        }
      } catch { /* skip */ }
    }

    entries.sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      return a.name.toLowerCase().localeCompare(b.name.toLowerCase());
    });
    return entries;
  }

  /* Walks the full directory tree and returns block info for every live file. */
  allFileBlocks() {
    const results = [];
    const visited = new Set();
    const queue   = [this.rootBlock];

    while (queue.length) {
      const dir = queue.shift();
      if (visited.has(dir)) continue;
      visited.add(dir);

      try {
        for (const entry of this.listDir(dir)) {
          if (entry.isDir) {
            queue.push(entry.blockNum);
          }
          if (entry.isFile) {
            try {
              const fb = this.fileBlocks(entry.blockNum);
              results.push({ header: fb.header, data: fb.data, name: entry.name });
            } catch { /* skip unreadable file */ }
          }
        }
      } catch { /* skip corrupt directory */ }
    }
    return results;
  }

  /* ── Add file ────────────────────────────────────────────────── */

  /* Convert a JS Date to an Amiga date triplet [days, mins, ticks].
   * Uses local time so the stored timestamp matches the user's clock. */
  _jsDateToAmiga(date) {
    // Compare local midnights to count whole days correctly across DST
    const localMidnight = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    const amigaMidnight = new Date(1978, 0, 1);
    const elapsedMs     = localMidnight.getTime() - amigaMidnight.getTime();
    if (elapsedMs < 0) return [0, 0, 0];
    const days  = Math.round(elapsedMs / 86400000); // round handles DST ±1h edge cases
    const mins  = date.getHours() * 60 + date.getMinutes();
    const ticks = date.getSeconds() * 50;
    return [days, mins, ticks];
  }

  /* Return a sorted array of all free block numbers from the bitmap. */
  _getFreeBlocksFromBitmap() {
    const free = [];
    const rb   = this.blockOff(this.rootBlock);
    let blockStart = 0;
    for (let i = 0; i < 25; i++) {
      const bmBlock = this.u32(rb + 316 + i * 4);
      if (!bmBlock || bmBlock < 2 || bmBlock >= this.total) break;
      const base = this.blockOff(bmBlock);
      for (let j = 0; j < 127; j++) {
        if (blockStart >= this.total) break;
        const word = this.u32(base + 4 + j * 4);
        for (let bit = 0; bit < 32; bit++) {
          const bn = blockStart + bit;
          if (bn >= this.total) break;
          if ((word >>> bit) & 1) free.push(bn);
        }
        blockStart += 32;
      }
    }
    return free; // naturally sorted ascending
  }

  /* Return a Set of block numbers that appear to belong to deleted files/dirs. */
  _getDeletedBlockSet() {
    const deletedBlocks = new Set();
    const liveBlocks    = this._buildActiveBlockSet();
    for (let blockNum = 2; blockNum < this.total; blockNum++) {
      if (liveBlocks.has(blockNum)) continue;
      try {
        const base = this.blockOff(blockNum);
        if (this.i32(base)         !== 2)        continue; // must be T_SHORT
        if (this.i32(base + 4)     !== blockNum) continue; // self-referential header_key
        if (!this._verifyChecksum(base))          continue;
        const secondaryType = this.i32(base + 508);
        if (secondaryType === -3) { // deleted file — collect header + ext + data blocks
          for (const b of this._collectAllFileBlocks(blockNum)) deletedBlocks.add(b);
        } else if (secondaryType === 2) { // deleted directory block
          deletedBlocks.add(blockNum);
        }
      } catch { /* skip unreadable block */ }
    }
    return deletedBlocks;
  }

  /* Find the first contiguous run of ≥ count blocks in a sorted array.
   * Returns exactly `count` blocks, or [] if no run is long enough. */
  _pickContiguous(count, sortedBlocks) {
    if (sortedBlocks.length < count) return [];
    let runStart = 0;
    for (let i = 1; i <= sortedBlocks.length; i++) {
      const runEnded = i === sortedBlocks.length ||
                       sortedBlocks[i] !== sortedBlocks[i - 1] + 1;
      if (runEnded) {
        if (i - runStart >= count) return sortedBlocks.slice(runStart, runStart + count);
        runStart = i;
      }
    }
    return [];
  }

  /* Allocate `count` free blocks using a three-tier strategy:
   *  1. Contiguous run from blocks NOT belonging to deleted files (preserves recovery)
   *  2. Contiguous run from any safe-free blocks
   *  3. Non-contiguous: fresh blocks first, then deleted-file blocks
   *
   * "Safe" blocks exclude live/system blocks that the bitmap may incorrectly
   * report as free on corrupt disks (e.g. the bitmap page block itself). */
  _allocateBlocks(count) {
    if (count === 0) return [];

    const allFree    = this._getFreeBlocksFromBitmap();
    const liveBlocks = this._buildActiveBlockSet();  // includes bitmap page blocks

    // Exclude any block the live filesystem already owns (handles bitmap corruption)
    const freeBlocks = allFree.filter(b => !liveBlocks.has(b));

    if (freeBlocks.length < count) {
      const needed    = `${count} block${count !== 1 ? 's' : ''}`;
      const available = `${freeBlocks.length} free block${freeBlocks.length !== 1 ? 's' : ''}`;
      throw new Error(`Not enough free disk space — ${needed} needed, only ${available} available.`);
    }

    const deletedBlocks = this._getDeletedBlockSet();
    const freshBlocks   = freeBlocks.filter(b => !deletedBlocks.has(b));

    let blocks = this._pickContiguous(count, freshBlocks); // 1. contiguous fresh
    if (blocks.length === count) return blocks;

    blocks = this._pickContiguous(count, freeBlocks);      // 2. contiguous any
    if (blocks.length === count) return blocks;

    const staleBlocks = freeBlocks.filter(b => deletedBlocks.has(b)); // 3. scatter: fresh first
    return [...freshBlocks, ...staleBlocks].slice(0, count);
  }

  /* Mark a block as allocated (bit = 0) in the bitmap and fix checksum. */
  _allocBlockInBitmap(blockNum) {
    if (blockNum < 2 || blockNum >= this.total) return;
    const rb          = this.blockOff(this.rootBlock);
    const bitsPerPage = 127 * 32;
    const pageIdx     = Math.floor(blockNum / bitsPerPage);
    const bitInPage   = blockNum % bitsPerPage;
    const longIdx     = Math.floor(bitInPage / 32);
    const bitIdx      = bitInPage % 32;
    const bmBlock = this.u32(rb + 316 + pageIdx * 4);
    if (!bmBlock || bmBlock < 2 || bmBlock >= this.total) return;
    const bmBase      = this.blockOff(bmBlock);
    const wordOffset  = bmBase + 4 + longIdx * 4;
    const currentWord = this.u32(wordOffset);
    const newWord     = (currentWord & ~(1 << bitIdx)) >>> 0;
    this.dv.setUint32(wordOffset, newWord, false);
    this._recalcBlockChecksum(bmBase, 0);
  }

  /* Write an FFS data block (raw 512 bytes, no header). */
  _writeFfsDataBlock(blockNum, data) {
    const base = this.blockOff(blockNum);
    this.u8.fill(0, base, base + this.BS);
    this.u8.set(data, base);
  }

  /* Write an OFS data block with its 24-byte header. */
  _writeOfsDataBlock(blockNum, seqNum, headerBlock, data, nextDataBlock) {
    const base = this.blockOff(blockNum);
    this.u8.fill(0, base, base + this.BS);
    this.dv.setInt32(base,      8,             false); // T_DATA = 8
    this.dv.setInt32(base +  4, headerBlock,   false); // header_key
    this.dv.setInt32(base +  8, seqNum,        false); // seq_num (1-based)
    this.dv.setInt32(base + 12, data.length,   false); // data_size
    this.dv.setInt32(base + 16, nextDataBlock, false); // next_data (0 if last)
    this.u8.set(data, base + 24);                      // payload (up to 488 bytes)
    this._recalcBlockChecksum(base, 5);
  }

  /* Write a file extension block (carries overflow data block pointers). */
  _writeExtBlock(blockNum, fileHeaderBlock, dataBlockNums, nextExtBlock) {
    const base    = this.blockOff(blockNum);
    const highSeq = dataBlockNums.length;
    this.u8.fill(0, base, base + this.BS);
    this.dv.setInt32(base,       16,             false); // T_LIST = 16
    this.dv.setInt32(base +   4, blockNum,       false); // header_key (self)
    this.dv.setInt32(base +   8, highSeq,        false); // high_seq
    for (let i = 0; i < highSeq; i++)
      this.dv.setInt32(base + 24 + (71 - i) * 4, dataBlockNums[i], false);
    this.dv.setInt32(base + 500, fileHeaderBlock, false); // parent
    this.dv.setInt32(base + 504, nextExtBlock,    false); // extension (next or 0)
    this.dv.setInt32(base + 508, -3,              false); // ST_FILE
    this._recalcBlockChecksum(base, 5);
  }

  /* Write a file header block.
   * dataBlockNums: the first ≤72 data block numbers for this header's table.
   * firstExtBlock: block number of first extension block (0 if none). */
  _writeFileHeader(blockNum, filename, fileSize, dataBlockNums, firstExtBlock, parentBlock) {
    const base    = this.blockOff(blockNum);
    const highSeq = dataBlockNums.length;
    this.u8.fill(0, base, base + this.BS);
    this.dv.setInt32(base,       2,          false); // T_SHORT = 2
    this.dv.setInt32(base +   4, blockNum,   false); // header_key (self)
    this.dv.setInt32(base +   8, highSeq,    false); // high_seq
    if (!this.isFFS && dataBlockNums.length > 0)
      this.dv.setInt32(base + 12, dataBlockNums[0], false); // first_data (OFS only)
    for (let i = 0; i < highSeq; i++)
      this.dv.setInt32(base + 24 + (71 - i) * 4, dataBlockNums[i], false);
    this.dv.setUint32(base + 320, 0,        false); // protection (----rwed)
    this.dv.setUint32(base + 324, fileSize, false); // byte_size
    const [days, mins, ticks] = this._jsDateToAmiga(new Date());
    this.dv.setUint32(base + 420, days,  false);
    this.dv.setUint32(base + 424, mins,  false);
    this.dv.setUint32(base + 428, ticks, false);
    const nameLen = Math.min(filename.length, 30);
    this.dv.setUint8(base + 432, nameLen);
    for (let i = 0; i < nameLen; i++)
      this.dv.setUint8(base + 433 + i, filename.charCodeAt(i) & 0xff);
    // hash_chain (offset 496) left 0 — set by _addToHashChain
    this.dv.setInt32(base + 500, parentBlock,   false); // parent
    this.dv.setInt32(base + 504, firstExtBlock, false); // extension (0 if none)
    this.dv.setInt32(base + 508, -3,            false); // ST_FILE
    this._recalcBlockChecksum(base, 5);
  }

  /* Link a newly written entry into the parent directory's hash chain. */
  _addToHashChain(parentBlock, entryBlock) {
    const parentBase = this.blockOff(parentBlock);
    const entryBase  = this.blockOff(entryBlock);
    const nameLen    = Math.min(this.u8b(entryBase + 432), 30);
    const name       = this.str(entryBase + 433, nameLen);
    const slot       = this._hashName(name);
    const slotOff    = parentBase + 24 + slot * 4;
    const oldHead    = this.dv.getInt32(slotOff, false);
    this.dv.setInt32(entryBase + 496, oldHead,     false); // chain → old head
    this.dv.setInt32(slotOff,         entryBlock,  false); // slot  → new entry
    this._recalcBlockChecksum(entryBase,  5); // re-sign entry (chain changed)
    this._recalcBlockChecksum(parentBase, 5); // re-sign parent (hash table changed)
  }

  /* Add a file to the disk under parentBlock.
   * filename: Amiga filename (max 30 chars, no '/' or ':').
   * fileData: Uint8Array of raw file bytes. */
  addFile(parentBlock, filename, fileData) {
    // ── Validate filename ────────────────────────────────────────
    filename = filename.replace(/[/:\\]/g, '_').substring(0, 30).trim();
    if (!filename) throw new Error('Filename cannot be empty');

    // Check for duplicate name (case-insensitive, AmigaDOS convention)
    const existingEntries = this.listDir(parentBlock);
    const isDuplicate     = existingEntries.some(
      e => e.name.toLowerCase() === filename.toLowerCase()
    );
    if (isDuplicate) throw new Error(`"${filename}" already exists in this directory`);

    const fileSize        = fileData.length;
    const bytesPerBlock   = this.isFFS ? this.BS : 488; // OFS: 512 − 24 header bytes
    const numDataBlocks   = fileSize > 0 ? Math.ceil(fileSize / bytesPerBlock) : 0;
    const PTRS_PER_BLOCK  = 72; // data block pointers per header / ext block
    const numExtBlocks    = numDataBlocks > PTRS_PER_BLOCK
      ? Math.ceil((numDataBlocks - PTRS_PER_BLOCK) / PTRS_PER_BLOCK)
      : 0;
    const totalBlocks = 1 + numExtBlocks + numDataBlocks; // header + extensions + data

    // ── Allocate blocks ──────────────────────────────────────────
    const allocated   = this._allocateBlocks(totalBlocks);
    const headerBlock = allocated[0];
    const extBlocks   = allocated.slice(1, 1 + numExtBlocks);
    const dataBlocks  = allocated.slice(1 + numExtBlocks);

    // Mark every allocated block as used in the bitmap
    for (const b of allocated) this._allocBlockInBitmap(b);

    // ── Write data blocks ────────────────────────────────────────
    for (let i = 0; i < numDataBlocks; i++) {
      const offset        = i * bytesPerBlock;
      const chunk         = fileData.subarray(offset, Math.min(offset + bytesPerBlock, fileSize));
      const nextDataBlock = i + 1 < numDataBlocks ? dataBlocks[i + 1] : 0;
      if (this.isFFS) {
        this._writeFfsDataBlock(dataBlocks[i], chunk);
      } else {
        this._writeOfsDataBlock(dataBlocks[i], i + 1, headerBlock, chunk, nextDataBlock);
      }
    }

    // ── Write extension blocks ───────────────────────────────────
    for (let xi = 0; xi < numExtBlocks; xi++) {
      const sliceStart  = PTRS_PER_BLOCK + xi * PTRS_PER_BLOCK;
      const dataSlice   = dataBlocks.slice(sliceStart, sliceStart + PTRS_PER_BLOCK);
      const nextExtBlock = xi + 1 < numExtBlocks ? extBlocks[xi + 1] : 0;
      this._writeExtBlock(extBlocks[xi], headerBlock, dataSlice, nextExtBlock);
    }

    // ── Write file header ────────────────────────────────────────
    const headerDataPtrs = dataBlocks.slice(0, Math.min(PTRS_PER_BLOCK, numDataBlocks));
    const firstExtBlock  = extBlocks.length > 0 ? extBlocks[0] : 0;
    this._writeFileHeader(
      headerBlock, filename, fileSize, headerDataPtrs, firstExtBlock, parentBlock
    );

    // ── Link into parent directory ───────────────────────────────
    this._addToHashChain(parentBlock, headerBlock);

    return headerBlock;
  }

  /* Create a new empty directory under parentBlock. */
  addDirectory(parentBlock, name) {
    name = name.replace(/[/:\\]/g, '_').substring(0, 30).trim();
    if (!name) throw new Error('Folder name cannot be empty');

    if (this.listDir(parentBlock).some(e => e.name.toLowerCase() === name.toLowerCase()))
      throw new Error(`"${name}" already exists in this directory`);

    const [dirBlock] = this._allocateBlocks(1);
    this._allocBlockInBitmap(dirBlock);

    // Zero the entire block before writing fields
    const base = this.blockOff(dirBlock);
    for (let i = 0; i < this.BS; i += 4) this.dv.setUint32(base + i, 0, false);

    this.dv.setInt32(base,       2,           false); // T_SHORT
    this.dv.setInt32(base + 4,   dirBlock,    false); // header_key (self)

    const [days, mins, ticks] = this._jsDateToAmiga(new Date());
    this.dv.setUint32(base + 420, days,  false);
    this.dv.setUint32(base + 424, mins,  false);
    this.dv.setUint32(base + 428, ticks, false);

    const nameLen = Math.min(name.length, 30);
    this.dv.setUint8(base + 432, nameLen);
    for (let i = 0; i < nameLen; i++)
      this.dv.setUint8(base + 433 + i, name.charCodeAt(i) & 0xff);

    this.dv.setInt32(base + 500, parentBlock, false); // parent
    this.dv.setInt32(base + 508, 2,           false); // ST_USERDIR

    this._recalcBlockChecksum(base, 5);
    this._addToHashChain(parentBlock, dirBlock);

    return dirBlock;
  }

  /* ── Delete entry ────────────────────────────────────────────── */

  /* AmigaDOS directory hash function (hash table size = 72 slots). */
  _hashName(name) {
    let hash = name.length;
    for (let i = 0; i < name.length; i++) {
      let c = name.charCodeAt(i);
      if (c >= 97 && c <= 122) c -= 32; // a–z → A–Z
      hash = (hash * 13 + c) & 0x7ff;
    }
    return hash % 72;
  }

  /* Recalculate an AmigaDOS block checksum so all 128 longs sum to 0.
   * checksumLongIdx: position of the checksum long (5 for dir/file, 0 for bitmap). */
  _recalcBlockChecksum(base, checksumLongIdx) {
    const checksumOffset = base + checksumLongIdx * 4;
    this.dv.setUint32(checksumOffset, 0, false);
    let sum = 0;
    for (let i = 0; i < 128; i++) {
      sum = (sum + this.dv.getInt32(base + i * 4, false)) | 0;
    }
    this.dv.setUint32(checksumOffset, (-sum) >>> 0, false);
  }

  /* Recursively re-mark all blocks of a directory's descendants as used in the
   * bitmap. Called after restoring a folder whose children had their blocks freed
   * when the folder was originally deleted. Skips unreadable or already-used blocks. */
  _restoreDescendantBlocks(dirBlock) {
    try {
      for (const entry of this.listDir(dirBlock)) {
        if (entry.isFile) {
          for (const b of this._collectAllFileBlocks(entry.blockNum))
            this._markBlockInBitmap(b);
        } else if (entry.isDir) {
          this._markBlockInBitmap(entry.blockNum);
          this._restoreDescendantBlocks(entry.blockNum);
        }
      }
    } catch { /* skip unreadable entries */ }
  }

  /* Mark a block as used (bit = 0) in the allocation bitmap — inverse of _freeBlockInBitmap. */
  _markBlockInBitmap(blockNum) {
    if (blockNum < 2 || blockNum >= this.total) return;
    const rb          = this.blockOff(this.rootBlock);
    const bitsPerPage = 127 * 32;
    const pageIdx     = Math.floor(blockNum / bitsPerPage);
    const bitInPage   = blockNum % bitsPerPage;
    const longIdx     = Math.floor(bitInPage / 32);
    const bitIdx      = bitInPage % 32;

    const bmBlock = this.u32(rb + 316 + pageIdx * 4);
    if (!bmBlock || bmBlock < 2 || bmBlock >= this.total) return;

    const bmBase     = this.blockOff(bmBlock);
    const wordOffset = bmBase + 4 + longIdx * 4;
    const newWord    = (this.u32(wordOffset) & ~(1 << bitIdx)) >>> 0;
    this.dv.setUint32(wordOffset, newWord, false);
    this._recalcBlockChecksum(bmBase, 0);
  }

  /* Restore a deleted directory block as an empty container:
   * - marks the block used in the bitmap
   * - clears the internal hash table (so no siblings become live accidentally)
   * - re-links it into its (already-live) parent
   * Used when restoring a specific descendant so only the required ancestor
   * folders are brought back, with siblings staying in the deleted-files list. */
  _restoreParentChain(dirBlock) {
    const base  = this.blockOff(dirBlock);
    const ptype = this.dv.getInt32(base,       false);
    const stype = this.dv.getInt32(base + 508, false);

    if (ptype !== 2 || stype !== 2)
      throw new Error('Parent block is not a valid directory');
    if (!this._verifyChecksum(base))
      throw new Error('Parent directory block is corrupt — cannot restore');

    const parentBlock = this.dv.getInt32(base + 500, false);
    if (parentBlock < 2 || parentBlock >= this.total)
      throw new Error('Parent directory has invalid parent reference');

    // Recurse up until we reach a live ancestor
    const activeBlocks = this._buildActiveBlockSet();
    if (parentBlock !== this.rootBlock && !activeBlocks.has(parentBlock))
      this._restoreParentChain(parentBlock);

    // Collision check against live entries in the (now-live) parent
    const entry = this._parseEntry(dirBlock);
    if (!entry) throw new Error('Could not parse parent directory entry');
    if (this.listDir(parentBlock).some(e => e.name.toLowerCase() === entry.name.toLowerCase()))
      throw new Error(`A folder named "${entry.name}" already exists — cannot restore path`);

    // Mark dir block used
    this._markBlockInBitmap(dirBlock);

    // Clear hash table so siblings are NOT automatically visible
    for (let slot = 0; slot < 72; slot++)
      this.dv.setInt32(base + 24 + slot * 4, 0, false);

    // Clear hash_chain, recompute checksum, re-link into parent
    this.dv.setInt32(base + 496, 0, false);
    this._recalcBlockChecksum(base, 5);
    this._addToHashChain(parentBlock, dirBlock);
  }

  /* Restore a previously deleted file or directory.
   * Only safe when all required blocks are still free (recoverable === 'full').
   * If the parent directory is itself deleted, the ancestor chain is restored
   * minimally (empty hash tables) so only the requested entry becomes live. */
  restoreEntry(blockNum) {
    if (blockNum < 2 || blockNum >= this.total)
      throw new Error('Invalid block number');

    const base  = this.blockOff(blockNum);
    const ptype = this.dv.getInt32(base,       false);
    const stype = this.dv.getInt32(base + 508, false);

    if (ptype !== 2) throw new Error('Block is not a valid entry (T_SHORT expected)');

    const isFile = stype === -3;
    const isDir  = stype ===  2;
    if (!isFile && !isDir) throw new Error('Not a file or directory block');

    if (!this._verifyChecksum(base))
      throw new Error('Block checksum is invalid — entry may be corrupt');

    const parentBlock = this.dv.getInt32(base + 500, false);
    if (parentBlock < 2 || parentBlock >= this.total)
      throw new Error('Parent block reference is invalid');

    // If the parent is itself deleted, restore the ancestor chain minimally
    // (each folder is re-linked with a cleared hash table, so siblings stay deleted).
    const activeBlocks = this._buildActiveBlockSet();
    if (parentBlock !== this.rootBlock && !activeBlocks.has(parentBlock))
      this._restoreParentChain(parentBlock);

    // Parent is now live — proceed with normal restore of this entry.
    const entry = this._parseEntry(blockNum);
    if (!entry) throw new Error('Could not parse entry');

    const nameLower = entry.name.toLowerCase();
    if (this.listDir(parentBlock).some(e => e.name.toLowerCase() === nameLower))
      throw new Error(`A file or folder named "${entry.name}" already exists in this directory`);

    // Check that all required blocks are still free, then re-mark them as used
    if (isFile) {
      const allBlocks   = this._collectAllFileBlocks(blockNum);
      const conflicting = allBlocks.filter(b => activeBlocks.has(b));
      if (conflicting.length > 0)
        throw new Error('One or more file blocks have been overwritten — cannot restore safely');
      for (const b of allBlocks) this._markBlockInBitmap(b);
    } else {
      if (activeBlocks.has(blockNum))
        throw new Error('Directory block has been overwritten — cannot restore safely');
      this._markBlockInBitmap(blockNum);
      this._restoreDescendantBlocks(blockNum);
    }

    // Clear hash_chain to avoid dangling links, then re-link into parent
    this.dv.setInt32(base + 496, 0, false);
    this._recalcBlockChecksum(base, 5);
    this._addToHashChain(parentBlock, blockNum);
  }

  /* Mark a block as free (bit = 1) in the allocation bitmap and fix its checksum. */
  _freeBlockInBitmap(blockNum) {
    if (blockNum < 2 || blockNum >= this.total) return;
    const rb          = this.blockOff(this.rootBlock);
    const bitsPerPage = 127 * 32; // 4064 bits per bitmap page
    const pageIdx     = Math.floor(blockNum / bitsPerPage);
    const bitInPage   = blockNum % bitsPerPage;
    const longIdx     = Math.floor(bitInPage / 32);
    const bitIdx      = bitInPage % 32;

    const bmBlock = this.u32(rb + 316 + pageIdx * 4);
    if (!bmBlock || bmBlock < 2 || bmBlock >= this.total) return;

    const bmBase      = this.blockOff(bmBlock);
    const wordOffset  = bmBase + 4 + longIdx * 4; // +4 to skip bitmap checksum at offset 0
    const currentWord = this.u32(wordOffset);
    const newWord     = (currentWord | (1 << bitIdx)) >>> 0;
    this.dv.setUint32(wordOffset, newWord, false);
    this._recalcBlockChecksum(bmBase, 0);
  }

  /* Unlink block `entryBlock` from its parent directory's hash chain. */
  _removeFromHashChain(parentBlock, entryBlock) {
    const parentBase = this.blockOff(parentBlock);
    const entryBase  = this.blockOff(entryBlock);
    const nameLen    = Math.min(this.u8b(entryBase + 432), 30);
    const name       = this.str(entryBase + 433, nameLen);
    const slot       = this._hashName(name);
    const slotOff    = parentBase + 24 + slot * 4;

    let chain = this.dv.getInt32(slotOff, false);

    if (chain === entryBlock) {
      // Entry is the head of the chain
      this.dv.setInt32(slotOff, this.dv.getInt32(entryBase + 496, false), false);
      this._recalcBlockChecksum(parentBase, 5);
      return;
    }

    // Walk the chain to find the predecessor
    const seen = new Set();
    while (chain > 1 && chain < this.total && !seen.has(chain)) {
      seen.add(chain);
      const chainBase = this.blockOff(chain);
      const next      = this.dv.getInt32(chainBase + 496, false);
      if (next === entryBlock) {
        const entryNextChain = this.dv.getInt32(entryBase + 496, false);
        this.dv.setInt32(chainBase + 496, entryNextChain, false);
        this._recalcBlockChecksum(chainBase, 5);
        return;
      }
      chain = next;
    }
  }

  /* Collect all blocks owned by a file: header + extension blocks + data blocks. */
  _collectAllFileBlocks(headerBlock) {
    const all     = [];
    const visited = new Set();
    let   current = headerBlock;

    while (current > 1 && current < this.total && !visited.has(current)) {
      visited.add(current);
      all.push(current); // header or extension block
      const b       = this.blockOff(current);
      const highSeq = Math.min(Math.max(this.i32(b + 8), 0), 72);
      for (let i = 0; i < highSeq; i++) {
        const blk = this.i32(b + 24 + (72 - 1 - i) * 4);
        if (blk > 1 && blk < this.total && !visited.has(blk)) {
          visited.add(blk);
          all.push(blk); // data block
        }
      }
      const ext = this.i32(b + 504);
      current = (ext > 1 && ext < this.total) ? ext : 0;
    }
    return all;
  }

  /* Recursively free all blocks of a directory's descendants in the bitmap.
   * Does NOT modify hash chains (the whole subtree is being deleted anyway). */
  _deleteDirectoryContents(dirBlock) {
    try {
      for (const entry of this.listDir(dirBlock)) {
        if (entry.isDir) {
          this._deleteDirectoryContents(entry.blockNum);
          this._freeBlockInBitmap(entry.blockNum);
        } else if (entry.isFile) {
          for (const b of this._collectAllFileBlocks(entry.blockNum)) {
            this._freeBlockInBitmap(b);
          }
        }
      }
    } catch { /* skip unreadable directory contents */ }
  }

  /* Delete a file entry from the live filesystem.
   * Removes it from the parent directory's hash chain and frees its blocks in
   * the allocation bitmap. The header block is left intact so the entry is still
   * found by listDeletedFiles() and appears in the Deleted files section. */
  deleteEntry(blockNum) {
    if (blockNum < 2 || blockNum >= this.total)
      throw new Error('Invalid block number');

    const base  = this.blockOff(blockNum);
    const ptype = this.dv.getInt32(base,       false);
    const stype = this.dv.getInt32(base + 508, false);

    if (ptype !== 2)
      throw new Error('Block is not a valid directory entry (T_SHORT expected)');

    const isFile = stype === -3; // ST_FILE
    const isDir  = stype === 2;  // ST_USERDIR
    if (!isFile && !isDir) throw new Error('Block is not a file or directory');

    const parentBlock = this.dv.getInt32(base + 500, false);
    if (parentBlock < 2 || parentBlock >= this.total)
      throw new Error('Entry has an invalid parent block reference');

    this._removeFromHashChain(parentBlock, blockNum);

    if (isFile) {
      for (const b of this._collectAllFileBlocks(blockNum)) {
        this._freeBlockInBitmap(b);
      }
    } else {
      // Recursively free all descendant blocks, then free the directory block itself.
      // Hash chains inside the subtree are not modified — the deleted-entry scanner
      // can still read the directory's hash table and surface children as deleted.
      this._deleteDirectoryContents(blockNum);
      this._freeBlockInBitmap(blockNum);
    }
  }

  /* Write protection bits into a file/dir header block. */
  setEntryProtection(blockNum, bits) {
    if (blockNum < 2 || blockNum >= this.total)
      throw new Error('Invalid block number');
    const base = this.blockOff(blockNum);
    this.dv.setUint32(base + 320, bits >>> 0, false);
    this._recalcBlockChecksum(base, 5);
  }

  /* Write a comment (max 79 chars) into a file/dir header block. */
  setEntryComment(blockNum, comment) {
    if (blockNum < 2 || blockNum >= this.total)
      throw new Error('Invalid block number');
    const text = comment.slice(0, 79);
    const base = this.blockOff(blockNum);
    this.dv.setUint8(base + 328, text.length);
    for (let i = 0; i < 79; i++)
      this.dv.setUint8(base + 329 + i, i < text.length ? text.charCodeAt(i) & 0xff : 0);
    this._recalcBlockChecksum(base, 5);
  }

  /* Rename a file or directory.
   * Removes the entry from the old hash slot, writes the new name into the
   * header block, then re-inserts it into the correct hash slot. */
  renameEntry(blockNum, newName) {
    const name = newName.replace(/[/:\\]/g, '_').substring(0, 30).trim();
    if (!name) throw new Error('Name cannot be empty');

    const base = this.blockOff(blockNum);
    if (this.dv.getInt32(base, false) !== 2)
      throw new Error('Block is not a valid directory entry');

    const stype = this.dv.getInt32(base + 508, false);
    if (stype !== -3 && stype !== 2)
      throw new Error('Block is not a file or directory');

    const parentBlock = this.dv.getInt32(base + 500, false);
    if (parentBlock < 2 || parentBlock >= this.total)
      throw new Error('Entry has an invalid parent block reference');

    // Reject if another entry in the same directory already has this name
    const siblings  = this.listDir(parentBlock);
    const collision = siblings.some(
      e => e.blockNum !== blockNum &&
           e.name.toLowerCase() === name.toLowerCase()
    );
    if (collision)
      throw new Error(`"${name}" already exists in this directory`);

    // Remove from old hash slot (keyed on the current name)
    this._removeFromHashChain(parentBlock, blockNum);

    // Write new name: length byte + up to 30 chars, zero-padded
    const nameLen = name.length; // already capped at 30 above
    this.dv.setUint8(base + 432, nameLen);
    this.u8.fill(0, base + 433, base + 433 + 30);
    for (let i = 0; i < nameLen; i++)
      this.dv.setUint8(base + 433 + i, name.charCodeAt(i) & 0xff);

    // Re-insert into the correct hash slot (may differ from the old one)
    this._addToHashChain(parentBlock, blockNum);
  }

  /* Rename the disk volume (updates the root block name field and checksum). */
  renameDisk(newName) {
    const name = newName.replace(/[/:\\]/g, '').substring(0, 30).trim();
    if (!name) throw new Error('Disk name cannot be empty');

    const base = this.blockOff(this.rootBlock);

    // Write new name: length byte + up to 30 chars, zero-padded
    this.dv.setUint8(base + 432, name.length);
    this.u8.fill(0, base + 433, base + 433 + 30);
    for (let i = 0; i < name.length; i++)
      this.dv.setUint8(base + 433 + i, name.charCodeAt(i) & 0xff);

    this._recalcBlockChecksum(base, 5);
    this.diskName = name;
  }

  /* Move a file or directory to a different parent.
   * Unlinks from the old hash chain, patches the parent pointer,
   * and re-links into the new parent's hash chain. */
  moveEntry(blockNum, newParentBlock) {
    if (blockNum < 2 || blockNum >= this.total)
      throw new Error('Invalid block number');
    if (newParentBlock < 2 || newParentBlock >= this.total)
      throw new Error('Invalid destination block');
    if (blockNum === newParentBlock)
      throw new Error('Cannot move an entry into itself');

    const base  = this.blockOff(blockNum);
    const ptype = this.dv.getInt32(base,       false);
    const stype = this.dv.getInt32(base + 508, false);

    if (ptype !== 2)
      throw new Error('Block is not a valid directory entry');
    if (stype !== -3 && stype !== 2)
      throw new Error('Block is not a file or directory');

    const oldParentBlock = this.dv.getInt32(base + 500, false);
    if (oldParentBlock === newParentBlock)
      throw new Error('Entry is already in this folder');

    // Folders: reject if destination is inside the folder being moved
    if (stype === 2)
      this._checkNoCircularMove(blockNum, newParentBlock);

    // Reject if a same-named sibling already exists at the destination
    const nameLen  = Math.min(this.u8b(base + 432), 30);
    const name     = this.str(base + 433, nameLen);
    const siblings = this.listDir(newParentBlock);
    if (siblings.some(e => e.name.toLowerCase() === name.toLowerCase()))
      throw new Error(`"${name}" already exists in the destination folder`);

    this._removeFromHashChain(oldParentBlock, blockNum);
    this.dv.setInt32(base + 500, newParentBlock, false);
    this._addToHashChain(newParentBlock, blockNum);
  }

  /* Throw if targetBlock equals or is a descendant of folderBlock. */
  _checkNoCircularMove(folderBlock, targetBlock) {
    const visited = new Set();
    let   cur     = targetBlock;
    while (cur >= 2 && cur < this.total && !visited.has(cur)) {
      if (cur === folderBlock)
        throw new Error('Cannot move a folder into one of its own subfolders');
      visited.add(cur);
      cur = this.dv.getInt32(this.blockOff(cur) + 500, false);
    }
  }

  dateStr(days, mins, ticks) {
    try {
      const AMIGA_EPOCH = Date.UTC(1978, 0, 1);
      const ms  = AMIGA_EPOCH + (days * 86400 + mins * 60 + Math.floor(ticks / 50)) * 1000;
      const d   = new Date(ms);
      const pad = n => String(n).padStart(2, '0');
      const mon = ['Jan','Feb','Mar','Apr','May','Jun',
                   'Jul','Aug','Sep','Oct','Nov','Dec'][d.getUTCMonth()];
      return `${pad(d.getUTCDate())}-${mon}-${d.getUTCFullYear()} ` +
             `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
    } catch { return '—'; }
  }

  protStr(p) {
    // Amiga protection bits: h s p a r w e d  (uppercase = set, dash = clear)
    return (p & 0x80 ? 'h' : '-') + (p & 0x40 ? 's' : '-') +
           (p & 0x20 ? 'p' : '-') + (p & 0x10 ? 'a' : '-') +
           (p & 0x08 ? '-' : 'r') + (p & 0x04 ? '-' : 'w') +
           (p & 0x02 ? '-' : 'e') + (p & 0x01 ? '-' : 'd');
  }
}
