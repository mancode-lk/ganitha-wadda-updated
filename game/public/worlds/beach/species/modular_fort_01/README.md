# modular_fort_01

kit for the beach world. Source: Poly Haven [modular_fort_01](https://polyhaven.com/a/modular_fort_01), CC0 1.0 Universal (public domain).

- L3 ramparts. Geometry only: re-textured at runtime with the world materials named in species.json.

| File | What |
| --- | --- |
| `modular_fort_01_lod0.glb` | LOD0: 22 variant node(s), 9976 tris in total, max 2098 per variant, 211 KB |
| `modular_fort_01_lod1.glb` | LOD1: 22 variant node(s), 3612 tris in total, max 719 per variant, 134 KB |
| `species.json` | LOD files, triangle counts, bounds, materials, wind and impostor data |

**Loading.** `GLTFLoader` + `KTX2Loader` (transcoder in `public/basis/`) + `MeshoptDecoder`. The GLBs use
`EXT_meshopt_compression`, `KHR_mesh_quantization` (8-bit normals, 16-bit UVs) and `KHR_texture_basisu`; positions use
the meshopt EXPONENTIAL filter and decode to float32 metres with no dequantisation transform, so a variant mesh can go
straight into an `InstancedMesh`. Both LODs reference the same `.ktx2` files: build the material once and reuse it for LOD1.

**Materials.** `modular_fort_01_wall_1` WorldMaterial, OPAQUE, roughness 1, re-texture with `coral_fort_wall_01`; `modular_fort_01_trim_1` WorldMaterial, OPAQUE, roughness 1, re-texture with `sandstone_blocks_05`; `modular_fort_01_plaster_1` WorldMaterial, OPAQUE, roughness 1, re-texture with `white_plaster_rough_01`.

