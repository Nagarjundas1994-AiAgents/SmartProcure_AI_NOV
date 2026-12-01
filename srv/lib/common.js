import cds from '@sap/cds';

const db = cds.entities('smartprocure');

/** Round a money value to two decimals. */
export const round2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

/** Local date as YYYY-MM-DD. */
export const today = () => new Date().toISOString().slice(0, 10);

/** Highest used number for a prefix, plus one, zero-padded. */
export function nextNumber(prefix, width, taken) {
    const max = taken
        .filter(v => typeof v === 'string' && v.startsWith(prefix))
        .map(v => parseInt(v.slice(prefix.length), 10))
        .filter(Number.isFinite)
        .reduce((a, b) => Math.max(a, b), 0);
    return prefix + String(max + 1).padStart(width, '0');
}

/** Append one audit row. Callers pass the request so the actor is the verified user. */
export async function audit(req, action, entity, entityKey, detail = '') {
    await INSERT.into(db.AuditLogs).entries({
        actor: req.user?.id ?? 'anonymous',
        channel: 'ODATA',
        action,
        entity,
        entityKey,
        detail
    });
}

/** Append one integration log row. Problems are stored as a JSON array. */
export async function integrationLog(system, operation, status, records, errors, detail = [], actor = 'system') {
    await INSERT.into(db.IntegrationLogs).entries({
        system,
        operation,
        status,
        records,
        errors,
        detail: JSON.stringify(detail),
        actor
    });
}
