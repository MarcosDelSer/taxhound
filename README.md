# 🐾 TaxHound

**Open-source tax assistant for Spanish freelancers (and beyond).** TaxHound logs into your
service providers' websites and your bank with a real browser (Playwright), downloads your
invoices and account movements, reconciles them, and generates a structured tax summary —
as **PDF, CSV or Excel** — with quarterly IVA (Modelo 303) and IRPF (Modelo 130) style
breakdowns.

Everything runs **on your machine**. No cloud, no third-party aggregator, no account with
anyone. Your credentials are typed by you into the real websites; TaxHound never sees or
stores them.

## How it works

```
┌─────────────────┐   Playwright    ┌──────────────┐
│ Provider portals │ ──────────────▶ │  Invoices    │──┐
│ (Endesa, Vodafone│    (headful,    │  (PDF files) │  │   reconcile    ┌──────────────┐
│  …any template)  │   you log in)   └──────────────┘  ├──────────────▶ │ Tax summary  │
├─────────────────┤                  ┌──────────────┐  │  amount+date   │ IVA 303 /    │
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
4. **Generate**: pick a period and a format (PDF / CSV / Excel) and get income, expenses by
   category, IVA repercutido/soportado, IRPF retentions, and quarterly totals aligned with
   Modelo 303/130 periods.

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

Download the installer for macOS (`.dmg`) or Windows (`.exe`) from
[Releases](https://github.com/MarcosDelSer/taxhound/releases).

### From source

```bash
git clone https://github.com/MarcosDelSer/taxhound.git
cd taxhound
npm install
npx playwright install chromium   # browser used for scraping & PDF rendering
npm run dev
```

Package installers: `npm run dist:mac` / `npm run dist:win`.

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
[`src/core/tax/config/es-autonomo.json`](src/core/tax/config/es-autonomo.json) (VAT rates,
withholding, estimated payment rate, deductible categories, labels). Add a config for your
jurisdiction and wire it in `src/core/tax/engine.ts`.

## Security model

- **Credentials**: never seen, stored, or transmitted by TaxHound. You type them into the
  provider's real website in a visible browser window.
- **Sessions**: Playwright `storageState` (cookies) saved locally under the app's user-data
  directory; delete them any time by removing the provider.
- **Data**: invoices, movements and reports live only on your disk. There is no server.
- **2FA/SCA**: required by your bank and fully supported — syncing is semi-attended (you
  approve the push on your phone).

## Disclaimers

- This tool produces a working summary for you and your *gestor*. It is **not tax advice**
  and does not file anything for you.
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
