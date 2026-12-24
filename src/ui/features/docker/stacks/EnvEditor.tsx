import React from "react";
import { useTranslation } from "@/app-api";
import { Button, IconButton } from "@/components/button";
import { EyeClosedIcon, EyeIcon, TrashIcon } from "@/components/icons";
import { Input } from "@/components/input";
import { ActionRow, Pane } from "@/components/pane";
import { Textarea } from "@/components/textarea";
import { ViewTabs } from "@/components/view-tabs";
import { parseEnv, serializeEnv } from "./stack-utils";

interface EnvEditorProps {
  value: string;
  onChange: (value: string) => void;
  /** More buttons for the action row. */
  actions?: React.ReactNode;
}

export function EnvEditor({
  value,
  onChange,
  actions,
}: EnvEditorProps): React.ReactElement {
  const { t } = useTranslation();
  const [mode, setMode] = React.useState<"table" | "raw">("table");
  const [revealed, setRevealed] = React.useState<Set<number>>(new Set());
  const [lines, setLines] = React.useState(() => parseEnv(value));

  // Rows with an empty name live only here until they get one.
  React.useEffect(() => {
    if (value !== serializeEnv(lines)) setLines(parseEnv(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a value from outside replaces the rows
  }, [value]);

  const update = (next: typeof lines) => {
    setLines(next);
    onChange(serializeEnv(next));
  };

  const toggle = (index: number) =>
    setRevealed((current) => {
      const next = new Set(current);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });

  // Rows below move up one, so what is shown moves with them.
  const remove = (index: number) => {
    setRevealed(
      (current) =>
        new Set(
          [...current]
            .filter((row) => row !== index)
            .map((row) => (row > index ? row - 1 : row)),
        ),
    );
    update(lines.filter((_, i) => i !== index));
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ActionRow
        end={
          <>
            {actions}
            {mode === "table" && (
              <Button
                onClick={() =>
                  update([...lines, { kind: "kv", key: "", value: "" }])
                }
              >
                {t("docker.stacks.addVariable")}
              </Button>
            )}
          </>
        }
      >
        <ViewTabs
          label={t("docker.stacks.env")}
          value={mode}
          onChange={setMode}
          tabs={[
            { id: "table", label: t("docker.stacks.envTable") },
            { id: "raw", label: t("docker.stacks.envRaw") },
          ]}
        />
      </ActionRow>
      <Pane edge="top" className="flex min-h-0 flex-1 flex-col">
        {mode === "raw" ? (
          <Textarea
            value={value}
            onChange={(event) => onChange(event.target.value)}
            spellCheck={false}
            className="min-h-0 flex-1 resize-none font-mono"
            aria-label={t("docker.stacks.envRaw")}
          />
        ) : (
          <div className="min-h-0 flex-1 overflow-auto">
            {lines.every((line) => line.kind === "raw") && (
              <p className="p-6 text-center text-normal text-fg-dim">
                {t("docker.stacks.noVariables")}
              </p>
            )}
            <div className="flex flex-col gap-1 p-3">
              {lines.map((line, index) =>
                line.kind === "kv" ? (
                  <div key={index} className="flex items-center gap-1">
                    <Input
                      aria-label={t("docker.stacks.variableName")}
                      value={line.key}
                      onChange={(event) =>
                        update(
                          lines.map((item, i) =>
                            i === index
                              ? { ...line, key: event.target.value }
                              : item,
                          ),
                        )
                      }
                      placeholder={t("docker.stacks.variableName")}
                      spellCheck={false}
                      className="w-1/3 shrink-0 font-mono"
                    />
                    <Input
                      aria-label={t("docker.stacks.variableValue")}
                      value={line.value}
                      type={revealed.has(index) ? "text" : "password"}
                      onChange={(event) =>
                        update(
                          lines.map((item, i) =>
                            i === index
                              ? { ...line, value: event.target.value }
                              : item,
                          ),
                        )
                      }
                      placeholder={t("docker.stacks.variableValue")}
                      spellCheck={false}
                      autoComplete="off"
                      className="font-mono"
                    />
                    <IconButton
                      label={t("docker.stacks.reveal")}
                      onClick={() => toggle(index)}
                    >
                      {revealed.has(index) ? <EyeClosedIcon /> : <EyeIcon />}
                    </IconButton>
                    <IconButton
                      label={t("common.remove")}
                      onClick={() => remove(index)}
                    >
                      <TrashIcon />
                    </IconButton>
                  </div>
                ) : line.text.trim().startsWith("#") ? (
                  <div
                    key={index}
                    className="truncate px-1 font-mono text-small text-fg-dim"
                  >
                    {line.text}
                  </div>
                ) : null,
              )}
            </div>
          </div>
        )}
      </Pane>
    </div>
  );
}
