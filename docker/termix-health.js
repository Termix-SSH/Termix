#!/usr/local/bin/node --disable-sigusr1
// Exits 0 when the backend answers /health. The image and compose
// healthchecks run it, since the image has no curl or wget.
setTimeout(() => process.exit(1), 8000).unref();
fetch("http://127.0.0.1:30001/health").then(
  (response) => process.exit(response.ok ? 0 : 1),
  () => process.exit(1),
);
