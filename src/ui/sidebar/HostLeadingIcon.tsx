import { useMemo, useState, type ReactNode } from "react";
import type { Host } from "@/types/ui-types";
import {
  IconGlyph,
  type IconGlyphSize,
} from "@/components/data-view/DataValues";
import type { DataValue } from "@/components/data-view/data-value";
import { OsLogo } from "@/components/os-logo";
import { HostIconEl } from "@/components/host-icon";
import { isHostIcon } from "@/components/host-icon-ids";
import { osLogoId, useHostOs } from "@/hosts/host-os";
import { cn } from "@/lib/utils";
import { hostIconsFor, useHostIcons } from "./host-contributions";

type IconValue = Extract<DataValue, { shape: "icon" }>;

const SHAPES = ["icon"] as const;

/**
 * The icon left of a host's name: the icon the user picked, else the first
 * plugin icon by order, else the logo of the OS the host last reported, else
 * `fallback` (or nothing).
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
  const os = useHostOs(host.id);
  const logo = osLogoId(os);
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
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one reporter per item id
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
      {isHostIcon(host.icon) ? (
        <HostIconEl
          icon={host.icon}
          className={cn(size === "large" && "size-4", className)}
        />
      ) : winner ? (
        <IconGlyph value={winner} size={size} className={className} />
      ) : logo ? (
        <OsLogo
          id={logo}
          label={os ?? undefined}
          className={cn(size === "large" && "size-4", className)}
        />
      ) : (
        fallback
      )}
    </>
  );
}
