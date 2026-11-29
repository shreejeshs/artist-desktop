#!/bin/bash
# One-time setup. Needs internet (about 400 MB of downloads).
cd "$(dirname "$0")"
case "$PWD" in *.Trash*) echo "This folder is in the Trash. Move it to Documents first, then run setup again."; read -p "Press Enter"; exit 1;; esac
command -v node >/dev/null || { echo "Please install Node.js (LTS) from https://nodejs.org first."; read -p "Press Enter"; exit 1; }
PY=""
for c in python3.11 python3.12 python3.10; do
  p=$(command -v $c) && { PY=$p; break; }
done
if [ -z "$PY" ]; then
  echo "No suitable Python found. Please install Python 3.11 (or 3.12) from https://www.python.org/downloads/ and run this again."
  read -p "Press Enter"; exit 1
fi
echo "Using Python: $PY ($($PY --version))"
rm -rf ai/venv
$PY -m venv ai/venv || { echo "Could not create Python environment."; read -p "Press Enter"; exit 1; }
ai/venv/bin/pip install --upgrade pip
# prebuilt packages only: nothing is compiled on your Mac
ai/venv/bin/pip install --only-binary=:all: -r ai/requirements.txt || { echo "Python packages failed to install. Please send this window's text to Claude."; read -p "Press Enter"; exit 1; }
mkdir -p ai/models
[ -s ai/models/lama_fp32.onnx ] || curl -L --fail -o ai/models/lama_fp32.onnx https://huggingface.co/Carve/LaMa-ONNX/resolve/main/lama_fp32.onnx || echo "LaMa download failed"
[ -s ai/models/u2net.onnx ] || curl -L --fail -o ai/models/u2net.onnx https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2net.onnx || echo "U2Net download failed"
npm install
ls -la ai/models
rm -rf node_modules package-lock.json
npm install --ignore-scripts
Z=$(find ~/Library/Caches/electron -name "electron-v31.7.7-darwin-x64.zip" | head -1)
rm -rf node_modules/electron/dist && mkdir -p node_modules/electron/dist
ditto -x -k "$Z" node_modules/electron/dist
printf "Electron.app/Contents/MacOS/Electron" > node_modules/electron/path.txt
ls node_modules/electron
npm start
echo; echo "Setup finished. Run: npm start   (or double-click start.command)"
read -p "Press Enter to close"
