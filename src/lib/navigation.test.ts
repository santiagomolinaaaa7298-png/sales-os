import { describe, expect, it } from "vitest";
import { MODULES, visibleModules } from "./navigation";
import { isPublicPath, safeNext } from "./auth/paths";

describe("navigation", () => {
  it("has unique slugs and all 19 requested modules", () => {
    expect(new Set(MODULES.map((m) => m.slug)).size).toBe(MODULES.length);
    expect(MODULES.length).toBe(19);
  });
  it("filters modules by permission", () => {
    const closer = visibleModules(new Set(["contacts.read_own", "call_outcomes.report", "commissions.read_own", "members.read"]));
    const slugs = closer.map((m) => m.slug);
    expect(slugs).toContain("appointments");
    expect(slugs).not.toContain("marketing-analytics");
    expect(slugs).not.toContain("revenue");
  });
});

describe("auth paths", () => {
  it("blocks open redirects", () => {
    expect(safeNext("//evil.com")).toBe("/overview");
    expect(safeNext("https://evil.com")).toBe("/overview");
    expect(safeNext("/team")).toBe("/team");
  });
  it("public paths", () => {
    expect(isPublicPath("/login")).toBe(true);
    expect(isPublicPath("/overview")).toBe(false);
  });
});
