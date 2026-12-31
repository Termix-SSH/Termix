import { useState } from "react";
import { Check, ExternalLink, Link, Pencil } from "lucide-react";
import { useTranslation, type ShellApi } from "@termix-ssh/plugin-sdk/frontend";
import { HomepageGrid } from "./HomepageGrid.js";
import { copyToClipboard } from "@termix-ssh/plugin-sdk/ui";

/** The homepage plugin's contribution to the dashboard's "dashboard.secondaryView" slot. */
export function DashboardHomepageView({
  onOpenSingletonTab,
}: {
  onOpenSingletonTab: ShellApi["openSingletonTab"];
}) {
  const { t } = useTranslation();
  const [linkCopied, setLinkCopied] = useState(false);
  const [editing, setEditing] = useState(false);

  const handleCopyLink = () => {
    void copyToClipboard(`${window.location.origin}?view=homepage`);
    setLinkCopied(true);
    setTimeout(() => setLinkCopied(false), 1500);
  };

  return (
    <>
      <div className="flex items-center justify-between px-3 py-1.5 border-b border-border shrink-0">
        <span className="text-[10px] text-muted-foreground/50 uppercase tracking-widest font-semibold">
          {t("nav.homepage")}
        </span>
        <div className="flex items-center gap-3">
          <button
            className="text-[10px] text-muted-foreground hover:text-foreground transition-colors flex items-center gap-1"
            onClick={() => setEditing((on) => !on)}
          >
            <Pencil size={10} />
            {t("homepage.customize")}
          </button>
          <button
            className="text-[10px] text-muted-foreground hover:text-foreground transition-colors flex items-center gap-1"
            onClick={handleCopyLink}
          >
            {linkCopied ? (
              <>
                <Check size={10} className="text-accent-brand" />
                <span className="text-accent-brand">
                  {t("homepage.linkCopied")}
                </span>
              </>
            ) : (
              <>
                <Link size={10} />
                {t("homepage.copyLink")}
              </>
            )}
          </button>
          <button
            className="text-[10px] text-muted-foreground hover:text-foreground transition-colors flex items-center gap-1"
            onClick={() => onOpenSingletonTab("homepage")}
          >
            <ExternalLink size={10} />
            {t("homepage.openFullView")}
          </button>
        </div>
      </div>
      <div className="flex-1 min-h-0 overflow-hidden">
        <HomepageGrid
          chrome={false}
          editMode={editing}
          onEditMode={setEditing}
        />
      </div>
    </>
  );
}
