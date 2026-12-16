/*-------------------------------------------------------------------------
| uaehf.device - Contrôleur AutoConfig Zorro-II pour disque dur .HDF
| Permet de booter un fichier .HDF (ex: WB1.3.HDF) sur Amiga 500 Kickstart 1.3
| via ExpansionBoard DiagArea + Exec Device + RTAREA traps SAE.
-------------------------------------------------------------------------*/

function SAEO_UaeHf() {
	var hfd = null;
	var filesys_bank = null;
	var filesys_start = 0;

	var addrDiag = 0;
	var addrBoot = 0;
	var addrOpen = 0;
	var addrClose = 0;
	var addrExpunge = 0;
	var addrNull = 0;
	var addrBeginIO = 0;
	var addrAbortIO = 0;

	function putStr(addr, str) {
		for (var i = 0; i < str.length; i++) {
			SAER_Memory_put8(addr + i, str.charCodeAt(i) & 0xff);
		}
		SAER_Memory_put8(addr + str.length, 0);
	}

	this.isActive = function() {
		if (SAEV_config.chipset.ide !== 0) return false;
		if (SAER.memory && SAER.memory.ks12orolder && SAER.memory.ks12orolder()) return false;
		for (var i = 0; i < 4; i++) {
			var ci = SAEV_config.mount.config[i].ci;
			if (ci && ci.file && ci.file.size > 0) return true;
		}
		return false;
	};

	function openUnit0() {
		if (hfd) return hfd;
		for (var i = 0; i < 4; i++) {
			var ci = SAEV_config.mount.config[i].ci;
			if (ci && ci.file && ci.file.size > 0) {
				var d = new SAEO_Hardfile_Data_HD();
				d.hfd.ci = ci;
				SAER.hardfile.hdf_hd_open(d);
				d.hfd.virtual_rdb = null;
				d.hfd.virtual_size = 0;
				hfd = d;
				return hfd;
			}
		}
		return null;
	}

	function trapDiagBuild() {
		var mem = SAER_CPU_regs.d[0] >>> 0;
		var hd = openUnit0();
		if (!hd || !mem) {
			SAER_CPU_regs.d[0] = 0;
			return 0;
		}
		var ci = hd.hfd.ci;
		var bs = ci.blocksize || 512;
		var surfaces = ci.surfaces || 1;
		var sectors = ci.sectors || 32;
		var reserved = (ci.reserved !== undefined && ci.reserved > 0) ? ci.reserved : 2;
		var totalBytes = (ci.file && ci.file.size) ? ci.file.size : (hd.hfd.physsize || hd.hfd.virtsize || 0);
		var totalBlocks = Math.floor(totalBytes / bs);
		var cylBlocks = surfaces * sectors;
		var totalCyls = Math.floor(totalBlocks / cylBlocks);
		var lowCyl = ci.lowcyl || 0;
		var highCyl = (totalCyls > 0) ? (totalCyls - 1) : ((ci.highcyl && ci.highcyl > lowCyl) ? (ci.highcyl - 1) : 0);
		var dosType = ci.dostype || 0x444F5300; // "DOS\0"
		var bootPri = (ci.bootpri && ci.bootpri !== 0) ? ci.bootpri : 10;

		// Table de saut négative (6 vecteurs * 6 octets = 36 octets) : mem + 0x00 .. 0x23
		var vecs = [addrAbortIO, addrBeginIO, addrNull, addrExpunge, addrClose, addrOpen];
		for (var v = 0; v < 6; v++) {
			var va = mem + v * 6;
			SAER_Memory_put16(va, 0x4EF9);
			SAER_Memory_put32(va + 2, vecs[v]);
		}

		// Structure Exec Device à devNode = mem + 0x24
		var devNode = mem + 0x24;
		var devNamePtr = mem + 0x90;
		var dosNamePtr = mem + 0x80;
		var pktPtr = mem + 0xA0;

		putStr(dosNamePtr, ci.devname || "DH0");
		putStr(devNamePtr, "uaehf.device");

		SAER_Memory_put8(devNode + 8, 3); // NT_DEVICE
		SAER_Memory_put32(devNode + 10, devNamePtr); // LN_NAME
		SAER_Memory_put8(devNode + 14, 6); // LIBF_SUMUSED | LIBF_CHANGED
		SAER_Memory_put16(devNode + 16, 36); // lib_NegSize
		SAER_Memory_put16(devNode + 18, 34); // lib_PosSize
		SAER_Memory_put16(devNode + 20, 1);  // lib_Version
		SAER_Memory_put16(devNode + 22, 0);  // lib_Revision
		SAER_Memory_put32(devNode + 24, devNamePtr); // lib_IdString

		// Paquet MakeDosNode à pktPtr
		var pkt = [
			dosNamePtr,
			devNamePtr,
			0, // unit
			0, // flags
			16, // de_TableSize
			bs >> 2, // de_SizeBlock (en longs)
			0, // de_SecOrg
			surfaces,
			1, // de_SectorPerBlock
			sectors,
			reserved,
			0, // de_PreAlloc
			0, // de_Interleave
			lowCyl,
			highCyl,
			50, // de_NumBuffers
			1,  // de_BufMemType (MEMF_PUBLIC)
			0x7fffffff, // de_MaxTransfer
			0xffffffff, // de_Mask
			bootPri & 0xffffffff,
			dosType >>> 0
		];
		for (var p = 0; p < pkt.length; p++) {
			SAER_Memory_put32(pktPtr + p * 4, pkt[p] >>> 0);
		}

		SAER_CPU_regs.d[0] = devNode >>> 0;
		SAER_CPU_regs.a[4] = pktPtr >>> 0;
		SAEF_log("uaehf.diag() devNode=%08x DH0 (%d cyls, %dx%d, DOS=%08x)", devNode, highCyl - lowCyl + 1, surfaces, sectors, dosType >>> 0);
		return devNode;
	}

	function trapOpen() {
		var ioreq = SAER_CPU_regs.a[1] >>> 0;
		var dev = SAER_CPU_regs.a[6] >>> 0;
		SAER_Memory_put8(ioreq + 8, 7); // NT_REPLYMSG
		SAER_Memory_put8(ioreq + 31, 0); // io_Error = 0
		SAER_Memory_put32(ioreq + 24, 1); // io_Unit = non-null
		var openCnt = SAER_Memory_get16(dev + 32) + 1;
		SAER_Memory_put16(dev + 32, openCnt);
		SAER_CPU_regs.d[0] = 0;
		return 0;
	}

	function trapClose() {
		var ioreq = SAER_CPU_regs.a[1] >>> 0;
		var dev = SAER_CPU_regs.a[6] >>> 0;
		SAER_Memory_put32(ioreq + 20, 0xffffffff);
		SAER_Memory_put32(ioreq + 24, 0xffffffff);
		var openCnt = SAER_Memory_get16(dev + 32);
		if (openCnt > 0) SAER_Memory_put16(dev + 32, openCnt - 1);
		SAER_CPU_regs.d[0] = 0;
		return 0;
	}

	function trapExpunge() { SAER_CPU_regs.d[0] = 0; return 0; }
	function trapNull() { SAER_CPU_regs.d[0] = 0; return 0; }
	function trapAbortIO() { SAER_CPU_regs.d[0] = -2; return -2; }

	function trapBeginIO() {
		var ioreq = SAER_CPU_regs.a[1] >>> 0;
		var cmd = SAER_Memory_get16(ioreq + 28) & 0x7fff; // ignore ETD_flag
		var len = SAER_Memory_get32(ioreq + 36) >>> 0;
		var dataPtr = SAER_Memory_get32(ioreq + 40) >>> 0;
		var offset = SAER_Memory_get32(ioreq + 44) >>> 0;
		var hd = openUnit0();
		var err = 0;
		var actual = 0;

		if (!hd) {
			err = 29; // TDERR_DiskChanged
		} else if (cmd === 2) { // CMD_READ
			if (len > 0) {
				var buf = new Uint8Array(len);
				actual = SAER.hardfile.hdf_read(hd.hfd, buf, offset, len);
				for (var i = 0; i < actual; i++) {
					SAER_Memory_put8(dataPtr + i, buf[i]);
				}
			}
		} else if (cmd === 3 || cmd === 11) { // CMD_WRITE / TD_FORMAT
			if (len > 0) {
				var wbuf = new Uint8Array(len);
				for (var j = 0; j < len; j++) {
					wbuf[j] = SAER_Memory_get8(dataPtr + j) & 0xff;
				}
				actual = SAER.hardfile.hdf_write(hd.hfd, wbuf, offset, len);
			}
		} else if (cmd === 13) { // TD_CHANGENUM
			actual = 1;
		} else if (cmd === 14 || cmd === 15) { // TD_CHANGESTATE (0=present) / TD_PROTSTATUS (0=rw)
			actual = 0;
		} else if (cmd === 22) { // TD_GETGEOMETRY
			var ci = hd.hfd.ci;
			var bs = ci.blocksize || 512;
			var surfaces = ci.surfaces || 1;
			var sectors = ci.sectors || 32;
			var totalBytes = (ci.file && ci.file.size) ? ci.file.size : (hd.hfd.physsize || hd.hfd.virtsize || 0);
			var totalSectors = Math.floor(totalBytes / bs);
			var cylSectors = surfaces * sectors;
			SAER_Memory_put32(dataPtr + 0, bs);
			SAER_Memory_put32(dataPtr + 4, totalSectors);
			SAER_Memory_put32(dataPtr + 8, Math.floor(totalSectors / cylSectors));
			SAER_Memory_put32(dataPtr + 12, cylSectors);
			SAER_Memory_put32(dataPtr + 16, surfaces);
			SAER_Memory_put32(dataPtr + 20, sectors);
			SAER_Memory_put32(dataPtr + 24, 1); // MEMF_PUBLIC
			SAER_Memory_put8(dataPtr + 28, 0); // DG_DIRECT_ACCESS
			SAER_Memory_put8(dataPtr + 29, 0); // flags
			actual = 30;
		} else {
			// CMD_RESET(1), CMD_UPDATE(4), CMD_CLEAR(5), CMD_FLUSH(8), TD_MOTOR(9), TD_ADDCHANGEINT(20), TD_REMCHANGEINT(21)
			actual = 0;
		}

		SAER_Memory_put8(ioreq + 31, err & 0xff);
		SAER_Memory_put32(ioreq + 32, actual >>> 0);
		// Conserver IOF_QUICK (bit 0) -> completion synchrone pour DoIO()
		SAER_CPU_regs.d[0] = err;
		return err;
	}

	function trapFixBootNode() {
		var expBase = SAER_CPU_regs.a[6] >>> 0;
		var configDev = SAER_CPU_regs.a[3] >>> 0;
		var bn = SAER_Memory_get32(expBase + 0x4A) >>> 0;
		var tail = (expBase + 0x4E) >>> 0;
		while (bn && bn !== tail) {
			var devNode = SAER_Memory_get32(bn + 16) >>> 0;
			if (devNode && SAER_Memory_get8(bn + 8) !== 16) {
				SAER_Memory_put8(bn + 8, 16); // NT_BOOTNODE
				SAER_Memory_put32(bn + 10, configDev); // ln_Name = ConfigDev
				SAEF_log("uaehf.bootnode() patched BootNode=%08x -> ConfigDev=%08x", bn, configDev);
				break;
			}
			bn = SAER_Memory_get32(bn) >>> 0;
		}
		return 1;
	}

	this.installRtarea = function() {
		var ac = SAER.autoconf;
		ac.org(SAEV_AutoConf_base + 0x200);

		// Stubs vecteurs Device (define_trap doit être appelé à l'adresse exacte de calltrap)
		addrOpen = ac.here();    ac.calltrap(ac.define_trap(trapOpen, 0, "uaehf_open"));       ac.dw(0x4E75);
		addrClose = ac.here();   ac.calltrap(ac.define_trap(trapClose, 0, "uaehf_close"));     ac.dw(0x4E75);
		addrExpunge = ac.here(); ac.calltrap(ac.define_trap(trapExpunge, 0, "uaehf_expunge")); ac.dw(0x4E75);
		addrNull = ac.here();    ac.calltrap(ac.define_trap(trapNull, 0, "uaehf_null"));       ac.dw(0x4E75);
		addrBeginIO = ac.here();
		ac.calltrap(ac.define_trap(trapBeginIO, 0, "uaehf_beginio"));
		ac.dw(0x0829); ac.dw(0x0000); ac.dw(0x001E); // btst #0,30(a1) (IOF_QUICK)
		ac.dw(0x660C);                               // bne.s +12
		ac.dw(0x2F0E);                               // move.l a6,-(a7)
		ac.dw(0x2C78); ac.dw(0x0004);                // move.l ($4).w,a6
		ac.dw(0x4EAE); ac.dw(0xFE86);                // jsr -378(a6) (_LVOReplyMsg)
		ac.dw(0x2C5F);                               // move.l (a7)+,a6
		ac.dw(0x4E75);                               // rts
		addrAbortIO = ac.here(); ac.calltrap(ac.define_trap(trapAbortIO, 0, "uaehf_abortio")); ac.dw(0x4E75);

		// Chaîne "dos.library\0" pour BootPoint
		var dosStrAddr = ac.here();
		var dosStr = "dos.library\0";
		for (var i = 0; i < dosStr.length; i += 2) {
			var b0 = dosStr.charCodeAt(i);
			var b1 = (i + 1 < dosStr.length) ? dosStr.charCodeAt(i + 1) : 0;
			ac.dw((b0 << 8) | b1);
		}

		// BootPoint : FindResident("dos.library") -> InitResident(d0, 0)
		addrBoot = ac.here();
		ac.dw(0x43F9); ac.dl(dosStrAddr); // lea dosStrAddr,a1
		ac.dw(0x4EAE); ac.dw(0xFFA0);     // jsr -96(a6) (_LVOFindResident)
		ac.dw(0x4A80);                    // tst.l d0
		ac.dw(0x6708);                    // beq.s +8
		ac.dw(0x2240);                    // move.l d0,a1 (resident pour InitResident!)
		ac.dw(0x7200);                    // moveq #0,d1
		ac.dw(0x4EAE); ac.dw(0xFF9A);     // jsr -102(a6) (_LVOInitResident)
		ac.dw(0x7000);                    // moveq #0,d0
		ac.dw(0x4E75);                    // rts

		// DiagPoint : A5 = ExpansionBase, A6 = SysBase, A3 = ConfigDev
		addrDiag = ac.here();
		ac.dw(0x48E7); ac.dw(0x3F3E);     // movem.l d2-d7/a2-a6,-(a7)
		ac.dw(0x2C78); ac.dw(0x0004);     // move.l ($4).w,a6 (SysBase)
		ac.dw(0x203C); ac.dl(512);        // move.l #512,d0
		ac.dw(0x223C); ac.dl(0x00010001); // move.l #MEMF_PUBLIC|MEMF_CLEAR,d1
		ac.dw(0x4EAE); ac.dw(0xFF3A);     // jsr -198(a6) (_LVOAllocMem)
		ac.dw(0x4A80);                    // tst.l d0
		ac.dw(0x6722);                    // beq.s fail (+34)
		ac.calltrap(ac.define_trap(trapDiagBuild, 0, "uaehf_diag")); // d0=devNode, a4=pktPtr
		ac.dw(0x2240);                    // move.l d0,a1
		ac.dw(0x4EAE); ac.dw(0xFE50);     // jsr -432(a6) (_LVOAddDevice)
		ac.dw(0x2C4D);                    // move.l a5,a6 (ExpansionBase depuis A5)
		ac.dw(0x204C);                    // move.l a4,a0 (pktPtr)
		ac.dw(0x4EAE); ac.dw(0xFF70);     // jsr -144(a6) (_LVOMakeDosNode)
		ac.dw(0x4A80);                    // tst.l d0
		ac.dw(0x6710);                    // beq.s fail (+16)
		ac.dw(0x2040);                    // move.l d0,a0 (DeviceNode)
		ac.dw(0x700A);                    // moveq #10,d0 (bootPri > DF0:5)
		ac.dw(0x7201);                    // moveq #1,d1 (ADNF_STARTPROC)
		ac.dw(0x4EAE); ac.dw(0xFF6A);     // jsr -150(a6) (_LVOAddDosNode - KS 1.3)
		ac.calltrap(ac.define_trap(trapFixBootNode, 0, "uaehf_bootnode")); // NT_BOOTNODE + ln_Name=ConfigDev
		ac.dw(0x7001);                    // moveq #1,d0 (succès)
		ac.dw(0x6002);                    // bra.s +2
		ac.dw(0x7000);                    // fail: moveq #0,d0
		ac.dw(0x4CDF); ac.dw(0x7CFC);     // movem.l (a7)+,d2-d7/a2-a6
		ac.dw(0x4E75);                    // rts
	};

	this.buildDiagRom = function() {
		var rom = new Uint8Array(0x10000);
		// DiagArea à l'offset 0x1000
		var d = 0x1000;
		rom[d + 0] = 0x90; // da_Config = DAC_WORDWIDE (0x80) | DAC_CONFIGTIME (0x10)
		rom[d + 1] = 0x00; // da_Flags
		rom[d + 2] = 0x02; rom[d + 3] = 0x00; // da_Size = 0x0200
		rom[d + 4] = 0x00; rom[d + 5] = 0x10; // da_DiagPoint = +0x10
		rom[d + 6] = 0x00; rom[d + 7] = 0x18; // da_BootPoint = +0x18
		// +0x10 : JMP addrDiag
		rom[d + 0x10] = 0x4E; rom[d + 0x11] = 0xF9;
		rom[d + 0x12] = (addrDiag >>> 24) & 0xff;
		rom[d + 0x13] = (addrDiag >>> 16) & 0xff;
		rom[d + 0x14] = (addrDiag >>> 8) & 0xff;
		rom[d + 0x15] = addrDiag & 0xff;
		// +0x18 : JMP addrBoot
		rom[d + 0x18] = 0x4E; rom[d + 0x19] = 0xF9;
		rom[d + 0x1A] = (addrBoot >>> 24) & 0xff;
		rom[d + 0x1B] = (addrBoot >>> 16) & 0xff;
		rom[d + 0x1C] = (addrBoot >>> 8) & 0xff;
		rom[d + 0x1D] = addrBoot & 0xff;
		return rom;
	};

	this.getLiveBytes = function() {
		if (!hfd || !hfd.hfd) return null;
		var ci = hfd.hfd.ci;
		var totalBytes = (ci && ci.file && ci.file.size) ? ci.file.size : (hfd.hfd.physsize || 0);
		if (!totalBytes) return null;
		var out = new Uint8Array(totalBytes);
		SAER.hardfile.hdf_read(hfd.hfd, out, 0, totalBytes);
		return { name: (ci && ci.file && ci.file.name) ? ci.file.name : "HD0.hdf", bytes: out };
	};

	this.reset = function() {
		if (hfd) {
			SAER.hardfile.hdf_hd_close(hfd);
			hfd = null;
		}
	};
}
