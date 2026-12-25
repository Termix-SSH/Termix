import * as React from "react";
import { AddButton, Button, ButtonGroup } from "@/components/button";
import { ActionRow } from "@/components/pane";
import { Badge } from "@/components/badge";
import { DocsLink } from "@/components/docs-link";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import { EmptyState } from "@/components/empty-state";
import { FormRow } from "@/components/form-row";
import {
  AppsIcon,
  CopyIcon,
  ListUnorderedIcon,
  PencilIcon,
  ServerIcon,
  TrashIcon,
} from "@/components/icons";
import { PasswordInput } from "@/components/password-input";
import { SearchBox } from "@/components/search-box";
import { Select, type SelectOption } from "@/components/select";
import { Slider } from "@/components/slider";
import { StatusBadge } from "@/components/status";
import { Card } from "@/components/card";
import { HostPickerView } from "@/components/host-picker";
import { featureStrings } from "@/i18n/i18n";
import { Section, type GalleryOpen } from "./component-sections";

const PICKER_HOSTS = [
  { id: "1", name: "web-01", ip: "10.0.0.11", folder: "Production" },
  { id: "2", name: "web-02", ip: "10.0.0.12", folder: "Production" },
  { id: "3", name: "db-01", ip: "10.0.0.21", folder: "Production" },
  { id: "4", name: "pi", ip: "192.168.1.40", folder: "Lab" },
  { id: "5", name: "nas", ip: "192.168.1.10" },
];

const REGIONS: SelectOption[] = [
  ...["Frankfurt", "Helsinki", "Nuremberg", "Falkenstein"].map((label) => ({
    value: label.toLowerCase(),
    label,
    group: "Europe",
  })),
  ...["Ashburn", "Hillsboro", "Dallas", "Chicago", "Seattle"].map((label) => ({
    value: label.toLowerCase(),
    label,
    group: "America",
  })),
  { value: "singapore", label: "Singapore", group: "Asia" },
  { value: "tokyo", label: "Tokyo", group: "Asia", disabled: true },
];

/** The shared controls from one place: groups, add, docs, search, select. */
export function ControlSection({ open }: { open: GalleryOpen }) {
  const [view, setView] = React.useState<"cards" | "status" | "actions">(
    "cards",
  );
  const [layout, setLayout] = React.useState<"grid" | "list">("grid");
  const [region, setRegion] = React.useState("helsinki");
  const [query, setQuery] = React.useState("");
  const [volume, setVolume] = React.useState([40]);
  const [password, setPassword] = React.useState("hunter2");
  const [destination, setDestination] = React.useState<number[]>([]);
  const [picked, setPicked] = React.useState<number[]>([1, 5]);
  // Feature strings load when a feature starts; the gallery starts none.
  const [, setStrings] = React.useState(false);
  React.useEffect(() => {
    void featureStrings("snippets", "en").then(() => setStrings(true));
  }, []);
  return (
    <Section id="controls" title="Controls">
      <ActionRow floating className="self-start" aria-label="Floating toolbar">
        <Button onClick={() => setView("cards")}>Cards</Button>
        <Button onClick={() => setView("status")}>Status</Button>
      </ActionRow>
      <div className="flex flex-wrap items-center gap-2">
        <ButtonGroup<"cards" | "status" | "actions">
          label="Show"
          value={view}
          onChange={setView}
          items={[
            { value: "cards", label: "Cards", count: 12 },
            { value: "status", label: "Status" },
            { value: "actions", label: "Actions" },
          ]}
        />
        <ButtonGroup<"grid" | "list">
          label="View"
          value={layout}
          onChange={setLayout}
          items={[
            {
              value: "grid",
              label: "Grid",
              icon: <AppsIcon />,
              iconOnly: true,
            },
            {
              value: "list",
              label: "List",
              icon: <ListUnorderedIcon />,
              iconOnly: true,
            },
          ]}
        />
        <ButtonGroup<"a" | "b">
          label="Off"
          value="a"
          onChange={() => {}}
          disabled
          items={[
            { value: "a", label: "On" },
            { value: "b", label: "Off" },
          ]}
        />
        <ButtonGroup label="Joined">
          <Button variant="primary">Connect</Button>
          <Button aria-label="More ways to connect">
            <ServerIcon />
          </Button>
        </ButtonGroup>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <AddButton label="Add host" variant="primary" />
        <AddButton label="Add rule" />
        <AddButton label="Add tile" compact />
        <DocsLink href="https://docs.termix.site" />
        <DocsLink href="https://docs.termix.site">A docs link in text</DocsLink>
        <Badge>neutral</Badge>
        <Badge variant="accent">accent</Badge>
        <StatusBadge tone="ok">running</StatusBadge>
        <StatusBadge tone="warn">slow</StatusBadge>
        <StatusBadge tone="bad">stopped</StatusBadge>
      </div>
      <div className="flex max-w-form-width flex-col gap-3">
        <SearchBox value={query} onChange={setQuery} placeholder="Find hosts" />
        <SearchBox value="" onChange={() => {}} placeholder="Off" disabled />
        <FormRow label="Region">
          <Select
            aria-label="Region"
            value={region}
            onValueChange={setRegion}
            options={REGIONS}
            icon={<ServerIcon />}
            searchable
            defaultOpen={open === "select"}
          />
        </FormRow>
        <FormRow label="Password">
          <PasswordInput
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </FormRow>
        <FormRow label="Volume">
          <Slider value={volume} onValueChange={setVolume} max={100} />
        </FormRow>
        <FormRow label="Volume with value">
          <Slider
            value={volume}
            onValueChange={setVolume}
            max={100}
            valueText={`${volume[0]}%`}
            marks={[0.25, 0.8]}
          />
        </FormRow>
      </div>
      <div className="flex flex-wrap items-start gap-3">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button>Mixed icons menu</Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuItem>
              <PencilIcon />
              Rename
            </DropdownMenuItem>
            <DropdownMenuItem>
              No icon, same start
              <DropdownMenuShortcut>F2</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuItem>
              <CopyIcon />
              Copy
              <DropdownMenuShortcut>Ctrl+C</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="danger">
              <TrashIcon />
              Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <div className="flex w-side-list flex-col gap-3">
          <HostPickerView
            hosts={PICKER_HOSTS}
            value={picked}
            onChange={setPicked}
            label="Hosts to run on"
          />
          <HostPickerView
            single
            hosts={PICKER_HOSTS}
            value={destination}
            onChange={setDestination}
            label="Destination host"
          />
        </div>
        <div className="h-list w-side-list">
          <Card
            className="h-full"
            title="Card header"
            icon={<ServerIcon />}
            actions={
              <>
                <Button variant="ghost">Clear</Button>
                <DocsLink href="https://docs.termix.site" />
              </>
            }
          >
            <EmptyState title="Nothing here yet" />
          </Card>
        </div>
      </div>
    </Section>
  );
}
