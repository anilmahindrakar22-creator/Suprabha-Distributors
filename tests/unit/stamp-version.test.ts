import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { releaseVersion, stampHtml } from "../../scripts/stamp-version.mjs";

describe("stamp-version", () => {
  it("uses the override when given", () => {
    expect(releaseVersion({ now: new Date(), sha: "abc1234", override: " 2026.12.20-2 " })).toBe("2026.12.20-2");
  });

  it("uses India date (IST rollover)", () => {
    expect(
      releaseVersion({ now: new Date("2026-12-10T20:00:00Z"), sha: "abc1234", override: "" }),
    ).toBe("2026.12.11+abc1234");
  });

  it("falls back to unknown when sha is empty", () => {
    expect(releaseVersion({ now: new Date("2026-12-10T05:00:00Z"), sha: "", override: undefined })).toBe(
      "2026.12.10+unknown",
    );
  });

  it("stamps the meta tag and escapes quotes", () => {
    const out = stampHtml('<head><meta name="stockflow-version" content=""></head>', 'a"b');
    expect(out).toContain('content="a&quot;b"');
  });

  it("throws when the meta tag is missing", () => {
    expect(() => stampHtml("<head></head>", "1")).toThrow();
  });

  it("public/stockflow.html has one meta tag and the span", () => {
    const html = readFileSync(path.resolve(__dirname, "../../public/stockflow.html"), "utf8");
    expect(html.match(/meta name="stockflow-version"/g)?.length).toBe(1);
    expect(html).toContain('id="appVersion"');
  });
});
