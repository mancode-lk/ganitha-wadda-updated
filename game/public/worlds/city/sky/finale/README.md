# city / finale: Dusk (levels 28-30)

Source: Poly Haven `evening_road_01_puresky` (CC0): 1k .hdr for light, 8k tonemapped JPG for the display images. See `../README.md` for the formats.

- `band.ktx2` 2816x896, UASTC+zstd RDO λ=1, 1.52 MB
- `pano.ktx2` 2560x640, UASTC+zstd RDO λ=2, 0.98 MB
- `ibl.hdr` 512x256 RGBE, 0.20 MB; `fogsky.hdr` 64x32 RGBE, 0.01 MB
- `sky.json`: sun 35.0° / 9.3°, intensity 0.002, colour [1.000, 0.632, 0.237], disc not drawn; EV 0.5 (×1.41421); environment intensity 1; grade `neon-dusk`.
- Calibration: reference metering against Poly Haven's tonemap (no sun disc in the photograph: the grey-card rule has no key light to meter, so the gameplay band is metered to the mean display luminance of Poly Haven's tonemapped JPG); the 18 % card reads 0.21 sRGB at EV 0 and 0.29 at this sky's EV.
- No direct sun in this photograph: the sun light is effectively off (intensity above); the scene is lit by the IBL/SH9. `sun.dir` is the brightest glow, for the glow sprite and backlight direction.
- Decode the KTX2 images with `x = y/(1-y)/1.41421` (y ≤ 0.995).
