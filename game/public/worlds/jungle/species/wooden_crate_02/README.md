# wooden_crate_02

prop for the jungle world. Source: Poly Haven [wooden_crate_02](https://polyhaven.com/a/wooden_crate_02), CC0 1.0 Universal (public domain).

- The two stencilled merchant monograms on the side planks are painted out (no text in the world).

| File | What |
| --- | --- |
| `wooden_crate_02_lod0.glb` | LOD0: 1 variant node(s), 1500 tris in total, max 1500 per variant, 18 KB |
| `wooden_crate_02_lod1.glb` | LOD1: 1 variant node(s), 500 tris in total, max 500 per variant, 10 KB |
| `wooden_crate_02_albedo.ktx2` | albedo, 512x512, 10 mips, ETC1S (BasisLZ), srgb: RGB albedo (sRGB, AO pre-multiplied), no alpha; constant roughness 0.654 (material roughnessFactor) |
| `wooden_crate_02_normal.ktx2` | normal, 256x256, 9 mips, ETC1S (BasisLZ), linear: tangent-space normal, OpenGL convention (+Y up), RGB |
| `species.json` | LOD files, triangle counts, bounds, materials, wind and impostor data |

**Loading.** `GLTFLoader` + `KTX2Loader` (transcoder in `public/basis/`) + `MeshoptDecoder`. The GLBs use
`EXT_meshopt_compression`, `KHR_mesh_quantization` (8-bit normals, 16-bit UVs) and `KHR_texture_basisu`; positions use
the meshopt EXPONENTIAL filter and decode to float32 metres with no dequantisation transform, so a variant mesh can go
straight into an `InstancedMesh`. Both LODs reference the same `.ktx2` files: build the material once and reuse it for LOD1.

**Materials.** `wooden_crate_02` WorldMaterial, OPAQUE, roughness 0.654.

