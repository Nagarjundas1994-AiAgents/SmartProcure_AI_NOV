import cds from '@sap/cds';

/* Shared helpers (see handbook: srv/lib/common.js is referenced but its source is not published). */

/** Round a money value to two decimals. */
export const round2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

/** Local date as YYYY-MM-DD. */
export const today = () => new Date().toISOString().slice(0, 10);

/** Whole days between two dates (b - a). */
export const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);

/** Highest used number + 1, padded to `width` digits. Production would use a database sequence. */
export const nextNumber = (prefix, width, used = []) => {
    const max = used
        .filter(value => typeof value === 'string' && value.startsWith(prefix))
        .map(value => parseInt(value.slice(prefix.length), 10))
        .filter(Number.isFinite)
        .reduce((m, n) => Math.max(m, n), 0);
    return prefix + String(max + 1).padStart(width, '0');
};

/** Append-only audit row in the current transaction. */
export async function audit(req, action, entity, entityKey, detail = '', channel = 'ODATA') {
    const { AuditLogs } = cds.entities('smartprocure');
    await INSERT.into(AuditLogs).entries({
        at: new Date().toISOString(),
        actor: req?.user?.id ?? 'anonymous',
        channel,
        action,
        entity,
        entityKey: String(entityKey ?? ''),
        detail: typeof detail === 'string' ? detail : JSON.stringify(detail)
    });
}

/** One IntegrationLogs row per external-system run; messages are stored as JSON. */
export async function integrationLog(system, operation, status, records, errors, messages = [], actor = 'system') {
    const { IntegrationLogs } = cds.entities('smartprocure');
    await INSERT.into(IntegrationLogs).entries({
        at: new Date().toISOString(),
        system,
        operation,
        status,
        records: Number(records) || 0,
        errors: Number(errors) || 0,
        detail: JSON.stringify(messages ?? []),
        actor
    });
}
