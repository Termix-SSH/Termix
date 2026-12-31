import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button, ButtonGroup } from "@/components/button";
import { Checkbox } from "@/components/checkbox";
import { CopyIcon, SparkleIcon, SyncIcon } from "@/components/icons";
import { Input } from "@/components/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/popover";
import { copyToClipboard } from "@/lib/clipboard";
import {
  DEFAULT_OPTIONS,
  DEFAULT_WORDS,
  generatePassphrase,
  generatePassword,
  MAX_LENGTH,
  MAX_WORDS,
  MIN_LENGTH,
  MIN_WORDS,
  type PasswordOptions,
} from "@/lib/password-generator";

type Kind = "characters" | "words";

const TOGGLES = ["letters", "digits", "symbols", "noLookAlikes"] as const;

/** The small button in a password field that makes one. */
export function PasswordGenerator({
  onUse,
}: {
  onUse: (password: string) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<Kind>("characters");
  const [options, setOptions] = useState<PasswordOptions>(DEFAULT_OPTIONS);
  const [length, setLength] = useState(String(DEFAULT_OPTIONS.length));
  const [count, setCount] = useState(String(DEFAULT_WORDS));
  const [result, setResult] = useState("");

  const make = async (
    next: Kind,
    chosen: PasswordOptions,
    lengthText: string,
    countText: string,
  ) => {
    if (next === "words") {
      // The list is large, so it loads when words are first asked for.
      const { PASSWORD_WORDS } = await import("@/lib/password-words");
      setResult(generatePassphrase(PASSWORD_WORDS, Number(countText)));
    } else {
      setResult(
        generatePassword({ ...chosen, length: Number(lengthText) || 0 }),
      );
    }
  };
  const again = () => void make(kind, options, length, count);

  const copy = async () => {
    if (await copyToClipboard(result, { secret: true })) {
      toast.success(t("credentialChecks.copied"));
    } else toast.error(t("common.copyFailed"));
  };

  return (
    <Popover
      open={open}
      onOpenChange={(value) => {
        setOpen(value);
        if (value) again();
        else setResult("");
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          className="flex size-6 items-center justify-center rounded-control text-fg-dim hover:text-fg"
          aria-label={t("credentialChecks.generate")}
          title={t("credentialChecks.generate")}
        >
          <SparkleIcon className="size-icon" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="flex flex-col gap-3">
        <Input
          readOnly
          className="font-mono"
          aria-label={t("credentialChecks.result")}
          value={result}
          onFocus={(event) => event.target.select()}
        />
        <ButtonGroup
          label={t("credentialChecks.kind")}
          value={kind}
          onChange={(value: string) => {
            setKind(value as Kind);
            void make(value as Kind, options, length, count);
          }}
          items={[
            { value: "characters", label: t("credentialChecks.characters") },
            { value: "words", label: t("credentialChecks.words") },
          ]}
        />
        <label htmlFor={`${id}-size`} className="flex items-center gap-2">
          <span className="flex-1">
            {kind === "words"
              ? t("credentialChecks.wordCount")
              : t("credentialChecks.length")}
          </span>
          <Input
            id={`${id}-size`}
            type="number"
            className="w-short-field"
            min={kind === "words" ? MIN_WORDS : MIN_LENGTH}
            max={kind === "words" ? MAX_WORDS : MAX_LENGTH}
            value={kind === "words" ? count : length}
            onChange={(event) => {
              const value = event.target.value;
              if (kind === "words") setCount(value);
              else setLength(value);
              void make(
                kind,
                options,
                kind === "words" ? length : value,
                kind === "words" ? value : count,
              );
            }}
          />
        </label>
        {kind === "characters" &&
          TOGGLES.map((name) => (
            <label key={name} className="flex items-center gap-2">
              <Checkbox
                checked={options[name]}
                onCheckedChange={(checked) => {
                  const next = { ...options, [name]: checked === true };
                  // At least one kind of character has to stay.
                  if (!next.letters && !next.digits && !next.symbols) return;
                  setOptions(next);
                  void make(kind, next, length, count);
                }}
              />
              {t(`credentialChecks.${name}`)}
            </label>
          ))}
        <div className="flex gap-2">
          <Button
            variant="primary"
            disabled={!result}
            onClick={() => {
              onUse(result);
              setOpen(false);
              setResult("");
            }}
          >
            {t("credentialChecks.use")}
          </Button>
          <Button disabled={!result} onClick={() => void copy()}>
            <CopyIcon />
            {t("common.copy")}
          </Button>
          <Button variant="ghost" onClick={again}>
            <SyncIcon />
            {t("credentialChecks.again")}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
