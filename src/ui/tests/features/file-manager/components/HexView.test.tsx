import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import HexView from "@/features/file-manager/components/HexView";

const SIZE = 5 * 1024 ** 3;
const get = vi.fn(async (_route: string, config: unknown) => {
  const { offset, length } = (
    config as { params: { offset: number; length: number } }
  ).params;
  const bytes = new Uint8Array(Math.min(length, SIZE - offset));
  bytes.fill(65);
  return {
    data: { size: SIZE, data: Buffer.from(bytes).toString("base64") },
  };
});
const runTask = vi.fn(
  async (
    _session: string,
    _route: string,
    _body: unknown,
    onPage: (page: unknown) => void,
  ) => {
    onPage({ events: [{ kind: "match", offset: SIZE - 100 }], done: true });
  },
);

vi.mock("@/features/file-manager/api/client", () => ({
  getFileManagerApiForSession: () => ({ get }),
}));
vi.mock("@/features/file-manager/api/tasks-api", () => ({
  runTask: (...args: Parameters<typeof runTask>) => runTask(...args),
}));
vi.mock("@/features/file-manager/api/ssh-file-operations-api", () => ({
  setSudoPassword: vi.fn(),
}));
vi.mock("@/app-api", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

beforeEach(() => {
  get.mockClear();
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(200);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(900);
});

describe("HexView", () => {
  it("reads only what is on screen of a 5 GB file", async () => {
    render(<HexView sessionId="s" path="/disk.img" />);
    await screen.findByText("000000000");
    // The first block and the one after it, never the whole file.
    await waitFor(() => expect(get.mock.calls.length).toBe(2));
  });

  it("goes to an offset near the end", async () => {
    render(<HexView sessionId="s" path="/disk.img" />);
    await screen.findByText("000000000");
    fireEvent.change(screen.getByLabelText("fileManager.hex.offset"), {
      target: { value: "0x13fffff00" },
    });
    fireEvent.click(screen.getByText("fileManager.hex.go"));
    expect(await screen.findByText("13fffff00")).toBeTruthy();
    expect(get.mock.calls.length).toBeLessThan(6);
  });

  it("stays at the same offset when the view gets narrow", async () => {
    let resized = () => {};
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(run: () => void) {
          resized = run;
        }
        observe() {}
        disconnect() {}
      },
    );
    render(<HexView sessionId="s" path="/disk.img" />);
    await screen.findByText("000000000");
    fireEvent.change(screen.getByLabelText("fileManager.hex.offset"), {
      target: { value: "0x13fffff00" },
    });
    fireEvent.click(screen.getByText("fileManager.hex.go"));
    await screen.findByText("13fffff00");
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(400);
    act(() => resized());
    // Eight bytes a row now, with the same first byte on top.
    expect(await screen.findByText("13ffffed0")).toBeTruthy();
    expect(screen.queryByText("09fffff68")).toBeNull();
    vi.unstubAllGlobals();
  });

  it("finds bytes and shows where", async () => {
    render(<HexView sessionId="s" path="/disk.img" />);
    await screen.findByText("000000000");
    fireEvent.change(screen.getByLabelText("fileManager.hex.find"), {
      target: { value: "AAAA" },
    });
    fireEvent.submit(
      screen.getByLabelText("fileManager.hex.find").closest("form")!,
    );
    expect(await screen.findByText("fileManager.hex.foundAt")).toBeTruthy();
    expect(runTask).toHaveBeenCalledWith(
      "s",
      "/findBytes",
      { path: "/disk.img", from: 0, bytes: "QUFBQQ==" },
      expect.any(Function),
      expect.any(AbortSignal),
    );
    expect(await screen.findByText("13fffff90")).toBeTruthy();
  });

  it("says when the file can't be read", async () => {
    get.mockRejectedValueOnce({
      response: { data: { error: "File not found" } },
    });
    render(<HexView sessionId="s" path="/gone" />);
    expect(await screen.findByText("File not found")).toBeTruthy();
  });
});
