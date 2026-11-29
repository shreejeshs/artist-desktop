ARTIST STUDIO – desktop app (macOS)

1. Install once: Node.js LTS (nodejs.org) and Python 3.11 or 3.12 (python.org, not 3.13 or newer).
2. Unzip this folder. Right-click setup.command > Open (macOS asks for permission the first time). Wait until it says "Setup finished".
3. Double-click start.command (right-click > Open the first time) to launch the app.

AI features (work offline after setup, CPU only):
- Detect subjects: finds every person/main object so framing never cuts anyone off.
- Recreate background: extends the photo with a LaMa inpainting model. On a 2017 dual-core MacBook expect roughly 20-60 seconds per photo; run it once per photo, then zoom out freely.

If something fails, the Terminal window running start.command shows the error.

MAKE SQUARE (extend the scene, like Canva's "make a square image")
- Click a photo, then "Make square & extend (AI)". The whole photo is fitted into the square and the area above/below is generated. Your photo's pixels are never changed; only the new area is generated.
- Without any setup it uses the offline LaMa model (good for floors, walls and curtains, weaker for rich decoration).
- For cloud extension, copy ai/config.example.json to ai/config.json and set the provider to "stability" or "openai". Copy .env.example to .env and set API_KEY there. The photo is sent to that provider to generate the extension (charges may apply). The local .env and ai/config.json are excluded from Git.
