import { Navbar } from "../components/navbar";
import { StatCard } from "../components/stat-card";
import {
  ArrowRight,
  CalendarRange,
  CheckCircle2,
  Clock,
  Database,
  Eye,
  FileText,
  TrendingUp,
  X,
} from "lucide-react";
import { useData } from "../contexts/data-context";
import { useHistory } from "../contexts/history-context";
import { useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { useMotionPageEffects } from "../hooks/use-motion-page-effects";
import { formatCompact, humanize, valueKind } from "../utils/format";
import { aggregate, buildModel, isAverageOnly, periodLabel, sortByPeriod } from "../utils/table-model";

export function Dashboard() {
  const rootRef = useRef<HTMLDivElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const mainRef = useRef<HTMLDivElement>(null);
  const titleBlockRef = useRef<HTMLDivElement>(null);
  const statsGridRef = useRef<HTMLDivElement>(null);
  const statWrap0Ref = useRef<HTMLDivElement>(null);
  const statWrap1Ref = useRef<HTMLDivElement>(null);
  const statWrap2Ref = useRef<HTMLDivElement>(null);
  const statWrap3Ref = useRef<HTMLDivElement>(null);
  const recentPanelRef = useRef<HTMLDivElement>(null);
  const filePanelRef = useRef<HTMLDivElement>(null);

  useMotionPageEffects({
    root: rootRef,
    header: navRef,
    hero: { section: mainRef, layers: [titleBlockRef] },
    cardGroups: [
      {
        grid: statsGridRef,
        cards: [statWrap0Ref, statWrap1Ref, statWrap2Ref, statWrap3Ref],
      },
    ],
    ctaBlocks: [recentPanelRef, filePanelRef],
    parallaxInners: [{ section: rootRef, inner: mainRef }],
  });

  const { data, isDataLoaded } = useData();
  const { history } = useHistory();
  const navigate = useNavigate();
  const [showFileViewer, setShowFileViewer] = useState(false);
  const [selectedSheet, setSelectedSheet] = useState(0);

  const [openedAt] = useState(() => Date.now());
  const stats = useMemo(() => {
    const sheet = data?.sheets[0];
    const model = data?.sheets.map(buildModel).find((m) => m.measures.length > 0);
    const main = model && (model.concepts.get("revenue") ?? model.measures[0]);
    const total = model && main ? aggregate(model.rows, main) : null;
    const weekAgo = openedAt - 7 * 86_400_000;
    return {
      totalRecords: sheet?.rows.length ?? 0,
      totalColumns: sheet?.columns.length ?? 0,
      thisWeek: history.filter((item) => new Date(item.timestamp).getTime() > weekAgo).length,
      main:
        model && main && total !== null
          ? {
              title: `${isAverageOnly(main) ? "Average" : "Total"} ${humanize(main)}`,
              value: formatCompact(total, valueKind(main), model.currency),
            }
          : null,
      period: model?.period ? [...new Set(sortByPeriod(model.rows, (r) => r[model.period!]).map(periodLabel(model)))] : [],
    };
  }, [history, data, openedAt]);

  const recentQueries = useMemo(() => {
    return history
      .slice(0, 5)
      .map((item) => {
        const date = new Date(item.timestamp);
        const now = new Date();
        const diffMs = now.getTime() - date.getTime();
        const diffMins = Math.floor(diffMs / 60000);
        const diffHours = Math.floor(diffMs / 3600000);
        const diffDays = Math.floor(diffMs / 86400000);

        let timeAgo;
        if (diffMins < 1) {
          timeAgo = "Just now";
        } else if (diffMins < 60) {
          timeAgo = `${diffMins} min${diffMins > 1 ? "s" : ""} ago`;
        } else if (diffHours < 24) {
          timeAgo = `${diffHours} hour${diffHours > 1 ? "s" : ""} ago`;
        } else {
          timeAgo = `${diffDays} day${diffDays > 1 ? "s" : ""} ago`;
        }

        return {
          id: item.id,
          question: item.question,
          answer: item.answer.message,
          timeAgo,
        };
      });
  }, [history]);

  const handleQueryClick = () => {
    navigate("/history");
  };

  return (
    <div ref={rootRef} className="min-h-screen bg-background">
      <Navbar ref={navRef} />

      <div ref={mainRef} className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div ref={titleBlockRef} className="mb-8">
          <h1 className="mb-2">Dashboard</h1>
          <p className="text-muted-foreground">
            {isDataLoaded
              ? `Overview of ${data?.fileName || "your data"}`
              : "Upload data to see your analytics overview"}
          </p>
        </div>

        <div ref={statsGridRef} className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 mb-8">
          <div ref={statWrap0Ref}>
            <StatCard
              title="Questions asked"
              value={history.length}
              icon={Database}
              trend={history.length ? `${stats.thisWeek} in the last 7 days` : "Ask your first question in Chat"}
            />
          </div>
          <div ref={statWrap1Ref}>
            <StatCard
              title="Data rows"
              value={stats.totalRecords.toLocaleString()}
              icon={FileText}
              trend={isDataLoaded ? `${stats.totalColumns} columns` : "No file uploaded"}
            />
          </div>
          <div ref={statWrap2Ref}>
            <StatCard
              title={stats.main?.title ?? "Total"}
              value={stats.main?.value ?? "–"}
              icon={TrendingUp}
              trend={stats.main ? "From your file" : "Upload a file to see this"}
            />
          </div>
          <div ref={statWrap3Ref}>
            <StatCard
              title="Period covered"
              value={
                stats.period.length > 1
                  ? `${stats.period[0]} – ${stats.period[stats.period.length - 1]}`
                  : (stats.period[0] ?? "–")
              }
              icon={CalendarRange}
              trend={stats.period.length ? `${stats.period.length} periods` : "No date or year column"}
            />
          </div>
        </div>

        <div className="grid lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2">
            <div ref={recentPanelRef} className="bg-card border border-border rounded-xl p-6 shadow-sm">
              <div className="flex items-center justify-between mb-4">
                <h3>Recent Queries</h3>
                {history.length > 0 && (
                  <button
                    type="button"
                    onClick={() => navigate("/history")}
                    className="text-sm text-primary hover:text-primary/80 flex items-center gap-1"
                  >
                    View all
                    <ArrowRight className="w-4 h-4" />
                  </button>
                )}
              </div>

              {recentQueries.length > 0 ? (
                <div className="space-y-3">
                  {recentQueries.map((item) => (
                    <div
                      key={item.id}
                      role="button"
                      tabIndex={0}
                      onClick={handleQueryClick}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ")
                          handleQueryClick();
                      }}
                      className="flex items-start gap-4 p-4 bg-muted/30 rounded-lg hover:bg-muted/50 transition-colors cursor-pointer"
                    >
                      <CheckCircle2 className="w-5 h-5 text-secondary mt-0.5 flex-shrink-0" />
                      <div className="flex-1 min-w-0">
                        <p className="mb-2 line-clamp-1">{item.question}</p>
                        <p className="mb-2 line-clamp-2 text-sm text-muted-foreground">{item.answer}</p>
                        <div className="flex items-center gap-2 text-sm text-muted-foreground">
                          <Clock className="w-4 h-4" />
                          <span>{item.timeAgo}</span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-center py-12">
                  <Database className="w-12 h-12 text-muted-foreground mx-auto mb-3" />
                  <p className="text-muted-foreground mb-2">No queries yet</p>
                  <p className="text-sm text-muted-foreground">
                    Start asking questions in the Chat interface
                  </p>
                  <button
                    type="button"
                    onClick={() => navigate("/chat")}
                    className="mt-4 px-4 py-2 bg-primary text-primary-foreground rounded-lg hover:bg-primary/90 transition-colors"
                  >
                    Go to Chat
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="lg:col-span-1">
            <div ref={filePanelRef} className="bg-card border border-border rounded-xl p-6 shadow-sm">
              <div className="flex items-center justify-between mb-4">
                <h3>File Viewer</h3>
                {isDataLoaded && (
                  <button
                    type="button"
                    onClick={() => setShowFileViewer(!showFileViewer)}
                    className="flex items-center gap-2 px-3 py-1.5 bg-primary text-primary-foreground rounded-lg hover:bg-primary/90 transition-colors text-sm"
                  >
                    <Eye className="w-4 h-4" />
                    {showFileViewer ? "Close" : "View File"}
                  </button>
                )}
              </div>

              {!isDataLoaded ? (
                <div className="text-center py-8">
                  <FileText className="w-12 h-12 text-muted-foreground mx-auto mb-3" />
                  <p className="text-sm text-muted-foreground mb-3">
                    No file uploaded yet
                  </p>
                  <button
                    type="button"
                    onClick={() => navigate("/welcome")}
                    className="text-sm text-primary hover:text-primary/80"
                  >
                    Upload File →
                  </button>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="p-3 bg-muted/30 rounded-lg">
                    <div className="flex justify-between items-center mb-1">
                      <span className="text-sm text-muted-foreground">
                        File Name
                      </span>
                    </div>
                    <p className="text-sm font-medium truncate">{data?.fileName}</p>
                  </div>

                  <div className="p-3 bg-muted/30 rounded-lg">
                    <div className="flex justify-between items-center mb-1">
                      <span className="text-sm text-muted-foreground">Sheets</span>
                    </div>
                    <p className="text-sm font-medium">
                      {data?.sheets?.length || 0} sheet(s)
                    </p>
                    {data?.sheets && data.sheets.length > 1 && (
                      <div className="mt-2 space-y-1">
                        {data.sheets.map((sheet, idx) => (
                          <div
                            key={idx}
                            className="text-xs text-muted-foreground flex items-center gap-1"
                          >
                            <span className="w-1.5 h-1.5 bg-primary rounded-full" />
                            {sheet.name} ({sheet.rows.length} rows)
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="p-3 bg-muted/30 rounded-lg">
                    <div className="flex justify-between items-center mb-1">
                      <span className="text-sm text-muted-foreground">
                        Total Rows
                      </span>
                    </div>
                    <p className="text-sm font-medium">
                      {stats.totalRecords.toLocaleString()}
                    </p>
                  </div>

                  <div className="p-3 bg-muted/30 rounded-lg">
                    <div className="flex justify-between items-center mb-1">
                      <span className="text-sm text-muted-foreground">
                        Total Columns
                      </span>
                    </div>
                    <p className="text-sm font-medium">{stats.totalColumns}</p>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {showFileViewer &&
          isDataLoaded &&
          data &&
          data.sheets &&
          data.sheets.length > 0 && (
            <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
              <div className="bg-background rounded-2xl shadow-2xl w-full max-w-7xl h-[90vh] flex flex-col">
                <div className="px-6 py-4 border-b border-border">
                  <div className="flex items-center justify-between mb-3">
                    <div>
                      <h2 className="font-semibold text-lg">{data.fileName}</h2>
                      <p className="text-sm text-muted-foreground">
                        {data.sheets[selectedSheet]?.rows.length.toLocaleString() ||
                          0}{" "}
                        rows ×{" "}
                        {data.sheets[selectedSheet]?.columns.length || 0}{" "}
                        columns
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setShowFileViewer(false);
                        setSelectedSheet(0);
                      }}
                      className="p-2 hover:bg-muted rounded-lg transition-colors"
                    >
                      <X className="w-5 h-5" />
                    </button>
                  </div>

                  {data.sheets.length > 1 && (
                    <div className="flex gap-2 overflow-x-auto pb-2">
                      {data.sheets.map((sheet, index) => (
                        <button
                          key={index}
                          type="button"
                          onClick={() => setSelectedSheet(index)}
                          className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                            selectedSheet === index
                              ? "bg-primary text-primary-foreground"
                              : "bg-muted text-muted-foreground hover:bg-muted/80"
                          }`}
                        >
                          {sheet.name}
                          <span className="ml-2 text-xs opacity-70">
                            ({sheet.rows.length} rows)
                          </span>
                        </button>
                      ))}
                    </div>
                  )}

                  {data.sheets.length === 1 && (
                    <div className="text-sm text-muted-foreground">
                      Sheet: {data.sheets[0].name}
                    </div>
                  )}
                </div>

                <div className="flex-1 overflow-auto p-6">
                  <div className="border border-border rounded-lg overflow-hidden">
                    <table className="w-full text-sm">
                      <thead className="bg-muted/50 sticky top-0 z-10">
                        <tr>
                          <th className="px-4 py-3 text-left font-medium border-b border-border bg-muted/50">
                            #
                          </th>
                          {data.sheets[selectedSheet]?.columns.map((col, i) => (
                            <th
                              key={i}
                              className="px-4 py-3 text-left font-medium border-b border-border bg-muted/50 whitespace-nowrap"
                            >
                              {col}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {data.sheets[selectedSheet]?.rows.slice(0, 500).map((row, i) => (
                          <tr
                            key={i}
                            className="border-b border-border hover:bg-muted/30 transition-colors"
                          >
                            <td className="px-4 py-2.5 text-muted-foreground font-mono text-xs sticky left-0 bg-background">
                              {i + 1}
                            </td>
                            {data.sheets[selectedSheet]?.columns.map(
                              (col, j) => (
                                <td key={j} className="px-4 py-2.5 whitespace-nowrap">
                                  {String(row[col] ?? "")}
                                </td>
                              ),
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="px-6 py-4 border-t border-border bg-muted/20">
                  <div className="flex items-center justify-between">
                    <p className="text-sm text-muted-foreground">
                      Showing the first {Math.min(500, data.sheets[selectedSheet]?.rows.length ?? 0)} of{" "}
                      {data.sheets[selectedSheet]?.rows.length.toLocaleString() ||
                        0}{" "}
                      rows from &quot;{data.sheets[selectedSheet]?.name}&quot;
                      {data.sheets.length > 1 &&
                        ` (Sheet ${selectedSheet + 1} of ${data.sheets.length})`}
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setShowFileViewer(false);
                        setSelectedSheet(0);
                      }}
                      className="px-4 py-2 bg-primary text-primary-foreground rounded-lg hover:bg-primary/90 transition-colors text-sm"
                    >
                      Close
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
      </div>
    </div>
  );
}
