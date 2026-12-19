import * as React from "react";
import { HomeIcon, ServerIcon, SyncIcon } from "@/components/icons";
import { AddButton, Button, IconButton } from "@/components/button";
import { Card } from "@/components/card";
import { CardGrid, type TileSlot } from "@/components/card-grid";
import { EmptyState } from "@/components/empty-state";
import { CardsLayout } from "@/components/layouts/layouts";
import { LoadingState } from "@/components/loading-state";
import { Meter } from "@/components/meter";
import type { GalleryOpen } from "./component-sections";

type State = "full" | "empty" | "loading" | "error";

const START: TileSlot[] = [
  { id: "cpu", x: 0, y: 0, w: 4, h: 180 },
  { id: "memory", x: 4, y: 0, w: 4, h: 180 },
  { id: "disk", x: 8, y: 0, w: 4, h: 180 },
  { id: "loading", x: 0, y: 1, w: 4, h: 160 },
  { id: "empty", x: 4, y: 1, w: 4, h: 160 },
  { id: "error", x: 8, y: 1, w: 4, h: 160 },
  { id: "alerts", x: 0, y: 2, w: 12, h: null },
];

const METERS: Record<string, number> = { cpu: 23, memory: 71, disk: 94 };

function renderCard(id: string) {
  if (id in METERS)
    return (
      <Card
        className="h-full"
        title={id === "cpu" ? "CPU" : id[0].toUpperCase() + id.slice(1)}
        icon={<ServerIcon />}
        actions={
          <IconButton label="Refresh">
            <SyncIcon />
          </IconButton>
        }
      >
        <div className="flex flex-col gap-2">
          <span className="text-title">{METERS[id]}%</span>
          <Meter percent={METERS[id]} label={id} />
        </div>
      </Card>
    );
  if (id === "loading")
    return <Card className="h-full" title="Loading card" loading />;
  if (id === "empty")
    return <Card className="h-full" title="Empty card" empty="No data yet" />;
  if (id === "error")
    return (
      <Card
        className="h-full"
        title="Error card"
        error="Could not reach the host"
      />
    );
  if (id !== "alerts")
    return (
      <Card className="h-full" title={id}>
        <span className="text-fg-dim">Added from the list</span>
      </Card>
    );
  return (
    <Card
      title="Alerts"
      actions={<AddButton compact label="Add rule" />}
      footer={
        <>
          <Button variant="ghost">Mark all read</Button>
          <Button>Open alerts</Button>
        </>
      }
    >
      <span>Disk on web-1 is 94% full</span>
    </Card>
  );
}

/** Layout d with the one card grid: every card state, and edit mode. */
export function CardsSample({
  state,
  open,
}: {
  state: State;
  open: GalleryOpen;
}) {
  const [slots, setSlots] = React.useState(START);
  const [editing, setEditing] = React.useState(open === "edit");
  return (
    <CardsLayout
      actions={
        <Button
          variant={editing ? "primary" : "normal"}
          onClick={() => setEditing(!editing)}
        >
          {editing ? "Done" : "Edit"}
        </Button>
      }
    >
      {state === "loading" ? (
        <LoadingState />
      ) : state === "empty" ? (
        <EmptyState icon={HomeIcon} title="No cards yet" />
      ) : state === "error" ? (
        <div role="alert" className="p-6 text-error">
          Could not load the cards
        </div>
      ) : (
        <CardGrid
          slots={slots}
          editMode={editing}
          renderCard={renderCard}
          cardLabel={(id) => id}
          onChange={setSlots}
          pickerEntries={[
            { id: "swap", title: "Swap", group: "Cards", kind: "card" },
            { id: "net", title: "Network", group: "Cards", kind: "chart" },
          ]}
          onAdd={(entry) =>
            setSlots((current) => [
              ...current,
              { id: entry.id, x: 0, y: 1_000_000, w: 4, h: 160 },
            ])
          }
        />
      )}
    </CardsLayout>
  );
}
