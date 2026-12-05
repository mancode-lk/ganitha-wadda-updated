# lifebuoy

prop for the beach world. Source: Poly Haven [lifebuoy](https://polyhaven.com/a/lifebuoy), CC0 1.0 Universal (public domain).

- The stencilled name and number on the ring are painted out (no text in the world).

| File | What |
| --- | --- |
| `lifebuoy_lod0.glb` | LOD0: 1 variant node(s), 999 tris in total, max 999 per variant, 11 KB |
| `lifebuoy_lod1.glb` | LOD1: 1 variant node(s), 298 tris in total, max 298 per variant, 6 KB |
| `lifebuoy_albedo.ktx2` | albedo, 512x512, 10 mips, ETC1S (BasisLZ), srgb: RGB albedo (sRGB, AO pre-multiplied), no alpha; constant roughness 0.363 (material roughnessFactor) |
| `lifebuoy_normal.ktx2` | normal, 256x256, 9 mips, ETC1S (BasisLZ), linear: tangent-space normal, OpenGL convention (+Y up), RGB |
| `species.json` | LOD files, triangle counts, bounds, materials, wind and impostor data |

**Loading.** `GLTFLoader` + `KTX2Loader` (transcoder in `public/basis/`) + `MeshoptDecoder`. The GLBs use
`EXT_meshopt_compression`, `KHR_mesh_quantization` (8-bit normals, 16-bit UVs) and `KHR_texture_basisu`; positions use
the meshopt EXPONENTIAL filter and decode to float32 metres with no dequantisation transform, so a variant mesh can go
straight into an `InstancedMesh`. Both LODs reference the same `.ktx2` files: build the material once and reuse it for LOD1.

**Materials.** `lifebuoy` WorldMaterial, OPAQUE, roughness 0.363.

