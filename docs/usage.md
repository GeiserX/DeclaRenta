---
title: "Uso de la web, guía de Renta Web y comandos CLI"
description: "Comandos de la CLI (convert, modelo720 y d6) con sus opciones principales, funciones de la interfaz web y guía paso a paso para rellenar Renta Web."
---

# Uso

La instalación y el primer uso están en [Primeros pasos](getting-started.md).

## CLI

```bash
git clone https://github.com/GeiserX/DeclaRenta.git
cd DeclaRenta && npm install && npm run build

# Informe Modelo 100 (JSON a stdout)
node dist/cli.js convert --input flex_query.xml --year 2025

# Varios ficheros de distintos brokers
node dist/cli.js convert --input ibkr.xml --input degiro.csv --input etoro.xlsx --year 2025

# Exportar en CSV
node dist/cli.js convert --input flex_query.xml --year 2025 --format csv --output detalle.csv

# Exportar en PDF
node dist/cli.js convert --input flex_query.xml --year 2025 --format pdf --output informe.pdf

# Con compensación de pérdidas de años anteriores (Art. 49 LIRPF)
node dist/cli.js convert --input flex_query.xml --year 2025 --prior-losses perdidas.json

# Plazo anti-churning fijado a mano: 1 año para un valor que solo cotiza en Londres, 2 meses para otro
node dist/cli.js convert --input flex_query.xml --year 2025 --antichurning-1y GB0007980591 --antichurning-2m GB00BP6MXD84

# Modelo 720
node dist/cli.js modelo720 --input flex_query.xml --year 2025 --nif 12345678A --name "APELLIDOS, NOMBRE"

# Modelo 720 con varias cuentas (el umbral de 50.000 EUR se aplica al total).
# Solo suman los ficheros que traen las posiciones a 31/12, como el Flex Query de IBKR;
# los extractos de Degiro, eToro y la mayoría de brokers solo traen operaciones y no cuentan.
node dist/cli.js modelo720 --input ibkr_cuenta1.xml --input ibkr_cuenta2.xml --year 2025 --nif 12345678A --name "APELLIDOS, NOMBRE"

# Modelo 720 con tipos A/M/C (comparando con declaración del año anterior)
node dist/cli.js modelo720 --input flex_query.xml --year 2025 --nif 12345678A --name "APELLIDOS, NOMBRE" --previous-720 720_2024.txt

# Modelo 720 de una cuenta con dos titulares (cada uno declara el 50 % con el valor completo)
node dist/cli.js modelo720 --input flex_query.xml --year 2025 --nif 12345678A --name "APELLIDOS, NOMBRE" --titulares 2

# Modelo D-6 (guía AFORIX)
node dist/cli.js d6 --input flex_query.xml --year 2025 --nif 12345678A --name "APELLIDOS, NOMBRE"

# Modelo D-6 con detección de bajas (comparando con año anterior)
node dist/cli.js d6 --input flex_query.xml --year 2025 --nif 12345678A --name "APELLIDOS, NOMBRE" --previous-d6 d6_2024.json --format json
```

El broker se auto-detecta a partir del contenido del fichero. Se puede forzar con `--broker <nombre>`.

Los comandos `modelo720` y `d6` muestran en la salida de errores los avisos del fichero sobre las posiciones (un número de acciones que falta, un 0 que su valor no confirma o contradice, una cantidad y un valor de signo contrario y, en el 720, un saldo en efectivo sin número). También nombran cada posición sin valorar, con el motivo. Decláralas a mano con los datos del extracto de fin de año del bróker. La CLI no genera el Modelo 721: revísalo en la web.

Opciones adicionales del comando `convert`:

- `--output fichero.json` — Guardar resultado en un fichero en vez de stdout.
- `--format pdf|csv|json` — Formato de salida (por defecto JSON).
- `--broker ibkr|degiro|flatex|scalable|etoro|revolut|lightyear|freedom24|coinbase|binance|kraken|traderepublic|trading212` — Forzar broker si la auto-detección falla.
- `--fx-method multidivisa|tradicional-divisa|monodivisa` — Método para acciones en divisa. `multidivisa` (por defecto, recomendado) es el «Criterio DGT (multidivisa)». `tradicional-divisa` es «Tradicional con divisa»: acciones al tipo del día de compra y de venta, y la divisa tributa por FIFO cuando sale de la cuenta. `monodivisa` es «Tradicional sin divisa (monodivisa)»: la misma valoración de acciones, sin ningún resultado de divisa. Ver [Los tres métodos](casillas.md#los-tres-metodos-para-acciones-en-divisa).
- `--monodivisa` — Alias de `--fx-method monodivisa`. Con `--fx-method` de otro valor, la CLI sale con código 1.
- `--skip-auto-convert` — No trata las autoconversiones del bróker (AFx/FXCONV) como conversiones de divisa (por defecto sí se procesan).
- `--prior-losses fichero.json` — Fichero JSON con pérdidas de ejercicios anteriores para compensación (Art. 49 LIRPF). El formato está en [Compensación de pérdidas](modelos-fiscales.md#compensacion-de-perdidas).
- `--crypto-rates json` — Tipos manuales en EUR por unidad para permutas cripto↔cripto sin tipo del BCE. Acepta JSON en línea o ruta a un fichero JSON con un array como `[{ "currency": "SOL", "date": "2024-03-01", "eurPerUnit": "120.50" }]`. Los tres valores van entre comillas: una entrada con un número sin comillas se ignora.
- `--fx-trace [fichero]` — Vuelca la traza de movimientos del motor FX. Sin valor escribe en `stderr`; con ruta guarda la traza en ese fichero. Si no hay movimientos (con `monodivisa` nunca los hay), avisa y no escribe el fichero; si ya existía, no lo cambia.
- `--fx-trace-format jsonl|csv` — Formato de la traza FX (por defecto `jsonl`).
- `--antichurning-1y ISIN...` — Aplica a esos valores el plazo anti-churning de 1 año (art. 33.5.g LIRPF): no están admitidos en un mercado regulado del Espacio Económico Europeo ni en uno equivalente.
- `--antichurning-2m ISIN...` — Aplica a esos valores el plazo de 2 meses (art. 33.5.f LIRPF). Los dos ganan sobre el mercado que muestra IBKR. Un ISIN mal escrito (forma o cifra de control), o el mismo ISIN en los dos, sale con código 1. Un ISIN que no está en ningún fichero da un aviso, porque no cambia nada. Ver [Plazo de 2 meses o de 1 año por valor](casillas.md#plazo-de-2-meses-o-de-1-ano-por-valor).

Opciones adicionales del comando `modelo720`:

- `--phone teléfono` — Teléfono de contacto (por defecto vacío).
- `--declaration-id id` — Número identificativo de 13 dígitos que empieza por `720` (por defecto genera uno nuevo).

## Interfaz web

La web incluye:

- Un asistente guiado: subida de ficheros, revisión de datos y resultados con casillas detalladas.
- Guías por broker, con instrucciones paso a paso para obtener el informe de cada uno.
- Un perfil fiscal con NIF, nombre, CCAA y teléfono para generar el 720 y el D-6 correctamente.
- Secciones dedicadas al Modelo 100, 720, 721 y D-6, con navegación lateral.
- Gráficas interactivas: distribución por activo, G/P mensual, composición de divisas y retenciones por país.
- Una comparativa interanual que guarda los informes en localStorage y compara las variaciones año a año.
- Un desplegable por casilla con su explicación y su normativa.
- Una PWA instalable que funciona sin conexión tras la primera visita.
- Tema claro y oscuro.
- Cinco idiomas: español, inglés, catalán, euskera y gallego.

## Guía Renta Web

La sección Guía Renta Web de la web (`#guia`) indica, para cada casilla, en qué apartado de Renta Web va, qué valor introducir y qué opciones elegir en los desplegables.

Es una página fija: se puede consultar sin subir ningún fichero.

![La Guía de cumplimentación de Renta Web: el apartado de las casillas 0328 y 0331 con la entidad emisora, el tipo de elemento patrimonial, los gastos y las fechas que pide Renta Web](images/screenshots/guia-renta-web.png)
