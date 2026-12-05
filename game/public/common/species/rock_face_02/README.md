# rock_face_02

rock for every world (common pack). Source: Poly Haven [rock_face_02](https://polyhaven.com/a/rock_face_02), CC0 1.0 Universal (public domain).

| File | What |
| --- | --- |
| `rock_face_02_lod0.glb` | LOD0: 1 variant node(s), 2991 tris in total, max 2991 per variant, 43 KB |
| `rock_face_02_lod1.glb` | LOD1: 1 variant node(s), 798 tris in total, max 798 per variant, 16 KB |
| `rock_face_02_albedo.ktx2` | albedo, 1024x1024, 11 mips, ETC1S (BasisLZ), srgb: RGB albedo (sRGB, AO pre-multiplied), no alpha; constant roughness 0.834 (material roughnessFactor) |
| `rock_face_02_normal.ktx2` | normal, 512x512, 10 mips, ETC1S (BasisLZ), linear: tangent-space normal, OpenGL convention (+Y up), RGB |
| `species.json` | LOD files, triangle counts, bounds, materials, wind and impostor data |

**Loading.** `GLTFLoader` + `KTX2Loader` (transcoder in `public/basis/`) + `MeshoptDecoder`. The GLBs use
`EXT_meshopt_compression`, `KHR_mesh_quantization` (8-bit normals, 16-bit UVs) and `KHR_texture_basisu`; positions use
the meshopt EXPONENTIAL filter and decode to float32 metres with no dequantisation transform, so a variant mesh can go
straight into an `InstancedMesh`. Both LODs reference the same `.ktx2` files: build the material once and reuse it for LOD1.

**Materials.** `rock_face_02` WorldMaterial, OPAQUE, roughness 0.834.

