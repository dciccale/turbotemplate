import { fireEvent, render, screen } from "@testing-library/react";
import en from "@turbotemplate/i18n/messages/en.json";
import es from "@turbotemplate/i18n/messages/es.json";
import { NextIntlClientProvider } from "next-intl";
import { expect, it } from "vitest";
import { DataTable } from "../components/data-table";

const data = Array.from({ length: 12 }, (_, index) => ({
  id: index + 1,
  header: `Document ${index + 1}`,
  type: "Narrative",
  status: "Done",
  target: "12",
  limit: "20",
  reviewer: "Eddie Lake",
}));
it("preserves edited fields, selection and pagination when language changes", () => {
  const { rerender } = render(
    <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
      <DataTable data={data} />
    </NextIntlClientProvider>,
  );
  const input = screen.getAllByRole("textbox", { name: "Target" })[0];
  if (!input) throw new Error("Missing target input");
  fireEvent.change(input, { target: { value: "42" } });
  const checkbox = screen.getAllByRole("checkbox", { name: "Select row" })[0];
  if (!checkbox) throw new Error("Missing row selection");
  fireEvent.click(checkbox);
  rerender(
    <NextIntlClientProvider locale="es" messages={es} timeZone="UTC">
      <DataTable data={data} />
    </NextIntlClientProvider>,
  );
  expect(screen.getAllByRole("textbox", { name: "Objetivo" })[0]).toBe(input);
  expect(input).toHaveProperty("value", "42");
  expect(
    screen
      .getAllByRole("checkbox", { name: "Seleccionar fila" })[0]
      ?.getAttribute("aria-checked"),
  ).toBe("true");
  fireEvent.click(
    screen.getByRole("button", { name: "Ir a la página siguiente" }),
  );
  expect(screen.getByText("Document 11")).toBeTruthy();
  rerender(
    <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
      <DataTable data={data} />
    </NextIntlClientProvider>,
  );
  expect(screen.getByText("Document 11")).toBeTruthy();
  expect(screen.queryByText("Document 1")).toBeNull();
});

function renderDocuments() {
  render(
    <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
      <DataTable data={data} />
    </NextIntlClientProvider>,
  );
}

it("limits select-all to this page and shows mixed selection", () => {
  renderDocuments();
  const selectAll = screen.getByRole("checkbox", { name: "Select all" });
  const [first] = screen.getAllByRole("checkbox", { name: "Select row" });
  if (!first) throw new Error("Missing row selection");
  fireEvent.click(first);
  expect(selectAll.getAttribute("aria-checked")).toBe("mixed");
  fireEvent.click(selectAll);
  expect(
    screen.getAllByRole("checkbox", { name: "Select row", checked: true }),
  ).toHaveLength(10);
  fireEvent.click(screen.getByRole("button", { name: "Go to next page" }));
  expect(screen.queryAllByRole("checkbox", { checked: true })).toHaveLength(0);
});

it("resets pagination on search and keeps edits across filtering", () => {
  renderDocuments();
  fireEvent.click(screen.getByRole("button", { name: "Go to next page" }));
  const search = screen.getByRole("searchbox");
  fireEvent.change(search, { target: { value: "Document 4" } });
  fireEvent.change(screen.getByRole("textbox", { name: "Limit" }), {
    target: { value: "56" },
  });
  fireEvent.change(search, { target: { value: "missing" } });
  expect(screen.getByText("No results.")).toBeTruthy();
  fireEvent.change(search, { target: { value: "Document 4" } });
  expect(screen.getByRole("textbox", { name: "Limit" })).toHaveProperty(
    "value",
    "56",
  );
});

it("discards canceled drawer edits and applies submitted edits to the correct row", async () => {
  renderDocuments();
  const open = () =>
    fireEvent.click(screen.getByRole("button", { name: "Document 2" }));
  open();
  fireEvent.change(await screen.findByLabelText("Header"), {
    target: { value: "Discard me" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await screen.findByRole("button", { name: "Document 2" });
  open();
  const title = await screen.findByLabelText("Header");
  expect(title).toHaveProperty("value", "Document 2");
  fireEvent.change(title, { target: { value: "Edited title" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(
    await screen.findByRole("button", { name: "Edited title" }),
  ).toBeTruthy();
  expect(screen.getByText("Document 1")).toBeTruthy();
});
