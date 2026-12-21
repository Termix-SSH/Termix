import { describe, expect, it } from "vitest";
import {
  classifyRuntimeError,
  composeArgsFor,
  containerCommand,
  countContainers,
  diffContainerStates,
  dockerArgs,
  getRuntimeLabel,
  HostScriptError,
  isContainerId,
  normalizeContainerRuntime,
  parseComposeProjects,
  parseContainerList,
  parseContainerStates,
  parseContainerStats,
  parseJsonLines,
  parseRuntimeVersion,
  parseServices,
  parseStackStatus,
  stackStateFromServices,
  STACK_ACTIONS,
  type StackService,
} from "../src/host-scripts/index.js";

describe("docker command builders", () => {
  it("picks the runtime and its label", () => {
    expect(normalizeContainerRuntime("podman")).toBe("podman");
    expect(normalizeContainerRuntime("lxc")).toBe("docker");
    expect(getRuntimeLabel("podman")).toBe("Podman");
    expect(getRuntimeLabel("docker")).toBe("Docker");
  });

  it("adds the extra PATH only on POSIX hosts", () => {
    expect(containerCommand("podman", "ps")).toMatch(
      /^PATH=".*homebrew.*:\$PATH" podman ps$/,
    );
    expect(containerCommand(undefined, "ps", true)).toBe("docker ps");
  });

  it("checks container ids before they reach a command line", () => {
    expect(isContainerId("web_1.app-2")).toBe(true);
    expect(isContainerId("-rf")).toBe(false);
    expect(isContainerId("a; rm -rf /")).toBe(false);
    expect(isContainerId("a".repeat(257))).toBe(false);
    expect(isContainerId(42)).toBe(false);
    expect(() => dockerArgs.inspect("$(id)")).toThrow(HostScriptError);
  });

  it("builds each container command", () => {
    expect(dockerArgs.version()).toBe("--version");
    expect(dockerArgs.ping()).toBe("ps");
    expect(dockerArgs.list(true)).toMatch(/^ps -a --format '\{"id"/);
    expect(dockerArgs.list(false, true)).toMatch(/^ps --format "\{\\"id/);
    expect(dockerArgs.inspect("web")).toBe("inspect web");
    expect(dockerArgs.stats("web")).toMatch(
      /^stats web --no-stream --format '/,
    );
    expect(dockerArgs.stats("web", true)).toMatch(/--format "\{\\"cpu/);
    expect(dockerArgs.action("pause", "web")).toBe("pause web");
    expect(() => dockerArgs.action("kill" as never, "web")).toThrow(
      "Unknown action",
    );
    expect(dockerArgs.remove("web", true)).toBe("rm -f web");
    expect(dockerArgs.remove("web", false)).toBe("rm web");
    expect(dockerArgs.states()).toMatch(/^ps -a --format '\{"name"/);
    expect(dockerArgs.composeProjects()).toBe("compose ls -a --format json");
  });

  it("builds log commands and drops unsafe times", () => {
    expect(dockerArgs.logs("web")).toBe("logs web 2>&1");
    expect(
      dockerArgs.logs("web", {
        tail: 50.7,
        timestamps: true,
        since: "2026-12-01T10:00:00Z",
        until: "2026-12-02T10:00:00Z",
      }),
    ).toBe(
      "logs web --tail 50 --timestamps --since 2026-12-01T10:00:00Z --until 2026-12-02T10:00:00Z 2>&1",
    );
    expect(
      dockerArgs.logs("web", { tail: -1, since: "$(id)", until: "now;ls" }),
    ).toBe("logs web 2>&1");
  });
});

describe("docker output parsers", () => {
  it("reads the runtime version", () => {
    expect(parseRuntimeVersion("Docker version 27.3.1, build ce12230")).toBe(
      "27.3.1",
    );
    expect(parseRuntimeVersion("podman version 5.2.0")).toBe("5.2.0");
    expect(parseRuntimeVersion("nothing")).toBe("unknown");
  });

  it("sorts runtime errors into reasons", () => {
    expect(classifyRuntimeError("bash: docker: command not found")).toBe(
      "NOT_INSTALLED",
    );
    expect(classifyRuntimeError("sh: 1: not found: podman")).toBe(
      "NOT_INSTALLED",
    );
    expect(
      classifyRuntimeError(
        "Cannot connect to the Docker daemon at unix:///var/run/docker.sock",
      ),
    ).toBe("DAEMON_NOT_RUNNING");
    expect(classifyRuntimeError("Got Permission denied while trying")).toBe(
      "PERMISSION_DENIED",
    );
    expect(classifyRuntimeError("something else")).toBe("DOCKER_ERROR");
  });

  it("parses the container list and skips noise", () => {
    const rows = parseContainerList(
      '{"id":"a1","name":"web"}\nWARNING: noise\n\n{"id":"b2","name":"db"}\n',
    );
    expect(rows.map((row) => row.name)).toEqual(["web", "db"]);
  });

  it("parses one stats line", () => {
    expect(
      parseContainerStats(
        '{"cpu":"1.5%","memory":"10MiB / 1GiB","memoryPercent":"1%","netIO":"1kB / 2kB","blockIO":"","pids":"4"}\n',
      ),
    ).toEqual({
      cpu: "1.5%",
      memoryUsed: "10MiB",
      memoryLimit: "1GiB",
      memoryPercent: "1%",
      netInput: "1kB",
      netOutput: "2kB",
      blockRead: "0B",
      blockWrite: "0B",
      pids: "4",
    });
    expect(() => parseContainerStats("not json")).toThrow();
  });

  it("turns state snapshots into events", () => {
    const before = parseContainerStates(
      [
        '{"name":"web","state":"running","status":"Up 2 hours (healthy)"}',
        '{"name":"db","state":"exited","status":"Exited (0)"}',
        '{"name":"cache","state":"running","status":"Up"}',
        '{"name":"job","state":"running","status":"Up"}',
        '{"state":"running"}',
        "{broken",
      ].join("\n"),
    );
    expect(before.size).toBe(4);
    const after = parseContainerStates(
      [
        '{"name":"web","state":"running","status":"Up 2 hours (unhealthy)"}',
        '{"name":"db","state":"RUNNING","status":"Up"}',
        '{"name":"cache","state":"exited","status":"Exited (1)"}',
        '{"name":"job","state":"restarting","status":"Restarting"}',
        '{"name":"new","state":"running","status":"Up"}',
      ].join("\n"),
    );
    expect(diffContainerStates(before, after)).toEqual([
      { container: "web", event: "unhealthy" },
      { container: "db", event: "started" },
      { container: "cache", event: "exited" },
      { container: "job", event: "restarting" },
    ]);
  });

  it("counts containers", () => {
    expect(
      countContainers(
        [
          '{"name":"a","state":"running","status":"Up (unhealthy)"}',
          '{"name":"b","state":"exited","status":"Exited"}',
          '{"name":"c","state":"running","status":"Up"}',
        ].join("\n"),
      ),
    ).toEqual({ running: 2, stopped: 1, unhealthy: 1, total: 3 });
  });
});

describe("compose stacks", () => {
  it("reads json lines or one array", () => {
    expect(parseJsonLines("  ")).toEqual([]);
    expect(parseJsonLines('[{"a":1}]')).toEqual([{ a: 1 }]);
    expect(parseJsonLines("[broken")).toEqual([]);
    expect(parseJsonLines('{"a":1}\nbad\n{"b":2}')).toEqual([
      { a: 1 },
      { b: 2 },
    ]);
  });

  it("parses services with unique published ports", () => {
    const [web, worker] = parseServices(
      [
        JSON.stringify({
          Service: "web",
          Name: "app-web-1",
          ID: "abc",
          Image: "nginx",
          State: "running",
          Status: "Up",
          Health: "healthy",
          Publishers: [
            { PublishedPort: 8080, TargetPort: 80 },
            { PublishedPort: 8080, TargetPort: 80 },
            { PublishedPort: 0, TargetPort: 443 },
          ],
        }),
        JSON.stringify({ Service: "worker", Name: 5 }),
      ].join("\n"),
    );
    expect(web).toEqual({
      service: "web",
      name: "app-web-1",
      id: "abc",
      image: "nginx",
      state: "running",
      status: "Up",
      health: "healthy",
      ports: "8080:80",
    });
    expect(worker.name).toBe("");
    expect(worker.ports).toBe("");
  });

  it("turns compose ls status into a state", () => {
    expect(parseStackStatus("running(2)")).toEqual({
      state: "running",
      running: 2,
      total: 2,
    });
    expect(parseStackStatus("running(1), exited(1)").state).toBe("partial");
    expect(parseStackStatus("paused(2)").state).toBe("paused");
    expect(parseStackStatus("exited(3), junk").state).toBe("stopped");
    expect(parseStackStatus("").state).toBe("not-deployed");
  });

  it("works out a stack state from its services", () => {
    const svc = (state: string) => ({ state }) as StackService;
    expect(stackStateFromServices([svc("running"), svc("exited")])).toEqual({
      state: "partial",
      running: 1,
      total: 2,
    });
    expect(stackStateFromServices([]).state).toBe("not-deployed");
  });

  it("lists compose projects with safe names only, sorted", () => {
    expect(
      parseComposeProjects(
        JSON.stringify([
          {
            Name: "web",
            Status: "running(1)",
            ConfigFiles: "/opt/web/compose.yaml,/opt/web/override.yaml",
          },
          { Name: "Bad Name", Status: "running(1)" },
          { Name: "api", Status: "exited(1)", ConfigFiles: "" },
        ]),
      ),
    ).toEqual([
      {
        name: "api",
        managed: false,
        state: "stopped",
        running: 0,
        total: 1,
        composeFile: null,
      },
      {
        name: "web",
        managed: false,
        state: "running",
        running: 1,
        total: 1,
        composeFile: "/opt/web/compose.yaml",
      },
    ]);
  });

  it("maps every stack action to compose commands", () => {
    const all = Object.fromEntries(
      STACK_ACTIONS.map((action) => [
        action,
        composeArgsFor(action, undefined, {}),
      ]),
    );
    expect(all).toEqual({
      deploy: ["up -d --remove-orphans"],
      redeploy: ["pull", "up -d --remove-orphans"],
      pull: ["pull"],
      start: ["start"],
      stop: ["stop"],
      restart: ["restart"],
      pause: ["pause"],
      unpause: ["unpause"],
      down: ["down --remove-orphans"],
      destroy: ["down --remove-orphans"],
    });
    expect(composeArgsFor("redeploy", "web", {})).toEqual([
      "pull web",
      "up -d --remove-orphans web",
    ]);
    expect(
      composeArgsFor("destroy", undefined, { removeVolumes: true }),
    ).toEqual(["down --remove-orphans -v"]);
  });
});
