# space / main: Deep space (levels 41-50)

Source: custom procedural nebula rendered by `mobile/scripts/blender/nebula.py` (Cycles). See `../README.md` for the formats.

- `band.ktx2` 2816x896, UASTC+zstd RDO λ=1, 1.56 MB
- `pano.ktx2` 2048x512, UASTC+zstd RDO λ=2, 0.86 MB
- `ibl.hdr` 512x256 RGBE, 0.23 MB; `fogsky.hdr` 64x32 RGBE, 0.01 MB
- `sky.json`: sun -50.0° / 25.0°, intensity 3.941, colour [0.930, 0.960, 1.000], disc drawn; EV -0.1 (×0.933033); environment intensity 0.5; grade `deep-space`.
- Calibration: design grey-card rule (key star placed by nebula.py is the key light: design grey-card rule); the 18 % card reads 0.46 sRGB at EV 0 and 0.44 at this sky's EV.
- Decode the KTX2 images with `x = y/(1-y)/0.933033` (y ≤ 0.995).
