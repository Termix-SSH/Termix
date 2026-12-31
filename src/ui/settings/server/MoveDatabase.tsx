import { useTranslation } from "react-i18next";
import type { DatabaseType, ServerBackupState } from "@/api/server-backup-api";
import { CopyLine } from "@/components/copy-line";
import { AdvancedBlock } from "@/components/section-card";
import { SettingRow } from "../parts";

const NAMES: Record<DatabaseType, string> = {
  sqlite: "SQLite",
  postgres: "PostgreSQL",
  mysql: "MySQL",
};

const TARGETS: Record<DatabaseType, string> = {
  sqlite: "sqlite",
  postgres: "postgres://termix@db-host:5432/termix",
  mysql: "mysql://termix@db-host:3306/termix",
};

const command = (type: DatabaseType) =>
  `docker compose run --rm termix termix-recover move-database ${TARGETS[type]}`;

/** Which database this server uses, and the command that moves it. */
export function MoveDatabase({
  database,
}: {
  database: ServerBackupState["database"];
}) {
  const { t } = useTranslation();
  const others = (Object.keys(NAMES) as DatabaseType[]).filter(
    (type) => type !== database.type,
  );
  return (
    <AdvancedBlock title={t("settings.data.database")}>
      <SettingRow
        id="data.database"
        label={t("serverBackup.database.type")}
        hint={database.canMove && t("serverBackup.database.what")}
      >
        <span className="text-normal">{NAMES[database.type]}</span>
      </SettingRow>
      {database.canMove && (
        <ol className="flex list-decimal flex-col gap-1 ps-6 text-normal text-fg-dim">
          <li>{t("serverBackup.database.stop")}</li>
          <li>{t("serverBackup.database.empty")}</li>
          <li>
            {t("serverBackup.database.run")}
            {others.map((type) => (
              <CopyLine key={type} value={command(type)} wrap />
            ))}
          </li>
          <li>{t("serverBackup.database.settings")}</li>
        </ol>
      )}
    </AdvancedBlock>
  );
}
