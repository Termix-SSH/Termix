import { expect, it } from "vitest";
import { setAppTitle, setPageTitle } from "@/lib/page-title";

it("puts what is open before the app name", () => {
  setAppTitle("Lab");
  expect(document.title).toBe("Lab");
  setPageTitle("Settings");
  expect(document.title).toBe("Settings | Lab");
  setAppTitle("Termix");
  expect(document.title).toBe("Settings | Termix");
  setPageTitle("");
  expect(document.title).toBe("Termix");
});
