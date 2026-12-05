# rock_moss_set_02

rock for the jungle world. Source: Poly Haven [rock_moss_set_02](https://polyhaven.com/a/rock_moss_set_02), CC0 1.0 Universal (public domain).

| File | What |
| --- | --- |
| `rock_moss_set_02_lod0.glb` | LOD0: 4 variant node(s), 6493 tris in total, max 1760 per variant, 80 KB |
| `rock_moss_set_02_lod1.glb` | LOD1: 4 variant node(s), 1627 tris in total, max 441 per variant, 31 KB |
| `rock_moss_set_02_albedo.ktx2` | albedo, 512x512, 10 mips, ETC1S (BasisLZ), srgb: RGB albedo (sRGB, AO pre-multiplied), no alpha; constant roughness 0.929 (material roughnessFactor) |
| `rock_moss_set_02_normal.ktx2` | normal, 512x512, 10 mips, ETC1S (BasisLZ), linear: tangent-space normal, OpenGL convention (+Y up), RGB |
| `species.json` | LOD files, triangle counts, bounds, materials, wind and impostor data |

**Loading.** `GLTFLoader` + `KTX2Loader` (transcoder in `public/basis/`) + `MeshoptDecoder`. The GLBs use
`EXT_meshopt_compression`, `KHR_mesh_quantization` (8-bit normals, 16-bit UVs) and `KHR_texture_basisu`; positions use
the meshopt EXPONENTIAL filter and decode to float32 metres with no dequantisation transform, so a variant mesh can go
straight into an `InstancedMesh`. Both LODs reference the same `.ktx2` files: build the material once and reuse it for LOD1.

**Materials.** `rock_moss_set_02` WorldMaterial, OPAQUE, roughness 0.929.

