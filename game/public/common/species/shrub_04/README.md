# shrub_04

plant for every world (common pack). Source: Poly Haven [shrub_04](https://polyhaven.com/a/shrub_04), CC0 1.0 Universal (public domain).

- Split variants: the source mesh holds several small plants side by side.

| File | What |
| --- | --- |
| `shrub_04_lod0.glb` | LOD0: 2 variant node(s), 7978 tris in total, max 3995 per variant, 92 KB |
| `shrub_04_lod1.glb` | LOD1: 2 variant node(s), 1960 tris in total, max 984 per variant, 39 KB |
| `shrub_04_albedo.ktx2` | albedo, 512x512, 10 mips, ETC1S (BasisLZ), srgb: RGB albedo (sRGB), no alpha |
| `species.json` | LOD files, triangle counts, bounds, materials, wind and impostor data |

**Loading.** `GLTFLoader` + `KTX2Loader` (transcoder in `public/basis/`) + `MeshoptDecoder`. The GLBs use
`EXT_meshopt_compression`, `KHR_mesh_quantization` (8-bit normals, 16-bit UVs) and `KHR_texture_basisu`; positions use
the meshopt EXPONENTIAL filter and decode to float32 metres with no dequantisation transform, so a variant mesh can go
straight into an `InstancedMesh`. Both LODs reference the same `.ktx2` files: build the material once and reuse it for LOD1.

**Materials.** `shrub_04` FoliageMaterial, OPAQUE, double-sided, roughness 1.

**Wind.** COLOR_0: R trunk flex (normalised height squared), G phase (per leaf/card/blade), B leaf-flutter mask, A baked AO. swayScale 0.03, flutterScale 1.
GLTFLoader turns `vertexColors` on when `COLOR_0` exists: switch it off on the material (or use the FoliageMaterial) or the wind data tints the plant.

