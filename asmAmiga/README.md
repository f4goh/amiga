# `amiga_asm_js` — Studio Assembleur 68k (Devpac) + Émulateur & Débogueur Amiga

Environnement complet de **cross-compilation assembleur 68000 / 68010 / 68020 en JavaScript** directement couplé à l'émulateur **Amiga SAE**, fonctionnant en mode **100% standalone** dans le navigateur.

---

## 1. Fonctionnalités

- **Cross-Assembleur 68k compatible Devpac** ([`asm68k.js`](asm68k.js)) :
  - Supporte `SECTION` (`CODE`/`DATA`/`BSS`, `CHIP`/`FAST`), `EQU`/`=`, `RSRESET`/`RS`, `DC.B/W/L`, `DS.B/W/L`, `DCB`, `EVEN`, `CNOP`, `IFEQ`/`IFNE`/`ELSE`/`ENDC`, `INCLUDE` et `INCBIN`.
  - Génère un véritable exécutable **Amiga Hunk (`0x3F3`)** avec table de relocations `HUNK_RELOC32` prêt pour un vrai Amiga.
- **Disque Virtuel (`INCBIN` / `INCLUDE`) dans un onglet dédié & Exécutables SDK** ([`sdk_samples.js`](sdk_samples.js)) :
  - Exemples préchargés depuis `amiga_sdk` (dont `ale/*`, `wooper/*` et `spectre/next.s`, `spectre/fsc.s`, `spectre/droites.s`).
  - Onglet **Disque Virtuel** complet avec tableau des fichiers (Type, Taille), filtre de recherche, ajout de fichiers locaux, création/édition en ligne des fichiers texte (`.i`, `.s`, `.txt`), renommage, téléchargement, suppression, et lanceur d'exécutables précompilés du SDK.
- **Générateur d'image `.ADF` bootable minimaliste** ([`adf_builder.js`](adf_builder.js)) :
  - Encapsule automatiquement l'exécutable compilé (`prog`) dans une disquette **AmigaDOS OFS 880 Ko** (`DOS\0` + `S/Startup-Sequence`) injectée instantanément dans `DF0:`.
  - Boutons **Exporter Hunk** et **Exporter .ADF** pour tester vos créations sur un vrai Amiga / Gotek.
- **Débogueur pas-à-pas & Inspecteur Matériel (style Ami9000)** ([`debugger.js`](debugger.js), [`sae/cpu.js`](sae/cpu.js)) :
  - Profils sélectionnables : **Amiga 500 (68000 · Kickstart 1.3)**, **Amiga 500 (68010)** et **Amiga 1200 (68020 · Kickstart 3.0)**.
  - Points d'arrêt sur ligne source **et** directement dans le désassembleur, **Continuer (`F9`)** d'un point d'arrêt à l'autre, **Trace Into (`F7`)**, **Trace Over (`F8`)**, **Pause/Reprendre (`F5`)**.
  - **Désassembleur 68000 complet** (sans `...`) avec corrélation directe vers les lignes et labels du code source (`[Lxx label]`).
  - Onglets matériels inspirés d'**Engine9000 / Ami9000** : **Registres & Désasm**, **Mémoire Hex** (raccourcis `PC`, `SP`, `A0`, `Prog`, `$DFF000`, `COP1LC`), **Copper & Palette** (32 couleurs `COLOR00..31` en direct + désassembleur complet de Copperlist `COP1LC` jusqu'à 2000 instructions / `FFFF FFFE END`, comptage des segments `WAIT` avec lignes raster en hex/décimal et marqueur `IP`) et **DMA & Bitplanes** (`DMACONR`, `INTENAR`, `INTREQR`, faisceau raster `VPOSR`, `BPLCON0`, `BPL1..6PT`, modulos).

---

## 2. Structure des fichiers

| Fichier | Rôle |
| :--- | :--- |
| [`index.html`](index.html) / [`style.css`](style.css) / [`main.js`](main.js) | Interface IDE, éditeur, disque virtuel et orchestration |
| [`asm68k.js`](asm68k.js) | Cross-assembleur 2 passes 68000/010/020 (format Amiga Hunk) |
| [`adf_builder.js`](adf_builder.js) | Générateur d'image disquette AmigaDOS OFS bootable (`.adf`) |
| [`debugger.js`](debugger.js) | Débogueur pas-à-pas, registres, désassembleur et dump RAM |
| [`sdk_samples.js`](sdk_samples.js) | Sources Devpac, fichiers `INCBIN` et exécutables issus de `amiga_sdk` |
| [`aros_roms.js`](aros_roms.js) | ROMs Kickstart 1.3, 3.0 et AROS embarquées |
| [`sae/`](sae/) | Cœur d'émulation Amiga SAE avec hook `SAE_DEBUGGER` dans `cpu.js` |
