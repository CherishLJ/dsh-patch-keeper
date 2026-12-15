/** Human-readable one-line-per-patch summary shared by the CLI and the Host tool. */
export function formatSummary(summary) {
  return summary.items.map((entry) => {
    const upstream = entry.upstream
      ? ` · upstream ${entry.upstream.installed || '?'} → ${entry.upstream.state}${entry.upstream.cached ? ' (cached)' : ''}`
      : ''
    const gate = entry.action === 'skipped' ? ` [${entry.gate?.reason || 'gated'}]` : ''
    return `${entry.id}: ${entry.action} [${entry.state ?? '-'}]${upstream}${gate}${entry.detail ? ` — ${entry.detail}` : ''}`
  }).join('\n')
}