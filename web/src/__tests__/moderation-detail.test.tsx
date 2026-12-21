/**
 * Moderation detail modal: reject-with-reason flow, approve confirmation, notes.
 */
import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom";
import ModerationDetail from "@/app/admin/ModerationDetail";

jest.mock("@/lib/supabase/client", () => ({ createClient: jest.fn() }));
jest.mock("@/app/admin/actions", () => ({
  getSubmitterEmail: jest.fn().mockResolvedValue(null),
}));

import { createClient } from "@/lib/supabase/client";

const mockedCreateClient = createClient as unknown as jest.Mock;

type QueueUpdate = { table: string; payload: Record<string, unknown> };

const pendingItem = {
  id: "q-1",
  url: "https://example.com/a",
  title: "Example A",
  description: "An example submission",
  status: "pending" as const,
  created_at: "2026-12-20T12:00:00Z",
  safe_browsing_passed: true,
  submitted_by: null,
  reviewer_note: null,
  reviewed_by: null,
  subcategory_id: null,
};

function makeClient(updates: QueueUpdate[]) {
  const eq = jest.fn().mockResolvedValue({ error: null });
  const from = jest.fn((table: string) => ({
    update: jest.fn((payload: Record<string, unknown>) => {
      updates.push({ table, payload });
      return { eq };
    }),
    upsert: jest.fn().mockResolvedValue({ error: null }),
    delete: jest.fn(() => ({ eq })),
  }));
  const auth = {
    getUser: jest.fn().mockResolvedValue({ data: { user: { id: "admin-1" } } }),
  };
  return { client: { from, auth }, eq, from };
}

function renderDetail(item: typeof pendingItem = pendingItem) {
  const updates: QueueUpdate[] = [];
  const fake = makeClient(updates);
  mockedCreateClient.mockReturnValue(fake.client);
  const onClose = jest.fn();
  const onUpdate = jest.fn();
  render(
    <ModerationDetail
      item={item}
      onClose={onClose}
      onUpdate={onUpdate}
      categories={[]}
      allSubcategories={[]}
    />,
  );
  return { updates, fake, onClose, onUpdate };
}

describe("ModerationDetail reject reason", () => {
  it("stores the typed reason in moderation_queue.reviewer_note", async () => {
    const user = userEvent.setup();
    const { updates, onUpdate } = renderDetail();

    await user.click(screen.getByRole("button", { name: "Reject" }));
    const reasonField = screen.getByLabelText("Reason (optional)");
    await user.type(reasonField, "Off-topic link");
    await user.click(screen.getByRole("button", { name: "Confirm reject" }));

    await waitFor(() => expect(updates).toHaveLength(1));
    expect(updates[0]).toEqual({
      table: "moderation_queue",
      payload: expect.objectContaining({
        status: "rejected",
        reviewer_note: "Off-topic link",
        reviewed_by: "admin-1",
      }),
    });
    expect(onUpdate).toHaveBeenCalled();
  });

  it("writes null when no reason is given", async () => {
    const user = userEvent.setup();
    const { updates } = renderDetail();

    await user.click(screen.getByRole("button", { name: "Reject" }));
    await user.click(screen.getByRole("button", { name: "Confirm reject" }));

    await waitFor(() => expect(updates).toHaveLength(1));
    expect(updates[0].payload.reviewer_note).toBeNull();
  });

  it("writes nothing when the reject step is canceled", async () => {
    const user = userEvent.setup();
    const { updates } = renderDetail();

    await user.click(screen.getByRole("button", { name: "Reject" }));
    await user.type(screen.getByLabelText("Reason (optional)"), "Changed my mind");
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(updates).toHaveLength(0);
    expect(screen.queryByLabelText("Reason (optional)")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reject" })).toBeInTheDocument();
  });

  it("shows an existing reviewer note on a decided item", () => {
    renderDetail({
      ...pendingItem,
      status: "rejected",
      reviewer_note: "Broken link",
    });

    expect(screen.getByText("Reviewer note")).toBeInTheDocument();
    expect(screen.getByText("Broken link")).toBeInTheDocument();
  });
});
