import { describe, expect, it } from "vitest";
import router from "../src/routes/publicEjsRoutes.js";

function findRoute(method, path) {
  return router.stack.find(
    (layer) =>
      layer.route?.path === path &&
      layer.route.methods[method],
  );
}

describe("Public event document routes", () => {
  it("registers the supporting-document download route", () => {
    expect(
      findRoute("get", "/events/:slug/documents/:documentId/download"),
    ).toBeDefined();
  });

  it("requires authentication and approved active membership before downloading", () => {
    const layer = findRoute(
      "get",
      "/events/:slug/documents/:documentId/download",
    );

    expect(layer).toBeDefined();

    const names = layer.route.stack.map(
      (middleware) => middleware.name,
    );

    expect(names).toEqual([
      "requireAuth",
      "requireApproved",
      "downloadPublishedEventSupportingDocument",
    ]);
  });

  it("keeps the public event detail route accessible without authentication middleware", () => {
    const layer = findRoute("get", "/events/:slug");

    expect(layer).toBeDefined();

    const names = layer.route.stack.map(
      (middleware) => middleware.name,
    );

    expect(names).toEqual(["showEventDetail"]);
  });

  it("registers the specific download route before the general event detail route", () => {
    const paths = router.stack
      .filter((layer) => layer.route)
      .map((layer) => layer.route.path);

    const downloadIndex = paths.indexOf(
      "/events/:slug/documents/:documentId/download",
    );

    const detailIndex = paths.indexOf("/events/:slug");

    expect(downloadIndex).toBeGreaterThanOrEqual(0);
    expect(detailIndex).toBeGreaterThan(downloadIndex);
  });
});
