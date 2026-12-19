# `newGFX` — Amiga Graphic Studio v2

Utilitaire standalone (HTML / CSS / JS) combinant la **conversion couleur perceptuelle** inspirée de `RetroPix` et la **génération de bitplanes + Copperlist Amiga OCS/ECS** de `gfx`, avec la contrainte stricte **`COLOR00` toujours noir (`$000`)**.

---

## 1. Fonctionnalités

- **Chargement d'image** : PNG, JPG, WebP, BMP par sélecteur, **glisser-déposer** ou **coller (`Ctrl+V`)**, plus un bouton **Image Test**.
- **Format & Cadrage Amiga** :
  - Préréglages : `320×256` (OCS LoRes PAL), `320×200` (NTSC), `640×256` (HiRes), `Originale` (alignée sur 8 px) ou personnalisée.
  - Cadrage : *Entier* (bandes noires `COLOR00`), *Remplir*, ou *Étirer*.
  - Modes : **1 à 5 bitplanes** (2 à 32 couleurs) et **6 bitplanes EHB** (64 couleurs).
- **Quantification perceptuelle & Tramage** ([`quantize.js`](quantize.js)) :
  - Algorithmes de palette : **k-means perceptuel**, **Wu (variance min.)**, **Median Cut**, **Octree**.
  - Espaces de couleur : **OkLab**, **CIELAB**, **YUV**, **RGB**.
  - Tramage : **Aucun**, **Floyd-Steinberg**, **Jarvis-Judice-Ninke**, **Stucki**, **Atkinson**, **Sierra Lite**, **Bayer 4×4**, avec balayage serpentin et curseur de force.
  - Ajustements image en direct : Auto-levels, Exposition, Gamma, Contraste, Saturation, Netteté.
- **Règle `COLOR00 = $000` (Noir verrouillé)** :
  - La couleur 0 est systématiquement forcée à `#000` (`$000` en RGB4) lors de la construction de la palette, de la génération des bitplanes et de l'export Copperlist.
  - Éditeur RGB4 (`0..15`) sur les couleurs `1..31` avec aperçu immédiat.
- **Visualiseur & Exports Amiga** ([`bitplanes.js`](bitplanes.js)) :
  - Aperçu des **bitplanes individuels** (`Plane 0` → `Plane 5`).
  - **Export `.RAW`** (Planar ou Interleaved par ligne).
  - **Export `.PAL`** (mots 16 bits big-endian `COLOR00..31`).
  - **Export `.COP`** (Copperlist binaire) et **`.S`** (source assembleur 68000 Devpac complet avec `DIWSTRT/STOP`, `DDFSTRT/STOP`, `BPLCON0`, `BPL1/2MOD`, `COLOR00..31` et données bitplanes).

---

## 2. Fichiers

| Fichier | Rôle |
| :--- | :--- |
| [`index.html`](index.html) | Interface studio 3 colonnes |
| [`style.css`](style.css) | Feuille de style sombre responsive |
| [`quantize.js`](quantize.js) | Ajustements, espaces couleur (OkLab/LAB/YUV/RGB), quantificateurs et tramage |
| [`bitplanes.js`](bitplanes.js) | Encodage bitplanes Amiga, palette `.PAL`, Copperlist et export `.S` |
| [`main.js`](main.js) | Orchestration UI, aperçus, éditeur de palette et exports |
