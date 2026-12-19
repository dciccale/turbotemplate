"use client";
import { Button } from "@turbotemplate/ui/components/ui/button";
import { Check, Copy, Terminal } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { cloneCommand } from "@/lib/project";

const install = "cd my-project\nbun install";
export function Quickstart() {
  const t = useTranslations("marketing");
  const [status, setStatus] = useState<"copy" | "copied" | "copyFailed">(
    "copy",
  );
  async function copy() {
    try {
      await navigator.clipboard.writeText(`${cloneCommand}\n${install}`);
      setStatus("copied");
    } catch {
      setStatus("copyFailed");
    }
  }
  return (
    <div className="min-w-0 overflow-hidden rounded-xl border border-white/15 bg-white/5">
      <div className="flex items-center justify-between border-b border-white/15 px-5 py-3 text-sm">
        <span className="flex items-center gap-2">
          <Terminal className="size-4" />
          {t("terminal")}
        </span>
        <Button
          variant="ghost"
          size="sm"
          onClick={copy}
          className="hover:bg-white/10 hover:text-white"
        >
          {status === "copied" ? <Check /> : <Copy />}
          <span aria-live="polite">{t(status)}</span>
        </Button>
      </div>
      <pre className="overflow-auto p-5 text-xs leading-7 sm:text-sm">
        <code>
          <span className="text-white/60">{t("cloneComment")}</span>
          {"\n"}
          {cloneCommand}
          {"\n\n"}
          <span className="text-white/60">{t("installComment")}</span>
          {"\n"}
          {install}
        </code>
      </pre>
      <div className="flex flex-wrap gap-x-5 gap-y-2 border-t border-white/15 px-5 py-4 font-mono text-xs text-white/75">
        {["web :3000", "app :3001", "backend (Convex)", "email :3007"].map(
          (service) => (
            <span className="flex items-center gap-2" key={service}>
              <span className="size-1.5 rounded-full bg-brand" />
              {service}
            </span>
          ),
        )}
      </div>
    </div>
  );
}
