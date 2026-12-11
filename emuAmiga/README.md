# `emu_js_v2` — Émulateur Amiga SAE v2 (HTML / JavaScript / CSS)

Refonte complète et **100% standalone** de l'émulateur Amiga basé sur le moteur **SAE (Scripted Amiga Emulator)**, avec une interface inspirée de `EmulateurORICJS`. Fonctionne directement dans tout navigateur moderne (y compris en ouverture directe `file://` sans serveur HTTP ni compilation).

---

## 1. Caractéristiques principales

- **Affichage proportionnel fixe** : fenêtre écran légèrement agrandie (`max-width: 864px`) conservant strictement le ratio natif Amiga de `emu_js` (`720×568`, soit `2×` de `360×284`, proportions non modifiables par l'utilisateur), avec option **Scanlines CRT** et **Capture `.PNG`**.
- **Modèles Amiga complets** : sélecteur rapide et configuration détaillée pour **Amiga 500, 500+, 600, 1000, 1200, 2000, 3000 et 4000** (CPU 68000/68010/68020/68030, OCS/ECS/AGA, Chip/Slow/Fast/Z3 RAM).
- **ROM AROS intégrée** : Kickstart AROS (`aros-amiga-m68k-rom.bin` et `aros-amiga-m68k-ext.bin`) embarquée directement pour démarrer immédiatement hors ligne, avec possibilité de charger une ROM Kickstart personnalisée (`.rom`) dans **Config complète > ROM**.
- **Catalogues embarqués (Combo Box)** :
  - **Jeux** (`catalog_jeux.js` généré depuis `../jeux/`) : 9 titres prêts à démarrer dans `DF0:`.
  - **Démos** (`catalog_demos.js` généré depuis `../demos/`) : 13 démos prêtes à démarrer dans `DF0:`.
- **Disquettes personnelles (`DF0:` / `DF1:` / `DF2:` / `DF3:`)** : chargement de fichiers locaux `.adf`, `.adz`, `.dms`, `.ipf` via sélecteur de fichier ou **glisser-déposer** sur l'écran, éjection et sauvegarde des disquettes modifiées (`Sauver .ADF`).
- **Démarrage sur Disque Dur (`.HDF`)** : panneau dédié permettant de charger un fichier image disque dur (`.hdf`, `.img`, `.vhd`), d'activer automatiquement le contrôleur IDE si nécessaire, de régler la géométrie (Surfaces, Secteurs, Blocksize, Bootpri, Nom du volume) et de booter directement sur le disque dur (**Démarrer sur HD**).
- **Manette / Joystick USB (HTML5 Gamepad API)** :
  - Détection automatique des manettes et joysticks USB branchés.
  - Sélection du port Amiga (**Port 2 Joystick** ou **Port 1 Souris/Joy**).
  - Support du stick analogique, du D-Pad et apprentissage bouton par bouton (`Haut`, `Bas`, `Gauche`, `Droite`, `Fire 1`, `Fire 2`, `Fire 3`) sauvegardé dans `localStorage`.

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
| [`catalog_jeux.js`](catalog_jeux.js) | Catalogue embarqué des images `.adf` du dossier `../jeux/` |
| [`catalog_demos.js`](catalog_demos.js) | Catalogue embarqué des images `.adf` du dossier `../demos/` |
| [`roms/`](roms/) | Sauvegarde brute des ROMs (optionnelle à l'exécution, tout étant déjà embarqué dans `aros_roms.js`) |
| [`sae/`](sae/) | Cœur d'émulation Amiga SAE (CPU 68k, OCS/ECS/AGA, Paula, CIA, IDE, Hardfile, Disquettes) |

---

## 4. Clavier PC & Touches Amiga

- **Amiga Gauche (`Left Amiga`)** : touche **Windows / Super Gauche** (`MetaLeft`)
- **Amiga Droite (`Right Amiga`)** : touche **Windows / Super Droite** (`MetaRight`)
- **Reset Amiga (`Ctrl + A + A`)** : `Ctrl + Super Gauche + Super Droite`, ou plus simplement via le bouton **Reset** en haut de l'interface (recommandé sous Linux/Windows où la touche `Super` est souvent interceptée par le système).
