# brass_diya_lantern

prop for the city world. Source: Poly Haven [brass_diya_lantern](https://polyhaven.com/a/brass_diya_lantern), CC0 1.0 Universal (public domain).

| File | What |
| --- | --- |
| `brass_diya_lantern_lod0.glb` | LOD0: 1 variant node(s), 1708 tris in total, max 1708 per variant, 29 KB |
| `brass_diya_lantern_lod1.glb` | LOD1: 1 variant node(s), 807 tris in total, max 807 per variant, 17 KB |
| `brass_diya_lantern_albedo.ktx2` | albedo, 512x512, 10 mips, ETC1S (BasisLZ), srgb: RGB albedo (sRGB), no alpha; roughness and metalness come from the ORM map |
| `brass_diya_lantern_normal.ktx2` | normal, 256x256, 9 mips, ETC1S (BasisLZ), linear: tangent-space normal, OpenGL convention (+Y up), RGB |
| `brass_diya_lantern_orm.ktx2` | orm, 256x256, 9 mips, ETC1S (BasisLZ), linear: R occlusion, G roughness, B metalness (glTF ORM) |
| `species.json` | LOD files, triangle counts, bounds, materials, wind and impostor data |

**Loading.** `GLTFLoader` + `KTX2Loader` (transcoder in `public/basis/`) + `MeshoptDecoder`. The GLBs use
`EXT_meshopt_compression`, `KHR_mesh_quantization` (8-bit normals, 16-bit UVs) and `KHR_texture_basisu`; positions use
the meshopt EXPONENTIAL filter and decode to float32 metres with no dequantisation transform, so a variant mesh can go
straight into an `InstancedMesh`. Both LODs reference the same `.ktx2` files: build the material once and reuse it for LOD1.

**Materials.** `brass_diya_lantern` WorldMaterial, OPAQUE, roughness from the ORM map; `brass_diya_lantern_glass` WorldMaterial (transparent), BLEND, double-sided, roughness 0.08; `brass_diya_lantern_flame` WorldMaterial, OPAQUE, roughness 0.5.

