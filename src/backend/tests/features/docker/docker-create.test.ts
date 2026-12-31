import { describe, expect, it } from "vitest";
import {
  composeText,
  containerArgs,
  emptySpec,
  envFileText,
  parseEnvText,
  parseSpec,
  runCommandText,
  specProblem,
  specWarnings,
  splitCommand,
  type ContainerSpec,
} from "../../../../types/docker-create.js";

const spec = (over: Partial<ContainerSpec>): ContainerSpec => ({
  ...emptySpec(),
  image: "nginx:alpine",
  ...over,
});

const FULL = spec({
  name: "web",
  ports: [
    { host: "8080", container: "80", protocol: "tcp" },
    { ip: "::1", host: "5353", container: "53", protocol: "udp" },
    { host: "", container: "443", protocol: "tcp" },
  ],
  mounts: [
    { source: "/srv/www", target: "/usr/share/nginx/html", readOnly: true },
    { source: "data", target: "/data" },
    { source: "", target: "/cache" },
  ],
  env: [{ key: "PASSWORD", value: "p@ss $word 'x'" }],
  network: "web-net",
  command: "nginx -g 'daemon off;'",
  user: "1000:1000",
  memory: "256m",
  cpus: "0.5",
  labels: [{ key: "a.b", value: "c d" }],
  privileged: true,
});

describe("the new container form", () => {
  it("reads a request body and drops what it does not know", () => {
    const parsed = parseSpec({
      image: " nginx ",
      restart: "sometimes",
      ports: [{ host: "80", container: "80" }, {}, "x"],
      env: [{ key: "A", value: " b " }],
      extra: 1,
    });
    expect(parsed.image).toBe("nginx");
    expect(parsed.restart).toBe("no");
    expect(parsed.ports).toEqual([
      { host: "80", container: "80", protocol: "tcp" },
    ]);
    expect(parsed.env).toEqual([{ key: "A", value: " b " }]);
    expect(parsed).not.toHaveProperty("extra");
  });

  it("splits a command the way a shell quotes it", () => {
    expect(splitCommand(`sh -c "echo \\"hi\\"" 'a b' c\\ d ''`)).toEqual([
      "sh",
      "-c",
      'echo "hi"',
      "a b",
      "c d",
      "",
    ]);
    expect(splitCommand("echo 'open")).toBeNull();
  });

  it("accepts a full form", () => {
    expect(specProblem(FULL)).toBeNull();
  });

  it.each([
    [{ name: "-bad" }, "name"],
    [{ image: "-rm" }, "image"],
    [{ image: "" }, "image"],
    [{ ports: [{ host: "0", container: "80", protocol: "tcp" }] }, "port"],
    [{ ports: [{ host: "1", container: "70000", protocol: "tcp" }] }, "port"],
    [{ mounts: [{ source: "/a:b", target: "/b" }] }, "mountSource"],
    [{ mounts: [{ source: "x", target: "relative" }] }, "mountTarget"],
    [{ env: [{ key: "1BAD", value: "" }] }, "envKey"],
    [{ env: [{ key: "A", value: "one\ntwo" }] }, "envValue"],
    [{ labels: [{ key: "-x", value: "" }] }, "labelKey"],
    [{ network: "a b" }, "network"],
    [{ command: "echo 'x" }, "command"],
    [{ user: "root;id" }, "user"],
    [{ memory: "lots" }, "memory"],
    [{ cpus: "0" }, "cpus"],
  ])("refuses %j", (over, field) => {
    expect(specProblem(spec(over as Partial<ContainerSpec>))?.field).toBe(
      field,
    );
  });

  it("builds the arguments, with env values only in the env file", () => {
    const args = containerArgs(FULL, "/tmp/env");
    expect(args).toContain("--env-file");
    expect(args.join(" ")).not.toContain("p@ss");
    expect(args).toContain("[::1]:5353:53/udp");
    expect(args).toContain("443");
    expect(args).toContain("/srv/www:/usr/share/nginx/html:ro");
    expect(args).toContain("/cache");
    expect(args.slice(-4)).toEqual([
      "nginx:alpine",
      "nginx",
      "-g",
      "daemon off;",
    ]);
    expect(envFileText(FULL)).toBe("PASSWORD=p@ss $word 'x'\n");
  });

  it("shows the command a person would type", () => {
    const text = runCommandText(FULL, "podman", false);
    expect(text.startsWith("podman create \\\n  --name web")).toBe(true);
    expect(text).toContain("--privileged \\\n");
    expect(text).toContain("nginx:alpine nginx -g 'daemon off;'");
    expect(runCommandText(spec({}))).toContain("docker run -d \\\n");
  });

  it("writes the same container as compose", () => {
    const yaml = composeText(FULL);
    expect(yaml).toContain('  web:\n    image: "nginx:alpine"');
    expect(yaml).toContain('"PASSWORD": "p@ss $$word \'x\'"');
    expect(yaml).toContain('    networks:\n      - "web-net"');
    expect(yaml).toContain('volumes:\n  "data":\n    name: "data"');
    expect(yaml).toContain('networks:\n  "web-net":\n    external: true');
    expect(yaml).toContain("    privileged: true");

    const host = composeText(spec({ network: "host" }));
    expect(host).toContain("  nginx:\n");
    expect(host).toContain('network_mode: "host"');
    expect(host).not.toContain("external");
  });

  it("warns about settings that give away the host", () => {
    expect(specWarnings(spec({}))).toEqual([]);
    expect(
      specWarnings(
        spec({
          privileged: true,
          network: "host",
          mounts: [
            { source: "/var/run/docker.sock", target: "/var/run/docker.sock" },
            { source: "/", target: "/host" },
          ],
        }),
      ),
    ).toEqual(["privileged", "hostNetwork", "socket", "hostRoot"]);
  });

  it("reads a pasted .env file", () => {
    expect(
      parseEnvText(
        [
          "# comment",
          "export A=1",
          'B="two # not a comment" # trailing',
          "C='it\\n'",
          "D=plain # comment",
          "E=a#b",
          "",
          "broken",
        ].join("\n"),
      ),
    ).toEqual([
      { key: "A", value: "1" },
      { key: "B", value: "two # not a comment" },
      { key: "C", value: "it\\n" },
      { key: "D", value: "plain" },
      { key: "E", value: "a#b" },
    ]);
  });
});
