import React from "react";
import { toast } from "sonner";
import { useTranslation } from "@/app-api";
import { useCarefulConfirm } from "@/components/surface/careful-confirm";
import { getErrorMessage } from "@/lib/error-message";
import { NameList } from "../components/NameList";
import { useDockerApi } from "../docker-api";
import type { ResourceAction } from "../types";
import {
  prunable,
  type Resources,
  type ResourceSection,
} from "./resource-rows";

const PRUNE: Record<ResourceSection, ResourceAction> = {
  images: "prune-images",
  volumes: "prune-volumes",
  networks: "prune-networks",
};

/** The Prune button: says what goes away, then removes it. */
export function usePrune({
  sessionId,
  section,
  resources,
  listsVolumes,
  onDone,
  runAction,
}: {
  sessionId: string;
  section: ResourceSection;
  resources: Resources;
  /** False on Windows hosts, which have no disk use to prune through. */
  listsVolumes: boolean;
  onDone: () => void;
  runAction: (
    action: ResourceAction,
    body: Record<string, unknown>,
    key: string,
  ) => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const docker = useDockerApi();
  const { confirm } = useCarefulConfirm();
  const [pruning, setPruning] = React.useState(false);

  const ask = (title: string, names?: string[]) =>
    confirm({
      title,
      description: names?.length ? <NameList names={names} /> : undefined,
      confirmLabel: t("docker.resources.prune"),
      cancelLabel: t("common.cancel"),
    });

  const removeVolumes = async (
    which: "unnamed-volumes" | "named-volumes",
    names?: string[],
  ) => {
    setPruning(true);
    try {
      const result = await docker.pruneDisk(sessionId, which, names);
      toast.success(t("docker.disk.removed", { count: result.removed.length }));
      onDone();
    } catch (err) {
      toast.error(getErrorMessage(err, t("docker.disk.pruneFailed")));
    } finally {
      setPruning(false);
    }
  };

  // Named volumes get a question of their own that lists them. Podman and
  // old Docker would otherwise remove them with the unnamed ones.
  const pruneVolumes = async () => {
    const unused = resources.volumes
      .filter((volume) => !volume.inUse)
      .map((volume) => volume.name);
    const anonymous = unused.filter((name) => /^[0-9a-f]{64}$/.test(name));
    const named = unused.filter((name) => !anonymous.includes(name));
    if (unused.length === 0) return void toast.info(t("docker.disk.nothing"));
    if (
      anonymous.length > 0 &&
      (await ask(
        t("docker.disk.confirm.unnamed-volumes", { count: anonymous.length }),
      ))
    ) {
      await removeVolumes("unnamed-volumes");
    }
    if (
      named.length > 0 &&
      (await ask(
        t("docker.disk.confirm.named-volumes", { count: named.length }),
        named,
      ))
    ) {
      await removeVolumes("named-volumes", named);
    }
  };

  const prune = async () => {
    if (section === "volumes" && listsVolumes) return pruneVolumes();
    const names =
      section === "volumes" ? undefined : prunable(section, resources);
    if (names?.length === 0) return void toast.info(t("docker.disk.nothing"));
    const kind =
      section === "images"
        ? "image"
        : section === "volumes"
          ? "volume"
          : "network";
    if (!(await ask(t(`docker.resources.${kind}.confirmPrune`), names))) return;
    setPruning(true);
    await runAction(
      PRUNE[section],
      section === "images" ? { all: true } : {},
      "prune",
    );
    setPruning(false);
  };

  return { prune, pruning };
}
