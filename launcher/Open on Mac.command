#!/bin/bash
# Double-click to open this prototype in your browser. Keep the window open while you look; close it to stop.
# On Linux: run  sh "Open on Mac.command"  from this folder.
cd "$(dirname "$0")/files" || exit 1
PORT={{PORT}}
printf '\n  %s\n' "{{NAME}}"

if command -v node >/dev/null 2>&1; then
  exec node __fs/serve.mjs . "$PORT"
elif command -v perl >/dev/null 2>&1; then
  exec perl __fs/serve.pl . "$PORT"
elif command -v python3 >/dev/null 2>&1; then
  URL="http://localhost:$PORT/"
  printf '\n  Open in your browser:  %s\n\n  Keep this window open while you look. Close it to stop.\n\n' "$URL"
  ( sleep 1; command -v open >/dev/null && open "$URL" || xdg-open "$URL" ) >/dev/null 2>&1 &
  exec python3 - "$PORT" <<'PYTHON'
import http.server
import pathlib
import sys

class Server(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        file = pathlib.Path(self.translate_path(self.path)).relative_to(pathlib.Path.cwd())
        if 'flowstage-assets' in file.parts:
            self.send_header('X-Content-Type-Options', 'nosniff')
            if file.suffix.lower() == '.svg':
                self.send_header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'")
        super().end_headers()

http.server.ThreadingHTTPServer(('127.0.0.1', int(sys.argv[1])), Server).serve_forever()
PYTHON
else
  printf '\n  This computer has no way to serve the copy (it needs Node, Perl or Python).\n'
  printf '  Ask whoever sent it for a link instead, or install Node from https://nodejs.org\n\n'
  read -r -p '  Press Enter to close. '
fi
