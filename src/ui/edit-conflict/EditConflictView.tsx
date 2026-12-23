import "@/i18n/parts/edit-conflict";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, ButtonGroup } from "@/components/button";
import { OutsideCard } from "@/components/card";
import { SectionCard } from "@/components/section-card";
import { InlineView } from "@/components/surface/surface-scope";
import { cn } from "@/lib/utils";
import type { ConflictQuestion } from "./use-conflict";

/** What a value looks like. Null for one that is never shown. */
export type ValueText = string | null;

type Side = "mine" | "theirs";

/**
 * Two people changed the same fields: each field with both values, and
 * which one to keep. Nothing is picked for you.
 */
export function EditConflictView<T>({
  question,
  label,
  text,
  mono,
}: {
  question: ConflictQuestion<T>;
  label: (part: string) => string;
  text: (value: T, part: string) => ValueText;
  /** Parts drawn in the code font. */
  mono?: string[];
}) {
  const { t } = useTranslation();
  const [picks, setPicks] = useState<Record<string, Side>>({});
  const { parts, answer } = question;
  const done = parts.every((part) => picks[part]);
  const pickAll = (side: Side) =>
    setPicks(Object.fromEntries(parts.map((part) => [part, side])));

  return (
    <InlineView
      open
      onOpenChange={(open) => !open && answer(null)}
      title={t("editConflict.title")}
      footer={
        <div className="flex w-full flex-wrap items-center justify-end gap-2">
          <Button variant="ghost" onClick={() => answer(null)}>
            {t("common.cancel")}
          </Button>
          <Button
            variant="primary"
            disabled={!done}
            onClick={() =>
              answer(parts.filter((part) => picks[part] === "theirs"))
            }
          >
            {t("common.save")}
          </Button>
        </div>
      }
    >
      <p className="text-normal text-fg-dim">{t("editConflict.intro")}</p>
      {parts.length > 1 && (
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => pickAll("mine")}>
            {t("editConflict.keepAllMine")}
          </Button>
          <Button onClick={() => pickAll("theirs")}>
            {t("editConflict.takeAllTheirs")}
          </Button>
        </div>
      )}
      <OutsideCard>
        {parts.map((part) => {
          const name = label(part);
          const mine = text(question.mine, part);
          const theirs = text(question.theirs, part);
          // Two texts that read the same hide the difference: say it changed.
          const shown = (value: ValueText) =>
            value === null || mine === theirs
              ? t("editConflict.changed")
              : value || t("editConflict.empty");
          return (
            <SectionCard key={part} title={name} bodyClassName="@container">
              <dl className="grid gap-3 @md:grid-cols-2">
                {(
                  [
                    ["mine", mine, t("editConflict.yours")],
                    ["theirs", theirs, t("editConflict.theirs")],
                  ] as const
                ).map(([side, value, title]) => (
                  <div key={side} className="flex min-w-0 flex-col gap-1">
                    <dt className="text-small text-fg-dim">{title}</dt>
                    <dd
                      className={cn(
                        "max-h-list overflow-y-auto text-normal break-words whitespace-pre-wrap",
                        picks[part] && picks[part] !== side
                          ? "text-fg-dim"
                          : "text-fg",
                        mono?.includes(part) && "font-mono",
                      )}
                    >
                      {shown(value)}
                    </dd>
                  </div>
                ))}
              </dl>
              <ButtonGroup
                label={name}
                value={(picks[part] ?? "") as Side}
                onChange={(side) =>
                  setPicks((now) => ({ ...now, [part]: side }))
                }
                items={[
                  { value: "mine", label: t("editConflict.keepMine") },
                  { value: "theirs", label: t("editConflict.takeTheirs") },
                ]}
              />
            </SectionCard>
          );
        })}
      </OutsideCard>
    </InlineView>
  );
}
