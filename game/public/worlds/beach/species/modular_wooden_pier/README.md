# modular_wooden_pier

kit for the beach world. Source: Poly Haven [modular_wooden_pier](https://polyhaven.com/a/modular_wooden_pier), CC0 1.0 Universal (public domain).

| File | What |
| --- | --- |
| `modular_wooden_pier_lod0.glb` | LOD0: 7 variant node(s), 16935 tris in total, max 4648 per variant, 166 KB |
| `modular_wooden_pier_lod1.glb` | LOD1: 7 variant node(s), 5913 tris in total, max 1626 per variant, 87 KB |
| `modular_wooden_pier_poles_albedo.ktx2` | albedo, 512x512, 10 mips, ETC1S (BasisLZ), srgb: RGB albedo (sRGB, AO pre-multiplied), no alpha; constant roughness 0.642 (material roughnessFactor) |
| `modular_wooden_pier_poles_normal.ktx2` | normal, 256x256, 9 mips, ETC1S (BasisLZ), linear: tangent-space normal, OpenGL convention (+Y up), RGB |
| `modular_wooden_pier_planks_albedo.ktx2` | albedo, 512x512, 10 mips, ETC1S (BasisLZ), srgb: RGB albedo (sRGB, AO pre-multiplied), no alpha; constant roughness 0.863 (material roughnessFactor) |
| `modular_wooden_pier_planks_normal.ktx2` | normal, 256x256, 9 mips, ETC1S (BasisLZ), linear: tangent-space normal, OpenGL convention (+Y up), RGB |
| `species.json` | LOD files, triangle counts, bounds, materials, wind and impostor data |

**Loading.** `GLTFLoader` + `KTX2Loader` (transcoder in `public/basis/`) + `MeshoptDecoder`. The GLBs use
`EXT_meshopt_compression`, `KHR_mesh_quantization` (8-bit normals, 16-bit UVs) and `KHR_texture_basisu`; positions use
the meshopt EXPONENTIAL filter and decode to float32 metres with no dequantisation transform, so a variant mesh can go
straight into an `InstancedMesh`. Both LODs reference the same `.ktx2` files: build the material once and reuse it for LOD1.

**Materials.** `modular_wooden_pier_poles` WorldMaterial, OPAQUE, roughness 0.642; `modular_wooden_pier_planks` WorldMaterial, OPAQUE, roughness 0.863.

