import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("react-i18next", async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>();
  const merged: Record<string, unknown> = { ...original };
  const factories: Array<
    (importOriginal: <T = Record<string, unknown>>() => Promise<T>) => unknown
  > = [
    () => ({
      useTranslation: () => ({ t: (key: string) => key }),
    }),
  ];
  for (const factory of factories) {
    Object.assign(
      merged,
      await factory((async () => ({ ...merged })) as never),
    );
  }
  return merged;
});
vi.mock("@/app-api", async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>();
  const merged: Record<string, unknown> = { ...original };
  const factories: Array<
    (importOriginal: <T = Record<string, unknown>>() => Promise<T>) => unknown
  > = [
    () => ({
      useTranslation: () => ({ t: (key: string) => key }),
    }),
  ];
  for (const factory of factories) {
    Object.assign(
      merged,
      await factory((async () => ({ ...merged })) as never),
    );
  }
  return merged;
});

import { ManageList } from "@/features/classic-layout/manage/ManageList";
import { type Credential, type Host } from "@/types/ui-types";

afterEach(cleanup);

const hosts = [
  { id: "1", name: "web-01", ip: "10.0.0.1", folder: "Prod", tags: [] },
  { id: "2", name: "db-01", ip: "10.0.0.2", folder: "Prod", tags: ["sql"] },
] as unknown as Host[];
const credentials = [
  { id: "c1", name: "deploy", username: "ci", folder: "Keys" },
] as Credential[];

function renderList(overrides: Partial<Parameters<typeof ManageList>[0]> = {}) {
  const props = {
    editing: false,
    mode: "credentials" as const,
    onMode: vi.fn(),
    hosts,
    credentials,
    canEditInstanceDefaults: false,
    isOnline: () => false,
    selectedKey: null,
    onPickHost: vi.fn(),
    onPickCredential: vi.fn(),
    onPickDefaults: vi.fn(),
    onAdd: vi.fn(),
    ...overrides,
  };
  render(<ManageList {...props} />);
  return props;
}

describe("ManageList", () => {
  it("lists credentials under their folder and picks one", () => {
    const props = renderList();
    expect(screen.getByText("Keys")).toBeTruthy();
    fireEvent.click(screen.getByText("deploy"));
    expect(props.onPickCredential).toHaveBeenCalledWith(credentials[0]);
  });

  it("filters by username as well as name", () => {
    renderList();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "ci" } });
    expect(screen.queryByText("web-01")).toBeNull();
    expect(screen.getByText("deploy")).toBeTruthy();
  });

  it("switches mode and adds", () => {
    const props = renderList({ mode: "hosts" });
    fireEvent.click(screen.getByText("nav.credentials"));
    expect(props.onMode).toHaveBeenCalledWith("credentials");
    expect(screen.queryByLabelText("hosts.addHost")).toBeNull();
    const creds = renderList({ mode: "credentials" });
    fireEvent.click(screen.getByLabelText("manage.addCredential"));
    expect(creds.onAdd).toHaveBeenCalled();
  });

  it("opens folders that appear after the list loads", () => {
    const props = {
      editing: false,
      mode: "credentials" as const,
      onMode: vi.fn(),
      credentials,
      canEditInstanceDefaults: false,
      isOnline: () => false,
      selectedKey: null,
      onPickHost: vi.fn(),
      onPickCredential: vi.fn(),
      onPickDefaults: vi.fn(),
      onAdd: vi.fn(),
    };
    const { rerender } = render(
      <ManageList {...props} hosts={hosts} credentials={[]} />,
    );
    rerender(<ManageList {...props} hosts={hosts} />);
    expect(screen.getByText("deploy")).toBeTruthy();
  });

  it("lists levels of defaults", () => {
    const props = renderList({ mode: "defaults" });
    fireEvent.click(screen.getByText("hostDefaults.titleUser"));
    expect(props.onPickDefaults).toHaveBeenCalledWith(
      expect.objectContaining({ level: "user" }),
    );
    expect(screen.getByText("Prod")).toBeTruthy();
  });
});
