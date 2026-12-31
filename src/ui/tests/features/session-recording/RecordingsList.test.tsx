import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { recording } from "./sample";

const api = vi.hoisted(() => ({
  listRecordings: vi.fn(),
  deleteRecording: vi.fn(async () => {}),
  holdRecording: vi.fn(async () => {}),
}));
const may = vi.hoisted(() => ({
  audit: true,
  "admin.plugins.manage": true,
}));
const confirm = vi.hoisted(() => vi.fn(async () => true));
const exportRecordings = vi.hoisted(() => vi.fn(async () => {}));
const canMakeVideo = vi.hoisted(() => vi.fn(async () => true));
const copyToClipboard = vi.hoisted(() => vi.fn(async (_: string) => true));
const toast = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
}));
const phone = vi.hoisted(() => ({ on: false }));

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
vi.mock("@/features/session-recording/export/video", () => ({ canMakeVideo }));
vi.mock("@/components/surface/surface-hooks", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useConfirm: () => confirm,
}));
vi.mock("@/app-api", async (original) => ({
  ...(await original<object>()),
  usePermission: (name: keyof typeof may) => may[name],
  useTranslation: () => ({
    language: "en-US",
    t: (key: string, opts?: Record<string, unknown>) =>
      opts ? `${key}:${JSON.stringify(opts)}` : key,
  }),
}));

import { RecordingsList } from "@/features/session-recording/RecordingsList";

const ssh = recording();
const vnc = recording({
  id: 8,
  target: "desk",
  protocol: "vnc",
  format: "guacamole",
  hold: true,
});
const live = recording({
  id: 9,
  target: null,
  endedAt: null,
  duration: null,
  sizeBytes: null,
});

const lastQuery = () => api.listRecordings.mock.calls.at(-1)![0];
async function show(props: Partial<Parameters<typeof RecordingsList>[0]> = {}) {
  const all = {
    visible: true,
    host: null,
    onHostChange: vi.fn(),
    onOpen: vi.fn(),
    ...props,
  };
  const view = render(<RecordingsList {...all} />);
  await waitFor(() => expect(api.listRecordings).toHaveBeenCalled());
  await act(async () => {});
  return { ...all, ...view };
}
const choose = async (row: string, action: string | RegExp) => {
  const line = screen.getByText(row).closest("tr") as HTMLElement;
  fireEvent.contextMenu(line);
  fireEvent.click(await screen.findByRole("menuitem", { name: action }));
  await act(async () => {});
};

beforeEach(() => {
  vi.clearAllMocks();
  may.audit = true;
  may["admin.plugins.manage"] = true;
  phone.on = false;
  api.listRecordings.mockResolvedValue({ logs: [ssh, vnc, live], total: 150 });
});
afterEach(cleanup);

describe("the recordings list", () => {
  it("shows what each recording is, and opens one", async () => {
    const { onOpen } = await show();
    expect(screen.getAllByRole("row")).toHaveLength(4);
    expect(screen.getByRole("cell", { name: "VNC" })).toBeTruthy();
    expect(screen.getAllByText("2:00")).toHaveLength(2);
    expect(screen.getByText("list.live")).toBeTruthy();
    expect(screen.getByText("list.onHold")).toBeTruthy();
    expect(screen.getByText("list.noHost")).toBeTruthy();
    fireEvent.click(screen.getByText("web-1"));
    expect(onOpen).toHaveBeenCalledWith(ssh);
  });

  it("reads more, and sorts on the server", async () => {
    await show();
    expect(lastQuery()).toMatchObject({
      everyone: true,
      sort: "startedAt",
      ascending: false,
      limit: 100,
      offset: 0,
    });
    fireEvent.click(screen.getByText("list.more"));
    await act(async () => {});
    expect(lastQuery()).toMatchObject({ offset: 3 });
    fireEvent.click(screen.getByText("list.size"));
    await waitFor(() => expect(lastQuery().sort).toBe("sizeBytes"));
  });

  it("searches once the typing stops, and says when nothing matches", async () => {
    await show();
    api.listRecordings.mockResolvedValue({ logs: [], total: 0 });
    fireEvent.change(screen.getByPlaceholderText("list.search"), {
      target: { value: " web " },
    });
    await waitFor(() => expect(lastQuery().search).toBe("web"));
    expect(await screen.findByText("list.noMatches")).toBeTruthy();
  });

  it("shows a recording once when new ones pushed the pages along", async () => {
    await show();
    const older = recording({ id: 3, target: "older" });
    api.listRecordings.mockResolvedValue({ logs: [live, older], total: 151 });
    fireEvent.click(screen.getByText("list.more"));
    await act(async () => {});
    expect(screen.getAllByRole("row")).toHaveLength(5);
  });

  it("says when more could not be read", async () => {
    await show();
    api.listRecordings.mockRejectedValue(new Error("down"));
    fireEvent.click(screen.getByText("list.more"));
    await act(async () => {});
    expect(toast.error).toHaveBeenCalledWith("list.loadFailed");
    expect(screen.getByText("web-1")).toBeTruthy();
  });

  it("asks only for one's own without the right to audit", async () => {
    may.audit = false;
    may["admin.plugins.manage"] = false;
    await show();
    expect(lastQuery().everyone).toBe(false);
    expect(screen.queryByText("list.person")).toBeNull();
    fireEvent.contextMenu(screen.getByText("web-1").closest("tr")!);
    const names = (await screen.findAllByRole("menuitem")).map(
      (item) => item.textContent,
    );
    expect(names).not.toContain("list.delete");
    expect(names).not.toContain("list.holdOn");
  });

  it("shows one host's, and can go back to all", async () => {
    const { onHostChange } = await show({ host: { id: 4, name: "box" } });
    expect(lastQuery().hostId).toBe(4);
    fireEvent.click(screen.getByRole("button", { name: "list.allHosts" }));
    expect(onHostChange).toHaveBeenCalledWith(null);
  });

  it("deletes and exports several at once", async () => {
    await show();
    const boxes = screen.getAllByRole("checkbox");
    fireEvent.click(boxes[1]);
    fireEvent.click(boxes[2]);
    // The only format both of them have.
    fireEvent.keyDown(screen.getByText('export.count:{"count":2}'), {
      key: "Enter",
    });
    const items = await screen.findAllByRole("menuitem");
    expect(items.map((item) => item.textContent)).toEqual(["export.raw.other"]);
    fireEvent.click(items[0]);
    await waitFor(() =>
      expect(exportRecordings).toHaveBeenCalledWith([ssh, vnc], "raw"),
    );

    api.deleteRecording.mockRejectedValueOnce(new Error("on hold"));
    fireEvent.click(screen.getByText('list.deleteCount:{"count":2}'));
    await waitFor(() => expect(api.deleteRecording).toHaveBeenCalledTimes(2));
    expect(toast.error).toHaveBeenCalledWith('list.deleteKept:{"count":1}');
    // The one that is still there stays selected.
    expect(
      await screen.findByText('list.deleteCount:{"count":1}'),
    ).toBeTruthy();
  });

  it("deletes nothing when the person says no", async () => {
    confirm.mockResolvedValueOnce(false);
    await show();
    await choose("web-1", "list.delete");
    expect(confirm).toHaveBeenCalled();
    expect(api.deleteRecording).not.toHaveBeenCalled();
  });

  it("copies a link and puts one on hold", async () => {
    await show();
    await choose("web-1", "player.copyLink");
    expect(copyToClipboard.mock.calls[0][0]).toMatch(
      /\/\?view=session-logs&recording=7$/,
    );
    api.listRecordings.mockClear();
    await choose("web-1", "list.holdOn");
    expect(api.holdRecording).toHaveBeenCalledWith(7, true);
    expect(api.listRecordings).toHaveBeenCalled();
    api.holdRecording.mockRejectedValueOnce(new Error("no"));
    await choose("desk", "list.holdOff");
    expect(toast.error).toHaveBeenCalledWith("list.actionFailed");
  });

  it("offers the original file where no video can be made", async () => {
    await show();
    await choose("desk", /export\.video/);
    expect(exportRecordings).toHaveBeenLastCalledWith([vnc], "video");
    canMakeVideo.mockResolvedValue(false);
    await choose("desk", /export\.video/);
    expect(exportRecordings).toHaveBeenLastCalledWith([vnc], "raw");
    exportRecordings.mockClear();
    confirm.mockResolvedValueOnce(false);
    await choose("desk", /export\.video/);
    expect(exportRecordings).not.toHaveBeenCalled();
  });

  it("reads again when its tab comes back, and after a failure", async () => {
    api.listRecordings.mockRejectedValueOnce(new Error("down"));
    const { rerender, ...props } = await show();
    fireEvent.click(await screen.findByText("list.retry"));
    expect(await screen.findByText("web-1")).toBeTruthy();
    const count = api.listRecordings.mock.calls.length;
    const tab = (visible: boolean) => (
      <RecordingsList
        visible={visible}
        host={null}
        onHostChange={props.onHostChange}
        onOpen={props.onOpen}
      />
    );
    rerender(tab(false));
    rerender(tab(true));
    await waitFor(() =>
      expect(api.listRecordings.mock.calls.length).toBe(count + 1),
    );
  });

  it("keeps to the essentials on a phone", async () => {
    phone.on = true;
    await show();
    const header = screen.getAllByRole("row")[0];
    expect(within(header).queryByText("list.size")).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });
});
