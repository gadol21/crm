import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const CLIENT_DIR = path.resolve(process.cwd(), "src/client");
const html = fs.readFileSync(path.join(CLIENT_DIR, "index.html"), "utf8");
const css = fs.readFileSync(path.join(CLIENT_DIR, "style.css"), "utf8");
const mainTs = fs.readFileSync(path.join(CLIENT_DIR, "main.ts"), "utf8");
const settingsTs = fs.readFileSync(path.join(CLIENT_DIR, "settings.ts"), "utf8");
const importTs = fs.readFileSync(path.join(CLIENT_DIR, "import.ts"), "utf8");

describe("client UI accessibility and modern web standards", () => {
  it("declares color-scheme and light/dark theme metadata in HTML and CSS", () => {
    expect(html).toContain('<meta name="color-scheme" content="light dark">');
    expect(html).toContain("viewport-fit=cover");
    expect(css).toContain("color-scheme: light dark;");
    expect(css).toContain("light-dark(");
  });

  it("names every <dialog> with aria-labelledby and uses declarative close commands", () => {
    const dialogs = Array.from(html.matchAll(/<dialog\b[^>]*>/g), (m) => m[0]);
    expect(dialogs.length).toBeGreaterThanOrEqual(4);
    for (const tag of dialogs) {
      expect(tag, `Missing aria-labelledby on ${tag}`).toContain("aria-labelledby=");
      expect(tag, `Missing closedby on ${tag}`).toContain("closedby=");
    }
    expect(html).toContain('commandfor="editDlg" command="close"');
    expect(html).toContain('commandfor="importDlg" command="close"');
    expect(html).toContain('commandfor="settingsDlg" command="close"');
    expect(settingsTs).not.toContain('addEventListener("click", () => dlg.close())');
    expect(importTs).not.toContain('addEventListener("click", () => dlg.close())');
  });

  it("uses Top Layer popover toast and non-blocking confirm dialog", () => {
    expect(html).toContain('id="toast" popover="manual"');
    expect(html).toContain('popovertarget="toast" popovertargetaction="hide"');
    expect(html).toContain('id="confirmDlg"');
    expect(mainTs).not.toContain("confirm(");
    expect(settingsTs).not.toContain("confirm(");
  });

  it("uses semantic search landmark, accessible settings tabs, and product fieldset", () => {
    expect(html).toContain('<search class="toolbar"');
    expect(html).toContain('role="tablist"');
    expect(html).toContain('focusgroup="tablist nomemory"');
    expect(html).toContain('role="tabpanel"');
    expect(html).toContain('hidden="until-found"');
    expect(html).toContain('<fieldset class="wide product-picker-box">');
    expect(html).toContain("<legend");
  });

  it("uses CSS :has() for product chips, IME-safe Enter handling, and modern CSS a11y rules", () => {
    expect(css).toContain(".prod-chip:has(input:checked)");
    expect(mainTs).not.toContain('classList.toggle("checked"');
    expect(mainTs).toContain("e.isComposing || e.keyCode === 229");
    expect(css).toContain("overscroll-behavior: contain");
    expect(css).toContain(":focus-visible");
    expect(css).toContain(":user-invalid");
    expect(css).toContain("field-sizing: content");
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
    expect(css).toContain("@media (forced-colors: active)");
    expect(css).toContain("@media (pointer: coarse)");
  });
});
