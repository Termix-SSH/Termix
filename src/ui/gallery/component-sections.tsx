import * as React from "react";
import { toast } from "sonner";
import {
  AlertIcon,
  CodeSquareIcon,
  CopyIcon,
  DashboardIcon,
  FileDirectoryIcon,
  FileIcon,
  GearIcon,
  KeyIcon,
  PencilIcon,
  PlusIcon,
  ServerIcon,
  SyncIcon,
  TerminalIcon,
  TrashIcon,
} from "@/components/icons";
import { Badge } from "@/components/badge";
import { Button, ButtonGroup, IconButton } from "@/components/button";
import { Checkbox } from "@/components/checkbox";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from "@/components/context-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogClose,
} from "@/components/dialog";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import { EmptyState } from "@/components/empty-state";
import {
  ErrorLine,
  FormFooter,
  FormRow,
  SectionHeading,
} from "@/components/form-row";
import { Input } from "@/components/input";
import { FormPageSample } from "./form-page-sample";
import { KeyHint } from "@/components/kbd";
import { List, ListGroup, ListRow } from "@/components/list";
import {
  AdvancedBlock,
  SectionCard,
  SectionColumns,
  SettingRow,
} from "@/components/section-card";
import { SubPage } from "@/components/sub-page";
import { LoadingState } from "@/components/loading-state";
import { Meter } from "@/components/meter";
import { Pane, StatusBar, StatusBarItem, ToolRow } from "@/components/pane";
import type { RowAction } from "@/components/row-actions";
import { SearchBox } from "@/components/search-box";
import { Select } from "@/components/select";
import { ProgressBar, Spinner } from "@/components/spinner";
import { SplitHandle } from "@/components/split-handle";
import { Switch } from "@/components/switch";
import { UnreadDot } from "@/components/status";
import { Table, type TableColumn } from "@/components/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/tabs";
import { Textarea } from "@/components/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/tooltip";
import { useConfirm } from "@/components/surface/surface-hooks";
import { NavRow } from "@/components/frame-kit";
import { WindowTabsSample } from "./tab-samples";
import { menuContentClass } from "@/components/menu-styles";
import { PageMenuList } from "@/shell/frame/PageMenu";
import type { PageDef } from "@/shell/frame/pages";
import { LONG_TEXT, sampleHosts, type SampleHost } from "./sample-data";

/** What the gallery opens on load, so a picture or a check can see it. */
export type GalleryOpen =
  | "menu"
  | "dialog"
  | "confirm"
  | "select"
  | "tooltip"
  | "toast"
  | "side"
  | "edit"
  | null;

export function Section({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <Pane
      as="section"
      id={id}
      edge="between"
      className="flex flex-col gap-3 p-4"
    >
      <SectionHeading title={title} />
      {children}
    </Pane>
  );
}

function Row({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-wrap items-center gap-2">{children}</div>;
}

function rowActions(name: string): RowAction[] {
  return [
    {
      id: "open",
      label: "Open",
      icon: <TerminalIcon />,
      onSelect: () => toast(`Open ${name}`),
    },
    {
      id: "edit",
      label: "Edit",
      icon: <PencilIcon />,
      onSelect: () => toast(`Edit ${name}`),
    },
    {
      id: "copy",
      label: "Copy address",
      icon: <CopyIcon />,
      onSelect: () => toast("Copied"),
    },
    {
      id: "delete",
      label: "Delete",
      icon: <TrashIcon />,
      danger: true,
      separator: true,
      onSelect: () => toast.error(`Deleted ${name}`),
    },
  ];
}

export function ButtonSection() {
  const [busy, setBusy] = React.useState(false);
  return (
    <Section id="buttons" title="Buttons">
      <Row>
        <Button variant="primary">
          <PlusIcon />
          Add host
        </Button>
        <Button>Import</Button>
        <Button variant="danger">
          <TrashIcon />
          Delete
        </Button>
        <Button variant="ghost">Ghost</Button>
        <Button variant="link">A link button</Button>
      </Row>
      <Row>
        <Button variant="primary" disabled>
          Primary off
        </Button>
        <Button disabled>Normal off</Button>
        <Button variant="danger" disabled>
          Danger off
        </Button>
        <Button
          busy={busy}
          onClick={() => {
            setBusy(true);
            setTimeout(() => setBusy(false), 2000);
          }}
        >
          <SyncIcon />
          Busy for 2 s
        </Button>
        <Button variant="primary" busy>
          Always busy
        </Button>
      </Row>
      <Row>
        <IconButton label="Settings">
          <GearIcon />
        </IconButton>
        <IconButton label="Refresh">
          <SyncIcon />
        </IconButton>
        <IconButton label="Delete" disabled>
          <TrashIcon />
        </IconButton>
        <KeyHint label="Command palette" keys={["Ctrl", "Shift", "P"]} />
      </Row>
    </Section>
  );
}

export function FieldSection({ open }: { open: GalleryOpen }) {
  const [text, setText] = React.useState("");
  const [search, setSearch] = React.useState("web");
  const [checked, setChecked] = React.useState(true);
  const [on, setOn] = React.useState(true);
  return (
    <Section id="fields" title="Fields">
      <div className="flex max-w-form-width flex-col gap-3">
        <FormRow label="Name" htmlFor="g-name" hint="Shown in the sidebar">
          <Input
            id="g-name"
            value={text}
            placeholder="web-01"
            onChange={(event) => setText(event.target.value)}
          />
        </FormRow>
        <FormRow
          label="Port"
          htmlFor="g-port"
          error="Use a number from 1 to 65535"
        >
          <Input id="g-port" type="number" defaultValue={70000} aria-invalid />
        </FormRow>
        <FormRow label="Off" htmlFor="g-off">
          <Input id="g-off" defaultValue="Can't change this" disabled />
        </FormRow>
        <FormRow label="Notes" htmlFor="g-notes">
          <Textarea id="g-notes" defaultValue={"Two lines of text\nin a box"} />
        </FormRow>
        <FormRow label="Auth">
          <Select
            aria-label="Auth"
            defaultValue="key"
            defaultOpen={open === "select"}
            options={[
              { value: "password", label: "Password" },
              { value: "key", label: "Key" },
              { value: "agent", label: "Agent" },
              { value: "off", label: "Not here", disabled: true },
            ]}
          />
        </FormRow>
        <FormRow label="Search">
          <SearchBox
            value={search}
            onChange={setSearch}
            placeholder="Search hosts"
          />
        </FormRow>
        <FormRow label="Options">
          <div className="flex flex-col gap-2">
            <label className="flex items-center gap-2">
              <Checkbox
                checked={checked}
                onCheckedChange={(next) => setChecked(next === true)}
              />
              Keep alive
            </label>
            <label className="flex items-center gap-2">
              <Checkbox checked="indeterminate" />
              Some of them
            </label>
            <label className="flex items-center gap-2 text-fg-dim">
              <Checkbox disabled />
              Off
            </label>
          </div>
        </FormRow>
        <FormRow label="Switches">
          <div className="flex flex-col gap-2">
            <label className="flex items-center gap-2">
              <Switch checked={on} onCheckedChange={setOn} />
              Start on login
            </label>
            <label className="flex items-center gap-2 text-fg-dim">
              <Switch disabled />
              Off
            </label>
          </div>
        </FormRow>
      </div>
      <ErrorLine>Could not reach 10.0.0.2: connection refused</ErrorLine>
    </Section>
  );
}

export function MenuSection({ open }: { open: GalleryOpen }) {
  const [wrap, setWrap] = React.useState(true);
  return (
    <Section id="menus" title="Menus">
      <Row>
        <DropdownMenu defaultOpen={open === "menu"} modal={false}>
          <DropdownMenuTrigger asChild>
            <Button>Menu</Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuLabel>Host</DropdownMenuLabel>
            <DropdownMenuItem>
              <TerminalIcon />
              Open terminal
              <DropdownMenuShortcut>Enter</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuItem>
              <PencilIcon />
              Edit
            </DropdownMenuItem>
            <DropdownMenuCheckboxItem checked={wrap} onCheckedChange={setWrap}>
              Wrap lines
            </DropdownMenuCheckboxItem>
            <DropdownMenuItem disabled>Not now</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="danger">
              <TrashIcon />
              Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Tooltip defaultOpen={open === "tooltip"}>
          <TooltipTrigger asChild>
            <Button>Tooltip</Button>
          </TooltipTrigger>
          <TooltipContent>Shows after a short wait</TooltipContent>
        </Tooltip>
      </Row>
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div
            data-gallery="context-target"
            className="flex h-action-row items-center justify-center rounded-control line-box text-fg-dim"
          >
            Right click here
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent>
          <ContextMenuItem>
            <CopyIcon />
            Copy
            <ContextMenuShortcut>Ctrl C</ContextMenuShortcut>
          </ContextMenuItem>
          <ContextMenuItem>Paste</ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem variant="danger">Remove</ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
    </Section>
  );
}

export function DialogSection({ open }: { open: GalleryOpen }) {
  const confirm = useConfirm();
  const asked = React.useRef(false);
  const ask = React.useCallback(async () => {
    const ok = await confirm({
      title: "Delete web-01?",
      description: "Its saved commands go too. This can't be undone.",
      confirmLabel: "Delete",
    });
    toast(ok ? "Deleted" : "Kept");
  }, [confirm]);
  React.useEffect(() => {
    if (open === "confirm" && !asked.current) {
      asked.current = true;
      void ask();
    }
    if (open === "toast") {
      toast("Saved");
      toast.error("Could not connect to web-01");
    }
  }, [open, ask]);
  return (
    <Section id="dialogs" title="Dialogs, confirm and toasts">
      <Row>
        <Dialog defaultOpen={open === "dialog"}>
          <DialogTrigger asChild>
            <Button>Small dialog</Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Rename folder</DialogTitle>
              <DialogDescription>
                Hosts in it keep their settings.
              </DialogDescription>
            </DialogHeader>
            <Input aria-label="Folder name" defaultValue="Production" />
            <DialogFooter>
              <DialogClose asChild>
                <Button>Cancel</Button>
              </DialogClose>
              <DialogClose asChild>
                <Button variant="primary">Rename</Button>
              </DialogClose>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        <Button variant="danger" onClick={() => void ask()}>
          Confirm
        </Button>
        <Button onClick={() => toast("Saved")}>Toast</Button>
        <Button onClick={() => toast.error("Could not connect to web-01")}>
          Error toast
        </Button>
      </Row>
    </Section>
  );
}

export function TabsSection() {
  return (
    <Section id="tabs" title="Tabs and tool row">
      <WindowTabsSample />
      <div className="line-box">
        <ToolRow>
          <IconButton label="New">
            <PlusIcon />
          </IconButton>
          <IconButton label="Refresh">
            <SyncIcon />
          </IconButton>
          <span className="ms-auto text-small text-fg-dim">3 selected</span>
        </ToolRow>
        <Tabs defaultValue="general">
          <TabsList className="line-t">
            <TabsTrigger value="general">General</TabsTrigger>
            <TabsTrigger value="auth">Auth</TabsTrigger>
            <TabsTrigger value="tunnels">Tunnels</TabsTrigger>
            <TabsTrigger value="off" disabled>
              Off
            </TabsTrigger>
          </TabsList>
          <TabsContent value="general" className="p-3">
            General settings go here.
          </TabsContent>
          <TabsContent value="auth" className="p-3">
            Auth settings go here.
          </TabsContent>
          <TabsContent value="tunnels" className="p-3">
            Tunnels go here.
          </TabsContent>
        </Tabs>
        <StatusBar>
          <StatusBarItem>
            <ServerIcon />
            web-01
          </StatusBarItem>
          <StatusBarItem>UTF-8</StatusBarItem>
          <StatusBarItem className="ms-auto">Connected</StatusBarItem>
        </StatusBar>
      </div>
    </Section>
  );
}

export function StatusSection() {
  return (
    <Section id="status" title="Badges, meters and busy">
      <Row>
        <Badge>neutral</Badge>
        <Badge variant="accent">accent</Badge>
        <Badge variant="ok">online</Badge>
        <Badge variant="warn">slow</Badge>
        <Badge variant="error">offline</Badge>
      </Row>
      <div className="grid max-w-form-width gap-3">
        <Meter percent={12} label="CPU" />
        <Meter percent={72} label="Memory" value="5.8 of 8 GB" />
        <Meter percent={96} label="Disk" />
        <Meter percent={null} label="Swap" value="Unknown" />
        <ProgressBar value={40} label="Upload" />
        <ProgressBar label="Waiting for size" />
        <ProgressBar value={70} tone="error" label="Failed upload" />
      </div>
      <Row>
        <Spinner label="Connecting" />
        <span className="text-fg-dim">Connecting</span>
      </Row>
    </Section>
  );
}

const HOST_COLUMNS: TableColumn<SampleHost>[] = [
  {
    id: "name",
    header: "Name",
    cell: (row) => row.name,
    sortValue: (row) => row.name,
    width: 180,
  },
  {
    id: "address",
    header: "Address",
    cell: (row) => row.address,
    sortValue: (row) => row.address,
    mono: true,
    width: 140,
  },
  {
    id: "user",
    header: "User",
    cell: (row) => row.user,
    dim: true,
    width: 100,
  },
  {
    id: "status",
    header: "Status",
    cell: (row) => (
      <Badge
        variant={
          row.status === "online"
            ? "ok"
            : row.status === "offline"
              ? "error"
              : "neutral"
        }
      >
        {row.status}
      </Badge>
    ),
    sortValue: (row) => row.status,
    width: 110,
  },
  {
    id: "cpu",
    header: "CPU",
    cell: (row) => `${row.cpu}%`,
    sortValue: (row) => row.cpu,
    align: "end",
    width: 80,
  },
  { id: "tags", header: "Tags", cell: (row) => row.tags, dim: true },
];

export function HostTable({
  count,
  state,
  className,
  tall,
}: {
  count: number;
  state?: React.ReactNode;
  className?: string;
  tall?: boolean;
}) {
  const rows = React.useMemo(() => sampleHosts(count), [count]);
  const [selected, setSelected] = React.useState<Set<string>>(
    () => new Set(["host-2"]),
  );
  return (
    <Table
      label="Hosts"
      columns={HOST_COLUMNS}
      rows={state ? [] : rows}
      rowKey={(row) => row.id}
      selected={selected}
      onSelectedChange={setSelected}
      rowActions={(row) => rowActions(row.name)}
      onRowOpen={(row) => toast(`Open ${row.name}`)}
      state={state}
      className={className}
      tall={tall}
    />
  );
}

// Every other sample row is unread, and the odd ones have no edit button.
const UNREAD_COLUMNS: TableColumn<SampleHost>[] = [
  {
    ...HOST_COLUMNS[0],
    cell: (row) => (
      <span className="flex min-w-0 items-center gap-2">
        <UnreadDot unread={isUnread(row)} />
        <span className={isUnread(row) ? "truncate font-strong" : "truncate"}>
          {row.name}
        </span>
      </span>
    ),
  },
  ...HOST_COLUMNS.slice(1, 3),
];

function isUnread(row: SampleHost): boolean {
  return Number(row.id.replace(/\D/g, "")) % 2 === 0;
}

function UnreadSample() {
  const rows = React.useMemo(() => sampleHosts(4), []);
  const [selected, setSelected] = React.useState<Set<string>>(
    () => new Set([rows[2].id]),
  );
  return (
    <div className="flex flex-col line-box">
      <Table
        label="Unread rows"
        columns={UNREAD_COLUMNS}
        rows={rows}
        rowKey={(row) => row.id}
        selected={selected}
        onSelectedChange={setSelected}
        rowUnread={isUnread}
        rowActions={(row) =>
          rowActions(row.name).filter(
            (action) => action.id !== "edit" || isUnread(row),
          )
        }
        rowButtons={["open", "edit", "copy", "delete"]}
      />
    </div>
  );
}

export function TableSection() {
  return (
    <Section id="table" title="Table">
      <p className="text-fg-dim">
        1,200 rows, only the ones in view are drawn. Sort by a head, drag a head
        edge to resize, right click a row.
      </p>
      <div className="flex h-side-list flex-col line-box">
        <HostTable count={1200} />
      </div>
      <p className="text-fg-dim">
        Unread rows are tinted and have a dot. Row actions are buttons while the
        table is wide enough, else the menu.
      </p>
      <UnreadSample />
    </Section>
  );
}

const TREE_GROUPS = [
  { id: "prod", label: "Production", hosts: ["web-01", "db-01", LONG_TEXT] },
  { id: "lab", label: "Lab", hosts: ["pi"] },
];

/** A folder list like the side lists, on the shared List parts. */
export function TreeSample() {
  const [open, setOpen] = React.useState<Set<string>>(() => new Set(["prod"]));
  const [selected, setSelected] = React.useState("web-01");
  const toggle = (id: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  return (
    <List label="Hosts" fill>
      {TREE_GROUPS.map((group) => (
        <ListGroup
          key={group.id}
          title={group.label}
          icon={<FileDirectoryIcon />}
          count={group.hosts.length}
          open={open.has(group.id)}
          onToggle={() => toggle(group.id)}
        >
          {group.hosts.map((name) => (
            <ListRow
              key={name}
              icon={<ServerIcon />}
              title={name}
              selected={selected === name}
              menu={rowActions(name)}
              onSelect={() => setSelected(name)}
              onOpen={() => toast(`Open ${name}`)}
            />
          ))}
        </ListGroup>
      ))}
      <ListRow
        icon={<FileIcon />}
        title="readme.md"
        selected={selected === "notes"}
        onSelect={() => setSelected("notes")}
      />
      <ListRow
        unread
        title={
          <span className="flex min-w-0 items-center gap-2 font-strong">
            <UnreadDot unread />
            <span className="truncate">Unread row with a button</span>
          </span>
        }
        menuButtons
        menu={rowActions("unread").slice(1, 2)}
      />
    </List>
  );
}

export function ListSection() {
  const [selected, setSelected] = React.useState("web-01");
  const [open, setOpen] = React.useState(true);
  const rows = ["web-01", "db-01", "cache-01"];
  return (
    <Section id="lists" title="Tree and list rows">
      <div className="grid gap-4 md:grid-cols-2">
        <div className="overflow-hidden rounded-card line-box">
          <TreeSample />
        </div>
        <Pane
          area="frame"
          className="overflow-hidden rounded-card line-box py-1"
        >
          <TreeSample />
        </Pane>
        <List label="Hosts">
          {rows.map((name) => (
            <ListRow
              key={name}
              icon={<ServerIcon />}
              title={name}
              detail="deploy@10.0.0.2"
              end={<Badge variant="ok">online</Badge>}
              selected={selected === name}
              menu={rowActions(name)}
              onSelect={() => setSelected(name)}
            />
          ))}
          <ListRow
            icon={<AlertIcon />}
            title={LONG_TEXT}
            detail={LONG_TEXT}
            menu={rowActions("long")}
          />
        </List>
        <List label="Snippets">
          <ListGroup
            title="Deploy"
            count={2}
            open={open}
            onToggle={() => setOpen(!open)}
          >
            <ListRow title="Restart nginx" menu={rowActions("nginx")} />
            <ListRow title="Pull and build" menu={rowActions("build")} />
          </ListGroup>
          <ListRow title="Disk usage" menu={rowActions("disk")} />
        </List>
      </div>
    </Section>
  );
}

export function FormSection() {
  const [kind, setKind] = React.useState<"ssh" | "rdp" | "vnc">("ssh");
  return (
    <Section id="forms" title="Form sections and sub page">
      <div className="flex flex-col gap-4">
        <div className="flex h-dialog flex-col overflow-hidden rounded-card line-box">
          <SubPage
            onBack={() => toast("Back")}
            title="Add host"
            history={false}
            actions={<Button variant="primary">Save and connect</Button>}
            footer={
              <FormFooter
                onCancel={() => toast("Cancel")}
                onSave={() => toast("Save")}
                dirty
              />
            }
          >
            <div className="p-3">
              <SectionColumns
                side={
                  <SectionCard title="Extras">
                    <SettingRow label="Pin to top" description="Shown first">
                      <Switch aria-label="Pin to top" />
                    </SettingRow>
                    <AdvancedBlock>
                      <FormRow label="Run first">
                        <Input placeholder="tmux new -As main" />
                      </FormRow>
                    </AdvancedBlock>
                  </SectionCard>
                }
              >
                <SectionCard
                  title="Where it is"
                  actions={<Button variant="ghost">Test</Button>}
                  help={{ href: "https://docs.termix.site" }}
                >
                  <FormRow label="Address" hint="A name or an IP">
                    <Input placeholder="10.0.0.10" />
                  </FormRow>
                  <FormRow label="Connect with">
                    <ButtonGroup<"ssh" | "rdp" | "vnc">
                      label="Connect with"
                      value={kind}
                      onChange={setKind}
                      items={[
                        { value: "ssh", label: "SSH" },
                        { value: "rdp", label: "RDP" },
                        { value: "vnc", label: "VNC" },
                      ]}
                    />
                  </FormRow>
                  <FormRow label="Port" error="Use a number from 1 to 65535">
                    <Input defaultValue="0" />
                  </FormRow>
                </SectionCard>
                <SectionCard title="Sign in">
                  <FormRow label="Username">
                    <Input placeholder="root" />
                  </FormRow>
                </SectionCard>
              </SectionColumns>
            </div>
          </SubPage>
        </div>
        <FormPageSample />
      </div>
    </Section>
  );
}

export function StateSection() {
  return (
    <Section id="states" title="Empty, loading and error">
      <div className="grid gap-4 md:grid-cols-3">
        <div className="rounded-card line-box">
          <EmptyState icon={ServerIcon} title="No hosts yet" />
        </div>
        <div className="rounded-card line-box">
          <LoadingState />
        </div>
        <div className="flex flex-col gap-2 rounded-card p-3 line-box">
          <ErrorLine>Could not load hosts: the server said 500</ErrorLine>
          <div>
            <Button>
              <SyncIcon />
              Try again
            </Button>
          </div>
        </div>
      </div>
    </Section>
  );
}

const SAMPLE_PAGES: PageDef[] = [
  {
    id: "dashboard",
    label: "Dashboard",
    icon: DashboardIcon,
    group: "core",
    tabType: "dashboard",
  },
  {
    id: "hosts",
    label: "Hosts",
    icon: ServerIcon,
    group: "core",
    tabType: "hosts",
  },
  {
    id: "credentials",
    label: "Credentials",
    icon: KeyIcon,
    group: "core",
    tabType: "credentials",
  },
  {
    id: "snippets",
    label: "Snippets",
    icon: CodeSquareIcon,
    group: "core",
    tabType: "snippets",
  },
];

/** The sidebar parts: the logo's page menu, pinned rows and the drag line. */
export function SidebarSection() {
  const [pinned, setPinned] = React.useState([
    "dashboard",
    "hosts",
    "credentials",
  ]);
  const [active, setActive] = React.useState("dashboard");
  const [height, setHeight] = React.useState(96);
  const toggle = (id: string) =>
    setPinned((list) =>
      list.includes(id) ? list.filter((p) => p !== id) : [...list, id],
    );
  return (
    <Section id="sidebar" title="Sidebar">
      <div className="flex flex-wrap items-start gap-4">
        <div className={menuContentClass}>
          <PageMenuList
            pages={SAMPLE_PAGES}
            pinned={pinned}
            locked={false}
            activeType={active}
            onOpen={setActive}
            onTogglePin={toggle}
          />
        </div>
        <Pane
          area="frame"
          className="flex h-list w-sidebar shrink-0 flex-col overflow-hidden rounded-card line-box"
        >
          <div
            className="shrink-0 overflow-y-auto"
            style={{ maxHeight: height }}
          >
            {pinned.map((id) => {
              const page = SAMPLE_PAGES.find((p) => p.id === id);
              if (!page?.icon) return null;
              const Icon = page.icon;
              return (
                <NavRow
                  key={id}
                  icon={<Icon />}
                  label={page.label}
                  selected={active === page.tabType}
                  onClick={() => setActive(page.tabType)}
                />
              );
            })}
          </div>
          <div className="relative flex min-h-0 flex-1 flex-col">
            <SplitHandle
              orientation="horizontal"
              label="Resize pinned pages"
              onResize={(delta) =>
                setHeight((h) => Math.max(32, Math.min(200, h + delta)))
              }
            />
            <TreeSample />
          </div>
        </Pane>
      </div>
    </Section>
  );
}
