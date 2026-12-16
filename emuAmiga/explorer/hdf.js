/* hdf.js – HDF (Hard Disk File) parser for WinUAE hard drive images.
 *
 * Supports two variants:
 *   Plain HDF  – raw AmigaDOS partition, DOS boot block at byte 0.
 *   RDB HDF    – full drive image with a Rigid Disk Block partition table.
 *                The first AmigaDOS partition is opened automatically.
 *
 * HDFDisk.open() returns a fully configured ADFDisk instance, so all
 * existing filesystem code (listDir, readFile, etc.) works unchanged.
 *
 * Depends on: adf.js (ADFDisk must be loaded first)
 */
'use strict';

const RDB_SIGNATURE  = 0x5244534B; // 'RDSK'
const PART_SIGNATURE = 0x50415254; // 'PART'

class HDFDisk {

  /* ── Public entry point ──────────────────────────────────────────── */

  /* Parses an HDF ArrayBuffer and returns a configured ADFDisk.
   * Throws a descriptive Error if the image cannot be opened. */
  static open(buffer) {
    const dv = new DataView(buffer);
    const u8 = new Uint8Array(buffer);

    const rdbOffset = HDFDisk._findRDB(dv, u8);

    if (rdbOffset !== null) {
      return HDFDisk._openRDB(buffer, dv, u8, rdbOffset);
    } else {
      return HDFDisk._openPlain(buffer, u8);
    }
  }

  /* ── RDB handling ────────────────────────────────────────────────── */

  /* Searches the first 16 blocks for an RDB signature.
   * Returns the byte offset of the RDB block, or null if not found. */
  static _findRDB(dv, u8) {
    const maxBlock = Math.min(16, Math.floor(u8.length / 512));
    for (let block = 0; block < maxBlock; block++) {
      if (dv.getUint32(block * 512) === RDB_SIGNATURE) return block * 512;
    }
    return null;
  }

  /* Opens the first AmigaDOS partition described in the RDB. */
  static _openRDB(buffer, dv, u8, rdbOff) {
    // Physical block size for the drive (usually 512)
    const driveBlockSize = dv.getUint32(rdbOff + 16);

    // Walk the PART block linked list to find the first AmigaDOS partition
    let partBlockNum = dv.getUint32(rdbOff + 28); // rdb_PartitionList

    if (partBlockNum === 0xFFFFFFFF)
      throw new Error('This HDF has an RDB but contains no partition entries.');

    while (partBlockNum !== 0xFFFFFFFF) {
      const partOff = partBlockNum * driveBlockSize;

      if (dv.getUint32(partOff) !== PART_SIGNATURE)
        throw new Error('Expected a PART block — the RDB partition table may be corrupt.');

      // DosType from the DosEnvec: DOS0/DOS1 = OFS/FFS — skip non-AmigaDOS partitions
      const dosType = dv.getUint32(partOff + 192);
      const isAmigaDOS = (dosType >>> 24) === 0x44 &&        // 'D'
                         ((dosType >> 16) & 0xFF) === 0x4F && // 'O'
                         ((dosType >>  8) & 0xFF) === 0x53;   // 'S'

      if (isAmigaDOS) {
        return HDFDisk._openPartition(buffer, u8, partOff);
      }

      partBlockNum = dv.getUint32(partOff + 16); // pb_Next
    }

    throw new Error('No AmigaDOS partition found in the RDB partition table.');
  }

  /* Reads the DosEnvec geometry from a PART block and slices out the partition. */
  static _openPartition(buffer, u8, partOff) {
    // Partition drive name (BSTR: first byte is length)
    const nameLen  = Math.min(u8[partOff + 36], 31);
    const partName = HDFDisk._readStr(u8, partOff + 37, nameLen);

    // DosEnvec starts at PART block offset 128
    const env = partOff + 128;
    const dv  = new DataView(buffer);

    const sizeBlockLongs = dv.getUint32(env +  4); // de_SizeBlock (block size in longs)
    const blockSize      = sizeBlockLongs * 4;      // bytes per block (usually 512)
    const surfaces       = dv.getUint32(env + 12);  // de_Surfaces   (heads)
    const blocksPerTrack = dv.getUint32(env + 20);  // de_BlocksPerTrack
    const lowCyl         = dv.getUint32(env + 36);  // de_LowCyl  (first cylinder)
    const highCyl        = dv.getUint32(env + 40);  // de_HighCyl (last cylinder, inclusive)

    const blocksPerCyl = surfaces * blocksPerTrack;
    const partStart    = lowCyl * blocksPerCyl * blockSize;
    const partLength   = (highCyl - lowCyl + 1) * blocksPerCyl * blockSize;

    if (partStart + partLength > buffer.byteLength)
      throw new Error(
        'Partition geometry extends beyond the end of the HDF file.\n' +
        'The image may be truncated or the RDB is corrupt.'
      );

    const partBuffer = buffer.slice(partStart, partStart + partLength);
    const d = HDFDisk._buildDisk(partBuffer, blockSize, partName || null);
    d._partStart = partStart;
    return d;
  }

  /* ── Plain HDF handling ──────────────────────────────────────────── */

  /* Treats the entire buffer as a raw AmigaDOS partition. */
  static _openPlain(buffer, u8) {
    if (u8[0] !== 0x44 || u8[1] !== 0x4F || u8[2] !== 0x53)
      throw new Error(
        'No AmigaDOS signature found at the start of this file.\n' +
        'This does not appear to be a valid ADF or HDF disk image.'
      );

    return HDFDisk._buildDisk(buffer, 512, null);
  }

  /* ── Shared helpers ──────────────────────────────────────────────── */

  /* Creates an ADFDisk from a partition buffer, bypassing the ADF size check.
   * blockSize defaults to 512 but can differ for non-standard HDF partitions. */
  static _buildDisk(partBuffer, blockSize, nameOverride) {
    const disk   = new ADFDisk(partBuffer);
    disk.BS      = blockSize;
    disk.total   = Math.floor(partBuffer.byteLength / blockSize);
    disk.isHDF   = true;

    disk._parseFSRoot();

    // RDB partition name takes priority over the AmigaDOS volume name
    if (nameOverride) disk.diskName = nameOverride;

    return disk;
  }

  static _readStr(u8, off, len) {
    let s = '';
    for (let i = 0; i < len; i++) {
      const c = u8[off + i];
      if (!c) break;
      s += String.fromCharCode(c);
    }
    return s;
  }
}
