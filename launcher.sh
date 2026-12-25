#!/bin/bash
# Launch the Electron app from its project folder. This small .app wrapper is
# not self-contained, so also check the standard Documents install location.
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_CANDIDATES=(
  "$(cd "$SCRIPT_DIR/../../.." 2>/dev/null && pwd)"
  "$HOME/Documents/artist-desktop"
)

for DIR in "${PROJECT_CANDIDATES[@]}"; do
  [ -f "$DIR/main.js" ] || continue
  ELECTRON="$DIR/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron"
  if [ -x "$ELECTRON" ]; then
    cd "$DIR" || exit 1
    exec "$ELECTRON" "$DIR"
  fi
done

osascript -e 'display dialog "Artist Studio setup was not found. Keep the artist-desktop project folder in Documents, run setup.command in that folder once, then reopen this app." buttons {"OK"} with icon caution'
exit 1
