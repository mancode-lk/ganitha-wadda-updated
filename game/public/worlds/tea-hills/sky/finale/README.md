# tea-hills / finale: Sunrise (levels 38-40)

Source: Poly Haven `kloppenheim_06_puresky` (CC0): 1k .hdr for light, 8k tonemapped JPG for the display images. See `../README.md` for the formats.

- `band.ktx2` 2816x896, UASTC+zstd RDO λ=1, 1.60 MB
- `pano.ktx2` 2560x640, UASTC+zstd RDO λ=2, 0.92 MB
- `ibl.hdr` 512x256 RGBE, 0.18 MB; `fogsky.hdr` 64x32 RGBE, 0.01 MB
- `sky.json`: sun 40.0° / 4.6°, intensity 0.002, colour [1.000, 0.498, 0.106], disc not drawn; EV 0.2 (×1.1487); environment intensity 1; grade `sunrise-rays`.
- Calibration: reference metering against Poly Haven's tonemap (no sun disc in the photograph: the grey-card rule has no key light to meter, so the gameplay band is metered to the mean display luminance of Poly Haven's tonemapped JPG); the 18 % card reads 0.18 sRGB at EV 0 and 0.21 at this sky's EV.
- No direct sun in this photograph: the sun light is effectively off (intensity above); the scene is lit by the IBL/SH9. `sun.dir` is the brightest glow, for the glow sprite and backlight direction.
- Decode the KTX2 images with `x = y/(1-y)/1.1487` (y ≤ 0.995).
