import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import type { SourceMachineInfo } from "@/types/host-sources";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params ? `${key} ${Object.values(params).join("/")}` : key,
  }),
}));

import { MachineList } from "@/hosts/sources/MachineList";
import { newMachines } from "@/hosts/sources/new-machines";

const machine = (
  id: string,
  extra: Partial<SourceMachineInfo> = {},
): SourceMachineInfo => ({
  id,
  name: `vm-${id}`,
  address: null,
  system: "linux",
  state: "running",
  parent: "node1",
  hostId: null,
  hostName: null,
  optional: false,
  status: "new",
  ...extra,
});

let picked: ReadonlySet<string> = new Set();
function show(machines: SourceMachineInfo[]) {
  function Harness() {
    const [value, setValue] = useState<ReadonlySet<string>>(
      new Set(newMachines(machines).map(({ id }) => id)),
    );
    picked = value;
    return (
      <MachineList machines={machines} picked={value} onChange={setValue} />
    );
  }
  return render(<Harness />);
}
afterEach(cleanup);

it("picks the new machines, not the ones left out before", () => {
  show([machine("1"), machine("2", { status: "skipped" })]);
  expect([...picked]).toEqual(["1"]);
  expect(screen.getByText("hostSources.leftOut")).toBeTruthy();
  fireEvent.click(screen.getByText("vm-2"));
  expect([...picked]).toEqual(["1", "2"]);
  fireEvent.click(screen.getByText("vm-1"));
  expect([...picked]).toEqual(["2"]);
});

it("lists an optional machine without picking it", () => {
  show([machine("1"), machine("2", { optional: true })]);
  expect([...picked]).toEqual(["1"]);
  fireEvent.click(screen.getByText("vm-2"));
  expect([...picked]).toEqual(["1", "2"]);
});

it("picks all of them and none of them with one row", () => {
  show([machine("1"), machine("2"), machine("3", { status: "elsewhere" })]);
  fireEvent.click(screen.getByText("hostSources.pickAll"));
  expect([...picked]).toEqual([]);
  fireEvent.click(screen.getByText("hostSources.pickAll"));
  expect([...picked]).toEqual(["1", "2"]);
});

it("says which host a machine is, and leaves those alone", () => {
  show([
    machine("1", { status: "linked", hostName: "web" }),
    machine("2", { status: "new", hostName: "db" }),
    machine("3", { status: "elsewhere" }),
  ]);
  expect(screen.getByText("hostSources.linkedTo web")).toBeTruthy();
  expect(screen.getByText("hostSources.willLink db")).toBeTruthy();
  expect(screen.getByText("hostSources.inOther")).toBeTruthy();
  fireEvent.click(screen.getByText("vm-1"));
  fireEvent.click(screen.getByText("vm-3"));
  expect([...picked]).toEqual(["2"]);
});

it("gets a search only when the list is long", () => {
  show([machine("1")]);
  expect(screen.queryByRole("searchbox")).toBeNull();
  cleanup();
  show(Array.from({ length: 14 }, (_, i) => machine(String(i + 10))));
  const search = screen.getByRole("searchbox");
  fireEvent.change(search, { target: { value: "vm-12" } });
  expect(screen.getByText("vm-12")).toBeTruthy();
  expect(screen.queryByText("vm-13")).toBeNull();
  fireEvent.change(search, { target: { value: "nothing" } });
  expect(screen.getByText("hostSources.noMatch")).toBeTruthy();
});

it("says when a source has no machines", () => {
  show([]);
  expect(screen.getByText("hostSources.noMachines")).toBeTruthy();
});
