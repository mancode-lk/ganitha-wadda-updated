# ocean_buoy

prop for the beach world. Source: Poly Haven [ocean_buoy](https://polyhaven.com/a/ocean_buoy), CC0 1.0 Universal (public domain).

| File | What |
| --- | --- |
| `ocean_buoy_lod0.glb` | LOD0: 1 variant node(s), 1500 tris in total, max 1500 per variant, 21 KB |
| `ocean_buoy_lod1.glb` | LOD1: 1 variant node(s), 491 tris in total, max 491 per variant, 10 KB |
| `ocean_buoy_buoy_albedo.ktx2` | albedo, 512x512, 10 mips, ETC1S (BasisLZ), srgb: RGB albedo (sRGB, AO pre-multiplied), no alpha; constant roughness 0.461 (material roughnessFactor) |
| `ocean_buoy_buoy_normal.ktx2` | normal, 256x256, 9 mips, ETC1S (BasisLZ), linear: tangent-space normal, OpenGL convention (+Y up), RGB |
| `species.json` | LOD files, triangle counts, bounds, materials, wind and impostor data |

**Loading.** `GLTFLoader` + `KTX2Loader` (transcoder in `public/basis/`) + `MeshoptDecoder`. The GLBs use
`EXT_meshopt_compression`, `KHR_mesh_quantization` (8-bit normals, 16-bit UVs) and `KHR_texture_basisu`; positions use
the meshopt EXPONENTIAL filter and decode to float32 metres with no dequantisation transform, so a variant mesh can go
straight into an `InstancedMesh`. Both LODs reference the same `.ktx2` files: build the material once and reuse it for LOD1.

**Materials.** `buoy` WorldMaterial, OPAQUE, roughness 0.461.

