using SupplierService as S from './supplier-service';

// OWNER: Developer 2
annotate S.Suppliers with @restrict: [
  { grant: 'READ', to: ['ProcurementOfficer', 'Manager', 'Administrator'] },
  { grant: ['CREATE', 'UPDATE', 'activate', 'block'], to: 'ProcurementOfficer' }
];
annotate S.SupplierContacts with @restrict: [
  { grant: 'READ', to: ['ProcurementOfficer', 'Manager', 'Administrator'] },
  { grant: ['CREATE', 'UPDATE', 'DELETE'], to: 'ProcurementOfficer' }
];
annotate S.SupplierCertifications with @restrict: [
  { grant: 'READ', to: ['ProcurementOfficer', 'Manager', 'Administrator'] },
  { grant: ['CREATE', 'UPDATE', 'DELETE'], to: 'ProcurementOfficer' }
];
annotate S.SupplierQuotations with @restrict: [
  { grant: 'READ', to: ['ProcurementOfficer', 'Manager', 'Administrator'] },
  { grant: ['CREATE', 'UPDATE', 'DELETE'], to: 'ProcurementOfficer' }
];
annotate S.SupplierQuotationItems with @restrict: [
  { grant: 'READ', to: ['ProcurementOfficer', 'Manager', 'Administrator'] },
  { grant: ['CREATE', 'UPDATE', 'DELETE'], to: 'ProcurementOfficer' }
];
annotate S.SupplierPerformance with @restrict: [
  { grant: 'READ', to: ['ProcurementOfficer', 'Manager', 'Administrator'] }
];
annotate S.AIRecommendations with @restrict: [
  { grant: 'READ', to: ['ProcurementOfficer', 'Manager', 'Administrator'] }
];
annotate S.IntegrationLogs with @restrict: [
  { grant: 'READ', to: ['ProcurementOfficer', 'Administrator'] }
];

annotate S.syncFromPortal with @restrict: [
  { grant: 'EXECUTE', to: 'ProcurementOfficer' }
];
annotate S.importQuotationsCsv with @restrict: [
  { grant: 'EXECUTE', to: 'ProcurementOfficer' }
];
annotate S.computePerformance with @restrict: [
  { grant: 'EXECUTE', to: 'ProcurementOfficer' }
];
annotate S.saveRecommendation with @restrict: [
  { grant: 'EXECUTE', to: ['ProcurementOfficer', 'Manager'] }
];
annotate S.supplierDetails with @restrict: [
  { grant: 'EXECUTE', to: ['ProcurementOfficer', 'Manager', 'Administrator'] }
];
annotate S.compareQuotations with @restrict: [
  { grant: 'EXECUTE', to: ['ProcurementOfficer', 'Manager'] }
];
annotate S.supplierPerformance with @restrict: [
  { grant: 'EXECUTE', to: ['ProcurementOfficer', 'Manager'] }
];
annotate S.expiringCertifications with @restrict: [
  { grant: 'EXECUTE', to: ['ProcurementOfficer', 'Manager'] }
];
annotate S.recommend with @restrict: [
  { grant: 'EXECUTE', to: ['ProcurementOfficer', 'Manager'] }
];
