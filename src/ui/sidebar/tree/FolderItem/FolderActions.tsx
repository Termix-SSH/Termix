import { RowMenuButton, type RowAction } from "@/components/row-actions";
import { kit } from "@/components/kit-looks";

/**
 * Folder row buttons. With a mouse in a wide sidebar they show as icons on
 * hover. In a narrow sidebar, and on touch screens where nothing hovers, they
 * sit in one menu button so the folder name stays readable.
 */
export function FolderActions({ actions }: { actions: RowAction[] }) {
  const buttonClass = `flex items-center justify-center size-6 rounded-control text-fg-dim hover:text-fg ${kit.hover}`;
  return (
    <>
      <span
        data-folder-actions="icons"
        className="hidden items-center gap-1 @sm/frow:group-hover/folder:flex @sm/frow:group-focus-within/folder:flex [@media(hover:none)]:hidden!"
      >
        {actions.map((action) => (
          <button
            key={action.id}
            type="button"
            title={action.label}
            aria-label={action.label}
            className={`${buttonClass} [&_svg]:size-3 ${action.danger ? "hover:text-error" : ""}`}
            onClick={(e) => {
              e.stopPropagation();
              action.onSelect();
            }}
          >
            {action.icon}
          </button>
        ))}
      </span>
      <span
        data-folder-actions="narrow-menu"
        className="hidden group-hover/folder:flex group-focus-within/folder:flex has-[[data-state=open]]:flex @sm/frow:hidden! [@media(hover:none)]:hidden!"
      >
        <RowMenuButton actions={actions} />
      </span>
      <span className="hidden [@media(hover:none)]:flex">
        <RowMenuButton actions={actions} />
      </span>
    </>
  );
}
