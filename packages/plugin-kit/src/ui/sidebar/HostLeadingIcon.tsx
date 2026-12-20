import { useMemo, useState, type ReactNode } from "react";
import type { Host } from "@/types/ui-types";
import {
  IconGlyph,
  type IconGlyphSize,
} from "@/components/data-view/DataValues";
import type { DataValue } from "@/components/data-view/data-value";
import { hostIconsFor, useHostIcons } from "./host-contributions";

type IconValue = Extract<DataValue, { shape: "icon" }>;

const SHAPES = ["icon"] as const;

/**
 * The icon a plugin gives a host, for a layout to draw left of the host's
 * name. The first plugin by order with an answer wins. Shows `fallback`
 * (or nothing) when no plugin has one.
 */
export function HostLeadingIcon({
  host,
  size = "compact",
  className,
  fallback = null,
}: {
  host: Host;
  size?: IconGlyphSize;
  className?: string;
  fallback?: ReactNode;
}) {
  const items = hostIconsFor(useHostIcons(), host);
  const [answers, setAnswers] = useState<Record<string, IconValue | null>>({});
  const context = useMemo(() => ({ host }), [host]);
  const row = String(host.id);
  const reporters = useMemo(
    () =>
      Object.fromEntries(
        items.map((item) => [
          item.id,
          (value: DataValue[] | null) => {
            const first = value?.find((part) => part.shape === "icon") as
              IconValue | undefined;
            setAnswers((prev) =>
              (prev[item.id] ?? null) === (first ?? null)
                ? prev
                : { ...prev, [item.id]: first ?? null },
            );
          },
        ]),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items.map((item) => item.id).join("\n")],
  );
  const winner = items
    .map((item) => answers[item.id])
    .find((value): value is IconValue => !!value);

  return (
    <>
      {items.map((item) => {
        const Reporter = item.value!;
        return (
          <Reporter
            key={item.id}
            context={context}
            rowKey={row}
            shapes={SHAPES}
            report={reporters[item.id]}
          />
        );
      })}
      {winner ? (
        <IconGlyph value={winner} size={size} className={className} />
      ) : (
        fallback
      )}
    </>
  );
}
