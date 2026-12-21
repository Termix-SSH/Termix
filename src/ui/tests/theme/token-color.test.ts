import { afterEach, expect, it } from "vitest";
import { tokenColor } from "@/theme/token-color";
import { TOKENS_BY_NAME } from "@/theme/tokens";

afterEach(() => document.documentElement.style.removeProperty("--tmx-accent"));

it("reads the current theme each time the color is used", () => {
  expect(tokenColor("accent")).toBe(TOKENS_BY_NAME.get("accent")?.dark);
  document.documentElement.style.setProperty("--tmx-accent", "red");
  expect(tokenColor("accent")).toBe("red");
  document.documentElement.style.setProperty("--tmx-accent", "blue");
  expect(tokenColor("accent")).toBe("blue");
});
