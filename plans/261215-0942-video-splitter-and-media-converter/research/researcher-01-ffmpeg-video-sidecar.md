# Research 01: FFmpeg video sidecar for the video splitter and media converter

Date: 2026-12-15. This builds on `plans/261213-1327-desktop-toolkit-mp3-splitter/research/researcher-01-ffmpeg-sidecar-distribution.md`; what still holds there (LGPL checklist, Tauri sidecar mechanics, signing) is not repeated.

Method. Component names were checked by running `./configure --list-*` on the pinned FFmpeg 9.1 tarball (SHA256 matched `ffmpeg-version.conf`). Behaviour was measured on a Windows 11 x64 machine (24 threads, Intel UHD 770 + RTX 3080 Ti) using the locally installed Gyan `9.1-full_build`. That build is GPL and served only as a test harness for options that our LGPL build will also have. Items marked **[measured]** come from those runs; **[UNVERIFIED]** could not be confirmed from a primary source or a run.

## Bottom line

1. **Ship a second sidecar, `dtk-ffmpeg-video`, and leave the audio-only `dtk-ffmpeg` (release `ffmpeg-9.1-5`) untouched.** The deciding reason is Linux: VAAPI forces a hard dynamic link to `libva.so.2`, and FFmpeg cannot dlopen it. In a single binary, a machine without libva could not start FFmpeg at all, and the MP3 splitter would break with it. The duplicated audio core costs about 1.5 MB.
2. **External libraries: libvpx (VP9), SVT-AV1 (AV1 encode), dav1d (AV1 decode), libopus, LAME.** All are BSD or LGPL, and none is in FFmpeg's GPL, nonfree or version3 lists **[verified in configure]**. dav1d is not optional: FFmpeg's native `av1` decoder refuses to run without a hardware accelerator (`av1dec.c:715`).
3. **Build those libraries from pinned, checksummed source on all six targets with one script, and cache the result.** Ubuntu 22.04's packages are too old (dav1d 0.9.2, while FFmpeg requires 1.0.0 or later). The macOS x86_64 target is cross-built on arm64, so Homebrew bottles can't be used. LGPL compliance also needs the exact LAME source. MSYS2 static `.a` packages are the fallback on Windows.
4. **Detect OS encoders with a real 1-frame encode** from a `-filter_complex color=...` source. This needs no avdevice or lavfi input device and costs about 120 to 210 ms per encoder **[measured]**. `-encoders` is not enough: `hevc_mf` is listed on this machine but fails by default **[measured]**.
5. **List keyframes with `ffmpeg -discard:v nokey -i IN -map 0:v:0 -c copy -f framecrc -`.** It works for MP4, MKV, WebM, AVI and TS, needs no decoder, and its timestamps are already in `-ss` coordinates **[measured]**. On a 4.6 GB, 2-hour 1080p file with a warm cache it took 1.1 s for MP4 and 1.8 s for MKV.
6. **Lossless cut: one invocation per segment**, `-ss <exact keyframe time> -i IN -t <dur> -c copy -avoid_negative_ts make_zero`, the same as LosslessCut's defaults. Snapping to the exact keyframe avoids MP4 edit-list pre-roll **[measured]**.
7. **Precise cut: fully re-encode each segment.** Use the source's codec family when its encoder works on this machine. Otherwise offer WebM (VP9 + Opus) explicitly. Do not build "smart cut" in v1: LosslessCut itself calls it experimental, and our OS encoders offer too little control to match the source's bitstream parameters.

---

## Q1. Exact component list (FFmpeg 9.1 configure names)

All names below exist in the 9.1 `--list-*` output **[verified]**. Runtime names can differ: configure `libvpx_vp9` is `libvpx-vp9` at runtime **[verified with `-encoders`]**. Configure's `_select` rules pull in several dependencies automatically, as noted.

Recommended `configure-flags-video.txt`, using the shared base from the audio build except that `--disable-swscale` is **removed**, because `scale_filter_deps="swscale"` (configure:4237):

```
--disable-everything --disable-autodetect --disable-network --disable-doc --disable-debug
--disable-ffplay --disable-ffprobe --disable-avdevice --enable-static --disable-shared --enable-small
--enable-zlib --enable-libvpx --enable-libsvtav1 --enable-libdav1d --enable-libopus --enable-libmp3lame
--enable-protocol=file,pipe
--enable-demuxer=mov,matroska,avi,mpegts,wav,flac,ogg,mp3,aac,nut
--enable-muxer=mp4,mov,ipod,webm,matroska,mp3,wav,flac,ogg,opus,null,nut,segment,framecrc,ffmetadata,pcm_s16le,image2pipe
--enable-parser=h264,hevc,vp8,vp9,av1,mpeg4video,aac,mpegaudio,opus,vorbis,flac,ac3,mjpeg,png
--enable-decoder=h264,hevc,vp8,vp9,libdav1d,mpeg4,aac,mp3float,mp3,opus,vorbis,flac,ac3,eac3,pcm_s16le,pcm_s16be,pcm_s24le,pcm_s24be,pcm_s32le,pcm_f32le,pcm_u8,mjpeg,png
--enable-encoder=libvpx_vp9,libsvtav1,libopus,aac,flac,pcm_s16le,pcm_s24le,libmp3lame,mjpeg
--enable-filter=scale,format,fps,aresample,aformat,anull,null,trim,atrim,setpts,asetpts,color,testsrc2,sine,silencedetect
# Windows:  --enable-mediafoundation --enable-encoder=h264_mf,hevc_mf
# macOS:    --enable-videotoolbox --enable-encoder=h264_videotoolbox,hevc_videotoolbox
# Linux:    --enable-vaapi --enable-encoder=h264_vaapi,hevc_vaapi --enable-filter=hwupload
```

Notes by category:
- **Demuxers.** `mov` covers mp4, m4a and mov. `matroska` covers mkv and webm. `ogg` covers .opus and .ogg. `aac` is ADTS. `avi_demuxer_select="riffdec"` and similar rules come for free. `nut` stays for internal pipes.
- **Muxers.** `ipod` is the m4a muxer (`ipod_muxer_select="mov_muxer"`). `image2pipe` plus the `mjpeg` encoder streams preview JPEGs to stdout, so the `image2` file muxer is not needed.
- **Decoders.** Use `libdav1d` and not `av1`, because the native decoder is hardware-acceleration only. `opus_decoder_deps="swresample"` is satisfied by the default swresample. `ac3` and `eac3` are included for MKV and TS movies. `mpeg2video` and `mp2` (DVB TS) are optional and also exist in 9.1. Add them only if TS broadcast input is in scope.
- **Encoders.** `aac` is FFmpeg's native AAC encoder (LGPL). The native `opus` and `vorbis` encoders are experimental, so `libopus` is preferred. MP3 output needs `libmp3lame`, because FFmpeg has no LGPL native MP3 encoder. Optional extras: `aac_at` (macOS AudioToolbox) and `aac_mf` (Windows) give OS AAC encoders. Skip them for v1, for DRY across platforms.
- **Bitstream filters.** No explicit `--enable-bsf` is needed for the listed outputs. `mov_muxer_select` and `matroska_muxer_select` add `aac_adtstoasc` and `vp9_superframe` (configure:3936, 3944). `vp9_decoder_select` adds `vp9_superframe_split`. `h264_mp4toannexb` and `hevc_mp4toannexb` are only needed for TS output, which is out of scope, and `mpegts_muxer_select` would add them. The MP4 muxer builds `avcC`/`hvcC` from Annex-B input itself, so TS to MP4 remux works. Assert the auto-selected filters with `ffmpeg -bsfs` in the smoke test.
- **Filters.** `color` is for the encoder probe. `testsrc2` and `sine` are for CI fixtures; all three are tiny. `hwupload` is Linux only, used as `format=nv12,hwupload`. `thumbnail` and `select` are **not** needed: a preview frame is `-ss T -i IN -frames:v 1 -vf scale=320:-2 -c:v mjpeg -f image2pipe -`, which uses fast input seeking. A precise cut uses input `-ss` plus `-t`, and the CLI inserts `trim`/`atrim` itself (previous report), so `setpts`/`asetpts` are only a safety margin.
- **Autodetect.** `mediafoundation` and `videotoolbox`/`vaapi` sit in the autodetect lists (configure:1982, 2142). With `--disable-autodetect` they must be enabled explicitly.

## Q2. Licences, patents, notices

| Library | Licence | Patent terms | Forces GPL or nonfree? |
|---|---|---|---|
| FFmpeg (this config) | LGPL 2.1+ | none | no |
| libvpx 1.17.0 | BSD-3-Clause (MSYS2 metadata) | Google's additional IP rights grant (PATENTS file) | no |
| SVT-AV1 4.3.1 | BSD-3-Clause-Clear since v0.9 ([README](https://gitlab.com/AOMediaCodec/SVT-AV1/-/raw/master/README.md)) | AOMedia Patent License 1.0 | no |
| libaom (rejected) | BSD-2-Clause | [AOMedia Patent License 1.0](https://aomedia.googlesource.com/aom/+/refs/heads/main/PATENTS), with defensive termination | no |
| dav1d 1.5.5 | BSD-2-Clause | ships a PATENTS file | no |
| libopus 1.6.1 | BSD-3-Clause | royalty-free grants | no |
| LAME (MSYS2 4.1) | LGPL | MP3 patents expired | no; but checklist item 17 applies (ship its exact source) |
| libva 2.24.1 | MIT ([COPYING](https://github.com/intel/libva)) | none | no; system library, not shipped |

Evidence: the GPL list contains only `avisynth frei0r libcdio libdavs2 libdvdnav libdvdread librubberband libvidstab libx264 libx265 libxavs libxavs2 libxvid`. The nonfree list is `decklink libfdk_aac libfdk_xhe_aac libmpeghdec`, and the version3 list does not contain any of ours **[configure 9.1]**.

**Patent posture.** This is not legal advice.
- FFmpeg itself makes no patent claims. It notes that MPEG LA (now Via LA) "is active in collecting" from commercial products ([ffmpeg.org/legal.html](https://ffmpeg.org/legal.html)).
- **H.264 decoding** (native decoder in our binary): Via LA's AVC terms charge no royalty for 0 to 100,000 units per year per legal entity, then $0.20 per unit ([Via LA AVC fees](https://www.via-la.com/licensing-2/avc-h-264/avc-h-264-license-fees)). I found no AVC "free software" category.
- **HEVC decoding:** in 2016, HEVC Advance (now Access Advance) said it would not seek royalties on software-only HEVC downloaded after the device sale ([Streaming Media](https://www.streamingmedia.com/Articles/News/Online-Video-News/HEVC-Advance-Makes-Some-Software-Royalty-Free-114938.aspx)). Whether that policy is still current is **[UNVERIFIED]**, and the Via LA HEVC pool was not checked.
- **Fedora as a reference point:** Fedora's `ffmpeg-free` disables the h264, hevc and vc1 decoders and encoders over patent exposure but keeps AAC ([Fedora discussion](https://discussion.fedoraproject.org/t/h-264-support-in-fedora-workstation-by-default/114521)). That is the most conservative reference point.
- **Encoding H.264/HEVC through OS encoders** puts the encoder licence on Microsoft, Apple or the GPU vendor, which is the point of your decision. The residual exposure is the bundled H.264, HEVC and AAC decoders and the native AAC encoder.
- **Comparable apps are not LGPL.** LosslessCut is GPL-2.0 and ships GPL FFmpeg ("ffmpeg is licensed under GPL v2+" in its `package.json` licences script) **[verified via GitHub API]**. HandBrake is GPL with x264 and x265.
- **Recommendation:** accept the decoder risk, as virtually all FFmpeg-bundling desktop apps do, and state it in the docs. Revisit with counsel if downloads approach 100k per year or the app becomes commercial.

**Required notices**, extending the previous report's checklist:
- Ship `COPYING.LGPLv2.1` and the LICENSE or COPYING plus PATENTS files of libvpx, SVT-AV1, dav1d and libopus. The BSD licences require the notice to be reproduced in binary distributions.
- Ship LAME's COPYING.
- Attach the exact source tarballs of FFmpeg **and LAME**, and preferably all five libraries, to the `ffmpeg-video-*` release.
- Extend the About-screen credit to each library.
- libva is not distributed, so it needs no notice unless an AppImage bundles it.

## Q3. Static linking per target

**Recommendation:** add one `scripts/ffmpeg/build-deps.sh` that builds pinned tarballs of libvpx, SVT-AV1, dav1d, opus and LAME into a prefix, using `--enable-static --disable-shared`. Point `PKG_CONFIG_PATH` at that prefix and cache the prefix with `actions/cache`, keyed on the versions plus a hash of the script.

| Target | Libraries | OS encoder linkage | Notes |
|---|---|---|---|
| Windows x64 (MSYS2, currently `MINGW64` in the workflow, not UCRT64) | From source in MSYS2. Fallback: `mingw-w64-x86_64-*` packages, which ship `.a` files (e.g. `libSvtAv1Enc.a`, `libvpx.a`, `libdav1d.a`) **[verified, ucrt64 packages unpacked]** | MF: `mfenc.c` **dlopens `mfplat.dll`** and `D3D11.dll` at runtime (mfenc.c:1380-1382). Link time needs only `-lmfuuid -lole32 -lstrmiids` (configure:7624). | A missing MF (N editions) fails at encoder open, not at process start. The smoke-test DLL allowlist may need additions; find out in CI. |
| Windows arm64 (CLANGARM64) | MSYS2 has clangarm64 builds of svt-av1 4.3.1, libvpx 1.17.0, dav1d 1.5.5, opus 1.6.1 and lame 4.1, all with static `.a` ([svt-av1](https://packages.msys2.org/packages/mingw-w64-clang-aarch64-svt-av1), [libvpx](https://packages.msys2.org/packages/mingw-w64-clang-aarch64-libvpx), [dav1d](https://packages.msys2.org/packages/mingw-w64-clang-aarch64-dav1d)). These packages also prove the libraries build there. | Windows on Arm requires a certified H.264 encoder HMFT, and the original FFmpeg MF patch targeted Qualcomm ([HandBrake MF docs](https://handbrake.fr/docs/en/1.7.0/technical/video-mediafoundation.html), [FFmpeg-devel 2020](https://ffmpeg.org/pipermail/ffmpeg-devel/2020-May/262423.html)) | Not run on ARM64 hardware **[UNVERIFIED]**. |
| macOS arm64 and x64 | From source with `-mmacosx-version-min` = app minimum. Homebrew bottles target the runner's macOS and arm64 only, which is useless for the cross-built x86_64 target. | VideoToolbox, CoreMedia, CoreVideo and CoreFoundation are system frameworks, linked dynamically. The current `otool` allowlist (`/System/Library/Frameworks/`) already passes them. | SVT-AV1, libvpx and dav1d need nasm only on x86_64. |
| Linux x64 and arm64 (ubuntu-22.04) | From source. Jammy has dav1d 0.9.2 (FFmpeg needs 1.0.0 or later, configure:7242) and svt-av1 0.9.0 ([Launchpad dav1d](https://launchpad.net/ubuntu/+source/dav1d), [svt-av1](https://launchpad.net/ubuntu/+source/svt-av1)). | `libva-dev` and `libva-drm` from apt, **dynamic** (`check_pkg_config vaapi "libva >= 0.35.0"`, configure:7640-7648). Linking against jammy's libva 2.14 is fine: soname 2 is forward compatible with newer system libva. | See VAAPI below. |

**VAAPI consequence.** FFmpeg has no dlopen path for libva: the only dlopen in `hwcontext_vaapi.c` is for `dxgi.dll` **[verified]**. The binary gets `DT_NEEDED libva.so.2` and `libva-drm.so.2`. On a host without them, the dynamic loader aborts before `main` with "error while loading shared libraries", exit 127. With libva present but no driver or `/dev/dri`, `vaInitialize` fails and only the VAAPI encode fails, which is graceful.

Options for Linux, ranked:
1. **Use the second sidecar (recommended).** The audio sidecar keeps working everywhere. deb and rpm declare `Depends: libva2, libva-drm2` (Fedora: `libva`) for the video sidecar, through Tauri's `bundle.linux.deb.depends` and `rpm.depends`.
2. **Bundle a static or private libva.** This is risky. libva only tries driver init symbols from its **own** minor version down to 0 (`va.c:406-427`), so drivers built against a newer libva than the bundled one fail to load. Driver paths also differ by distro (`LIBVA_DRIVERS_PATH`).
3. A dlopen stub library, as Chromium and Firefox use. It is robust, but it means custom C code and an `$ORIGIN` rpath. It is not worth it for v1.

**AppImage.** linuxdeploy scans `usr/bin` and may bundle jammy's libva 2.14 into the AppImage. That would hit the version problem in option 2 ([user report](https://zenn.dev/k5n/articles/cf9ac9f0f28038); **[UNVERIFIED]** for Tauri). Exclude libva from the AppImage and treat VAAPI as best-effort there.

**Build time.** These are estimates **[UNVERIFIED]**: dav1d about 1 to 2 min (meson and ninja), libvpx 2 to 4, SVT-AV1 3 to 6, opus and LAME about 1 each. FFmpeg with the larger component set takes about 5 to 8 min on Linux and macOS and 12 to 20 min on MSYS2, where configure alone takes minutes. The dependencies cost this only on cache misses.

## Q4. Size, and one sidecar or two

Library code size, measured from MSYS2 ucrt64 x64 DLLs **[measured]**:

| Library | Size |
|---|---|
| SVT-AV1 | 8.11 MB |
| libvpx (VP8 and VP9 encode and decode) | 4.41 MB |
| dav1d | 1.93 MB |
| libopus | 0.49 MB |
| LAME | 0.28 MB |
| libaom (for comparison) | 9.68 MB |

FFmpeg's native video parts (H.264, HEVC, VP8/9 and MPEG-4 decoders, swscale, mov/matroska/avi/mpegts) are estimated at 5 to 8 MB **[UNVERIFIED]**. The total is **about 20 to 25 MB per x64 binary**, against 1.5 MB today; ARM64 should be somewhat smaller. Installer compression (LZMA or xz) roughly halves the added download, to about 10 to 12 MB **[UNVERIFIED]**.

Ways to shrink it:
- Configure libvpx with VP9 encoding only (`--disable-vp8 --disable-vp9-decoder`), since FFmpeg's native vp8/vp9 decoders do the decoding. This saves about 2 MB.
- Dropping AV1 encoding saves about 8 MB. See the unresolved questions.

| Criterion | One sidecar | Two sidecars (recommended) |
|---|---|---|
| Linux without libva | Whole app's FFmpeg fails to start, so the MP3 splitter breaks | Only the video tools are unavailable |
| MP3 splitter regression risk | Rebuilt binary, re-validate everything | Release `ffmpeg-9.1-5` unchanged |
| Size | about 22 MB | about 23.5 MB (adds 1.5 MB) |
| Signing and notarization | 1 file per target | 2 files. The bundler signs every `externalBin` automatically (previous report §B6). |
| CI | 6 builds | 12 builds, or both built in one job from the same source; separate release tag `ffmpeg-video-9.1-N` |
| DRY | best | Same `build-ffmpeg.sh`, parameterised by flags file and binary name |

## Q5. Detecting OS encoders at runtime

`-encoders` only shows what was compiled in. Probe with a real 1-frame encode, using the same pixel format the real job will use:

```
dtk-ffmpeg-video -hide_banner -nostdin -loglevel error \
  -filter_complex "color=c=black:s=640x360:r=30:d=1,format=nv12" -frames:v 1 \
  -c:v h264_mf -hw_encoding 1 -f null -
```

This needs only the `color` and `format` filters and the existing `null` muxer. The `lavfi` *input device* is not needed: it is an indev, which `--disable-avdevice` removes, while `-filter_complex` sources work without it **[measured]**.

Results on this machine **[measured]**:
- `h264_mf` succeeded with the software MFT ("H264 Encoder MFT") and with `-hw_encoding 1` ("NVIDIA H.264 Encoder MFT"), in about 200 ms each.
- `hevc_mf` with defaults picked the Store "HEVCVideoExtensionEncoder" and **failed** with `80004005`. With `-hw_encoding 1` it picked the NVIDIA MFT and worked.
- `av1_mf` found no MFT.
- Real 1080p jobs with `-hw_encoding 1` **failed** with "format negotiation failed" on yuv420p input and worked with `-pix_fmt nv12`. Always force nv12 for MF.
- Microsoft's H.264 encoder MFT lists "Minimum supported server: None supported" ([Microsoft Learn](https://learn.microsoft.com/en-us/windows/win32/medfound/h-264-video-encoder)). Windows Server CI runners therefore can't be relied on for `h264_mf`.

Probe matrix to run lazily the first time the converter or precise cut opens, cached in memory for the session:
- **Windows:** {h264, hevc}_mf, first with `-hw_encoding 1` and then without. Record which mode worked and reuse it.
- **macOS:** {h264, hevc}_videotoolbox.
- **Linux:** for each `/dev/dri/renderD*`, run `-init_hw_device vaapi=va:/dev/dri/renderD128 -filter_hw_device va -filter_complex "color=...,format=nv12,hwupload" -c:v h264_vaapi`. A sidecar that fails to start (exit 127) means "libva missing".
- **Cost:** about 0.2 s per probe, so about 0.4 to 0.8 s in total. Run probes in parallel.
- **Size:** use 640x360 to stay above hardware minimum sizes. AMD and Intel minimums were not checked **[UNVERIFIED]**.

## Q6. Keyframe listing without ffprobe

**Recommendation:**

```
ffmpeg -nostdin -nostats -discard:v nokey -i IN -map 0:v:0 -c copy -f framecrc -
```

- Parse the `#tb 0: N/D` header line, then `stream, dts, pts, duration, size, crc[, F=0x..]` rows.
- `framecrcenc.c:75` prints `F=` only when `flags != AV_PKT_FLAG_KEY`. A packet is a keyframe when `F=` is absent, or when bit 0x1 is set. Skip packets with the discard bit 0x4 (edit-list pre-roll).
- Sort by pts.
- The timestamps are ffmpeg *output* timestamps, which already have the input start_time removed. Use them directly as `-ss` values. Subtracting the TS start_time (1.4 s) a second time made cuts start 1.4 s early in my test **[measured]**.

| Method (2 h, 1080p30 H.264, 4.6 GB, 864 keyframes, warm cache) | MP4 | MKV | TS |
|---|---|---|---|
| `framecrc`, all packets | 2.0 s | 1.8 s | 3.4 s |
| `framecrc` with `-discard:v nokey` | **1.1 s** | 1.9 s (no demuxer support) | 3.6 s |
| `-skip_frame nokey` + `showinfo` (decodes keyframes) | n/a | 4.7 s | n/a |

- **Demuxer support for `-discard nokey`.** It skips non-key samples in `mov.c:12932` and `avidec.c:1374`. MKV and TS read the whole file, so cold-cache time is disk bound: roughly 2 s on NVMe, about 9 s on SATA SSD and 30 s or more on HDD **[UNVERIFIED estimate]**.
- **Parsers.** TS keyframe flags come from the parsers, which is why the h264, hevc and other parsers are in the list.
- **Rejected: Rust demuxer crates** (mp4, matroska). They give no TS or AVI coverage, duplicate demux logic, and would need to reproduce ffmpeg's start_time and edit-list timestamp mapping to agree with `-ss`.
- **Rejected: `showinfo`.** It is slower, needs every decoder including dav1d, and writes to stderr.

## Q7. Lossless and precise cuts

**Lossless, keyframe-snapped (recommended), one process per segment:**

```
ffmpeg -ss <keyframe_time> -i IN -t <next_cut_keyframe - keyframe_time> \
  -map 0:v:0 -map 0:a? -c copy -avoid_negative_ts make_zero -map_metadata 0 \
  [-movflags +faststart] [-tag:v hvc1 for HEVC in mp4/mov] -f <fmt> OUT
```

Measured on the 2-hour file, with the 500th keyframe as the cut **[measured]**:
- **MP4 to MP4 and MKV to MKV:** the first output packet CRC matched the intended source keyframe. Each cut took 85 to 107 ms.
- **TS to TS:** it landed on the right keyframe, with video 34 ms after audio (audio-frame granularity).
- **TS to MP4:** correct. The CRC differs only because the MP4 muxer rewrites Annex-B packets.

Pitfalls, all observed:
- **Non-snapped `-ss`.** Cutting at 5.0 s when the keyframe was at 4.0 s produced 1 s of video pre-roll packets flagged *discard* and hidden by an MP4 edit list. Players that ignore edit lists show extra frames and an A/V offset. Snapping removes this.
- **`-avoid_negative_ts make_zero` on B-frame H.264 to MP4** shifted video and audio together by +96 ms, so video starts 96 ms after audio. Sync is preserved, and it no longer depends on edit lists. Without it, audio starts at -96 ms behind an edit list. LosslessCut defaults to `keyframeCut: true`, `avoidNegativeTs: 'make_zero'` and `movFastStart: true` (`src/main/configStore.ts`). Follow it.
- **MKV with B-frames.** LosslessCut adds a seek compensation (`3/23 + 0.001` s plus `-itsoffset`) because MKV seeks one keyframe too early (#1216, `util/streams.ts:346`). My MKV test had no B-frames, so add a B-frame MKV fixture to verify this.
- **`-copyts`.** Do not use it in the video path. It keeps source timestamps, so outputs start at non-zero times with edit lists. The MP3 code's `-copyts` plus segment-muxer pattern does not transfer.
- **HEVC in MP4.** Apple players need the `hvc1` tag, not `hev1` (LosslessCut troubleshooting, #2518).
- **Segment muxer.** The single-pass alternative (`-f segment -segment_times ... -reset_timestamps 1 -segment_format mp4`) also gave clean keyframe-aligned parts with an A/V offset within 23 ms **[measured]**. It cannot skip unwanted ranges or set per-part metadata, and the docs warn about accuracy. Prefer per-segment calls, as LosslessCut does.

**Precise cut: full re-encode of each segment.**

```
ffmpeg -ss <keyframe_before> -i IN -ss <cut - keyframe_before> -t <dur> \
  -c:v <encoder> [-pix_fmt nv12] -c:a <aac|libopus> OUT
```

The input seek to the known keyframe followed by an output `-ss` offset is LosslessCut's pattern, because MPEG-TS does not reliably seek to the keyframe before the target (`useFfmpegOperations.ts:552-560`). Re-encode audio too.

| Source video | Encoder used (if probe passes) | Fallback when none works |
|---|---|---|
| H.264 | h264_mf / h264_videotoolbox / h264_vaapi, to MP4 | Ask the user: WebM (VP9 + Opus) or lossless keyframe cut |
| HEVC | hevc_* (MF needs `-hw_encoding 1`), to MP4 `hvc1` | Same |
| VP9 | libvpx-vp9 (always) | n/a |
| AV1 | libsvtav1 (always) | n/a |
| MPEG-4, others | none | WebM, or MKV with VP9 |

Measured speed, 10 s 1080p30, on the 24-thread desktop **[measured]**:

| Encoder setting | Speed |
|---|---|
| VP9 `-deadline realtime -cpu-used 8 -row-mt 1` | 242 fps |
| VP9 `-deadline good -cpu-used 4 -row-mt 1 -crf 32` | 55 fps |
| SVT-AV1 preset 10 | 315 fps |
| SVT-AV1 preset 8 | 194 fps |
| libaom `-cpu-used 6` | 19 fps |
| h264_mf (software) | about 490 fps |
| h264_mf / hevc_mf (hardware) | about 210 to 240 fps |

Laptops will be several times slower.

**Smart cut (not recommended for v1).** It needs the same codec **and** matching profile, level, bit depth and parameter sets. MP4 holds one `avcC`/`hvcC` sample entry. MF exposes only profile, rate control and quality (`mfenc.c:1490-1511`). LosslessCut marks smart cut experimental and says it "will not work for many files" ([troubleshooting](https://github.com/mifi/lossless-cut/blob/master/docs/troubleshooting.md)).

## Q8. Test fixtures without GPL tools

- **Generate at test time with our own sidecar,** using the `testsrc2`, `sine` and `color` filters, which cost about tens of KB:

  ```
  -filter_complex "testsrc2=s=320x240:r=25:d=4[v];sine=f=440:d=4[a]" -map "[v]" -map "[a]" -g 25 -c:v libvpx-vp9 -c:a libopus x.webm
  ```

  The same pattern covers AV1 (`libsvtav1`), and AAC/M4A, MP3, FLAC, WAV and Opus audio. Use a short GOP so cut tests get several keyframes.
- **Commit small fixtures** (2 to 4 s, 320x240, ≤ 300 KB each) for what we cannot encode on Linux CI:
  - H.264 with B-frames + AAC in MP4, MKV and TS;
  - HEVC in MP4 (`hvc1`);
  - MPEG-4 Part 2 + MP3 in AVI;
  - AC-3 in MKV.
  
  Produce them once on a developer machine with h264_mf or VideoToolbox. A file produced by x264 is not itself GPL-covered, but OS encoders avoid the question. Record the exact command and tool version in a README next to them.
- **OS-encoder tests** run only where the probe passes and skip with a message otherwise. Windows Server runners lack the H.264 MFT. Whether the `windows-11-arm` and macOS VM runners have working encoders is **[UNVERIFIED]**.

## Trade-off: AV1 encoder

| | SVT-AV1 (chosen) | libaom | rav1e |
|---|---|---|---|
| Speed | Fastest (315 fps at preset 10, measured) | 19 fps at cpu-used 6 (measured) | Slower than SVT at equal time ([mendevi dataset](https://mendevi.readthedocs.io/1.3.5/dataset/explore/svtav1_vs_rav1e_vs_aom.html)) |
| Licence | BSD-3-Clause-Clear + AOM patent licence | BSD-2-Clause + AOM patent licence | BSD-2-Clause + AOM patent licence |
| Static build | CMake + nasm; MSYS2 builds all four environments | CMake; also all environments | Needs a Rust toolchain plus cargo-c in every build job |
| Size | 8.1 MB | 9.7 MB | not measured |
| Risk | Very active, but frequent major versions (3.x to 4.x within 2026) mean the FFmpeg wrapper must match | Stable | Smaller community |

## Limitations

- No LGPL video build was compiled, so binary sizes, smoke-test allowlists and build times are estimates until CI runs.
- Every measurement came from one Windows x64 desktop with a warm cache and an NVIDIA GPU. Nothing was run on macOS, Linux, ARM64, AMD or Intel encoders, or a cold disk.
- The patent analysis covers pool terms only. It is not legal advice, and the Via LA HEVC and AAC pools were not reviewed.
- The MKV B-frame seek issue and AVI cutting were not tested.

## Unresolved questions

1. Is AV1 *encoding* required, or is VP9 enough for WebM? Dropping SVT-AV1 saves about 8 MB (about a third of the binary) and one dependency. dav1d stays for AV1 decoding.
2. Is the AppImage a supported Linux format for the video tools? If so, we need a way to keep linuxdeploy from bundling libva, and it is unknown whether Tauri exposes linuxdeploy's exclude option.
3. Should MPEG-2 video and MP2 audio (broadcast `.ts`) be in scope? They add two decoders.
4. Which Linux distros are the minimum? This sets the libva dependency names for deb (`libva2`, `libva-drm2`) and rpm (`libva`).
5. Do GitHub's `windows-11-arm` and macOS runners have working MF and VideoToolbox encoders? This decides whether OS-encoder tests can run in CI or only locally.
