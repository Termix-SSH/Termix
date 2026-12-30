/**
 * An SSH server in process that really checks logins, for tests that change
 * them. Every user name is a host of its own. The scripts Termix sends are
 * not run here: it reads which one came in and does the same to the account.
 * What the scripts do on real systems is tested in containers.
 */
import net, { type AddressInfo } from "node:net";
import { Server, utils } from "ssh2";

export interface Account {
  password: string;
  /** Bodies of the public keys that open it. */
  keys: Set<string>;
  sudo?: boolean;
  /** Says no to a new password. */
  policy?: boolean;
  /** Takes the new password but wants yet another one at the next login. */
  mustChange?: boolean;
  noPasswords?: boolean;
  /** Writes keys, and then does not let them in. */
  ignoresNewKeys?: boolean;
  /** Drops everyone who connects. */
  off?: boolean;
  /** Asks for a code after the right login. */
  code?: boolean;
  /** Lets anyone in. */
  open?: boolean;
  lockout?: boolean;
}

type LoginStep =
  | "refused"
  | "in"
  | "inspect"
  | "add"
  | "added"
  | "drop"
  | "dropped"
  | "set"
  | "was-set"
  | "restore"
  | "restored";

export interface LoginServer {
  port: number;
  accounts: Map<string, Account>;
  /** Every step in order, like "web in". */
  steps: string[];
  onStep: (user: string, step: LoginStep) => void;
  /** Everything that came in as a command line. */
  commands: string[];
  close: () => Promise<void>;
}

const value = (script: string, name: string) =>
  new RegExp(`(?:^|[\\s])${name}='([^']*)'`, "m").exec(script)?.[1] ?? "";

export async function startLoginServer(): Promise<LoginServer> {
  const accounts = new Map<string, Account>();
  const clients = new Set<{ end: () => void }>();
  const server: LoginServer = {
    port: 0,
    accounts,
    steps: [],
    onStep: () => {},
    commands: [],
    close: () =>
      new Promise((resolve) => {
        for (const client of clients) client.end();
        ssh.close(() => resolve());
      }),
  };
  const step = (user: string, name: LoginStep) => {
    server.steps.push(`${user} ${name}`);
    server.onStep(user, name);
  };

  /** Does what the script would do and answers what it would print. */
  const answer = (user: string, account: Account, script: string): string => {
    const [newKey, oldKey] = [value(script, "NB"), value(script, "OB")];
    if (script.includes("say settool")) {
      step(user, "inspect");
      return [
        "os=Linux",
        `user=${user}`,
        `root=${account.sudo === false ? "" : "sudo"}`,
        "local=1",
        "writable=1",
        "settool=1",
        ...(account.keys.has(newKey) ? ["new=1"] : []),
        ...(account.keys.has(oldKey) ? ["old=1"] : []),
        `passwords=${account.noPasswords ? "no" : "yes"}`,
        ...(account.lockout ? ["lockout=1"] : []),
        "end=1",
      ].join("\n");
    }
    if (script.includes("LINE='")) {
      if (value(script, "LINE")) {
        step(user, "add");
        if (account.keys.has(newKey)) return "had=1\nend=1";
        if (!account.ignoresNewKeys) account.keys.add(newKey);
        step(user, "added");
        return "end=1";
      }
      if (value(script, "KEEP") === "" && /^KEEP=1$/m.test(script)) {
        if (!account.keys.has(newKey)) return "fail=new-key-missing";
      }
      step(user, "drop");
      const had = account.keys.delete(oldKey);
      step(user, "dropped");
      return had ? "old=1\nend=1" : "end=1";
    }
    if (script.includes("chpasswd -e")) {
      step(user, "restore");
      account.password = /IN="\$U:"'([^']*)'/.exec(script)![1].slice(5);
      account.mustChange = false;
      step(user, "restored");
      return "end=1";
    }
    step(user, "set");
    const hash = `hash=$old$${account.password}`;
    if (account.policy) return `${hash}\nfail=policy`;
    account.password = value(script, "NEW");
    step(user, "was-set");
    return `${hash}\nend=1`;
  };

  const ssh = new Server(
    { hostKeys: [utils.generateKeyPairSync("ed25519").private] },
    (client) => {
      clients.add(client);
      client.on("close", () => clients.delete(client));
      client.on("error", () => {});
      let user = "";
      // A step that throws is a connection that drops there.
      const dropped = (work: () => unknown) => {
        try {
          work();
        } catch {
          client.end();
        }
      };
      client.on("authentication", (auth) =>
        dropped(() => {
          user = auth.username;
          const account = accounts.get(user);
          if (!account || account.off) return client.end();
          const methods = [
            "publickey" as const,
            ...(account.noPasswords ? [] : ["password" as const]),
          ];
          if (auth.method === "none") {
            return account.open ? auth.accept() : auth.reject(methods);
          }
          const right =
            auth.method === "password"
              ? !account.noPasswords && auth.password === account.password
              : auth.method === "publickey" &&
                account.keys.has(auth.key.data.toString("base64"));
          if (!right) {
            step(user, "refused");
            return auth.reject(methods);
          }
          if (account.code) return auth.reject(["keyboard-interactive"], true);
          // Without a signature it is only a question.
          if (auth.method !== "publickey" || auth.signature) step(user, "in");
          auth.accept();
        }),
      );
      client.on("ready", () => {
        (client as unknown as { setNoDelay(on: boolean): void }).setNoDelay(
          true,
        );
        client.on("tcpip", (accept, _reject, info) => {
          const stream = accept();
          const socket = net.connect(info.destPort, info.destIP);
          socket.on("error", () => stream.end());
          stream.on("error", () => socket.destroy());
          socket.pipe(stream).pipe(socket);
        });
        client.on("session", (acceptSession) => {
          const session = acceptSession();
          session.on("env", (accept) => accept?.());
          session.on("exec", (accept, _reject, info) => {
            const stream = accept();
            server.commands.push(info.command);
            const account = accounts.get(user)!;
            const say = (text: string) => {
              stream.write(`${text}\n`);
              stream.exit(0);
              stream.end();
            };
            if (info.command === "uname -s") return say("Linux");
            if (info.command.startsWith("echo ")) {
              if (!account.mustChange) return say(info.command.slice(5));
              stream.stderr.write("Your password has expired. Change it.\n");
              stream.exit(1);
              return stream.end();
            }
            let script = "";
            stream.on("data", (chunk: Buffer) => (script += chunk));
            stream.on("end", () =>
              dropped(() => say(answer(user, account, script))),
            );
          });
        });
      });
    },
  );
  await new Promise<void>((resolve) => ssh.listen(0, "127.0.0.1", resolve));
  server.port = (ssh.address() as AddressInfo).port;
  return server;
}
