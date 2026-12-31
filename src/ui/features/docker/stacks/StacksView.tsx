import React from "react";
import { toast } from "sonner";
import { useTranslation } from "@/app-api";
import { Badge } from "@/components/badge";
import { AddButton, IconButton } from "@/components/button";
import { EmptyState } from "@/components/empty-state";
import { ErrorLine, FormRow } from "@/components/form-row";
import { ContainerIcon, SyncIcon } from "@/components/icons";
import { Input } from "@/components/input";
import { TableLayout } from "@/components/layouts/layouts";
import { FormFooter } from "@/components/form-row";
import { LoadingState } from "@/components/loading-state";
import { Pane } from "@/components/pane";
import { Segmented, ToolbarSelect } from "@/components/panel-layout";
import { ListRow } from "@/components/list";
import { DockerPhoneList } from "../components/DockerPhoneList";
import { SearchBox } from "@/components/search-box";
import { InlineView } from "@/components/surface/surface-scope";
import { Table, type TableColumn } from "@/components/table";
import { Textarea } from "@/components/textarea";
import { useIsMobile } from "@/hooks/use-mobile";
import { getErrorMessage } from "@/lib/error-message";
import { useDockerApi } from "../docker-api";
import type { DockerHost, StackSummary } from "../types";
import { useSaveCheck } from "@/components/editor-lint/use-save-check";
import { ComposeEditor } from "./ComposeEditor";
import { StackDetail } from "./StackDetail";
import { StackStateBadge } from "./StackStateBadge";
import { GitStackFields, type GitForm } from "./GitStackFields";
import { EMPTY_GIT_FORM } from "@/features/docker/stacks/git-form";
import { nameFromUrl } from "./git-credentials";
import { COMPOSE_TEMPLATE, STACK_NAME_RE } from "./stack-utils";
import { useDockerPolling } from "../use-docker-polling";
import { useCanChange } from "../can-change";

type StackFilter = "all" | "running" | "stopped" | "issues" | "idle";

interface StacksViewProps {
  sessionId: string;
  host: DockerHost;
  /** The view tabs that start the action row. */
  nav: React.ReactNode;
}

/** Every compose stack on the host. A row opens the stack. */
export function StacksView({
  sessionId,
  host,
  nav,
}: StacksViewProps): React.ReactElement {
  const { t } = useTranslation();
  const isMobile = useIsMobile();
  const docker = useDockerApi();
  const saveCheck = useSaveCheck();
  const canChange = useCanChange();
  const [stacks, setStacks] = React.useState<StackSummary[]>([]);
  const [root, setRoot] = React.useState("");
  const [loaded, setLoaded] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [search, setSearch] = React.useState("");
  const [filter, setFilter] = React.useState<StackFilter>("all");
  const [selected, setSelected] = React.useState<string | null>(null);
  const [creating, setCreating] = React.useState(false);
  const [newName, setNewName] = React.useState("");
  const [newCompose, setNewCompose] = React.useState(COMPOSE_TEMPLATE);
  const [newEnv, setNewEnv] = React.useState("");
  const [source, setSource] = React.useState<"file" | "git">("file");
  const [gitForm, setGitForm] = React.useState<GitForm>(EMPTY_GIT_FORM);
  const [saving, setSaving] = React.useState(false);
  const signatureRef = React.useRef("");
  const checkedRef = React.useRef(false);

  const refresh = React.useCallback(async () => {
    try {
      const result = await docker.listStacks(sessionId);
      const signature = JSON.stringify(result);
      const changed = signature !== signatureRef.current;
      signatureRef.current = signature;
      setStacks(result.stacks);
      setRoot(result.root);
      setError(null);
      // The optional update check, once each time the list is opened.
      if (
        !checkedRef.current &&
        result.stacks.some((stack) => stack.git?.checkDue)
      ) {
        checkedRef.current = true;
        docker
          .checkGitStacks(sessionId)
          .then(async () => {
            const next = await docker.listStacks(sessionId);
            setStacks(next.stacks);
          })
          .catch(() => {});
      }
      return changed;
    } catch (err) {
      setError(getErrorMessage(err, t("docker.stacks.listFailed")));
      return false;
    } finally {
      setLoaded(true);
    }
  }, [docker, sessionId, t]);

  useDockerPolling(
    refresh,
    { minIntervalMs: 5000, maxIntervalMs: 30000, stablePollsPerStep: 3 },
    !selected,
  );

  const nameValid = STACK_NAME_RE.test(newName);
  const ready =
    nameValid &&
    (source === "file" ? !!newCompose.trim() : !!gitForm.url.trim());

  const created = (name: string) => {
    toast.success(t("docker.stacks.created", { name }));
    setCreating(false);
    setSelected(name);
    setNewName("");
    setNewCompose(COMPOSE_TEMPLATE);
    setNewEnv("");
    setGitForm(EMPTY_GIT_FORM);
    void refresh();
  };

  const createFromGit = async () => {
    setSaving(true);
    try {
      await docker.createGitStack(sessionId, {
        name: newName,
        url: gitForm.url.trim(),
        branch: gitForm.branch.trim() || undefined,
        composePath: gitForm.composePath.trim() || undefined,
        credentialId: gitForm.credentialId
          ? Number(gitForm.credentialId)
          : undefined,
      });
      created(newName);
    } catch (err) {
      toast.error(getErrorMessage(err, t("docker.stacks.createFailed")));
    } finally {
      setSaving(false);
    }
  };

  const create = async () => {
    if (!(await saveCheck.ask("compose.yaml", newCompose))) return;
    setSaving(true);
    try {
      await docker.createStack(sessionId, {
        name: newName,
        compose: newCompose,
        env: newEnv || undefined,
      });
      created(newName);
    } catch (err) {
      toast.error(getErrorMessage(err, t("docker.stacks.createFailed")));
    } finally {
      setSaving(false);
    }
  };

  if (selected) {
    return (
      <StackDetail
        sessionId={sessionId}
        name={selected}
        host={host}
        onBack={() => {
          setSelected(null);
          void refresh();
        }}
        onChanged={() => void refresh()}
      />
    );
  }

  const needle = search.trim().toLowerCase();
  const visible = stacks.filter((stack) => {
    if (needle && !stack.name.includes(needle)) return false;
    if (filter === "all") return true;
    if (filter === "running") return stack.state === "running";
    if (filter === "stopped")
      return stack.state === "stopped" || stack.state === "paused";
    if (filter === "issues") return stack.state === "partial";
    return stack.state === "not-deployed";
  });

  const updateBadge = (stack: StackSummary) =>
    stack.git?.updateAvailable ? (
      <Badge variant="accent">{t("docker.stacks.git.updateAvailable")}</Badge>
    ) : null;

  const columns: TableColumn<StackSummary>[] = [
    {
      id: "name",
      header: t("docker.stacks.name"),
      width: 240,
      sortValue: (stack) => stack.name,
      cell: (stack) => (
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate font-strong">{stack.name}</span>
          {updateBadge(stack)}
        </span>
      ),
    },
    {
      id: "state",
      header: t("docker.state"),
      width: 130,
      sortValue: (stack) => stack.state,
      cell: (stack) => <StackStateBadge state={stack.state} />,
    },
    {
      id: "services",
      header: t("docker.stacks.services"),
      width: 160,
      dim: true,
      sortValue: (stack) => stack.running,
      cell: (stack) =>
        t("docker.stacks.servicesRunning", {
          running: stack.running,
          total: stack.total,
        }),
    },
    {
      id: "kind",
      header: t("docker.stacks.source"),
      dim: true,
      cell: (stack) =>
        stack.git
          ? t("docker.stacks.git.source")
          : stack.managed
            ? t("docker.stacks.managed")
            : t("docker.stacks.external"),
    },
  ];

  const actionsFor = (stack: StackSummary) => [
    {
      id: "open",
      label: t("docker.stacks.open"),
      onSelect: () => setSelected(stack.name),
    },
  ];
  const empty = !loaded ? (
    <LoadingState label={t("docker.stacks.loading")} />
  ) : error ? null : (
    <EmptyState
      icon={ContainerIcon}
      title={
        stacks.length === 0
          ? t("docker.stacks.empty", { root })
          : t("docker.stacks.noMatches")
      }
    />
  );
  return (
    <>
      <TableLayout
        actions={
          <>
            {nav}
            {canChange && (
              <AddButton
                variant="primary"
                compact={isMobile}
                label={t("docker.stacks.new")}
                onClick={() => setCreating(true)}
              />
            )}
          </>
        }
        end={
          <>
            <SearchBox
              value={search}
              onChange={setSearch}
              placeholder={t("docker.stacks.search")}
            />
            <ToolbarSelect
              value={filter}
              onChange={setFilter}
              label={t("docker.state")}
              options={[
                { value: "all", label: t("docker.allStatuses") },
                { value: "running", label: t("docker.stateRunning") },
                { value: "stopped", label: t("docker.stacks.state.stopped") },
                { value: "issues", label: t("docker.stacks.state.partial") },
                { value: "idle", label: t("docker.stacks.state.not-deployed") },
              ]}
            />
            <IconButton
              label={t("docker.refresh")}
              onClick={() => void refresh()}
            >
              <SyncIcon />
            </IconButton>
          </>
        }
      >
        {error && loaded && (
          <div className="p-3">
            <ErrorLine>{error}</ErrorLine>
          </div>
        )}
        {isMobile ? (
          <DockerPhoneList
            label={t("docker.stacks.title")}
            rows={visible}
            name={(stack) => stack.name}
            state={(stack) => stack.state}
            empty={empty}
          >
            {(stack) => (
              <ListRow
                key={stack.name}
                title={stack.name}
                badges={updateBadge(stack)}
                end={<StackStateBadge state={stack.state} />}
                onSelect={() => setSelected(stack.name)}
                menu={actionsFor(stack)}
              />
            )}
          </DockerPhoneList>
        ) : (
          <Table
            label={t("docker.stacks.title")}
            columns={columns}
            rows={visible}
            rowKey={(stack) => stack.name}
            openOnClick
            onRowOpen={(stack) => setSelected(stack.name)}
            rowActions={actionsFor}
            state={empty}
          />
        )}
      </TableLayout>
      <InlineView
        open={creating}
        onOpenChange={setCreating}
        title={t("docker.stacks.new")}
        footer={
          <FormFooter
            onCancel={() => setCreating(false)}
            onSave={() => void (source === "git" ? createFromGit() : create())}
            saveLabel={t("docker.stacks.create")}
            cancelLabel={t("common.cancel")}
            saving={saving}
            disabled={!ready}
          />
        }
      >
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto p-4">
          <Segmented
            label={t("docker.stacks.git.from")}
            value={source}
            onChange={(next) => setSource(next as "file" | "git")}
            className="self-start"
            options={[
              { value: "file", label: t("docker.stacks.git.fromFile") },
              { value: "git", label: t("docker.stacks.git.fromGit") },
            ]}
          />
          {source === "git" && (
            <GitStackFields
              value={gitForm}
              onChange={(next) => {
                setGitForm(next);
                if (!newName || newName === nameFromUrl(gitForm.url)) {
                  setNewName(nameFromUrl(next.url));
                }
              }}
            />
          )}
          <FormRow
            label={t("docker.stacks.name")}
            htmlFor="docker-stack-name"
            hint={
              newName && !nameValid
                ? undefined
                : t("docker.stacks.nameHint", { root })
            }
            error={
              newName && !nameValid ? t("docker.stacks.nameInvalid") : undefined
            }
          >
            <Input
              id="docker-stack-name"
              autoFocus
              value={newName}
              onChange={(event) => setNewName(event.target.value)}
              placeholder="web-app"
              spellCheck={false}
              className="font-mono"
            />
          </FormRow>
          {source === "file" && (
            <FormRow
              label={t("docker.stacks.compose")}
              className="min-h-0 flex-1"
            >
              <Pane
                edge="top"
                className="flex h-dialog min-h-0 flex-1 flex-col"
              >
                <ComposeEditor
                  value={newCompose}
                  onChange={setNewCompose}
                  placeholder={t("docker.stacks.compose")}
                />
              </Pane>
            </FormRow>
          )}
          {source === "file" && (
            <FormRow
              label={t("docker.stacks.envOptional")}
              htmlFor="docker-stack-env"
            >
              <Textarea
                id="docker-stack-env"
                value={newEnv}
                onChange={(event) => setNewEnv(event.target.value)}
                spellCheck={false}
                rows={5}
                placeholder="KEY=value"
                className="font-mono"
              />
            </FormRow>
          )}
        </div>
      </InlineView>
    </>
  );
}
