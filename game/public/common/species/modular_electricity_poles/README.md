# modular_electricity_poles

kit for every world (common pack). Source: Poly Haven [modular_electricity_poles](https://polyhaven.com/a/modular_electricity_poles), CC0 1.0 Universal (public domain).

- Kit: every part is its own node, pivot at the part origin. The small warning label on the pieces texture is painted out.

| File | What |
| --- | --- |
| `modular_electricity_poles_lod0.glb` | LOD0: 11 variant node(s), 13061 tris in total, max 4154 per variant, 216 KB |
| `modular_electricity_poles_lod1.glb` | LOD1: 11 variant node(s), 4372 tris in total, max 1382 per variant, 103 KB |
| `modular_electricity_poles_pieces_albedo.ktx2` | albedo, 512x512, 10 mips, ETC1S (BasisLZ), srgb: RGB albedo (sRGB), no alpha; roughness and metalness come from the ORM map |
| `modular_electricity_poles_pieces_normal.ktx2` | normal, 256x256, 9 mips, ETC1S (BasisLZ), linear: tangent-space normal, OpenGL convention (+Y up), RGB |
| `modular_electricity_poles_pieces_orm.ktx2` | orm, 256x256, 9 mips, ETC1S (BasisLZ), linear: R occlusion, G roughness, B metalness (glTF ORM) |
| `modular_electricity_poles_albedo.ktx2` | albedo, 512x512, 10 mips, ETC1S (BasisLZ), srgb: RGB albedo (sRGB, AO pre-multiplied), no alpha; constant roughness 0.71 (material roughnessFactor) |
| `modular_electricity_poles_normal.ktx2` | normal, 256x256, 9 mips, ETC1S (BasisLZ), linear: tangent-space normal, OpenGL convention (+Y up), RGB |
| `species.json` | LOD files, triangle counts, bounds, materials, wind and impostor data |

**Loading.** `GLTFLoader` + `KTX2Loader` (transcoder in `public/basis/`) + `MeshoptDecoder`. The GLBs use
`EXT_meshopt_compression`, `KHR_mesh_quantization` (8-bit normals, 16-bit UVs) and `KHR_texture_basisu`; positions use
the meshopt EXPONENTIAL filter and decode to float32 metres with no dequantisation transform, so a variant mesh can go
straight into an `InstancedMesh`. Both LODs reference the same `.ktx2` files: build the material once and reuse it for LOD1.

**Materials.** `modular_electricity_poles_pieces` WorldMaterial, OPAQUE, roughness from the ORM map; `modular_electricity_poles` WorldMaterial, OPAQUE, roughness 0.71.

