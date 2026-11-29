import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  query: vi.fn(),
}));

vi.mock("../src/config/db.js", () => db);

import {
  addSavedItem,
  listMySavedItems,
  listMySavedEnriched,
} from "../src/models/savedItemModel.js";

describe("Saved item model", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("addSavedItem", () => {
    it("rejects member bookmarks without querying the database", async () => {
      await expect(
        addSavedItem("user-1", "member", "member-1"),
      ).rejects.toMatchObject({
        message: "Invalid item type.",
        status: 400,
      });

      expect(db.query).not.toHaveBeenCalled();
    });

    it.each(["event", "story", "opportunity"])(
      "allows saving %s items",
      async (itemType) => {
        const savedItem = {
          id: "saved-1",
          item_type: itemType,
          item_id: "content-1",
          created_at: "2026-11-25T10:00:00Z",
        };

        db.query.mockResolvedValueOnce({
          rows: [savedItem],
        });

        await expect(
          addSavedItem("user-1", itemType, "content-1"),
        ).resolves.toEqual(savedItem);

        expect(db.query).toHaveBeenCalledTimes(1);
        expect(db.query.mock.calls[0][1]).toEqual([
          "user-1",
          itemType,
          "content-1",
        ]);
      },
    );
  });

  describe("listMySavedItems", () => {
    it("preserves generic saved-item listing for the user's saved content", async () => {
      const savedItems = [
        { id: "1", item_type: "event", item_id: "event-1" },
        { id: "2", item_type: "story", item_id: "story-1" },
        { id: "3", item_type: "opportunity", item_id: "job-1" },
      ];

      db.query.mockResolvedValueOnce({ rows: savedItems });

      await expect(listMySavedItems("user-1")).resolves.toEqual(savedItems);

      expect(db.query).toHaveBeenCalledTimes(1);
      expect(db.query.mock.calls[0][1]).toEqual(["user-1"]);
      expect(db.query.mock.calls[0][0]).toContain("FROM saved_items");
    });
  });

  describe("listMySavedEnriched", () => {
    it("returns enriched events, stories and opportunities without a members group", async () => {
      db.query
        .mockResolvedValueOnce({
          rows: [
            { id: "1", item_type: "event", item_id: "event-1" },
            { id: "2", item_type: "story", item_id: "story-1" },
            { id: "3", item_type: "opportunity", item_id: "job-1" },
          ],
        })
        .mockResolvedValueOnce({
          rows: [{ id: "event-1", title: "Annual Reunion" }],
        })
        .mockResolvedValueOnce({
          rows: [{ id: "story-1", title: "Alumni News" }],
        })
        .mockResolvedValueOnce({
          rows: [{ id: "job-1", title: "Statistics Officer" }],
        });

      const result = await listMySavedEnriched("user-1");

      expect(result.events).toHaveLength(1);
      expect(result.events[0].data.title).toBe("Annual Reunion");

      expect(result.stories).toHaveLength(1);
      expect(result.stories[0].data.title).toBe("Alumni News");

      expect(result.opportunities).toHaveLength(1);
      expect(result.opportunities[0].data.title).toBe("Statistics Officer");

      expect(result).not.toHaveProperty("members");
      expect(db.query).toHaveBeenCalledTimes(4);
    });

    it("returns empty groups when the user has no saved items", async () => {
      db.query.mockResolvedValueOnce({ rows: [] });

      await expect(listMySavedEnriched("user-1")).resolves.toEqual({
        events: [],
        stories: [],
        opportunities: [],
      });

      expect(db.query).toHaveBeenCalledTimes(1);
    });
  });
});