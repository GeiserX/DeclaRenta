// @vitest-environment jsdom
/**
 * The footer "Apoya este proyecto" dialog: the disclosure comes before the
 * first affiliate link, every affiliate link is marked rel="sponsored", and
 * the text follows the active language.
 */

import { describe, it, expect, afterEach } from "vitest";
import { setLocale } from "../../src/i18n/index.js";
import { renderSupportHtml, openSupport } from "../../src/web/support.js";

function parse(html: string): HTMLElement {
  const div = document.createElement("div");
  div.innerHTML = html;
  return div;
}

const AFFILIATE_HOSTS = ["cointracking.info", "koinly.io", "bitbox.swiss", "shop.ledger.com", "www.hostinger.com", "railway.com"];

describe("support dialog", () => {
  afterEach(async () => {
    await setLocale("es");
    document.body.innerHTML = "";
  });

  it("opens with the Spanish «Nota» disclosure before every affiliate link", () => {
    const root = parse(renderSupportHtml());
    const html = root.innerHTML;
    const disclosure = html.indexOf("Nota.");
    expect(disclosure).toBeGreaterThan(-1);
    const links = [...root.querySelectorAll("a")];
    const affiliate = links.filter((a) => AFFILIATE_HOSTS.includes(new URL(a.href).host));
    expect(affiliate.map((a) => new URL(a.href).host).sort()).toEqual([...AFFILIATE_HOSTS].sort());
    for (const a of affiliate) {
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
    expect(hrefs).toContain("https://www.patreon.com/geiser");
    expect(hrefs).toContain("https://www.buymeacoffee.com/geiser");
    // Non-affiliate links carry no sponsored mark.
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
    expect(text).toContain("Disclosure.");
    expect(text).not.toContain("Nota.");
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
