"""One-time helper: turns your Dropbox app key + secret into a refresh token for the upload page.
Run:  python3 get_dropbox_token.py      (needs internet; uses only Python's standard library)"""
import base64, json, shutil, ssl, subprocess, sys, urllib.parse, urllib.request, urllib.error

TOKEN_URL = 'https://api.dropbox.com/oauth2/token'


def exchange(key, secret, code):
    """Ask Dropbox for the tokens. Tries Python first; if this Python does not trust the Mac's
    certificates (common with python.org installs) it falls back to the Mac's own curl."""
    data = {'code': code, 'grant_type': 'authorization_code'}
    try:
        try:
            import certifi
            ctx = ssl.create_default_context(cafile=certifi.where())
        except Exception:
            ctx = ssl.create_default_context()
        req = urllib.request.Request(TOKEN_URL, urllib.parse.urlencode(data).encode(), {
            'Authorization': 'Basic ' + base64.b64encode((key + ':' + secret).encode()).decode(),
            'Content-Type': 'application/x-www-form-urlencoded'})
        return json.loads(urllib.request.urlopen(req, timeout=60, context=ctx).read())
    except urllib.error.HTTPError as e:
        return json.loads(e.read().decode('utf-8', 'ignore') or '{}')
    except (urllib.error.URLError, ssl.SSLError):
        curl = shutil.which('curl')
        if not curl:
            raise
        print('(Python could not verify Dropbox\'s certificate, trying the Mac\'s curl instead...)')
        out = subprocess.run([curl, '-sS', '--max-time', '60', '-X', 'POST', TOKEN_URL, '-u', key + ':' + secret,
                              '-d', 'code=' + data['code'], '-d', 'grant_type=authorization_code'],
                             capture_output=True, text=True)
        if out.returncode != 0:
            sys.exit('Could not reach Dropbox: ' + (out.stderr.strip() or 'curl failed'))
        return json.loads(out.stdout or '{}')


def main():
    key = input('Dropbox App key: ').strip()
    secret = input('Dropbox App secret: ').strip()
    url = 'https://www.dropbox.com/oauth2/authorize?' + urllib.parse.urlencode({'client_id': key, 'response_type': 'code', 'token_access_type': 'offline'})
    print('\n1. Open this link in your browser, sign in, and click Allow:\n\n   ' + url + '\n')
    code = input('2. Paste the access code Dropbox shows you here: ').strip()
    res = exchange(key, secret, code)
    if 'refresh_token' not in res:
        msg = res.get('error_description') or res.get('error') or 'no refresh token came back'
        sys.exit('Dropbox said: %s\nAccess codes work once and expire after a few minutes. Run this script again to get a fresh code.' % msg)
    print('\nYour refresh token (keep it secret, paste it into Cloudflare as DROPBOX_REFRESH_TOKEN):\n\n   ' + res['refresh_token'] + '\n')


if __name__ == '__main__':
    main()
