/**
 * The shell context hooks over a fixed shell, for component tests that mock
 * "@/shell/controller/shell-context".
 */
export function mockShellContext(shell: () => unknown) {
  const select = (pick: (value: unknown) => unknown) => pick(shell());
  return {
    useShellController: shell,
    useOptionalShellController: shell,
    useShell: select,
    useOptionalShell: select,
    useShellReader: () => shell,
  };
}
