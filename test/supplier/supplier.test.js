import cds from '@sap/cds'
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

process.env.CDS_REQUIRES_LLM_KIND ??= 'llm-mock'
const { GET, POST } = cds.test(import.meta.dirname + '/../..', '--with-mocks')
const as = n => ({ auth: { username: n, password: n } })
const alice = as('alice'), bob = as('bob'), carol = as('carol'), dave = as('dave')
const S = '/odata/v4/supplier'
const rejects = (p, re) => assert.rejects(p, e => re.test(`${e.code} ${e.message} ${JSON.stringify(e.response?.data ?? '')}`))

describe('US-07 supplier registration', () => {
  let newId
  it('registers a supplier as PENDING with a generated number', async () => {
    const { data } = await POST(`${S}/Suppliers`, { name: 'Zenith Packaging', country_code: 'IN', email: 'sales@zenith.example' }, carol)
    assert.equal(data.state, 'PENDING'); assert.equal(data.supplierNo, 'S-1006'); newId = data.ID
  })
  it('rejects a duplicate name (case-insensitive) and a bad e-mail', async () => {
    await rejects(POST(`${S}/Suppliers`, { name: 'zenith packaging' }, carol), /already exists/)
    await rejects(POST(`${S}/Suppliers`, { name: 'Other Ltd', email: 'not-an-email' }, carol), /Invalid e-mail/)
  })
  it('a supplier cannot be activated without a valid certification (US-08)', async () => {
    await rejects(POST(`${S}/Suppliers(${newId})/SupplierService.activate`, {}, carol), /valid certification/)
    await rejects(POST(`${S}/SupplierCertifications`, { supplier_ID: newId, certType: 'ISO 9001', issuedOn: '2026-01-01', expiresOn: '2025-01-01' }, carol), /cannot expire before/)
    await POST(`${S}/SupplierCertifications`, { supplier_ID: newId, certType: 'ISO 9001', issuedOn: '2026-01-01', expiresOn: '2029-01-01' }, carol)
    const { data } = await POST(`${S}/Suppliers(${newId})/SupplierService.activate`, {}, carol)
    assert.equal(data.state, 'ACTIVE')
  })
  it('blocking needs a reason', async () => {
    await rejects(POST(`${S}/Suppliers(${newId})/SupplierService.block`, {}, carol), /reason is mandatory/)
    const { data } = await POST(`${S}/Suppliers(${newId})/SupplierService.block`, { reason: 'Failed audit' }, carol)
    assert.equal(data.state, 'BLOCKED')
  })
  it('role checks: managers read, employees and warehouse staff cannot even read', async () => {
    await GET(`${S}/Suppliers`, bob)
    await rejects(POST(`${S}/Suppliers`, { name: 'By Bob' }, bob), /403/)
    await rejects(GET(`${S}/Suppliers`, alice), /403/)
    await rejects(GET(`${S}/Suppliers`, dave), /403/)
  })
})

describe('US-09 quotations and US-12 comparison', () => {
  it('calculates totals on the server and refuses a blocked supplier', async () => {
    const blocked = (await GET(`${S}/Suppliers?$filter=state eq 'BLOCKED'`, carol)).data.value[0]
    await rejects(POST(`${S}/SupplierQuotations`, {
      supplier_ID: blocked.ID, validUntil: '2030-12-31', currency_code: 'INR', deliveryDays: 5,
      items: [{ material_ID: 'a1000000-0000-4000-8000-000000000001', quantity: 1, unitPrice: 100 }]
    }, carol), /blocked/)
  })
  it('lists ranked offers with an unusual price and certification flags', async () => {
    const { data } = await GET(`${S}/compareQuotations(materialNo='RM-1001')`, bob)
    assert.ok(data.offers.length >= 3)
    assert.ok(data.offers.some(o => o.unusualPrice))
    assert.ok(data.offers.some(o => o.certificationOk === false))
    assert.equal(data.offers[0].rank, 1)
  })
})

describe('US-11 CSV import', () => {
  const header = 'quotationRef,supplierNo,materialNo,quantity,unitPrice,currency,deliveryDays,validUntil'
  const csv = [header,
    'R1,S-1001,RM-1001,100,"1,150",INR,5,2030-12-31',                // "1,150" is not a number -> error
    'R2,S-1001,RM-1001,100,1150,INR,5,2030-12-31',
    'R2,S-1001,RM-1002,50,470,INR,5,2030-12-31',
    'R2,S-1001,RM-1002,50,470,INR,5,2030-12-31',                     // duplicate row in the same file
    'R3,S-7777,RM-1001,10,10,INR,5,2030-12-31',                      // unknown supplier
    'R4,S-1001,RM-1001,-5,10,INR,5,2030-12-31',                      // negative quantity
    'R5,S-1001,RM-1001,5,10,INR,5,2020-01-01'                        // date in the past
  ].join('\n')

  it('imports valid rows, skips duplicates, reports every error with its row number', async () => {
    const { data } = await POST(`${S}/importQuotationsCsv`, { fileName: 'q.csv', content: csv }, carol)
    assert.equal(data.rows, 7); assert.equal(data.imported, 2); assert.equal(data.duplicates, 1); assert.equal(data.errors, 4)
    assert.match(data.messages.join('|'), /Row 2: unitPrice/); assert.match(data.messages.join('|'), /Row 6: unknown supplier S-7777/)
    const q = await cds.run(SELECT.one.from('smartprocure.SupplierQuotations').where({ quotationNo: 'CSV-R2' }))
    assert.equal(Number(q.totalAmount), 100 * 1150 + 50 * 470); assert.equal(q.source, 'CSV')
  })
  it('re-uploading the same file imports nothing new', async () => {
    const { data } = await POST(`${S}/importQuotationsCsv`, { fileName: 'q.csv', content: csv }, carol)
    assert.equal(data.imported, 0)
    assert.match(data.messages.join('|'), /imported before/)
  })
  it('rejects a file with missing columns, an empty file and the wrong role', async () => {
    await rejects(POST(`${S}/importQuotationsCsv`, { content: 'a,b\n1,2' }, carol), /Missing column/)
    await rejects(POST(`${S}/importQuotationsCsv`, { content: '  ' }, carol), /empty/)
    await rejects(POST(`${S}/importQuotationsCsv`, { content: csv }, bob), /403/)
  })
  it('keeps an import history', async () => {
    const { data } = await GET(`${S}/IntegrationLogs?$filter=system eq 'CSV'`, carol)
    assert.ok(data.value.length >= 2)
  })
})
