import { act, renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import { ConnectionLogProvider } from "@/components/connection/ConnectionLogContext";
import { useConnectionLog } from "@/components/connection/use-connection-log";

it("leaves out a line that only repeats the one before", () => {
  const { result } = renderHook(useConnectionLog, {
    wrapper: ConnectionLogProvider,
  });
  const failed = {
    type: "error",
    stage: "tcp",
    message: "Connection refused",
  } as const;
  const trying = { type: "info", stage: "tcp", message: "Connecting" } as const;
  act(() => {
    result.current.addLog(failed);
    result.current.addLog(failed);
    result.current.addLog(trying);
    result.current.addLog(failed);
  });
  const lines = () => result.current.logs.map((line) => line.message);
  expect(lines()).toEqual([
    "Connection refused",
    "Connecting",
    "Connection refused",
  ]);
  act(() => result.current.setLogs([trying, trying, failed]));
  expect(lines()).toEqual(["Connecting", "Connection refused"]);
});
