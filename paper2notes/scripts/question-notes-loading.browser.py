"""Run the question bank with its optional requests held, then served or rejected."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import runpy
import subprocess
from threading import Event, Thread

ROOT = Path(__file__).resolve().parents[1]
MODULE = {'/notes/js/question-notes.mjs'}
MATH = {'/notes/js/math.js', '/notes/vendor/katex/katex.min.js',
        '/notes/vendor/katex/auto-render.min.js', '/notes/vendor/katex/katex.min.css'}


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def do_GET(self):
        if self.path == '/notes/question-notes/passages.json':
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.end_headers()
            self.wfile.write(self.server.index)
            return
        if self.path == '/release':
            self.send_response(204 if self.server.requested == self.server.assets else 409)
            self.server.release.set()
            self.end_headers()
            return
        if self.path in self.server.assets:
            self.server.requested.add(self.path)
            self.server.release.wait()
            if self.server.fail:
                self.send_error(503)
                return
        super().do_GET()


def main():
    env = dict(os.environ, CHROME_DEVTOOLS_AXI_SESSION=f'question-notes-loading-{os.getpid()}')

    def browser(*args):
        result = subprocess.run(['chrome-devtools-axi', *args], env=env, text=True, stdout=subprocess.PIPE, timeout=60)
        if result.returncode:
            raise AssertionError(result.stdout)
        return result.stdout

    with ThreadingHTTPServer(('127.0.0.1', 0), partial(Handler, directory=ROOT)) as server:
        publish = runpy.run_path(str(ROOT / 'scripts/publish-notes-passages.py'))['publish']
        store = json.loads((ROOT.parent / 'paper2db/metadata/pointers/notes.json').read_text())
        server.index = json.dumps(publish(store, ROOT / 'notes')).encode()
        server.assets = set()
        server.release = Event()
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            browser('open', f'http://127.0.0.1:{server.server_port}/')
            for name, assets in [('module', MODULE), ('math', MATH)]:
                for fail in (False, True):
                    server.requested = set()
                    server.assets = assets
                    server.fail = fail
                    server.release.clear()
                    mode = 'failure' if fail else 'success'
                    result = browser('eval', f'''async () => {{
                      const tests = await import('/scripts/question-notes.browser.mjs');
                      await tests.checkLoading('{name}', {str(fail).lower()});
                      return 'LOADING_PASSED';
                    }}''')
                    if 'LOADING_PASSED' not in result:
                        raise AssertionError(f'{name} {mode}: {result}')
                    print(f'{name} {mode}: filtering, selection and controls passed')
        finally:
            server.release.set()
            server.shutdown()
            browser('stop')


if __name__ == '__main__':
    main()
