from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import threading
import webbrowser

PORT = 5500

handler = partial(
    SimpleHTTPRequestHandler,
    directory=str(Path(__file__).resolve().parent),
)

with ThreadingHTTPServer(("", PORT), handler) as server:
    url = f"http://localhost:{PORT}/"
    threading.Timer(0.5, webbrowser.open, args=(url,)).start()
    print(f"Serving this project at {url}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nServer stopped.")
