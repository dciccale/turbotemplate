"use client";
import { Button } from "@turbotemplate/ui/components/ui/button";
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
} from "@turbotemplate/ui/components/ui/drawer";
import { Input } from "@turbotemplate/ui/components/ui/input";
import { Label } from "@turbotemplate/ui/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@turbotemplate/ui/components/ui/select";
import { useIsMobile } from "@turbotemplate/ui/hooks/use-mobile";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { z } from "zod";
import { dashboardKey, documentStatuses, documentTypes } from "@/i18n/labels";
import { DecimalInput } from "./decimal-input";

const fields = z.object({
  header: z.string().trim().min(1),
  type: z.string(),
  status: z.string(),
  target: z.string(),
  limit: z.string(),
  reviewer: z.string(),
});
export type DocumentRow = z.infer<typeof fields> & { id: number };
export type UpdateDocument = (
  id: number,
  values: Partial<z.infer<typeof fields>>,
) => void;

function DocumentSelect({
  label,
  name,
  options,
  value,
}: {
  label: string;
  name: "status" | "type";
  options: typeof documentTypes | typeof documentStatuses;
  value: string;
}) {
  const t = useTranslations("dashboard");
  const id = useId();
  const items = Object.entries(options).map(([value, key]) => ({
    value,
    label: t(key),
  }));
  return (
    <div className="grid gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Select name={name} defaultValue={value} items={items}>
        <SelectTrigger className="w-full" id={id}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent alignItemWithTrigger={false}>
          {items.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

export function DocumentEditor({
  item,
  update,
}: {
  item: DocumentRow;
  update: UpdateDocument;
}) {
  const t = useTranslations("dashboard");
  const c = useTranslations("common");
  const mobile = useIsMobile();
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <Drawer
      open={open}
      onOpenChange={setOpen}
      swipeDirection={mobile ? "down" : "right"}
      showSwipeHandle={mobile}
    >
      <DrawerTrigger
        render={
          <Button
            variant="link"
            className="h-auto justify-start px-0 py-1 text-left"
          />
        }
      >
        {item.header}
      </DrawerTrigger>
      <DrawerContent>
        <DrawerHeader className="gap-2 p-6">
          <DrawerTitle>{t("Edit")}</DrawerTitle>
          <DrawerDescription>{t("demoEdit")}</DrawerDescription>
        </DrawerHeader>
        <form
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            const parsed = fields.safeParse(
              Object.fromEntries(new FormData(event.currentTarget)),
            );
            if (!parsed.success) return;
            update(item.id, {
              ...parsed.data,
              reviewer: parsed.data.reviewer.trim() || "Assign reviewer",
            });
            setOpen(false);
          }}
        >
          <div className="grid gap-5 overflow-y-auto px-6 pb-6">
            <div className="grid gap-2">
              <Label htmlFor={`${id}header`}>{t("Header")}</Label>
              <Input
                name="header"
                id={`${id}header`}
                defaultValue={item.header}
                required
                pattern=".*\S.*"
              />
            </div>
            <DocumentSelect
              name="type"
              options={documentTypes}
              label={t("Type")}
              value={item.type}
            />
            <DocumentSelect
              name="status"
              options={documentStatuses}
              label={t("Status")}
              value={item.status}
            />
            <div className="grid grid-cols-2 gap-3">
              {(["target", "limit"] as const).map((name) => (
                <div key={name} className="grid gap-2">
                  <Label htmlFor={id + name}>{t(dashboardKey(name))}</Label>
                  <DecimalInput
                    name={name}
                    id={id + name}
                    defaultValue={item[name]}
                  />
                </div>
              ))}
            </div>
            <div className="grid gap-2">
              <Label htmlFor={`${id}reviewer`}>{t("Reviewer")}</Label>
              <Input
                name="reviewer"
                id={`${id}reviewer`}
                placeholder={t("assignReviewer")}
                defaultValue={
                  item.reviewer === "Assign reviewer" ? "" : item.reviewer
                }
              />
            </div>
          </div>
          <DrawerFooter className="flex-row justify-end border-t p-5">
            <DrawerClose render={<Button variant="outline" />}>
              {c("cancel")}
            </DrawerClose>
            <Button type="submit">{c("save")}</Button>
          </DrawerFooter>
        </form>
      </DrawerContent>
    </Drawer>
  );
}
