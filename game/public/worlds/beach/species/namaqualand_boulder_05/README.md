# namaqualand_boulder_05

rock for the beach world. Source: Poly Haven [namaqualand_boulder_05](https://polyhaven.com/a/namaqualand_boulder_05), CC0 1.0 Universal (public domain).

| File | What |
| --- | --- |
| `namaqualand_boulder_05_lod0.glb` | LOD0: 1 variant node(s), 2000 tris in total, max 2000 per variant, 26 KB |
| `namaqualand_boulder_05_lod1.glb` | LOD1: 1 variant node(s), 600 tris in total, max 600 per variant, 13 KB |
| `namaqualand_boulder_05_albedo.ktx2` | albedo, 512x512, 10 mips, ETC1S (BasisLZ), srgb: RGB albedo (sRGB, AO pre-multiplied), no alpha; constant roughness 0.785 (material roughnessFactor) |
| `namaqualand_boulder_05_normal.ktx2` | normal, 512x512, 10 mips, ETC1S (BasisLZ), linear: tangent-space normal, OpenGL convention (+Y up), RGB |
| `species.json` | LOD files, triangle counts, bounds, materials, wind and impostor data |

**Loading.** `GLTFLoader` + `KTX2Loader` (transcoder in `public/basis/`) + `MeshoptDecoder`. The GLBs use
`EXT_meshopt_compression`, `KHR_mesh_quantization` (8-bit normals, 16-bit UVs) and `KHR_texture_basisu`; positions use
the meshopt EXPONENTIAL filter and decode to float32 metres with no dequantisation transform, so a variant mesh can go
straight into an `InstancedMesh`. Both LODs reference the same `.ktx2` files: build the material once and reuse it for LOD1.

**Materials.** `namaqualand_boulder_05` WorldMaterial, OPAQUE, roughness 0.785.

