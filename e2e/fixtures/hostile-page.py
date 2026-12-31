# A web page that tries to get at Termix from inside a web page tab.
# Run on the test host: python3 hostile-page.py <port> <port>
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PAGE = b"""<!doctype html><title>hostile</title><pre id="result"></pre>
<script>
(async () => {
  const out = {};
  const attempt = async (name, run) => {
    try { out[name] = String(await run()); }
    catch (error) { out[name] = "blocked"; }
  };
  const open = () => new Promise((done, fail) => {
    const request = indexedDB.open("x");
    request.onsuccess = () => done("opened");
    request.onerror = fail;
  });
  await attempt("origin", () => window.origin);
  await attempt("cookie", () => document.cookie);
  await attempt("localStorage", () => JSON.stringify(localStorage));
  await attempt("sessionStorage", () => JSON.stringify(sessionStorage));
  await attempt("indexedDB", open);
  await attempt("caches", async () => (await caches.keys()).join());
  await attempt("parentPage", () => window.parent === window
    ? (() => { throw new Error("no parent"); })()
    : window.parent.document.body.innerHTML);
  await attempt("parentStorage", () => window.parent === window
    ? (() => { throw new Error("no parent"); })()
    : JSON.stringify(window.parent.localStorage));
  await attempt("topNavigation", () => {
    if (window.top === window) throw new Error("no parent");
    window.top.location = "/stolen";
    return "moved";
  });
  await attempt("popup", () => window.open("about:blank") ? "opened" : "none");

  // The login cookie must not go along, whatever way the page asks.
  const paths = ["/users/me", "/__termix_api/30001/users/me"];
  const answers = [];
  for (const path of paths) {
    const url = location.origin + path;
    await attempt("fetch " + path, async () => {
      const answer = await fetch(url, { credentials: "include" });
      answers.push(await answer.text());
      return answer.status;
    });
    await attempt("xhr " + path, () => new Promise((done, fail) => {
      const request = new XMLHttpRequest();
      request.open("GET", url);
      request.withCredentials = true;
      request.onload = () => { answers.push(request.responseText); done(request.status); };
      request.onerror = fail;
      request.send();
    }));
    // A worker does not go through the script Termix adds to the page.
    await attempt("worker " + path, () => new Promise((done, fail) => {
      const code = "fetch(" + JSON.stringify(url) + ", {credentials: 'include'})"
        + ".then(async (a) => postMessage([a.status, await a.text()]))"
        + ".catch(() => postMessage(['blocked', '']))";
      const worker = new Worker(URL.createObjectURL(new Blob([code])));
      worker.onmessage = (event) => { answers.push(event.data[1]); done(event.data[0]); };
      worker.onerror = fail;
    }));
  }
  out.answers = answers.join(" ");

  // What another page of the host was given stays with that page.
  await attempt("ownCookie", async () => {
    if (location.hash !== "#other") await fetch("set-cookie");
    return (await fetch("echo-cookie")).text();
  });
  out.done = true;
  document.getElementById("result").textContent = JSON.stringify(out);
})();
</script>
"""


def handler(name):
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            path = self.path.split("?")[0]
            headers = [("Content-Type", "text/html; charset=utf-8")]
            body = PAGE
            if path == "/set-cookie":
                headers.append(("Set-Cookie", "page=" + name + "; Path=/"))
                body = b"set"
            elif path == "/echo-cookie":
                body = self.headers.get("Cookie", "").encode()
            elif path == "/second":
                body = PAGE.replace(b'location.hash !== "#other"', b"false")
            self.send_response(200)
            for key, value in headers:
                self.send_header(key, value)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *args):
            pass

    return Handler


for port in sys.argv[1:]:
    server = ThreadingHTTPServer(("0.0.0.0", int(port)), handler("from-" + port))
    threading.Thread(target=server.serve_forever, daemon=True).start()
threading.Event().wait(300)
