import { useEffect, useState } from "react";
import { TOTPDialog } from "@/ssh/dialogs/TOTPDialog";
import { SSHAuthDialog } from "@/ssh/dialogs/SSHAuthDialog";
import { PassphraseDialog } from "@/ssh/dialogs/PassphraseDialog";
import { BrowserSignInDialog } from "@/ssh/dialogs/BrowserSignInDialog";
import { BrowserCheckDialog } from "@/ssh/dialogs/BrowserCheckDialog";
import { HostKeyVerificationDialog } from "@/ssh/dialogs/HostKeyVerificationDialog";
import { ConnectVerifyPrompt } from "@/auth/StepUpPrompt";
import { asksForFactor } from "@/auth/step-up";
import { PanePrompt } from "@/components/surface/surface-scope";
import { Button } from "@/components/button";
import { Input } from "@/components/input";
import { rememberUsername, validUsername } from "@/lib/ask-username";
import { useTranslation } from "@/app-api";
import { TmuxSessionPicker } from "../TmuxSessionPicker";
import { sendToBroadcastGroup } from "../../terminal-tools/broadcast/broadcast-store";
import { sessionClipboard } from "../session/clipboard";
import * as prompts from "../session/prompt-actions";
import { AgentKeyPrompt } from "./AgentKeyPrompt";
import { useSessionState } from "./use-session-state";
import type { TerminalSession } from "../session/terminal-session";

function focusLater(session: TerminalSession) {
  setTimeout(() => session.term?.focus(), 0);
}

function AskUsername({
  session,
  backgroundColor,
}: {
  session: TerminalSession;
  backgroundColor: string;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState("");
  const open = useSessionState(session, (s) => ({ on: s.askingUsername })).on;
  const hc = session.props.hostConfig;
  const recent = open ? session.recentUsernames() : [];
  const submit = () => {
    const name = draft.trim();
    if (!validUsername(name)) return;
    session.submitUsername(name, (value) => rememberUsername(hc.id, value));
  };
  return (
    <PanePrompt
      open={open}
      // Above the connection line, like the other sign in prompts.
      layer="connection"
      backgroundColor={backgroundColor}
      title={t("terminal.askUsername.title")}
      description={t("terminal.askUsername.description", {
        host: hc.name || hc.ip,
      })}
      onCancel={() => session.set({ askingUsername: false })}
      actions={
        <>
          <Button
            variant="ghost"
            onClick={() => {
              session.set({ askingUsername: false });
              session.setError(t("terminal.askUsername.cancelled"));
            }}
          >
            {t("common.cancel")}
          </Button>
          <Button
            variant="primary"
            disabled={!validUsername(draft)}
            onClick={submit}
          >
            {t("terminal.askUsername.connect")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-2">
        <Input
          autoFocus
          value={draft}
          className="font-mono"
          aria-label={t("terminal.askUsername.title")}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") submit();
          }}
        />
        {recent.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {recent.map((name) => (
              <Button
                key={name}
                size="sm"
                className="font-mono"
                onClick={() => setDraft(name)}
              >
                {name}
              </Button>
            ))}
          </div>
        )}
      </div>
    </PanePrompt>
  );
}

function CustomKey({
  session,
  inBroadcast,
}: {
  session: TerminalSession;
  inBroadcast: boolean;
}) {
  const { t } = useTranslation();
  const [key, setKey] = useState("");
  const open = useSessionState(session, (s) => ({ on: s.customKeyOpen })).on;
  useEffect(() => {
    if (open) setKey("");
  }, [open]);
  const close = () => session.set({ customKeyOpen: false });
  const send = () => {
    const code = key.toLowerCase().charCodeAt(0) - 96;
    if (!(code >= 1 && code <= 26)) return;
    const char = String.fromCharCode(code);
    if (inBroadcast) {
      void sendToBroadcastGroup(char, { raw: true });
    } else {
      session.sendUserInput(char);
    }
    close();
    focusLater(session);
  };
  return (
    <PanePrompt
      open={open}
      title={t("terminalTools.keys.customTitle")}
      description={t("terminalTools.keys.customDescription")}
      onCancel={close}
      actions={
        <>
          <Button variant="ghost" onClick={close}>
            {t("common.cancel")}
          </Button>
          <Button
            variant="primary"
            disabled={!/^[a-zA-Z]$/.test(key)}
            onClick={send}
          >
            {t("terminalTools.broadcast.send")}
          </Button>
        </>
      }
    >
      <Input
        autoFocus
        value={key}
        maxLength={1}
        className="w-control text-center font-mono"
        aria-label={t("terminalTools.keys.customTitle")}
        onChange={(e) => setKey(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") send();
        }}
      />
    </PanePrompt>
  );
}

function LinkPrompt({ session }: { session: TerminalSession }) {
  const { t } = useTranslation();
  const url = useSessionState(session, (s) => ({ url: s.linkDialog })).url;
  const close = () => session.set({ linkDialog: null });
  return (
    <PanePrompt
      open={!!url}
      title={t("terminal.linkDialogTitle")}
      description={
        <span className="select-all break-all font-mono text-fg">{url}</span>
      }
      onCancel={close}
      actions={
        <>
          <Button variant="ghost" onClick={close}>
            {t("common.cancel")}
          </Button>
          <Button
            onClick={() => {
              if (url) void sessionClipboard(session).writeTextToClipboard(url);
              close();
            }}
          >
            {t("terminal.linkDialogCopy")}
          </Button>
          <Button
            variant="primary"
            onClick={() => {
              if (url) window.open(url, "_blank", "noopener,noreferrer");
              close();
            }}
          >
            {t("terminal.linkDialogOpen")}
          </Button>
        </>
      }
    />
  );
}

/** What signing in to the host can ask. */
function SignInPrompts({
  session,
  backgroundColor,
}: {
  session: TerminalSession;
  backgroundColor: string;
}) {
  const st = useSessionState(session, (s) => ({
    mfa: s.mfa,
    authDialog: s.authDialog,
    passphrase: s.passphrase,
    browserSignIn: s.browserSignIn,
    browserCheck: s.browserCheck,
  }));
  const { ip, port, username, name } = session.props.hostConfig;
  const hostInfo = { ip, port, username, name };
  return (
    <>
      {st.mfa && (
        <TOTPDialog
          // Two questions in a row must not share what was typed.
          key={`${st.mfa.mode}:${st.mfa.prompt}`}
          isOpen
          prompt={st.mfa.prompt}
          mode={st.mfa.mode}
          waiting={st.mfa.waiting}
          retry={st.mfa.retry}
          onSubmit={(code) => prompts.submitMfa(session, code)}
          onCancel={() => prompts.cancelMfa(session)}
          backgroundColor={backgroundColor}
        />
      )}
      {st.authDialog && (
        <SSHAuthDialog
          isOpen
          // The dialog shows "authentication required" for any other reason.
          reason={st.authDialog as "no_keyboard"}
          onSubmit={(credentials) => prompts.submitAuth(session, credentials)}
          onCancel={() => prompts.cancelAuthPrompt(session, "authDialog")}
          hostInfo={hostInfo}
          backgroundColor={backgroundColor}
        />
      )}
      {st.passphrase && (
        <PassphraseDialog
          isOpen
          onSubmit={(passphrase) =>
            prompts.submitPassphrase(session, passphrase)
          }
          onCancel={() => prompts.cancelAuthPrompt(session, "passphrase")}
          hostInfo={hostInfo}
          backgroundColor={backgroundColor}
        />
      )}
      {st.browserSignIn && (
        <BrowserSignInDialog
          isOpen
          label={st.browserSignIn.label}
          url={st.browserSignIn.url}
          code={st.browserSignIn.code}
          onContinue={() => prompts.continueBrowserSignIn(session)}
          onCancel={() => prompts.cancelBrowserSignIn(session)}
          onOpenUrl={() => prompts.openBrowserSignIn(session)}
          backgroundColor={backgroundColor}
        />
      )}
      {st.browserCheck && (
        <BrowserCheckDialog
          message={st.browserCheck.message}
          url={st.browserCheck.url}
          waiting={st.browserCheck.waiting}
          onOpenUrl={() => prompts.openBrowserCheck(session)}
          onCancel={() => prompts.cancelBrowserCheck(session)}
          backgroundColor={backgroundColor}
        />
      )}
    </>
  );
}

/**
 * Everything the terminal asks the user, drawn inside the pane: sign in
 * codes, passwords, host keys, tmux sessions, a username, a key and links.
 */
export function SessionPrompts({
  session,
  backgroundColor,
  inBroadcast,
}: {
  session: TerminalSession;
  backgroundColor: string;
  inBroadcast: boolean;
}) {
  const st = useSessionState(session, (s) => ({
    askingUsername: s.askingUsername,
    customKeyOpen: s.customKeyOpen,
    linkDialog: s.linkDialog,
    hostKey: s.hostKey,
    tmuxPicker: s.tmuxPicker,
    agentQuestion: s.agentQuestions[0],
    verify: asksForFactor({
      requestTab: s.accessRequestTab,
      requestKind: s.accessRequestVerify ? "verify" : undefined,
    }),
  }));
  const hc = session.props.hostConfig;
  const hostKeyData = st.hostKey?.data as
    | Omit<
        React.ComponentProps<typeof HostKeyVerificationDialog>,
        "isOpen" | "scenario" | "onAccept" | "onReject"
      >
    | undefined;

  return (
    <>
      {st.verify && (
        <ConnectVerifyPrompt
          backgroundColor={backgroundColor}
          onVerified={() => {
            session.set({ accessRequestTab: null });
            session.reconnect();
          }}
          onCancel={() => session.set({ accessRequestTab: null })}
        />
      )}
      <SignInPrompts session={session} backgroundColor={backgroundColor} />
      {st.hostKey && hostKeyData && (
        <HostKeyVerificationDialog
          isOpen
          scenario={st.hostKey.scenario}
          {...hostKeyData}
          onAccept={() => prompts.answerHostKey(session, true)}
          onReject={() => prompts.answerHostKey(session, false)}
          backgroundColor={backgroundColor}
        />
      )}
      {st.agentQuestion && (
        <AgentKeyPrompt
          key={st.agentQuestion.id}
          question={st.agentQuestion}
          host={hc.name || hc.ip}
          onAnswer={(answer) => {
            prompts.answerAgentQuestion(session, st.agentQuestion.id, answer);
            focusLater(session);
          }}
        />
      )}
      {st.tmuxPicker && (
        <TmuxSessionPicker
          isOpen
          sessions={st.tmuxPicker}
          onSelect={(name) => prompts.pickTmuxSession(session, name)}
          onCreateNew={() => prompts.newTmuxSession(session)}
          onCancel={() => prompts.cancelTmuxPicker(session)}
          backgroundColor={backgroundColor}
        />
      )}
      {st.askingUsername && (
        <AskUsername session={session} backgroundColor={backgroundColor} />
      )}
      {st.customKeyOpen && (
        <CustomKey session={session} inBroadcast={inBroadcast} />
      )}
      {st.linkDialog && <LinkPrompt session={session} />}
    </>
  );
}
