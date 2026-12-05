# jungle / finale: Golden hour (levels 8-10)

Source: Poly Haven `table_mountain_2_puresky` (CC0): 1k .hdr for light, 8k tonemapped JPG for the display images. See `../README.md` for the formats.

- `band.ktx2` 2816x896, UASTC+zstd RDO λ=1, 1.36 MB
- `pano.ktx2` 3072x768, UASTC+zstd RDO λ=2, 1.22 MB
- `ibl.hdr` 512x256 RGBE, 0.20 MB; `fogsky.hdr` 64x32 RGBE, 0.01 MB
- `sky.json`: sun 35.0° / 7.3°, intensity 3.428, colour [1.000, 0.845, 0.424], disc drawn; EV 0.3 (×1.23114); environment intensity 1; grade `golden-shafts`.
- Calibration: design grey-card rule (sun is the key light (76 % of the card irradiance): design grey-card rule); the 18 % card reads 0.46 sRGB at EV 0 and 0.52 at this sky's EV.
- Decode the KTX2 images with `x = y/(1-y)/1.23114` (y ≤ 0.995).
