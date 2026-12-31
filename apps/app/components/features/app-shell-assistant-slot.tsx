"use client";

import type { ReactNode } from "react";
import { useEffect } from "react";
import {
  AssistantPanelHost,
  AssistantProvider,
  AssistantToggle,
  useWorkspaceAssistant,
} from "@/components/assistant/assistant-provider";

export function AssistantShellWrapper({
  viewLabel,
  children,
}: {
  viewLabel: string;
  children: ReactNode;
}) {
  return (
    <AssistantProvider>
      <ViewLabelSync label={viewLabel} />
      {children}
    </AssistantProvider>
  );
}

function ViewLabelSync({ label }: { label: string }) {
  const assistant = useWorkspaceAssistant();
  const setActiveViewLabel = assistant?.setActiveViewLabel;
  useEffect(() => {
    setActiveViewLabel?.(label);
    return () => setActiveViewLabel?.(undefined);
  }, [label, setActiveViewLabel]);
  return null;
}

export function AssistantHeaderSlot() {
  return <AssistantToggle />;
}

export function AssistantPanelSlot() {
  return <AssistantPanelHost />;
}

export function useOptionalAssistantScopeOpener() {
  const assistant = useWorkspaceAssistant();
  return assistant?.openWithScope;
}
