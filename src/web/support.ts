/**
 * "Support this project" modal for DeclaRenta.
 *
 * Opens as a native <dialog> from the footer button, only when the visitor
 * clicks it. The text comes from the i18n system; the links are fixed here.
 * The affiliate links sit after the disclosure paragraph (LSSI-CE art. 20).
 * Focus goes to the heading, so the dialog opens at the top with the
 * disclosure in view, even when it scrolls on a short screen.
 */

import { t, type TranslationKey } from "../i18n/index.js";
import { esc } from "./esc.js";

interface SupportLink {
  name: string;
  url: string;
  key: TranslationKey;
}

interface SupportGroup {
  title: TranslationKey;
  links: SupportLink[];
}

/** Affiliate links, grouped by what the visitor would use them for. */
const AFFILIATE_GROUPS: SupportGroup[] = [
  {
    title: "support.group_crypto_tax",
    links: [
      { name: "CoinTracking", url: "https://cointracking.info?ref=G962413", key: "support.cointracking" },
      { name: "Koinly", url: "https://koinly.io/?via=FFF185D5", key: "support.koinly" },
    ],
  },
  {
    title: "support.group_wallets",
    links: [
      { name: "BitBox", url: "https://bitbox.swiss/?ref=zqjjajhn", key: "support.bitbox" },
      { name: "Ledger", url: "https://shop.ledger.com/?r=338845272f7e", key: "support.ledger" },
    ],
  },
  {
    title: "support.group_hosting",
    links: [
      {
        name: "Hostinger VPS",
        url: "https://www.hostinger.com/vps-hosting?REFERRALCODE=ZETQINFOOMAB",
        key: "support.hostinger",
      },
      { name: "Railway", url: "https://railway.com?referralCode=QfZlHJ", key: "support.railway" },
    ],
  },
];

const CASHPILOT_URL = "https://github.com/GeiserX/CashPilot";
const HUB_URL = "https://geiserx.github.io/referrals/";
const SPONSORS: { name: string; url: string }[] = [
  { name: "GitHub Sponsors", url: "https://github.com/sponsors/geiserx" },
  { name: "Patreon", url: "https://www.patreon.com/geiser" },
  { name: "Buy Me a Coffee", url: "https://www.buymeacoffee.com/geiser" },
];

const AFFILIATE_REL = "sponsored noopener noreferrer";
const PLAIN_REL = "noopener noreferrer";

function link(name: string, url: string, rel: string): string {
  return `<a href="${esc(url)}" target="_blank" rel="${rel}">${esc(name)}</a>`;
}

/** The dialog body. Exported for tests. */
export function renderSupportHtml(): string {
  const groups = AFFILIATE_GROUPS.map(
    (g) => `
      <h4>${esc(t(g.title))}</h4>
      <ul>
        ${g.links.map((l) => `<li>${link(l.name, l.url, AFFILIATE_REL)}: ${esc(t(l.key))}</li>`).join("")}
      </ul>`,
  ).join("");
  const sponsors = SPONSORS.map((s) => link(s.name, s.url, PLAIN_REL)).join(" · ");

  return `
    <div class="disclaimer-content support-content">
      <h3 id="support-title" tabindex="-1" autofocus>${esc(t("support.title"))}</h3>
      <p>${esc(t("support.intro"))}</p>
      <p class="support-disclosure"><strong>${esc(t("support.disclosure_label"))}</strong> ${esc(t("support.disclosure"))}</p>
      ${groups}
      <h4>CashPilot</h4>
      <p>${link("CashPilot", CASHPILOT_URL, PLAIN_REL)}: ${esc(t("support.cashpilot"))}</p>
      <p>${esc(t("support.hub"))} ${link("geiserx.github.io/referrals", HUB_URL, PLAIN_REL)}</p>
      <h4>${esc(t("support.direct"))}</h4>
      <p>${sponsors}</p>
      <button type="button" class="disclaimer-accept support-close">${esc(t("support.close"))}</button>
    </div>
  `;
}

let dialog: HTMLDialogElement | null = null;

export function openSupport(): void {
  if (!dialog) {
    dialog = document.createElement("dialog");
    dialog.className = "disclaimer-dialog support-dialog";
    dialog.setAttribute("aria-labelledby", "support-title");
    dialog.addEventListener("click", (e) => {
      if (e.target === dialog) dialog!.close();
    });
    document.body.appendChild(dialog);
  }
  // Rendered on every open, so a language switch since the last open shows.
  dialog.innerHTML = renderSupportHtml();
  dialog.querySelector(".support-close")!.addEventListener("click", () => dialog!.close());
  dialog.showModal();
}
