# jungle / main: Morning (levels 1-7)

Source: Poly Haven `kloofendal_38d_partly_cloudy_puresky` (CC0): 1k .hdr for light, 8k tonemapped JPG for the display images. See `../README.md` for the formats.

- `band.ktx2` 2816x896, UASTC+zstd RDO λ=1, 1.59 MB
- `pano.ktx2` 2560x640, UASTC+zstd RDO λ=2, 0.96 MB
- `ibl.hdr` 512x256 RGBE, 0.19 MB; `fogsky.hdr` 64x32 RGBE, 0.01 MB
- `sky.json`: sun -60.0° / 38.0°, intensity 2.271, colour [1.000, 0.958, 0.867], disc drawn; EV 0 (×1); environment intensity 0.9; grade `lush-morning`.
- Calibration: design grey-card rule (sun is the key light (57 % of the card irradiance): design grey-card rule); the 18 % card reads 0.46 sRGB at EV 0 and 0.46 at this sky's EV.
- Decode the KTX2 images with `x = y/(1-y)/1` (y ≤ 0.995).
