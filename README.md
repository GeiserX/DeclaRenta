<p align="center">
  <img src="docs/images/banner.svg" alt="DeclaRenta" width="100%"/>
</p>

<p align="center">
  <a href="https://github.com/GeiserX/DeclaRenta/releases"><img src="https://img.shields.io/github/v/release/GeiserX/DeclaRenta?style=flat-square" alt="Última versión"/></a>
  <a href="https://github.com/GeiserX/DeclaRenta/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/GeiserX/DeclaRenta/ci.yml?style=flat-square&label=CI" alt="CI"/></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/GeiserX/DeclaRenta?style=flat-square" alt="Licencia"/></a>
  <a href="https://hub.docker.com/r/drumsergio/declarenta"><img src="https://img.shields.io/docker/pulls/drumsergio/declarenta?style=flat-square&logo=docker" alt="Descargas en Docker Hub"/></a>
  <a href="https://github.com/GeiserX/DeclaRenta/stargazers"><img src="https://img.shields.io/github/stars/GeiserX/DeclaRenta?style=flat-square&logo=github" alt="Estrellas"/></a>
  <a href="https://owndata.club/projects/declarenta/"><img src="https://owndata.club/assets/badge/member.svg" alt="Member of OwnDataClub"/></a>
</p>

DeclaRenta es una aplicación web gratuita que lee los informes de tu broker extranjero y calcula las casillas de la renta con FIFO y los tipos de cambio oficiales del BCE. Renta Web no importa esos datos, así que sin esto hay que hacerlo a mano. Funciona en [declarenta.com](https://declarenta.com) sin registro, o en tu propio equipo con Docker.

<p align="center"><img src="docs/images/screenshots/resultados.png" alt="Resultados del Modelo 100 en DeclaRenta: las casillas 0328, 0331, 0029, 0027 y 0588 del ejercicio 2024 calculadas a partir de informes de cinco brokers" width="100%"/></p>

## Funcionalidades

- Tus ventas de IBKR, Degiro y otros 11 brokers en un solo FIFO, con el tipo del BCE del día de cada operación.
- Las casillas 0328, 0331, 1633, 1637, 0029, 0027 y 0588 del Modelo 100 con su importe, y una guía de dónde escribir cada una en Renta Web.
- El fichero del Modelo 720 listo para subir a la AEAT, validado contra la especificación del BOE, y el aviso de si superas los 50.000 EUR.
- La revisión del Modelo 721 (cripto) y la guía del D-6 a partir de los mismos ficheros.
- La regla anti-churning aplicada de forma proporcional y la deducción por doble imposición por país. La compensación de pérdidas de los cuatro años anteriores solo está en la CLI (`--prior-losses`), que muestra el resultado en la consola.
- Splits, fusiones, spin-offs y scrip dividends tratados según la LIRPF, para acciones, ETFs, opciones, futuros, forex, bonos, CFDs y cripto.
- Gráficas, comparativa con años anteriores, exportación a JSON, CSV y PDF, y una traza del motor de divisas para auditar cada cifra.
- Todo se calcula en tu navegador: sin cuenta, sin analítica y sin subir nada; la única conexión es al BCE para los tipos de cambio.

## Inicio rápido

Entra en [declarenta.com](https://declarenta.com), pulsa Comenzar y arrastra el informe de tu broker (`.xml`, `.csv`, `.json` o `.xlsx`). En tres pasos verás cada casilla del Modelo 100 con su importe. Para alojarlo tú mismo:

```bash
docker run -p 8080:80 drumsergio/declarenta:0.66.22
```

Luego abre `http://localhost:8080`. Ficheros de ejemplo, la CLI y el hosting estático están en [Primeros pasos](https://declarenta.com/docs/getting-started/).

## Documentación

La documentación completa está en **[declarenta.com/docs](https://declarenta.com/docs/)**.

- [Primeros pasos](https://declarenta.com/docs/getting-started/): la web, tu primera declaración, Docker y la CLI
- [Uso](https://declarenta.com/docs/usage/): las secciones de la web y todos los comandos
- [Brokers soportados](https://declarenta.com/docs/brokers/): el fichero que exportar de cada broker
- [Modelos fiscales y motor fiscal](https://declarenta.com/docs/modelos-fiscales/): las reglas que aplica el motor
- [Casillas del Modelo 100](https://declarenta.com/docs/casillas/): cada casilla con su fórmula y su base legal
- [Modelo 720, 721 y D-6](https://declarenta.com/docs/modelos-informativos/): umbrales, ficheros y guías
- [Traza del motor de divisas](https://declarenta.com/docs/traza-fx/): el modo diagnóstico para las casillas 1633 y 1637
- [Preguntas frecuentes](https://declarenta.com/docs/faq/) y [Solución de problemas](https://declarenta.com/docs/troubleshooting/)
- [Privacidad](https://declarenta.com/docs/privacidad/): qué se procesa, dónde y qué sale de tu equipo
- [Desarrollo](https://declarenta.com/docs/development/): build, tests, contribuir y soporte

Errores y propuestas: [GitHub Issues](https://github.com/GeiserX/DeclaRenta/issues). Novedades: el canal de Telegram [@declarenta](https://t.me/declarenta). Listado en [awesome-spain](https://github.com/GeiserX/awesome-spain#readme).

## Descargo de responsabilidad

DeclaRenta es una ayuda de cálculo, no asesoramiento fiscal. Comprueba cada importe, o pídeselo a un profesional, antes de presentarlo a la Agencia Tributaria: la declaración es responsabilidad de quien la firma.

## Apoya este proyecto

**Nota.** Los enlaces de esta lista son enlaces de afiliado: si te registras o compras con ellos, el autor recibe una comisión sin coste extra para ti.

- [CoinTracking](https://cointracking.info?ref=G962413): informes fiscales de criptomonedas, con un 10 % de descuento en cualquier plan de pago (código `G962413`).
- [Koinly](https://koinly.io/?via=FFF185D5): informes fiscales de criptomonedas con formato para España.
- [BitBox](https://bitbox.swiss/?ref=zqjjajhn) y [Ledger](https://shop.ledger.com/?r=338845272f7e): carteras hardware de autocustodia.
- [Hostinger VPS](https://www.hostinger.com/vps-hosting?REFERRALCODE=ZETQINFOOMAB) (hasta un 20 % de descuento en el primer plan de 12 meses o más, código `ZETQINFOOMAB`) y [Railway](https://railway.com?referralCode=QfZlHJ) (20 $ de crédito al pasar a un plan de pago) para alojar tu propio DeclaRenta.

[CashPilot](https://github.com/GeiserX/CashPilot) es un panel autoalojado que ejecuta aplicaciones de ingresos pasivos en el hardware que ya tienes. Lo que gana depende de tu país, tu proveedor de internet y tu hardware. Sus enlaces de registro son enlaces de referido que también apoyan estos proyectos. Todas las ofertas están en [geiserx.github.io/referrals](https://geiserx.github.io/referrals/).

Una estrella en GitHub ayuda a que otras personas encuentren el proyecto. También puedes apoyar el trabajo en [GitHub Sponsors](https://github.com/sponsors/geiserx), [Patreon](https://www.patreon.com/geiser) o [Buy Me a Coffee](https://www.buymeacoffee.com/geiser).

## Licencia

[AGPL-3.0-or-later](LICENSE). Si ofreces una versión modificada como servicio en red, debes ofrecer su código fuente a sus usuarios.
