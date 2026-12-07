export const fmtDate = (v?: string | null) =>
  v ? new Date(v).toLocaleDateString('en-GB', { year: 'numeric', month: 'short', day: '2-digit' }) : '—';
export const fmtDateTime = (v?: string | null) =>
  v ? new Date(v).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : '—';
export const label = (s?: string | null) =>
  s
    ? s
        .replace(/_/g, ' ')
        .toLowerCase()
        .replace(/^\w/, (c) => c.toUpperCase())
    : '—';
export function statusTone(s?: string | null): 'neutral' | 'info' | 'success' | 'warning' | 'danger' {
  if (!s) return 'neutral';
  if (['APPROVED', 'LOCKED', 'ACCEPTED', 'CLEAN', 'INCLUDED', 'ACTIVE'].includes(s)) return 'success';
  if (['RETURNED', 'REJECTED', 'QUARANTINED', 'EXCLUDED', 'ERROR'].includes(s)) return 'danger';
  if (
    ['PENDING_APPROVAL', 'IN_REVIEW', 'REVIEW', 'SUBMITTED', 'PENDING', 'CALIBRATION', 'CALIBRATED'].includes(
      s,
    )
  )
    return 'warning';
  if (['DRAFT', 'DATA_COLLECTION', 'REVISED'].includes(s)) return 'info';
  return 'neutral';
}
