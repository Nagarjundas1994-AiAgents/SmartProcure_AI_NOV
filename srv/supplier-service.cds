using { smartprocure as db } from '../db/schema';

/**
 * OWNER: Developer 2 (suppliers, integration, AI). Contract: docs/api-contracts/supplier-service.md
 */
@path: 'supplier'
@requires: 'authenticated-user'
service SupplierService {

  // ---- US-07 / US-08: supplier master, contacts and certifications ----
  entity Suppliers as projection on db.Suppliers actions {
    action activate() returns Suppliers;   // needs one valid certification
    action block(reason : String) returns Suppliers;
  };
  entity SupplierContacts       as projection on db.SupplierContacts;
  entity SupplierCertifications as projection on db.SupplierCertifications;

  // ---- US-09: quotations ----
  entity SupplierQuotations     as projection on db.SupplierQuotations;
  entity SupplierQuotationItems as projection on db.SupplierQuotationItems;

  @readonly entity Materials          as projection on db.Materials;
  @readonly entity SupplierPerformance as projection on db.SupplierPerformance;
  @readonly entity AIRecommendations   as projection on db.AIRecommendations;
  @readonly entity IntegrationLogs     as projection on db.IntegrationLogs;

  // ---- Read models returned by the functions below (also used by the MCP facade) ----
  type CertInfo {
    certType  : String;
    expiresOn : Date;
    valid     : Boolean;
  }
  type SupplierDetails {
    supplierNo : String;
    name       : String;
    state      : String;
    riskLevel  : String;
    country    : String;
    certifications : array of CertInfo;
    latestScore : Decimal;
    openOrders  : Integer;
  }
  type Offer {
    supplierNo       : String;
    supplier         : String;
    unitPrice        : Decimal;
    deliveryDays     : Integer;
    quality          : Decimal;
    riskLevel        : String;
    certificationOk  : Boolean;
    score            : Decimal;
    rank             : Integer;
    unusualPrice     : Boolean;
  }
  type Comparison {
    materialNo : String;
    medianPrice : Decimal;
    offers      : array of Offer;
  }
  type Performance {
    supplierNo      : String;
    supplier        : String;
    period          : String;
    onTimeRate      : Decimal;
    qualityScore    : Decimal;
    avgDeliveryDays : Decimal;
    overallScore    : Decimal;
  }
  type ExpiringCert {
    supplierNo : String;
    supplier   : String;
    certType   : String;
    expiresOn  : Date;
    daysLeft   : Integer;
  }
  type Alternative {
    supplierNo : String;
    supplier   : String;
    score      : Decimal;
    reason     : String;
  }
  type Recommendation {
    requestNo   : String;
    supplierNo  : String;
    supplier    : String;
    score       : Decimal;
    reason      : String;
    text        : String;
    alternatives : array of Alternative;
  }
  type ImportResult {
    rows       : Integer;
    imported   : Integer;
    duplicates : Integer;
    errors     : Integer;
    messages   : array of String;
  }

  // ---- US-10 / US-11: integrations and analytics ----
  action syncFromPortal()                              returns String;
  action importQuotationsCsv(fileName : String, content : LargeString) returns ImportResult;
  action computePerformance(period : String)           returns Integer;
  action saveRecommendation(requestNo : String)        returns AIRecommendations;

  // ---- US-10 / US-12: read functions ----
  function supplierDetails(supplierNo : String)        returns SupplierDetails;
  function compareQuotations(materialNo : String)      returns Comparison;
  function supplierPerformance(supplierNo : String)    returns many Performance;
  function expiringCertifications(days : Integer)      returns many ExpiringCert;
  function recommend(requestNo : String)               returns Recommendation;
}
