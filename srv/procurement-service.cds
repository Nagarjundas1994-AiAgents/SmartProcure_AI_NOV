using { smartprocure as db } from '../db/schema';

/**
 * OWNER: Developer 1 (procurement). Contract: docs/api-contracts/procurement-service.md
 * The read functions below are the published seam used by Developer 2's MCP tools.
 */
@path: 'procurement'
@requires: 'authenticated-user'
service ProcurementService {

  // ---- master data the screens need (read-only) ----
  @readonly entity Materials   as projection on db.Materials;
  @readonly entity Employees   as projection on db.Employees { ID, employeeNo, userId, name, department, manager, approvalLimit };
  @readonly entity Departments as projection on db.Departments;

  entity PurchaseRequests as projection on db.PurchaseRequests actions {
    action approveRequest(comment : String) returns PurchaseRequests;
    action rejectRequest(comment : String)  returns PurchaseRequests;
    /** US-04: officer turns an approved request + chosen quotation into a purchase order. */
    action createPurchaseOrder(quotation : UUID) returns PurchaseOrders;
  };
  entity PurchaseRequestItems as projection on db.PurchaseRequestItems;
  @readonly entity PurchaseApprovals as projection on db.PurchaseApprovals;
  entity PurchaseOrders      as projection on db.PurchaseOrders;
  entity PurchaseOrderItems  as projection on db.PurchaseOrderItems;
  entity GoodsReceipts       as projection on db.GoodsReceipts;
  @readonly entity SupplierQuotations as projection on db.SupplierQuotations;
  @readonly entity AIRecommendations  as projection on db.AIRecommendations;

  // ---- Shared result types consumed by the MCP facade (contract seam) ----
  type RequestStatus {
    requestNo   : String;
    title       : String;
    status      : String;
    totalAmount : Decimal;
    requester   : String;
    approver    : String;
    decision    : String;
    comment     : String;
  }
  type PendingRequest {
    requestNo   : String;
    title       : String;
    totalAmount : Decimal;
    neededBy    : Date;
    requester   : String;
  }
  type OrderStatus {
    poNumber        : String;
    supplier        : String;
    status          : String;
    deliveryStatus  : String;
    promisedDate    : Date;
    totalAmount     : Decimal;
    receivedPercent : Integer;
    delayed         : Boolean;
    delayDays       : Integer;
  }
  type Summary {
    requestsSubmitted  : Integer;
    requestsApproved   : Integer;
    requestsRejected   : Integer;
    requestsOrdered    : Integer;
    pendingValue       : Decimal;
    openOrders         : Integer;
    delayedOrders      : Integer;
    receiptsLast30Days : Integer;
  }

  // ---- Contract seam 1: consumed by Developer 2's portal synchronisation ----
  action updateDeliveryStatus(poNumber : String, deliveryStatus : String, promisedDate : Date) returns String;

  // ---- Contract seam 2: read functions behind the MCP tools ----
  function requestStatus(requestNo : String)   returns RequestStatus;
  function pendingApprovals()                  returns many PendingRequest;
  function orderStatus(poNumber : String)      returns OrderStatus;
  function delayedOrders()                     returns many OrderStatus;
  function summary()                           returns Summary;

  // ---- Contract seam 3: the agent proposes, a person confirms (human identity) ----
  action confirmProposal(proposalId : UUID)    returns PurchaseRequests;
  action dismissProposal(proposalId : UUID)    returns String;
}
