import { describe, expect, it } from "vitest";
import {
  GitInputError,
  isSafePath,
  parseBranch,
  parseComposePath,
  parseRepoUrl,
} from "../../../features/docker/git/urls.js";

describe("parseRepoUrl", () => {
  it.each([
    ["https://github.com/a/b.git", "https", "github.com"],
    ["HTTPS://GitHub.com/a/b", "https", "github.com"],
    ["https://git.lan:3000/a/b.git", "https", "git.lan"],
    ["ssh://git@example.com:2222/a/b.git", "ssh", "example.com"],
    ["git@github.com:a/b.git", "ssh", "github.com"],
    ["https://[fd00::1]/a/b", "https", "fd00::1"],
  ])("accepts %s", (url, protocol, hostname) => {
    expect(parseRepoUrl(url)).toMatchObject({ protocol, hostname });
  });

  it.each([
    "ext::sh -c 'touch /tmp/x'",
    "ext::true",
    "fd::17/foo",
    "file:///etc",
    "file://localhost/srv/repo",
    "/srv/repo",
    "../repo",
    "git://example.com/a/b",
    "http://example.com/a/b",
    "-oProxyCommand=touch /tmp/x",
    "--upload-pack=touch /tmp/x",
    "ssh://-oProxyCommand=x/a",
    "ssh://-oProxyCommand=x@host/a",
    "git@-oProxyCommand=x:a",
    "-u@host:a",
    "git@host:-a",
    "https://user:token@github.com/a/b",
    "https://user@github.com/a/b",
    "ssh://git:pw@host/a",
    "https://host/a?x=1",
    "https://ho=st/a",
    "https://github.com\\@evil.example/a",
    "https://github.com/a b",
    "https://github.com/a\nb",
    "https://github.com",
    "",
    "x".repeat(3000),
  ])("refuses %j", (url) => {
    expect(() => parseRepoUrl(url)).toThrow(GitInputError);
  });

  it("refuses non strings", () => {
    expect(() => parseRepoUrl(["https://x/y"])).toThrow(GitInputError);
  });
});

describe("parseBranch", () => {
  it("takes empty as the default branch", () => {
    expect(parseBranch("")).toBeNull();
    expect(parseBranch(undefined)).toBeNull();
  });

  it.each(["main", "release/1.2", "feat+x", "v2.0"])("accepts %s", (branch) => {
    expect(parseBranch(branch)).toBe(branch);
  });

  it.each([
    "--upload-pack=x",
    "-b",
    "a..b",
    "a//b",
    "/a",
    "a/",
    ".hidden",
    "a.lock",
    "a b",
    "a:b",
    "a~1",
    "x".repeat(251),
  ])("refuses %j", (branch) => {
    expect(() => parseBranch(branch)).toThrow(GitInputError);
  });
});

describe("parseComposePath", () => {
  it("takes empty as find it", () => {
    expect(parseComposePath(" ")).toBeNull();
  });

  it("drops a leading ./", () => {
    expect(parseComposePath("./deploy/compose.yaml")).toBe(
      "deploy/compose.yaml",
    );
  });

  it.each([
    "../compose.yaml",
    "a/../../compose.yaml",
    "/etc/compose.yaml",
    "-f.yaml",
    "a/-x/compose.yaml",
    ".git/config.yaml",
    "a/.GIT/x.yml",
    "compose.sh",
    "a//compose.yaml",
    "$(x).yaml",
    "a'b.yml",
  ])("refuses %j", (path) => {
    expect(() => parseComposePath(path)).toThrow(GitInputError);
  });

  it("checks repository paths", () => {
    expect(isSafePath("a/b/c.txt")).toBe(true);
    for (const bad of ["../a", "a/../b", "/a", "a/.git/b", "a\\b", "a\u0000"]) {
      expect(isSafePath(bad)).toBe(false);
    }
  });
});
