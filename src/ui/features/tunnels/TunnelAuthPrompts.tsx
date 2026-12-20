import { useEffect, useRef, useState } from "react";
import type { PluginSshPromptRequest } from "../../../backend/plugins/sdk/backend";
import { useTranslation } from "@/app-api";
import {
  answerLocalAuth,
  localC2SAvailable,
  onLocalAuthPrompt,
} from "./c2s-local-api";
import { Button } from "@/components/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/dialog";
import { Input } from "@/components/input";
import { ErrorLine } from "@/components/form-row";

type Challenge = {
  id: string;
  tunnelName?: string;
  request: PluginSshPromptRequest;
};

export function TunnelAuthPrompts() {
  const [queue, setQueue] = useState<Challenge[]>([]);
  const pending = useRef(new Set<string>());
  useEffect(() => {
    const active = pending.current;
    if (!localC2SAvailable()) return;
    const dispose = onLocalAuthPrompt((event) => {
      if (event.type === "auth-prompt-closed") {
        active.delete(event.id);
        setQueue((items) => items.filter((item) => item.id !== event.id));
      } else if (!active.has(event.id)) {
        active.add(event.id);
        setQueue((items) => [
          ...items,
          {
            id: event.id,
            tunnelName: event.tunnelName,
            request: event.request,
          },
        ]);
      }
    });
    return () => {
      dispose();
      for (const id of active) void answerLocalAuth(id, null).catch(() => {});
      active.clear();
    };
  }, []);
  const current = queue[0];
  return current ? (
    <AuthDialog
      key={current.id}
      challenge={current}
      onAnswer={(answer) => {
        pending.current.delete(current.id);
        setQueue((items) => items.filter((item) => item.id !== current.id));
        void answerLocalAuth(current.id, answer).catch(() => {});
      }}
    />
  ) : null;
}

function AuthDialog({
  challenge,
  onAnswer,
}: {
  challenge: Challenge;
  onAnswer: (answer: string | null) => void;
}) {
  const { t } = useTranslation();
  const [answer, setAnswer] = useState("");
  const request = challenge.request;
  const browser = request.kind === "browser";
  const url =
    browser && request.url && /^https?:\/\//i.test(request.url)
      ? request.url
      : null;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onAnswer(null);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("tunnels.authTitle")}</DialogTitle>
        </DialogHeader>
        <p className="break-all text-normal">{challenge.tunnelName}</p>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            onAnswer(answer);
          }}
          className="flex flex-col gap-3"
        >
          <p className="whitespace-pre-wrap text-normal">
            {browser ? request.instructions : request.prompt}
          </p>
          {request.kind === "totp" && request.retry && (
            <ErrorLine>{t("tunnels.authRetry")}</ErrorLine>
          )}
          {browser ? (
            <>
              <p>{request.code}</p>
              {url && (
                <a
                  href={url}
                  target="_blank"
                  rel="noreferrer"
                  className="break-all underline"
                >
                  {url}
                </a>
              )}
            </>
          ) : (
            <Input
              autoFocus
              aria-label={t("tunnels.authAnswer")}
              autoComplete="off"
              type={
                request.kind === "input" && request.echo ? "text" : "password"
              }
              value={answer}
              onChange={(event) => setAnswer(event.target.value)}
            />
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" onClick={() => onAnswer(null)}>
              {t("common.cancel")}
            </Button>
            <Button variant="primary" type="submit">
              {t("tunnels.authContinue")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
