# Test fixtures

## two-tone.heic

A real HEVC-coded HEIC, committed because sharp's prebuilt binaries cannot encode HEVC.

- **Content:** generated, not a photograph: 640×480, red (`#c81e1e`) left half, blue (`#1e3cc8`) right half.
- **Origin:** made for this repository from that generated image with `pillow-heif` 1.9.0 (libheif 1.23.7,
  x265 encoder), quality 70. The encoder is not a project dependency.
- **Metadata:** no EXIF, XMP or GPS data.
- **License:** same as the repository (MIT).
