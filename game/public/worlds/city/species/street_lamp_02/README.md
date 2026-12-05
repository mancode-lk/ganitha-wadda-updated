# street_lamp_02

prop for the city world. Source: Poly Haven [street_lamp_02](https://polyhaven.com/a/street_lamp_02), CC0 1.0 Universal (public domain).

| File | What |
| --- | --- |
| `street_lamp_02_lod0.glb` | LOD0: 1 variant node(s), 2041 tris in total, max 2041 per variant, 26 KB |
| `street_lamp_02_lod1.glb` | LOD1: 1 variant node(s), 614 tris in total, max 614 per variant, 14 KB |
| `street_lamp_02_albedo.ktx2` | albedo, 512x512, 10 mips, ETC1S (BasisLZ), srgb: RGB albedo (sRGB), no alpha; roughness and metalness come from the ORM map |
| `street_lamp_02_normal.ktx2` | normal, 256x256, 9 mips, ETC1S (BasisLZ), linear: tangent-space normal, OpenGL convention (+Y up), RGB |
| `street_lamp_02_orm.ktx2` | orm, 256x256, 9 mips, ETC1S (BasisLZ), linear: R occlusion, G roughness, B metalness (glTF ORM) |
| `species.json` | LOD files, triangle counts, bounds, materials, wind and impostor data |

**Loading.** `GLTFLoader` + `KTX2Loader` (transcoder in `public/basis/`) + `MeshoptDecoder`. The GLBs use
`EXT_meshopt_compression`, `KHR_mesh_quantization` (8-bit normals, 16-bit UVs) and `KHR_texture_basisu`; positions use
the meshopt EXPONENTIAL filter and decode to float32 metres with no dequantisation transform, so a variant mesh can go
straight into an `InstancedMesh`. Both LODs reference the same `.ktx2` files: build the material once and reuse it for LOD1.

**Materials.** `street_lamp_02` WorldMaterial, OPAQUE, roughness from the ORM map; `street_lamp_02_glass` WorldMaterial (transparent), BLEND, double-sided, roughness 0.08; `street_lamp_02_bulb` WorldMaterial, OPAQUE, roughness 0.5.

