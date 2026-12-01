using { smartprocure as db } from '../db/schema';

/**
 * OWNER: Developer 1 (procurement). Contract: docs/api-contracts/procurement-service.md
 * Changing a signature in this file needs a pull request that Developer 2 reviews.
 */
@path: 'procurement'
@requires: 'authenticated-user'
service ProcurementService {

  // ---- master data the screens need (read-only) ----
  @readonly entity Materials   as projection on db.Materials;
  @readonly entity Employees   as projection on db.Employees { ID, employeeNo, userId, name, department, manager, approvalLimit };
  @readonly entity Departments as projection on db.Departments;

  // ---- US-01 / US-02 / US-03: one entity, three audiences. Row-level rules are in procurement-auth.cds:
  //      employees see and create only their own requests; managers, officers and admins see all.
  entity PurchaseRequests as projection on db.PurchaseRequests actions {
    action approveRequest(comment : String) returns PurchaseRequests;
    action rejectRequest(comment : String)  returns PurchaseRequests;
    /** US-04: officer turns an approved request + chosen quotation into a purchase order. */
    action createPurchaseOrder(quotation : UUID) returns PurchaseOrders;
  };
  entity PurchaseRequestItems as projection on db.PurchaseRequestItems;
  @readonly entity PurchaseApprovals as projection on db.PurchaseApprovals;

  // ---- US-04 / US-05: orders and goods receipts ----
  entity PurchaseOrders as projection on db.PurchaseOrders;
  entity PurchaseOrderItems as projection on db.PurchaseOrderItems;
  entity GoodsReceipts as projection on db.GoodsReceipts;

  // ---- US-06: S/4HANA synchronisation ----
  action syncFromS4() returns SyncResult;
  /** Supplier portal calls this seam; returns "<po>: <status>". */
  action updateDeliveryStatus(poNumber : String, deliveryStatus : String, promisedDate : Date) returns String;

  // ---- agent seam: a person confirms what the agent only proposed ----
  action confirmProposal(proposalId : UUID) returns PurchaseRequests;
  action dismissProposal(proposalId : UUID) returns String;

  // ---- read functions used by the dashboard and the MCP tools ----
  function requestStatus(requestNo : String) returns RequestStatus;
  function pendingApprovals() returns many PendingRequest;
  function orderStatus(poNumber : String) returns OrderStatus;
  function delayedOrders() returns many OrderStatus;
  function summary() returns Summary;

  // ---- typed results (contract with the MCP tools - do not rename fields) ----
  type RequestStatus : {
    requestNo      : String(14);
    title          : String(120);
    status         : String(12);
    requester      : String(100);
    department     : String(60);
    totalAmount    : Decimal(15, 2);
    latestDecision : String(10);
    latestComment  : String(500);
    decidedBy      : String(100);
    decidedAt      : Timestamp;
  };

  type PendingRequest : {
    ID          : UUID;
    requestNo   : String(14);
    title       : String(120);
    requester   : String(100);
    totalAmount : Decimal(15, 2);
    neededBy    : Date;
    ageDays     : Integer;
  };

  type OrderStatus : {
    poNumber        : String(10);
    supplier        : String(120);
    status          : String(12);
    deliveryStatus  : String(20);
    promisedDate    : Date;
    totalAmount     : Decimal(15, 2);
    receivedPercent : Decimal(5, 2);
    delayed         : Boolean;
    delayDays       : Integer;
  };

  type Summary : {
    requestsSubmitted  : Integer;
    requestsApproved   : Integer;
    requestsRejected   : Integer;
    requestsOrdered    : Integer;
    pendingValue       : Decimal(15, 2);
    openOrders         : Integer;
    delayedOrders      : Integer;
    receiptsLast30Days : Integer;
  };

  type SyncResult : {
    read     : Integer;
    created  : Integer;
    updated  : Integer;
    receipts : Integer;
  };
}
