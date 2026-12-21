#!/bin/zsh
# Run the exported website locally without the Flowstage editor.
cd "${0:A:h}/app" || exit 1
exec /usr/bin/python3 - "$@" <<'PY'
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.request import urlopen
from pathlib import Path
import subprocess, sys

class PreviewHandler(SimpleHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    def end_headers(self):
        self.send_header('Cache-Control', 'no-cache')
        super().end_headers()

    def log_message(self, *args):
        pass

class PreviewServer(ThreadingHTTPServer):
    request_queue_size = 128

address = ('127.0.0.1', 4173)
url = 'http://%s:%d/' % address
if not Path('workspace/index.html').is_file():
    sys.exit('Missing demo export. Run node website/build.mjs from the repo root first.')
try:
    server = PreviewServer(address, PreviewHandler)
except OSError:
    if urlopen(url+'index.html',timeout=2).read() != Path('index.html').read_bytes():
        sys.exit('Port 4173 is occupied by a different site.')
    server = None
print(url, flush=True)
if '--no-open' not in sys.argv:
    subprocess.run(['open',url])
if server:
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        server.server_close()
PY
