import { describe, expect, it } from "vitest";
import { lintKind } from "@/components/editor-lint/lint-kind";
import { findProblems } from "@/components/editor-lint/problems";

describe("lintKind", () => {
  it("picks a checker by name", () => {
    expect(lintKind("compose.yaml")).toBe("yaml");
    expect(lintKind("/etc/x/values.YML")).toBe("yaml");
    expect(lintKind("package.json")).toBe("json");
    expect(lintKind("tsconfig.app.json")).toBe("jsonc");
    expect(lintKind("/home/a/.vscode/settings.json")).toBe("jsonc");
    expect(lintKind("C:\\p\\.vscode\\launch.json")).toBe("jsonc");
    expect(lintKind("a.jsonc")).toBe("jsonc");
    expect(lintKind("notes.txt")).toBeNull();
    expect(lintKind(".env")).toBeNull();
  });
});

describe("findProblems", () => {
  it("names the line of a broken JSON file", () => {
    const [first] = findProblems("json", '{\n  "a": 1\n  "b": 2\n}');
    expect(first.line).toBe(3);
    expect(first.key).toBe("json.CommaExpected");
  });

  it("allows comments and trailing commas only in JSON with comments", () => {
    const text = '{\n  // why\n  "a": 1,\n}';
    expect(findProblems("jsonc", text)).toEqual([]);
    expect(findProblems("json", text)[0].line).toBe(2);
  });

  it("takes an empty file and a byte order mark", () => {
    expect(findProblems("json", "")).toEqual([]);
    expect(findProblems("json", "\uFEFF{}")).toEqual([]);
    expect(findProblems("yaml", "")).toEqual([]);
  });

  it("names the line of a broken YAML file", () => {
    const [first] = findProblems("yaml", "a: 1\nb:\n  - c\n d: 2\n");
    expect(first.line).toBe(4);
    expect(first.text).not.toContain("\n");
  });

  it("catches a repeated key", () => {
    expect(findProblems("yaml", "a: 1\na: 2\n")[0].line).toBe(2);
  });

  it.each([
    ["several documents", "---\na: 1\n---\nb: 2\n"],
    ["custom tags", "a: !reference [x, y]\nb: !vault |\n  abc\n"],
    ["CloudFormation tags", "a: !Ref Thing\nb: !GetAtt [x, Arn]\n"],
    ["merge keys", "x: &x\n  a: 1\ny:\n  <<: *x\n  b: 2\n"],
    ["Helm templates", "{{- if .Values.on }}\nkind: Pod\n{{- end }}\n"],
    ["inline templates", "name: {{ .Release.Name }}\n"],
    ["Jinja blocks", "{% for h in hosts %}\n- {{ h }}\n{% endfor %}\n"],
    ["compose variables", 'image: "app:${TAG:-latest}"\n'],
  ])("has nothing to say about %s", (_name, text) => {
    expect(findProblems("yaml", text)).toEqual([]);
  });

  it("leaves very large files alone", () => {
    expect(findProblems("json", "{".repeat(3 * 1024 * 1024))).toEqual([]);
  });
});
