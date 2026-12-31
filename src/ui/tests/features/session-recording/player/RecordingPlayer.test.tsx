import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Recording } from "@/types/session-recording/api";
import { cast, instruction, recording, sourceOf } from "../sample";

const api = vi.hoisted(() => ({
  getRecording: vi.fn(),
  getRecordingIndex: vi.fn(),
  recordingSource: vi.fn(),
  searchRecording: vi.fn(),
  verifyRecording: vi.fn(),
  listAccess: vi.fn(),
  holdRecording: vi.fn(async () => {}),
  deleteRecording: vi.fn(async () => {}),
  listNotes: vi.fn(),
  addNote: vi.fn(),
  changeNote: vi.fn(),
  deleteNote: vi.fn(),
}));
const stages = vi.hoisted(() => ({
  all: [] as Array<Record<string, any>>,
  unsupported: false,
}));
const toast = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
}));
const copyToClipboard = vi.hoisted(() => vi.fn(async (_: string) => true));
const phone = vi.hoisted(() => ({ on: false }));
const exportRecordings = vi.hoisted(() => vi.fn(async () => {}));

vi.mock("sonner", () => ({ toast }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => phone.on }));
vi.mock("@/lib/clipboard", () => ({ copyToClipboard }));
vi.mock("@/features/session-recording/recordings-api", () => api);
vi.mock(
  "@/features/session-recording/export/export-jobs",
  async (original) => ({
    ...(await original<object>()),
    exportRecordings,
  }),
);
vi.mock("@/components/surface/surface-hooks", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useConfirm: () => async () => true,
}));
vi.mock("@/app-api", async (original) => ({
  ...(await original<object>()),
  usePermission: () => true,
  useTranslation: () => ({
    language: "en-US",
    t: (key: string, opts?: Record<string, unknown>) =>
      opts ? `${key}:${JSON.stringify(opts)}` : key,
  }),
}));

const fakeStage = vi.hoisted(
  () =>
    class {
      saveEvery = 1e9;
      shown: unknown[] = [];
      highlight = vi.fn();
      fit = vi.fn();
      setLook = vi.fn();
      destroy = vi.fn();
      reset = () => {
        this.shown = [];
      };
      busy = () => false;
      settle = async () => {};
      save = async () => null;
      load = async () => {};
      copyText = () => "the screen";
      apply(frame: { data: unknown }) {
        this.shown.push(frame.data);
      }
      constructor(
        _parent: unknown,
        readonly second: any,
      ) {
        stages.all.push(this);
      }
    },
);
vi.mock("@/features/session-recording/player/terminal-stage", () => ({
  TerminalStage: fakeStage,
}));
vi.mock("@/features/session-recording/player/desktop-stage", () => ({
  DesktopStage: class extends fakeStage {
    constructor(parent: unknown, onUnsupported: () => void) {
      super(parent, onUnsupported);
      if (stages.unsupported) onUnsupported();
    }
  },
}));

import { RecordingPlayer } from "@/features/session-recording/player/RecordingPlayer";
import { createCommandPaletteShortcutMatcher } from "@/lib/app-keyboard-shortcuts";

const FILE = cast([1, "o", "one"], [30, "o", "two"], [90, "o", "three"]);
const onBack = vi.fn();

async function play(known: Recording | undefined, startAt = 0) {
  const view = render(
    <RecordingPlayer id={7} known={known} startAt={startAt} onBack={onBack} />,
  );
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  return view;
}
const button = (name: string) => screen.getByRole("button", { name });
const position = () =>
  Number(screen.getByRole("slider").getAttribute("aria-valuenow"));
const press = async (name: string) => {
  fireEvent.click(button(name));
  await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
};
const more = async (name: string | RegExp) => {
  const trigger = document.querySelector("[aria-haspopup=menu]:last-of-type");
  const triggers = [...document.querySelectorAll("[aria-haspopup=menu]")];
  fireEvent.keyDown(triggers.at(-1) ?? trigger!, { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name }));
  await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
};

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  stages.all.length = 0;
  stages.unsupported = false;
  phone.on = false;
  // Playing on its own is covered with the playback.
  vi.stubGlobal("requestAnimationFrame", () => 1);
  api.getRecordingIndex.mockResolvedValue({
    startMs: 0,
    durationMs: 120_000,
    sizeBytes: FILE.length,
    points: [],
  });
  api.recordingSource.mockReturnValue(sourceOf(FILE));
  api.listNotes.mockResolvedValue([]);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the player", () => {
  it("opens at the linked time, and closes with the page", async () => {
    const { unmount } = await play(recording(), 30);
    expect(position()).toBe(30_000);
    expect(stages.all[0].shown).toHaveLength(3);
    expect(screen.getByText("0:30 / 2:00")).toBeTruthy();
    expect(button("player.pause")).toBeTruthy();
    unmount();
    expect(stages.all[0].destroy).toHaveBeenCalled();
  });

  it("is run by its buttons and keys, and remembers how one likes to watch", async () => {
    await play(recording());
    const area = button("player.pause").parentElement!;
    await press("player.pause");
    expect(button("player.play")).toBeTruthy();
    fireEvent.keyDown(area, { key: "ArrowRight" });
    await waitFor(() => expect(position()).toBe(5000));
    fireEvent.keyDown(area, { key: "ArrowLeft" });
    await waitFor(() => expect(position()).toBe(0));
    fireEvent.keyDown(area, { key: " " });
    expect(button("player.pause")).toBeTruthy();
    fireEvent.keyDown(area, { key: "x" });

    // On until someone turns it off.
    expect(button("player.skipIdle").getAttribute("aria-pressed")).toBe("true");
    await press("player.skipIdle");
    expect(
      JSON.parse(localStorage.getItem("termix.recordings.playback")!),
    ).toEqual({ speed: 1, skipIdle: false });
    cleanup();
    await play(recording());
    expect(button("player.skipIdle").getAttribute("aria-pressed")).toBe(
      "false",
    );
  });

  it("finds text, marks it on the bar and walks through it", async () => {
    api.searchRecording.mockResolvedValue({
      matches: [
        { at: 30, line: "two" },
        { at: 90, line: "three" },
      ],
      more: false,
    });
    const { container } = await play(recording());
    const box = screen.getByPlaceholderText("player.search");
    fireEvent.change(box, { target: { value: "t" } });
    expect(await screen.findByText('player.found:{"count":2}')).toBeTruthy();
    const marks = [
      ...container.querySelectorAll<HTMLElement>("[data-slot=slider-mark]"),
    ];
    expect(marks.map(({ style }) => style.insetInlineStart)).toEqual([
      "25%",
      "75%",
    ]);

    await press("player.nextMatch");
    expect(position()).toBe(30_000);
    expect(stages.all[0].highlight).toHaveBeenLastCalledWith("t");
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(position()).toBe(90_000));
    // Round and round.
    await press("player.nextMatch");
    expect(position()).toBe(30_000);
    await press("player.previousMatch");
    expect(position()).toBe(90_000);
    fireEvent.change(box, { target: { value: "" } });
    expect(stages.all[0].highlight).toHaveBeenLastCalledWith("");
    expect(container.querySelector("[data-slot=slider-mark]")).toBeNull();
  });

  it("says when there are more matches, or the search failed", async () => {
    await play(recording());
    const box = screen.getByPlaceholderText("player.search");
    api.searchRecording.mockResolvedValueOnce({
      matches: [{ at: 1, line: "a" }],
      more: true,
    });
    fireEvent.change(box, { target: { value: "a" } });
    expect(
      await screen.findByText('player.foundMore:{"count":1}'),
    ).toBeTruthy();
    api.searchRecording.mockRejectedValueOnce(new Error("x"));
    fireEvent.change(box, { target: { value: "b" } });
    expect(await screen.findByText("player.searchFailed")).toBeTruthy();
  });

  it("copies the screen and links, and checks the file", async () => {
    await play(recording(), 30);
    await press("player.copy");
    expect(copyToClipboard).toHaveBeenLastCalledWith("the screen");
    await more(/copyLinkAt/);
    expect(copyToClipboard.mock.lastCall![0]).toMatch(/recording=7&t=30$/);
    for (const [status, kind] of [
      ["ok", "success"],
      ["changed", "error"],
      ["unknown", "info"],
    ] as const) {
      api.verifyRecording.mockResolvedValueOnce(status);
      await more("player.verify");
      expect(toast[kind]).toHaveBeenLastCalledWith(`verify.${status}`);
    }
    api.verifyRecording.mockRejectedValueOnce(new Error("x"));
    await more("player.verify");
    expect(toast.error).toHaveBeenLastCalledWith("list.actionFailed");
  });

  it("shows who opened it, holds it, exports it and deletes it", async () => {
    api.listAccess.mockResolvedValue([
      { id: 1, username: "bob", action: "view", at: "2026-12-22T10:00:00Z" },
    ]);
    await play(recording({ cutShort: "diskFull" }));
    expect(screen.getByText("player.cutShort").title).toBe("cut.diskFull");
    await more("list.holdOn");
    expect(api.holdRecording).toHaveBeenCalledWith(7, true);
    expect(screen.getByText("list.onHold")).toBeTruthy();
    fireEvent.keyDown(button("export.title"), { key: "Enter" });
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "export.timedText" }),
    );
    expect(exportRecordings).toHaveBeenCalledWith(
      [expect.objectContaining({ id: 7 })],
      "timedText",
    );
    await more("list.delete");
    expect(api.deleteRecording).toHaveBeenCalledWith(7);
    expect(onBack).toHaveBeenCalled();
    await more("player.access");
    expect(await screen.findByText("bob")).toBeTruthy();
    expect(screen.getByText("access.view")).toBeTruthy();
  });

  it("plays a remote desktop, without what is only for text", async () => {
    const file = instruction("size", 0, 9, 9) + instruction("sync", 0);
    api.recordingSource.mockReturnValue(sourceOf(file));
    await play(recording({ format: "guacamole", protocol: "vnc" }));
    expect(stages.all[0].shown).toHaveLength(1);
    expect(screen.queryByPlaceholderText("player.search")).toBeNull();
    expect(screen.queryByRole("button", { name: "player.copy" })).toBeNull();
    cleanup();
    stages.unsupported = true;
    await play(recording({ format: "guacamole" }));
    expect(screen.getByText("player.unsupported")).toBeTruthy();
    expect(screen.queryByRole("slider")).toBeNull();
  });

  it("shows an old text recording without a bar", async () => {
    api.recordingSource.mockReturnValue(sourceOf("plain\ntext"));
    await play(recording({ format: "text" }));
    expect(stages.all[0].shown).toEqual([
      { type: "output", text: "plain\r\ntext" },
    ]);
    expect(stages.all[0].second.scrollback).toBeGreaterThan(1000);
    expect(screen.queryByRole("slider")).toBeNull();
  });

  it("loads a linked recording, and says when it is gone or broken", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    api.getRecording.mockResolvedValueOnce(recording());
    await play(undefined);
    expect(screen.getByText("web-1")).toBeTruthy();
    cleanup();
    api.getRecording.mockRejectedValueOnce(new Error("404"));
    await play(undefined);
    expect(screen.getByText("player.missing")).toBeTruthy();
    cleanup();
    api.getRecordingIndex.mockRejectedValueOnce(new Error("500"));
    await play(recording());
    expect(screen.getByText("player.failed")).toBeTruthy();
  });

  it("puts the search behind a button on a phone", async () => {
    phone.on = true;
    await play(recording());
    expect(screen.queryByPlaceholderText("player.search")).toBeNull();
    await press("player.search");
    expect(screen.getByPlaceholderText("player.search")).toBeTruthy();
    await more("player.copy");
    expect(copyToClipboard).toHaveBeenLastCalledWith("the screen");
  });
});

const note = (id: number, at: number, text: string, mine = true) => ({
  id,
  at,
  text,
  mine,
  username: mine ? "anna" : "bob",
});
const rows = () => [
  ...document.querySelectorAll<HTMLElement>("[data-slot=list-row]"),
];
const marks = () => [
  ...document.querySelectorAll<HTMLElement>("[data-slot=time-marks] button"),
];
const settle = () =>
  act(() => new Promise((resolve) => setTimeout(resolve, 10)));
const area = () => screen.getByRole("slider");

describe("notes in the player", () => {
  it("pauses, takes the time and adds what was written", async () => {
    await play(recording(), 30);
    expect(screen.queryByRole("complementary")).toBeNull();
    fireEvent.keyDown(area(), { key: "n" });
    expect(button("player.play")).toBeTruthy();
    const box = screen.getByRole("textbox", {
      name: 'note.at:{"time":"0:30"}',
    });
    expect(document.activeElement).toBe(box);
    expect(box.getAttribute("maxlength")).toBe("500");
    expect(button("note.save").hasAttribute("disabled")).toBe(true);
    // Typing keeps its own keys.
    fireEvent.keyDown(box, { key: "ArrowRight" });
    fireEvent.keyDown(box, { key: " " });
    expect(position()).toBe(30_000);
    fireEvent.change(box, { target: { value: "<b>here</b>" } });
    api.listNotes.mockResolvedValue([note(1, 30_000, "<b>here</b>")]);
    await press("note.save");
    expect(api.addNote).toHaveBeenCalledWith(7, 30_000, "<b>here</b>");
    expect(screen.queryByRole("textbox", { name: /note.at/ })).toBeNull();
    // As typed, never as markup.
    expect(screen.getByText("<b>here</b>").children).toHaveLength(0);
    expect(rows()[0].textContent).toContain("anna");
    expect(marks().map((mark) => mark.style.insetInlineStart)).toEqual(["25%"]);
  });

  it("keeps the text when saving fails, and Escape leaves it", async () => {
    await play(recording(), 30);
    await press("note.add");
    const box = screen.getByRole("textbox", { name: /note.at/ });
    fireEvent.change(box, { target: { value: "keep me" } });
    api.addNote.mockRejectedValueOnce(new Error("500"));
    fireEvent.keyDown(box, { key: "Enter", ctrlKey: true });
    await settle();
    expect(toast.error).toHaveBeenCalledWith("list.actionFailed");
    expect((box as HTMLTextAreaElement).value).toBe("keep me");
    fireEvent.keyDown(box, { key: "Escape" });
    expect(screen.queryByRole("textbox", { name: /note.at/ })).toBeNull();
    expect(onBack).not.toHaveBeenCalled();
  });

  it("jumps by a click on a note or its mark, and by keys", async () => {
    api.listNotes.mockResolvedValue([
      note(1, 30_000, "first"),
      note(2, 90_000, "second", false),
    ]);
    await play(recording());
    expect(screen.getByRole("complementary")).toBeTruthy();
    fireEvent.click(screen.getByText("second"));
    await settle();
    expect(position()).toBe(90_000);
    expect(button("player.play")).toBeTruthy();
    fireEvent.click(rows()[0]);
    await settle();
    expect(position()).toBe(30_000);
    fireEvent.click(marks()[1]);
    await settle();
    expect(position()).toBe(90_000);

    const key = async (name: string) => {
      fireEvent.keyDown(area(), { key: name, shiftKey: true });
      await settle();
      return position();
    };
    expect(await key("ArrowRight")).toBe(30_000);
    expect(await key("ArrowRight")).toBe(90_000);
    expect(await key("ArrowLeft")).toBe(30_000);
    expect(await key("ArrowLeft")).toBe(90_000);

    // The list is one Tab stop, walked with the arrows.
    expect(rows().map((row) => row.tabIndex)).toEqual([-1, 0]);
    rows()[1].focus();
    fireEvent.keyDown(rows()[1], { key: "ArrowUp" });
    expect(document.activeElement).toBe(rows()[0]);
    fireEvent.keyDown(rows()[0], { key: "Enter" });
    await settle();
    expect(position()).toBe(30_000);
  });

  it("lets the app see the keys it took, so two Shifts stay apart", async () => {
    api.listNotes.mockResolvedValue([note(1, 30_000, "first")]);
    await play(recording());
    const shortcut = createCommandPaletteShortcutMatcher();
    const opened: boolean[] = [];
    const listen = (event: globalThis.KeyboardEvent) =>
      opened.push(shortcut.matches(event));
    window.addEventListener("keydown", listen);
    const shift = { key: "Shift", code: "ShiftLeft", shiftKey: true };
    fireEvent.keyDown(area(), shift);
    fireEvent.keyDown(area(), { key: "ArrowRight", shiftKey: true });
    fireEvent.keyDown(area(), shift);
    await settle();
    window.removeEventListener("keydown", listen);
    expect(position()).toBe(30_000);
    expect(opened).toEqual([false, false, false]);
  });

  it("puts notes that are close together under one mark", async () => {
    api.listNotes.mockResolvedValue(
      Array.from({ length: 200 }, (_, i) => note(i + 1, i * 600, `n${i}`)),
    );
    const width = vi
      .spyOn(HTMLElement.prototype, "clientWidth", "get")
      .mockReturnValue(1000);
    await play(recording());
    width.mockRestore();
    expect(rows()).toHaveLength(200);
    // 5 px apart on the bar, so five share each 24 px.
    expect(marks()).toHaveLength(40);
    expect(marks()[0].textContent).toBe("5");
    // Each click goes on to the next one under the mark.
    for (const at of [0, 600, 1200]) {
      fireEvent.click(marks()[0]);
      await settle();
      expect(position()).toBe(at);
    }
  });

  it("changes and deletes only what one may, and nothing on hold", async () => {
    api.listNotes.mockResolvedValue([note(1, 30_000, "mine")]);
    await play(recording());
    const menu = () => {
      fireEvent.keyDown(rows()[0].querySelector("[aria-haspopup=menu]")!, {
        key: "Enter",
      });
    };
    menu();
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "common.edit" }),
    );
    const box = screen.getByRole("textbox", { name: /note.at/ });
    expect((box as HTMLTextAreaElement).value).toBe("mine");
    fireEvent.change(box, { target: { value: "better" } });
    await press("note.save");
    expect(api.changeNote).toHaveBeenCalledWith(7, 1, "better");
    menu();
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "common.delete" }),
    );
    await settle();
    expect(api.deleteNote).toHaveBeenCalledWith(7, 1);
    cleanup();

    await play(recording({ hold: true }));
    expect(screen.getByText("note.hold")).toBeTruthy();
    expect(rows()[0].querySelector("[aria-haspopup=menu]")).toBeNull();
    expect(button("note.add").hasAttribute("disabled")).toBe(false);
  });

  it("says when the notes can't be read, and reads them again", async () => {
    api.listNotes.mockRejectedValueOnce(new Error("500"));
    await play(recording());
    await press("note.title");
    expect(screen.getByText("note.loadFailed")).toBeTruthy();
    await press("list.retry");
    expect(screen.getByText("note.empty")).toBeTruthy();
    await press("common.close");
    expect(screen.queryByRole("complementary")).toBeNull();
  });

  it("works on a remote desktop, but not while it is recorded", async () => {
    api.listNotes.mockResolvedValue([note(1, 0, "start")]);
    const file = instruction("size", 0, 9, 9) + instruction("sync", 0);
    api.recordingSource.mockReturnValue(sourceOf(file));
    await play(recording({ format: "guacamole", protocol: "rdp" }));
    expect(marks()).toHaveLength(1);
    cleanup();
    vi.clearAllMocks();
    await play(recording({ endedAt: null }));
    expect(screen.queryByRole("button", { name: "note.add" })).toBeNull();
    fireEvent.keyDown(area(), { key: "n" });
    expect(screen.queryByRole("textbox", { name: /note.at/ })).toBeNull();
    expect(api.listNotes).not.toHaveBeenCalled();
  });

  it("keeps the list closed on a phone until asked for", async () => {
    phone.on = true;
    api.listNotes.mockResolvedValue([note(1, 30_000, "first")]);
    await play(recording());
    expect(screen.queryByRole("complementary")).toBeNull();
    expect(marks()).toHaveLength(1);
    await press("note.title");
    expect(screen.getByRole("complementary")).toBeTruthy();
  });
});
