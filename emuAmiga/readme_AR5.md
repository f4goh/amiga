# Guide & Synthèse Action Replay 5 (`emu_js_v2`)

Ce document propose un **tutoriel pas à pas** pour tester et valider les commandes principales d'**Action Replay V5.2.1** dans [`emu_js_v2`](index.html), suivi d'une **synthèse complète des commandes** issues de [`Complete Command List.txt`](../ActionReplay5/Complete%20Command%20List.txt).

> **Note clavier** : dans Action Replay 5, l'aide intégrée s'affiche avec la touche **`F1`** (`HELP` n'est pas une commande). Pour changer de disposition clavier si besoin, utilisez `KEYMAP FR` (ou `KEYMAP UK` / `KEYMAP US`).

---

## 1. Mini-check pas à pas (Tutoriel de validation)

### Étape 1 — Démarrer l'Amiga 500 & entrer dans Action Replay 5
1. Ouvrez [`index.html`](index.html) et vérifiez que **Amiga 500 (OCS, 512K+512K)** est sélectionné et que **Activer Action Replay 5** est coché.
2. Cliquez sur **Démarrer** (ou chargez un jeu/une démo, par ex. `Gravity-Force` ou `Profecy-Numeric`).
3. Une fois l'écran Kickstart 1.3 (disquette) ou le jeu/démo affiché, appuyez sur **`PageUp`** ou cliquez sur **Freeze AR5** (en haut) / **Bouton Freeze (`PageUp`)** (panneau de droite).
4. **Résultat attendu** : l'écran gris **ACTION REPLAY AMIGA V5.2.1** apparaît avec l'invite `Ready.` et le curseur `_`.

### Étape 2 — Tester les commandes de base (Aide, Infos, Registres)
Tapez les commandes suivantes suivies de **Entrée** :
- Touche **`F1`** : affiche les pages d'aide intégrées.
- `VERSION` : affiche la version d'Action Replay 5.
- `INFO` : affiche la configuration détectée (CPU, Chipset, RAM, Kickstart).
- `R` : affiche et permet d'éditer les registres 68000 (`D0–D7`, `A0–A7`, `PC`, `SR`).

### Étape 3 — Tester la mémoire, le désassembleur et la Copperlist
- `M 0` (ou `MM 0` pour 8 lignes, `MQ 0` pour un dump rapide Hex/ASCII) : inspecte/édite la Chip RAM à partir de `$000000`.
- `D 400` (ou `DD 400` / `DDD 400`) : désassemble le code 68000 en mémoire.
- `C 1` : désassemble la **Copperlist 1** active (`COP1LC`).
- `E` : affiche et permet de modifier les registres Custom (`DMACON`, `BPLCON0`, `COLOR00..31`, etc.).

### Étape 4 — Tester la capture visuelle, le ripper et X-Copy
- `P` : affiche l'écran du programme figé (ou explore la RAM graphique via le *mempeeker*, utilisez les flèches/souris pour parcourir la Chip RAM, `Esc` pour quitter).
- `TRACKER` (ou `SRIP`) : recherche un module ProTracker/Soundtracker en mémoire (très efficace sur une démo figée).
- `XCOPY` : lance l'utilitaire de copie/vérification de disquettes **X-Copy** intégré.

### Étape 5 — Tester le mode Trainer (vies infinies / scores)
1. Lancez un jeu (ex. `Gravity-Force`), notez votre nombre de vies ou de carburant (ex. `99`), puis faites **Freeze AR5** (`PageUp`).
2. Tapez `TS 99` (démarre la recherche de la valeur `99`).
3. Tapez `X` + Entrée pour reprendre le jeu, perdez 1 unité (passe à `98`), puis faites **Freeze AR5**.
4. Tapez `T 98` : AR5 liste les adresses candidates ; répétez si nécessaire jusqu'à isoler l'adresse, puis modifiez-la avec `M <adresse>`.
5. Tapez `TX` pour quitter le mode Trainer.

### Étape 6 — Sauvegarder du code, des données ou un état sur `DF1:` (`blank.adf`)
`DF1:` est activé par défaut dans `emu_js_v2` et reconnu directement par Action Replay 5 :
1. Dans le panneau **Disquettes**, chargez une disquette vierge (`blank.adf`) dans **`DF1: Parcourir...`** (ou créez-en une vide depuis l'onglet *Explorateur ADF / HDF* ou un `.adf` de 880 Ko).
2. Entrez dans AR5 (**Freeze AR5** / `PageUp`) et basculez sur `DF1:` :
   - `CD DF1:` (pour travailler directement sur `DF1:`)
   - Si la disquette est vierge non formatée AmigaDOS : `FORMATQ WORK` (formatage rapide de `DF1:` avec le nom `WORK`).
   - `DIR` : vérifie le contenu et l'espace libre sur `DF1:`.
3. Sauvegardez vos données sur `DF1:` (sans toucher à la disquette de la démo/du jeu dans `DF0:`) :
   - `SM DF1:routine.bin $20000 $21000` : sauvegarde un bloc mémoire brut.
   - `SMDATA DF1:data.bin $20000 $21000` / `SMDC DF1:table.s $20000 $20200` : sauvegarde en données ou source assembleur `DC.B`.
   - `SA DF1:save1` : sauvegarde un *freezefile* complet (rechargeable avec `LA DF1:save1` / `LR DF1:save1`).
   - `SP DF1:screen.iff` : sauvegarde l'écran figé en IFF.
4. Cliquez sur **`Sauver .ADF DF1:`** dans `emu_js_v2` pour télécharger votre `.adf` modifié sur votre PC.

### Étape 7 — Reprendre le programme figé (`X`)
- Tapez **`X`** puis **Entrée**.
- **Résultat attendu** : Action Replay 5 restaure la mémoire basse, les registres Custom (`DMACON`, `INTENA`, `COP1LC`, palette) et les registres CPU, puis vous retrouvez immédiatement l'écran du Kickstart 1.3 ou de votre jeu/démo exactement là où il avait été figé.
- *(Pour redémarrer complètement l'Amiga depuis AR5, tapez `RESET`.)*

---

## 2. Synthèse complète des commandes Action Replay 5.2.1

### Contrôle d'exécution & Système
| Commande | Syntaxe | Description |
| :--- | :--- | :--- |
| **`X`** | `X` | Quitte AR5 et reprend le programme figé |
| **`G`** | `G <addr>` | Reprend l'exécution à l'adresse `<addr>` |
| **`GK`** | `GK <addr>` | Coupe DMA/Interruptions et saute à `<addr>` |
| **`RESET`** | `RESET` | Quitte AR5 et redémarre l'Amiga |
| **`KILL`** | `KILL` | Retire AR5 de la mémoire (mode logiciel) |
| **`KILLMEM`** | `KILLMEM` | Tue le programme courant et alloue le buffer piste |
| **`INFO`** | `INFO` | Affiche les paramètres système |
| **`VERSION`** | `VERSION` | Affiche la version d'AR5 |
| **`AVAIL`** | `AVAIL` | Affiche la mémoire disponible |
| **`ARRAM`** | `ARRAM` | Informations sur la RAM Action Replay |
| **`SYSRAM`** | `SYSRAM` | Affiche les blocs mémoire système |
| **`EXECBASE`** (`EXEC`) | `EXECBASE` | Affiche la structure `ExecBase` |
| **`TASKS`** | `TASKS` | Liste des tâches `ExecBase` |
| **`LIBRARIES`** (`LIB`) | `LIBRARIES` | Liste des bibliothèques `ExecBase` |
| **`DEVICES`** (`DEV`) | `DEVICES` | Liste des périphériques `ExecBase` |
| **`RESOURCES`** (`RES`) | `RESOURCES` | Liste des ressources `ExecBase` |
| **`PORTS`** | `PORTS` | Liste des ports `ExecBase` |
| **`INTERRUPTS`** (`INT`) | `INTERRUPTS` | Liste des interruptions `ExecBase` |
| **`EXCEPTIONS`** (`EXC`) | `EXCEPTIONS` | Affiche les vecteurs d'exceptions et d'interruptions |
| **`ALLEXC`** | `ALLEXC` | Active/désactive la capture de toutes les exceptions |
| **`SETEXCEPT`** (`SEXC`) | `SETEXCEPT ...` | Configure le gestionnaire d'exceptions |
| **`ALERT`** | `ALERT (<guru>)` | Affiche les informations d'une alerte Guru |
| **`KEYMAP`** (`KM`) | `KEYMAP <map>` | Sélectionne le keymap (`UK`, `US`, `FR`, `IT`, `DE`...) |
| **`SETMAP`** (`KEY`) | `SETMAP` | Éditeur de keymap |
| **`PAL` / `NTSC`** | `PAL` / `NTSC` | Bascule le mode d'affichage PAL / NTSC |
| **`LED`** | `LED` | Bascule le filtre audio / LED Power |
| **`CACHE`** | `CACHE` | Active/désactive les caches CPU (68020+) |
| **`IMODE`** | `IMODE` | Définit le mode d'interruption |
| **`ROMAVOID`** | `ROMAVOID` | Active/désactive le déclenchement depuis la ROM |
| **`KICKROMADR`** | `KICKROMADR` | Bascule l'adresse Kickstart ROM |
| **`CLRAPI` / `SETAPI`** | `CLRAPI` / `SETAPI` | Supprime / installe le gestionnaire API AR5 |

### Mémoire, Recherche & Édition
| Commande | Syntaxe | Description |
| :--- | :--- | :--- |
| **`M` / `MM`** | `M <addr> (<end>)` | Affiche/édite la mémoire en octets (1 ou 8 lignes) |
| **`MQ`** | `MQ <addr> (<end>)` | Dump rapide Hex/ASCII |
| **`N` / `NN` / `NNN`** | `N <addr> (<end>)` | Affiche/édite la mémoire en ASCII (1 / 8 / 16 lignes) |
| **`NQ`** | `NQ <addr> (<end>)` | Dump rapide ASCII |
| **`NO`** | `NO (<offset>)` | Affiche/définit l'offset du dump ASCII |
| **`Y` / `YY` / `YYY`** | `Y <addr> (<end>)` | Affiche/édite la mémoire en binaire (1 / 8 / 16 lignes) |
| **`YS`** | `YS (<width>)` | Largeur de données pour `Y` |
| **`ASCII`** | `ASCII` | Table des caractères ASCII |
| **`O`** | `O <start> <end> <str>` | Remplit une zone mémoire avec une chaîne/valeur |
| **`WS`** | `WS <addr> <str>` | Écrit une chaîne en mémoire |
| **`ADD`** | `ADD <start> <end> <val>` | Ajoute une valeur à une plage mémoire |
| **`TRANS`** (`I`) | `TRANS <src> <end> <dst>` | Copie un bloc mémoire |
| **`COMP`** (`V`) | `COMP <src> <end> <dst>` | Compare deux blocs mémoire |
| **`F` / `FS` / `FR`** | `F <str> <start> <end>` | Recherche chaîne (`F`), insensible casse (`FS`), relative (`FR`) |
| **`FA` / `FAQ`** | `FA <addr> <start> <end>` | Recherche d'opcode adressant `<addr>` (normal / rapide) |
| **`FC`** | `FC` | Recherche Rob Northen Copylock |
| **`CI`** | `CI` | Affiche les infos Copylock |
| **`ROBD`** | `ROBD` | Active/désactive le décrypteur Rob Northen |
| **`PACK` / `UNPACK`** | `PACK` / `UNPACK` | Compresse / décompresse un bloc mémoire |
| **`MEMCODE`** | `MEMCODE` | Encode une zone mémoire via `EOR.B` |
| **`CRC16` / `CRC32`** | `CRC16 <start> <end>` | Calcule le CRC16 / CRC32 d'une plage mémoire |
| **`RAMTEST`** | `RAMTEST` | Teste l'intégrité de la RAM |

### Assembleur, Désassembleur & Débogueur
| Commande | Syntaxe | Description |
| :--- | :--- | :--- |
| **`A`** | `A <addr>` | Assembleur interactif 68k en ligne |
| **`D` / `DD` / `DDD`** | `D <addr> (<end>)` | Désassembleur 68k (1 / 8 / 16 lignes) |
| **`DBG`** | `DBG` | Lance le débogueur plein écran |
| **`R` / `RC` / `RF` / `RM`** | `R` / `RC` / `RF` / `RM` | Registres CPU / Contrôle (020+) / FPU / MMU |
| **`ST` / `TR`** | `ST` / `TR` | Trace pas à pas (avec `ST` ou sans `TR` sous-routines) |
| **`B` / `BS` / `BD` / `BDA`** | `BS <addr>` | Lister (`B`), poser (`BS`), supprimer (`BD` / `BDA`) un breakpoint |
| **`MW` / `MS` / `MD` / `MDA`** | `MS <addr>` | Lister (`MW`), poser (`MS`), supprimer (`MD` / `MDA`) un memwatchpoint |
| **`DEEPMW`** | `DEEPMW` | Active/désactive le memwatch profond |
| **`TF` / `TFD`** | `TF` / `TFD` | Cherche / supprime les opcodes décrémentants |

### Copper, Vidéo, Couleurs, Sprites & Audio
| Commande | Syntaxe | Description |
| :--- | :--- | :--- |
| **`C`** | `C <1\|2\|addr>` | Désassembleur de Copperlist (`COP1LC`, `COP2LC` ou adresse) |
| **`E` / `EA`** | `E` / `EA` | Affiche/édite les registres Custom / palette AGA complète |
| **`CHIPREGS`** (`CREG`) / **`DCHIP`** | `CHIPREGS` / `DCHIP` | Informations sur les registres Custom |
| **`COLOR`** (`COLOUR`) / **`RCOLOR`** | `COLOR` / `RCOLOR` | Règle / réinitialise les couleurs d'AR5 |
| **`P` / `PC`** | `P` / `PC` | Affiche l'image courante / *mempeeker* (+ compteur d'énergie) |
| **`SP` / `SPM`** | `SP <nom>` / `SPM <nom>` | Sauve l'image courante / l'image du *mempeeker* sur disquette |
| **`SPR`** | `SPR` | Affiche/édite les sprites matériels |
| **`TRACKER`** (`SRIP`) | `TRACKER` | Ripper de modules Soundtracker / ProTracker en mémoire |
| **`SCAN`** | `SCAN <start> <end>` | Recherche des samples audio en mémoire |

### Mode Trainer & Mémo
| Commande | Syntaxe | Description |
| :--- | :--- | :--- |
| **`TS`** | `TS <val>` | Démarre une recherche Trainer pour `<val>` |
| **`T`** | `T (<val>)` | Continue la recherche / affiche les adresses trouvées |
| **`TX`** | `TX` | Quitte le mode Trainer |
| **`TDS` / `TDC` / `TD` / `TDI` / `TDD` / `TDX`** | `TDS` ... | Deep Trainer (démarrer, compter changements, lister, supprimer, quitter) |
| **`TMS` / `TM` / `TMD`** | `TMS ...` | Ajoute / affiche / supprime une remarque sur le programme |

### Disquettes, Fichiers, Bootblock, Virus & Sauvegarde d'état
| Commande | Syntaxe | Description |
| :--- | :--- | :--- |
| **`DIR` / `DIRA` / `CD`** | `DIR` / `DIRA` / `CD <dir>` | Liste les fichiers (récursif avec `DIRA`), change de dossier |
| **`COPY` / `RENAME` / `DELETE` / `MAKEDIR` / `RELABEL`** | `COPY <src> <dst>` ... | Gestion de fichiers et dossiers AmigaDOS |
| **`TYPE` / `DUMP`** | `TYPE <f>` / `DUMP <f>` | Affiche un fichier texte / dump hexadécimal |
| **`FCRC16` / `FCRC32`** | `FCRC16 <f>` / `FCRC32 <f>` | Calcule le CRC16 / CRC32 d'un fichier |
| **`LA` / `LR` / `SA` / `SR`** | `SA <nom>` / `LA <nom>` | Sauve / charge un *freezefile* complet sur disquette (`LR`/`SR` = + lancement) |
| **`LM` / `SM` / `SMDATA` / `SMDC`** | `SM <nom> <start> <end>` | Charge / sauve un bloc mémoire brut (`DATA` ou `DC.B`) |
| **`SQ` / `SQR` / `LQ` / `LQR` / `EXQ` / `EXQR` / `SQMEM`** | `SQ` / `LQ` ... | Sauvegarde/chargement rapide en RAMDisk AR5 |
| **`XCOPY`** | `XCOPY` | Lance **X-Copy** intégré |
| **`DCOPY` / `CODECOPY` (`CCOPY`) / `CODE`** | `DCOPY` / `CCOPY` | Copie AmigaDOS / copie encodée |
| **`FORMAT` / `FORMATQ` / `FORMATV`** | `FORMAT <nom>` | Formate une disquette (normal / rapide / vérifié) |
| **`DISKCHECK` (`DCHK`) / `DISKWIPE` (`DWIPE`)`** | `DISKCHECK` / `DISKWIPE` | Vérifie / efface une disquette |
| **`INSTALL` (`INST`) / `BOOTCHK` / `BOOTCODE` / `BOOTPROT`** | `INSTALL` ... | Installe un bootblock, vérifie checksum, protège |
| **`BAMCHK` / `DATACHK`** | `BAMCHK` / `DATACHK` | Checksum bloc BAM / bloc de données |
| **`VIRUS` / `KILLVIRUS` (`KVIR`)`** | `VIRUS` / `KILLVIRUS` | Détecte et supprime les virus en mémoire |
| **`RS` / `RT` / `RB` / `RR` / `RPS` / `RPB` / `RP`** | `RS ...` | Lecture secteurs / pistes / octets / MFM brut / PDOS |
| **`WT` / `WR` / `WP` / `MFM` / `DMON` / `CLRDMON`** | `WT ...` | Écriture pistes / MFM / décodeur MFM / moniteur disque |
| **`DISKIO` / `DOSIO` / `RNC` / `SLOADER`** | `DISKIO` / `DOSIO` | Installe les routines Rob Northen DISKIO/DOSIO / RNC |

### Périphériques, Série, Imprimante & Flash (DeMoN)
| Commande | Syntaxe | Description |
| :--- | :--- | :--- |
| **`MEGASTICK` (`MST`) / `LSTICK` / `SSTICK` / `CLRSTICK` / `NOSTICK`** | `MEGASTICK` ... | Gestionnaire joystick MegaStick |
| **`PRT` / `SMALLCHAR` (`SCHAR`) / `NORMALCHAR` (`NCHAR`)`** | `PRT <str>` | Impression chaîne / taille de police imprimante |
| **`SER` / `SERSPEED` / `SERTYPE` / `AXFER` / `USB`** | `SER` ... | Console série / AmigaXfer / USB |
| **`RFY` / `RFYG` / `RY` / `RYG` / `SFY` / `SY`** | `RFY` ... | Transferts YMODEM / YMODEM-G via port série |
| **`FLASH` / `SAVECFG` / `RESETCFG`** | `SAVECFG` / `RESETCFG` | Flash firmware DeMoN / sauvegarde & réinitialisation config |
