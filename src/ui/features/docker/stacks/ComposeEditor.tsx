import React from "react";
import { LoadingState } from "@/components/loading-state";

const CodeEditor = React.lazy(() =>
  import("@/components/code-editor").then((module) => ({
    default: module.CodeEditor,
  })),
);

/** The Files text editor, set up for a compose file. Ctrl+S saves. */
export function ComposeEditor({
  value,
  onChange,
  onSave,
  placeholder,
  fileName = "compose.yaml",
}: {
  value: string;
  onChange: (value: string) => void;
  onSave?: () => void;
  placeholder: string;
  fileName?: string;
}): React.ReactElement {
  return (
    <div
      className="min-h-0 flex-1"
      onKeyDownCapture={(event) => {
        if ((event.ctrlKey || event.metaKey) && event.key === "s") {
          event.preventDefault();
          onSave?.();
        }
      }}
    >
      <React.Suspense fallback={<LoadingState />}>
        <CodeEditor
          fileName={fileName}
          value={value}
          placeholder={placeholder}
          onChange={onChange}
          onFocus={() => {}}
          onBlur={() => {}}
          fontSize={13}
        />
      </React.Suspense>
    </div>
  );
}
