"use client";

import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { restrictToVerticalAxis } from "@dnd-kit/modifiers";
import {
  arrayMove,
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  type ColumnFiltersState,
  flexRender,
  type ColumnVisibilityState as VisibilityState,
} from "@tanstack/react-table";
import {
  type LegacyColumnDef as ColumnDef,
  getCoreRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  type LegacyRow as Row,
  useLegacyTable as useReactTable,
} from "@tanstack/react-table/legacy";
import { Badge } from "@turbotemplate/ui/components/ui/badge";
import { Button } from "@turbotemplate/ui/components/ui/button";
import { Checkbox } from "@turbotemplate/ui/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@turbotemplate/ui/components/ui/dropdown-menu";
import { Input } from "@turbotemplate/ui/components/ui/input";
import { Label } from "@turbotemplate/ui/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@turbotemplate/ui/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@turbotemplate/ui/components/ui/table";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  CircleCheckBig,
  Columns3,
  GripVertical,
  Loader,
  Search,
} from "lucide-react";
import { useTranslations } from "next-intl";
import * as React from "react";
import { Copy } from "@/components/copy";
import { dashboardKey } from "@/i18n/labels";
import { DecimalInput } from "./decimal-input";
import {
  DocumentEditor,
  type DocumentRow,
  type UpdateDocument,
} from "./document-editor";

function DragHandle({ id }: { id: number }) {
  const { attributes, listeners } = useSortable({
    id,
  });

  return (
    <Button
      {...attributes}
      {...listeners}
      variant="ghost"
      size="icon"
      className="text-muted-foreground size-7 hover:bg-transparent"
    >
      <GripVertical className="text-muted-foreground size-3" />
      <span className="sr-only">
        <Copy id="DragToReorder" />
      </span>
    </Button>
  );
}

function makeColumns(
  update: UpdateDocument,
  t: (
    key: Parameters<ReturnType<typeof useTranslations<"dashboard">>>[0],
    values?: Record<string, string | number>,
  ) => string,
): ColumnDef<DocumentRow>[] {
  return [
    {
      id: "drag",
      header: () => null,
      cell: ({ row }) => <DragHandle id={row.original.id} />,
    },
    {
      id: "select",
      header: ({ table }) => (
        <div className="flex items-center justify-center">
          <Checkbox
            checked={table.getIsAllPageRowsSelected()}
            indeterminate={
              table.getIsSomePageRowsSelected() &&
              !table.getIsAllPageRowsSelected()
            }
            onCheckedChange={(value) => table.toggleAllPageRowsSelected(value)}
            aria-label={t("selectAll")}
          />
        </div>
      ),
      cell: ({ row }) => (
        <div className="flex items-center justify-center">
          <Checkbox
            checked={row.getIsSelected()}
            onCheckedChange={(value) => row.toggleSelected(value)}
            aria-label={t("selectRow")}
          />
        </div>
      ),
      enableSorting: false,
      enableHiding: false,
    },
    {
      accessorKey: "header",
      header: () => <Copy id="Header" />,
      cell: ({ row }) => {
        return <DocumentEditor item={row.original} update={update} />;
      },
      enableHiding: false,
    },
    {
      accessorKey: "type",
      header: () => <Copy id="Type" />,
      cell: ({ row }) => (
        <div className="w-32">
          <Badge variant="outline" className="text-muted-foreground px-1.5">
            {t(dashboardKey(row.original.type))}
          </Badge>
        </div>
      ),
    },
    {
      accessorKey: "status",
      header: () => <Copy id="Status" />,
      cell: ({ row }) => (
        <Badge variant="outline" className="text-muted-foreground px-1.5">
          {row.original.status === "Done" ? (
            <CircleCheckBig className="text-success" />
          ) : (
            <Loader />
          )}
          {t(dashboardKey(row.original.status))}
        </Badge>
      ),
    },
    ...(["target", "limit"] as const).map(
      (field): ColumnDef<DocumentRow> => ({
        accessorKey: field,
        header: () => (
          <div className="text-right">
            <Copy id={dashboardKey(field)} />
          </div>
        ),
        cell: ({ row }) => (
          <DecimalInput
            aria-label={t(dashboardKey(field))}
            className="ml-auto block w-16 border-transparent bg-transparent text-right shadow-none hover:border-input focus-visible:bg-card dark:bg-transparent"
            value={row.original[field]}
            onChange={(event) =>
              update(row.original.id, { [field]: event.currentTarget.value })
            }
          />
        ),
      }),
    ),
    {
      accessorKey: "reviewer",
      header: () => <Copy id="Reviewer" />,
      cell: ({ row }) =>
        row.original.reviewer === "Assign reviewer" ? (
          <Select
            onValueChange={(reviewer) => {
              if (typeof reviewer === "string")
                update(row.original.id, { reviewer });
            }}
          >
            <SelectTrigger size="sm" aria-label={t("assignReviewer")}>
              <SelectValue placeholder={t("assignReviewer")} />
            </SelectTrigger>
            <SelectContent align="end">
              <SelectItem value="Eddie Lake">Eddie Lake</SelectItem>
              <SelectItem value="Jamik Tashpulatov">
                Jamik Tashpulatov
              </SelectItem>
            </SelectContent>
          </Select>
        ) : (
          row.original.reviewer
        ),
    },
  ];
}

function DraggableRow({ row }: { row: Row<DocumentRow> }) {
  const { transform, transition, setNodeRef, isDragging } = useSortable({
    id: row.original.id,
  });

  return (
    <TableRow
      data-state={row.getIsSelected() && "selected"}
      data-dragging={isDragging}
      ref={setNodeRef}
      className="relative z-0 data-[dragging=true]:z-10 data-[dragging=true]:opacity-80"
      style={{
        transform: CSS.Transform.toString(transform),
        transition: transition,
      }}
    >
      {row.getVisibleCells().map((cell) => (
        <TableCell key={cell.id}>
          {flexRender(cell.column.columnDef.cell, cell.getContext())}
        </TableCell>
      ))}
    </TableRow>
  );
}

export function DataTable({ data: initialData }: { data: DocumentRow[] }) {
  const t = useTranslations("dashboard");
  const translation = React.useRef(t);
  translation.current = t;
  const [data, setData] = React.useState(() => initialData);
  const [columns] = React.useState(() =>
    makeColumns(
      (id, values) =>
        setData((rows) =>
          rows.map((row) => (row.id === id ? { ...row, ...values } : row)),
        ),
      (key, values) => translation.current(key, values),
    ),
  );
  const [rowSelection, setRowSelection] = React.useState({});
  const [columnVisibility, setColumnVisibility] =
    React.useState<VisibilityState>({});
  const [columnFilters, setColumnFilters] = React.useState<ColumnFiltersState>(
    [],
  );
  const [pagination, setPagination] = React.useState({
    pageIndex: 0,
    pageSize: 10,
  });
  const sortableId = React.useId();
  const sensors = useSensors(
    useSensor(MouseSensor, {}),
    useSensor(TouchSensor, {}),
    useSensor(KeyboardSensor, {}),
  );

  const table = useReactTable({
    data,
    columns,
    state: {
      columnVisibility,
      rowSelection,
      columnFilters,
      pagination,
    },
    getRowId: (row) => row.id.toString(),
    enableRowSelection: true,
    autoResetPageIndex: false,
    onRowSelectionChange: setRowSelection,
    onColumnFiltersChange: setColumnFilters,
    onColumnVisibilityChange: setColumnVisibility,
    onPaginationChange: setPagination,
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
  });

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (active && over && active.id !== over.id) {
      setData((data) => {
        const oldIndex = data.findIndex((row) => row.id === active.id);
        const newIndex = data.findIndex((row) => row.id === over.id);
        if (oldIndex < 0 || newIndex < 0) return data;
        return arrayMove(data, oldIndex, newIndex);
      });
    }
  }

  return (
    <section className="mx-4 overflow-hidden rounded-xl border bg-card shadow-panel lg:mx-6">
      <div className="flex flex-wrap items-center justify-between gap-3 p-5">
        <h2 className="text-base font-semibold tracking-tight">
          {t("Documents")}
        </h2>
        <div className="flex min-w-0 items-center gap-2">
          <div className="relative min-w-0">
            <Search
              className="absolute top-2 left-2.5 size-4 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              type="search"
              aria-label={t("Search")}
              placeholder={t("Search")}
              className="w-full max-w-56 pl-8"
              onChange={(event) => {
                table
                  .getColumn("header")
                  ?.setFilterValue(event.currentTarget.value);
                table.setPageIndex(0);
              }}
            />
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={<Button variant="outline" size="sm" />}
            >
              <Columns3 />
              <Copy id="Columns" />
              <ChevronDown />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              {table
                .getAllColumns()
                .filter(
                  (column) =>
                    typeof column.accessorFn !== "undefined" &&
                    column.getCanHide(),
                )
                .map((column) => {
                  return (
                    <DropdownMenuCheckboxItem
                      key={column.id}
                      className="capitalize"
                      checked={column.getIsVisible()}
                      onCheckedChange={(value) =>
                        column.toggleVisibility(!!value)
                      }
                    >
                      {t(dashboardKey(column.id))}
                    </DropdownMenuCheckboxItem>
                  );
                })}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      <div className="border-y">
        <DndContext
          accessibility={{
            screenReaderInstructions: { draggable: t("dragInstructions") },
            announcements: {
              onDragStart: ({ active }) =>
                t("dragStart", { id: String(active.id) }),
              onDragOver: ({ active, over }) =>
                over
                  ? t("dragOver", {
                      id: String(active.id),
                      over: String(over.id),
                    })
                  : undefined,
              onDragEnd: ({ active, over }) =>
                over
                  ? t("dragEnd", {
                      id: String(active.id),
                      over: String(over.id),
                    })
                  : t("dragCancel"),
              onDragCancel: () => t("dragCancel"),
            },
          }}
          collisionDetection={closestCenter}
          modifiers={[restrictToVerticalAxis]}
          onDragEnd={handleDragEnd}
          sensors={sensors}
          id={sortableId}
        >
          <Table>
            <TableHeader className="bg-muted sticky top-0 z-10">
              {table.getHeaderGroups().map((headerGroup) => (
                <TableRow key={headerGroup.id}>
                  {headerGroup.headers.map((header) => {
                    return (
                      <TableHead key={header.id} colSpan={header.colSpan}>
                        {header.isPlaceholder
                          ? null
                          : flexRender(
                              header.column.columnDef.header,
                              header.getContext(),
                            )}
                      </TableHead>
                    );
                  })}
                </TableRow>
              ))}
            </TableHeader>
            <TableBody className="**:data-[slot=table-cell]:first:w-8">
              {table.getRowModel().rows?.length ? (
                <SortableContext
                  items={table.getRowModel().rows.map((row) => row.original.id)}
                  strategy={verticalListSortingStrategy}
                >
                  {table.getRowModel().rows.map((row) => (
                    <DraggableRow key={row.id} row={row} />
                  ))}
                </SortableContext>
              ) : (
                <TableRow>
                  <TableCell
                    colSpan={columns.length}
                    className="h-24 text-center"
                  >
                    <Copy id="NoResults" />
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </DndContext>
      </div>
      <div className="flex items-center justify-between px-4 py-4">
        <div className="text-muted-foreground hidden flex-1 text-sm lg:flex">
          {t("selectedRows", {
            selected: table.getFilteredSelectedRowModel().rows.length,
            total: table.getFilteredRowModel().rows.length,
          })}
        </div>
        <div className="flex w-full items-center gap-8 lg:w-fit">
          <div className="hidden items-center gap-2 lg:flex">
            <Label htmlFor="rows-per-page" className="text-sm font-medium">
              <Copy id="RowsPerPage" />
            </Label>
            <Select
              value={`${table.getState().pagination.pageSize}`}
              onValueChange={(value) => {
                if (value) table.setPageSize(Number(value));
              }}
            >
              <SelectTrigger size="sm" className="w-20" id="rows-per-page">
                <SelectValue
                  placeholder={table.getState().pagination.pageSize}
                />
              </SelectTrigger>
              <SelectContent side="top">
                {[10, 20, 30, 40, 50].map((pageSize) => (
                  <SelectItem key={pageSize} value={`${pageSize}`}>
                    {pageSize}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex w-fit items-center justify-center text-sm font-medium">
            {t("pageCount", {
              page: table.getState().pagination.pageIndex + 1,
              total: Math.max(1, table.getPageCount()),
            })}
          </div>
          <div className="ml-auto flex items-center gap-2 lg:ml-0">
            <Button
              variant="outline"
              className="hidden h-8 w-8 p-0 lg:flex"
              onClick={() => table.setPageIndex(0)}
              disabled={!table.getCanPreviousPage()}
            >
              <span className="sr-only">
                <Copy id="GoToFirstPage" />
              </span>
              <ChevronsLeft />
            </Button>
            <Button
              variant="outline"
              className="size-8"
              size="icon"
              onClick={() => table.previousPage()}
              disabled={!table.getCanPreviousPage()}
            >
              <span className="sr-only">
                <Copy id="GoToPreviousPage" />
              </span>
              <ChevronLeft />
            </Button>
            <Button
              variant="outline"
              className="size-8"
              size="icon"
              onClick={() => table.nextPage()}
              disabled={!table.getCanNextPage()}
            >
              <span className="sr-only">
                <Copy id="GoToNextPage" />
              </span>
              <ChevronRight />
            </Button>
            <Button
              variant="outline"
              className="hidden size-8 lg:flex"
              size="icon"
              onClick={() => table.setPageIndex(table.getPageCount() - 1)}
              disabled={!table.getCanNextPage()}
            >
              <span className="sr-only">
                <Copy id="GoToLastPage" />
              </span>
              <ChevronsRight />
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}
