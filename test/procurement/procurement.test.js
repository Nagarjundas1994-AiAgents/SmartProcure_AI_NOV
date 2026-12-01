import cds from '@sap/cds';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

const { GET, POST } = cds.test(import.meta.dirname + '/../..', '--with-mocks');
const as = n => ({ auth: { username: n, password: n } });
const P = '/odata/v4/procurement';
const rejects = (p, re) => assert.rejects(p, e => re.test(`${e.code} ${e.message} ${JSON.stringify(e.response?.data ?? '')}`));

const MAT_STEEL = 'a1000000-0000-4000-8000-000000000001';
const PR1 = 'b1000000-0000-4000-8000-000000000001';
const PR2 = 'b1000000-0000-4000-8000-000000000002';
const PR3 = 'b1000000-0000-4000-8000-000000000003';
const PR4 = 'b1000000-0000-4000-8000-000000000004';
const PO1 = 'f1000000-0000-4000-8000-000000000001';
const IT1 = 'f1000000-0000-4000-8000-0000000000a1';

describe('US-01 create a purchase request', () => {
    const body = (title = 'Safety gloves') => ({
        title,
        justification: 'Workshop',
        items: [{ material_ID: MAT_STEEL, quantity: 10 }]
    });

    it('creates with generated number, status SUBMITTED, approver and totals', async () => {
        const { data } = await POST(`${P}/PurchaseRequests`, body(), as('alice'));
        assert.match(data.requestNo, /^PR-\d{4}-0006$/);
        assert.equal(data.status, 'SUBMITTED');
        assert.equal(data.approver_ID, 'e1000000-0000-4000-8000-000000000002');
        assert.equal(Number(data.totalAmount), 12000); // 10 x standard price 1200
        assert.equal(Number(data.items[0].netAmount), 12000);
        assert.equal(data.items[0].unit, 'KG');
    });

    it('writes an audit row', async () => {
        const rows = await cds.run(SELECT.from('smartprocure.AuditLogs')
            .where({ action: 'CREATE', entityKey: 'PR-2026-0006' }));
        assert.equal(rows.length, 1);
        assert.equal(rows[0].actor, 'alice');
    });

    it('rejects a request without items', async () => {
        await rejects(POST(`${P}/PurchaseRequests`, { title: 'Empty' }, as('alice')), /at least one item/);
    });

    it('rejects quantity 0', async () => {
        await rejects(POST(`${P}/PurchaseRequests`, { title: 'Zero', items: [{ material_ID: MAT_STEEL, quantity: 0 }] }, as('alice')), /quantity/);
    });

    it('rejects a duplicate title from the same employee', async () => {
        await POST(`${P}/PurchaseRequests`, body('Duplicate me'), as('alice'));
        await rejects(POST(`${P}/PurchaseRequests`, body('  duplicate ME '), as('alice')), /Duplicate request/);
    });

    it('does not let a warehouse employee create requests (403)', async () => {
        await rejects(POST(`${P}/PurchaseRequests`, body('By dave'), as('dave')), /403/);
    });
});

describe('US-02 view requests (row-level security)', () => {
    it('employee sees only own requests', async () => {
        const { data } = await GET(`${P}/PurchaseRequests?$select=requestNo`, as('alice'));
        assert.ok(data.value.length >= 4);
        assert.ok(data.value.every(r => r.requestNo !== 'PR-2026-0003'));
    });

    it('employee cannot read the items of another employee', async () => {
        const { data } = await GET(`${P}/PurchaseRequestItems?$select=request_ID`, as('erin'));
        assert.ok(data.value.length >= 1);
        assert.ok(data.value.every(i => i.request_ID === PR3));
    });

    it('officer sees everything; anonymous gets 401', async () => {
        const { data } = await GET(`${P}/PurchaseRequests?$count=true&$top=0`, as('carol'));
        assert.ok(data['@odata.count'] >= 5);
        await rejects(GET(`${P}/PurchaseRequests`), /401/);
    });
});

describe('US-03 approval workflow', () => {
    const act = (id, action, who, comment) =>
        POST(`${P}/PurchaseRequests(${id})/ProcurementService.${action}`, { comment }, as(who));

    it('only the assigned manager approves; history and audit are written', async () => {
        const { data: pending } = await GET(`${P}/pendingApprovals()`, as('bob'));
        assert.ok(pending.value.some(r => r.requestNo === 'PR-2026-0001'));

        await rejects(act(PR1, 'approveRequest', 'frank'), /assigned approver/); // manager, but not alice's
        await rejects(act(PR1, 'approveRequest', 'alice'), /403/);              // employees have no approval right

        const { data } = await act(PR1, 'approveRequest', 'bob', 'Needed for line 3');
        assert.equal(data.status, 'APPROVED');

        const { data: hist } = await GET(`${P}/PurchaseApprovals?$filter=request_ID eq ${PR1}`, as('bob'));
        assert.equal(hist.value[0].decision, 'APPROVED');

        const rows = await cds.run(SELECT.from('smartprocure.AuditLogs')
            .where({ action: 'APPROVED', entityKey: 'PR-2026-0001' }));
        assert.equal(rows[0].actor, 'bob');
    });

    it('rejection needs a comment', async () => {
        await rejects(act(PR2, 'rejectRequest', 'bob'), /comment is mandatory/);
        const { data } = await act(PR2, 'rejectRequest', 'bob', 'Stock is sufficient');
        assert.equal(data.status, 'REJECTED');
    });

    it('enforces the approval limit', async () => {
        await rejects(act(PR3, 'approveRequest', 'frank'), /exceeds your approval limit/);
    });

    it('cannot decide twice', async () => {
        await rejects(act(PR4, 'approveRequest', 'bob'), /only SUBMITTED/);
    });

    it('nobody decides their own request', async () => {
        const own = 'b1000000-0000-4000-8000-000000000099';
        await cds.run(INSERT.into('smartprocure.PurchaseRequests').entries({
            ID: own, requestNo: 'PR-2026-0099', title: 'Bobs own request',
            requester_ID: 'e1000000-0000-4000-8000-000000000002',
            approver_ID: 'e1000000-0000-4000-8000-000000000002',
            status: 'SUBMITTED', totalAmount: 100
        }));
        await rejects(act(own, 'approveRequest', 'bob'), /cannot decide your own request/);
    });
});

describe('US-04 purchase orders', () => {
    it('creates an order from an approved request and a valid quotation', async () => {
        const q = 'c1000000-0000-4000-8000-000000000001'; // QT-1001, belongs to PR1
        await rejects(POST(`${P}/PurchaseRequests(${PR1})/ProcurementService.createPurchaseOrder`, { quotation: q }, as('bob')), /403/);

        const { data } = await POST(`${P}/PurchaseRequests(${PR1})/ProcurementService.createPurchaseOrder`, { quotation: q }, as('carol'));
        assert.equal(data.status, 'CREATED');
        assert.equal(data.poNumber, '4500000005');
        assert.equal(Number(data.totalAmount), 238000);

        const { data: pr } = await GET(`${P}/PurchaseRequests(${PR1})`, as('carol'));
        assert.equal(pr.status, 'ORDERED');

        const rows = await cds.run(SELECT.from('smartprocure.AuditLogs')
            .where({ action: 'CREATE_PO', entityKey: '4500000005' }));
        assert.equal(rows[0].actor, 'carol');
    });

    it('refuses an order for a request that is not approved', async () => {
        await rejects(POST(`${P}/PurchaseRequests(${PR3})/ProcurementService.createPurchaseOrder`, {
            quotation: 'c1000000-0000-4000-8000-000000000001'
        }, as('carol')), /only APPROVED/);
    });
});

describe('US-05 goods receipts', () => {
    it('records a receipt and updates the received quantity', async () => {
        const { data } = await POST(`${P}/GoodsReceipts`, { order_ID: PO1, item_ID: IT1, quantity: 100 }, as('dave'));
        assert.match(data.grNumber, /^GR-\d{4}-0003$/);
        assert.equal(data.receivedBy, 'dave');

        const { data: item } = await GET(`${P}/PurchaseOrderItems(${IT1})`, as('dave'));
        assert.equal(Number(item.receivedQty), 200);
    });

    it('rejects over-delivery', async () => {
        await rejects(POST(`${P}/GoodsReceipts`, { order_ID: PO1, item_ID: IT1, quantity: 301 }, as('dave')), /Over-delivery/);
    });

    it('closes the delivery when everything has arrived', async () => {
        await POST(`${P}/GoodsReceipts`, { order_ID: PO1, item_ID: IT1, quantity: 300 }, as('dave'));
        const { data } = await GET(`${P}/PurchaseOrders(${PO1})`, as('dave'));
        assert.equal(data.status, 'DELIVERED');
    });

    it('only warehouse employees may post receipts', async () => {
        await rejects(POST(`${P}/GoodsReceipts`, {
            order_ID: 'f1000000-0000-4000-8000-000000000002',
            item_ID: 'f1000000-0000-4000-8000-0000000000a2',
            quantity: 1
        }, as('carol')), /403/);
    });
});

describe('agent proposal seam', () => {
    const PR = 'b1000000-0000-4000-8000-000000000098';
    const PROPOSAL = 'b3000000-0000-4000-8000-000000000001';
    const DISMISS = 'b3000000-0000-4000-8000-000000000002';

    it('a manager confirms a proposal with their own rules', async () => {
        await cds.run(INSERT.into('smartprocure.PurchaseRequests').entries({
            ID: PR, requestNo: 'PR-2026-0098', title: 'Proposed request',
            requester_ID: 'e1000000-0000-4000-8000-000000000001',
            approver_ID: 'e1000000-0000-4000-8000-000000000002',
            status: 'SUBMITTED', totalAmount: 5000
        }));
        await cds.run(INSERT.into('smartprocure.AIRecommendations').entries({
            ID: PROPOSAL, kind: 'ACTION_PROPOSAL', subject: 'PR-2026-0098', request_ID: PR,
            status: 'PENDING', payload: JSON.stringify({ decision: 'APPROVED', comment: 'Looks fine' })
        }));

        await rejects(POST(`${P}/confirmProposal`, { proposalId: PROPOSAL }, as('alice')), /403/);

        const { data } = await POST(`${P}/confirmProposal`, { proposalId: PROPOSAL }, as('bob'));
        assert.equal(data.status, 'APPROVED');

        const row = await cds.run(SELECT.one.from('smartprocure.AIRecommendations').where({ ID: PROPOSAL }));
        assert.equal(row.status, 'CONFIRMED');
        await rejects(POST(`${P}/confirmProposal`, { proposalId: PROPOSAL }, as('bob')), /already CONFIRMED/);
    });

    it('a manager can dismiss a proposal without changing the request', async () => {
        await cds.run(INSERT.into('smartprocure.AIRecommendations').entries({
            ID: DISMISS, kind: 'ACTION_PROPOSAL', subject: 'PR-2026-0098', request_ID: PR,
            status: 'PENDING', payload: JSON.stringify({ decision: 'REJECTED', comment: 'Budget' })
        }));

        const { data } = await POST(`${P}/dismissProposal`, { proposalId: DISMISS }, as('bob'));
        assert.equal(data.value, 'dismissed');

        const row = await cds.run(SELECT.one.from('smartprocure.AIRecommendations').where({ ID: DISMISS }));
        assert.equal(row.status, 'DISMISSED');
        await rejects(POST(`${P}/confirmProposal`, { proposalId: DISMISS }, as('bob')), /already DISMISSED/);
    });
});

describe('read functions and the portal seam', () => {
    it('requestStatus is row-level protected', async () => {
        const { data } = await GET(`${P}/requestStatus(requestNo='PR-2026-0001')`, as('alice'));
        assert.equal(data.status, 'ORDERED'); // approved, then ordered by US-04
        assert.equal(data.latestDecision, 'APPROVED');
        assert.equal(data.decidedBy, 'Bob Menon');

        await rejects(GET(`${P}/requestStatus(requestNo='PR-2026-0003')`, as('alice')), /not found/);
        const { data: own } = await GET(`${P}/requestStatus(requestNo='PR-2026-0003')`, as('erin'));
        assert.equal(own.requestNo, 'PR-2026-0003');
    });

    it('orderStatus and delayedOrders report progress and delay', async () => {
        const { data: po } = await GET(`${P}/orderStatus(poNumber='4500000001')`, as('carol'));
        assert.equal(po.poNumber, '4500000001');
        assert.equal(po.delayed, false);
        assert.equal(Number(po.receivedPercent), 100);

        const { data: late } = await GET(`${P}/delayedOrders()`, as('carol'));
        assert.ok(late.value.some(o => o.poNumber === '4500000002'));
        assert.ok(late.value.every(o => o.delayDays > 0));
    });

    it('summary counts the seed and test traffic', async () => {
        const { data } = await GET(`${P}/summary()`, as('carol'));
        assert.ok(data.requestsRejected >= 2);
        assert.ok(data.requestsOrdered >= 2);
        assert.ok(data.openOrders >= 1);
        assert.ok(data.receiptsLast30Days >= 1);
    });

    it('updateDeliveryStatus stores the portal value and audits it', async () => {
        const { data } = await POST(`${P}/updateDeliveryStatus`, {
            poNumber: '4500000002', deliveryStatus: 'IN_TRANSIT', promisedDate: '2026-12-24'
        }, as('carol'));
        assert.equal(data.value, '4500000002: IN_TRANSIT');

        const { data: po } = await GET(`${P}/orderStatus(poNumber='4500000002')`, as('carol'));
        assert.equal(po.deliveryStatus, 'IN_TRANSIT');
        assert.equal(po.promisedDate, '2026-12-24');

        await rejects(POST(`${P}/updateDeliveryStatus`, { poNumber: '4500009999', deliveryStatus: 'X' }, as('carol')), /not found/);
        await rejects(POST(`${P}/updateDeliveryStatus`, { poNumber: '4500000002', deliveryStatus: 'X' }, as('bob')), /403/);
    });
});
