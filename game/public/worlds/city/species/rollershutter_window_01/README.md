# rollershutter_window_01

prop for the city world. Source: Poly Haven [rollershutter_window_01](https://polyhaven.com/a/rollershutter_window_01), CC0 1.0 Universal (public domain).

- Plain variant only; the graffiti variant is dropped (no text in the world).

| File | What |
| --- | --- |
| `rollershutter_window_01_lod0.glb` | LOD0: 1 variant node(s), 552 tris in total, max 552 per variant, 8 KB |
| `rollershutter_window_01_lod1.glb` | LOD1: 1 variant node(s), 300 tris in total, max 300 per variant, 6 KB |
| `rollershutter_window_01_albedo.ktx2` | albedo, 512x512, 10 mips, ETC1S (BasisLZ), srgb: RGB albedo (sRGB), no alpha; roughness and metalness come from the ORM map |
| `rollershutter_window_01_normal.ktx2` | normal, 256x256, 9 mips, ETC1S (BasisLZ), linear: tangent-space normal, OpenGL convention (+Y up), RGB |
| `rollershutter_window_01_orm.ktx2` | orm, 256x256, 9 mips, ETC1S (BasisLZ), linear: R occlusion, G roughness, B metalness (glTF ORM) |
| `species.json` | LOD files, triangle counts, bounds, materials, wind and impostor data |

**Loading.** `GLTFLoader` + `KTX2Loader` (transcoder in `public/basis/`) + `MeshoptDecoder`. The GLBs use
`EXT_meshopt_compression`, `KHR_mesh_quantization` (8-bit normals, 16-bit UVs) and `KHR_texture_basisu`; positions use
the meshopt EXPONENTIAL filter and decode to float32 metres with no dequantisation transform, so a variant mesh can go
straight into an `InstancedMesh`. Both LODs reference the same `.ktx2` files: build the material once and reuse it for LOD1.

**Materials.** `rollershutter_window_01` WorldMaterial, OPAQUE, roughness from the ORM map.

