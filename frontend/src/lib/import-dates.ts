export type DateFormat = "iso" | "dmy";

/** The server names the columns with dates like 01.12.2026; the baker's own choice wins. */
export function dateFormatOf(picked: DateFormat | "", dmyColumns: string[] | undefined, column: string | undefined): DateFormat {
  return picked || (column && dmyColumns?.includes(column) ? "dmy" : "iso");
}
