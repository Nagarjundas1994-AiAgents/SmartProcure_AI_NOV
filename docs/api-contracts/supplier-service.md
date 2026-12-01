# SupplierService API contract (Developer 2)

Base path: `/odata/v4/supplier`. All operations require an authenticated user; role checks are in `srv/supplier-auth.cds`.

## Entities

| Entity | Read | Write |
|---|---|---|
| `Suppliers` (+ `contacts`, `certifications`) | Officer, Manager, Administrator | Officer |
| `SupplierContacts`, `SupplierCertifications` | Officer, Manager, Administrator | Officer |
| `SupplierQuotations` (+ `items`) | Officer, Manager, Administrator | Officer |
| `SupplierPerformance`, `AIRecommendations` | Officer, Manager, Administrator | via actions only |
| `IntegrationLogs` | Officer, Administrator | via integrations only |

## Actions

| Action | Roles | Result |
|---|---|---|
| `activate()` (bound to `Suppliers`) | Officer | ACTIVE; needs one certification with `expiresOn >= today()` |
| `block(reason)` (bound) | Officer | BLOCKED, risk HIGH; reason mandatory |
| `syncFromPortal()` | Officer | `{ suppliers, certifications, quotations, deliveries }` |
| `importQuotationsCsv(fileName, content)` | Officer | `{ rows, imported, duplicates, errors, messages }` |
| `computePerformance(period)` | Officer | number of suppliers written; `period` = `YYYY-MM` |
| `saveRecommendation(requestNo)` | Officer, Manager | stored `AIRecommendations` row |

## Functions (read-only; also behind the MCP tools)

| Function | Roles | Returns |
|---|---|---|
| `supplierDetails(supplierNo)` | Officer, Manager, Administrator | master data, certifications, latest score, open orders |
| `compareQuotations(materialNo)` | Officer, Manager | ranked offers, median price, unusual-price and certificate flags |
| `supplierPerformance(supplierNo?)` | Officer, Manager | monthly scores, best first |
| `expiringCertifications(days = 90)` | Officer, Manager | certificates with `daysLeft` |
| `recommend(requestNo)` | Officer, Manager | best offer, reason and alternatives; stores nothing |

## Rules

- Supplier numbers and quotation numbers are generated server-side; totals are always recalculated server-side.
- New suppliers from the portal are always `PENDING`; an officer activates them.
- Delivery status is never written by D2 - it goes through `ProcurementService.updateDeliveryStatus`.
- Every state change writes `AuditLogs`; every integration run writes `IntegrationLogs` in its own transaction.
