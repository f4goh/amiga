# `atari_js_v2` — Émulateur Atari ST / STE Hatari v2 (HTML / JS / CSS)

Interface moderne, **responsive (PC Chrome/Firefox & Smartphone)**, inspirée de `EmulateurORICJS` et `emu_js_v2`, basée sur le cœur **Hatari WebAssembly** extrait de `atari_js/` (avec `hatari.wasm` et `hatari.data` récupérés pour fonctionner localement).

---

## 1. Caractéristiques principales

- **Système Atari ST & STE** :
  - Sélecteur **Atari ST** / **Atari STE** (Blitter + son DMA STE).
  - Mémoire RAM configurable : **512 Ko**, **1 Mo**, **2 Mo** ou **4 Mo**.
  - ROM TOS intégrées (`TOS Standard ST` et `TOS 1.62 STE` depuis `hatari.data`) + possibilité de charger un fichier **TOS personnalisé** (`.img` / `.rom`).
- **Lecteurs de disquettes `A:` et `B:`** :
  - Chargement de fichiers personnels `.st`, `.msa`, `.stx`, `.dim` et `.zip` (extraction automatique de l'image disque ou des programmes `.prg`/`.tos`).
  - Lien direct intégré vers [PlanetEmu — Atari ST (.st)](https://www.planetemu.net/roms/atari-st-games-st) pour télécharger des images disques.
  - Option **Reset auto au chargement dans A:** (à décocher pour insérer un Disque 2 sans redémarrer) et glisser-déposer sur l'écran.
  - Éjection de `A:` remonte automatiquement une disquette vierge (`blank.msa`) pour revenir immédiatement au bureau GEM vert lors d'un Reset.
- **Souris & Clavier** :
  - Cliquez dans l'écran Atari pour capturer la souris (`requestPointerLock`), et appuyez sur **`Échap` (`Esc`)** pour libérer le curseur PC.
  - Joystick sur clavier PC : **Flèches directionnelles** + **Ctrl Droit** (`Fire`).
- **Disque Dur virtuel GEMDOS (`C:`)** :
  - Activation/désactivation du disque dur `C:`, ajout de fichiers `.prg`, `.tos`, `.ttp` ou `.zip` dans `/share/hatari/_hd/`, et bouton **Démarrer sur HD (C:)**.
- **Audio WebAudio maîtrisé** :
  - Interception WebAudio native avec réglage du **Volume YM2149 (0–100%)**, case **Audio Muet**, et déblocage automatique de l'`AudioContext` au clic/touche.
- **Manette / Joystick USB (HTML5 Gamepad API)** :
  - Détection automatique des manettes USB, stick analogique + D-Pad, presets (`Flèches + Ctrl Droit`, `Flèches + Espace`, `WASD + Espace`), et apprentissage bouton par bouton sauvegardé dans `localStorage`.
- **Affichage & Plein écran** :
  - Proportions fixes `832:588` (plafonnées à `1440×1018` en plein écran), option **Scanlines CRT**, **Capture `.PNG`**, et mise en page **responsive** PC & Smartphone.

---

## 2. Lancement

> [!NOTE]
> Comme Hatari repose sur WebAssembly (`hatari.wasm` + `hatari.data`), les navigateurs exigent un contexte HTTP/HTTPS pour charger le `.wasm` :
> ```bash
> cd atari_js_v2
> python3 -m http.server 8080
> ```
> Puis ouvrez `http://localhost:8080/index.html` dans Chrome ou Firefox (ou sur votre smartphone sur le même réseau).

---

## 3. Structure des fichiers

| Fichier | Rôle |
| :--- | :--- |
| [`index.html`](index.html) | Structure HTML5 de l'émulateur Atari ST |
| [`style.css`](style.css) | Thème sombre responsive PC & Smartphone |
| [`main.js`](main.js) | Contrôleur principal, hook AudioContext/Volume, lecteurs A:/B:, HD C:, drag & drop |
| [`gamepad.js`](gamepad.js) | Support Joystick / Manette USB (Gamepad API) |
| [`jszip.min.js`](jszip.min.js) | Décompression des archives `.zip` côté navigateur |
| [`hatari.js`](hatari.js) | Runtime Emscripten Hatari |
| `hatari.wasm` / `hatari.data` | Binaire WebAssembly Hatari et système de fichiers embarqué (TOS 1.02 / TOS 1.62) |
