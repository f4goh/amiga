# `emu_js_v2` — Émulateur Amiga SAE v2 (HTML / JavaScript / CSS)

Refonte complète et **100% standalone** de l'émulateur Amiga basé sur le moteur **SAE (Scripted Amiga Emulator)**, avec une interface inspirée de `EmulateurORICJS`. Fonctionne directement dans tout navigateur moderne (y compris en ouverture directe `file://` sans serveur HTTP ni compilation).

---

## 1. Caractéristiques principales

- **Affichage proportionnel fixe** : fenêtre écran légèrement agrandie (`max-width: 864px`) conservant strictement le ratio natif Amiga de `emu_js` (`720×568`, soit `2×` de `360×284`, proportions non modifiables par l'utilisateur), avec option **Scanlines CRT** et **Capture `.PNG`**.
- **Modèles Amiga complets** : sélecteur rapide et configuration détaillée pour **Amiga 500, 500+, 600, 1000, 1200, 2000, 3000 et 4000** (CPU 68000/68010/68020/68030, OCS/ECS/AGA, Chip/Slow/Fast/Z3 RAM).
- **ROM AROS intégrée** : Kickstart AROS (`aros-amiga-m68k-rom.bin` et `aros-amiga-m68k-ext.bin`) embarquée directement pour démarrer immédiatement hors ligne, avec possibilité de charger une ROM Kickstart personnalisée (`.rom`) dans **Config complète > ROM**.
- **Catalogues embarqués (Combo Box)** :
  - **Jeux** (`catalog_jeux.js` généré depuis `../jeux/`) : `Gravity-Force` prêt à démarrer dans `DF0:`.
<<<<<<< Updated upstream
  - **Démos** (`catalog_demos.js` généré depuis `../demos/`) : 13 démos prêtes à démarrer dans `DF0:`.
=======
  - **Démos** (`catalog_demos.js` généré depuis `../demos/`) : 11 démos prêtes à démarrer dans `DF0:`.
>>>>>>> Stashed changes
- **Disquettes personnelles (`DF0:` / `DF1:` / `DF2:` / `DF3:`)** : chargement de fichiers locaux `.adf`, `.adz`, `.dms`, `.ipf` via sélecteur de fichier ou **glisser-déposer** sur l'écran, éjection et sauvegarde des disquettes modifiées (`Sauver .ADF`).
- **Démarrage sur Disque Dur (`.HDF`)** :
  - **Catalogue intégré (`Disques DH0`)** : `WB1.3.HDF` (Workbench 1.3 pour Amiga 500) sélectionnable directement via la combo box dans `catalog_hdf.js` (extensible pour de futurs `.HDF` Amiga 1200), ainsi que le chargement de fichiers `.hdf`, `.img`, `.vhd` personnels.
  - **Compatibilité Amiga 500 (Kickstart 1.3) & Amiga 600/1200/4000** : sur Amiga 500 Kickstart 1.3, le pilote virtuel AutoConfig Zorro-II `uaehf.device` ([`sae/uaehf.js`](sae/uaehf.js)) prend automatiquement le relais pour booter directement sur `DH0:` ; sur Amiga 600/1200/4000, le contrôleur IDE Gayle (`scsi.device`) est activé automatiquement.
  - **Sauvegarde `.HDF`** : bouton **Sauver .HDF** permettant d'exporter l'image disque dur montée (y compris les modifications effectuées sous Workbench).
- **Explorateur & Éditeur ADF / HDF (onglet dédié)** :
  - Ouverture de tout fichier `.ADF` ou `.HDF` (OFS/FFS, avec ou sans RDB) par sélecteur de fichier, glisser-déposer ou lecture directe depuis `DF0:`, `DF1:` ou `HD0:`, avec bouton **Fermer le disque**.
  - Navigation dans les dossiers, extraction de fichiers individuels, **ajout de nouveaux fichiers**, **création de dossiers**, **renommage** et **suppression**.
  - **Sauvegarde / Export** du `.ADF` ou `.HDF` modifié et montage direct dans `DF0:` ou `HD0:`.
- **Manette / Joystick USB (HTML5 Gamepad API)** :
  - Détection automatique des manettes et joysticks USB branchés.
  - Sélection du port Amiga (**Port 2 Joystick** ou **Port 1 Souris/Joy**).
  - Support du stick analogique, du D-Pad et apprentissage bouton par bouton (`Haut`, `Bas`, `Gauche`, `Droite`, `Fire 1`, `Fire 2`, `Fire 3`) sauvegardé dans `localStorage`.
- **Cartouche Action Replay 5 (DeMoN v1 / AR MKIII)** :
  - ROM embarquée `ActionReplay5.2.1-DeMoN-v1.rom` (256 Ko mappés en `$400000–$43FFFF` + 1 Mo de RAM cartouche en `$440000–$53FFFF` et shadowing des registres Custom en `$4FF000`), avec possibilité de charger une ROM `.rom`/`.bin` personnalisée.
  - **Bouton poussoir Freeze** : bouton **Freeze AR5** dans la barre supérieure, **Bouton Freeze (`PageUp`)** dans le panneau *Cartouche Action Replay 5*, ou touche clavier **`PageUp`** pour déclencher le NMI (Level 7) et ouvrir le moniteur/menu Action Replay 5 (voir le tutoriel et la synthèse des commandes dans [`readme_AR5.md`](readme_AR5.md)).

---

## 2. Utilisation rapide

1. Ouvrez [`index.html`](index.html) directement dans votre navigateur (Chrome, Firefox, Edge).
2. Choisissez un jeu dans la combo box **Jeux** ou une démo dans **Démos** (l'Amiga démarre automatiquement si *Auto-démarrer au chargement* est coché).
3. Vous pouvez aussi charger votre propre disquette `.adf` dans `DF0:`/`DF1:`, ou charger un disque dur `.hdf` et cliquer sur **Démarrer sur HD**.
4. Cliquez sur **Config complète** pour accéder à tous les paramètres avancés (CPU, Chipset, RAM, ROM, Disquettes DF0–DF3, Mount IDE/PCMCIA, Vidéo, Audio Paula, Ports).

---

## 3. Structure des fichiers

| Fichier / Dossier | Rôle |
| :--- | :--- |
| [`index.html`](index.html) | Structure HTML5 de l'interface et du configurateur complet |
| [`style.css`](style.css) | Feuille de style sombre inspirée de `EmulateurORICJS` |
| [`main.js`](main.js) | Contrôleur principal, cycle de vie SAE, catalogues, disquettes, HD et drag & drop |
| [`config_ui.js`](config_ui.js) | Gestionnaire complet de la configuration matérielle et logicielle SAE |
| [`gamepad.js`](gamepad.js) | Gestionnaire Joystick / Manette USB (Gamepad API + apprentissage des boutons) |
| [`aros_roms.js`](aros_roms.js) | ROMs Kickstart & Extended AROS embarquées pour le mode standalone |
| [`ar5_rom.js`](ar5_rom.js) | ROM `ActionReplay5.2.1-DeMoN-v1.rom` (256 Ko) embarquée pour le mode standalone |
| [`catalog_jeux.js`](catalog_jeux.js) | Catalogue embarqué des images `.adf` du dossier `../jeux/` |
| [`catalog_demos.js`](catalog_demos.js) | Catalogue embarqué des images `.adf` du dossier `../demos/` |
| [`catalog_hdf.js`](catalog_hdf.js) | Catalogue embarqué des images disque dur `.hdf` (`WB1.3.HDF`) |
| [`roms/`](roms/) | Sauvegarde brute des ROMs (optionnelle à l'exécution, tout étant déjà embarqué dans `aros_roms.js`) |
| [`explorer/`](explorer/) | Explorateur & éditeur `.ADF`/`.HDF` (`adf.js`, `hdf.js`, `disk_explorer.js`) issu de `WebADF Explorer` |
| [`sae/`](sae/) | Cœur d'émulation Amiga SAE (CPU 68k, OCS/ECS/AGA, Paula, CIA, IDE, Hardfile, Disquettes) |

---

## 4. Clavier PC & Touches Amiga

- **Amiga Gauche (`Left Amiga`)** : touche **Windows / Super Gauche** (`MetaLeft`)
- **Amiga Droite (`Right Amiga`)** : touche **Windows / Super Droite** (`MetaRight`)
- **Reset Amiga (`Ctrl + A + A`)** : `Ctrl + Super Gauche + Super Droite`, ou plus simplement via le bouton **Reset** en haut de l'interface (recommandé sous Linux/Windows où la touche `Super` est souvent interceptée par le système).
- **Bouton poussoir Action Replay 5** : touche **`PageUp`** (ou boutons **Freeze AR5** / **Bouton Freeze**).
