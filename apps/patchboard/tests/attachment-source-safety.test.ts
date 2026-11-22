import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (rel: string): string => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");

/** U-ATT-43: imported names and text reach the page only through textContent and text nodes. */
describe("U-ATT-43 attachment source safety", () => {
  const files = [
    "src/ui/attachments.ts",
    "src/ui/card-row.ts",
    "src/ui/app-view.ts",
    "src/model/attachments.ts",
    "src/session/session-controller.ts",
    "src/transfer/qr/qr-view.ts",
  ];
  for (const f of files) {
    it(`${f} never writes HTML strings`, () => {
      const text = read(f);
      expect(text).not.toMatch(/\.innerHTML\s*=|\.outerHTML\s*=|insertAdjacentHTML|document\.write\(/);
      expect(text).not.toMatch(/window\.open\(|location\.href\s*=/);
    });
  }

  it("the CSP is unchanged: images from self and data: only, no blob: anywhere", () => {
    const html = read("index.html");
    expect(html).toContain("img-src 'self' data:");
    expect(html).not.toContain("blob:");
    expect(html).not.toMatch(/unsafe-inline|unsafe-eval/);
  });

  it("no attachment preview: no <img> or object URL rendering in the app UI", () => {
    const ui = read("src/ui/attachments.ts") + read("src/ui/card-row.ts") + read("src/ui/app-view.ts");
    expect(ui).not.toMatch(/h\("img"|createElement\("img"\)|createObjectURL/);
  });

  it("app code never imports the test fixtures", () => {
    for (const f of files) expect(read(f)).not.toContain("@ghostsync/attachments/testing");
  });

  it("the new copy makes no claim of encryption, virus scanning or safety (AC-ATT-013-4)", () => {
    const deny = /\b(encrypted|encryption|encrypts|virus|malware|antivirus|safe to open)\b/i;
    for (const f of ["src/ui/attachments.ts", "src/model/attachments.ts", "src/state/errors.ts"]) expect(read(f), f).not.toMatch(deny);
    // The READMEs may only deny these things. Each allowed sentence is listed here.
    const allowed = [
      "capsules are not encrypted",
      "GhostSync does not scan files for malware",
      "No encryption or sender authentication",
      "No malware scanning",
      "does not scan for malware and does not encrypt anything",
    ];
    for (const rel of ["README.md", "../../packages/attachments/README.md"]) {
      for (const sentence of read(rel).split(/(?<=[.!?])\s+/)) {
        if (deny.test(sentence)) expect(allowed.some((a) => sentence.includes(a)), rel + ": " + sentence).toBe(true);
      }
    }
  });

});
