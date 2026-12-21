/**
 * Moderation queue pagination: the pure page helper and the shared QueueView pager.
 */
import React, { useState } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom";
import QueueView from "@/app/admin/components/QueueView";
import { MODERATION_PAGE_SIZE, paginate } from "@/lib/pagination";

describe("paginate", () => {
  const rows = Array.from({ length: 45 }, (_, i) => i + 1);

  it("returns the page window and page count", () => {
    const first = paginate(rows, 1);
    expect(first.items).toHaveLength(MODERATION_PAGE_SIZE);
    expect(first.items[0]).toBe(1);
    expect(first.items[19]).toBe(20);
    expect(first.pageCount).toBe(3);

    const last = paginate(rows, 3);
    expect(last.items).toHaveLength(5);
    expect(last.items[0]).toBe(41);
    expect(last.page).toBe(3);
  });

  it("clamps page numbers to the available pages", () => {
    expect(paginate(rows, 99)).toMatchObject({ page: 3, pageCount: 3 });
    expect(paginate(rows, 0).page).toBe(1);
    expect(paginate(rows, -5).page).toBe(1);
    expect(paginate([], 4)).toEqual({ items: [], page: 1, pageCount: 1 });
    expect(paginate(rows, 2, 10).items[0]).toBe(11);
  });
});

const queueItems = Array.from({ length: 25 }, (_, i) => ({
  id: `item-${i + 1}`,
  url: `https://example.com/${i + 1}`,
  title: `Example ${i + 1}`,
  status: "pending" as const,
  created_at: "2026-12-20T12:00:00Z",
}));

function Harness() {
  const [statusFilter, setStatusFilter] = useState<"all" | "pending" | "approved" | "rejected">("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [sortBy, setSortBy] = useState<"newest" | "oldest">("newest");
  const visible = queueItems.filter((item) =>
    item.url.toLowerCase().includes(searchQuery.toLowerCase()),
  );
  return (
    <QueueView
      loading={false}
      filteredItems={visible}
      statusFilter={statusFilter}
      setStatusFilter={setStatusFilter}
      searchQuery={searchQuery}
      setSearchQuery={setSearchQuery}
      sortBy={sortBy}
      setSortBy={setSortBy}
      statusCounts={{ all: 25, pending: 25, approved: 0, rejected: 0 }}
      onSelectItem={jest.fn()}
    />
  );
}

describe("QueueView pagination", () => {
  it("shows 20 rows on page 1 and 5 on page 2", async () => {
    const user = userEvent.setup();
    render(<Harness />);

    expect(screen.getByText("Page 1 of 2 (25 submissions)")).toBeInTheDocument();
    expect(screen.getByText("https://example.com/20")).toBeInTheDocument();
    expect(screen.queryByText("https://example.com/21")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText("Page 2 of 2 (25 submissions)")).toBeInTheDocument();
    expect(screen.getByText("https://example.com/21")).toBeInTheDocument();
    expect(screen.queryByText("https://example.com/20")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Previous" }));
    expect(screen.getByText("Page 1 of 2 (25 submissions)")).toBeInTheDocument();
  });

  it("resets to page 1 when the search narrows the list", async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText("Page 2 of 2 (25 submissions)")).toBeInTheDocument();

    await user.type(screen.getByPlaceholderText("Search URL, title..."), "25");
    expect(screen.getByText("https://example.com/25")).toBeInTheDocument();
    expect(screen.queryByText("https://example.com/21")).not.toBeInTheDocument();
    expect(screen.queryByText("Page 2 of 2 (25 submissions)")).not.toBeInTheDocument();
  });
});
