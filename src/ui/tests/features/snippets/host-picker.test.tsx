import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options
        ? `${key.replace("features.snippets.", "")} ${Object.values(options).join(" ")}`
        : key.replace("features.snippets.", ""),
  }),
}));

import { HostPickerView } from "@/components/host-picker";
import { folderState } from "@/components/host-groups";
import { groupHosts } from "@/components/host-groups";

const HOSTS = [
  { id: "1", name: "web-01", ip: "10.0.0.11", folder: "Production" },
  { id: "2", name: "web-02", ip: "10.0.0.12", folder: "Production" },
  { id: "3", name: "pi", ip: "192.168.1.40", folder: "Lab" },
  { id: "4", name: "nas", ip: "192.168.1.10" },
];

function Picker({
  start = [],
  onChange = () => {},
}: {
  start?: number[];
  onChange?: (ids: number[]) => void;
}) {
  const [value, setValue] = useState(start);
  return (
    <HostPickerView
      hosts={HOSTS}
      value={value}
      label="Hosts"
      onChange={(ids) => {
        setValue(ids);
        onChange(ids);
      }}
    />
  );
}

const sorted = (ids: number[]) => [...ids].sort((a, b) => a - b);

describe("groupHosts", () => {
  it("puts hosts with no folder first, then folders by name", () => {
    const groups = groupHosts(HOSTS, "");
    expect(groups.map((group) => group.folder)).toEqual([
      "",
      "Lab",
      "Production",
    ]);
    expect(groups[2].hosts.map((host) => host.id)).toEqual([1, 2]);
  });

  it("matches the name, address or folder", () => {
    expect(groupHosts(HOSTS, "192.168").flatMap((g) => g.hosts)).toHaveLength(
      2,
    );
    expect(groupHosts(HOSTS, "prod")[0].hosts).toHaveLength(2);
    expect(groupHosts(HOSTS, "nothing")).toEqual([]);
  });
});

describe("folderState", () => {
  it("is checked, empty or partly checked", () => {
    expect(folderState([1, 2], new Set([1, 2]))).toBe(true);
    expect(folderState([1, 2], new Set())).toBe(false);
    expect(folderState([1, 2], new Set([2]))).toBe("indeterminate");
  });
});

describe("HostPickerView", () => {
  it("picks a host by its row and counts what is picked", () => {
    const onChange = vi.fn();
    render(<Picker onChange={onChange} />);
    fireEvent.click(screen.getByText("nas"));
    expect(onChange).toHaveBeenLastCalledWith([4]);
    expect(screen.getByText("picker.count 1 4")).toBeTruthy();
  });

  it("picks and clears a whole folder from its box", () => {
    const onChange = vi.fn();
    render(<Picker start={[1]} onChange={onChange} />);
    const box = screen.getByRole("checkbox", {
      name: "picker.folder Production",
    });
    expect(box.getAttribute("data-state")).toBe("indeterminate");
    fireEvent.click(box);
    expect(sorted(onChange.mock.calls.at(-1)![0])).toEqual([1, 2]);
    fireEvent.click(
      screen.getByRole("checkbox", { name: "picker.folder Production" }),
    );
    expect(onChange).toHaveBeenLastCalledWith([]);
  });

  it("searches and selects only the hosts shown", () => {
    const onChange = vi.fn();
    render(<Picker onChange={onChange} />);
    fireEvent.change(screen.getByPlaceholderText("searchHosts"), {
      target: { value: "web" },
    });
    expect(screen.queryByText("nas")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "picker.selectShown" }));
    expect(sorted(onChange.mock.calls.at(-1)![0])).toEqual([1, 2]);
    fireEvent.change(screen.getByPlaceholderText("searchHosts"), {
      target: { value: "zzz" },
    });
    expect(screen.getByText("picker.noMatches")).toBeTruthy();
  });

  it("selects all and clears", () => {
    const onChange = vi.fn();
    render(<Picker onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "picker.selectAll" }));
    expect(sorted(onChange.mock.calls.at(-1)![0])).toEqual([1, 2, 3, 4]);
    expect(
      (
        screen.getByRole("button", {
          name: "picker.selectAll",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "clearTargetHosts" }));
    expect(onChange).toHaveBeenLastCalledWith([]);
  });

  it("collapses a folder from its header", () => {
    render(<Picker />);
    const list = screen.getByRole("group", { name: "Hosts" });
    expect(within(list).getByText("pi")).toBeTruthy();
    fireEvent.click(within(list).getByText("Lab"));
    expect(within(list).queryByText("pi")).toBeNull();
  });

  it("draws only the rows in view of a long list but picks all of it", () => {
    const onChange = vi.fn();
    const many = Array.from({ length: 5000 }, (_, i) => ({
      id: String(i + 1),
      name: `host-${i}`,
      ip: `10.0.${i >> 8}.${i & 255}`,
      folder: i % 2 ? "Lab" : "",
    }));
    render(
      <HostPickerView
        hosts={many}
        value={[]}
        label="Hosts"
        onChange={onChange}
      />,
    );
    const list = screen.getByRole("group", { name: "Hosts" });
    expect(list.querySelectorAll("[data-slot=list-row]").length).toBeLessThan(
      100,
    );
    expect(within(list).getByText("Lab")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "picker.selectAll" }));
    expect(onChange.mock.calls[0][0]).toHaveLength(5000);
  });
});
