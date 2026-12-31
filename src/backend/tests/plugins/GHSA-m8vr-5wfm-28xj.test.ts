/**
 * The theme CSS check cuts strings, comments, addresses and escapes where the
 * browser cuts them, so no rule is left out of it.
 */

import { describe, expect, it } from "vitest";
import { validateThemeCss } from "../../plugins/manifest.js";

describe("GHSA-m8vr-5wfm-28xj", () => {
  it.each([
    [
      "comment marks in strings",
      `.nord{--a:"/*"} body{color:red} .nord{--b:"*/"}`,
    ],
    [
      "comment marks in an address",
      ".nord{--a:url(x/*)} body{color:red} .nord{--b:url(*/x)}",
    ],
    [
      "a string that ends with its line",
      `.nord{--a:"\n} body{color:red} .nord{--b:"\n}`,
    ],
    [
      "an escaped quote outside a string",
      `.nord{--a:\\"} body{color:red} .nord{--b:\\"}`,
    ],
    [
      "an address behind comment marks in strings",
      `.nord{--a:"/*";background:url(https://example.com/a.png);--b:"*/"}`,
    ],
    [
      "an address with an escaped name",
      ".nord{background:u\\72l(https://example.com/a.png)}",
    ],
    ["an open comment", ".nord{color:red} /* .nord{color:red}"],
  ])("refuses %s", (_label, css) => {
    expect(validateThemeCss(css, "nord")).not.toEqual([]);
  });

  it("still takes strings, comments and escapes a theme may use", () => {
    const css = `
      /* Nord's "own" { colors } */
      .nord .icon::before { content: "}/*;"; font-family: 'A "B"', serif; }
      .nord .sm\\:p-1, .nord [title="a,b{"] { color: red; }
      .nord .logo { background: url(img/a\\).png); }
      .nord .long { content: "two \\
lines"; }
    `;
    expect(validateThemeCss(css, "nord")).toEqual([]);
  });
});
