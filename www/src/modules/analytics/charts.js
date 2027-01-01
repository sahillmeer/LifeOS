/**
 * LifeOS Client-Side SVG Chart Builders
 *
 * Lightweight, accessible, mobile-responsive SVG charts with zero external libraries.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

/**
 * Renders a responsive vertical SVG bar chart for daily/weekly/monthly trends.
 *
 * @param {Object} options
 * @param {Array<{ label: string, value: number, isCurrent?: boolean }>} options.buckets
 * @param {string} [options.unitSuffix='']
 * @param {string} [options.accentColor='var(--accent-primary)']
 * @param {string} [options.currentColor='var(--accent-success)']
 * @param {string} options.ariaLabel
 * @returns {SVGSVGElement}
 */
export function createSvgBarChart({
  buckets,
  unitSuffix = '',
  accentColor = 'var(--accent-primary)',
  currentColor = 'var(--accent-success)',
  ariaLabel,
}) {
  const width = 320;
  const height = 148;
  const padTop = 20;
  const padBottom = 24;
  const chartHeight = height - padTop - padBottom;

  const svg = svgEl('svg', {
    viewBox: `0 0 ${width} ${height}`,
    role: 'img',
    'aria-label': ariaLabel,
    style: 'width: 100%; height: auto; overflow: visible;',
  });

  // Subtle horizontal baseline & dashed mid/top gridlines
  for (const frac of [0, 0.5, 1]) {
    const y = padTop + chartHeight * (1 - frac);
    svg.append(
      svgEl('line', {
        x1: 4,
        y1: y,
        x2: width - 4,
        y2: y,
        stroke: 'var(--border-subtle)',
        'stroke-width': 1,
        'stroke-dasharray': frac === 0 ? 'none' : '3 4',
      })
    );
  }

  const count = Math.max(1, buckets.length);
  const maxVal = Math.max(1, ...buckets.map((b) => b.value));
  const slotWidth = (width - 8) / count;
  const barWidth = Math.min(28, Math.max(14, slotWidth * 0.54));

  buckets.forEach((bucket, index) => {
    const cx = 4 + slotWidth * index + slotWidth / 2;
    const x = cx - barWidth / 2;
    const barH = bucket.value > 0 ? Math.max(7, (bucket.value / maxVal) * chartHeight) : 3;
    const y = padTop + chartHeight - barH;
    const fill = bucket.value === 0
      ? 'var(--bg-surface-interactive)'
      : bucket.isCurrent
        ? currentColor
        : accentColor;
    const fillOpacity = bucket.value === 0 ? 0.72 : bucket.isCurrent ? 1 : 0.72;

    const bar = svgEl('rect', {
      x,
      y,
      width: barWidth,
      height: barH,
      rx: Math.min(6, barWidth / 2),
      fill,
      'fill-opacity': fillOpacity,
      class: bucket.value > 0 ? 'insight-bar' : '',
      style: bucket.value > 0
        ? `animation-delay: ${Math.min(index * 30, 180)}ms;`
        : '',
    });
    svg.append(bar);

    if (bucket.value > 0) {
      const valText = svgEl('text', {
        x: cx,
        y: y - 6,
        'text-anchor': 'middle',
        fill: bucket.isCurrent ? 'var(--text-primary)' : 'var(--text-secondary)',
        'font-size': 10,
        'font-weight': bucket.isCurrent ? 700 : 600,
      });
      valText.textContent = `${bucket.value}${unitSuffix}`;
      svg.append(valText);
    }

    const labelText = svgEl('text', {
      x: cx,
      y: height - 6,
      'text-anchor': 'middle',
      fill: bucket.isCurrent ? 'var(--text-primary)' : 'var(--text-muted)',
      'font-size': 10,
      'font-weight': bucket.isCurrent ? 700 : 500,
    });
    labelText.textContent = bucket.label;
    svg.append(labelText);
  });

  return svg;
}

/**
 * Renders a compact SVG donut ring chart for multi-category distributions.
 *
 * @param {Object} options
 * @param {Array<{ label: string, value: number, color: string }>} options.segments
 * @param {string} options.centerLabel
 * @param {string} options.centerSublabel
 * @param {string} options.ariaLabel
 * @returns {SVGSVGElement}
 */
export function createSvgDonutChart({ segments, centerLabel, centerSublabel, ariaLabel }) {
  const size = 124;
  const strokeWidth = 12;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const positiveSegments = segments.filter((s) => s.value > 0);
  const total = positiveSegments.reduce((sum, s) => sum + s.value, 0);
  const gap = positiveSegments.length > 1 ? 2.5 : 0;

  const svg = svgEl('svg', {
    viewBox: `0 0 ${size} ${size}`,
    width: size,
    height: size,
    role: 'img',
    'aria-label': ariaLabel,
    style: 'flex-shrink: 0;',
  });

  svg.append(
    svgEl('circle', {
      cx: size / 2,
      cy: size / 2,
      r: radius,
      fill: 'none',
      stroke: 'var(--bg-surface-interactive)',
      'stroke-width': strokeWidth,
    })
  );

  if (total > 0) {
    let offset = 0;
    for (const seg of positiveSegments) {
      const rawLen = (seg.value / total) * circumference;
      const segLen = Math.max(2, rawLen - gap);
      svg.append(
        svgEl('circle', {
          cx: size / 2,
          cy: size / 2,
          r: radius,
          fill: 'none',
          stroke: seg.color,
          'stroke-width': strokeWidth,
          'stroke-linecap': positiveSegments.length === 1 ? 'round' : 'butt',
          'stroke-dasharray': `${segLen} ${circumference - segLen}`,
          'stroke-dashoffset': -offset,
          transform: `rotate(-90 ${size / 2} ${size / 2})`,
          class: 'insight-donut-seg',
        })
      );
      offset += rawLen;
    }
  }

  const mainText = svgEl('text', {
    x: size / 2,
    y: size / 2 - 2,
    'text-anchor': 'middle',
    fill: 'var(--text-primary)',
    'font-size': 16,
    'font-weight': 700,
    style: 'font-variant-numeric: tabular-nums;',
  });
  mainText.textContent = centerLabel;
  svg.append(mainText);

  const subText = svgEl('text', {
    x: size / 2,
    y: size / 2 + 13,
    'text-anchor': 'middle',
    fill: 'var(--text-muted)',
    'font-size': 9.5,
  });
  subText.textContent = centerSublabel;
  svg.append(subText);

  return svg;
}

/**
 * Renders a compact circular progress ring for single KPI metrics.
 * Displays `—` when `percent` is `null` so missing denominators never show as 0%.
 *
 * @param {Object} options
 * @param {number | null} options.percent
 * @param {string} [options.color='var(--accent-primary)']
 * @param {number} [options.size=52]
 * @param {string} options.ariaLabel
 * @returns {SVGSVGElement}
 */
export function createSvgProgressRing({
  percent,
  color = 'var(--accent-primary)',
  size = 52,
  ariaLabel,
}) {
  const strokeWidth = 5;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const hasValue = typeof percent === 'number' && Number.isFinite(percent);
  const clamped = hasValue ? Math.max(0, Math.min(100, percent)) : 0;
  const dashLen = (clamped / 100) * circumference;

  const svg = svgEl('svg', {
    viewBox: `0 0 ${size} ${size}`,
    width: size,
    height: size,
    role: 'img',
    'aria-label': ariaLabel,
    style: 'flex-shrink: 0;',
  });

  svg.append(
    svgEl('circle', {
      cx: size / 2,
      cy: size / 2,
      r: radius,
      fill: 'none',
      stroke: 'var(--bg-surface-interactive)',
      'stroke-width': strokeWidth,
    })
  );

  if (hasValue && clamped > 0) {
    svg.append(
      svgEl('circle', {
        cx: size / 2,
        cy: size / 2,
        r: radius,
        fill: 'none',
        stroke: color,
        'stroke-width': strokeWidth,
        'stroke-linecap': 'round',
        'stroke-dasharray': `${dashLen} ${circumference - dashLen}`,
        transform: `rotate(-90 ${size / 2} ${size / 2})`,
        class: 'insight-ring-fill',
      })
    );
  }

  const label = svgEl('text', {
    x: size / 2,
    y: size / 2 + 4,
    'text-anchor': 'middle',
    fill: hasValue ? 'var(--text-primary)' : 'var(--text-muted)',
    'font-size': size >= 56 ? 12 : 11,
    'font-weight': 700,
    style: 'font-variant-numeric: tabular-nums;',
  });
  label.textContent = hasValue ? `${Math.round(clamped)}%` : '—';
  svg.append(label);

  return svg;
}
