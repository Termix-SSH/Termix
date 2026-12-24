import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { resolveSnippetContent } from "../../../../types/snippets/variables.js";

const HOSTILE = [
  "$(echo pwned)",
  "`echo pwned`",
  "'; echo pwned; '",
  '"; echo pwned; "',
  "a && echo pwned",
  "x | echo pwned > /dev/null",
  "\\",
  "it's $HOME !! *",
  "",
];

const host = (value: string) => ({
  name: "box",
  customFields: [{ name: "Ticket link", value }],
});

const fill = (command: string, value: string) =>
  resolveSnippetContent(command, host(value));

const run = (command: string) =>
  execFileSync("sh", ["-c", command], { encoding: "utf8", cwd: "/tmp" });

describe("{{host.field.x}}", () => {
  it("puts a plain value in as it is", () => {
    expect(fill("cd /srv/{{host.field.ticket link}}", "rack-A12")).toBe(
      "cd /srv/rack-A12",
    );
  });

  it("finds the field whatever its case", () => {
    expect(fill("echo {{host.field.TICKET LINK}}", "A12")).toBe("echo A12");
  });

  it("reads the stored JSON form", () => {
    expect(
      resolveSnippetContent("echo {{host.field.rack}}", {
        customFields: '[{"name":"rack","value":"A 1"}]',
      }),
    ).toBe("echo 'A 1'");
  });

  it("leaves a field the host does not have", () => {
    expect(fill("echo {{host.field.owner}}", "x")).toBe(
      "echo {{host.field.owner}}",
    );
    expect(resolveSnippetContent("echo {{host.field.owner}}", null)).toBe(
      "echo {{host.field.owner}}",
    );
  });

  it("keeps secrets and host variables working beside it", () => {
    expect(
      resolveSnippetContent(
        "$NAME {{host.field.rack}} {{TOKEN}}",
        { name: "box", customFields: [{ name: "rack", value: "A1" }] },
        {},
        { TOKEN: "t" },
      ),
    ).toBe("box A1 t");
  });

  it.each([
    "echo `{{host.field.ticket link}}`",
    "cat <<EOF\n{{host.field.ticket link}}\nEOF",
    "echo $(( {{host.field.ticket link}} ))",
    "echo $'{{host.field.ticket link}}'",
    "echo ${{host.field.ticket link}}",
    "echo \\{{host.field.ticket link}}",
    'echo "${x:-{{host.field.ticket link}}}"',
    'echo "$(case a in a) echo {{host.field.ticket link}};; esac)"',
  ])("stays as written where it cannot be quoted: %s", (command) => {
    expect(fill(command, "$(echo pwned)")).toBe(command);
  });
});

describe.skipIf(process.platform === "win32")(
  "{{host.field.x}} in a real shell",
  () => {
    const F = "{{host.field.ticket link}}";
    // Each command prints exactly what stands where the field is.
    const cases: [string, (value: string) => string][] = [
      [`printf %s ${F}`, (v) => v],
      [`printf %s '<${F}>'`, (v) => `<${v}>`],
      [`printf %s "<${F}>"`, (v) => `<${v}>`],
      [`printf %s "$(printf %s ${F})"`, (v) => v],
      [`printf %s "$(printf %s "${F}")"`, (v) => v],
      [`(printf %s ${F})`, (v) => v],
      [`# it's a comment\nprintf %s ${F}`, (v) => v],
      [`printf %s "a\\"b" ${F}`, (v) => `a"b${v}`],
      [`x=1; printf %s "\${x}" ${F}`, (v) => `1${v}`],
    ];

    it.each(cases)("is read as text in %j", (command, expected) => {
      for (const value of HOSTILE) {
        expect(run(fill(command, value))).toBe(expected(value));
      }
    });
  },
);
