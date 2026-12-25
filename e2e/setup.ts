import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright/test";
import {
  admin,
  baseUrl,
  givenUrl,
  normal,
  OWN_PORT,
  viewer,
} from "./lib/env.ts";
import { ownServer } from "./lib/own-server.ts";
import { signIn, stateFile } from "./lib/session.ts";
import { cleanup, seed } from "./lib/seed.ts";
import { cleanHost } from "./lib/target.ts";

export default async function setup() {
  let stop: (() => Promise<void>) | undefined;
  if (!givenUrl) {
    ({ stop } = await ownServer(OWN_PORT));
  }
  try {
    await cleanHost();
    await seed();
    const browser = await chromium.launch();
    for (const account of [admin, normal, viewer]) {
      const page = await browser.newPage({ baseURL: baseUrl });
      await signIn(page, account);
      const file = stateFile(account.username);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      await page.context().storageState({ path: file });
      await page.context().close();
    }
    await browser.close();
  } catch (error) {
    await stop?.();
    throw error;
  }
  return async () => {
    try {
      await cleanHost();
      if (!process.env.TERMIX_E2E_KEEP) await cleanup();
    } finally {
      await stop?.();
    }
  };
}
