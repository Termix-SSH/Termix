import { lazy, Suspense } from "react";
import { askGroupName, useGroupNaming } from "./tab-groups";

const NewGroupDialog = lazy(() => import("./NewGroupDialog"));

/** Asks for the name once a tab menu chose New group. */
export function NewGroupPrompt({
  onName,
}: {
  onName: (tabId: string, name: string) => void;
}) {
  const tabId = useGroupNaming();
  if (!tabId) return null;
  return (
    <Suspense fallback={null}>
      <NewGroupDialog
        onCancel={() => askGroupName(null)}
        onName={(name) => {
          onName(tabId, name);
          askGroupName(null);
        }}
      />
    </Suspense>
  );
}
