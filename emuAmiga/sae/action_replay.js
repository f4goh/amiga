/*-------------------------------------------------------------------------
| Action Replay 5 / III (DeMoN v1) Cartridge support for SAE
| Maps 256 KB ROM at $400000-$43FFFF and 1 MB RAM at $440000-$53FFFF,
| intercepts Level 7 NMI vector ($7C -> $40007C) on Freeze button press,
| and mirrors Custom register writes ($DFF000-$DFF1FE) to RegSnoop ($4FF000).
-------------------------------------------------------------------------*/

function SAEO_ActionReplay() {
	var enabled = false;
	var romData = null; // Uint8Array (256 KB)
	var ramData = null; // Uint8Array (1 MB)
	var nmiPending = false;
	var firstInitDone = false;
	var preFreezeDma = 0;
	var preFreezeIntena = 0;
	var preFreezeAdk = 0;
	var preFreezeCia = null;
	var exitDmaStage = 0;
	var exitIntenaStage = 0;

	this.setEnabled = function(flag) {
		enabled = !!flag;
		if (!enabled) nmiPending = false;
	};

	this.isEnabled = function() {
		return enabled && romData !== null;
	};
	this.isInitialized = function() {
		return firstInitDone;
	};

	this.setRom = function(u8) {
		if (!u8 || u8.length < 0x10000) {
			romData = null;
			return false;
		}
		romData = new Uint8Array(0x40000);
		romData.set(u8.subarray(0, Math.min(u8.length, 0x40000)));
		if (!ramData) ramData = new Uint8Array(0x100000);
		return true;
	};

	this.reset = function(hardreset) {
		nmiPending = false;
		if (hardreset) {
			firstInitDone = false;
			preFreezeDma = 0;
			preFreezeIntena = 0;
			preFreezeAdk = 0;
			preFreezeCia = null;
			exitDmaStage = 0;
			exitIntenaStage = 0;
			if (ramData) ramData.fill(0);
		}
	};

	this.triggerFreeze = function() {
		if (!enabled || !romData) return false;
		if (typeof SAER_Memory_get16 === 'function') {
			preFreezeDma = (SAER_Memory_get16(0xdff002) & 0x7fff) | 0x8000;
			preFreezeIntena = (SAER_Memory_get16(0xdff01c) & 0x7fff) | 0x8000;
			preFreezeAdk = (SAER_Memory_get16(0xdff010) & 0x7fff) | 0x8000;
		}
		if (typeof SAER !== 'undefined' && SAER.cia && SAER.cia.getArState) {
			preFreezeCia = SAER.cia.getArState();
		}
		exitDmaStage = 0;
		exitIntenaStage = 0;
		nmiPending = true;
		if (typeof SAER !== 'undefined' && SAER.custom && SAER.custom.NMI_delayed) {
			SAER.custom.NMI_delayed();
		}
		if (typeof SAEF_setSpcFlags === 'function' && typeof SAEC_spcflag_INT !== 'undefined') {
			SAEF_setSpcFlags(SAEC_spcflag_INT | SAEC_spcflag_DOINT);
		}
		return true;
	};

	this.consumeNmiVector = function() {
		if (enabled && romData && nmiPending) {
			nmiPending = false;
			return rom_get32(0x7c);
		}
		return 0;
	};

	this.filterCustomWrite = function(addr, value) {
		if (!enabled || !romData) return value;
		var v = value & 0xffff;
		if (typeof SAER_CPU_getPC === 'function') {
			var pc = SAER_CPU_getPC() >>> 0;
			if (pc >= 0x400000 && pc < 0x440000) {
				var reg = addr & 0x1fe;
				if (reg === 0x096) {
					if (v === 0x7fff) { exitDmaStage = 1; exitIntenaStage = 1; return value; }
					if (exitDmaStage >= 1 && v === 0x8300) { exitDmaStage = 2; return value; }
					if (exitDmaStage >= 1 && (v & 0x8000) && preFreezeDma) {
						var d = v | preFreezeDma;
						preFreezeDma = 0;
						exitDmaStage = 0;
						return d;
					}
				}
				if (reg === 0x09a) {
					if (exitIntenaStage >= 1 && (v & 0x8000) && preFreezeIntena) {
						var i = v | preFreezeIntena;
						preFreezeIntena = 0;
						exitIntenaStage = 0;
						if (preFreezeAdk && typeof SAER_Memory_put16 === 'function') {
							var a = preFreezeAdk;
							preFreezeAdk = 0;
							SAER_Memory_put16(0xdff09e, 0x7fff);
							SAER_Memory_put16(0xdff09e, a);
						}
						if (preFreezeCia && typeof SAER !== 'undefined' && SAER.cia && SAER.cia.setArState) {
							var c = preFreezeCia;
							preFreezeCia = null;
							SAER.cia.setArState(c);
						}
						return i;
					}
				}
			}
		}
		return value;
	};

	this.snoopCustomWrite = function(addr, value) {
		if (!enabled || !ramData) return;
		if (typeof SAER_CPU_getPC === 'function') {
			var pc = SAER_CPU_getPC() >>> 0;
			if (pc >= 0x400000 && pc < 0x540000) return;
		}
		var reg = addr & 0x1fe;
		var v = value & 0xffff;
		if (reg === 0x096 && typeof SAER_Memory_get16 === 'function') {
			v = (SAER_Memory_get16(0xdff002) & 0x7fff) | 0x8000;
		} else if (reg === 0x09a && typeof SAER_Memory_get16 === 'function') {
			v = (SAER_Memory_get16(0xdff01c) & 0x7fff) | 0x8000;
		} else if (reg === 0x09c && typeof SAER_Memory_get16 === 'function') {
			v = (SAER_Memory_get16(0xdff01e) & 0x7fff) | 0x8000;
		}
		var off = 0xbf000 + reg;
		ramData[off] = (v >> 8) & 0xff;
		ramData[off + 1] = v & 0xff;
	};

	/* ---- ROM Bank ($400000 - $43FFFF) ---- */
	function rom_get32(addr) {
		addr &= 0x3ffff;
		return ((romData[addr] << 24) | (romData[addr + 1] << 16) | (romData[addr + 2] << 8) | romData[addr + 3]) >>> 0;
	}
	function rom_get16(addr) {
		addr &= 0x3ffff;
		return (romData[addr] << 8) | romData[addr + 1];
	}
	function rom_get8(addr) {
		return romData[addr & 0x3ffff];
	}
	function rom_put32(addr, l) {}
	function rom_put16(addr, w) {}
	function rom_put8(addr, b) {}
	function rom_check(addr, size) {
		addr &= 0x3ffff;
		return (addr + size) <= 0x40000;
	}
	function rom_xlate(addr) {
		return addr & 0x3ffff;
	}

	var ar_rom_bank = new SAEO_Memory_addrbank(
		rom_get32, rom_get16, rom_get8,
		rom_put32, rom_put16, rom_put8,
		rom_xlate, rom_check, null, "ar_rom", "Action Replay ROM",
		rom_get32, rom_get16,
		SAEC_Memory_addrbank_flag_ROM | SAEC_Memory_addrbank_flag_THREADSAFE
	);

	/* ---- RAM Bank ($440000 - $53FFFF, 1 MB DeMoN / AR RAM) ---- */
	function ram_get32(addr) {
		addr = (addr - 0x440000) & 0xfffff;
		return ((ramData[addr] << 24) | (ramData[addr + 1] << 16) | (ramData[addr + 2] << 8) | ramData[addr + 3]) >>> 0;
	}
	function ram_get16(addr) {
		addr = (addr - 0x440000) & 0xfffff;
		return (ramData[addr] << 8) | ramData[addr + 1];
	}
	function ram_get8(addr) {
		return ramData[(addr - 0x440000) & 0xfffff];
	}
	function ram_put32(addr, l) {
		addr = (addr - 0x440000) & 0xfffff;
		ramData[addr] = l >>> 24;
		ramData[addr + 1] = (l >>> 16) & 0xff;
		ramData[addr + 2] = (l >>> 8) & 0xff;
		ramData[addr + 3] = l & 0xff;
	}
	function ram_put16(addr, w) {
		addr = (addr - 0x440000) & 0xfffff;
		if (!firstInitDone && addr >= 0xbf000 && addr < 0xbf200 && (w & 0xffff) === 0) {
			if (addr === 0xbf1fe) firstInitDone = true;
			return;
		}
		ramData[addr] = (w >> 8) & 0xff;
		ramData[addr + 1] = w & 0xff;
	}
	function ram_put8(addr, b) {
		ramData[(addr - 0x440000) & 0xfffff] = b & 0xff;
	}
	function ram_check(addr, size) {
		addr = (addr - 0x440000) & 0xfffff;
		return (addr + size) <= 0x100000;
	}
	function ram_xlate(addr) {
		return (addr - 0x440000) & 0xfffff;
	}

	var ar_ram_bank = new SAEO_Memory_addrbank(
		ram_get32, ram_get16, ram_get8,
		ram_put32, ram_put16, ram_put8,
		ram_xlate, ram_check, null, "ar_ram", "Action Replay RAM",
		ram_get32, ram_get16,
		SAEC_Memory_addrbank_flag_RAM | SAEC_Memory_addrbank_flag_THREADSAFE
	);

	this.mapBanks = function(mapBanksFn) {
		if (!enabled || !romData) return;
		if (!ramData) ramData = new Uint8Array(0x100000);
		ar_rom_bank.baseaddr = romData;
		ar_rom_bank.allocated = 0x40000;
		ar_rom_bank.mask = 0x3ffff;
		ar_ram_bank.baseaddr = ramData;
		ar_ram_bank.allocated = 0x100000;
		ar_ram_bank.mask = 0xfffff;
		mapBanksFn(ar_rom_bank, 0x40, 4, 0);   // $400000 - $43FFFF (256 KB ROM)
		mapBanksFn(ar_ram_bank, 0x44, 16, 0);  // $440000 - $53FFFF (1 MB RAM)
	};
}
