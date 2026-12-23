import "@/i18n/parts/job-speed";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import { formatBytes } from "@/lib/format";
import { jobsStore, type ClientJob } from "./index";

const MB = 1024 * 1024;
const SPEEDS = [MB / 2, MB, 2 * MB, 5 * MB, 10 * MB, 25 * MB, 50 * MB];

/** Picks how fast one running transfer may go. */
export default function JobSpeed({
  job,
  onError,
}: {
  job: ClientJob;
  onError: () => void;
}) {
  const { t } = useTranslation();
  const limit = job.speedLimit ?? null;
  const perSecond = (bytes: number) =>
    t("jobSpeed.perSecond", { amount: formatBytes(bytes) });
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm" variant="ghost">
          {limit ? perSecond(limit) : t("jobSpeed.speed")}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuRadioGroup
          value={String(limit ?? "default")}
          onValueChange={(value) =>
            void jobsStore()
              .setSpeed(job.id, value === "default" ? null : Number(value))
              .catch(onError)
          }
        >
          <DropdownMenuRadioItem value="default">
            {t("jobSpeed.default")}
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="0">
            {t("jobSpeed.none")}
          </DropdownMenuRadioItem>
          {SPEEDS.map((speed) => (
            <DropdownMenuRadioItem key={speed} value={String(speed)}>
              {perSecond(speed)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
