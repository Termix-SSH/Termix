import { id } from "@/features/ssh-terminal/macros/macro-id";
import type { MacroStep } from "@/features/ssh-terminal/macros/terminal-macros";

export function createStep(type: MacroStep["type"]): MacroStep {
  const stepId = id();
  switch (type) {
    case "send":
      return { id: stepId, type, text: "", pressEnter: true };
    case "delay":
      return { id: stepId, type, milliseconds: 1000 };
    case "wait":
      return {
        id: stepId,
        type,
        pattern: "",
        isRegex: false,
        timeoutMs: 10000,
        onTimeout: "stop",
      };
    case "if":
      return {
        id: stepId,
        type,
        pattern: "",
        isRegex: false,
        then: [],
        else: [],
      };
    case "repeat":
      return { id: stepId, type, count: 2, steps: [] };
  }
}
