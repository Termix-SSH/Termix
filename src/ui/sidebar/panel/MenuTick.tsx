import { CheckIcon } from "@/components/icons";

/** The check by the picked entry, and the same room beside the others. */
export function MenuTick({ picked }: { picked: boolean }) {
  return picked ? (
    <CheckIcon className="size-3 shrink-0 text-accent" />
  ) : (
    <span className="size-3 shrink-0 inline-block" />
  );
}
