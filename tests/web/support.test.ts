// @vitest-environment jsdom
/**
 * The footer "Apoya este proyecto" dialog: one short referral note comes
 * before every link, every referral link is marked rel="sponsored", and the
 * text follows the active language.
 */

import { describe, it, expect, afterEach } from "vitest";
import { setLocale } from "../../src/i18n/index.js";
import { renderSupportHtml, openSupport } from "../../src/web/support.js";

function parse(html: string): HTMLElement {
  const div = document.createElement("div");
  div.innerHTML = html;
  return div;
}

const REFERRAL_HOSTS = ["cointracking.info", "koinly.io", "www.hostinger.com", "railway.com"];

describe("support dialog", () => {
  afterEach(async () => {
    await setLocale("es");
    document.body.innerHTML = "";
  });

  it("opens with the short Spanish referral note before every link", () => {
    const root = parse(renderSupportHtml());
    const html = root.innerHTML;
    const disclosure = html.indexOf("Algunos enlaces de abajo son enlaces de referido");
    expect(disclosure).toBeGreaterThan(-1);
    expect(html.indexOf("<a ")).toBeGreaterThan(disclosure);
    expect(html).not.toContain("Nota.");
    const links = [...root.querySelectorAll("a")];
    const referral = links.filter((a) => REFERRAL_HOSTS.includes(new URL(a.href).host));
    expect(referral.map((a) => new URL(a.href).host).sort()).toEqual([...REFERRAL_HOSTS].sort());
    for (const a of referral) {
      expect(a.rel).toContain("sponsored");
      expect(a.target).toBe("_blank");
      expect(html.indexOf(a.outerHTML)).toBeGreaterThan(disclosure);
    }
  });

  it("names the discount codes, CashPilot, the referrals hub and the direct sponsors", () => {
    const root = parse(renderSupportHtml());
    const text = root.textContent;
    expect(text).toContain("G962413");
    expect(text).toContain("ZETQINFOOMAB");
    const hrefs = [...root.querySelectorAll("a")].map((a) => a.href);
    expect(hrefs).toContain("https://github.com/GeiserX/CashPilot");
    expect(hrefs).toContain("https://geiserx.github.io/referrals/");
    expect(hrefs).toContain("https://github.com/sponsors/geiserx");
    expect(hrefs.some((h) => h.includes("patreon"))).toBe(false);
    expect(hrefs).toContain("https://www.buymeacoffee.com/geiser");
    // Links that are not referral links carry no sponsored mark.
    const cashpilot = [...root.querySelectorAll("a")].find((a) => a.href.includes("CashPilot"))!;
    expect(cashpilot.rel).not.toContain("sponsored");
  });

  it("puts the opening focus on the heading, so the disclosure is in view", () => {
    const root = parse(renderSupportHtml());
    const heading = root.querySelector("#support-title")!;
    expect(heading.hasAttribute("autofocus")).toBe(true);
    expect(heading.getAttribute("tabindex")).toBe("-1");
    expect(root.querySelectorAll("[autofocus]")).toHaveLength(1);
  });

  it("follows the active language", async () => {
    await setLocale("en");
    const text = parse(renderSupportHtml()).textContent;
    expect(text).toContain("Some links below are referral links");
    expect(text).not.toContain("Algunos enlaces");
  });

  it("opens as a modal dialog and closes from its button", () => {
    // jsdom has no working showModal/close; give them the minimal behaviour.
    Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
      configurable: true,
      value(this: HTMLDialogElement) {
        this.open = true;
      },
    });
    Object.defineProperty(HTMLDialogElement.prototype, "close", {
      configurable: true,
      value(this: HTMLDialogElement) {
        this.open = false;
      },
    });
    openSupport();
    const dialog = document.querySelector<HTMLDialogElement>("dialog.support-dialog")!;
    expect(dialog.open).toBe(true);
    expect(dialog.getAttribute("aria-labelledby")).toBe("support-title");
    dialog.querySelector<HTMLButtonElement>(".support-close")!.click();
    expect(dialog.open).toBe(false);
  });
});
