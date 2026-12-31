import type { SourceMachineInfo } from "@/types/host-sources";

export const newMachines = (machines: SourceMachineInfo[]) =>
  machines.filter((machine) => machine.status === "new" && !machine.optional);
