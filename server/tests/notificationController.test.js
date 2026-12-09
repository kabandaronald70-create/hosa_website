import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  listMyNotifications: vi.fn(),
  countUnread: vi.fn(),
  markRead: vi.fn(),
  markAllRead: vi.fn(),
}));

vi.mock("../src/models/notificationModel.js", () => mocks);

import { showNotifications } from "../src/controllers/notificationController.js";

describe("Notification list controller", () => {
  let req;
  let res;
  let next;

  beforeEach(() => {
    vi.clearAllMocks();
    req = { user: { id: "member-1" } };
    res = { render: vi.fn() };
    next = vi.fn();
    mocks.listMyNotifications.mockResolvedValue([]);
    mocks.countUnread.mockResolvedValue(0);
  });

  it("only lists unread notifications so read items disappear from the inbox", async () => {
    await showNotifications(req, res, next);

    expect(mocks.listMyNotifications).toHaveBeenCalledWith("member-1", {
      unreadOnly: true,
      limit: 100,
    });
    expect(res.render).toHaveBeenCalledWith(
      "notifications/list",
      expect.objectContaining({ items: [], unread: 0 }),
    );
    expect(next).not.toHaveBeenCalled();
  });
});
