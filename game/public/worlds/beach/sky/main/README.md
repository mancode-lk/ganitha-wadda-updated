# beach / main: Late afternoon (levels 11-17)

Source: Poly Haven `qwantani_late_afternoon_puresky` (CC0): 1k .hdr for light, 8k tonemapped JPG for the display images. See `../README.md` for the formats.

- `band.ktx2` 2816x896, UASTC+zstd RDO λ=1, 1.23 MB
- `pano.ktx2` 3072x768, UASTC+zstd RDO λ=2, 0.91 MB
- `ibl.hdr` 512x256 RGBE, 0.17 MB; `fogsky.hdr` 64x32 RGBE, 0.01 MB
- `sky.json`: sun 45.0° / 19.1°, intensity 3.546, colour [1.000, 0.807, 0.571], disc drawn; EV -0.2 (×0.870551); environment intensity 0.9; grade `golden-postcard`.
- Calibration: design grey-card rule (sun is the key light (77 % of the card irradiance): design grey-card rule); the 18 % card reads 0.46 sRGB at EV 0 and 0.42 at this sky's EV.
- Decode the KTX2 images with `x = y/(1-y)/0.870551` (y ≤ 0.995).
