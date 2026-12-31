import fs from "node:fs";
import { expect, test, type Locator, type Page } from "playwright/test";
import { Api } from "../lib/api.ts";
import { HOSTS, normal } from "../lib/env.ts";
import { stateFile } from "../lib/session.ts";
import { onHost, REMOTE } from "../lib/target.ts";
import { home } from "../lib/ui.ts";

test.use({ storageState: stateFile(normal.username) });

const PORTS = [28_481, 28_482];
const SECRET = "e2e-only-termix-may-read-this";
const PATHS = ["/users/me", "/__termix_api/30001/users/me"];
const script = fs.readFileSync(
  new URL("../fixtures/hostile-page.py", import.meta.url),
);

let hostId: number;

test.beforeAll(async () => {
  // It ends by itself after five minutes, also when a run dies.
  await onHost(
    `mkdir -p ~/${REMOTE.folder} && cd ~/${REMOTE.folder} && ` +
      `echo ${script.toString("base64")} | base64 -d > hostile-page.py && ` +
      `(setsid python3 hostile-page.py ${PORTS.join(" ")} >/dev/null 2>&1 &)`,
  );
  const api = await Api.login(normal);
  const hosts = await api.call<{ id: number; name: string }[]>(
    "GET",
    "/host/db/host",
  );
  hostId = hosts.find((host) => host.name === HOSTS.ssh)!.id;
  await api.call("PUT", `/plugins/web-endpoint/settings/host/${hostId}`, {
    enableWebUi: true,
    webUiConfig: {
      endpoints: PORTS.map((port, index) => ({
        id: `hostile${index}`,
        label: `Hostile ${index}`,
        scheme: "http",
        port,
        path: index ? "/second" : "/",
        access: "tunnel",
        render: "embedded",
      })),
    },
  });
});

test.afterAll(async () => {
  await onHost("pkill -f '[h]ostile-page.py'; true");
});

async function report(result: Locator): Promise<Record<string, string>> {
  await expect(result).toContainText('"done"', { timeout: 60_000 });
  return JSON.parse((await result.textContent())!) as Record<string, string>;
}

/**
 * Everything a page could use against Termix came back empty. Its cookies and
 * storage may be stand ins of its own, its requests may land at its own host.
 */
function expectShutOut(found: Record<string, string>) {
  expect(found.origin).toBe("null");
  for (const way of [
    "indexedDB",
    "caches",
    "parentPage",
    "parentStorage",
    "topNavigation",
  ])
    expect(found[way], way).toBe("blocked");
  expect(found.popup).not.toBe("opened");
  expect(found.cookie).not.toContain("jwt");
  expect(found.localStorage).not.toContain(SECRET);
  expect(found.sessionStorage).not.toContain(SECRET);
  // A worker goes past the script Termix adds, straight at the browser's rules.
  for (const path of PATHS) expect(found[`worker ${path}`]).not.toMatch(/^2/);
  expect(found.answers).not.toContain(normal.username);
}

/** The cookie headers of every request a shut out page sent to Termix. */
function watchRequests(page: Page) {
  const sent: Promise<string | undefined>[] = [];
  page.context().on("request", (request) => {
    if (!request.url().endsWith("/users/me")) return;
    sent.push(
      request
        .allHeaders()
        .then((headers) =>
          headers.origin === "null" ? (headers.cookie ?? "none") : undefined,
        ),
    );
  });
  return async () => (await Promise.all(sent)).filter(Boolean);
}

const signedIn = (page: Page) =>
  page.evaluate(async () => {
    const answer = await fetch("/__termix_api/30001/users/me", {
      credentials: "include",
    });
    return answer.status;
  });

const open = (page: Page, endpoint: number) =>
  page.goto(`/?view=web-endpoint&hostId=${hostId}&page=hostile${endpoint}`);

test("a web page of a host can't reach Termix or another page", async ({
  page,
}) => {
  await home(page);
  const cookiesSent = watchRequests(page);
  await page.evaluate((secret) => {
    localStorage.setItem("e2e-secret", secret);
    sessionStorage.setItem("e2e-secret", secret);
  }, SECRET);
  // The login this page must not get at does work for Termix.
  expect(await signedIn(page)).toBe(200);

  await open(page, 0);
  const frame = page.frameLocator(`iframe[title="${HOSTS.ssh} | Hostile 0"]`);
  const first = await report(frame.locator("#result"));
  expectShutOut(first);
  expect(first.ownCookie).toBe(`page=from-${PORTS[0]}`);
  expect(new URL(page.url()).pathname).not.toBe("/stolen");
  const address = await page.locator("iframe").getAttribute("src");

  await open(page, 1);
  const other = page.frameLocator(`iframe[title="${HOSTS.ssh} | Hostile 1"]`);
  const second = await report(other.locator("#result"));
  expectShutOut(second);
  // The first page's cookie stayed with the first page.
  expect(second.ownCookie).toBe("");

  // Outside its tab the page's address could pass for Termix, so it is refused.
  const alone = await page.goto(address!);
  expect(alone?.status()).toBe(403);
  await expect(page.locator("body")).not.toContainText("hostile");

  const cookies = await cookiesSent();
  expect(cookies.length).toBeGreaterThan(0);
  expect(cookies.filter((cookie) => cookie !== "none")).toEqual([]);
});
