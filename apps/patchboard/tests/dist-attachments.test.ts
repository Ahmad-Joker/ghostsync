import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const DIST = new URL("../dist/", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));

/** DIST-ATT-01 (run after `build`): attachments ship inside the precached bundle, with the CSP unchanged. */
describe("DIST-ATT-01 dist with attachments", () => {
  const all = walk(DIST);
  const js = all.filter((f) => f.endsWith(".js")).map((f) => readFileSync(f, "utf8")).join("\n");
  const html = readFileSync(join(DIST, "index.html"), "utf8");

  it("the attachment UI is in the bundle", () => {
    expect(js).toContain("Attachments stay on this device until you export a .gscap file.");
    expect(js).toContain("This update contains attachments, so it must be shared as a .gscap file.");
  });

  it("keeps the CSP strict: no blob:, no unsafe directives", () => {
    const csp = /content="([^"]*default-src[^"]*)"/.exec(html)?.[1] ?? "";
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("img-src 'self' data:");
    expect(csp).not.toContain("blob:");
    expect(csp).not.toMatch(/unsafe-/);
  });

  it("every emitted script and stylesheet is precached", () => {
    const manifest = JSON.parse(readFileSync(join(DIST, "precache-manifest.json"), "utf8")) as { entries: Array<{ url: string }> };
    const urls = new Set(manifest.entries.map((e) => e.url));
    for (const f of all.filter((x) => /[\\/]assets[\\/].+\.(js|css)$/.test(x))) expect(urls.has(`assets/${f.split(/[/\\]/).pop()}`), f).toBe(true);
  });

  it("ships no test fixtures and no remote URLs in scripts", () => {
    expect(js).not.toContain("Plain notes from the field.");
    expect(js).not.toContain("attach-test-hook");
    const urls = [...js.matchAll(/https?:\/\/[^\s"'`)]+/g)].map((m) => m[0]).filter((u) => !u.startsWith("http://www.w3.org/"));
    // The only URL text in scripts is an issue link inside a Yjs error message (bundled before this feature); nothing is fetched.
    expect(urls.filter((u) => u !== "https://github.com/yjs/yjs/issues/438")).toEqual([]);
  });
});
