# rock_moss_set_01

rock for the jungle world. Source: Poly Haven [rock_moss_set_01](https://polyhaven.com/a/rock_moss_set_01), CC0 1.0 Universal (public domain).

| File | What |
| --- | --- |
| `rock_moss_set_01_lod0.glb` | LOD0: 4 variant node(s), 8823 tris in total, max 2448 per variant, 103 KB |
| `rock_moss_set_01_lod1.glb` | LOD1: 4 variant node(s), 2209 tris in total, max 614 per variant, 36 KB |
| `rock_moss_set_01_albedo.ktx2` | albedo, 1024x1024, 11 mips, ETC1S (BasisLZ), srgb: RGB albedo (sRGB, AO pre-multiplied), no alpha; constant roughness 0.842 (material roughnessFactor) |
| `rock_moss_set_01_normal.ktx2` | normal, 512x512, 10 mips, ETC1S (BasisLZ), linear: tangent-space normal, OpenGL convention (+Y up), RGB |
| `species.json` | LOD files, triangle counts, bounds, materials, wind and impostor data |

**Loading.** `GLTFLoader` + `KTX2Loader` (transcoder in `public/basis/`) + `MeshoptDecoder`. The GLBs use
`EXT_meshopt_compression`, `KHR_mesh_quantization` (8-bit normals, 16-bit UVs) and `KHR_texture_basisu`; positions use
the meshopt EXPONENTIAL filter and decode to float32 metres with no dequantisation transform, so a variant mesh can go
straight into an `InstancedMesh`. Both LODs reference the same `.ktx2` files: build the material once and reuse it for LOD1.

**Materials.** `rock_moss_set_01` WorldMaterial, OPAQUE, roughness 0.842.

