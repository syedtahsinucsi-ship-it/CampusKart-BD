# System and delivered scope

The browser runs plain HTML, CSS and JavaScript. Express serves the pages and REST API. PGlite stores the local demo data. The configuration also supports PostgreSQL. See the [architecture](diagrams/architecture.svg) and [entity relationships](diagrams/erd.svg).

| Actor | Main activities |
| --- | --- |
| Buyer | Open the catalogue, search, review product information, manage a bag, choose fulfilment, check out and track orders. |
| Approved campus seller | Manage listings and fulfil assigned seller orders. |
| Administrator | Review campus membership and seller applications, oversee disputes and work with the store operations views. |

The original proposal described a single B2C store, a React UI and a hosted payment sandbox. The delivered build has approved campus sellers, uses plain JavaScript, and demonstrates bKash, Nagad and card with on-site simulations. The local launcher uses fictional accounts and keeps outgoing email off. In a configured environment, the application can send email through SMTP. Production payment processing and real-world load targets remain outside the evidence in this repository.

- [Use cases for the local prototype](diagrams/use-cases-current.svg)
- [Context data flows for the local prototype](diagrams/data-flow-context-current.svg)
- [Level 1 data flows for the local prototype](diagrams/data-flow-details-current.svg)
- [Other diagrams](diagrams/INDEX.md)
