import cds from '@sap/cds'

/* Shared helpers (see handbook: srv/lib/common.js is referenced but its source is not published). */

export const round2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100

export const today = () => new Date().toISOString().slice(0, 10)

export const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000)

/** Highest used number + 1, padded to `width` digits. Production would use a database sequence. */
export const nextNumber = (prefix, width, used = []) => {
  const max = used.reduce((m, value) => {
    const n = Number(String(value ?? '').replace(/^.*?-/, ''))
    return Number.isFinite(n) && n > m ? n : m
  }, 0)
  return prefix + String(max + 1).padStart(width, '0')
}

/** Append-only audit row in the current transaction. */
export const audit = async (req, action, entity, entityKey, detail = '', channel = 'ODATA') => {
  const { AuditLogs } = cds.entities('smartprocure')
  await INSERT.into(AuditLogs).entries({
    at: new Date().toISOString(),
    actor: req?.user?.id ?? 'anonymous',
    channel,
    action,
    entity,
    entityKey: String(entityKey ?? ''),
    detail: typeof detail === 'string' ? detail : JSON.stringify(detail)
  })
}

/** One IntegrationLogs row per external-system run; messages are stored as JSON. */
export const integrationLog = async (system, operation, status, records, errors, messages, actor = 'job') => {
  const { IntegrationLogs } = cds.entities('smartprocure')
  await INSERT.into(IntegrationLogs).entries({
    at: new Date().toISOString(),
    system,
    operation,
    status,
    records: Number(records) || 0,
    errors: Number(errors) || 0,
    detail: JSON.stringify(messages ?? []),
    actor
  })
}
