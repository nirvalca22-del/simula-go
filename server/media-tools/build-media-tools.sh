#!/usr/bin/env bash
set -euo pipefail

if [[ $# != 3 || ( "$1" != windows && "$1" != linux ) ]]; then
  echo "Uso: $0 windows|linux directorio-de-fuentes directorio-de-salida" >&2
  exit 2
fi
platform=$1
sources=$(cd "$2" && pwd)
mkdir -p "$3"
output=$(cd "$3" && pwd)
build=$(mktemp -d)
trap 'rm -rf "$build"' EXIT
ffmpeg_archive="ffmpeg-8.1.4.tar.xz"
lame_archive="lame_3.100.orig.tar.gz"
(
  cd "$sources"
  printf '%s  %s\n' \
    8155bdaf6640bfcec206d543a152832d1737a225eb64edf7d9e4f912f0f04bac "$ffmpeg_archive" \
    ddfe36cab873794038ae2c1210557ad34857a4b6bdc515785d1da9e175b1da1e "$lame_archive" |
    sha256sum -c
)
tar -xf "$sources/$ffmpeg_archive" -C "$build"
tar -xf "$sources/$lame_archive" -C "$build"
mkdir "$build/lame-build" "$build/ffmpeg-build"
prefix=$build/prefix
jobs="${BUILD_JOBS:-4}"
lame_options=()
ffmpeg_options=()
compiler="${CC:-gcc}"
suffix=
if [[ "$platform" == windows ]]; then
  : "${LLVM_MINGW:?Ruta al directorio de llvm-mingw UCRT}"
  tools="$LLVM_MINGW/bin"
  triple=x86_64-w64-mingw32
  compiler="$tools/$triple-clang"
  export AR="$tools/$triple-ar" RANLIB="$tools/$triple-ranlib" STRIP="$tools/$triple-strip"
  lame_options=(--host="$triple")
  ffmpeg_options=(--enable-cross-compile --target-os=mingw32 --arch=x86_64
    --ar="$AR" --ranlib="$RANLIB" --strip="$STRIP" --nm="$tools/$triple-nm" --windres="$tools/$triple-windres")
  suffix=.exe
fi
(
  cd "$build/lame-build"
  CC="$compiler" CFLAGS="-O2 -std=gnu17" "$build/lame-3.100/configure" "${lame_options[@]}" \
    --prefix="$prefix" --disable-shared --enable-static --disable-frontend --disable-decoder --disable-gtktest
  make -j "$jobs"
  make install
)
(
  cd "$build/ffmpeg-build"
  "$build/ffmpeg-8.1.4/configure" "${ffmpeg_options[@]}" --cc="$compiler" \
    --disable-autodetect --disable-everything --disable-network --disable-doc \
    --disable-ffplay --disable-avdevice --disable-x86asm --disable-debug --enable-small \
    --enable-protocol=file --enable-demuxer=mov,mp3 --enable-muxer=mp3,wav \
    --enable-decoder='aac,aac_latm,ac3,eac3,alac,flac,mp2,mp3,opus,vorbis,pcm_*,adpcm_ima_qt,h264,hevc,mpeg4,mjpeg,vp9,prores' \
    --enable-parser=aac,ac3,h264,hevc,mpeg4video,mpegaudio,opus,vp9,av1 \
    --enable-filter=abuffer,abuffersink,aformat,anull,aresample,atrim \
    --enable-libmp3lame --enable-encoder=libmp3lame,pcm_s16le \
    --extra-cflags="-I$prefix/include" --extra-ldflags="-L$prefix/lib -static"
  make -j "$jobs" "ffmpeg$suffix" "ffprobe$suffix"
  install -m 755 "ffmpeg$suffix" "ffprobe$suffix" "$output/"
)
cp "$build/ffmpeg-8.1.4/COPYING.LGPLv2.1" "$output/FFmpeg-LGPL-2.1.txt"
cp "$build/lame-3.100/COPYING" "$output/LAME-COPYING.txt"
