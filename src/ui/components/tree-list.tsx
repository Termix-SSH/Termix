import * as React from "react";
import { ChevronDownIcon, ChevronRightIcon } from "@/components/icons";
import { cn } from "@/lib/utils";
import {
  RowContextMenu,
  RowMenuButton,
  type RowAction,
} from "@/components/row-actions";

export interface TreeNode {
  id: string;
  label: React.ReactNode;
  icon?: React.ReactNode;
  /** Dim text at the right, like a count. */
  detail?: React.ReactNode;
  children?: TreeNode[];
  actions?: RowAction[];
}

interface FlatNode {
  node: TreeNode;
  level: number;
  parentId: string | null;
}

function flatten(
  nodes: TreeNode[],
  expanded: ReadonlySet<string>,
  level = 1,
  parentId: string | null = null,
  out: FlatNode[] = [],
): FlatNode[] {
  for (const node of nodes) {
    out.push({ node, level, parentId });
    if (node.children && expanded.has(node.id))
      flatten(node.children, expanded, level + 1, node.id, out);
  }
  return out;
}

const DRAG_TYPE = "application/x-termix-tree";

/**
 * A tree of rows, like hosts in folders. Arrow keys move, Right and Left
 * open and close, Enter opens. Folders can show as bars on the hover color,
 * the way the sidebar draws them. With onDropNode, rows that canDrag allows
 * can be dropped on another row of the same tree.
 */
export function TreeList({
  nodes,
  label,
  expanded,
  onExpandedChange,
  selectedId,
  onSelect,
  onOpen,
  folderBars = false,
  canDrag,
  onDropNode,
  className,
}: {
  nodes: TreeNode[];
  label: string;
  expanded: ReadonlySet<string>;
  onExpandedChange: (next: Set<string>) => void;
  selectedId?: string | null;
  onSelect?: (node: TreeNode) => void;
  onOpen?: (node: TreeNode) => void;
  folderBars?: boolean;
  canDrag?: (node: TreeNode) => boolean;
  onDropNode?: (sourceId: string, target: TreeNode) => void;
  className?: string;
}) {
  const [dropId, setDropId] = React.useState<string | null>(null);
  const dragId = React.useRef<string | null>(null);
  const flat = React.useMemo(() => flatten(nodes, expanded), [nodes, expanded]);
  const [focusId, setFocusId] = React.useState<string | null>(null);
  const refs = React.useRef(new Map<string, HTMLDivElement>());
  const activeId =
    focusId && flat.some((entry) => entry.node.id === focusId)
      ? focusId
      : (selectedId ?? flat[0]?.node.id ?? null);

  const toggle = (id: string, open?: boolean) => {
    const next = new Set(expanded);
    const shouldOpen = open ?? !next.has(id);
    if (shouldOpen) next.add(id);
    else next.delete(id);
    onExpandedChange(next);
  };

  const focusRow = (id: string | null | undefined) => {
    if (!id) return;
    setFocusId(id);
    refs.current.get(id)?.focus();
  };

  const onKeyDown = (event: React.KeyboardEvent, index: number) => {
    const entry = flat[index];
    const hasChildren = !!entry.node.children?.length;
    const open = expanded.has(entry.node.id);
    switch (event.key) {
      case "ArrowDown":
        focusRow(flat[index + 1]?.node.id);
        break;
      case "ArrowUp":
        focusRow(flat[index - 1]?.node.id);
        break;
      case "Home":
        focusRow(flat[0]?.node.id);
        break;
      case "End":
        focusRow(flat[flat.length - 1]?.node.id);
        break;
      case "ArrowRight":
        if (hasChildren && !open) toggle(entry.node.id, true);
        else if (hasChildren) focusRow(flat[index + 1]?.node.id);
        break;
      case "ArrowLeft":
        if (hasChildren && open) toggle(entry.node.id, false);
        else focusRow(entry.parentId);
        break;
      case "Enter":
        if (hasChildren) toggle(entry.node.id);
        else onOpen?.(entry.node);
        break;
      case " ":
        onSelect?.(entry.node);
        break;
      default:
        return;
    }
    event.preventDefault();
  };

  return (
    <div
      role="tree"
      aria-label={label}
      data-slot="tree-list"
      className={cn("flex min-w-0 flex-col py-1", className)}
    >
      {flat.map((entry, index) => {
        const { node, level } = entry;
        const hasChildren = !!node.children?.length;
        const open = expanded.has(node.id);
        const selected = node.id === selectedId;
        const bar = folderBars && hasChildren;
        const dragProps = onDropNode
          ? {
              draggable: canDrag?.(node) ?? false,
              onDragStart: (event: React.DragEvent) => {
                dragId.current = node.id;
                event.dataTransfer.setData(DRAG_TYPE, node.id);
                event.dataTransfer.effectAllowed = "move";
              },
              onDragEnd: () => {
                dragId.current = null;
                setDropId(null);
              },
              onDragOver: (event: React.DragEvent) => {
                if (!event.dataTransfer.types.includes(DRAG_TYPE)) return;
                if (dragId.current === node.id) return;
                event.preventDefault();
                if (dropId !== node.id) setDropId(node.id);
              },
              onDragLeave: () => {
                if (dropId === node.id) setDropId(null);
              },
              onDrop: (event: React.DragEvent) => {
                const source = event.dataTransfer.getData(DRAG_TYPE);
                setDropId(null);
                dragId.current = null;
                if (source && source !== node.id) {
                  event.preventDefault();
                  onDropNode(source, node);
                }
              },
            }
          : {};
        return (
          <RowContextMenu key={node.id} actions={node.actions}>
            <div
              ref={(element) => {
                if (element) refs.current.set(node.id, element);
                else refs.current.delete(node.id);
              }}
              role="treeitem"
              aria-level={level}
              aria-expanded={hasChildren ? open : undefined}
              aria-selected={selected}
              tabIndex={node.id === activeId ? 0 : -1}
              data-selected={selected || undefined}
              data-drop-target={dropId === node.id || undefined}
              {...dragProps}
              onFocus={() => setFocusId(node.id)}
              onClick={() => {
                if (hasChildren) toggle(node.id);
                onSelect?.(node);
              }}
              onDoubleClick={() => !hasChildren && onOpen?.(node)}
              onKeyDown={(event) => onKeyDown(event, index)}
              style={{
                paddingLeft: `calc(var(--tmx-space-2) + ${level - 1} * var(--tmx-space-4))`,
              }}
              className={cn(
                "group flex h-row min-w-0 cursor-default select-none items-center gap-1 pr-2 text-normal text-fg outline-none hover:bg-hover focus-visible:bg-hover pointer-coarse:min-h-touch",
                bar && "bg-group font-strong",
                "data-drop-target:bg-selected data-drop-target:text-selected-fg",
                "data-selected:bg-selected data-selected:text-selected-fg",
                "[&_svg]:size-icon [&_svg]:shrink-0",
              )}
            >
              <span className="inline-flex size-icon shrink-0 items-center justify-center text-fg-dim group-data-selected:text-selected-fg">
                {hasChildren &&
                  (open ? <ChevronDownIcon /> : <ChevronRightIcon />)}
              </span>
              {node.icon && (
                <span className="inline-flex shrink-0 text-fg-dim group-data-selected:text-selected-fg">
                  {node.icon}
                </span>
              )}
              <span className="min-w-0 flex-1 truncate">{node.label}</span>
              {node.detail && (
                <span className="shrink-0 text-small text-fg-dim group-data-selected:text-selected-fg">
                  {node.detail}
                </span>
              )}
              {node.actions && <RowMenuButton actions={node.actions} />}
            </div>
          </RowContextMenu>
        );
      })}
    </div>
  );
}
