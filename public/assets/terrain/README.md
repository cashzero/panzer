# Vendored terrain assets

All textures are CC0 and served locally, with no runtime third-party requests.

| Folder | Source | Author | Maps |
|---|---|---|---|
| grass004 | https://ambientcg.com/view?id=Grass004 | ambientCG | 1K Color, NormalGL |
| brown_mud_dry | https://polyhaven.com/a/brown_mud_dry | Rob Tuytel | 1K diffuse, OpenGL normal |
| gravel_road | https://polyhaven.com/a/gravel_road | Amal Kumar | 1K diffuse, OpenGL normal |
| aerial_grass_rock | https://polyhaven.com/a/aerial_grass_rock | Rob Tuytel | 2K diffuse (macro variation) |

Color maps are renamed Diffuse.webp and use sRGB; nor_gl.jpg maps are linear.
Poly Haven downloads were verified against API MD5 checksums. Grass004 comes from
Grass004_2K-JPG.zip, Color.jpg and NormalGL.jpg.

The files are re-encoded to load faster. Grass004 and gravel_road were 2K and are
halved: they repeat every 1.4 to 2.4 m, so a 1K texel is still smaller than a pixel
at the closest camera. Color maps are WebP (quality 92, the macro map 85), normal
maps JPEG quality 88 without chroma subsampling. The originals are in the Git
history before 23 December 2026.

Licenses: https://docs.ambientcg.com/license/ and https://polyhaven.com/license

Stochastic tiling shader: three-hex-tiling 0.1.5, MIT, Casey Primozic.
Source: https://github.com/Ameobea/three-hex-tiling
Full MIT notice accompanies this directory as three-hex-tiling.LICENSE.
