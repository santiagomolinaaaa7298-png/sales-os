import { describe, expect, it } from "vitest";
import { money, pct } from "./format";

describe("metric formatting", () => {
  it("renders null (division by zero) as an em dash", () => {
    expect(pct(null)).toBe("—");
    expect(money(null, "USD")).toBe("—");
  });
  it("formats rates and money", () => {
    expect(pct(0.6667)).toBe("66.7%");
    expect(money(10000, "USD")).toBe("$10,000");
  });
});
