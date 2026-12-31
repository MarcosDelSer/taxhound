# 🐾 TaxHound

**Open-source tax assistant for Spanish freelancers (and beyond).** TaxHound logs into your
service providers' websites and your bank with a real browser (Playwright), downloads your
invoices and account movements, reconciles them, and generates a structured tax summary —
as **PDF, CSV or Excel** — with a quarterly IVA breakdown and the boxes of the IRPF quarterly
payment (Modelo 130), accumulated from 1 January as the form requires.

> **TaxHound does not replace a tax adviser** (*asesor* or *gestor*). It gives you a working summary to
> review. It is not tax advice and it files nothing.

Everything runs **on your machine**. No cloud, no third-party aggregator, no account with
anyone. Your credentials are typed by you into the real websites; TaxHound never sees or
stores them.

## How it works

```
┌─────────────────┐   Playwright    ┌──────────────┐
│ Provider portals │ ──────────────▶ │  Invoices    │──┐
│ (Endesa, Vodafone│    (headful,    │  (PDF files) │  │   reconcile    ┌──────────────┐
│  …any template)  │   you log in)   └──────────────┘  ├──────────────▶ │ Tax summary  │
├─────────────────┤                  ┌──────────────┐  │  amount+date   │ IVA /        │
│ Banco Santander  │ ──────────────▶ │ Movements    │──┘   matching     │ IRPF 130     │
│ (web banking)    │   Norma 43      │ (structured) │                   │ PDF/CSV/XLSX │
└─────────────────┘   export        └──────────────┘                   └──────────────┘
```

1. **Connect** an account: a real browser window opens, you log in as usual (including any
   2FA / phone push — PSD2's strong customer authentication makes this mandatory, by design).
   TaxHound stores only the browser session, never your credentials.
2. **Sync**: invoices are downloaded from each provider; bank movements come from Santander's
   **Norma 43 (AEB Cuaderno 43)** export — Spain's standard machine-readable statement format,
   so parsing doesn't depend on the bank's ever-changing HTML. If automation ever breaks, you
   can always export the file manually from web banking and import it — the app never dead-ends.
3. **Reconcile**: each invoice is matched to its bank charge (exact amount + date window +
   payee heuristics, conservatively — a wrong match is worse than no match).
4. **Classify**: say what each movement is (income, deductible expense, investment, or "doesn't
   count", such as a transfer between your own accounts). Until you do, it is listed as *por revisar*
   and adds to nothing.
5. **Generate**: pick a period and a format (PDF / CSV / Excel) and get income, outflows by
   category, IVA repercutido/soportado, IRPF retentions and the Modelo 130 boxes.

## What the IRPF calculation covers

- Modelo 130, section I, for 2024 to 2027: *estimación directa*, cash basis (*cobros y pagos*).
- It accumulates the year and subtracts withholdings and earlier quarters' payments.
- If anything is missing (an earlier quarter, an unclassified movement, a tax detail), it **says why
  instead of giving a number**.
- It does not decide whether you must file. It does not cover accrual accounting, *módulos*, farming,
  Ceuta, Melilla, La Palma, the Basque Country, Navarre or the housing deduction.
- What you filed is stored with all its boxes and never recalculated. If your data change later, it warns you.
- The IVA figure is a plain subtraction, **not** Modelo 303. There is no figure while a movement is unclassified.

Every rule, its year, its official source (BOE, AEAT) and worked examples: [docs/IRPF.md](docs/IRPF.md)
(in Spanish).

From a Norma 43 file to Excel, with a made-up statement to try:
[docs/norma43-a-excel/index.html](docs/norma43-a-excel/index.html) (in Spanish).

## Why scraping and not the bank's API?

We researched it so you don't have to:

- Santander Spain **does** have official PSD2 account APIs, but access is legally restricted
  to licensed TPPs holding eIDAS certificates — not something an open-source desktop app can use.
- The famously free Nordigen/GoCardless aggregator tier is **closed to new signups**.
- Santander offers **no public CLI or MCP server**.
- What every customer *does* have: web banking with structured **Norma 43 / Excel exports**.
  So TaxHound automates exactly what you'd do by hand, in your own browser, on your own machine.

Contributions adding an aggregator-based `BankConnector` (Enable Banking, Tink…) are welcome.

## Install

Releases, once there are any, are on this repository's *Releases* page: unsigned test versions. You can also build
the installer for Windows, macOS or Linux from the source. Steps, and what the "unsigned app" warning
means: [docs/INSTALAR.md](docs/INSTALAR.md) (in Spanish).

Connecting accounts uses the Google Chrome or Microsoft Edge already on your computer.

### From source

```bash
git clone https://github.com/MarcosDelSer/taxhound.git
cd taxhound
npm install
npx playwright install chromium   # only if you have neither Chrome nor Edge
npm run dev
```

Package installers: `npm run dist:mac` / `npm run dist:win` / `npm run dist:linux`.

## Adding a provider

Most provider portals can be added **without writing code**: create a JSON template with the
login URL and CSS selectors for the invoice list (see
[`src/core/connectors/providers/templates/example-provider.json`](src/core/connectors/providers/templates/example-provider.json))
and add it in the app via *"+ Provider from template"*.

For more complex portals, implement the `InvoiceConnector` interface
([`src/core/connectors/types.ts`](src/core/connectors/types.ts)) and register it in
[`src/core/connectors/registry.ts`](src/core/connectors/registry.ts). PRs with new
connectors/templates are the most valuable contribution to this project.

## Adding a country / tax regime

Tax rules are configuration, not code: see
[`es-autonomo.json`](src/core/tax/config/es-autonomo.json) (VAT rates, labels) and
[`es-modelo130.json`](src/core/tax/config/es-modelo130.json) (IRPF rates and limits by year, each with
its official source). A new year is not computed until its rules are added there.

## Security model

- **Credentials**: never seen, stored, or transmitted by TaxHound. You type them into the
  provider's real website in a visible browser window.
- **Sessions**: Playwright `storageState` (cookies) saved locally under the app's user-data
  directory. Removing a provider deletes its session file from disk.
- **Data**: invoices, movements and reports live only on your disk. There is no server.
- **Damaged data**: if a data file cannot be read, TaxHound says so, gives no figure and never writes
  over it. The state before the last change is kept next to it (`*.json.anterior`), and updating to a new
  data version first copies everything to `copias/`.
- **Bank files**: a Norma 43 statement that is cut short, does not add up, or has an unknown currency or
  an impossible date is rejected as a whole, with the reason. So is a file that holds the same account
  twice with the same movement in both, because it would count double.
- **Possible duplicates**: every statement, also two inside one file, is compared with what is already saved.
  A movement is only taken as the same one if the bank gives it the same details and currency and both
  statements show the same day (same balance at the start of the day). Any other movement with the same account,
  currency, date and amount is saved and marked as *posible repetido*, and there is no figure until you say
  whether it is the same one or a different one. Nothing is deleted. If one statement shows two equal
  movements, they are two: TaxHound does not let you mark both as the one already saved.
- **Download whole days**: ask your bank for statements that end yesterday or earlier, not today. Two downloads
  cut in the middle of the same day can hide a movement. Example: a 300 € payment comes in, is returned, and
  comes in again. If the first file stops after the first payment, the second one starts just before the last,
  and neither shows the return, both look like the same payment and TaxHound counts one, **without a warning**.
- **CSV**: text that a spreadsheet would run as a formula is written with a leading apostrophe.
- **2FA/SCA**: required by your bank and fully supported — syncing is semi-attended (you
  approve the push on your phone).

## Disclaimers

- This tool produces a working summary for you and your *gestor*. It is **not tax advice**, it does
  **not replace a professional**, and it does not file anything for you.
- Automating your own access to your own accounts may be restricted by some providers' terms
  of service. You are responsible for how you use this tool.
- Bank/provider portals change; when a selector breaks, use manual file import and please
  open an issue (or a PR).

## Development

```bash
npm test            # vitest unit suite (Norma 43 parser, tax engine, matcher, reports)
npm run typecheck   # strict TS across main/preload/renderer/core
npm run build       # electron-vite production build
```

## License

[MIT](LICENSE)
