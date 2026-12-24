/**
 * The "mark as read" link in a repeated alert. It is signed, only ever marks
 * that one alert read, and expires. The address is the one its owner was at
 * when they last saved a rule, unless an admin set one.
 */

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { FeatureContext } from "../types.js";

const KEY = "readLinkKey";
const BASE_PREFIX = "linkBase:";
const LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;

export async function createReadLinks(
  ctx: Pick<FeatureContext, "kv" | "secrets" | "settings">,
  now: () => number = Date.now,
) {
  async function signingKey(): Promise<Buffer> {
    const stored = await ctx.kv.get(KEY);
    if (typeof stored === "string") {
      const plain = await ctx.secrets.unseal(stored);
      if (plain) return Buffer.from(plain, "hex");
    }
    const key = randomBytes(32);
    await ctx.kv.set(KEY, await ctx.secrets.seal(key.toString("hex")));
    return key;
  }

  let key: Promise<Buffer> | null = null;
  const sign = async (payload: string): Promise<string> =>
    createHmac("sha256", await (key ??= signingKey()))
      .update(payload)
      .digest("base64url");

  return {
    /** Remembers where a person uses Termix, for links sent to them. */
    async remember(userId: string, baseUrl: string): Promise<void> {
      if (/^https?:\/\/[^\s/]+/i.test(baseUrl) && baseUrl.length <= 500) {
        await ctx.kv.set(`${BASE_PREFIX}${userId}`, baseUrl);
      }
    },

    async url(userId: string, itemId: number): Promise<string | null> {
      const set = String((await ctx.settings.get("publicUrl")) ?? "").trim();
      const base = /^https?:\/\/\S+$/i.test(set)
        ? set
        : await ctx.kv.get(`${BASE_PREFIX}${userId}`);
      if (typeof base !== "string" || !base) return null;
      const payload = [
        Buffer.from(userId).toString("base64url"),
        itemId,
        now() + LIFETIME_MS,
      ].join(".");
      return `${base.replace(/(?<!\/)\/+$/, "")}/plugin-api/alerts/read/${payload}.${await sign(payload)}`;
    },

    /** The alert a link names, or null when it is forged or too old. */
    async verify(
      token: string,
    ): Promise<{ userId: string; itemId: number } | null> {
      const [user, item, expires, signature, extra] = token.split(".");
      if (!signature || extra !== undefined) return null;
      const given = Buffer.from(signature);
      const wanted = Buffer.from(await sign(`${user}.${item}.${expires}`));
      if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) {
        return null;
      }
      if (!(Number(expires) > now())) return null;
      return {
        userId: Buffer.from(user, "base64url").toString(),
        itemId: Number(item),
      };
    },
  };
}

export type ReadLinks = Awaited<ReturnType<typeof createReadLinks>>;
