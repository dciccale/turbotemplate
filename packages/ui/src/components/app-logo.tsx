import { AppIcon } from "./app-icon";

export function AppLogo({ name }: { name: string }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-2 text-xl font-[680] tracking-[-0.055em]">
      <AppIcon className="w-8 shrink-0 text-brand" />
      <span className="truncate">{name}</span>
    </span>
  );
}
