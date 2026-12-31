import { useTranslation } from "react-i18next";
import { Button, ButtonGroup } from "@/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import { Field } from "../../fields";

// The ones most people pick. The rest are one click away in Other methods.
const CORE_METHODS = ["password", "key", "credential"];

/** The "Sign in with" choice. */
export function SignInMethod({
  method,
  selectable,
  label,
  secretOffered,
  secret,
  locked,
  error,
  onPick,
  onPickSecret,
}: {
  method: string;
  /** Every method this host may use. */
  selectable: string[];
  label: (type: string) => string;
  secretOffered: boolean;
  /** The secret manager is the choice shown as picked. */
  secret: boolean;
  locked: boolean;
  error: string | null;
  onPick: (type: string) => void;
  onPickSecret: () => void;
}) {
  const { t } = useTranslation();
  const core = CORE_METHODS.filter((type) => selectable.includes(type));
  const others = selectable.filter((type) => !CORE_METHODS.includes(type));
  const hidden = others.filter((type) => type !== method);
  const button = (type: string) => (
    <Button
      key={type}
      role="radio"
      aria-checked={method === type && !secret}
      disabled={locked}
      onClick={() => onPick(type)}
    >
      {label(type)}
    </Button>
  );

  return (
    <Field
      label={t("hostEditor.signInWith")}
      settingKey="core.auth"
      hint={locked ? t("hosts.sharing.ownerOnlyControl") : undefined}
      error={error}
    >
      <div
        role="radiogroup"
        aria-label={t("hostEditor.signInWith")}
        className="flex flex-wrap items-center gap-2"
      >
        <ButtonGroup>{core.map(button)}</ButtonGroup>
        {secretOffered && (
          <ButtonGroup>
            <Button
              role="radio"
              aria-checked={secret}
              disabled={locked}
              onClick={onPickSecret}
            >
              {t("hostEditor.secretManager")}
            </Button>
          </ButtonGroup>
        )}
        {/* Its own group, so it wraps instead of scrolling out of sight. */}
        {others.includes(method) && <ButtonGroup>{button(method)}</ButtonGroup>}
        {hidden.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" disabled={locked}>
                {t("hostEditor.otherMethods")}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              {hidden.map((type) => (
                <DropdownMenuItem key={type} onSelect={() => onPick(type)}>
                  {label(type)}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </Field>
  );
}
