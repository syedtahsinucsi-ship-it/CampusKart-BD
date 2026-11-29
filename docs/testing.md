# Prototype testing

The checks below ran against the 29 November release and local sample data.

| Command | Result | Coverage |
| --- | --- | --- |
| `npm test` | 113 passed | Application logic, domain checks, permissions, stock, checkout, fulfilment and email queue. |
| `npm run test:browser` | 17 passed | Browser navigation, role access and shopping flows. |
| `npm run test:browser:seller` | 8 passed | Seller and staff workflows, checkout and phone views. |
| `npm run test:browser:upgrades` | 14 passed | Listing controls, campus approval and operational pages. |
| `npm run test:browser:design` | 20 passed | Hero colours, keyboard and phone layouts, guided seller states, sample sign-in and end-to-end demo actions. |

The [design check record](browser-design-evidence.json) links to the [screenshots](screenshots/). A fresh release extraction also launched and populated 44 products across three sample sellers.

Browser checks used Chromium. The survey findings are in the aggregate workbook. Human usability testing, provider payment integration and real-world performance measurements require separate evidence.
