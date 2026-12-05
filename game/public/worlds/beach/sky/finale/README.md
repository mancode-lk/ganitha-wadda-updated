# beach / finale: Sunset (levels 18-20)

Source: Poly Haven `qwantani_sunset_puresky` (CC0): 1k .hdr for light, 8k tonemapped JPG for the display images. See `../README.md` for the formats.

- `band.ktx2` 2816x896, UASTC+zstd RDO λ=1, 1.19 MB
- `pano.ktx2` 3072x768, UASTC+zstd RDO λ=2, 0.98 MB
- `ibl.hdr` 512x256 RGBE, 0.17 MB; `fogsky.hdr` 64x32 RGBE, 0.01 MB
- `sky.json`: sun 40.0° / 6.1°, intensity 3.888, colour [1.000, 0.345, 0.022], disc drawn; EV 0.2 (×1.1487); environment intensity 1; grade `sunset-glitter`.
- Calibration: design grey-card rule (sun is the key light (47 % of the card irradiance): design grey-card rule); the 18 % card reads 0.46 sRGB at EV 0 and 0.50 at this sky's EV.
- Decode the KTX2 images with `x = y/(1-y)/1.1487` (y ≤ 0.995).
