import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fixture } from "./session-fixture";

function setup() {
  const f = fixture();
  const s = f.session;
  s.env.user = { ...s.env.user, commandAutocomplete: true };
  const el = document.createElement("div");
  el.innerHTML =
    '<div class="xterm-screen"><div class="xterm-rows"></div></div>';
  document.body.appendChild(el);
  s.element = el;
  s.autocomplete.history = ["git status", "git stash", "git log", "ls -la"];
  const typed = () =>
    f.socket.send.mock.calls
      .map((c) => JSON.parse(c[0] as string))
      .filter((m) => m.type === "input")
      .map((m) => m.data)
      .join("");
  return { ...f, s, el, typed };
}

function key(init: KeyboardEventInit) {
  return new KeyboardEvent("keydown", { cancelable: true, ...init });
}

beforeEach(() => {
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    cb(0);
    return 1;
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

describe("ghost suggestions", () => {
  it("shows the rest of a matching command and accepts it", () => {
    const { s, typed } = setup();
    s.tracker.command = "ls";
    s.autocomplete.scheduleSuggestion();
    expect(s.state.autosuggestion?.text).toBe(" -la");
    expect(s.state.autosuggestion?.style).toMatchObject({
      letterSpacing: "0px",
    });
    const e = key({ key: "ArrowRight" });
    expect(s.autocomplete.handleKey(e)).toBe(false);
    expect(e.defaultPrevented).toBe(true);
    expect(typed()).toBe(" -la");
    expect(s.tracker.command).toBe("ls -la");
    expect(s.state.autosuggestion).toBeNull();
  });

  it("accepts with ctrl f and needs an open socket", () => {
    const { s, socket, typed } = setup();
    s.tracker.command = "git l";
    s.autocomplete.scheduleSuggestion();
    socket.readyState = 3;
    expect(s.autocomplete.acceptSuggestion()).toBe(false);
    socket.readyState = 1;
    s.autocomplete.handleKey(key({ key: "f", ctrlKey: true }));
    expect(typed()).toBe("og");
  });

  it("hides with no match, a blank line, an open list or when off", () => {
    const { s } = setup();
    s.tracker.command = "zzz";
    s.autocomplete.scheduleSuggestion();
    expect(s.state.autosuggestion).toBeNull();
    s.tracker.command = "  ";
    s.autocomplete.scheduleSuggestion();
    expect(s.state.autosuggestion).toBeNull();
    s.tracker.command = "ls";
    s.set({
      autocomplete: {
        suggestions: ["a"],
        selected: 0,
        position: { top: 0, left: 0 },
      },
    });
    s.autocomplete.scheduleSuggestion();
    expect(s.state.autosuggestion).toBeNull();
    s.set({ autocomplete: null });
    s.env.user = { ...s.env.user, commandAutocomplete: false };
    s.autocomplete.scheduleSuggestion();
    expect(s.state.autosuggestion).toBeNull();
  });

  it("needs a terminal box to place the text", () => {
    const { s } = setup();
    s.element = null;
    s.tracker.command = "ls";
    s.autocomplete.scheduleSuggestion();
    expect(s.state.autosuggestion).toBeNull();
  });

  it("stops after an escape until the line resets", () => {
    const { s } = setup();
    s.tracker.command = "ls";
    s.autocomplete.onTyped("\x1b[A");
    s.autocomplete.scheduleSuggestion();
    expect(s.state.autosuggestion).toBeNull();
    s.autocomplete.onTyped("\r");
    s.autocomplete.scheduleSuggestion();
    expect(s.state.autosuggestion?.text).toBe(" -la");
    s.autocomplete.onTyped("x");
    expect(s.state.autosuggestion).toBeNull();
    s.autocomplete.onTyped("\x00");
  });

  it("remembers and forgets commands", () => {
    const { s } = setup();
    s.autocomplete.remember("new cmd");
    s.autocomplete.remember("new cmd");
    expect(s.autocomplete.history.filter((c) => c === "new cmd")).toHaveLength(
      1,
    );
    s.autocomplete.forget("new cmd");
    expect(s.autocomplete.history).not.toContain("new cmd");
  });
});

describe("the tab list", () => {
  it("completes a single match and opens a list for several", () => {
    const { s, typed } = setup();
    s.tracker.command = "ls";
    s.autocomplete.handleKey(key({ key: "Tab", code: "Tab" }));
    expect(typed()).toBe(" -la");

    s.tracker.command = "git";
    s.autocomplete.handleKey(key({ key: "Tab", code: "Tab" }));
    const list = s.state.autocomplete!;
    expect(list.suggestions).toEqual(["git status", "git stash", "git log"]);

    s.autocomplete.handleKey(key({ key: "ArrowDown" }));
    expect(s.state.autocomplete?.selected).toBe(1);
    s.autocomplete.handleKey(key({ key: "Tab", code: "Tab" }));
    expect(s.state.autocomplete?.selected).toBe(2);
    s.autocomplete.handleKey(key({ key: "ArrowDown" }));
    expect(s.state.autocomplete?.selected).toBe(0);
    s.autocomplete.handleKey(key({ key: "ArrowUp" }));
    expect(s.state.autocomplete?.selected).toBe(2);
    s.autocomplete.handleKey(key({ key: "ArrowUp" }));
    expect(s.state.autocomplete?.selected).toBe(1);
    s.autocomplete.handleKey(key({ key: "Enter" }));
    expect(typed()).toBe(" -la stash");
    expect(s.state.autocomplete).toBeNull();
  });

  it("closes the list with escape or any other key", () => {
    const { s } = setup();
    s.tracker.command = "git";
    s.autocomplete.handleKey(key({ key: "Tab", code: "Tab" }));
    expect(s.autocomplete.handleKey(key({ key: "Escape" }))).toBe(false);
    expect(s.state.autocomplete).toBeNull();
    s.autocomplete.handleKey(key({ key: "Tab", code: "Tab" }));
    expect(s.autocomplete.handleKey(key({ key: "a" }))).toBe(true);
    expect(s.state.autocomplete).toBeNull();
    s.autocomplete.setSelected(2);
  });

  it("places the list above the cursor near the bottom", () => {
    const { s, el } = setup();
    el.getBoundingClientRect = () =>
      ({ top: 5000, left: 0, width: 800, height: 480 }) as DOMRect;
    s.tracker.command = "git";
    s.autocomplete.handleKey(key({ key: "Tab", code: "Tab" }));
    const { top } = s.state.autocomplete!.position;
    expect(top).toBeLessThan(5000);
  });

  it("picks an entry by click", () => {
    vi.useFakeTimers();
    const { s, typed } = setup();
    s.tracker.command = "git";
    s.autocomplete.handleKey(key({ key: "Tab", code: "Tab" }));
    s.autocomplete.select("git stash");
    expect(typed()).toBe(" stash");
    vi.advanceTimersByTime(60);
    s.ws = null;
    s.autocomplete.select("git status");
    expect(typed()).toBe(" stash");
  });

  it("sends a real tab when history has nothing", () => {
    const { s, socket, typed } = setup();
    s.tracker.command = "zzz";
    s.autocomplete.handleKey(key({ key: "Tab", code: "Tab" }));
    expect(typed()).toBe("\t");
    s.env.user = { ...s.env.user, commandAutocomplete: false };
    s.autocomplete.handleKey(key({ key: "Tab", code: "Tab" }));
    expect(typed()).toBe("\t\t");
    s.env.user = { ...s.env.user, commandAutocomplete: true };
    socket.readyState = 3;
    s.tracker.command = "git";
    s.autocomplete.handleKey(key({ key: "Tab", code: "Tab" }));
    expect(s.state.autocomplete).toBeNull();
  });

  it("sends shift tab as a back tab and leaves other keys", () => {
    const { s, typed } = setup();
    s.autocomplete.handleKey(key({ key: "Tab", code: "Tab", shiftKey: true }));
    expect(typed()).toBe("\x1b[Z");
    expect(s.autocomplete.handleKey(key({ key: "q" }))).toBeNull();
  });
});
