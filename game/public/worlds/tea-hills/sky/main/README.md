# tea-hills / main: Misty morning (levels 31-37)

Source: Poly Haven `kloofendal_28d_misty_puresky` (CC0): 1k .hdr for light, 8k tonemapped JPG for the display images. See `../README.md` for the formats.

- `band.ktx2` 2816x896, UASTC+zstd RDO λ=1, 1.11 MB
- `pano.ktx2` 3072x768, UASTC+zstd RDO λ=2, 0.98 MB
- `ibl.hdr` 512x256 RGBE, 0.19 MB; `fogsky.hdr` 64x32 RGBE, 0.01 MB
- `sky.json`: sun -55.0° / 28.5°, intensity 0.418, colour [0.954, 1.000, 0.978], disc drawn; EV 0.1 (×1.07177); environment intensity 1; grade `highland-mist`.
- Calibration: reference metering against Poly Haven's tonemap (sky outweighs the sun on the card (sun 17 %): the grey-card rule has no key light to meter, so the gameplay band is metered to the mean display luminance of Poly Haven's tonemapped JPG); the 18 % card reads 0.35 sRGB at EV 0 and 0.37 at this sky's EV.
- Decode the KTX2 images with `x = y/(1-y)/1.07177` (y ≤ 0.995).
