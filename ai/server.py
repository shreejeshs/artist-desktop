"""Local AI helper for Artist Studio.

The helper exposes a loopback HTTP API on port 8765 for subject detection,
optional cloud outpainting, optional vision analysis, and local LaMa fallback:
  POST /subjects            body = image bytes -> {"boxes": [[x0,y0,x1,y1], ...]} (fractions)
  POST /analyze             body = image bytes -> detected scene and edge subjects
  POST /outpaint?scale=2.4  body = image bytes -> lossless PNG of the extended canvas
"""
import io, os, json, threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs
import numpy as np
from PIL import Image, ImageOps, ImageFilter
#from dotenv import load_dotenv

HERE = os.path.dirname(os.path.abspath(__file__))
LAMA = os.path.join(HERE, 'models', 'lama_fp32.onnx')
LOCK = threading.Lock()
CFG = os.path.join(HERE, 'config.json')
ENV_FILE = os.path.join(os.path.dirname(HERE), '.env')
DEBUG_DIR = os.path.join(HERE, 'debug')
_lama = None
_rembg = None


def get_api_key(cfg):
    """Resolve credentials from the process environment, .env, then legacy config."""
    names = ('API_KEY', 'api_key', 'OPENAI_API_KEY')
    dotenv = {}
    try:
        with open(ENV_FILE, encoding='utf-8') as env_file:
            for raw in env_file:
                line = raw.strip()
                if line.startswith('export '):
                    line = line[7:].lstrip()
                if not line or line.startswith('#') or '=' not in line:
                    continue
                name, value = line.split('=', 1)
                name, value = name.strip(), value.strip()
                if name in names:
                    if len(value) >= 2 and value[0] == value[-1] and value[0] in ('"', "'"):
                        value = value[1:-1]
                    dotenv[name] = value.strip()
    except FileNotFoundError:
        pass

    placeholders = {'paste-your-key-here', 'replace_with_your_api_key'}
    for source in (os.environ, dotenv):
        for name in names:
            value = source.get(name, '').strip()
            if value and value.lower() not in placeholders:
                return value

    configured = cfg.get('api_key', '') if isinstance(cfg, dict) else ''
    value = configured.strip() if isinstance(configured, str) else ''
    if value and value.lower() not in placeholders:
        return value
    raise UserError('No API key found. Set API_KEY in the process environment or .env file. The legacy ai/config.json api_key field is also supported.')


def load_img(data):
    return ImageOps.exif_transpose(Image.open(io.BytesIO(data))).convert('RGB')


U2NET = os.path.join(HERE, 'models', 'u2net.onnx')


def label_boxes(grid, min_cells):
    """Pure-python connected components on a small boolean grid -> boxes as grid fractions."""
    H, W = grid.shape
    seen = np.zeros_like(grid, dtype=bool)
    boxes = []
    for sy in range(H):
        for sx in range(W):
            if not grid[sy, sx] or seen[sy, sx]:
                continue
            stack, cells = [(sy, sx)], []
            seen[sy, sx] = True
            while stack:
                y, x = stack.pop()
                cells.append((y, x))
                for dy in (-1, 0, 1):
                    for dx in (-1, 0, 1):
                        ny, nx = y + dy, x + dx
                        if 0 <= ny < H and 0 <= nx < W and grid[ny, nx] and not seen[ny, nx]:
                            seen[ny, nx] = True
                            stack.append((ny, nx))
            if len(cells) >= min_cells:
                ys = [c[0] for c in cells]
                xs = [c[1] for c in cells]
                boxes.append([min(xs) / W, min(ys) / H, (max(xs) + 1) / W, (max(ys) + 1) / H])
    return boxes


def subjects(data):
    """Salient-object mask (U2Net, run with onnxruntime) -> one box per sizeable foreground blob."""
    global _rembg
    import onnxruntime as ort
    if _rembg is None:
        if not os.path.exists(U2NET):
            raise RuntimeError('Missing ai/models/u2net.onnx - run setup.command again')
        _rembg = ort.InferenceSession(U2NET, providers=['CPUExecutionProvider'])
    im = load_img(data).resize((320, 320), Image.LANCZOS)
    a = np.asarray(im, dtype=np.float32)
    a = a / max(float(a.max()), 1e-6)
    a = (a - np.array([0.485, 0.456, 0.406], dtype=np.float32)) / np.array([0.229, 0.224, 0.225], dtype=np.float32)
    out = _rembg.run(None, {_rembg.get_inputs()[0].name: a.transpose(2, 0, 1)[None].astype(np.float32)})[0][0, 0]
    out = (out - out.min()) / (out.max() - out.min() + 1e-8)
    grid = out.reshape(80, 4, 80, 4).mean(axis=(1, 3)) > 0.4
    return label_boxes(grid, int(0.004 * 80 * 80))


def outpaint(data, scale):
    """Place the photo in the middle of a bigger square canvas and let LaMa fill the rest."""
    global _lama
    import onnxruntime as ort
    if _lama is None:
        if not os.path.exists(LAMA):
            raise RuntimeError('Missing ai/models/lama_fp32.onnx - run setup.command again')
        _lama = ort.InferenceSession(LAMA, providers=['CPUExecutionProvider'])
    im = load_img(data)
    w, h = im.size
    C = int(round(scale * max(w, h)))
    ox, oy = (C - w) // 2, (C - h) // 2
    canvas = Image.new('RGB', (C, C), (0, 0, 0))
    canvas.paste(im, (ox, oy))
    mask = Image.new('L', (C, C), 255)
    mask.paste(0, (ox, oy, ox + w, oy + h))
    S = 512
    img = np.asarray(canvas.resize((S, S), Image.LANCZOS), dtype=np.float32) / 255.0
    msk = (np.asarray(mask.resize((S, S), Image.NEAREST), dtype=np.float32) > 127).astype(np.float32)
    img = img * (1 - msk[..., None])
    names = {}
    for i in _lama.get_inputs():
        names['mask' if 'mask' in i.name.lower() else 'image'] = i.name
    out = _lama.run(None, {names['image']: img.transpose(2, 0, 1)[None], names['mask']: msk[None, None]})[0][0]
    out = out.transpose(1, 2, 0)
    if out.max() <= 1.5:
        out = out * 255.0
    buf = io.BytesIO()
    Image.fromarray(np.clip(out, 0, 255).astype('uint8')).save(buf, 'PNG')
    return buf.getvalue()


def ssl_ctx():
    import ssl
    try:
        import certifi
        return ssl.create_default_context(cafile=certifi.where())
    except Exception:
        return ssl.create_default_context()


def multipart(fields, files):
    b = '----artist' + os.urandom(8).hex()
    out = io.BytesIO()
    for k, v in fields.items():
        out.write(('--%s\r\nContent-Disposition: form-data; name="%s"\r\n\r\n%s\r\n' % (b, k, v)).encode())
    for k, (fn, data, ct) in files.items():
        out.write(('--%s\r\nContent-Disposition: form-data; name="%s"; filename="%s"\r\nContent-Type: %s\r\n\r\n' % (b, k, fn, ct)).encode())
        out.write(data)
        out.write(b'\r\n')
    out.write(('--%s--\r\n' % b).encode())
    return out.getvalue(), 'multipart/form-data; boundary=' + b


def png_bytes(im):
    buf = io.BytesIO()
    im.save(buf, 'PNG')
    return buf.getvalue()


DEFAULT_PROMPT = ('Outpaint this photograph. The photo sits in the middle; fill the masked area around it so the result looks like ONE single, wider photograph '
                  'taken by the same camera at the same moment. At each edge, continue exactly what is already there (sky continues as sky, water as water, ground as ground, '
                  'a wall as a wall, a crowd as the same crowd) with the same lighting, colour temperature, perspective, sharpness, depth of field and grain. '
                  'Add nothing new: no curtains, canopies, drapes, flowers, plants, decorations, furniture, buildings, signs, people, faces, text, logos, borders or vignettes '
                  'unless they are already visible touching that edge. Never duplicate or repeat any person, limb, hand, face, animal or object that touches an edge: where a subject is '
                  'cut by an edge, keep the new area to the plain surroundings (grass, sky, floor, wall). Keep every original pixel unchanged.')
# keys in ai/config.json that are NOT sent to the image service; every other key is sent as-is (model, quality, complexity, size, ...)
RESERVED = {'provider', 'api_key', 'draft', 'debug', 'prompt', 'prompt_extra', 'describe_model', 'describe_params'}


def as_bool(v, default=True):
    if v is None:
        return default
    if isinstance(v, str):
        return v.strip().lower() not in ('false', '0', 'no', 'off', '')
    return bool(v)


def api_fields(cfg):
    out = {}
    for k, v in cfg.items():
        if k in RESERVED:
            continue
        out[k] = ('true' if v else 'false') if isinstance(v, bool) else str(v)
    return out


def dump_debug(cfg, **files):
    if not as_bool(cfg.get('debug'), False):
        return
    os.makedirs(DEBUG_DIR, exist_ok=True)
    for name, data in files.items():
        with open(os.path.join(DEBUG_DIR, 'last_' + name + '.png'), 'wb') as f:
            f.write(data)


ANALYZE_PROMPT = ('You are helping to extend a photograph beyond its edges. Look at the photo and reply with ONLY a JSON object, no other text: '
                  '{"scene": "<one short sentence: who or what is in it and where>", "edges": {"top": {"cut": "<what the top edge cuts through, or empty>", "person": <true or false>}, '
                  '"bottom": {"cut": "", "person": false}, "left": {"cut": "", "person": false}, "right": {"cut": "", "person": false}}}. '
                  'An edge cuts a subject when part of a person, animal, vehicle or large object touches or crosses it; set "person" to true when that subject is a person or animal. '
                  'Plain background such as sky, grass, wall or floor does not count. Keep every text under 12 words.')


def analyze(data):
    """Ask a small vision model what is in the photo and which edges cut through people. Needs "describe_model" in config.json."""
    import urllib.request, urllib.error, base64
    try:
        cfg = json.load(open(CFG))
    except Exception:
        raise UserError('No ai/config.json found.')
    model = cfg.get('describe_model')
    if not model or cfg.get('provider', 'openai') != 'openai':
        return {}
    api_key = get_api_key(cfg)
    im = load_img(data)
    k = min(1.0, 768 / max(im.size))
    im = im.resize((max(1, round(im.size[0] * k)), max(1, round(im.size[1] * k))), Image.LANCZOS)
    buf = io.BytesIO()
    im.save(buf, 'PNG')
    body = {'model': model, 'max_output_tokens': 1500,
            'input': [{'role': 'user', 'content': [{'type': 'input_text', 'text': ANALYZE_PROMPT},
                                                    {'type': 'input_image', 'image_url': 'data:image/png;base64,' + base64.b64encode(buf.getvalue()).decode()}]}]}
    body.update(cfg.get('describe_params') or {})
    req = urllib.request.Request('https://api.openai.com/v1/responses', json.dumps(body).encode(),
                                 {'Authorization': 'Bearer ' + api_key, 'Content-Type': 'application/json'})
    res = json.loads(urllib.request.urlopen(req, timeout=120, context=ssl_ctx()).read())
    text = ''
    for item in res.get('output', []):
        for part in (item.get('content') or []):
            if part.get('type') == 'output_text':
                text += part.get('text', '')
    return clean_analysis(text)


def clean_analysis(text):
    import re
    m = re.search(r'\{.*\}', text or '', re.S)
    try:
        raw = json.loads(m.group(0)) if m else {}
    except Exception:
        raw = {}
    out = {'scene': str(raw.get('scene', ''))[:200], 'edges': {}}
    for side in ('top', 'bottom', 'left', 'right'):
        e = (raw.get('edges') or {}).get(side) or {}
        if not isinstance(e, dict):
            e = {}
        out['edges'][side] = {'cut': str(e.get('cut', ''))[:160], 'person': e.get('person') is True or str(e.get('person')).lower() == 'true'}
    return out


def prompt_with_notes(base, note):
    """Add what the vision model saw to the image prompt."""
    if not note:
        return base
    extra = []
    if note.get('scene'):
        extra.append('Scene: ' + str(note['scene'])[:200] + '.')
    for side, e in (note.get('edges') or {}).items():
        if isinstance(e, dict) and e.get('cut'):
            extra.append('The %s edge cuts through: %s%s.' % (side, str(e['cut'])[:160], ' (a person or animal, so do not draw any more of it)' if e.get('person') else ''))
    return base + (' ' + ' '.join(extra) if extra else '')


def harmonize(gen_bytes, orig, rect):
    """The AI re-renders the whole picture, so its colours drift slightly from your photo. Match the generated image to the
    original along the photo's border (mean and spread per channel) so the join is invisible."""
    try:
        g = Image.open(io.BytesIO(gen_bytes)).convert('RGB')
        x, y, w, h = rect
        if g.size[0] < x + w or g.size[1] < y + h or w < 16 or h < 16:
            return gen_bytes
        G = np.asarray(g, dtype=np.float32)
        O = np.asarray(orig.resize((w, h), Image.LANCZOS).convert('RGB'), dtype=np.float32)
        k = max(4, int(0.1 * min(w, h)))
        ring = np.ones((h, w), bool)
        ring[k:h - k, k:w - k] = False
        gb = G[y:y + h, x:x + w]
        out = G.copy()
        for c in range(3):
            mg, sg = gb[..., c][ring].mean(), gb[..., c][ring].std() + 1e-3
            mo, so = O[..., c][ring].mean(), O[..., c][ring].std() + 1e-3
            out[..., c] = (G[..., c] - mg) * float(np.clip(so / sg, 0.75, 1.33)) + mo
        return png_bytes(Image.fromarray(np.clip(out, 0, 255).astype('uint8')))
    except Exception as e:
        print('harmonize skipped:', repr(e), flush=True)
        return gen_bytes


def cloud_outpaint(data, scale=1.0, note=None):
    """Generative extension via an image API (needs ai/config.json). Returns a PNG that covers C x C of the original photo,
    with the photo centred; the app places the original photo back on top. Everything except the keys in RESERVED is read
    from config.json and sent to the API, so switching models or options never needs a code change."""
    import urllib.request, urllib.error, base64
    cfg = json.load(open(CFG))
    prov, key = cfg.get('provider', 'stability'), get_api_key(cfg)
    prompt = prompt_with_notes((cfg.get('prompt') or DEFAULT_PROMPT) + (' ' + cfg['prompt_extra'] if cfg.get('prompt_extra') else ''), note)
    fields = api_fields(cfg)
    im = load_img(data)
    k = min(1.0, 1536 / max(im.size))
    im = im.resize((max(64, round(im.size[0] * k)), max(64, round(im.size[1] * k))), Image.LANCZOS)
    w, h = im.size
    C = max(max(w, h), int(round(scale * max(w, h))))
    if prov == 'stability':
        left, up = (C - w) // 2, (C - h) // 2
        fields.update({'left': min(2000, left), 'right': min(2000, (C - w) - left), 'up': min(2000, up), 'down': min(2000, (C - h) - up),
                       'prompt': prompt, 'output_format': 'png'})
        body, ct = multipart(fields, {'image': ('in.png', png_bytes(im), 'image/png')})
        req = urllib.request.Request('https://api.stability.ai/v2beta/stable-image/edit/outpaint', body,
                                     {'Authorization': 'Bearer ' + key, 'Accept': 'image/*', 'Content-Type': ct})
        raw = urllib.request.urlopen(req, timeout=240, context=ssl_ctx()).read()
        dump_debug(cfg, raw=raw)
        return harmonize(raw, im, (left, up, w, h))
    if prov == 'openai':
        if 'model' not in fields:
            raise UserError('Add a "model" line to ai/config.json, for example "model": "gpt-image-2.6-sunburst".')
        size = fields.setdefault('size', '1024x1024')
        try:
            S, S2 = (int(v) for v in size.lower().split('x'))
            assert S == S2 and S % 16 == 0
        except Exception:
            raise UserError('"size" in ai/config.json must be square and a multiple of 16, for example "1024x1024".')
        sc = S / C
        im2 = im.resize((max(1, round(w * sc)), max(1, round(h * sc))), Image.LANCZOS)
        w2, h2 = im2.size
        ox, oy = (S - w2) // 2, (S - h2) // 2
        if as_bool(cfg.get('draft'), True):
            # rough placeholder (mirrored, blurred photo) gives the model colours and structure to continue
            arr = np.asarray(im2.convert('RGB'))
            draft = Image.fromarray(np.pad(arr, ((oy, S - oy - h2), (ox, S - ox - w2), (0, 0)), mode='symmetric')).filter(ImageFilter.GaussianBlur(S / 40))
            draft.paste(im2.convert('RGB'), (ox, oy))
            canvas = draft.convert('RGBA')
        else:
            canvas = Image.new('RGBA', (S, S), (0, 0, 0, 0))
            canvas.paste(im2.convert('RGBA'), (ox, oy))
        mask = Image.new('RGBA', (S, S), (0, 0, 0, 0))
        mask.paste((0, 0, 0, 255), (ox, oy, ox + w2, oy + h2))
        fields['prompt'] = prompt
        files = {'image': ('in.png', png_bytes(canvas), 'image/png'), 'mask': ('mask.png', png_bytes(mask), 'image/png')}
        body, ct = multipart(fields, files)
        req = urllib.request.Request('https://api.openai.com/v1/images/edits', body, {'Authorization': 'Bearer ' + key, 'Content-Type': ct})
        res = json.loads(urllib.request.urlopen(req, timeout=300, context=ssl_ctx()).read())
        raw = base64.b64decode(res['data'][0]['b64_json'])
        dump_debug(cfg, input=files['image'][1], mask=files['mask'][1], raw=raw)
        if as_bool(cfg.get('debug'), False):
            with open(os.path.join(DEBUG_DIR, 'last_request.json'), 'w') as f:
                json.dump(fields, f, indent=1)      # the key is never written here
        out = harmonize(raw, im2, (ox, oy, w2, h2))
        dump_debug(cfg, final=out)
        return out
    raise UserError('Unknown "provider" in ai/config.json (use "openai" or "stability").')


class UserError(Exception):
    """A problem the user can fix; its text is shown in the app."""


def describe(e):
    import urllib.error
    msg = repr(e)
    if isinstance(e, urllib.error.HTTPError):
        try:
            msg = 'HTTP %d %s' % (e.code, e.read().decode('utf-8', 'ignore')[:300])
        except Exception:
            msg = 'HTTP %d' % e.code
    print('Cloud engine failed, using local LaMa:', msg, flush=True)
    return ''.join(ch if 32 <= ord(ch) < 127 else ' ' for ch in msg)[:220]


class Handler(BaseHTTPRequestHandler):
    def _send(self, code, body=b'', ctype='text/plain', extra=None):
        self.send_response(code)
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Headers', '*')
        self.send_header('Access-Control-Allow-Methods', 'GET,POST,OPTIONS')
        self.send_header('Access-Control-Expose-Headers', 'X-Scale, X-Engine, X-Note')
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self._send(204)

    def do_GET(self):
        u = urlparse(self.path)
        if u.path != '/health':
            self._send(404, b'not found')
            return
        info = {'ok': True, 'cloud': os.path.exists(CFG)}
        try:
            cfg = json.load(open(CFG))
            info['provider'] = cfg.get('provider', 'stability')
            info['analyze'] = bool(cfg.get('describe_model')) and info['provider'] == 'openai'
            info['model'] = cfg.get('model', 'gpt-image-1' if info['provider'] == 'openai' else 'stable-image-outpaint')
        except Exception:
            pass
        self._send(200, json.dumps(info).encode(), 'application/json')

    def do_POST(self):
        u = urlparse(self.path)
        data = self.rfile.read(int(self.headers.get('Content-Length', 0)))
        try:
            with LOCK:
                if u.path == '/subjects':
                    self._send(200, json.dumps({'boxes': subjects(data)}).encode(), 'application/json')
                elif u.path == '/outpaint':
                    q = parse_qs(u.query)
                    scale = float(q.get('scale', ['2.4'])[0])
                    try:
                        note = json.loads(q['an'][0][:3000]) if 'an' in q else None
                    except Exception:
                        note = None
                    if os.path.exists(CFG):
                        try:
                            self._send(200, cloud_outpaint(data, scale, note), 'image/png', {'X-Scale': str(scale), 'X-Engine': 'cloud'})
                            return
                        except Exception as e:
                            note = 'cloud failed: ' + describe(e)
                    else:
                        note = 'no ai/config.json found, so the offline model was used'
                    self._send(200, outpaint(data, scale), 'image/png', {'X-Scale': str(scale), 'X-Engine': 'lama', 'X-Note': note})
                elif u.path == '/analyze':
                    self._send(200, json.dumps(analyze(data)).encode(), 'application/json')
                else:
                    self._send(404)
        except UserError as e:
            self._send(400, str(e).encode())
        except Exception as e:
            print('ERROR', u.path, repr(e), flush=True)
            self._send(500, repr(e).encode())

    def log_message(self, *a):
        pass


if __name__ == '__main__':
    print('Artist AI helper on http://127.0.0.1:8765', flush=True)
    ThreadingHTTPServer(('127.0.0.1', 8765), Handler).serve_forever()
