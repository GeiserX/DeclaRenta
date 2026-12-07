/**
 * "Herramientas útiles" dialog for DeclaRenta.
 *
 * Opens as a native <dialog> from the quiet footer link, or from the hint
 * under the Modelo 721 section, only when the visitor clicks. The text comes
 * from the i18n system; the links are fixed here. Crypto tax tools come
 * first, because they help with the same declarations DeclaRenta prepares.
 * Referral links carry rel="sponsored", and a small muted note at the bottom
 * of the dialog says some links may be affiliate links. Direct support
 * (GitHub Sponsors, Buy Me a Coffee) is one small line under that note.
 * Focus goes to the heading, so the dialog opens at the top even when it
 * scrolls on a short screen.
 */

import { t, type TranslationKey } from "../i18n/index.js";
import { esc } from "./esc.js";

interface ToolLink {
  name: string;
  url: string;
  key: TranslationKey;
}

interface ToolGroup {
  title: TranslationKey;
  links: ToolLink[];
}

/** Referral links, grouped by what the visitor would use them for. */
const TOOL_GROUPS: ToolGroup[] = [
  {
    title: "tools.group_crypto_tax",
    links: [
      { name: "CoinTracking", url: "https://cointracking.info?ref=G962413", key: "tools.cointracking" },
      { name: "CoinLedger", url: "https://coinledger.io?fpr=yzipn7", key: "tools.coinledger" },
      { name: "Koinly", url: "https://koinly.io/?via=FFF185D5", key: "tools.koinly" },
    ],
  },
  {
    title: "tools.group_hosting",
    links: [
      {
        name: "Hostinger VPS",
        url: "https://www.hostinger.com/vps-hosting?REFERRALCODE=ZETQINFOOMAB",
        key: "tools.hostinger",
      },
    ],
  },
];

const CASHPILOT_URL = "https://github.com/GeiserX/CashPilot";
const HUB_URL = "https://geiserx.github.io/referrals/";
const SPONSORS: { name: string; url: string }[] = [
  { name: "GitHub Sponsors", url: "https://github.com/sponsors/geiserx" },
  { name: "Buy Me a Coffee", url: "https://www.buymeacoffee.com/geiser" },
];

const REFERRAL_REL = "sponsored noopener noreferrer";
const PLAIN_REL = "noopener noreferrer";

function link(name: string, url: string, rel: string): string {
  return `<a href="${esc(url)}" target="_blank" rel="${rel}">${esc(name)}</a>`;
}

/** The dialog body. Exported for tests. */
export function renderToolsHtml(): string {
  const groups = TOOL_GROUPS.map(
    (g) => `
      <h4>${esc(t(g.title))}</h4>
      <ul>
        ${g.links.map((l) => `<li>${link(l.name, l.url, REFERRAL_REL)}: ${esc(t(l.key))}</li>`).join("")}
      </ul>`,
  ).join("");
  const sponsors = SPONSORS.map((s) => link(s.name, s.url, PLAIN_REL)).join(" · ");

  return `
    <div class="disclaimer-content tools-content">
      <h3 id="tools-title" tabindex="-1" autofocus>${esc(t("tools.title"))}</h3>
      <p>${esc(t("tools.intro"))}</p>
      ${groups}
      <p>${link("CashPilot", CASHPILOT_URL, PLAIN_REL)}: ${esc(t("tools.cashpilot"))}</p>
      <p>${esc(t("tools.hub"))} ${link("geiserx.github.io/referrals", HUB_URL, PLAIN_REL)}</p>
      <div class="tools-footnotes">
        <p class="tools-note">${esc(t("tools.note"))}</p>
        <p class="tools-direct">${esc(t("tools.direct"))} ${sponsors}</p>
      </div>
      <button type="button" class="disclaimer-accept tools-close">${esc(t("tools.close"))}</button>
    </div>
  `;
}

let dialog: HTMLDialogElement | null = null;

export function openTools(): void {
  if (!dialog) {
    dialog = document.createElement("dialog");
    dialog.className = "disclaimer-dialog tools-dialog";
    dialog.setAttribute("aria-labelledby", "tools-title");
    dialog.addEventListener("click", (e) => {
      if (e.target === dialog) dialog!.close();
    });
  }
  // A test or a full re-render may have emptied the body; put it back.
  if (!dialog.isConnected) document.body.appendChild(dialog);
  // Rendered on every open, so a language switch since the last open shows.
  dialog.innerHTML = renderToolsHtml();
  dialog.querySelector(".tools-close")!.addEventListener("click", () => dialog!.close());
  dialog.showModal();
}

/**
 * A quiet one-line hint that opens the dialog, for a section where the crypto
 * tax tools help (Modelo 721). Wire its button with `bindToolsHint`.
 */
export function renderToolsHint(): string {
  return `<p class="tools-hint">${esc(t("tools.hint_crypto"))} <button type="button" class="tools-link" data-open-tools aria-haspopup="dialog">${esc(t("footer.tools"))}</button></p>`;
}

export function bindToolsHint(container: HTMLElement): void {
  container.querySelector("[data-open-tools]")?.addEventListener("click", () => openTools());
}
