import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { toast } from "sonner";
import { useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/dialog";
import { EmptyState } from "@/components/empty-state";
import { ErrorLine, FormRow } from "@/components/form-row";
import { FormStackContext } from "@/components/form-stack-context";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  BookmarkIcon,
  PencilIcon,
  PlusIcon,
  SyncIcon,
  TrashIcon,
} from "@/components/icons";
import { Input } from "@/components/input";
import { List, ListRow } from "@/components/list";
import { LoadingState } from "@/components/loading-state";
import type { RowAction } from "@/components/row-actions";
import { apiErrorMessage, getErrorMessage } from "@/lib/error-message";
import {
  WORKSPACE_NAME_MAX,
  type SavedWorkspaceSummary,
} from "@/types/saved-workspaces/payload";
import { cn } from "@/lib/utils";
import type { WorkspaceActions } from "./actions";

/** A name field with its button, for a new workspace and for a rename. */
function NameForm({
  label,
  initial = "",
  submitLabel,
  primary = false,
  autoFocus = false,
  onSubmit,
  onCancel,
}: {
  label: string;
  initial?: string;
  submitLabel: string;
  primary?: boolean;
  autoFocus?: boolean;
  /** Resolves true once it is done, and throws the reason it can't be. */
  onSubmit: (name: string) => Promise<boolean>;
  onCancel?: () => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(initial);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (!name.trim()) return setError(t("nameNeeded"));
    setBusy(true);
    setError("");
    try {
      if (await onSubmit(name.trim())) setName("");
    } catch (failure) {
      setError(getErrorMessage(failure));
    }
    setBusy(false);
  };

  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => void submit(event)}
    >
      <FormStackContext.Provider value={true}>
        <FormRow label={label} error={error}>
          <Input
            autoFocus={autoFocus}
            value={name}
            maxLength={WORKSPACE_NAME_MAX}
            onChange={(event) => {
              setName(event.target.value);
              setError("");
            }}
          />
        </FormRow>
      </FormStackContext.Provider>
      <div className="flex justify-end gap-2">
        {onCancel && (
          <Button type="button" variant="ghost" onClick={onCancel}>
            {t("cancel")}
          </Button>
        )}
        <Button
          type="submit"
          variant={primary ? "primary" : undefined}
          disabled={busy}
        >
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}

interface Question {
  title: string;
  body: string;
  confirmLabel: string;
  answer: (ok: boolean) => void;
}

function QuestionButtons({ question }: { question: Question }) {
  const { t } = useTranslation();
  const yes = useRef<HTMLButtonElement>(null);
  // A tick later, since the menu that closes hands the focus back first.
  useEffect(() => {
    const timer = setTimeout(() => yes.current?.focus(), 0);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div className="flex justify-end gap-2">
      <Button
        type="button"
        variant="ghost"
        onClick={() => question.answer(false)}
      >
        {t("cancel")}
      </Button>
      <Button
        ref={yes}
        type="button"
        variant="danger"
        onClick={() => question.answer(true)}
      >
        {question.confirmLabel}
      </Button>
    </div>
  );
}

/** Saves the open tabs under a name, and opens saved ones again. */
export function WorkspacesDialog({ actions }: { actions: WorkspaceActions }) {
  const { t } = useTranslation();
  const [workspaces, setWorkspaces] = useState<SavedWorkspaceSummary[] | null>(
    null,
  );
  const [error, setError] = useState("");
  const [renaming, setRenaming] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      setWorkspaces(await actions.list());
      setError("");
    } catch (failure) {
      setError(apiErrorMessage(failure, t("loadFailed")));
    }
  }, [actions, t]);

  useEffect(() => {
    void load();
  }, [load]);

  // Asked in the dialog itself: the shell's own questions show behind it.
  const [question, setQuestion] = useState<Question | null>(null);
  const ask = (asked: Omit<Question, "answer">) =>
    new Promise<boolean>((resolve) => {
      setQuestion({
        ...asked,
        answer: (ok) => {
          setQuestion(null);
          resolve(ok);
        },
      });
    });

  const close = () => actions.showDialog(false);
  const rows = workspaces ?? [];

  /** Asks first, since the tabs saved before are gone after it. */
  const update = async (workspace: SavedWorkspaceSummary) => {
    const ok = await ask({
      title: t("updateTitle", { name: workspace.name }),
      body: t("updateBody"),
      confirmLabel: t("update"),
    });
    if (ok) {
      await actions.saveOpenTabs({ id: workspace.id });
      await load();
    }
    return ok;
  };

  const save = async (name: string) => {
    const same = rows.find((workspace) => workspace.name === name);
    if (same) return update(same);
    await actions.saveOpenTabs({ name });
    await load();
    return true;
  };

  /** Runs one change of the list and shows why it failed. */
  const change = async (run: () => Promise<unknown>) => {
    try {
      await run();
    } catch (failure) {
      toast.error(getErrorMessage(failure));
    }
    await load();
  };

  const open = (workspace: SavedWorkspaceSummary, replace: boolean) => {
    close();
    void actions.open(workspace.id, replace);
  };

  const move = (index: number, by: number) => {
    const next = [...rows];
    const [moved] = next.splice(index, 1);
    next.splice(index + by, 0, moved);
    setWorkspaces(next);
    void change(() => actions.reorder(next.map(({ id }) => id)));
  };

  const remove = async (workspace: SavedWorkspaceSummary) => {
    const ok = await ask({
      title: t("deleteTitle", { name: workspace.name }),
      body: t("deleteBody"),
      confirmLabel: t("delete"),
    });
    if (ok) await change(() => actions.remove(workspace.id));
  };

  const menuFor = (
    workspace: SavedWorkspaceSummary,
    index: number,
  ): RowAction[] => [
    {
      id: "add",
      label: t("addToOpen"),
      icon: <PlusIcon />,
      onSelect: () => open(workspace, false),
    },
    {
      id: "update",
      label: t("update"),
      icon: <SyncIcon />,
      onSelect: () =>
        void update(workspace).catch((failure: unknown) =>
          toast.error(getErrorMessage(failure)),
        ),
    },
    {
      id: "rename",
      label: t("rename"),
      icon: <PencilIcon />,
      onSelect: () => setRenaming(workspace.id),
    },
    {
      id: "up",
      label: t("moveUp"),
      icon: <ArrowUpIcon />,
      disabled: index === 0,
      separator: true,
      onSelect: () => move(index, -1),
    },
    {
      id: "down",
      label: t("moveDown"),
      icon: <ArrowDownIcon />,
      disabled: index === rows.length - 1,
      onSelect: () => move(index, 1),
    },
    {
      id: "delete",
      label: t("delete"),
      icon: <TrashIcon />,
      danger: true,
      separator: true,
      onSelect: () => void remove(workspace),
    },
  ];

  const row = (workspace: SavedWorkspaceSummary, index: number) =>
    renaming === workspace.id ? (
      <div key={workspace.id} className="p-2">
        <NameForm
          label={t("renameLabel", { name: workspace.name })}
          initial={workspace.name}
          submitLabel={t("rename")}
          autoFocus
          onCancel={() => setRenaming(null)}
          onSubmit={async (name) => {
            await actions.rename(workspace.id, name).catch((failure) => {
              throw new Error(apiErrorMessage(failure, t("saveFailed")), {
                cause: failure,
              });
            });
            setRenaming(null);
            await load();
            return true;
          }}
        />
      </div>
    ) : (
      <ListRow
        key={workspace.id}
        icon={<BookmarkIcon />}
        title={workspace.name}
        detail={t("tabCount", { count: workspace.tabCount })}
        onOpen={() => open(workspace, true)}
        actions={
          <Button
            type="button"
            variant="ghost"
            aria-label={t("openNamed", { name: workspace.name })}
            onClick={() => open(workspace, true)}
          >
            {t("open")}
          </Button>
        }
        menu={menuFor(workspace, index)}
      />
    );

  return (
    <Dialog open onOpenChange={(next) => !next && close()}>
      <DialogContent
        onEscapeKeyDown={(event) => {
          if (!question && renaming === null) return;
          // Only the question or the rename ends, the dialog stays.
          event.preventDefault();
          if (question) question.answer(false);
          else setRenaming(null);
        }}
      >
        <DialogHeader>
          <DialogTitle>{question ? question.title : t("title")}</DialogTitle>
          <DialogDescription>
            {question ? question.body : t("hint")}
          </DialogDescription>
        </DialogHeader>
        {question && <QuestionButtons question={question} />}
        {/* Hidden, not gone, so a typed name is still there after a no. */}
        <div className={cn("flex flex-col gap-4", question && "hidden")}>
          <NameForm
            label={t("nameLabel")}
            submitLabel={t("save")}
            primary
            onSubmit={save}
          />
          {error ? (
            <div className="flex flex-wrap items-center gap-2">
              <ErrorLine className="min-w-0 flex-1">{error}</ErrorLine>
              <Button type="button" onClick={() => void load()}>
                {t("retry")}
              </Button>
            </div>
          ) : workspaces === null ? (
            <LoadingState />
          ) : (
            <List
              label={t("title")}
              className="max-h-list overflow-y-auto"
              empty={<EmptyState icon={BookmarkIcon} title={t("empty")} />}
            >
              {rows.map(row)}
            </List>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
