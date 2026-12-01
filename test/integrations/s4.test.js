import cds from '@sap/cds';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

process.env.S4_PAGE_SIZE = '2'; // 4 purchase orders in the mock -> 2 pages

const { GET, POST } = cds.test(import.meta.dirname + '/../..', '--with-mocks');
const as = n => ({ auth: { username: n, password: n } });
const P = '/odata/v4/procurement';
const logs = system => cds.run(SELECT.from('smartprocure.IntegrationLogs').where({ system }).orderBy('at desc'));

describe('US-06 S/4HANA integration (mock API, same contract)', () => {
    it('only procurement officers may synchronise', async () => {
        await assert.rejects(POST(`${P}/syncFromS4`, {}, as('bob')), /403/);
    });

    it('reads all pages, creates new orders, updates known ones, imports goods receipts', async () => {
        const { data } = await POST(`${P}/syncFromS4`, {}, as('carol'));
        assert.deepEqual(
            { read: data.read, created: data.created, updated: data.updated, receipts: data.receipts },
            { read: 4, created: 2, updated: 1, receipts: 2 }
        );

        const { data: po } = await GET(`${P}/PurchaseOrders?$filter=s4PoNumber eq '4500000011'&$expand=items`, as('carol'));
        assert.equal(po.value[0].items.length, 2);
        assert.equal(Number(po.value[0].totalAmount), 100 * 1190 + 50 * 480);

        const [log] = await logs('S4HANA');
        assert.equal(log.status, 'PARTIAL'); // PO 4500000013 has an unknown supplier
        assert.match(log.detail, /10109999/);
    });

    it('is idempotent: a second run creates nothing and imports no receipt twice', async () => {
        const { data } = await POST(`${P}/syncFromS4`, {}, as('carol'));
        assert.deepEqual(
            { created: data.created, updated: data.updated, receipts: data.receipts },
            { created: 0, updated: 3, receipts: 0 }
        );

        const { data: item } = await GET(`${P}/PurchaseOrderItems(f1000000-0000-4000-8000-0000000000a1)`, as('carol'));
        assert.equal(Number(item.receivedQty), 250); // 100 local + 150 from S/4, once
    });

    it('turns an S/4HANA outage into a 502 and a FAILED integration log', async () => {
        const s4 = await cds.connect.to('API_PURCHASEORDER_PROCESS_SRV');
        const original = s4.run;
        s4.run = async () => { throw new Error('connect ECONNREFUSED'); };
        try {
            await assert.rejects(POST(`${P}/syncFromS4`, {}, as('carol')), /502/);
        } finally {
            s4.run = original;
        }
        assert.equal((await logs('S4HANA'))[0].status, 'FAILED');
    });
});
