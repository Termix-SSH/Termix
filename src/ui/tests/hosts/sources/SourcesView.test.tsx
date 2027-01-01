import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HostSourceInfo, SourceTypeInfo } from "@/types/host-sources";
import type { Host } from "@/types/ui-types";

const m = vi.hoisted(() => ({
  types: vi.fn(),
  list: vi.fn(),
  preview: vi.fn(),
  save: vi.fn(),
  remove: vi.fn(async () => undefined),
  sync: vi.fn(async () => undefined),
  confirm: vi.fn(async () => true),
  toast: vi.fn(),
  noCredentials: false,
  mobile: false,
  jobs: [] as unknown[],
  hosts: [] as unknown[],
  strings: Promise.resolve() as Promise<unknown>,
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params && !("defaultValue" in params)
        ? `${key} ${Object.values(params).join("/")}`
        : key,
  }),
}));
vi.mock("@/i18n/i18n", () => ({ loadLaterEnglish: () => m.strings }));
vi.mock("sonner", () => ({ toast: { error: m.toast } }));
vi.mock("@/api/host-sources-api", () => ({
  getHostSourceTypes: m.types,
  getHostSources: m.list,
  previewHostSource: m.preview,
  saveHostSource: m.save,
  deleteHostSource: m.remove,
  syncHostSource: m.sync,
  hostSourceError: (error: { message?: unknown; field?: string }) => ({
    message: typeof error.message === "object" ? error.message : null,
    field: error.field ?? null,
  }),
}));
vi.mock("@/components/surface/surface-hooks", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useConfirm: () => m.confirm,
}));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => m.mobile }));
vi.mock("@/jobs", () => ({ useAppJobs: () => m.jobs }));
vi.mock("@/shell/controller/shell-context", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...(await import("../../shell/mock-shell")).mockShellContext(() => ({
    hosts: { list: m.hosts },
  })),
}));
vi.mock("@/hooks/useSshAuthProviders", () => ({
  useSshAuthProviders: () => ({
    providers: ["credential", "password", "tailscale", "none"].map((type) => ({
      type,
      labelKey: `auth.${type}`,
      available: true,
    })),
  }),
}));
vi.mock("@/hosts/editor/use-credential-options", () => ({
  useCredentialOptions: () =>
    m.noCredentials
      ? []
      : [
          { id: "5", name: "key", username: "root" },
          { id: "6", name: "nameless", username: "" },
        ],
}));
vi.mock("@/hosts/editor/use-folder-options", () => ({
  useFolderOptions: () => ({ folderPaths: [], folderMeta: new Map() }),
}));
vi.mock("@/hosts/FolderPathPicker", () => ({
  FolderPathPicker: (props: {
    value: string;
    onChange: (value: string) => void;
  }) => (
    <input
      aria-label="folder"
      value={props.value}
      onChange={(event) => props.onChange(event.target.value)}
    />
  ),
}));
vi.mock("@/hosts/HostParentPicker", () => ({
  HostParentPicker: (props: {
    value: string;
    onChange: (value: string) => void;
  }) => (
    <input
      aria-label="host"
      value={props.value}
      onChange={(event) => props.onChange(event.target.value)}
    />
  ),
}));
vi.mock("@/components/form-fields", async (original) => ({
  ...(await original<object>()),
  // The real one is a popup, tested on its own.
  SelectField: (props: {
    label: string;
    value: string;
    hint?: string;
    options: { value: string; label: string }[];
    onChange: (value: string) => void;
  }) => (
    <label>
      {props.label}
      <select
        value={props.value}
        onChange={(event) => props.onChange(event.target.value)}
      >
        <option value="" />
        {props.options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      {props.hint}
    </label>
  ),
}));

import { SourcesView } from "@/hosts/sources/SourcesView";
import type { SourcesRequest } from "@/hosts/page-requests";

const fake: SourceTypeInfo = {
  id: "fake",
  nameKey: "fake.name",
  defaultUsername: "ec2-user",
  parentLabelKey: "fake.region",
  fields: [
    {
      key: "url",
      kind: "text",
      labelKey: "fake.url",
      required: true,
      bindsSecrets: true,
    },
    { key: "token", kind: "secret", labelKey: "fake.token", required: true },
    { key: "extra", kind: "switch", labelKey: "fake.extra", advanced: true },
  ],
};
const cloud: SourceTypeInfo = {
  id: "cloud",
  nameKey: "cloud.name",
  defaultUsername: "ec2-user",
  parentLabelKey: null,
  fields: [
    {
      key: "key",
      kind: "secret",
      multiline: true,
      labelKey: "cloud.key",
      hintKey: "cloud.keyHint",
      required: true,
    },
    {
      key: "service",
      kind: "select",
      labelKey: "cloud.service",
      required: true,
      default: "ec2",
      options: [
        { value: "ec2", labelKey: "ec2" },
        { value: "both", labelKey: "both" },
      ],
    },
  ],
};
const viaHost: SourceTypeInfo = {
  id: "via",
  nameKey: "via.name",
  defaultUsername: "root",
  parentLabelKey: null,
  fields: [
    { key: "hostId", kind: "host", labelKey: "via.host", required: true },
  ],
};
const source = (extra: Partial<HostSourceInfo> = {}): HostSourceInfo => ({
  id: 1,
  type: "fake",
  name: "Lab",
  config: { url: "https://x" },
  savedSecrets: ["token"],
  authType: "credential",
  credentialId: 5,
  username: "",
  folder: "",
  placement: "folder",
  keepInSync: true,
  intervalMinutes: 45,
  onGone: "keep",
  lastSyncAt: "2026-12-20T10:00:00Z",
  lastStatus: "ok",
  lastError: null,
  running: false,
  available: true,
  hosts: 3,
  gone: 0,
  ...extra,
});
const machines = [
  {
    id: "a",
    name: "alpha",
    address: "10.0.0.1",
    system: "linux",
    state: null,
    parent: null,
    hostId: null,
    hostName: null,
    optional: false,
    status: "new",
  },
  {
    id: "b",
    name: "beta",
    address: "10.0.0.2",
    system: null,
    state: null,
    parent: null,
    hostId: null,
    hostName: null,
    optional: false,
    status: "skipped",
  },
];

const onClose = vi.fn();
const show = (request: SourcesRequest = { view: "list" }) =>
  render(<SourcesView request={request} onClose={onClose} />);
const menu = (name: string) => {
  fireEvent.contextMenu(screen.getByText(name));
};
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => {
  vi.clearAllMocks();
  m.mobile = false;
  m.noCredentials = false;
  m.jobs = [];
  m.hosts = [{ id: "7", name: "pve" } as Host];
  m.types.mockResolvedValue([fake, viaHost]);
  m.list.mockResolvedValue({ linked: false, sources: [source()] });
  m.preview.mockResolvedValue({ folder: "Lab one", machines });
  m.save.mockResolvedValue(source());
});
afterEach(cleanup);

describe("the list", () => {
  it.each([
    [{}, "hostSources.inSync"],
    [{ keepInSync: false }, "hostSources.ok"],
    [{ running: true }, "hostSources.syncing"],
    [{ available: false }, "hostSources.off"],
    [{ gone: 2 }, "hostSources.goneCount 2"],
    [{ lastStatus: null, lastSyncAt: null }, "hostSources.never"],
    [{ lastStatus: "error" }, "hostSources.error.failed"],
    [{ lastStatus: "error", lastError: { key: "fake.denied" } }, "fake.denied"],
  ] as Array<[Partial<HostSourceInfo>, string]>)(
    "shows the state of %o",
    async (extra, text) => {
      m.list.mockResolvedValue({ linked: false, sources: [source(extra)] });
      show();
      expect(await screen.findByText(text)).toBeTruthy();
      expect(screen.getByText("fake.name")).toBeTruthy();
    },
  );

  it("syncs one now and says when it cannot", async () => {
    show();
    await screen.findByText("Lab");
    menu("Lab");
    fireEvent.click(await screen.findByText("hostSources.syncNow"));
    await waitFor(() => expect(m.sync).toHaveBeenCalledWith(1));
    await waitFor(() => expect(m.list).toHaveBeenCalledTimes(2));
    m.sync.mockRejectedValueOnce({});
    menu("Lab");
    fireEvent.click(await screen.findByText("hostSources.syncNow"));
    await waitFor(() =>
      expect(m.toast).toHaveBeenCalledWith("hostSources.syncFailed Lab"),
    );
  });

  it("asks before it removes one", async () => {
    show();
    await screen.findByText("Lab");
    m.confirm.mockResolvedValueOnce(false);
    menu("Lab");
    fireEvent.click(await screen.findByText("common.remove"));
    await waitFor(() => expect(m.confirm).toHaveBeenCalled());
    expect(m.remove).not.toHaveBeenCalled();
    menu("Lab");
    fireEvent.click(await screen.findByText("common.remove"));
    await waitFor(() => expect(m.remove).toHaveBeenCalledWith(1));
  });

  it("reads again when a sync job ends", async () => {
    m.jobs = [{ id: "j", kind: "host-source", state: "running" }];
    const view = show();
    await screen.findByText("Lab");
    m.jobs = [{ id: "j", kind: "host-source", state: "done" }];
    view.rerender(<SourcesView request={{ view: "list" }} onClose={onClose} />);
    await waitFor(() => expect(m.list).toHaveBeenCalledTimes(2));
  });

  it("keeps the newest answer when an older one is slower", async () => {
    let answer: (value: unknown) => void = () => {};
    m.list.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const view = show();
    m.jobs = [{ id: "1", kind: "host-source", state: "done" }];
    view.rerender(<SourcesView request={{ view: "list" }} onClose={onClose} />);
    await screen.findByText("Lab");
    await act(async () =>
      answer({ linked: false, sources: [source({ name: "Old" })] }),
    );
    expect(screen.queryByText("Old")).toBeNull();
    expect(screen.getByText("Lab")).toBeTruthy();
  });

  it("waits for the names the server sends", async () => {
    let loaded: () => void = () => {};
    m.strings = new Promise<void>((resolve) => (loaded = resolve));
    show();
    await act(async () => {});
    expect(screen.queryByText("fake.name")).toBeNull();
    await act(async () => loaded());
    expect(screen.getByText("fake.name")).toBeTruthy();
  });

  it("says when a shown list could not be read again", async () => {
    show();
    await screen.findByText("Lab");
    m.list.mockRejectedValueOnce(new Error("down"));
    menu("Lab");
    fireEvent.click(await screen.findByText("hostSources.syncNow"));
    await waitFor(() =>
      expect(m.toast).toHaveBeenCalledWith("hostSources.loadFailed"),
    );
  });

  it("offers to add the first one", async () => {
    m.list.mockResolvedValue({ linked: false, sources: [] });
    show();
    expect(await screen.findByText("hostSources.none")).toBeTruthy();
    expect(
      screen.getAllByRole("button", { name: "hostSources.add" }).length,
    ).toBeGreaterThan(0);
  });

  it("adds nothing on a linked desktop, where the server syncs", async () => {
    m.list.mockResolvedValue({ linked: true, sources: [] });
    show();
    expect(await screen.findByText("hostSources.linked")).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "hostSources.add" }),
    ).toBeNull();
  });

  it("says when it could not be read", async () => {
    m.list.mockRejectedValue(new Error("no"));
    show();
    expect(await screen.findByText("hostSources.loadFailed")).toBeTruthy();
  });

  it("goes back to the hosts", async () => {
    show();
    await screen.findByText("Lab");
    fireEvent.click(screen.getByText("common.back"));
    expect(onClose).toHaveBeenCalled();
  });
});

describe("adding one", () => {
  const add = async () => {
    show();
    await screen.findByText("Lab");
    fireEvent.click(screen.getAllByText("hostSources.add")[0]);
  };

  it("starts with the type, then finds machines and imports the picked ones", async () => {
    await add();
    expect(screen.queryByText("hostSources.machines")).toBeNull();
    type("hostSources.type", "fake");
    type("fake.url", "https://lab");
    fireEvent.change(document.querySelector("input[type=password]")!, {
      target: { value: "s3cret" },
    });
    type("hostSources.name", " Mine ");
    fireEvent.click(screen.getByText("hostSources.read"));
    expect(await screen.findByText("alpha")).toBeTruthy();
    expect(m.preview).toHaveBeenCalledWith({
      type: "fake",
      name: "Mine",
      config: { url: "https://lab", token: "s3cret" },
    });
    expect(screen.getByText(/hostSources.folderHint Lab one/)).toBeTruthy();
    // No login picked yet.
    const save = () =>
      screen.getByRole("button", {
        name: /hostSources.importCount 1/,
      }) as HTMLButtonElement;
    expect(save().disabled).toBe(true);
    type("hosts.credential", "5");
    type("hostSources.gone.label", "tag");
    fireEvent.click(save());
    await waitFor(() =>
      expect(m.save).toHaveBeenCalledWith(
        null,
        expect.objectContaining({
          type: "fake",
          name: "Mine",
          authType: "credential",
          credentialId: 5,
          placement: "folder",
          keepInSync: true,
          intervalMinutes: 60,
          onGone: "tag",
          picks: ["a"],
        }),
      ),
    );
    // Back on the list.
    expect(await screen.findByText("hostSources.title")).toBeTruthy();
  });

  it("is named after its type when no name is given", async () => {
    await add();
    type("hostSources.type", "fake");
    type("fake.url", "https://lab");
    fireEvent.change(document.querySelector("input[type=password]")!, {
      target: { value: "s3cret" },
    });
    type("hosts.credential", "5");
    fireEvent.click(screen.getByText("common.save"));
    await waitFor(() =>
      expect(m.save).toHaveBeenCalledWith(
        null,
        expect.objectContaining({ name: "fake.name" }),
      ),
    );
  });

  it("starts without a login when none is saved", async () => {
    m.noCredentials = true;
    await add();
    type("hostSources.type", "fake");
    const login = screen.getByLabelText(/^hostSources\.login/);
    expect((login as HTMLSelectElement).value).toBe("none");
    expect(screen.queryByLabelText("hosts.credential")).toBeNull();
  });

  it("does not offer a login that needs a secret on every host", async () => {
    await add();
    type("hostSources.type", "fake");
    const login = screen.getByLabelText("hostSources.login");
    expect([...login.querySelectorAll("option")].map((o) => o.value)).toEqual([
      "",
      "credential",
      "tailscale",
      "none",
    ]);
    type("hostSources.login", "tailscale");
    type("hosts.username", "ops");
    expect(screen.queryByLabelText("hosts.credential")).toBeNull();
  });

  it("takes a key file as text and starts a choice on its default", async () => {
    m.types.mockResolvedValue([cloud]);
    await add();
    expect(screen.getByText("cloud.keyHint")).toBeTruthy();
    expect(
      (screen.getByLabelText("cloud.service") as HTMLSelectElement).value,
    ).toBe("ec2");
    const read = () =>
      screen.getByRole("button", {
        name: "hostSources.read",
      }) as HTMLButtonElement;
    expect(read().disabled).toBe(true);
    fireEvent.change(document.querySelector("textarea")!, {
      target: { value: "line one\nline two" },
    });
    expect(read().disabled).toBe(false);
    fireEvent.click(read());
    await waitFor(() =>
      expect(m.preview).toHaveBeenCalledWith(
        expect.objectContaining({ config: { key: "line one\nline two" } }),
      ),
    );
  });

  it("asks for a login name when the credential has none", async () => {
    m.types.mockResolvedValue([cloud]);
    await add();
    fireEvent.change(document.querySelector("textarea")!, {
      target: { value: "key" },
    });
    type("hostSources.name", "Prod");
    type("hosts.credential", "5");
    expect(screen.queryByLabelText("hosts.username")).toBeNull();
    type("hosts.credential", "6");
    expect(
      (screen.getByLabelText("hosts.username") as HTMLInputElement).placeholder,
    ).toBe("ec2-user");
    fireEvent.click(screen.getByText("common.save"));
    await waitFor(() =>
      expect(m.save).toHaveBeenCalledWith(
        null,
        expect.objectContaining({ credentialId: 6, username: "ec2-user" }),
      ),
    );
  });

  it("drops what it found when a field changes", async () => {
    await add();
    type("hostSources.type", "via");
    type("host", "7");
    expect(await screen.findByText("alpha")).toBeTruthy();
    // Named after the host.
    expect(
      (screen.getByLabelText("hostSources.name") as HTMLInputElement).value,
    ).toBe("pve");
    type("host", "");
    expect(screen.queryByText("alpha")).toBeNull();
  });

  it("forgets the answer to an older question", async () => {
    let answer: (value: unknown) => void = () => {};
    m.preview.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    await add();
    type("hostSources.type", "via");
    type("host", "7");
    type("host", "");
    await act(async () => answer({ folder: "", machines }));
    expect(screen.queryByText("alpha")).toBeNull();
  });

  it("shows why it could not read or save, at the field", async () => {
    m.preview.mockRejectedValueOnce({ message: { key: "fake.denied" } });
    await add();
    type("hostSources.type", "via");
    type("host", "7");
    expect(await screen.findByText("fake.denied")).toBeTruthy();
    type("hosts.credential", "5");
    m.save.mockRejectedValueOnce({ field: "name" });
    fireEvent.click(screen.getByText("common.save"));
    expect(await screen.findByText("hostSources.checkFields")).toBeTruthy();
    expect(screen.getByText("hostSources.checkField")).toBeTruthy();
    m.save.mockRejectedValueOnce({});
    fireEvent.click(screen.getByText("common.save"));
    expect(await screen.findByText("hostSources.saveFailed")).toBeTruthy();
  });

  it("opens filled in from a host's own screen, and goes back there", async () => {
    show({ view: "add", type: "via", config: { hostId: 7 } });
    expect(await screen.findByText("alpha")).toBeTruthy();
    expect(m.preview).toHaveBeenCalledWith(
      expect.objectContaining({ type: "via", config: { hostId: 7 } }),
    );
    fireEvent.click(screen.getByText("common.cancel"));
    expect(onClose).toHaveBeenCalled();
  });
});

describe("changing one", () => {
  it("keeps the saved secret and leaves the picks alone", async () => {
    show({ view: "edit", sourceId: 1 });
    expect(await screen.findByText("hostSources.editTitle Lab")).toBeTruthy();
    expect(screen.getByText("hostSources.secretSaved")).toBeTruthy();
    expect(screen.getByText(/hostSources.folderHintUnread/)).toBeTruthy();
    // An interval the list does not have still shows.
    expect(
      (screen.getByLabelText("hostSources.interval") as HTMLSelectElement)
        .value,
    ).toBe("45");
    expect(screen.queryByLabelText("hostSources.type")).toBeNull();
    type("folder", "Prod");
    type("hostSources.placement.label fake.region", "group");
    fireEvent.click(screen.getByText("common.save"));
    await waitFor(() => expect(m.save).toHaveBeenCalled());
    const [id, input] = m.save.mock.calls[0];
    expect(id).toBe(1);
    expect(input).toMatchObject({
      folder: "Prod",
      placement: "group",
      config: { url: "https://x" },
    });
    expect(input.picks).toBeUndefined();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("asks for the secret again when the server changes", async () => {
    show({ view: "edit", sourceId: 1 });
    expect(await screen.findByText("hostSources.secretSaved")).toBeTruthy();
    type("fake.url", "https://other");
    expect(screen.queryByText("hostSources.secretSaved")).toBeNull();
    fireEvent.click(screen.getByText("common.save"));
    expect(m.save).not.toHaveBeenCalled();
    type("fake.url", "https://x ");
    expect(screen.getByText("hostSources.secretSaved")).toBeTruthy();
  });

  it("shows the list when the source is gone", async () => {
    show({ view: "edit", sourceId: 9 });
    expect(await screen.findByText("hostSources.title")).toBeTruthy();
  });
});
