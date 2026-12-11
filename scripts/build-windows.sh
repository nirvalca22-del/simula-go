#!/usr/bin/env bash
set -euo pipefail
project=$(cd "$(dirname "$0")/.." && pwd)
destination="${1:-$project/Iniciar_Windows.exe}"
if [[ "$destination" != /* ]]; then destination="$PWD/$destination"; fi
golang="${GO_BIN:-go}"
staging=$(mktemp -d)
trap 'rm -rf "$staging"' EXIT
cp "$project"/launcher/*.go "$project/launcher/go.mod" "$staging/"
mkdir "$staging/payload"
cp -R "$project/launcher/assets" "$staging/"
if [[ -n "${SIMULAGO_NODE_EXE:-}" ]]; then
  : "${SIMULAGO_NODE_LICENSE:?Indica el archivo LICENSE oficial de la misma versión de Node.js}"
  runtime_sha=$(sed -n 's/^const nodeSHA256 = "\([0-9a-f]*\)"$/\1/p' "$project/launcher/runtime.go")
  printf '%s  %s\n' "$runtime_sha" "$SIMULAGO_NODE_EXE" | sha256sum -c
  gzip -cn "$SIMULAGO_NODE_EXE" > "$staging/assets/node.exe.gz"
  cp "$SIMULAGO_NODE_LICENSE" "$staging/assets/Node-LICENSE.txt"
fi
python3 "$project/scripts/windows-icon.py" "$staging/assets/simula-go.ico" "$staging/simula_go_windows_amd64.syso"
cp -R "$project/public" "$project/server" "$staging/payload/"
if [[ -n "${SIMULAGO_MEDIA_BIN:-}" ]]; then
  : "${SIMULAGO_MEDIA_SOURCES:?Indica la carpeta con los archivos fuente de FFmpeg y LAME}"
  media="$staging/payload/server/media-tools"
  mkdir -p "$media"
  cp "$SIMULAGO_MEDIA_BIN"/{ffmpeg.exe,ffprobe.exe,FFmpeg-LGPL-2.1.txt,LAME-COPYING.txt} "$media/"
  cp "$SIMULAGO_MEDIA_SOURCES"/{ffmpeg-8.1.4.tar.xz,lame_3.100.orig.tar.gz} "$media/"
  cp "$project/scripts/build-media-tools.sh" "$project/server/vendor/FFmpeg.md" "$media/"
fi
if [[ -n "${SIMULAGO_WHISPER_BIN:-}" ]]; then
  : "${SIMULAGO_WHISPER_LICENSE:?Indica la licencia de whisper.cpp}"
  media="$staging/payload/server/media-tools"
  mkdir -p "$media"
  cp "$SIMULAGO_WHISPER_BIN" "$media/whisper-cli.exe"
  cp "$SIMULAGO_WHISPER_LICENSE" "$media/whisper.cpp-LICENSE.txt"
  if [[ -n "${SIMULAGO_WHISPER_AVX2_BIN:-}" ]]; then
    gzip -cn9 "$SIMULAGO_WHISPER_AVX2_BIN" > "$media/whisper-cli-avx2.exe.gz"
  fi
fi
if [[ -n "${SIMULAGO_PERFILES_SEED:-}" ]]; then
  # Archivo privado con los correos reales: solo en el instalador personal, nunca en el repositorio.
  cp "$SIMULAGO_PERFILES_SEED" "$staging/payload/server/perfiles.seed.json"
fi
if [[ -n "${SIMULAGO_DRIVE_CLIENT_SEED:-}" ]]; then
  # Cliente OAuth de escritorio del creador: solo en el instalador personal, nunca en el repositorio.
  cp "$SIMULAGO_DRIVE_CLIENT_SEED" "$staging/payload/server/drive-client.seed.json"
fi
cp "$project/package.json" "$project/.env.example" "$staging/payload/"
mkdir -p "$(dirname "$destination")"
cd "$staging"
GOOS=windows GOARCH=amd64 CGO_ENABLED=0 "$golang" build -trimpath -buildvcs=false -ldflags="-H=windowsgui -s -w" -o "$destination" .
