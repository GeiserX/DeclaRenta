(function () {
  "use strict";

  var TOOLS = {
    cointracking: {
      id: "cointracking",
      name: "CoinTracking",
      url: "https://cointracking.info?ref=G962413",
      offerPrefix: "10 % de descuento",
      offerSuffix: " en planes de pago",
      code: "G962413",
      cta: "Abrir CoinTracking",
    },
    coinledger: {
      id: "coinledger",
      name: "CoinLedger",
      url: "https://coinledger.io?fpr=yzipn7",
      offerPrefix: "10 % de descuento",
      offerSuffix: " con el código ",
      code: "CRYPTOTAX10",
      cta: "Abrir CoinLedger",
    },
    koinly: {
      id: "koinly",
      name: "Koinly",
      url: "https://koinly.io/?via=FFF185D5",
      offerPrefix: "",
      offerSuffix: "",
      code: "",
      cta: "Abrir Koinly",
    },
    hostinger: {
      id: "hostinger",
      name: "Hostinger VPS",
      url: "https://www.hostinger.com/vps-hosting?REFERRALCODE=ZETQINFOOMAB",
      offerPrefix: "hasta un 20 % de descuento",
      offerSuffix: " en el primer plan de 12+ meses para nuevos clientes",
      code: "ZETQINFOOMAB",
      cta: "Ver Hostinger VPS",
    },
  };

  var QUESTIONS = [
    {
      key: "volume",
      label: "1. ¿Cuántas operaciones cripto haces al año?",
      options: [
        { value: "low", label: "Menos de 100" },
        { value: "mid", label: "Entre 100 y 3.000" },
        { value: "high", label: "Más de 3.000, DeFi o cartera a largo plazo" },
      ],
    },
    {
      key: "report",
      label: "2. ¿Necesitas Modelo 721 o informe FIFO multi-exchange?",
      options: [
        { value: "full", label: "Sí, Modelo 721 / FIFO multi-exchange" },
        { value: "irpf", label: "Solo IRPF básico (Modelo 100)" },
      ],
    },
    {
      key: "hosting",
      label: "3. ¿Quieres alojar DeclaRenta 24/7?",
      options: [
        { value: "local", label: "No, en mi PC o navegador local" },
        { value: "vps", label: "Sí, en mi propio VPS con Docker" },
      ],
    },
  ];

  function recommend(state) {
    var picks = [];

    if (state.volume === "high") {
      picks.push({
        tool: TOOLS.cointracking,
        badge: "Recomendada",
        primary: true,
        reason:
          "Pensada para alto volumen, protocolos DeFi, seguimiento histórico de cartera y cálculo FIFO consolidado.",
      });
      if (state.report === "full") {
        picks.push({
          tool: TOOLS.koinly,
          badge: "Alternativa España",
          primary: false,
          reason:
            "Informes fiscales con formato adaptado a España y vista consolidada de exchanges para revisar el Modelo 721.",
        });
      }
    } else if (state.volume === "mid") {
      if (state.report === "full") {
        picks.push({
          tool: TOOLS.koinly,
          badge: "Recomendada",
          primary: true,
          reason:
            "Informes fiscales con formato para España, consolidación FIFO multi-exchange y saldos para el Modelo 721.",
        });
        picks.push({
          tool: TOOLS.cointracking,
          badge: "Alternativa avanzada",
          primary: false,
          reason:
            "Control detallado de lotes FIFO, múltiples exchanges y seguimiento continuo de cartera.",
        });
      } else {
        picks.push({
          tool: TOOLS.coinledger,
          badge: "Recomendada",
          primary: true,
          reason:
            "Importación guiada desde exchanges y monederos para calcular ganancias patrimoniales del IRPF.",
        });
        picks.push({
          tool: TOOLS.cointracking,
          badge: "Con cartera",
          primary: false,
          reason:
            "Útil si además de declarar el IRPF quieres llevar el seguimiento completo de tu cartera.",
        });
      }
    } else {
      if (state.report === "full") {
        picks.push({
          tool: TOOLS.koinly,
          badge: "Recomendada",
          primary: true,
          reason:
            "Formato de informe adaptado a España y resumen multi-exchange para revisar el umbral del Modelo 721.",
        });
        picks.push({
          tool: TOOLS.coinledger,
          badge: "Alternativa IRPF",
          primary: false,
          reason:
            "Flujo rápido para importar tus operaciones y obtener el resumen anual de ganancias y pérdidas.",
        });
      } else {
        picks.push({
          tool: TOOLS.coinledger,
          badge: "Recomendada",
          primary: true,
          reason:
            "Opción ágil para menos de 100 operaciones y declaración básica de ganancias patrimoniales en el Modelo 100.",
        });
        picks.push({
          tool: TOOLS.koinly,
          badge: "Formato España",
          primary: false,
          reason:
            "Genera informes fiscales de criptomonedas con estructura adaptada a España.",
        });
      }
    }

    if (state.hosting === "vps") {
      picks.push({
        tool: TOOLS.hostinger,
        badge: "Autoalojamiento",
        primary: true,
        reason:
          "VPS para ejecutar tu propia instancia de DeclaRenta 24/7 con Docker y acceso desde cualquier dispositivo.",
      });
    }

    return picks;
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (typeof text === "string") node.textContent = text;
    return node;
  }

  function renderCard(pick) {
    var card = el(
      "article",
      "dr-matcher-card" + (pick.primary ? " dr-matcher-card--primary" : "")
    );

    var top = el("div", "dr-matcher-card-top");
    top.appendChild(el("h3", "dr-matcher-card-name", pick.tool.name));
    if (pick.badge) {
      top.appendChild(el("span", "dr-matcher-badge", pick.badge));
    }
    card.appendChild(top);

    card.appendChild(el("p", "dr-matcher-card-desc", pick.reason));

    if (pick.tool.offerPrefix) {
      var offer = el("p", "dr-matcher-card-offer");
      offer.appendChild(el("strong", "", pick.tool.offerPrefix));
      offer.appendChild(document.createTextNode(pick.tool.offerSuffix));
      if (pick.tool.id === "coinledger" && pick.tool.code) {
        offer.appendChild(el("code", "", pick.tool.code));
      } else if (pick.tool.code) {
        offer.appendChild(document.createTextNode(" (código "));
        offer.appendChild(el("code", "", pick.tool.code));
        offer.appendChild(document.createTextNode(")"));
      }
      card.appendChild(offer);
    }

    var actions = el("div", "dr-matcher-card-actions");
    var link = el(
      "a",
      "md-button dr-matcher-cta" +
        (pick.primary ? " md-button--primary" : ""),
      pick.tool.cta
    );
    link.href = pick.tool.url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.setAttribute("data-ref-provider", pick.tool.id);
    link.setAttribute("data-ref-source", "tax-matcher");
    actions.appendChild(link);
    card.appendChild(actions);

    return card;
  }

  function mountMatcher(container) {
    if (!container || container.getAttribute("data-dr-initialized") === "true") {
      return;
    }
    container.setAttribute("data-dr-initialized", "true");

    var state = {
      volume: "mid",
      report: "full",
      hosting: "local",
    };

    var header = el("div", "dr-matcher-header");
    header.appendChild(
      el("p", "dr-matcher-title", "Selector rápido de herramientas")
    );
    header.appendChild(
      el(
        "p",
        "dr-matcher-subtitle",
        "Responde 3 preguntas y te mostramos qué combinación encaja con tu caso."
      )
    );
    container.appendChild(header);

    var form = el("div", "dr-matcher-questions");
    var buttonGroups = {};

    QUESTIONS.forEach(function (q) {
      var fieldset = el("fieldset", "dr-matcher-group");
      fieldset.appendChild(el("legend", "dr-matcher-legend", q.label));
      var opts = el("div", "dr-matcher-options");
      buttonGroups[q.key] = [];

      q.options.forEach(function (opt) {
        var btn = el("button", "dr-matcher-btn", opt.label);
        btn.type = "button";
        btn.setAttribute("data-value", opt.value);
        btn.setAttribute(
          "aria-pressed",
          state[q.key] === opt.value ? "true" : "false"
        );
        btn.addEventListener("click", function () {
          state[q.key] = opt.value;
          buttonGroups[q.key].forEach(function (b) {
            b.setAttribute(
              "aria-pressed",
              b.getAttribute("data-value") === opt.value ? "true" : "false"
            );
          });
          renderResults();
        });
        buttonGroups[q.key].push(btn);
        opts.appendChild(btn);
      });

      fieldset.appendChild(opts);
      form.appendChild(fieldset);
    });

    container.appendChild(form);

    var resultsWrap = el("div", "dr-matcher-results");
    var resultsHeading = el(
      "p",
      "dr-matcher-results-heading",
      "Recomendación para tu perfil"
    );
    var cardsWrap = el("div", "dr-matcher-cards");
    var localNote = el("p", "dr-matcher-note");
    resultsWrap.appendChild(resultsHeading);
    resultsWrap.appendChild(cardsWrap);
    resultsWrap.appendChild(localNote);
    container.appendChild(resultsWrap);

    function renderResults() {
      cardsWrap.textContent = "";
      var picks = recommend(state);
      picks.forEach(function (pick) {
        cardsWrap.appendChild(renderCard(pick));
      });
      if (state.hosting === "local") {
        localNote.textContent =
          "Para uso en local no necesitas VPS: DeclaRenta funciona en tu navegador o con Docker en tu equipo.";
        localNote.style.display = "";
      } else {
        localNote.textContent = "";
        localNote.style.display = "none";
      }
    }

    renderResults();
  }

  function scan() {
    var node = document.getElementById("dr-tax-matcher");
    if (node) {
      mountMatcher(node);
    }
  }

  if (typeof document$ !== "undefined" && document$ && document$.subscribe) {
    document$.subscribe(scan);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", scan);
  } else {
    scan();
  }

  if (typeof MutationObserver !== "undefined" && document.documentElement) {
    var observer = new MutationObserver(function (mutations) {
      var hasExternalMutation = mutations.some(function (m) {
        var target = m.target;
        return !(
          target &&
          typeof target.closest === "function" &&
          target.closest('#dr-tax-matcher[data-dr-initialized="true"]')
        );
      });
      if (hasExternalMutation) {
        scan();
      }
    });
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
    });
  }
})();
