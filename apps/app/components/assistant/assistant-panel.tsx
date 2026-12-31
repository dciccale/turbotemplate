"use client";

import { product } from "@turbotemplate/i18n";
import { Button } from "@turbotemplate/ui/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@turbotemplate/ui/components/ui/dropdown-menu";
import { Input } from "@turbotemplate/ui/components/ui/input";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@turbotemplate/ui/components/ui/sheet";
import { cn } from "@turbotemplate/ui/lib/utils";
import {
  ChevronDown,
  LockKeyhole,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { useTranslations } from "next-intl";
import {
  type ReactNode,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { AssistantThreadSummary } from "./types";

export const ASSISTANT_DESKTOP_BREAKPOINT = 1280;
export const ASSISTANT_MIN_WIDTH = 360;
export const ASSISTANT_MAX_WIDTH = 520;
export const ASSISTANT_DEFAULT_WIDTH = 400;

const widthStorageKey = `${product.cookiePrefix}-assistant-width`;
const desktopQuery = `(min-width: ${ASSISTANT_DESKTOP_BREAKPOINT}px)`;
const widthListeners = new Set<() => void>();
let memoryWidth = ASSISTANT_DEFAULT_WIDTH;

function clampWidth(width: number): number {
  return Math.min(
    ASSISTANT_MAX_WIDTH,
    Math.max(ASSISTANT_MIN_WIDTH, Math.round(width)),
  );
}

function readWidth(): number {
  try {
    const saved = window.localStorage.getItem(widthStorageKey);
    const parsed = Number(saved);
    if (saved && Number.isFinite(parsed)) return clampWidth(parsed);
  } catch {
    // Keep in-memory width if storage is blocked.
  }
  return memoryWidth;
}

function subscribeWidth(listener: () => void) {
  widthListeners.add(listener);
  function onStorage(event: StorageEvent) {
    if (event.key === null || event.key === widthStorageKey) listener();
  }
  window.addEventListener("storage", onStorage);
  return () => {
    widthListeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

function setWidth(value: number) {
  const next = clampWidth(value);
  if (next === readWidth()) return;
  memoryWidth = next;
  try {
    window.localStorage.setItem(widthStorageKey, String(next));
  } catch {
    // Ignore storage errors.
  }
  for (const listener of widthListeners) listener();
}

function subscribeDesktop(listener: () => void) {
  const media = window.matchMedia(desktopQuery);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
}

export function useAssistantDesktopWidth() {
  return useSyncExternalStore(
    subscribeWidth,
    readWidth,
    () => ASSISTANT_DEFAULT_WIDTH,
  );
}

export function useAssistantIsDesktop() {
  return useSyncExternalStore(
    subscribeDesktop,
    () => window.matchMedia(desktopQuery).matches,
    () => false,
  );
}

type ThreadAction =
  | { kind: "rename"; threadId: string; title: string }
  | { kind: "delete"; threadId: string };

type AssistantPanelProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  scopeLabel: string;
  onResetScope?: () => void;
  threads: readonly AssistantThreadSummary[];
  activeThreadId: string | null;
  onNewThread: () => void;
  onSelectThread: (threadId: string) => void;
  onRenameThread: (threadId: string, title: string) => void;
  onDeleteThread: (threadId: string) => void;
  composer: ReactNode;
  children: ReactNode;
  className?: string;
};

function ThreadControls({
  threads,
  activeThreadId,
  onNewThread,
  onSelectThread,
  onRenameThread,
  onDeleteThread,
}: Pick<
  AssistantPanelProps,
  | "threads"
  | "activeThreadId"
  | "onNewThread"
  | "onSelectThread"
  | "onRenameThread"
  | "onDeleteThread"
>) {
  const t = useTranslations("assistant");
  const c = useTranslations("common");
  const [action, setAction] = useState<ThreadAction | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const active = threads.find((thread) => thread.id === activeThreadId);
  const pendingAction =
    active && action?.threadId === active.id ? action : null;

  function closeAction() {
    setAction(null);
    triggerRef.current?.focus();
  }

  return (
    <div className="grid shrink-0 gap-2 border-b px-4 py-2.5">
      <div className="flex min-w-0 gap-2">
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                ref={triggerRef}
                variant="outline"
                size="sm"
                className="min-w-0 flex-1 justify-between px-2.5"
              />
            }
            aria-label={
              active
                ? t("threadsMenuActive", { title: active.title })
                : t("threadsMenu")
            }
          >
            <span className="truncate">
              {active?.title || t("threadsMenu")}
            </span>
            <ChevronDown className="size-4 shrink-0" aria-hidden="true" />
          </DropdownMenuTrigger>
          <DropdownMenuContent className="max-w-[min(22rem,calc(100vw-2rem))]">
            {threads.length > 0 ? (
              <DropdownMenuRadioGroup
                aria-label={t("switchThread")}
                value={activeThreadId ?? ""}
                onValueChange={(id) => {
                  setAction(null);
                  onSelectThread(id);
                }}
              >
                {threads.map((thread) => (
                  <DropdownMenuRadioItem
                    key={thread.id}
                    value={thread.id}
                    closeOnClick
                    className="min-h-10"
                  >
                    <span className="grid min-w-0">
                      <span className="wrap-anywhere">{thread.title}</span>
                      <span className="text-xs text-muted-foreground">
                        {thread.updatedLabel}
                      </span>
                    </span>
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            ) : (
              <DropdownMenuItem disabled className="min-h-10">
                {t("noThreads")}
              </DropdownMenuItem>
            )}
            {active && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  className="min-h-10"
                  onClick={() =>
                    setAction({
                      kind: "rename",
                      threadId: active.id,
                      title: active.title,
                    })
                  }
                >
                  <Pencil aria-hidden="true" />
                  {t("renameThread")}
                </DropdownMenuItem>
                <DropdownMenuItem
                  className="min-h-10"
                  variant="destructive"
                  onClick={() =>
                    setAction({ kind: "delete", threadId: active.id })
                  }
                >
                  <Trash2 aria-hidden="true" />
                  {t("deleteThread")}
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="px-2.5"
          aria-label={t("newThread")}
          onClick={() => {
            setAction(null);
            onNewThread();
          }}
        >
          <Plus className="size-4" aria-hidden="true" />
          {t("newThreadShort")}
        </Button>
      </div>

      {pendingAction?.kind === "rename" && (
        <form
          aria-label={t("renameThread")}
          className="grid gap-2 rounded-lg border bg-muted p-2.5"
          onSubmit={(event) => {
            event.preventDefault();
            const title = pendingAction.title.trim();
            if (!title) return;
            onRenameThread(pendingAction.threadId, title);
            closeAction();
          }}
        >
          <Input
            aria-label={t("threadTitleLabel")}
            value={pendingAction.title}
            maxLength={80}
            onChange={(event) =>
              setAction({ ...pendingAction, title: event.currentTarget.value })
            }
          />
          <div className="flex justify-end gap-1.5">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={closeAction}
            >
              {c("cancel")}
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={!pendingAction.title.trim()}
            >
              {c("save")}
            </Button>
          </div>
        </form>
      )}

      {pendingAction?.kind === "delete" && (
        <fieldset
          aria-label={t("deleteThreadConfirmTitle")}
          className="grid gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-2.5"
        >
          <p className="text-xs text-destructive">{t("deleteThreadConfirm")}</p>
          <div className="flex justify-end gap-1.5">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={closeAction}
            >
              {c("cancel")}
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              onClick={() => {
                onDeleteThread(pendingAction.threadId);
                closeAction();
              }}
            >
              {t("deleteConfirmButton")}
            </Button>
          </div>
        </fieldset>
      )}
    </div>
  );
}

function ResizeHandle({ width, panelId }: { width: number; panelId: string }) {
  const t = useTranslations("assistant");
  const drag = useRef<{
    pointerId: number;
    startX: number;
    startWidth: number;
  } | null>(null);

  return (
    // biome-ignore lint/a11y/useSemanticElements: Window splitter requires ARIA separator semantics.
    <div
      role="separator"
      tabIndex={0}
      aria-label={t("resizeHandle")}
      aria-controls={panelId}
      aria-orientation="vertical"
      aria-valuemin={ASSISTANT_MIN_WIDTH}
      aria-valuemax={ASSISTANT_MAX_WIDTH}
      aria-valuenow={width}
      aria-valuetext={t("resizePixels", { width })}
      className="group/resize absolute inset-y-0 -left-2 z-10 flex w-4 cursor-col-resize touch-none items-center justify-center outline-none select-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      onPointerDown={(event) => {
        if (event.button !== 0 || drag.current) return;
        event.preventDefault();
        event.currentTarget.focus({ preventScroll: true });
        drag.current = {
          pointerId: event.pointerId,
          startX: event.clientX,
          startWidth: width,
        };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        if (drag.current?.pointerId !== event.pointerId) return;
        setWidth(drag.current.startWidth + drag.current.startX - event.clientX);
      }}
      onLostPointerCapture={(event) => {
        if (drag.current?.pointerId === event.pointerId) drag.current = null;
      }}
      onKeyDown={(event) => {
        const step = event.shiftKey ? 32 : 8;
        const nextMap = new Map([
          ["ArrowLeft", width + step],
          ["ArrowRight", width - step],
          ["Home", ASSISTANT_MIN_WIDTH],
          ["End", ASSISTANT_MAX_WIDTH],
        ]);
        const next = nextMap.get(event.key);
        if (next === undefined) return;
        event.preventDefault();
        setWidth(next);
      }}
    >
      <span
        aria-hidden="true"
        className="h-10 w-1 rounded-full bg-border group-hover/resize:bg-brand group-focus-visible/resize:bg-brand"
      />
    </div>
  );
}

export function AssistantPanel({
  open,
  onOpenChange,
  scopeLabel,
  onResetScope,
  composer,
  children,
  className,
  ...threadControls
}: AssistantPanelProps) {
  const t = useTranslations("assistant");
  const c = useTranslations("common");
  const isDesktop = useAssistantIsDesktop();
  const width = useAssistantDesktopWidth();
  const panelId = useId();
  const titleId = useId();
  const descriptionId = useId();

  const privacy = (
    <>
      <LockKeyhole className="size-3 shrink-0" aria-hidden="true" />
      <span>{t("privateNotice")}</span>
    </>
  );

  const content = (
    <>
      <header className="flex shrink-0 items-start gap-2.5 border-b bg-brand/5 px-4 py-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-brand/20 bg-card text-brand-ink">
          <Sparkles className="size-4" aria-hidden="true" />
        </span>
        <div className="grid min-w-0 flex-1 gap-0.5">
          {isDesktop ? (
            <>
              <h2
                id={titleId}
                className="text-sm leading-tight font-semibold text-foreground"
              >
                {t("title")}
              </h2>
              <p
                id={descriptionId}
                className="flex items-center gap-1 text-xs text-brand-ink"
              >
                {privacy}
              </p>
            </>
          ) : (
            <>
              <SheetTitle className="text-sm leading-tight font-semibold">
                {t("title")}
              </SheetTitle>
              <SheetDescription className="flex items-center gap-1 text-xs text-brand-ink">
                {privacy}
              </SheetDescription>
            </>
          )}
          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            <span className="truncate text-xs text-muted-foreground">
              {scopeLabel}
            </span>
            {onResetScope ? (
              <Button
                type="button"
                variant="link"
                size="xs"
                className="h-auto px-0 text-xs"
                onClick={onResetScope}
              >
                {t("switchToWorkspace")}
              </Button>
            ) : null}
          </div>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={t("close")}
          onClick={() => onOpenChange(false)}
        >
          <X className="size-4" aria-hidden="true" />
        </Button>
      </header>
      <ThreadControls {...threadControls} />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">{children}</div>
      <div className="shrink-0 border-t bg-muted/40 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        {composer}
      </div>
    </>
  );

  if (isDesktop) {
    if (!open) return null;
    return (
      <aside
        id={panelId}
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        className={cn(
          "sticky top-18 flex h-[calc(100dvh-4.5rem)] min-h-0 shrink-0 flex-col border-l bg-card text-card-foreground",
          className,
        )}
        style={{ width }}
      >
        <ResizeHandle width={width} panelId={panelId} />
        {content}
      </aside>
    );
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        id={panelId}
        side="right"
        closeLabel={c("close")}
        showCloseButton={false}
        className={cn(
          "flex h-dvh w-full max-w-none flex-col gap-0 p-0 sm:max-w-md",
          className,
        )}
      >
        {content}
      </SheetContent>
    </Sheet>
  );
}
