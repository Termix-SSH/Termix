import React, { useEffect, useRef, useState } from "react";
import { ChevronRightIcon, FileDirectoryIcon } from "@/components/icons";
import { Input } from "@/components/input";

interface PathProps {
  t: (key: string) => string;
  currentPath: string;
  navigateTo: (path: string) => void;
}

function Breadcrumb({ currentPath, navigateTo, t }: PathProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  // Long paths keep the current folder in view.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const toEnd = () => {
      el.scrollLeft = el.scrollWidth;
    };
    toEnd();
    if (typeof ResizeObserver === "undefined") return;
    const sizes = new ResizeObserver(toEnd);
    sizes.observe(el);
    return () => sizes.disconnect();
  }, [currentPath]);
  return (
    <>
      <FileDirectoryIcon className="me-2 size-icon text-fg-dim shrink-0" />
      {/* A path reads left to right. */}
      <div
        ref={scrollRef}
        dir="ltr"
        className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto scrollbar-none text-small whitespace-nowrap"
      >
        {currentPath.split("/").map((part, i, arr) => (
          <React.Fragment key={i}>
            {part === "" && i === 0 ? (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  navigateTo("/");
                }}
                className="hover:text-link"
              >
                {t("fileManager.root")}
              </button>
            ) : part !== "" ? (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  navigateTo(arr.slice(0, i + 1).join("/") || "/");
                }}
                className="hover:text-link"
              >
                {part}
              </button>
            ) : null}
            {i < arr.length - 1 && part !== "" && (
              <ChevronRightIcon className="size-icon text-fg-dim shrink-0" />
            )}
            {i === 0 && arr.length > 1 && part === "" && (
              <ChevronRightIcon className="size-icon text-fg-dim shrink-0" />
            )}
          </React.Fragment>
        ))}
      </div>
    </>
  );
}

export function PathBar({
  currentPath,
  navigateTo,
  t,
  className,
}: PathProps & {
  className: string;
}) {
  const [isEditing, setIsEditing] = useState(false);
  const [value, setValue] = useState(currentPath);
  const inputRef = useRef<HTMLInputElement>(null);
  const doneRef = useRef(false);

  useEffect(() => {
    if (!isEditing) return;
    doneRef.current = false;
    const timer = setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 0);
    return () => clearTimeout(timer);
  }, [isEditing]);

  const commit = (path: string) => {
    if (doneRef.current) return;
    doneRef.current = true;
    setIsEditing(false);
    const trimmed = path.trim();
    if (trimmed && trimmed !== currentPath) {
      navigateTo(trimmed);
    }
  };

  const cancel = () => {
    if (doneRef.current) return;
    doneRef.current = true;
    setIsEditing(false);
  };

  if (isEditing) {
    return (
      <div className={className}>
        <FileDirectoryIcon className="me-2 size-icon text-fg-dim shrink-0" />
        <Input
          aria-label={t("fileManager.path")}
          ref={inputRef}
          type="text"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Enter") {
              e.preventDefault();
              commit(value);
            } else if (e.key === "Escape") {
              e.preventDefault();
              cancel();
            }
          }}
          onBlur={() => commit(value)}
          className="flex-1 min-w-0 font-mono"
        />
      </div>
    );
  }

  return (
    <div
      role="group"
      tabIndex={0}
      aria-label={t("fileManager.path")}
      onKeyDown={(e) => {
        if (
          e.target === e.currentTarget &&
          (e.key === "Enter" || e.key === " ")
        ) {
          e.preventDefault();
          setValue(currentPath);
          setIsEditing(true);
        }
      }}
      className={`${className} cursor-text`}
      onClick={() => {
        setValue(currentPath);
        setIsEditing(true);
      }}
    >
      <Breadcrumb currentPath={currentPath} navigateTo={navigateTo} t={t} />
    </div>
  );
}
