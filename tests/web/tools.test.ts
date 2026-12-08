// @vitest-environment jsdom
/**
 * The "Herramientas útiles" dialog: the crypto tax tools come first, every
 * referral link is marked rel="sponsored", the affiliate note and the direct
 * support line are small footnotes after every tool, and the text follows the
 * active language. The Modelo 721 hint opens the same dialog.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { setLocale } from "../../src/i18n/index.js";
import { renderToolsHtml, openTools } from "../../src/web/tools.js";
import { renderSection721 } from "../../src/web/section-721.js";
import type { Statement } from "../../src/types/broker.js";
import type { EcbRateMap } from "../../src/types/ecb.js";

function parse(html: string): HTMLElement {
  const div = document.createElement("div");
  div.innerHTML = html;
  return div;
}

const REFERRAL_HOSTS = ["cointracking.info", "coinledger.io", "koinly.io", "www.hostinger.com"];
const CRYPTO_TAX_HOSTS = ["cointracking.info", "coinledger.io", "koinly.io"];

function stubDialog(): void {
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
}

describe("useful tools dialog", () => {
  afterEach(async () => {
    await setLocale("es");
    document.body.innerHTML = "";
  });

  it("lists the crypto tax tools first and marks every referral link sponsored", () => {
    const root = parse(renderToolsHtml());
    const links = [...root.querySelectorAll("a")];
    const hosts = links.map((a) => new URL(a.href).host);
    expect(hosts.slice(0, CRYPTO_TAX_HOSTS.length)).toEqual(CRYPTO_TAX_HOSTS);
    const referral = links.filter((a) => REFERRAL_HOSTS.includes(new URL(a.href).host));
    expect(referral.map((a) => new URL(a.href).host).sort()).toEqual([...REFERRAL_HOSTS].sort());
    for (const a of referral) {
      expect(a.rel).toContain("sponsored");
      expect(a.target).toBe("_blank");
    }
    // Links that are not referral links carry no sponsored mark.
    for (const a of links.filter((l) => !REFERRAL_HOSTS.includes(new URL(l.href).host))) {
      expect(a.rel).not.toContain("sponsored");
    }
  });

  it("puts the affiliate note and the direct support line after every tool, as small footnotes", () => {
    const root = parse(renderToolsHtml());
    const html = root.innerHTML;
    const note = root.querySelector(".tools-footnotes .tools-note")!;
    expect(note.textContent).toContain("Algunos enlaces pueden ser de afiliado");
    for (const host of REFERRAL_HOSTS) {
      const a = [...root.querySelectorAll("a")].find((l) => new URL(l.href).host === host)!;
      expect(html.indexOf(a.outerHTML)).toBeLessThan(html.indexOf(note.outerHTML));
    }
    const direct = root.querySelector(".tools-footnotes .tools-direct")!;
    expect([...direct.querySelectorAll("a")].map((a) => a.href)).toEqual([
      "https://github.com/sponsors/geiserx",
      "https://www.buymeacoffee.com/geiser",
    ]);
  });

  it("names the discount codes, CashPilot and the referrals hub, and links nothing else", () => {
    const root = parse(renderToolsHtml());
    const text = root.textContent;
    expect(text).toContain("G962413");
    expect(text).toContain("CRYPTOTAX10");
    expect(text).toContain("ZETQINFOOMAB");
    expect(text).toContain("otro proyecto del mismo autor");
    const hrefs = [...root.querySelectorAll("a")].map((a) => a.href);
    expect(hrefs).toContain("https://github.com/GeiserX/CashPilot");
    expect(hrefs).toContain("https://geiserx.github.io/referrals/");
    const allowed = [
      ...REFERRAL_HOSTS,
      "github.com",
      "geiserx.github.io",
      "www.buymeacoffee.com",
    ];
    expect(hrefs.filter((h) => !allowed.includes(new URL(h).host))).toEqual([]);
  });

  it("puts the opening focus on the heading", () => {
    const root = parse(renderToolsHtml());
    const heading = root.querySelector("#tools-title")!;
    expect(heading.hasAttribute("autofocus")).toBe(true);
    expect(heading.getAttribute("tabindex")).toBe("-1");
    expect(root.querySelectorAll("[autofocus]")).toHaveLength(1);
  });

  it("follows the active language", async () => {
    await setLocale("en");
    const text = parse(renderToolsHtml()).textContent;
    expect(text).toContain("Useful tools");
    expect(text).toContain("Some links may be affiliate links");
    expect(text).not.toContain("Herramientas útiles");
    await setLocale("eu");
    expect(parse(renderToolsHtml()).textContent).toContain("Tresna erabilgarriak");
  });

  it("opens as a modal dialog and closes from its button", () => {
    stubDialog();
    openTools();
    const dialog = document.querySelector<HTMLDialogElement>("dialog.tools-dialog")!;
    expect(dialog.open).toBe(true);
    expect(dialog.getAttribute("aria-labelledby")).toBe("tools-title");
    dialog.querySelector<HTMLButtonElement>(".tools-close")!.click();
    expect(dialog.open).toBe(false);
  });
});

describe("Modelo 721 tools hint", () => {
  beforeEach(() => {
    const profile = JSON.stringify({ year: 2025 });
    vi.stubGlobal("localStorage", { getItem: (key: string) => (key === "declarenta_profile" ? profile : null) });
    document.body.innerHTML = `<div id="m721-content"></div>`;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = "";
  });

  it("shows a quiet hint under the crypto positions that opens the dialog", () => {
    stubDialog();
    const statement: Statement = {
      accountId: "",
      fromDate: "20250101",
      toDate: "20251231",
      period: "",
      trades: [],
      cashTransactions: [],
      corporateActions: [],
      openPositions: [
        {
          accountId: "",
          symbol: "ADA",
          description: "Cardano",
          isin: "",
          currency: "USD",
          assetCategory: "CRYPTO",
          quantity: "1000",
          costBasisMoney: "800",
          costBasisPrice: "0.8",
          markPrice: "1",
          positionValue: "1000",
          fifoPnlUnrealized: "200",
          fxRateToBase: "1",
        },
      ],
      securitiesInfo: [],
    };
    const rateMap: EcbRateMap = new Map([["2025-12-31", new Map([["USD", "0.9"]])]]);
    renderSection721(statement, rateMap);
    const hint = document.querySelector("#m721-content .tools-hint")!;
    expect(hint).not.toBeNull();
    expect(hint.querySelector("a")).toBeNull();
    hint.querySelector<HTMLButtonElement>("[data-open-tools]")!.click();
    const dialog = document.querySelector<HTMLDialogElement>("dialog.tools-dialog")!;
    expect(dialog.open).toBe(true);
  });
});
