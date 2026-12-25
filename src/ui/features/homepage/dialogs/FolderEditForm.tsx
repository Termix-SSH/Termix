import { useTranslation } from "@/app-api";
import { ColorField } from "./ColorField";
import type { FolderConfig, WidgetEditFormProps } from "../types.js";

import { tokenColor } from "@/theme/token-color";

export function FolderEditForm({
  config,
  onChange,
}: WidgetEditFormProps<FolderConfig>) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-3">
      <ColorField
        label={t("homepage.color")}
        value={config.color}
        fallback={tokenColor("accent")}
        onChange={(color) => onChange({ ...config, color })}
      />
    </div>
  );
}
