import { formatCell, humanize } from "../utils/format";

export function ResultTable({
  rows,
  currency,
}: {
  rows: Array<Record<string, unknown>>;
  currency?: string | null;
}) {
  if (!rows.length) return null;
  const columns = Object.keys(rows[0]);
  return (
    <div className="max-w-full overflow-x-auto overscroll-x-contain">
      <table className="w-full text-sm">
        <thead className="bg-muted/30">
          <tr>
            {columns.map((column) => (
              <th key={column} className="whitespace-nowrap px-4 py-3 text-left font-medium">
                {humanize(column)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index} className="border-t border-border hover:bg-muted/20">
              {columns.map((column) => (
                <td key={column} className="whitespace-nowrap px-4 py-3 tabular-nums">
                  {column === "metric"
                    ? humanize(String(row[column]))
                    : formatCell(column, row[column], currency)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
