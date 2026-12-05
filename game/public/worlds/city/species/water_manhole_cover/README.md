# water_manhole_cover

prop for the city world. Source: Poly Haven [water_manhole_cover](https://polyhaven.com/a/water_manhole_cover), CC0 1.0 Universal (public domain).

- Raised lettering removed: the five loose letter parts are dropped before the bake, and the band where they sat is baked flat (the scan's own normal map still carried them). Grip pattern baked into the normal map.

| File | What |
| --- | --- |
| `water_manhole_cover_lod0.glb` | LOD0: 1 variant node(s), 600 tris in total, max 600 per variant, 12 KB |
| `water_manhole_cover_lod1.glb` | LOD1: 1 variant node(s), 199 tris in total, max 199 per variant, 7 KB |
| `water_manhole_cover_albedo.ktx2` | albedo, 512x512, 10 mips, ETC1S (BasisLZ), srgb: RGB albedo (sRGB, AO pre-multiplied), no alpha; constant roughness 0.779 (material roughnessFactor) |
| `water_manhole_cover_normal.ktx2` | normal, 512x512, 10 mips, ETC1S (BasisLZ), linear: tangent-space normal, OpenGL convention (+Y up), RGB |
| `species.json` | LOD files, triangle counts, bounds, materials, wind and impostor data |

**Loading.** `GLTFLoader` + `KTX2Loader` (transcoder in `public/basis/`) + `MeshoptDecoder`. The GLBs use
`EXT_meshopt_compression`, `KHR_mesh_quantization` (8-bit normals, 16-bit UVs) and `KHR_texture_basisu`; positions use
the meshopt EXPONENTIAL filter and decode to float32 metres with no dequantisation transform, so a variant mesh can go
straight into an `InstancedMesh`. Both LODs reference the same `.ktx2` files: build the material once and reuse it for LOD1.

**Materials.** `water_manhole_cover` WorldMaterial, OPAQUE, roughness 0.779.

