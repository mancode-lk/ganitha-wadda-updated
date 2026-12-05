# pachira_aquatica_01

tree for the jungle world. Source: Poly Haven [pachira_aquatica_01](https://polyhaven.com/a/pachira_aquatica_01), CC0 1.0 Universal (public domain).

| File | What |
| --- | --- |
| `pachira_aquatica_01_lod0.glb` | LOD0: 1 variant node(s), 7999 tris in total, max 7999 per variant, 73 KB |
| `pachira_aquatica_01_lod1.glb` | LOD1: 1 variant node(s), 2455 tris in total, max 2455 per variant, 31 KB |
| `pachira_aquatica_01_bark_albedo.ktx2` | albedo, 512x512, 10 mips, ETC1S (BasisLZ), srgb: RGB albedo (sRGB, AO pre-multiplied), no alpha; constant roughness 0.677 (material roughnessFactor) |
| `pachira_aquatica_01_bark_normal.ktx2` | normal, 256x256, 9 mips, ETC1S (BasisLZ), linear: tangent-space normal, OpenGL convention (+Y up), RGB |
| `pachira_aquatica_01_leaves_albedo.ktx2` | albedo, 512x512, 10 mips, ETC1S (BasisLZ), srgb: RGB albedo (sRGB), no alpha |
| `species.json` | LOD files, triangle counts, bounds, materials, wind and impostor data |

**Loading.** `GLTFLoader` + `KTX2Loader` (transcoder in `public/basis/`) + `MeshoptDecoder`. The GLBs use
`EXT_meshopt_compression`, `KHR_mesh_quantization` (8-bit normals, 16-bit UVs) and `KHR_texture_basisu`; positions use
the meshopt EXPONENTIAL filter and decode to float32 metres with no dequantisation transform, so a variant mesh can go
straight into an `InstancedMesh`. Both LODs reference the same `.ktx2` files: build the material once and reuse it for LOD1.

**Materials.** `pachira_aquatica_01_bark` FoliageMaterial, OPAQUE, roughness 0.677; `pachira_aquatica_01_leaves` FoliageMaterial, OPAQUE, double-sided, roughness 1.

**Wind.** COLOR_0: R trunk flex (normalised height squared), G phase (per leaf/card/blade), B leaf-flutter mask, A baked AO. swayScale 0.156, flutterScale 1.
GLTFLoader turns `vertexColors` on when `COLOR_0` exists: switch it off on the material (or use the FoliageMaterial) or the wind data tints the plant.

**Impostor.** Row 3 of `../impostors/impostors.json` (16 yaw frames, see that folder's README).

