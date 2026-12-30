import Papa from "papaparse";

export function downloadCsv(fileName: string, rows: Array<Record<string, unknown>>) {
  // The mark at the start lets Excel read symbols such as ₹ correctly.
  const blob = new Blob(["\uFEFF", Papa.unparse(rows)], { type: "text/csv;charset=utf-8;" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(link.href);
}
