import { useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  getLoginChangePlan,
  lookAtLoginHost,
  startLoginChange,
  type HostLook,
  type LoginChangePlan,
  type LoginKind,
  type NewLogin,
  type PlanHost,
} from "@/api/login-change-api";
import { Button, ButtonGroup } from "@/components/button";
import { Checkbox } from "@/components/checkbox";
import { EmptyState } from "@/components/empty-state";
import { ErrorLine, FormRow } from "@/components/form-row";
import { KeyIcon, ServerIcon } from "@/components/icons";
import { PasswordInput } from "@/components/password-input";
import { SectionCard } from "@/components/section-card";
import { SubPage } from "@/components/sub-page";
import { Table, VIRTUAL_FROM, type TableColumn } from "@/components/table";
import { Textarea } from "@/components/textarea";
import { Choice } from "@/hosts/editor/fields";
import { useIsMobile } from "@/hooks/use-mobile";
import { FreshCheckRow } from "./FreshCheckRow";
import { errorText, reasonText } from "./login-change-text";
import { useFreshCheck } from "./use-fresh-check";

const LOOKS_AT_ONCE = 4;

const canGo = (plan: LoginChangePlan) =>
  new Set(
    plan.hosts.filter((host) => !host.block).map((host) => String(host.id)),
  );

interface LoginValues {
  password: string;
  /** The key is pasted, not made here. */
  paste: boolean;
  privateKey: string;
  passphrase: string;
}

/** What to send, or null while something is missing. */
function newLogin(kind: LoginKind, values: LoginValues): NewLogin | null {
  const { password, paste, privateKey, passphrase } = values;
  if (kind === "password") return password ? { kind, password } : null;
  if (!paste) return { kind, generate: true };
  if (!privateKey.trim()) return null;
  return { kind, privateKey, keyPassword: passphrase || undefined };
}

type Note = { text: string; tone: string };

/** The new login, the hosts, and a look at each before anything changes. */
export function ChangeSetup({
  first,
  onLast,
  onStarted,
  onBack,
}: {
  first: LoginChangePlan;
  /** Opens what came of the change before this one. */
  onLast?: () => void;
  onStarted: (changeId: string) => void;
  onBack: () => void;
}) {
  const { t } = useTranslation();
  const mobile = useIsMobile();
  const check = useFreshCheck();
  const [plan, setPlan] = useState(first);
  const [kind, setKind] = useState<LoginKind>(first.kind);
  const [login, setLogin] = useState<LoginValues>({
    password: "",
    paste: false,
    privateKey: "",
    passphrase: "",
  });
  const [picked, setPicked] = useState(() => canGo(first));
  const [leadId, setLeadId] = useState("");
  const [looks, setLooks] = useState(new Map<string, HostLook>());
  const [looking, setLooking] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [starting, setStarting] = useState(false);
  const [fault, setFault] = useState<string | null>(null);
  // Answers for a kind that is not wanted any more are dropped.
  const round = useRef(0);

  const names = useMemo(
    () => new Map(plan.hosts.map((host) => [host.id, host.name])),
    [plan.hosts],
  );
  const chosen = plan.hosts.filter((host) => picked.has(String(host.id)));
  const unseen = chosen.filter((host) => !looks.has(String(host.id)));
  const leads = chosen.filter((host) => host.turn === 0);
  const lead = leads.find((host) => String(host.id) === leadId) ?? leads[0];
  const next = newLogin(kind, login);
  const busy = starting || loading || looking !== null;

  const load = async (next: LoginKind) => {
    const mine = ++round.current;
    const before = kind;
    setKind(next);
    setFault(null);
    setLooks(new Map());
    setLoading(true);
    try {
      const fresh = await getLoginChangePlan(plan.credentialId, next);
      if (mine !== round.current) return;
      if (fresh.changeId) return onStarted(fresh.changeId);
      setPlan(fresh);
      setPicked(canGo(fresh));
    } catch (error) {
      if (mine !== round.current) return;
      // The hosts on screen are still the ones for the kind before.
      setKind(before);
      setFault(errorText(t, error));
    } finally {
      if (mine === round.current) setLoading(false);
    }
  };

  const pick = (keys: Set<string>) => {
    const free = canGo(plan);
    const next = new Set([...keys].filter((key) => free.has(key)));
    // Entries for one account go or stay together.
    for (const host of plan.hosts) {
      const changed = picked.has(String(host.id)) !== next.has(String(host.id));
      if (!changed) continue;
      const on = next.has(String(host.id));
      for (const same of host.with) {
        if (on) next.add(String(same));
        else next.delete(String(same));
      }
    }
    setPicked(next);
    // Picked again after a problem was fixed, so look once more.
    setLooks(
      (before) =>
        new Map([...before].filter(([key, l]) => !l.reason || !next.has(key))),
    );
  };

  const look = async () => {
    setFault(null);
    const mine = ++round.current;
    const queue = [...unseen];
    let done = 0;
    setLooking(0);
    const worker = async () => {
      for (let host = queue.shift(); host; host = queue.shift()) {
        const key = String(host.id);
        const answer = await lookAtLoginHost(plan.credentialId, host.id, kind);
        if (round.current !== mine) return;
        done += 1;
        setLooking(done);
        setLooks((before) => new Map(before).set(key, answer));
        if (answer.reason) {
          setPicked((before) => {
            const next = new Set(before);
            next.delete(key);
            return next;
          });
        }
      }
    };
    try {
      await Promise.all(Array.from({ length: LOOKS_AT_ONCE }, worker));
    } catch (error) {
      round.current += 1;
      setFault(errorText(t, error));
    } finally {
      setLooking(null);
    }
  };

  const start = async () => {
    if (!next) return;
    setFault(null);
    setStarting(true);
    try {
      const change = await check.send((proof) =>
        startLoginChange(plan.credentialId, {
          ...next,
          ...proof,
          hostIds: chosen.map((host) => host.id),
          firstHostId: lead?.id,
        }),
      );
      if (change) onStarted(change.id);
    } catch (error) {
      setFault(errorText(t, error));
    } finally {
      setStarting(false);
    }
  };

  /** One line per thing to know about a host, the worst first. */
  const notes = (host: PlanHost): Note[] => {
    if (host.block) {
      return [{ text: reasonText(t, host.block), tone: "text-fg-dim" }];
    }
    const seen = looks.get(String(host.id));
    if (seen?.reason) {
      return [{ text: reasonText(t, seen.reason), tone: "text-error" }];
    }
    const all = (seen?.warnings ?? []).map((warning) => ({
      text: t(`loginChange.warning.${warning}`),
      tone: "text-warn",
    }));
    if (all.length === 0) {
      all.push(
        seen
          ? { text: t("loginChange.ready"), tone: "text-ok" }
          : { text: t("loginChange.notChecked"), tone: "text-fg-dim" },
      );
    }
    if (host.with.length > 0) {
      all.push({
        text: t("loginChange.sameAccount", {
          names: host.with.map((id) => names.get(id)).join(", "),
        }),
        tone: "text-fg-dim",
      });
    }
    if (host.turn > 0) {
      all.push({ text: t("loginChange.after"), tone: "text-fg-dim" });
    }
    return all;
  };

  const columns: TableColumn<PlanHost>[] = [
    {
      id: "host",
      header: t("loginChange.host"),
      width: 180,
      sortValue: (host) => host.name.toLocaleLowerCase(),
      cell: (host) => host.name,
    },
    {
      id: "address",
      header: t("loginChange.address"),
      width: 180,
      mono: true,
      sortValue: (host) => host.address,
      cell: (host) => host.address,
    },
    {
      id: "user",
      header: t("loginChange.user"),
      width: 120,
      mono: true,
      sortValue: (host) => host.username,
      cell: (host) => host.username,
    },
    {
      id: "status",
      header: t("loginChange.status"),
      title: (host) =>
        notes(host)
          .map((note) => note.text)
          .join(" | "),
      cell: (host) =>
        notes(host).map((note, index) => (
          <span key={note.text} className={note.tone}>
            {index > 0 && " | "}
            {note.text}
          </span>
        )),
    },
  ];

  if (plan.block) {
    return (
      <SubPage
        onBack={onBack}
        title={t("loginChange.title", { name: plan.name })}
      >
        <EmptyState
          icon={KeyIcon}
          title={t(`loginChange.credential.${plan.block}`)}
        />
      </SubPage>
    );
  }

  const toLook = unseen.length > 0 || looking !== null;
  const main = toLook ? (
    <Button
      variant="primary"
      busy={looking !== null}
      disabled={busy}
      title={t("loginChange.checkHint")}
      onClick={() => void look()}
    >
      {looking !== null
        ? t("loginChange.checking", {
            done: looking,
            total: looking + unseen.length,
          })
        : t("loginChange.check", { count: unseen.length })}
    </Button>
  ) : (
    <Button
      variant="primary"
      busy={starting}
      disabled={busy || !next || chosen.length === 0}
      title={next ? undefined : t("loginChange.needsLogin")}
      onClick={() => void start()}
    >
      {t("loginChange.change", { count: chosen.length })}
    </Button>
  );
  return (
    <SubPage
      onBack={onBack}
      title={t("loginChange.title", { name: plan.name })}
      actions={mobile ? undefined : main}
      footer={mobile && main}
    >
      <div className="flex flex-col gap-3 p-3">
        {fault && <ErrorLine>{fault}</ErrorLine>}
        <SectionCard title={t("loginChange.newLogin")} icon={<KeyIcon />}>
          <p className="text-normal text-fg-dim">{t("loginChange.how")}</p>
          {plan.others > 0 && (
            <p className="text-normal text-warn">
              {t("loginChange.others", { count: plan.others })}
            </p>
          )}
          <FormRow
            label={t("loginChange.changeTo")}
            hint={
              plan.kind === kind
                ? undefined
                : t(
                    kind === "key"
                      ? "loginChange.passwordKeeps"
                      : "loginChange.keyGoes",
                  )
            }
          >
            <ButtonGroup
              label={t("loginChange.changeTo")}
              value={kind}
              onChange={(next: LoginKind) => {
                if (busy || next === kind) return;
                void load(next);
              }}
              items={[
                { value: "password", label: t("loginChange.password") },
                { value: "key", label: t("loginChange.key") },
              ]}
            />
          </FormRow>
          <NewLoginFields
            kind={kind}
            values={login}
            onChange={(part) => setLogin((before) => ({ ...before, ...part }))}
          />
          {leads.length > 1 && lead && (
            <FormRow
              label={t("loginChange.goesFirst")}
              hint={t("loginChange.goesFirstHint")}
            >
              <Choice
                label={t("loginChange.goesFirst")}
                value={String(lead.id)}
                onChange={setLeadId}
                options={leads.map((host) => ({
                  value: String(host.id),
                  label: host.name,
                }))}
              />
            </FormRow>
          )}
          <FreshCheckRow check={check} />
        </SectionCard>
        <SectionCard
          title={t("loginChange.hosts")}
          icon={<ServerIcon />}
          actions={
            onLast && <Button onClick={onLast}>{t("loginChange.last")}</Button>
          }
        >
          {plan.hosts.length === 0 ? (
            <EmptyState icon={ServerIcon} title={t("loginChange.noHosts")} />
          ) : mobile ? (
            <HostChoices
              hosts={plan.hosts}
              picked={picked}
              onPick={pick}
              notes={notes}
              disabled={busy}
            />
          ) : (
            <Table
              columns={columns}
              rows={plan.hosts}
              rowKey={(host) => String(host.id)}
              label={t("loginChange.hosts")}
              selected={picked}
              onSelectedChange={(next) => {
                if (!busy) pick(next);
              }}
              className={
                plan.hosts.length > VIRTUAL_FROM ? "max-h-dialog" : undefined
              }
            />
          )}
        </SectionCard>
      </div>
    </SubPage>
  );
}

function NewLoginFields({
  kind,
  values,
  onChange,
}: {
  kind: LoginKind;
  values: LoginValues;
  onChange: (part: Partial<LoginValues>) => void;
}) {
  const { t } = useTranslation();
  const ids = { password: useId(), key: useId(), passphrase: useId() };
  const { password, paste, privateKey, passphrase } = values;
  return (
    <>
      {kind === "password" ? (
        <FormRow label={t("loginChange.password")} htmlFor={ids.password}>
          <PasswordInput
            id={ids.password}
            value={password}
            onGenerate={(password) => onChange({ password })}
            onChange={(event) => onChange({ password: event.target.value })}
          />
        </FormRow>
      ) : (
        <>
          <FormRow
            label={t("loginChange.keyFrom")}
            hint={paste ? undefined : t("loginChange.makeKeyHint")}
          >
            <ButtonGroup
              label={t("loginChange.keyFrom")}
              value={paste ? "paste" : "make"}
              onChange={(next: string) => onChange({ paste: next === "paste" })}
              items={[
                { value: "make", label: t("loginChange.makeKey") },
                { value: "paste", label: t("loginChange.pasteKey") },
              ]}
            />
          </FormRow>
          {paste && (
            <>
              <FormRow label={t("loginChange.privateKey")} htmlFor={ids.key}>
                <Textarea
                  id={ids.key}
                  className="font-mono"
                  rows={5}
                  spellCheck={false}
                  autoComplete="off"
                  placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
                  value={privateKey}
                  onChange={(event) =>
                    onChange({ privateKey: event.target.value })
                  }
                />
              </FormRow>
              <FormRow
                label={t("loginChange.passphrase")}
                htmlFor={ids.passphrase}
              >
                <PasswordInput
                  id={ids.passphrase}
                  value={passphrase}
                  onChange={(event) =>
                    onChange({ passphrase: event.target.value })
                  }
                />
              </FormRow>
            </>
          )}
        </>
      )}
    </>
  );
}

/** The hosts to pick on a phone, where a table is too wide. */
function HostChoices({
  hosts,
  picked,
  onPick,
  notes,
  disabled,
}: {
  hosts: PlanHost[];
  picked: Set<string>;
  onPick: (keys: Set<string>) => void;
  notes: (host: PlanHost) => Note[];
  disabled: boolean;
}) {
  return (
    <>
      {hosts.map((host) => {
        const key = String(host.id);
        return (
          <label key={key} className="flex min-h-touch items-start gap-3">
            <Checkbox
              aria-label={host.name}
              checked={picked.has(key)}
              disabled={disabled || !!host.block}
              onCheckedChange={(on) => {
                const next = new Set(picked);
                if (on === true) next.add(key);
                else next.delete(key);
                onPick(next);
              }}
            />
            <span className="flex min-w-0 flex-col">
              <span className="break-words">{host.name}</span>
              <span className="break-all font-mono text-small text-fg-dim">
                {`${host.username}@${host.address}`}
              </span>
              {notes(host).map((note) => (
                <span key={note.text} className={`text-small ${note.tone}`}>
                  {note.text}
                </span>
              ))}
            </span>
          </label>
        );
      })}
    </>
  );
}
