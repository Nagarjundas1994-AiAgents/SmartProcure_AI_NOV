# ProcurementService - API contract (Developer 1)

Owner: Developer 1. Base path: `/odata/v4/procurement`. Service requires a logged-in user;
every entity and action has role rules in `srv/procurement-auth.cds`.

## Entities

| Entity | Read | Write | Notes |
|---|---|---|---|
| `PurchaseRequests` (+ `items`, `approvals`) | Employee: own rows; Manager, ProcurementOfficer, Administrator: all | Employee: create | Deep insert with items in one POST |
| `PurchaseRequestItems` | Employee: items of own requests; others: all | Employee: create through the request | |
| `PurchaseApprovals` | Employee: own requests; others: all | - | Written by the approve/reject actions |
| `PurchaseOrders`, `PurchaseOrderItems` | ProcurementOfficer, Manager, WarehouseEmployee, Administrator | ProcurementOfficer | Created by `createPurchaseOrder` |
| `GoodsReceipts` | WarehouseEmployee, ProcurementOfficer, Manager, Administrator | WarehouseEmployee: create | |
| `Materials`, `Employees`, `Departments` | all authenticated users | - | Read-only master data |

## Actions

| Action | Binding | Input | Who | Rules |
|---|---|---|---|---|
| `approveRequest(comment)` | `PurchaseRequests({id})` | comment optional | Manager | Assigned approver only, request must be `SUBMITTED`, amount within `approvalLimit` |
| `rejectRequest(comment)` | `PurchaseRequests({id})` | comment mandatory | Manager | Assigned approver only, request must be `SUBMITTED`, comment mandatory |
| `createPurchaseOrder(quotation)` | `PurchaseRequests({id})` | quotation UUID | ProcurementOfficer | Request `APPROVED`, quotation belongs to the request and is valid, supplier `ACTIVE` |
| `syncFromS4()` | service | - | ProcurementOfficer | Mock/real S/4 APIs, idempotent, 502 on outage |
| `updateDeliveryStatus(poNumber, deliveryStatus, promisedDate)` | service | strings/date | ProcurementOfficer | Returns `"<po>: <status>"`, 404 for unknown PO |
| `confirmProposal(proposalId)` | service | UUID | Manager | Reuses the approval rulebook, only `PENDING` proposals |
| `dismissProposal(proposalId)` | service | UUID | Manager | Only `PENDING` proposals |

## Functions (dashboard and MCP read tools)

| Function | Input | Roles |
|---|---|---|
| `requestStatus(requestNo)` | `PR-2026-0001` | Employee (own), Manager, ProcurementOfficer, Administrator |
| `pendingApprovals()` | - | Manager, Administrator |
| `orderStatus(poNumber)` | `4500000001` | ProcurementOfficer, Manager, WarehouseEmployee, Administrator |
| `delayedOrders()` | - | ProcurementOfficer, Manager, Administrator |
| `summary()` | - | ProcurementOfficer, Manager, Administrator |

## Rules

1. Requester, department and approver come from the verified user token, never from the payload.
2. `netAmount` and `totalAmount` are calculated on the server.
3. Rejected request needs a comment; a manager cannot decide their own request.
4. Every state change writes an `AuditLogs` row in the same transaction.
5. Error codes: 400 validation, 401 anonymous, 403 role/assigned approver/separation of duties,
   404 not found or not yours, 409 wrong state/duplicate, 502 external system failed.
6. Status values are the enums in `db/schema.cds`.

## Known limits

- `requestNo`, `grNumber` and `poNumber` use max+1. Two simultaneous creates can collide;
  production needs a database sequence.
- A request whose employee has no manager has `approver_ID = null`, so nobody can approve it.
  An escalation rule is a separate story.
- S/4 receipts import movement type 101 only; reversals (102) are ignored.
