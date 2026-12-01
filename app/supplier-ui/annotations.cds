using SupplierService as service from '../../srv/supplier-service';

// OWNER: Developer 2 - supplier directory, details, certifications, contacts
annotate service.Suppliers with {
  supplierNo  @title: 'Supplier No' @readonly;
  name        @title: 'Name';
  country     @title: 'Country';
  email       @title: 'E-mail';
  state       @title: 'Status'      @readonly;
  riskLevel   @title: 'Risk';
};
annotate service.SupplierCertifications with {
  certType  @title: 'Certificate';
  issuedOn  @title: 'Issued';
  expiresOn @title: 'Expires';
};
annotate service.Suppliers with @(
  UI.SelectionFields: [ state, riskLevel, country_code ],
  UI.LineItem: [
    { Value: supplierNo }, { Value: name }, { Value: country_code }, { Value: state }, { Value: riskLevel },
    { $Type: 'UI.DataFieldForAction', Action: 'SupplierService.activate', Label: 'Activate' }
  ],
  UI.HeaderInfo: { TypeName: 'Supplier', TypeNamePlural: 'Suppliers', Title: { Value: name }, Description: { Value: supplierNo } },
  UI.Identification: [
    { $Type: 'UI.DataFieldForAction', Action: 'SupplierService.activate', Label: 'Activate' },
    { $Type: 'UI.DataFieldForAction', Action: 'SupplierService.block',    Label: 'Block' }
  ],
  UI.FieldGroup #General: { Data: [ { Value: name }, { Value: country_code }, { Value: email }, { Value: state }, { Value: riskLevel }, { Value: s4PartnerId }, { Value: portalId } ] },
  UI.Facets: [
    { $Type: 'UI.ReferenceFacet', Label: 'General',        Target: '@UI.FieldGroup#General' },
    { $Type: 'UI.ReferenceFacet', Label: 'Certifications', Target: 'certifications/@UI.LineItem' },
    { $Type: 'UI.ReferenceFacet', Label: 'Contacts',       Target: 'contacts/@UI.LineItem' }
  ]
);
annotate service.SupplierCertifications with @UI.LineItem: [ { Value: certType }, { Value: issuedOn }, { Value: expiresOn }, { Value: document } ];
annotate service.SupplierContacts with @UI.LineItem: [ { Value: name }, { Value: role }, { Value: email }, { Value: phone } ];
