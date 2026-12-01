# SmartProcure - procurement backend (Developer 1)

SAP CAP backend for the procurement workflow: purchase requests, manager approvals,
purchase orders, goods receipts and S/4HANA synchronisation.

## Run

```bash
npm install
npm run watch
```

OData service: `http://localhost:4004/odata/v4/procurement`

## Test

```bash
npm test
npm run test:procurement
npm run test:integrations
```

The tests start the CAP server with mocks and an in-memory SQLite database.

## Local users

Mocked auth is configured in `package.json` (`cds.requires.auth`). Password equals the user name.

| User | Roles | Can |
|---|---|---|
| `alice`, `erin` | Employee | Create and read own requests |
| `bob`, `frank` | Employee, Manager | Approve/reject requests assigned to them |
| `carol` | ProcurementOfficer | See all requests, create POs, sync S/4HANA |
| `dave` | WarehouseEmployee | Post goods receipts, read POs |
| `admin` | Administrator | Read everything |

## Implemented stories

| Story | Feature | Main code |
|---|---|---|
| US-01 | Create request: validation, numbering, totals, duplicate check, audit | `srv/procurement-service.js` |
| US-02 | Row-level visibility: employees see only own requests | `srv/procurement-auth.cds` |
| US-03 | Approve/reject: assigned approver, comment, limit, separation of duties, history, audit | `srv/procurement-service.js` |
| US-04 | Purchase order from an APPROVED request + valid quotation of an ACTIVE supplier | `srv/procurement-service.js` |
| US-05 | Goods receipts: over-delivery check, received quantity, DELIVERED when complete | `srv/lib/receipts.js` |
| US-06 | S/4HANA sync: paged reads, idempotent orders/receipts, integration log, 502 on outage | `srv/integrations/s4-sync.js` |

Read functions used by the dashboard and MCP tools: `requestStatus`, `pendingApprovals`,
`orderStatus`, `delayedOrders`, `summary`. Agent seam: `confirmProposal`, `dismissProposal`.

## Layout

| Path | Purpose |
|---|---|
| `db/schema.cds` | Domain model (shared) |
| `db/data/*.csv` | Seed data |
| `srv/procurement-service.cds` | Service surface, actions and types |
| `srv/procurement-auth.cds` | Roles and row-level rules |
| `srv/procurement-service.js` | Handlers for US-01 to US-05 and read functions |
| `srv/integrations/s4-sync.js` | US-06 synchronisation |
| `srv/external/*` | Trimmed S/4HANA API models and mock CSV data |
| `test/procurement` | Workflow and authorization tests |
| `test/integrations` | S/4HANA sync tests |

API contract: `docs/api-contracts/procurement-service.md`.
Manual requests: `http/smartprocure.http`.
