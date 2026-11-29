import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const layoutPath = fileURLToPath(
  new URL("../src/views/layouts/public.ejs", import.meta.url),
);

const layout = readFileSync(layoutPath, "utf8");

describe("Public layout page-specific assets", () => {
  it("loads member interaction CSS only when memberDetailPage is enabled", () => {
    expect(layout).toMatch(
      /if\s*\(typeof memberDetailPage !== ["']undefined["'] && memberDetailPage\)\s*\{[\s\S]*?\/styles\/member-interactions\.css[\s\S]*?\}/,
    );
  });

  it("loads member interaction JavaScript only when memberDetailPage is enabled", () => {
    expect(layout).toMatch(
      /if\s*\(typeof memberDetailPage !== ["']undefined["'] && memberDetailPage\)\s*\{[\s\S]*?\/js\/member-interactions\.js[\s\S]*?\}/,
    );
  });

  it("keeps the shared public JavaScript available", () => {
    expect(layout).toContain('<script src="/js/public.js"></script>');
  });

  it("keeps directory and registration assets conditional", () => {
    expect(layout).toContain('typeof directoryPage !== "undefined" && directoryPage');
    expect(layout).toContain('typeof registrationPage !== "undefined" && registrationPage');
    expect(layout).toContain("/styles/directory.css");
    expect(layout).toContain("/styles/registration.css");
  });
});
