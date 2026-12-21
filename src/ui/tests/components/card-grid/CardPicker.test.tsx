import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import {
  CardPicker,
  type CardPickerEntry,
} from "../../../components/card-grid/CardPicker";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

afterEach(cleanup);

const entry = (group: string, title: string): CardPickerEntry => ({
  id: `${group}-${title}`,
  title,
  group,
  kind: "card",
});

describe("CardPicker", () => {
  it("keeps a few groups open", () => {
    render(
      <CardPicker
        entries={[entry("Docker", "Containers"), entry("Alerts", "Firing")]}
        onAdd={() => {}}
      />,
    );
    expect(screen.getByText("Containers")).toBeTruthy();
    expect(screen.getByText("Firing")).toBeTruthy();
  });

  it("shows only card names while keeping descriptions searchable", () => {
    render(
      <CardPicker
        entries={[
          entry("Dashboard", "Fleet"),
          { ...entry("Info", "Clock"), description: "Shows the time" },
        ]}
        onAdd={() => {}}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Clock" }).getAttribute("title"),
    ).toBe("Shows the time");
    expect(screen.queryByText("Shows the time")).toBeNull();
    fireEvent.change(screen.getByLabelText("tileGrid.search"), {
      target: { value: "time" },
    });
    expect(screen.getByRole("button", { name: "Clock" })).toBeTruthy();
    expect(screen.queryByText("Fleet")).toBeNull();
  });

  it("folds every group when there are many, and opens one on click", () => {
    const groups = ["A", "B", "C", "D", "E"];
    render(
      <CardPicker
        entries={groups.map((group) => entry(group, `${group} card`))}
        onAdd={() => {}}
      />,
    );
    for (const group of groups)
      expect(screen.queryByText(`${group} card`)).toBeNull();
    fireEvent.click(screen.getByText("C"));
    expect(screen.getByText("C card")).toBeTruthy();
    expect(screen.queryByText("D card")).toBeNull();
  });

  it("shows every match while searching", () => {
    const groups = ["A", "B", "C", "D", "E"];
    render(
      <CardPicker
        entries={groups.map((group) => entry(group, `${group} card`))}
        onAdd={() => {}}
      />,
    );
    fireEvent.change(screen.getByLabelText("tileGrid.search"), {
      target: { value: "card" },
    });
    for (const group of groups)
      expect(screen.getByText(`${group} card`)).toBeTruthy();
  });
});
