# city / main: Morning (levels 21-27)

Source: Poly Haven `syferfontein_18d_clear_puresky` (CC0): 1k .hdr for light, 8k tonemapped JPG for the display images. See `../README.md` for the formats.

- `band.ktx2` 2816x896, UASTC+zstd RDO λ=1, 1.19 MB
- `pano.ktx2` 3072x768, UASTC+zstd RDO λ=2, 0.98 MB
- `ibl.hdr` 512x256 RGBE, 0.16 MB; `fogsky.hdr` 64x32 RGBE, 0.01 MB
- `sky.json`: sun -65.0° / 18.4°, intensity 3.636, colour [1.000, 0.868, 0.535], disc drawn; EV 0 (×1); environment intensity 0.9; grade `warm-morning`.
- Calibration: design grey-card rule (sun is the key light (83 % of the card irradiance): design grey-card rule); the 18 % card reads 0.46 sRGB at EV 0 and 0.46 at this sky's EV.
- Decode the KTX2 images with `x = y/(1-y)/1` (y ≤ 0.995).
