/**
 * Email core itself sends, like a password reset code. The alerts feature
 * holds the SMTP settings, so it hands core its mailer when it starts.
 */

interface ServerMailer {
  /** Whether an admin set up an SMTP server. */
  ready(): Promise<boolean>;
  send(message: { to: string[]; subject: string; text: string }): Promise<void>;
}

let mailer: ServerMailer | null = null;

/** Returns the function that takes the mailer away again. */
export function serveMail(next: ServerMailer): () => void {
  mailer = next;
  return () => {
    if (mailer === next) mailer = null;
  };
}

export async function mailReady(): Promise<boolean> {
  try {
    return (await mailer?.ready()) ?? false;
  } catch {
    return false;
  }
}

export async function sendServerMail(
  to: string,
  subject: string,
  text: string,
): Promise<void> {
  if (!mailer) throw new Error("No mail server is set up");
  await mailer.send({ to: [to], subject, text });
}
