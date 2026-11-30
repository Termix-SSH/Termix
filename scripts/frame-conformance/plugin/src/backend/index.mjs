// Routes the conformance page uses: a file to save, a page to nest and a
// ping to fetch.
const CHUNK = Buffer.alloc(64 * 1024, 120);

export async function activate(ctx) {
  const router = ctx.http.router();
  router.get("/ping", (_req, res) => {
    res.json({ pong: true });
  });
  router.get("/file", (req, res) => {
    const size = Math.min(Number(req.query.size) || 1024, 512 * 1024 * 1024);
    res.setHeader("Content-Type", "application/octet-stream");
    res.setHeader(
      "Content-Disposition",
      'attachment; filename="conformance.bin"',
    );
    res.setHeader("Content-Length", String(size));
    let left = size;
    const pump = () => {
      while (left > 0) {
        const part = left >= CHUNK.length ? CHUNK : CHUNK.subarray(0, left);
        left -= part.length;
        if (!res.write(part)) {
          res.once("drain", pump);
          return;
        }
      }
      res.end();
    };
    pump();
  });
  router.get("/page", (_req, res) => {
    res.type("html").send('<p id="nested">nested ok</p>');
  });
}
