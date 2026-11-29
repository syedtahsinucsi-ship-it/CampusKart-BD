
                                                   
                                                         **Project author** · Syed Tahsin Islam

# CampusKart BD

CampusKart BD is an independent BIB3214 E-Commerce project for the UCSI Bangladesh Campus community. Members can browse and save listings, buy from multiple campus sellers, track fulfilment, and request help with orders. The storefront includes an interactive landing showcase, live search suggestions, collections, catalogue filters that stay in the URL, grid and list browsing, a bag preview, and zoom and share controls on listings. Approved sellers manage their listings and fulfilments. Administrators review membership, seller access, and marketplace disputes.

## Run the local demonstration

1. Extract the project ZIP. Install Node.js 24 LTS or Node.js 22.12 or newer.
2. Open a terminal in the folder containing `package.json`. Run `npm run demo`, or use `START_DEMO.bat` on Windows or `START_DEMO.command` on macOS.
3. Open the address printed in the terminal, usually `http://localhost:3002`. Keep the terminal open while using the site.

The first run uses npm to download locked dependencies. The site uses vanilla HTML, CSS, and JavaScript, Express, and a local PGlite database. No browser build step is needed.

The demo includes 44 sample listings across study essentials, technology, everyday carry and bundles. The 32 newly added listings are installed once when an existing demo database restarts, preserving orders and changes to earlier listings.

| Sample account | Sign-in email |
| --- | --- |
| Rahi Khan · Student buyer | `buyer@campuskart.demo` |
| Mcbeth · Student seller | `seller@campuskart.demo` |
| Staff 1 · University staff buyer | `staff1@ucsiuniversity.edu.my` |
| Staff 2 · University staff seller | `staff2@ucsiuniversity.edu.my` |
| Admin · Administrator | `admin@campuskart.demo` |
| Maliyat Kabir · Student seller | `maliyat@campuskart.demo` |

The password for each fictional local account is `Campus123!`. The sign-in page also offers sample sign-in shortcuts in demo mode. Use separate browser profiles when switching between buyer and seller demonstrations.

## Open the demo on a phone

Start the demo on your computer and keep the launcher running. Connect the phone
to the same Wi-Fi and open the **Phone demo** address printed by the launcher.
Use the full address starting with `http://`, including its port, and sign in
with a sample account. On Windows, allow Node.js through the firewall on the
private network if prompted. Guest Wi-Fi may isolate connected devices.

## Campus sign-in and email

Use a UCSI student or staff ID followed by `@ucsiuniversity.edu.my` when creating a local demo account. Set a separate CampusKart password. Sign in to see your membership status while an administrator checks campus records. Marketplace access opens after campus approval.

The launcher keeps outgoing email off by default. For a live-mail demonstration using authorized test inboxes, set `DEMO_SEND_EMAIL=true` in your local `.env`, configure the SMTP settings and set `APP_URL` to the address recipients can open. Restart and use an inbox you control for the test. SMTP acceptance and inbox delivery are separate events. A post-send bounce shows the recipient server’s reason for rejecting mail, and can occur after SMTP accepted the request.

## Checkout

The cart groups items by seller. Main Campus pickup is free. Home delivery, when offered by the seller’s items, costs BDT 60 per seller. Use a sample contact number such as `01700000000` for local demonstrations.

Choose cash at collection or delivery, or choose a digital payment in demo mode. For bKash and Nagad, connect the prefilled demo wallet, use the supplied verification code, and approve the amount. For card, enter the examples shown in the fields or select **Use test card**. A successful simulation uses the local sandbox and makes no charge. Wallet and card fields stay in the browser. Cash remains pending until the fulfilment is marked complete. Orders can include separate fulfilment and pickup details for each seller.

## Configuration and checks

- `npm ci` installs the locked dependencies. `npm test` runs the automated tests.
- `npm run demo` explicitly enables the demo accounts and sample catalogue. The launcher uses the next free port if its usual port is occupied.
- `.env.example` documents the supported settings. Use a private `.env` for local overrides, including `PORT` and `DATA_DIR`. `DATABASE_URL` configures an external PostgreSQL database.
- For non-demo operation, supply a private `JWT_SECRET`, configured university email domains and SMTP, and a separate database. Production requires HTTPS and rejects the use of demo data. Digital payments in this project are implemented for the local sandbox.
- `npm run test:browser:design` runs a Chromium design and workflow check. Install Chromium with `npx playwright install chromium` when no system Chromium is available.

## Photography

The demo uses licensed photographs taken from google and AI-generated sample listing images. The credits page linked from the footer records the photo and payment mark sources. Generated images are labeled on their product pages.

## Project materials

- [Public storefront preview](https://campuskart-bd-submission-files.spunkyolm2048.chatgpt.site/files/kyFCCznR5olzhcMrxXaA04Jv/updated/storefront/)
- [System design and delivered scope](docs/system.md)
- [Demo run sheet](docs/demo.md)
- [Screenshots](docs/screenshots/) and [test evidence](docs/testing.md)
- [Survey draft](docs/survey/README.md)

The public preview supports browsing. Start the local demo to try signing in,
placing orders, and using the seller and administrator workspaces.
