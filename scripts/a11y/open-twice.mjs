/**
 * Opens a page of the throwaway app. On CI its preview server now and then
 * never finishes one of the first files, so a blank page gets a second try.
 */
export async function openTwice(page, url, selector, timeout = 30_000) {
  const waiting = new Set();
  const started = (request) => waiting.add(request.url());
  const ended = (request) => waiting.delete(request.url());
  page.on("request", started);
  page.on("requestfinished", ended);
  const open = async () => {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout });
    await page.waitForSelector(selector, { timeout });
  };
  try {
    await open().catch(async () => {
      console.error(
        `blank  ${url}, waiting for ${[...waiting].join(" ") || "nothing"}`,
      );
      waiting.clear();
      await open();
    });
  } finally {
    page.off("request", started);
    page.off("requestfinished", ended);
  }
}
