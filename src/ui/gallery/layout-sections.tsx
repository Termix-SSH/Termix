import * as React from "react";
import { toast } from "sonner";
import {
  DownloadIcon,
  FilterIcon,
  GearIcon,
  KeyIcon,
  PersonIcon,
  PlusIcon,
  ServerIcon,
  SyncIcon,
  TerminalIcon,
} from "@/components/icons";
import { ActionBandForm } from "@/components/action-band";
import { AddButton, Button, IconButton } from "@/components/button";
import { EmptyState } from "@/components/empty-state";
import { ErrorLine, FormRow, SectionHeading } from "@/components/form-row";
import { Input } from "@/components/input";
import {
  FullLayout,
  ListDetailLayout,
  ShortFormLayout,
  SideList,
  TableLayout,
} from "@/components/layouts/layouts";
import { ListRow } from "@/components/list";
import { LoadingState } from "@/components/loading-state";
import { SearchBox } from "@/components/search-box";
import { Switch } from "@/components/switch";
import { CardsSample } from "./card-sections";
import {
  HostTable,
  Section,
  TreeSample,
  type GalleryOpen,
} from "./component-sections";

export type LayoutState = "full" | "empty" | "loading" | "error";

/** A fixed size box, so each layout shows the way it fills a tab. */
function Frame({ children }: { children: React.ReactNode }) {
  return (
    <div
      className="flex min-h-0 flex-col overflow-hidden rounded-card line-box"
      style={{ height: "calc(var(--tmx-row) * 15)" }}
    >
      {children}
    </div>
  );
}

function Problem({ what }: { what: string }) {
  return (
    <div className="flex flex-col items-start gap-2 p-4">
      <ErrorLine>Could not load {what}: the server said 500</ErrorLine>
      <Button>
        <SyncIcon />
        Try again
      </Button>
    </div>
  );
}

function stateBody(
  state: LayoutState,
  what: string,
  full: React.ReactNode,
  empty: React.ReactNode,
) {
  if (state === "loading") return <LoadingState />;
  if (state === "error") return <Problem what={what} />;
  if (state === "empty") return empty;
  return full;
}

function FullSample({
  state,
  open,
}: {
  state: LayoutState;
  open: GalleryOpen;
}) {
  const [side, setSide] = React.useState(open === "side");
  return (
    <FullLayout
      side={
        <SideList title="Snippets" open={side} onClose={() => setSide(false)}>
          {["Restart nginx", "Disk usage", "Tail syslog"].map((name) => (
            <ListRow
              key={name}
              icon={<TerminalIcon />}
              title={name}
              detail="Run on web-01"
            />
          ))}
        </SideList>
      }
    >
      {stateBody(
        state,
        "the terminal",
        <div className="flex min-h-0 flex-1 flex-col gap-1 p-2 font-mono">
          <span>deploy@web-01:~$ uptime</span>
          <span className="text-fg-dim">
            {" "}
            10:42:01 up 12 days, 3 users, load 0.12
          </span>
          <span>deploy@web-01:~$</span>
          <div className="mt-auto">
            <Button onClick={() => setSide(!side)}>Snippets</Button>
          </div>
        </div>,
        <EmptyState icon={TerminalIcon} title="Not connected" />,
      )}
    </FullLayout>
  );
}

function TableSample({ state }: { state: LayoutState }) {
  const [filter, setFilter] = React.useState("");
  const [moving, setMoving] = React.useState(true);
  const [folder, setFolder] = React.useState("");
  const tableState =
    state === "full"
      ? undefined
      : stateBody(
          state,
          "hosts",
          null,
          <EmptyState
            icon={ServerIcon}
            title="No hosts yet"
            action={<AddButton label="Add host" />}
          />,
        );
  return (
    <TableLayout
      band={
        moving && (
          <ActionBandForm
            label="Move 1 host to folder"
            value={folder}
            onChange={setFolder}
            suggestions={["Production", "Staging"]}
            placeholder="No folder"
            onSave={() => {
              toast(`Moved to ${folder || "no folder"}`);
              setMoving(false);
            }}
            onCancel={() => setMoving(false)}
          />
        )
      }
      actions={
        <>
          <Button variant="primary">
            <PlusIcon />
            Add host
          </Button>
          <Button>
            <DownloadIcon />
            Import and export
          </Button>
          <Button onClick={() => setMoving(true)}>Move to folder</Button>
        </>
      }
      end={
        <>
          <SearchBox value={filter} onChange={setFilter} placeholder="Filter" />
          <IconButton label="Filter options">
            <FilterIcon />
          </IconButton>
        </>
      }
      places={<TreeSample />}
    >
      <HostTable count={40} state={tableState} />
    </TableLayout>
  );
}

const SETTINGS = [
  { id: "general", label: "General", icon: <GearIcon /> },
  { id: "account", label: "Account", icon: <PersonIcon /> },
  { id: "keys", label: "Keys", icon: <KeyIcon /> },
  { id: "hosts", label: "Hosts", icon: <ServerIcon /> },
];

function ListDetailSample({ state }: { state: LayoutState }) {
  const [chosen, setChosen] = React.useState("general");
  const [showDetail, setShowDetail] = React.useState(false);
  const [search, setSearch] = React.useState("");
  const list =
    state === "full"
      ? SETTINGS.filter((entry) =>
          entry.label.toLowerCase().includes(search.toLowerCase()),
        ).map((entry) => (
          <ListRow
            key={entry.id}
            navigation
            icon={entry.icon}
            title={entry.label}
            selected={entry.id === chosen}
            onSelect={() => {
              setChosen(entry.id);
              setShowDetail(true);
            }}
          />
        ))
      : stateBody(state, "settings", null, <EmptyState title="Nothing here" />);
  return (
    <ListDetailLayout
      listHeader={
        <SearchBox value={search} onChange={setSearch} placeholder="Search" />
      }
      list={list}
      showDetail={showDetail}
      onBack={() => setShowDetail(false)}
      footer={
        state === "full" ? (
          <>
            <Button>Cancel</Button>
            <Button variant="primary" onClick={() => toast("Saved")}>
              Save
            </Button>
          </>
        ) : undefined
      }
      detail={
        state === "full" ? (
          <div className="flex max-w-form-width flex-col gap-3 p-4">
            <SectionHeading
              title="Terminal"
              description="How new terminals start."
            />
            <FormRow label="Font size" htmlFor="ld-font">
              <Input id="ld-font" type="number" defaultValue={13} />
            </FormRow>
            <FormRow label="Copy on select">
              <Switch defaultChecked />
            </FormRow>
          </div>
        ) : (
          <EmptyState title="Pick a setting" />
        )
      }
    />
  );
}

function ShortFormSample({ state }: { state: LayoutState }) {
  return (
    <ShortFormLayout
      header={<SectionHeading title="Sign in" />}
      footer={
        <Button variant="primary" busy={state === "loading"} className="w-full">
          Sign in
        </Button>
      }
    >
      <FormRow label="Username" htmlFor="sf-user">
        <Input id="sf-user" defaultValue={state === "empty" ? "" : "admin"} />
      </FormRow>
      <FormRow label="Password" htmlFor="sf-pass">
        <Input
          id="sf-pass"
          type="password"
          defaultValue={state === "empty" ? "" : "secret"}
        />
      </FormRow>
      {state === "error" && <ErrorLine>Wrong username or password</ErrorLine>}
    </ShortFormLayout>
  );
}

export function LayoutSections({
  state,
  open,
}: {
  state: LayoutState;
  open: GalleryOpen;
}) {
  return (
    <>
      <Section id="layout-full" title="Layout a. Full">
        <Frame>
          <FullSample state={state} open={open} />
        </Frame>
      </Section>
      <Section id="layout-table" title="Layout b. Table">
        <Frame>
          <TableSample state={state} />
        </Frame>
      </Section>
      <Section id="layout-table-phone" title="Layout b. Table, phone rows">
        <div className="flex h-side-list w-form-width max-w-full flex-col overflow-hidden rounded-card line-box">
          <HostTable count={8} tall />
        </div>
      </Section>
      <Section id="layout-list-detail" title="Layout c. List and detail">
        <Frame>
          <ListDetailSample state={state} />
        </Frame>
      </Section>
      <Section id="layout-cards" title="Layout d. Cards">
        <Frame>
          <CardsSample state={state} open={open} />
        </Frame>
      </Section>
      <Section id="layout-short-form" title="Layout e. Short form">
        <Frame>
          <ShortFormSample state={state} />
        </Frame>
      </Section>
    </>
  );
}
