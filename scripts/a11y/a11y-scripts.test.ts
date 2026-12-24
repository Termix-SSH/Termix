import { Linter } from "eslint";
import tseslint from "typescript-eslint";
import { describe, expect, it } from "vitest";
import names from "./eslint-names.mjs";
import { explain } from "./findings.mjs";

const node = { target: "#a", html: '<b id="_r_1_">x</b>', why: "because" };
const finding = (id: string, impact: string) => ({
  id,
  impact,
  help: id,
  nodes: [node],
});
const view = (extra: object) => ({
  screen: "hosts",
  look: "dark",
  size: "390x844",
  findings: [],
  ...extra,
});

describe("explain", () => {
  it("fails on serious findings and on screens that did not open", () => {
    const { bad, lines } = explain(
      [
        view({ findings: [finding("name", "serious")] }),
        view({ findings: [finding("name", "serious")], look: "light" }),
        view({ findings: [finding("region", "moderate")] }),
        view({ failed: "timeout" }),
      ],
      [],
    );
    // The same element in two looks is one problem.
    expect(bad).toBe(2);
    expect(lines.join("\n")).toContain("in 2: hosts dark");
    expect(lines.join("\n")).toContain("note  moderate region");
  });

  it("skips what an exception explains, only on its screen", () => {
    const results = [view({ findings: [finding("name", "serious")] })];
    const rule = { rule: "name", match: "<b", reason: "r" };
    expect(explain(results, [{ ...rule, screen: "*" }]).bad).toBe(0);
    expect(explain(results, [{ ...rule, screen: "files" }]).bad).toBe(1);
  });
});

describe("a11y/control-name", () => {
  const faults = (jsx: string) =>
    new Linter()
      .verify(`const x = ${jsx};`, {
        languageOptions: {
          parser: tseslint.parser as never,
          parserOptions: { ecmaFeatures: { jsx: true } },
        },
        plugins: { a11y: names as never },
        rules: { "a11y/control-name": "error" },
      })
      .map((m) => m.messageId);

  it("wants a name on fields and icon buttons", () => {
    expect(faults("<Input placeholder='Name' />")).toEqual(["field"]);
    expect(faults("<button><XIcon /></button>")).toEqual(["button"]);
  });

  it("takes a label, a row around it, or text", () => {
    expect(faults("<Input aria-label='Name' />")).toEqual([]);
    expect(faults("<FormRow label='a'><Input /></FormRow>")).toEqual([]);
    expect(faults("<input type='hidden' />")).toEqual([]);
    expect(faults("<button><XIcon /> Close</button>")).toEqual([]);
  });
});
