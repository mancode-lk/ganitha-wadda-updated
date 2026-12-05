# lateral_sea_marker

prop for the beach world. Source: Poly Haven [lateral_sea_marker](https://polyhaven.com/a/lateral_sea_marker), CC0 1.0 Universal (public domain).

| File | What |
| --- | --- |
| `lateral_sea_marker_lod0.glb` | LOD0: 1 variant node(s), 1494 tris in total, max 1494 per variant, 22 KB |
| `lateral_sea_marker_lod1.glb` | LOD1: 1 variant node(s), 500 tris in total, max 500 per variant, 11 KB |
| `lateral_sea_marker_albedo.ktx2` | albedo, 512x512, 10 mips, ETC1S (BasisLZ), srgb: RGB albedo (sRGB, AO pre-multiplied), no alpha; constant roughness 0.528 (material roughnessFactor) |
| `lateral_sea_marker_normal.ktx2` | normal, 256x256, 9 mips, ETC1S (BasisLZ), linear: tangent-space normal, OpenGL convention (+Y up), RGB |
| `species.json` | LOD files, triangle counts, bounds, materials, wind and impostor data |

**Loading.** `GLTFLoader` + `KTX2Loader` (transcoder in `public/basis/`) + `MeshoptDecoder`. The GLBs use
`EXT_meshopt_compression`, `KHR_mesh_quantization` (8-bit normals, 16-bit UVs) and `KHR_texture_basisu`; positions use
the meshopt EXPONENTIAL filter and decode to float32 metres with no dequantisation transform, so a variant mesh can go
straight into an `InstancedMesh`. Both LODs reference the same `.ktx2` files: build the material once and reuse it for LOD1.

**Materials.** `lateral_sea_marker` WorldMaterial, OPAQUE, roughness 0.528.

