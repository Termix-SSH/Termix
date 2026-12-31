import { afterEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

const grid = vi.hoisted(() => ({
  props: null as null | {
    onSettings?: (id: string) => void;
    onChange: (slots: unknown[]) => void;
    gap?: number;
  },
}));

vi.mock("@/components/card-grid/grid", () => ({
  GridCanvas: (props: NonNullable<typeof grid.props>) => {
    grid.props = props;
    return <div data-testid="grid" />;
  },
}));
vi.mock("@/components/card-grid/CardPicker", () => ({
  CardPicker: ({
    entries,
    onAdd,
    onClose,
  }: {
    entries: { id: string; title: string }[];
    onAdd: (entry: { id: string; title: string }) => void;
    onClose: () => void;
  }) => (
    <div data-testid="picker">
      {entries.map((entry) => (
        <button key={entry.id} type="button" onClick={() => onAdd(entry)}>
          {entry.title}
        </button>
      ))}
      <button type="button" onClick={onClose}>
        close
      </button>
    </div>
  ),
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

import { CardGrid } from "@/components/card-grid";

afterEach(() => {
  cleanup();
  grid.props = null;
});

const slots = [{ id: "cpu", x: 0, y: 0, w: 4, h: null }];
const entries = [
  { id: "cpu", title: "CPU", group: "Cards", kind: "chart" as const },
  { id: "disk", title: "Disk", group: "Cards", kind: "chart" as const },
];

describe("CardGrid", () => {
  it("adds from the picker and brings a closed picker back", async () => {
    const onAdd = vi.fn();
    render(
      <CardGrid
        slots={slots}
        editMode
        renderCard={(id) => id}
        cardLabel={(id) => id}
        onChange={vi.fn()}
        pickerEntries={entries}
        onAdd={onAdd}
        addLabel="Add a card"
      />,
    );
    fireEvent.click(await screen.findByText("Disk"));
    expect(onAdd).toHaveBeenCalledWith(entries[1]);
    fireEvent.click(screen.getByText("close"));
    expect(screen.queryByTestId("picker")).toBeNull();
    fireEvent.click(screen.getByText("Add a card"));
    expect(screen.getByTestId("picker")).toBeInTheDocument();
  });

  it("opens and closes a card's settings pane", () => {
    render(
      <CardGrid
        slots={slots}
        editMode
        renderCard={(id) => id}
        cardLabel={(id) => id}
        onChange={vi.fn()}
        renderSettings={(id, close) => (
          <button type="button" onClick={close}>
            settings {id}
          </button>
        )}
      />,
    );
    expect(screen.queryByTestId("picker")).toBeNull();
    act(() => grid.props?.onSettings?.("cpu"));
    fireEvent.click(screen.getByText("settings cpu"));
    expect(screen.queryByText("settings cpu")).toBeNull();
    act(() => grid.props?.onSettings?.("gone"));
    expect(screen.queryByText(/settings/)).toBeNull();
  });

  it("shows no edit parts outside edit mode", () => {
    render(
      <CardGrid
        slots={slots}
        editMode={false}
        renderCard={(id) => id}
        cardLabel={(id) => id}
        onChange={vi.fn()}
        pickerEntries={entries}
        onAdd={vi.fn()}
      />,
    );
    expect(screen.queryByTestId("picker")).toBeNull();
    expect(grid.props?.onSettings).toBeUndefined();
    expect(grid.props?.gap).toBeUndefined();
  });
});
