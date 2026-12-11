/**
 * Colours for SVG charts, canvas and map layers, which can't use Tailwind classes.
 * Keep in step with the @theme tokens in app/globals.css.
 *
 * Semantics: blue is volume (requests, page views), green is healthy (2xx), amber is a
 * warning (4xx, slow), red is failure (5xx, errors). Nothing healthy is ever drawn red.
 */
export const CHART = {
  primary: '#5b8cff',
  success: '#2fbf71',
  warning: '#f5a524',
  error: '#f2555a',
  neutral: '#8a94a6',
  redirect: '#2dd4bf',
  grid: '#232a37',
  axis: '#8a94a6',
  surface: '#11151d',
} as const;
