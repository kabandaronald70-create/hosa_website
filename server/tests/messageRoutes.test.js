import { describe, expect, it } from "vitest";
import router from "../src/routes/messages.js";
import appRoutes from "../src/routes/index.js";

const routes = [
  {
    method: "get",
    path: "/",
    handler: "showInbox",
  },
  {
    method: "get",
    path: "/new/:memberId",
    handler: "openMemberConversation",
  },
  {
    method: "get",
    path: "/:conversationId",
    handler: "showConversation",
  },
  {
    method: "post",
    path: "/:conversationId",
    handler: "postConversationMessage",
  },
];

describe("Private messaging routes", () => {
  it.each(routes)(
    "registers $method $path",
    ({ method, path }) => {
      const layer = router.stack.find(
        (item) =>
          item.route?.path === path &&
          item.route.methods[method],
      );

      expect(layer).toBeDefined();
    },
  );

  it.each(routes)(
    "$method $path ends with the correct controller",
    ({ method, path, handler }) => {
      const layer = router.stack.find(
        (item) =>
          item.route?.path === path &&
          item.route.methods[method],
      );

      expect(layer).toBeDefined();

      const names = layer.route.stack.map(
        (middleware) => middleware.name,
      );

      expect(names.at(-1)).toBe(handler);
      expect(names).toHaveLength(1);
    },
  );

  it("mounts messaging behind authentication and membership approval", () => {
    const mountIndex = appRoutes.stack.findIndex(
      (layer) =>
        !layer.route &&
        layer.regexp?.test("/messages") &&
        layer.handle?.name === "requireAuth",
    );

    expect(mountIndex).toBeGreaterThanOrEqual(0);

    const guards = appRoutes.stack
      .slice(mountIndex, mountIndex + 3)
      .filter((layer) => !layer.route)
      .map((layer) => layer.handle?.name);

    expect(guards).toEqual([
      "requireAuth",
      "requireApproved",
      "router",
    ]);
  });
});
