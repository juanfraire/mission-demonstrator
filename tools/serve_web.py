"""Serve web/ on the local network with caching off, so a reload always runs the latest files.

    python3 tools/serve_web.py [port]     default 8046; open http://<computer-ip>:<port> on a phone
"""
import functools
import http.server
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parents[1] / "web"


class NoCache(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8046
    handler = functools.partial(NoCache, directory=str(ROOT))
    print(f"Serving {ROOT} on http://0.0.0.0:{port} (no cache)")
    http.server.ThreadingHTTPServer.request_queue_size = 128   # a page load opens many connections at once
    http.server.ThreadingHTTPServer(("0.0.0.0", port), handler).serve_forever()
