import { describe, it, expect } from "vitest";
import routes from "../src/routes/index.js";

describe("Avatar route registration and access boundaries", () => {
  it("registers the authenticated own-avatar route before the dashboard guard", () => {
    const ownAvatarIndex = routes.stack.findIndex(
      (layer) =>
        layer.route?.path === "/dashboard/avatar/me" &&
        layer.route.methods.get,
    );

    const dashboardAuthIndex = routes.stack.findIndex(
      (layer) =>
        !layer.route &&
        layer.name === "requireAuth" &&
        layer.regexp?.test("/dashboard"),
    );

    expect(ownAvatarIndex).toBeGreaterThanOrEqual(0);
    expect(dashboardAuthIndex).toBeGreaterThan(ownAvatarIndex);

    const ownAvatarRoute = routes.stack[ownAvatarIndex];

    expect(ownAvatarRoute.route.stack).toHaveLength(2);
    expect(ownAvatarRoute.route.stack[0].name).toBe("requireAuth");
  });

  it("registers public member-avatar serving before the dashboard guard", () => {
    const publicAvatarIndex = routes.stack.findIndex(
      (layer) =>
        layer.route?.path === "/dashboard/avatar/:userId" &&
        layer.route.methods.get,
    );

    const dashboardAuthIndex = routes.stack.findIndex(
      (layer) =>
        !layer.route &&
        layer.name === "requireAuth" &&
        layer.regexp?.test("/dashboard"),
    );

    expect(publicAvatarIndex).toBeGreaterThanOrEqual(0);
    expect(dashboardAuthIndex).toBeGreaterThan(publicAvatarIndex);

    const publicAvatarRoute = routes.stack[publicAvatarIndex];

    expect(publicAvatarRoute.route.stack).toHaveLength(1);
    expect(publicAvatarRoute.route.stack[0].name).toBe("serveAvatar");
  });

  it("registers the own-avatar route before the parameterized avatar route", () => {
    const ownAvatarIndex = routes.stack.findIndex(
      (layer) => layer.route?.path === "/dashboard/avatar/me",
    );

    const publicAvatarIndex = routes.stack.findIndex(
      (layer) => layer.route?.path === "/dashboard/avatar/:userId",
    );

    expect(ownAvatarIndex).toBeGreaterThanOrEqual(0);
    expect(publicAvatarIndex).toBeGreaterThan(ownAvatarIndex);
  });

  it("registers the dashboard authentication and approval guards exactly once", () => {
    const dashboardGuards = routes.stack.filter(
      (layer) =>
        !layer.route &&
        layer.regexp?.test("/dashboard") &&
        ["requireAuth", "requireApproved"].includes(layer.name),
    );

    expect(dashboardGuards.map((layer) => layer.name)).toEqual([
      "requireAuth",
      "requireApproved",
    ]);
  });
});
