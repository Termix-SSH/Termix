import { ShellRoot } from "@/shell/ShellRoot";

/** The signed-in app. State lives in the shell controller, drawing in the layout. */
export function AppShell({
  username,
  onLogout,
}: {
  username: string;
  onLogout: (options?: { manual?: boolean }) => void;
}) {
  return <ShellRoot username={username} onLogout={onLogout} />;
}
