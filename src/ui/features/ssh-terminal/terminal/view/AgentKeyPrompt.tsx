import { Button } from "@/components/button";
import { KeyIcon } from "@/components/icons";
import { PanePrompt } from "@/components/surface/surface-scope";
import { useTranslation } from "@/app-api";
import type {
  AgentSignAnswer,
  AgentSignQuestion,
} from "../../../../../types/ssh-terminal/agent-prompts";

function Row({ label, children }: { label: string; children: string[] }) {
  return (
    <div className="flex flex-col gap-1">
      <p className="text-small text-fg-dim">{label}</p>
      {children.map((line) => (
        <p key={line} className="font-mono text-small break-all">
          {line}
        </p>
      ))}
    </div>
  );
}

/**
 * A server wants to sign with the key forwarded to it. Nothing here takes the
 * focus, so typing in the terminal goes on and Enter never allows it.
 */
export function AgentKeyPrompt({
  question,
  host,
  onAnswer,
}: {
  question: AgentSignQuestion;
  host: string;
  onAnswer: (answer: AgentSignAnswer) => void;
}) {
  const { t } = useTranslation();
  const { purpose } = question;
  const usedFor =
    purpose.kind === "login"
      ? [
          t("terminal.agentPrompt.login", { username: purpose.username }),
          ...(purpose.hostKey
            ? [t("terminal.agentPrompt.hostKey", { key: purpose.hostKey })]
            : []),
        ]
      : purpose.kind === "data"
        ? [t("terminal.agentPrompt.data", { namespace: purpose.namespace })]
        : [t("terminal.agentPrompt.unknown")];
  return (
    <PanePrompt
      open
      quiet
      role="alertdialog"
      icon={<KeyIcon />}
      title={t("terminal.agentPrompt.title")}
      description={t("terminal.agentPrompt.description", { host })}
      actions={
        <div className="flex flex-wrap justify-end gap-2">
          <Button onClick={() => onAnswer("refuse")}>
            {t("terminal.agentPrompt.refuse")}
          </Button>
          <Button onClick={() => onAnswer("session")}>
            {t("terminal.agentPrompt.session")}
          </Button>
          <Button variant="primary" onClick={() => onAnswer("once")}>
            {t("terminal.agentPrompt.once")}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        <Row label={t("terminal.agentPrompt.key")}>
          {[
            ...(question.keyName ? [question.keyName] : []),
            question.fingerprint,
          ]}
        </Row>
        <Row label={t("terminal.agentPrompt.usedFor")}>{usedFor}</Row>
        <p className="text-small text-fg-dim">
          {t("terminal.agentPrompt.timeout", { count: question.seconds })}
        </p>
      </div>
    </PanePrompt>
  );
}
