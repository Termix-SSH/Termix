import { useEffect, useSyncExternalStore } from "react";
import { hasPendingStepUp, holdStepUp, subscribeStepUp } from "@/auth/step-up";
import { lazyPart } from "@/lib/lazy-part";

const StepUpCard = lazyPart(() =>
  import("./StepUpPrompt").then((m) => m.StepUpCard),
);

/** Mounted once by the shell; asks nothing until someone calls requestStepUp. */
export function StepUpPromptHost() {
  const open = useSyncExternalStore(
    subscribeStepUp,
    hasPendingStepUp,
    () => false,
  );
  useEffect(() => holdStepUp(), []);
  return open ? <StepUpCard /> : null;
}
