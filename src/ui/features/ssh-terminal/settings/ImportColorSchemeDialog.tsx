import { useRef, useState } from "react";
import { useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/dialog";
import { SelectField, TextField } from "@/components/form-fields";
import { ErrorLine } from "@/components/form-row";
import { FormStackContext } from "@/components/form-stack-context";
import { TerminalPreview } from "../look/TerminalPreview";
import {
  cleanSchemeName,
  MAX_SCHEME_FILE_BYTES,
  parseColorSchemes,
  SchemeImportError,
  type ImportedScheme,
} from "../look/color-scheme-import";

/**
 * Picks a color scheme file from another terminal and shows it before anything
 * is saved.
 */
export default function ImportColorSchemeDialog({
  fontFamily,
  fontSize,
  onImport,
  onClose,
}: {
  fontFamily: string;
  fontSize: number;
  onImport: (scheme: ImportedScheme) => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const fileRef = useRef<HTMLInputElement>(null);
  const [schemes, setSchemes] = useState<ImportedScheme[]>([]);
  const [picked, setPicked] = useState(0);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const scheme = schemes[picked];

  const pick = (list: ImportedScheme[], index: number) => {
    setPicked(index);
    setName(list[index]?.name ?? "");
  };

  async function read(file: File) {
    setError("");
    try {
      if (file.size > MAX_SCHEME_FILE_BYTES) {
        throw new SchemeImportError("tooLarge");
      }
      const list = await parseColorSchemes(file.name, await file.text());
      setSchemes(list);
      pick(list, 0);
    } catch (cause) {
      setSchemes([]);
      const problem =
        cause instanceof SchemeImportError ? cause.problem : "unreadable";
      setError(t(`terminalLook.importScheme.${problem}`));
    }
  }

  async function save() {
    if (!scheme) return;
    setBusy(true);
    setError("");
    try {
      await onImport({
        name: cleanSchemeName(name) || scheme.name,
        colors: scheme.colors,
      });
      onClose();
    } catch {
      setError(t("hosts.saveGlobalThemeError"));
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("terminalLook.importScheme.title")}</DialogTitle>
          <DialogDescription>
            {t("terminalLook.importScheme.hint")}
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <input
            ref={fileRef}
            type="file"
            accept=".itermcolors,.json,.toml,.yml,.yaml"
            className="hidden"
            aria-label={t("terminalLook.importScheme.choose")}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void read(file);
            }}
          />
          <Button
            type="button"
            variant="outline"
            onClick={() => fileRef.current?.click()}
          >
            {t("terminalLook.importScheme.choose")}
          </Button>
          {scheme && (
            <FormStackContext.Provider value={true}>
              {schemes.length > 1 && (
                <SelectField
                  label={t("terminalLook.importScheme.scheme")}
                  value={String(picked)}
                  onChange={(value) => pick(schemes, Number(value))}
                  options={schemes.map((entry, index) => ({
                    value: String(index),
                    label: entry.name,
                  }))}
                />
              )}
              <TextField
                label={t("terminalLook.importScheme.name")}
                value={name}
                onChange={setName}
              />
              <TerminalPreview
                theme="custom"
                customThemeColors={scheme.colors}
                fontFamily={fontFamily || undefined}
                fontSize={fontSize}
              />
            </FormStackContext.Provider>
          )}
          {error && <ErrorLine>{error}</ErrorLine>}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={!scheme || busy}>
              {t("terminalLook.importScheme.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
