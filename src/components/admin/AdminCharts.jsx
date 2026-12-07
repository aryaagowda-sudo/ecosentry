import React, { useState } from 'react'

export function TrafficTimelineChart({ data = [] }) {
  const [hoveredIdx, setHoveredIdx] = useState(null)

  if (!data || data.length === 0) {
    return (
      <div className="adm-empty-chart">
        No traffic observations recorded for this range yet. Visit pages on the live site to populate real timeline data.
      </div>
    )
  }

  const width = 640
  const height = 210
  const padL = 38
  const padR = 16
  const padT = 18
  const padB = 28
  const innerW = width - padL - padR
  const innerH = height - padT - padB

  const maxVal = Math.max(1, ...data.map((d) => Math.max(d.page_views || 0, d.unique_visitors || 0)))
  const stepX = data.length > 1 ? innerW / (data.length - 1) : innerW / 2

  const ptsViews = data.map((d, i) => ({
    x: padL + (data.length > 1 ? i * stepX : innerW / 2),
    y: padT + innerH - ((d.page_views || 0) / maxVal) * innerH,
    ...d,
  }))

  const ptsVisitors = data.map((d, i) => ({
    x: padL + (data.length > 1 ? i * stepX : innerW / 2),
    y: padT + innerH - ((d.unique_visitors || 0) / maxVal) * innerH,
    ...d,
  }))

  const lineViews = ptsViews.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ')
  const areaViews = `${lineViews} L ${ptsViews[ptsViews.length - 1].x} ${padT + innerH} L ${ptsViews[0].x} ${padT + innerH} Z`
  const lineVisitors = ptsVisitors.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ')

  return (
    <div className="adm-chart-wrap">
      <svg viewBox={`0 0 ${width} ${height}`} className="adm-svg-chart" role="img" aria-label="Traffic timeline chart">
        <defs>
          <linearGradient id="admViewsGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--adm-accent)" stopOpacity="0.28" />
            <stop offset="100%" stopColor="var(--adm-accent)" stopOpacity="0.02" />
          </linearGradient>
        </defs>

        {[0, 0.5, 1].map((ratio) => {
          const y = padT + innerH - ratio * innerH
          const val = Math.round(ratio * maxVal)
          return (
            <g key={ratio}>
              <line x1={padL} y1={y} x2={width - padR} y2={y} stroke="var(--adm-border)" strokeDasharray="3 3" />
              <text x={padL - 8} y={y + 4} textAnchor="end" fontSize="10" fill="var(--adm-muted)">
                {val}
              </text>
            </g>
          )
        })}

        {data.length > 1 && <path d={areaViews} fill="url(#admViewsGrad)" />}
        {data.length > 1 && <path d={lineViews} fill="none" stroke="var(--adm-accent)" strokeWidth="2.2" />}
        {data.length > 1 && <path d={lineVisitors} fill="none" stroke="#3b82f6" strokeWidth="1.8" strokeDasharray="4 3" />}

        {ptsViews.map((p, idx) => (
          <g key={p.date} onMouseEnter={() => setHoveredIdx(idx)} onMouseLeave={() => setHoveredIdx(null)} style={{ cursor: 'pointer' }}>
            <circle cx={p.x} cy={p.y} r={hoveredIdx === idx ? 5 : 3.2} fill="var(--adm-accent)" />
            <circle cx={ptsVisitors[idx].x} cy={ptsVisitors[idx].y} r={hoveredIdx === idx ? 4.5 : 2.8} fill="#3b82f6" />
            <text x={p.x} y={height - 8} textAnchor="middle" fontSize="10" fill="var(--adm-muted)">
              {p.date.slice(5)}
            </text>
          </g>
        ))}
      </svg>

      <div className="adm-chart-legend">
        <span><i style={{ background: 'var(--adm-accent)' }} /> Page Views</span>
        <span><i style={{ background: '#3b82f6' }} /> Unique Visitors</span>
        {hoveredIdx !== null && ptsViews[hoveredIdx] && (
          <span className="adm-chart-tooltip">
            {ptsViews[hoveredIdx].date}: <strong>{ptsViews[hoveredIdx].page_views}</strong> views,{' '}
            <strong>{ptsViews[hoveredIdx].unique_visitors}</strong> unique
          </span>
        )}
      </div>
    </div>
  )
}

export function HorizontalBarList({ items = [], labelKey = 'name', valueKey = 'count', emptyText = 'No data recorded yet.' }) {
  if (!items || items.length === 0) {
    return <div className="adm-empty-inline">{emptyText}</div>
  }
  const maxVal = Math.max(1, ...items.map((item) => Number(item[valueKey]) || 0))
  return (
    <div className="adm-bar-list">
      {items.map((item, idx) => {
        const val = Number(item[valueKey]) || 0
        const pct = Math.round((val / maxVal) * 100)
        return (
          <div key={`${item[labelKey]}-${idx}`} className="adm-bar-row">
            <div className="adm-bar-meta">
              <span className="adm-bar-label">{item[labelKey]}</span>
              <span className="adm-bar-val">{val}</span>
            </div>
            <div className="adm-bar-track">
              <div className="adm-bar-fill" style={{ width: `${pct}%` }} />
            </div>
          </div>
        )
      })}
    </div>
  )
}
