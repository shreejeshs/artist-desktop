// Photo upload page for events. Guests scan a QR code, fill in the form and their photos
// are saved to YOUR Dropbox in a folder named after them. Runs free on Cloudflare Workers.
//
// Settings (Cloudflare > your Worker > Settings > Variables and Secrets):
//   DROPBOX_APP_KEY, DROPBOX_APP_SECRET, DROPBOX_REFRESH_TOKEN   (required, add as Secrets)
//   UPLOAD_KEY     optional secret word; the QR link must end in ?k=thatword
//   EVENT_TITLE    optional heading shown on the form
//   BASE_FOLDER    optional parent folder inside Dropbox, e.g. /Wedding photos
//   MAX_MB         optional largest allowed photo in MB (default 60)

let cachedToken = null, cachedExp = 0;

const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const asciiJson = o => JSON.stringify(o).replace(/[\u007f-\uffff]/g, c => '\\u' + ('0000' + c.charCodeAt(0).toString(16)).slice(-4));

// names become Dropbox folder and file names, so strip anything Dropbox or the file system dislikes
export function cleanName(s, max = 60) {
  let t = String(s == null ? '' : s).normalize('NFKC').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim();
  t = t.replace(/^[.\s]+|[.\s]+$/g, '').slice(0, max).trim();
  return t;
}
function extOf(name, type) {
  const m = /\.([A-Za-z0-9]{2,5})$/.exec(name || '');
  if (m) return m[1].toLowerCase();
  const t = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/heic': 'heic', 'image/heif': 'heif' }[type];
  return t || 'jpg';
}

function imageDimensions(data, type) {
  const b = new Uint8Array(data);
  const u16 = (p, little = false) => p + 2 <= b.length ? new DataView(b.buffer, b.byteOffset, b.byteLength).getUint16(p, little) : 0;
  const u24 = (p) => p + 3 <= b.length ? b[p] | (b[p + 1] << 8) | (b[p + 2] << 16) : 0;
  const u32 = (p, little = false) => p + 4 <= b.length ? new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(p, little) : 0;
  const result = (width, height) => width > 0 && height > 0 ? { width, height } : null;
  const text = (p, s) => p + s.length <= b.length && [...s].every((c, i) => b[p + i] === c.charCodeAt(0));
  const mime = String(type || '').toLowerCase();

  if (text(0, '\x89PNG\r\n\x1a\n')) return result(u32(16), u32(20));
  if (text(0, 'GIF87a') || text(0, 'GIF89a')) return result(u16(6, true), u16(8, true));
  if (text(0, 'BM') && b.length >= 26) return result(Math.abs(new DataView(b.buffer, b.byteOffset, b.byteLength).getInt32(18, true)), Math.abs(new DataView(b.buffer, b.byteOffset, b.byteLength).getInt32(22, true)));

  if (text(0, 'RIFF') && text(8, 'WEBP')) {
    let p = 12;
    while (p + 8 <= b.length) {
      const size = u32(p + 4, true), body = p + 8;
      if (text(p, 'VP8X') && size >= 10) return result(1 + u24(body + 4), 1 + u24(body + 7));
      if (text(p, 'VP8 ') && size >= 10 && text(body + 3, '\x9d\x01\x2a')) return result(u16(body + 6, true) & 0x3fff, u16(body + 8, true) & 0x3fff);
      if (text(p, 'VP8L') && size >= 5 && b[body] === 0x2f) {
        const w = 1 + b[body + 1] + ((b[body + 2] & 0x3f) << 8);
        const h = 1 + (b[body + 2] >> 6) + (b[body + 3] << 2) + ((b[body + 4] & 0x0f) << 10);
        return result(w, h);
      }
      p = body + size + (size & 1);
    }
  }

  if (mime === 'image/jpeg' || text(0, '\xff\xd8')) {
    let p = 2;
    while (p + 4 <= b.length) {
      if (b[p] !== 0xff) { p++; continue; }
      const marker = b[p + 1];
      p += 2;
      if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      const size = u16(p);
      if (size < 2 || p + size > b.length) return null;
      if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) {
        return result(u16(p + 5), u16(p + 3));
      }
      p += size;
    }
  }

  if (mime === 'image/heic' || mime === 'image/heif' || text(4, 'ftyp')) {
    for (let p = 4; p + 16 <= b.length; p++) {
      if (text(p, 'ispe')) return result(u32(p + 8), u32(p + 12));
    }
  }
  return null;
}

async function sha256(data) {
  const digest = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function dropboxContentHash(data) {
  const blockSize = 4 * 1024 * 1024, parts = [];
  for (let offset = 0; offset < data.byteLength; offset += blockSize) {
    parts.push(new Uint8Array(await crypto.subtle.digest('SHA-256', data.slice(offset, offset + blockSize))));
  }
  const joined = new Uint8Array(parts.length * 32);
  parts.forEach((part, i) => joined.set(part, i * 32));
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', joined))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function dropboxToken(env) {
  if (cachedToken && Date.now() < cachedExp) return cachedToken;
  const r = await fetch('https://api.dropbox.com/oauth2/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: env.DROPBOX_REFRESH_TOKEN, client_id: env.DROPBOX_APP_KEY, client_secret: env.DROPBOX_APP_SECRET }),
  });
  if (!r.ok) throw new Error('Dropbox sign-in failed (' + r.status + ')');
  const j = await r.json();
  cachedToken = j.access_token;
  cachedExp = Date.now() + Math.max(60, (j.expires_in || 14400) - 300) * 1000;
  return cachedToken;
}
async function dropboxUpload(token, path, body, mode = 'add') {
  const r = await fetch('https://content.dropboxapi.com/2/files/upload', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/octet-stream', 'Dropbox-API-Arg': asciiJson({ path, mode, autorename: mode === 'add', mute: true }) },
    body,
  });
  if (!r.ok) throw new Error('Dropbox upload failed (' + r.status + ') ' + (await r.text()).slice(0, 200));
  return r.json();
}

async function upload(request, env) {
  let form;
  try { form = await request.formData(); } catch (e) { return json({ error: 'The upload could not be read.' }, 400); }
  if (env.UPLOAD_KEY && form.get('k') !== env.UPLOAD_KEY) return json({ error: 'This upload link is not valid.' }, 403);
  const name = cleanName(form.get('name'));
  if (!name) return json({ error: 'Please enter your name.' }, 400);
  const file = form.get('file');
  if (!file || typeof file === 'string') return json({ error: 'No photo received.' }, 400);
  if (!file.size) return json({ error: 'The selected photo file is empty.' }, 400);
  const maxBytes = (parseFloat(env.MAX_MB) || 60) * 1024 * 1024;
  if (file.size > maxBytes) return json({ error: 'That photo is larger than ' + Math.round(maxBytes / 1048576) + ' MB.' }, 413);
  if (!/^image\//i.test(file.type || '') && !/\.(jpe?g|png|gif|webp|heic|heif|bmp|tiff?|avif|raw|dng|cr2|nef|arw)$/i.test(file.name || '')) return json({ error: 'Only photos can be uploaded.' }, 415);
  const magnet = String(form.get('magnet') || '').toLowerCase();
  if (magnet !== 'round' && magnet !== 'square') return json({ error: 'Please choose the type of magnet: round or square.' }, 400);
  const idx = Math.max(0, parseInt(form.get('idx') || '0', 10) || 0);
  const base = String(env.BASE_FOLDER || '').replace(/\/+$/, '');
  const folder = (base && !base.startsWith('/') ? '/' + base : base) + '/' + name;
  const fname = name + '_' + String(idx + 1).padStart(3, '0') + '.' + extOf(file.name, file.type);
  let fileSha256 = '';
  let dimensions = null;
  try {
    const token = await dropboxToken(env);
    const bytes = await file.arrayBuffer();
    dimensions = imageDimensions(bytes, file.type);
    fileSha256 = await sha256(bytes);
    const fileHash = await dropboxContentHash(bytes);
    const stored = await dropboxUpload(token, folder + '/' + fname, bytes);
    if (stored.size !== bytes.byteLength || stored.content_hash !== fileHash) throw new Error('Dropbox file verification failed.');
    const storedPath = stored.path_display || (folder + '/' + fname);
    const metadata = {
      version: 1,
      name: storedPath.split('/').pop(),
      bytes: bytes.byteLength,
      sha256: fileSha256,
      width: dimensions && dimensions.width,
      height: dimensions && dimensions.height,
      dropbox: { bytes: stored.size, content_hash: stored.content_hash },
    };
    await dropboxUpload(token, storedPath + '.artist-studio.json', JSON.stringify(metadata), 'overwrite');
    if (idx === 0) {
      const note = 'Name: ' + name + '\nPhone: ' + cleanName(form.get('phone'), 40) + '\nMagnet type: ' + magnet +
        '\nPhotos in this upload: ' + (parseInt(form.get('total') || '0', 10) || '') + '\nUpload metadata version: 1\nUploaded: ' + new Date().toISOString() + '\n';
      await dropboxUpload(token, folder + '/_contact.txt', note);
    }
  } catch (e) {
    return json({ error: 'The photo could not be saved. Please try again.' }, 502);
  }
  return json({ ok: true, file: fname, bytes: file.size, sha256: fileSha256, width: dimensions && dimensions.width, height: dimensions && dimensions.height });
}

function page(env) {
  const title = esc(env.EVENT_TITLE || 'Share your photos');
  const note = esc(env.PRIVACY_NOTE || 'Your name and phone number are saved together with your photos for the host of this event.');
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<style>
*{box-sizing:border-box}body{margin:0;font:17px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:#f5f3ef;color:#1d1c1a}
main{max-width:520px;margin:0 auto;padding:22px 18px 40px}h1{font-size:26px;margin:6px 0 4px}p{margin:0 0 14px;color:#5b5954}
label{display:block;font-weight:600;margin:16px 0 6px}.opt{font-weight:400;color:#7a7771}
fieldset.types{border:0;padding:0;margin:16px 0 0;display:flex;gap:10px}fieldset.types legend{font-weight:600;padding:0;margin-bottom:6px}
.type{flex:1;margin:0!important;cursor:pointer}.type input{position:absolute;opacity:0}.type span{display:block;text-align:center;padding:14px;border:2px solid #cfcbc3;border-radius:12px;background:#fff;font-weight:600}.type input:checked+span{border-color:#c2410c;background:#fff1e8;color:#c2410c}
input[type=text],input[type=email],input[type=tel]{width:100%;font:inherit;padding:13px 14px;border:1px solid #cfcbc3;border-radius:12px;background:#fff}
.pick{display:block;text-align:center;padding:16px;border:2px dashed #b9b4aa;border-radius:14px;background:#fff;font-weight:600;cursor:pointer}
.pick input{display:none}#count{display:block;margin-top:8px;color:#5b5954;text-align:center}
button{width:100%;margin-top:22px;font:inherit;font-weight:700;padding:16px;border:0;border-radius:14px;background:#c2410c;color:#fff}
button:disabled{opacity:.55}.bar{height:8px;border-radius:6px;background:#e4e0d8;margin-top:16px;overflow:hidden}.bar div{height:100%;width:0;background:#c2410c;transition:width .2s}
#msg{margin-top:12px;min-height:24px;font-weight:600}.small{font-size:13px;color:#7a7771;margin-top:18px}.ok{color:#15803d}.bad{color:#b91c1c}
</style></head><body><main>
<h1>${title}</h1><p>Add your name, choose the type of magnet, pick your photos and tap Upload. You can pick as many photos as you like.</p>
<form id="f" autocomplete="on">
<label for="name">Your name <span class="bad">*</span></label><input id="name" type="text" required maxlength="60" autocomplete="name">
<label for="phone">Phone number <span class="opt">(optional)</span></label><input id="phone" type="tel" maxlength="40" autocomplete="tel">
<fieldset class="types"><legend>Type of magnet <span class="bad">*</span></legend>
<label class="type"><input type="radio" name="magnet" value="square" required><span>Square</span></label>
<label class="type"><input type="radio" name="magnet" value="round"><span>Round</span></label></fieldset>
<label>Your photos</label>
<label class="pick" for="files">Choose photos<input id="files" type="file" accept="image/*,.heic,.heif" multiple></label><span id="count">No photos selected yet</span>
<button id="go" type="submit">Upload</button>
<div class="bar"><div id="bar"></div></div><div id="msg" role="status"></div>
</form><p class="small">${note}</p></main>
<script>
var $=function(i){return document.getElementById(i)};
var key=new URLSearchParams(location.search).get('k')||'';
$('files').onchange=function(){var n=$('files').files.length;$('count').textContent=n?n+' photo'+(n>1?'s':'')+' selected':'No photos selected yet'};
function send(fd){return fetch('/upload',{method:'POST',body:fd}).then(function(r){return r.json().catch(function(){return{}}).then(function(j){return{ok:r.ok,status:r.status,err:j.error}})}).catch(function(){return{ok:false,status:0}})}
$('f').onsubmit=async function(e){e.preventDefault();
 var mg=document.querySelector('input[name=magnet]:checked'),name=$('name').value.trim(),files=[].slice.call($('files').files),msg=$('msg');
 if(!name){msg.className='bad';msg.textContent='Please enter your name.';$('name').focus();return}
 if(!mg){msg.className='bad';msg.textContent='Please choose the type of magnet: round or square.';return}
 if(!files.length){msg.className='bad';msg.textContent='Please choose at least one photo.';return}
 $('go').disabled=true;msg.className='';var done=0,failed=[];
 for(var i=0;i<files.length;i++){
  msg.textContent='Uploading '+(i+1)+' of '+files.length+'…';$('bar').style.width=(i/files.length*100)+'%';
  var res=null;
  for(var t=0;t<3;t++){var fd=new FormData();fd.append('name',name);fd.append('magnet',mg.value);fd.append('phone',$('phone').value);fd.append('k',key);fd.append('idx',i);fd.append('total',files.length);fd.append('file',files[i]);
   res=await send(fd);if(res.ok||(res.status>0&&res.status<500))break}
  if(res.ok)done++;else failed.push(files[i].name+(res.err?' ('+res.err+')':''))}
 $('bar').style.width='100%';$('go').disabled=false;
 if(!failed.length){msg.className='ok';msg.textContent='Thank you, '+name+'! All '+done+' photo'+(done>1?'s were':' was')+' uploaded.';$('files').value='';$('count').textContent='No photos selected yet'}
 else{msg.className='bad';msg.textContent=done+' uploaded, '+failed.length+' did not work: '+failed.join(', ')+'. Please check your connection and try those again.'}
};
</script></body></html>`, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' } });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'GET' && (url.pathname === '/' || url.pathname === '')) return page(env);
    if (request.method === 'POST' && url.pathname === '/upload') return upload(request, env);
    return new Response('Not found', { status: 404 });
  },
};

export { dropboxContentHash, imageDimensions };
