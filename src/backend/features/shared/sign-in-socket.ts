/** The terminal socket, as far as a browser sign-in needs it. */
export interface SignInSocket {
  send: (data: string) => void;
  on?: (event: "close", listener: () => void) => void;
}

export function send(
  socket: SignInSocket,
  message: Record<string, unknown>,
): void {
  try {
    socket.send(JSON.stringify(message));
  } catch {
    // socket already gone
  }
}
