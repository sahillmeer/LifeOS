/**
 * LifeOS Inline SVG Icon Library
 *
 * Self-contained 24x24 vector icons with zero external icon-font dependencies.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';

/** @type {Record<string, string[]>} */
const ICON_PATHS = {
  home: [
    'M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z',
  ],
  checkSquare: [
    'M9 11l3 3L22 4',
    'M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11',
  ],
  repeat: [
    'M17 1l4 4-4 4',
    'M3 11V9a4 4 0 0 1 4-4h14',
    'M7 23l-4-4 4-4',
    'M21 13v2a4 4 0 0 1-4 4H3',
  ],
  bookOpen: [
    'M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z',
    'M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z',
  ],
  target: [
    'M12 2a10 10 0 1 0 10 10',
    'M12 6a6 6 0 1 0 6 6',
    'M12 10a2 2 0 1 0 2 2',
  ],
  fileText: [
    'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z',
    'M14 2v6h6',
    'M16 13H8',
    'M16 17H8',
  ],
  barChart: [
    'M18 20V10',
    'M12 20V4',
    'M6 20v-6',
  ],
  moreHorizontal: [
    'M12 12m-1.2 0a1.2 1.2 0 1 0 2.4 0a1.2 1.2 0 1 0-2.4 0',
    'M19 12m-1.2 0a1.2 1.2 0 1 0 2.4 0a1.2 1.2 0 1 0-2.4 0',
    'M5 12m-1.2 0a1.2 1.2 0 1 0 2.4 0a1.2 1.2 0 1 0-2.4 0',
  ],
  shield: [
    'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z',
  ],
  download: [
    'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4',
    'M7 10l5 5 5-5',
    'M12 15V3',
  ],
  upload: [
    'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4',
    'M17 8l-5-5-5 5',
    'M12 3v12',
  ],
  sun: [
    'M12 12m-4 0a4 4 0 1 0 8 0a4 4 0 1 0-8 0',
    'M12 2v2',
    'M12 20v2',
    'M4.93 4.93l1.41 1.41',
    'M17.66 17.66l1.41 1.41',
    'M2 12h2',
    'M20 12h2',
    'M6.34 17.66l-1.41 1.41',
    'M19.07 4.93l-1.41 1.41',
  ],
  moon: [
    'M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z',
  ],
  plus: [
    'M12 5v14',
    'M5 12h14',
  ],
  x: [
    'M18 6L6 18',
    'M6 6l12 12',
  ],
  chevronRight: [
    'M9 18l6-6-6-6',
  ],
  database: [
    'M12 5c4.97 0 9-1.12 9-2.5S16.97 0 12 0 3 1.12 3 2.5 7.03 5 12 5z',
    'M3 5v14c0 1.38 4.03 2.5 9 2.5s9-1.12 9-2.5V5',
    'M3 12c0 1.38 4.03 2.5 9 2.5s9-1.12 9-2.5',
  ],
  check: [
    'M20 6 9 17l-5-5',
  ],
  trash: [
    'M3 6h18',
    'M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2',
    'M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6',
  ],
  edit: [
    'M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7',
    'M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z',
  ],
  archive: [
    'M21 8v13H3V8',
    'M1 3h22v5H1z',
    'M10 12h4',
  ],
  rotateCcw: [
    'M1 4v6h6',
    'M3.51 15a9 9 0 1 0 2.13-9.36L1 10',
  ],
  flame: [
    'M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z',
  ],
  calendar: [
    'M19 4H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2z',
    'M16 2v4',
    'M8 2v4',
    'M3 10h18',
  ],
  sliders: [
    'M4 21v-7',
    'M4 10V3',
    'M12 21v-9',
    'M12 8V3',
    'M20 21v-5',
    'M20 12V3',
    'M1 14h6',
    'M9 8h6',
    'M17 16h6',
  ],
  search: [
    'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z',
    'M21 21l-4.35-4.35',
  ],
  alertCircle: [
    'M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2z',
    'M12 8v4',
    'M12 16h.01',
  ],
  play: [
    'M5 3l14 9-14 9V3z',
  ],
  pause: [
    'M6 4h4v16H6z',
    'M14 4h4v16h-4z',
  ],
  clock: [
    'M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2z',
    'M12 6v6l4 2',
  ],
  pin: [
    'M12 17v5',
    'M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z',
  ],
  arrowUp: [
    'M12 19V5',
    'M5 12l7-7 7 7',
  ],
  arrowDown: [
    'M12 5v14',
    'M19 12l-7 7-7-7',
  ],
  chevronLeft: [
    'M15 18l-6-6 6-6',
  ],
  eye: [
    'M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z',
    'M12 12m-3 0a3 3 0 1 0 6 0a3 3 0 1 0-6 0',
  ],
};

/** @type {Record<string, string[]>} */
const FILLED_ICON_PATHS = {
  telegram: [
    'M21.94 4.28a1.1 1.1 0 0 0-1.15-.15L2.77 11.42a1.02 1.02 0 0 0 .06 1.91l4.46 1.49 1.66 5.15a.92.92 0 0 0 1.54.36l2.58-2.55 4.65 3.44a1.08 1.08 0 0 0 1.69-.64L22.28 5.38a1.1 1.1 0 0 0-.34-1.1zM9.26 14.37l8.22-5.13c.21-.13.42.16.25.33l-6.64 6.2-.26 2.94-1.57-4.34z',
  ],
};

/**
 * Renders an accessible decorative SVG icon element.
 * @param {string} name
 * @param {number} [size=22]
 * @returns {SVGSVGElement}
 */
export function createIcon(name, size = 22) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');

  if (Object.prototype.hasOwnProperty.call(FILLED_ICON_PATHS, name)) {
    svg.setAttribute('fill', 'currentColor');
    svg.setAttribute('stroke', 'none');
    for (const d of FILLED_ICON_PATHS[name]) {
      const path = document.createElementNS(SVG_NS, 'path');
      path.setAttribute('d', d);
      svg.append(path);
    }
    return svg;
  }

  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');

  const paths = ICON_PATHS[name] ?? ICON_PATHS.sparkles ?? ICON_PATHS.home;
  for (const d of paths) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }

  return svg;
}
