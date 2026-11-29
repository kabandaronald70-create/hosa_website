import { describe, expect, it } from "vitest";
import router from "../src/routes/apiPublic.js";

const routes = [
  {
    method: "get",
    path: "/api/members/:id/interactions",
    handler: "getMemberInteractions",
    authenticated: false,
  },
  {
    method: "post",
    path: "/api/members/:id/like",
    handler: "postMemberLike",
    authenticated: true,
  },
  {
    method: "delete",
    path: "/api/members/:id/like",
    handler: "deleteMemberLike",
    authenticated: true,
  },
  {
    method: "post",
    path: "/api/members/:id/follow",
    handler: "postMemberFollow",
    authenticated: true,
  },
  {
    method: "delete",
    path: "/api/members/:id/follow",
    handler: "deleteMemberFollow",
    authenticated: true,
  },
];

describe("Member interaction API routes", () => {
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
    "$method $path has the expected middleware",
    ({ method, path, handler, authenticated }) => {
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

      if (authenticated) {
        expect(names[0]).toBe("requireAuth");
        expect(layer.route.stack).toHaveLength(3);
        expect(typeof layer.route.stack[1].handle).toBe("function");
      } else {
        expect(names).not.toContain("requireAuth");
      }
    },
  );

  it("keeps the existing general API limiter mounted", () => {
    const limiter = router.stack.find(
      (layer) =>
        !layer.route &&
        layer.regexp?.test("/api/directory"),
    );

    expect(limiter).toBeDefined();
  });

  it("preserves existing saved-item and RSVP routes", () => {
    const existingRoutes = [
      ["get", "/api/me/saved"],
      ["get", "/api/me/rsvps"],
      ["post", "/api/saved"],
      ["delete", "/api/saved/:id"],
      ["post", "/api/rsvp/:slug"],
      ["delete", "/api/rsvp/:slug"],
    ];

    for (const [method, path] of existingRoutes) {
      expect(
        router.stack.some(
          (layer) =>
            layer.route?.path === path &&
            layer.route.methods[method],
        ),
      ).toBe(true);
    }
  });
});