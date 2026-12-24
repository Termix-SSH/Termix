import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

const { api, toast, confirm } = vi.hoisted(() => ({
  api: { get: vi.fn(), post: vi.fn() },
  toast: { success: vi.fn(), error: vi.fn() },
  confirm: vi.fn(),
}));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useTranslation: () => ({ t: (key: string) => key }),
  usePluginApi: () => api,
  usePermission: () => true,
}));
vi.mock("@/components/surface/surface-scope", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useConfirm: () => confirm,
}));

import { SurfaceScope } from "@/components/surface/surface-scope";
import { SnippetFolderDialog } from "@/features/snippets/SnippetFolderDialog";
import { SnippetVariablesDialog } from "@/features/snippets/SnippetVariablesDialog";
import { QuickActionButtons } from "@/features/snippets/QuickActionButtons";
import {
  MissingSecretsError,
  secretValuesFor,
} from "@/features/snippets/secret-values";
import {
  resetPrompts,
  setConfirmExecution,
  usePendingPrompt,
} from "@/features/snippets/prompt-store";

beforeEach(() => {
  resetPrompts();
  api.get.mockReset();
  api.post.mockReset();
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("SnippetFolderDialog", () => {
  it("creates a folder once it has a name", async () => {
    const onSave = vi.fn(async () => {});
    render(
      <SurfaceScope kind="tab">
        <SnippetFolderDialog folder={null} onClose={() => {}} onSave={onSave} />
      </SurfaceScope>,
    );
    const name = screen.getByLabelText("folderNameLabel");
    fireEvent.keyDown(name, { key: "Enter" });
    expect(onSave).not.toHaveBeenCalled();
    fireEvent.change(name, { target: { value: " Ops " } });
    const colors = screen.getAllByRole("group")[0].querySelectorAll("button");
    fireEvent.click(colors[2]);
    fireEvent.click(screen.getByText("createFolderButton"));
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith({
        name: "Ops",
        color: colors[2].getAttribute("aria-label"),
        icon: "folder",
      }),
    );
  });

  it("opens with what an existing folder has", () => {
    render(
      <SurfaceScope kind="tab">
        <SnippetFolderDialog
          folder={{ name: "Old", color: null, icon: null }}
          onClose={() => {}}
          onSave={async () => {}}
        />
      </SurfaceScope>,
    );
    expect(screen.getByDisplayValue("Old")).toBeTruthy();
    expect(screen.getByText("saveFolderButton")).toBeTruthy();
  });
});

describe("SnippetVariablesDialog", () => {
  const snippet = { name: "Ping", content: "ping $INPUT_1 -c $INPUT_2" };

  it("fills the inputs in and hands back the finished command", () => {
    const onConfirm = vi.fn();
    render(
      <SurfaceScope kind="tab">
        <SnippetVariablesDialog
          snippet={snippet}
          host={null}
          onCancel={() => {}}
          onConfirm={onConfirm}
        />
      </SurfaceScope>,
    );
    const [first, second] = screen.getAllByRole("textbox");
    fireEvent.change(first, { target: { value: "web" } });
    fireEvent.change(second, { target: { value: "3" } });
    expect(screen.getByText("ping web -c 3")).toBeTruthy();
    fireEvent.keyDown(second, { key: "Enter" });
    fireEvent.click(screen.getByText("variablesConfirmButton"));
    expect(onConfirm).toHaveBeenCalledTimes(2);
    expect(onConfirm.mock.calls[0][0]).toBe("ping web -c 3");
  });

  it("is a card over the app when nothing around it can hold it", () => {
    const onCancel = vi.fn();
    render(
      <SnippetVariablesDialog
        snippet={snippet}
        host={null}
        onCancel={onCancel}
        onConfirm={() => {}}
      />,
    );
    fireEvent.click(screen.getByText("cancel"));
    expect(onCancel).toHaveBeenCalled();
  });
});

describe("QuickActionButtons", () => {
  const host = {
    id: 4,
    name: "web",
    pluginSettings: {
      snippets: { quickActions: [{ name: "Restart", snippetId: 7 }] },
    },
  };
  function Prompt() {
    const pending = usePendingPrompt();
    return pending ? (
      <button onClick={() => pending.settle({ "1": "nginx" })}>answer</button>
    ) : null;
  }

  it("runs the snippet on the host and says how it went", async () => {
    api.get.mockResolvedValue({ data: { name: "Restart", content: "ls" } });
    api.post.mockResolvedValueOnce({ data: { success: true, output: "ok" } });
    render(<QuickActionButtons host={host} />);
    fireEvent.click(screen.getByText("Restart"));
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(api.post).toHaveBeenCalledWith("/execute", {
      snippetId: 7,
      hostId: 4,
      inputValues: undefined,
    });
    api.post.mockResolvedValueOnce({ data: { success: false, error: "no" } });
    fireEvent.click(screen.getByText("Restart"));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "quickActions.failed",
        expect.objectContaining({ description: "no" }),
      ),
    );
    api.post.mockRejectedValueOnce(new Error("down"));
    fireEvent.click(screen.getByText("Restart"));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "quickActions.error",
        expect.anything(),
      ),
    );
  });

  it("asks for the inputs, and for a yes when the user wants that", async () => {
    setConfirmExecution(true);
    confirm.mockResolvedValueOnce(true);
    api.get.mockResolvedValue({
      data: { name: "Restart", content: "restart $INPUT_1" },
    });
    api.post.mockResolvedValue({ data: { success: true, output: "" } });
    render(
      <>
        <QuickActionButtons host={host} />
        <Prompt />
      </>,
    );
    fireEvent.click(screen.getByText("Restart"));
    const answer = await screen.findByText("answer");
    expect(api.post).not.toHaveBeenCalled();
    await act(async () => fireEvent.click(answer));
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith("/execute", {
        snippetId: 7,
        hostId: 4,
        inputValues: { "1": "nginx" },
      }),
    );
    expect(confirm).toHaveBeenCalledTimes(1);
  });

  it("shows nothing for a host without quick actions", () => {
    const { container } = render(<QuickActionButtons host={{ id: 4 }} />);
    expect(container.innerHTML).toBe("");
  });
});

describe("secretValuesFor", () => {
  it("asks the server only when the snippet names a secret", async () => {
    expect(await secretValuesFor(api as never, "ls")).toEqual({});
    expect(api.post).not.toHaveBeenCalled();
    api.post.mockResolvedValue({ data: { values: { NAME: "v" } } });
    expect(await secretValuesFor(api as never, "echo {{NAME}}", 7)).toEqual({
      NAME: "v",
    });
    expect(api.post).toHaveBeenCalledWith("/secrets/resolve", {
      names: ["NAME"],
      snippetId: 7,
    });
  });

  it("names the secrets that are not saved", async () => {
    api.post.mockRejectedValue({
      response: { data: { code: "MISSING_SECRETS", missing: ["NAME", 3] } },
    });
    const error = await secretValuesFor(api as never, "{{NAME}}").catch(
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(MissingSecretsError);
    expect((error as MissingSecretsError).names).toEqual(["NAME"]);
    api.post.mockRejectedValue(new Error("down"));
    await expect(secretValuesFor(api as never, "{{NAME}}")).rejects.toThrow(
      "down",
    );
  });
});
