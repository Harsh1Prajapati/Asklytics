import { ingestStatement } from "@/lib/api";
import { getToken } from "@/lib/auth";
import type { UploadedData } from "../types/data";
import { parseFile } from "./file-parser";

export const ACCEPTED_FILES = ".csv,.xlsx,.xls,.json,.pdf,.png,.jpg,.jpeg";

/** CSV, Excel and JSON stay in the browser. PDFs and images are read by the server. */
export async function loadFile(file: File): Promise<UploadedData> {
  const name = file.name.toLowerCase();
  const isPdf = name.endsWith(".pdf");
  if (!isPdf && !/\.(png|jpe?g)$/.test(name)) {
    const result = await parseFile(file);
    if (!result.success) throw new Error(result.error ?? "The file could not be read.");
    return { fileName: file.name, sheets: result.sheets, uploadDate: new Date() };
  }

  const token = getToken();
  if (!token) throw new Error("Please log in to upload PDFs and images. CSV, Excel and JSON work without an account.");
  const company = file.name.replace(/\.[^.]+$/, "");
  const { rows, currency } = await ingestStatement(isPdf ? "pdf" : "image", company, file, token);
  return {
    fileName: file.name,
    uploadDate: new Date(),
    onServer: true,
    sheets: [
      {
        name: "Figures found",
        columns: ["year", "metric", "value", "raw", "page"],
        rows: rows.map((row) => ({ ...row })),
        currency,
      },
    ],
  };
}
