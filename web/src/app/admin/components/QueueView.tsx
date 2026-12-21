"use client";

import { useEffect, useState } from "react";
import { paginate } from "@/lib/pagination";

export interface QueueRow {
  id: string;
  url: string;
  title: string | null;
  status: "pending" | "approved" | "rejected" | null;
  created_at: string | null;
}

interface QueueViewProps<T extends QueueRow> {
  loading: boolean;
  filteredItems: T[];
  statusFilter: string;
  setStatusFilter: (v: "all" | "pending" | "approved" | "rejected") => void;
  searchQuery: string;
  setSearchQuery: (v: string) => void;
  sortBy: string;
  setSortBy: (v: "newest" | "oldest") => void;
  statusCounts: Record<string, number>;
  onSelectItem: (item: T | null) => void;
  defaultStatusFilter?: "all" | "pending";
}

export default function QueueView<T extends QueueRow>({
  loading, filteredItems, statusFilter, setStatusFilter,
  searchQuery, setSearchQuery, sortBy, setSortBy, statusCounts, onSelectItem,
  defaultStatusFilter = "all",
}: QueueViewProps<T>) {
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [page, setPage] = useState(1);

  useEffect(() => {
    setPage(1);
  }, [statusFilter, searchQuery, sortBy]);

  const paged = paginate(filteredItems, page);

  return (
    <div className="flex flex-col gap-4">
      <input
        type="text" placeholder="Search URL, title..." value={searchQuery}
        onChange={(e) => setSearchQuery(e.target.value)}
        className="w-full rounded-xl border border-line px-4 py-2.5 text-sm bg-panel text-ink placeholder:text-muted"
      />
      <button
        onClick={() => setFiltersOpen(!filtersOpen)}
        className="flex items-center gap-2 text-xs font-medium text-muted hover:text-ink transition-colors self-start"
      >
        <span>{filtersOpen ? "▴" : "▾"}</span><span>Filters & Sort</span>
        {statusFilter !== defaultStatusFilter && (
          <span className="rounded-full bg-panel-2 bg-panel-2/30 text-phosphor text-phosphor px-2 py-0.5 text-[10px]">{statusFilter}</span>
        )}
      </button>
      {filtersOpen && (
        <div className="flex flex-col gap-3 rounded-xl border border-line p-4 bg-panel-2">
          <div className="flex gap-1.5 flex-wrap">
            {(["all", "pending", "approved", "rejected"] as const).map((status) => (
              <button key={status} onClick={() => setStatusFilter(status)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                  statusFilter === status
                    ? "bg-phosphor text-ink"
                    : "bg-panel bg-panel-2 text-muted border border-line hover:bg-panel-2 hover:bg-panel-2"
                }`}
              >
                {status === "all" ? `All (${statusCounts.all})` : `${status.charAt(0).toUpperCase() + status.slice(1)} (${statusCounts[status]})`}
              </button>
            ))}
          </div>
          <select
            value={sortBy} onChange={(e) => setSortBy(e.target.value as "newest" | "oldest")}
            className="rounded-lg border border-line px-3 py-1.5 text-xs bg-panel bg-panel-2 text-ink"
          >
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
          </select>
        </div>
      )}
      {loading
        ? <div className="text-center text-muted py-12">Loading...</div>
        : filteredItems.length === 0
          ? <div className="rounded-xl border border-line p-6 text-center text-muted text-sm">No submissions found.</div>
          : (
            <>
              <div className="flex flex-col gap-2">
                {paged.items.map((item) => (
                  <button
                    key={item.id} onClick={() => onSelectItem(item)}
                    className="flex flex-col gap-2 rounded-xl border border-line px-4 py-3 hover:bg-panel-2/50 transition-colors text-left active:scale-[0.99]"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex-1 min-w-0">
                        <a
                          href={item.url} target="_blank" rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="text-sm font-medium text-phosphor text-phosphor hover:underline break-all line-clamp-2"
                        >{item.url}</a>
                        {item.title && <p className="mt-1 text-xs text-muted line-clamp-2">{item.title}</p>}
                      </div>
                      <span className={`shrink-0 text-[10px] font-semibold px-2 py-1 rounded ${
                        item.status === "approved" ? "bg-panel-2 bg-panel-2/20 text-ok text-ok"
                        : item.status === "rejected" ? "bg-panel-2 bg-panel-2/20 text-danger text-danger"
                        : "bg-panel-2 bg-panel-2/20 text-gold text-gold"
                      }`}>{item.status}</span>
                    </div>
                    <span className="text-[10px] text-muted">
                      {item.created_at ? new Date(item.created_at).toLocaleString("en-US", { timeZone: "America/New_York", timeZoneName: "short" }) : "—"}
                    </span>
                  </button>
                ))}
              </div>
              {paged.pageCount > 1 && (
                <div className="flex items-center justify-between gap-2 text-xs text-muted">
                  <span>Page {paged.page} of {paged.pageCount} ({filteredItems.length} submissions)</span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setPage(paged.page - 1)}
                      disabled={paged.page <= 1}
                      className="rounded-lg border border-line bg-panel px-3 py-1.5 font-medium text-ink disabled:opacity-40 transition-colors"
                    >
                      Previous
                    </button>
                    <button
                      type="button"
                      onClick={() => setPage(paged.page + 1)}
                      disabled={paged.page >= paged.pageCount}
                      className="rounded-lg border border-line bg-panel px-3 py-1.5 font-medium text-ink disabled:opacity-40 transition-colors"
                    >
                      Next
                    </button>
                  </div>
                </div>
              )}
            </>
          )
      }
    </div>
  );
}
