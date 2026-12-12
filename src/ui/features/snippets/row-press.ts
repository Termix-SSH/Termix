import type { KeyboardEvent } from "react";

/**
 * Click and keyboard props for a list row that holds a checkbox. A real
 * button there would nest the checkbox's own button, which HTML forbids.
 */
export function rowPress(onPress: () => void) {
  return {
    role: "button" as const,
    tabIndex: 0,
    onClick: onPress,
    onKeyDown: (event: KeyboardEvent) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      onPress();
    },
  };
}
