/**
 * Colours for SVG charts, canvas and map layers, which can't use Tailwind classes.
 * Keep in step with the @theme tokens in app/globals.css.
 *
 * Semantics: blue is volume (requests, page views), green is healthy (2xx), amber is a
 * warning (4xx, slow), red is failure (5xx, errors). Nothing healthy is ever drawn red.
 */
export const CHART = {
  primary: '#52a8ff',
  success: '#45c486',
  warning: '#f5a524',
  error: '#ff6166',
  neutral: '#8f8f8f',
  redirect: '#3ecfb2',
  grid: '#1f1f1f',
  axis: '#8f8f8f',
  surface: '#0a0a0a',
} as const;

/** Categorical colours for series that are different things (countries, browsers), in order. Same as --color-chart-1…5. */
export const SERIES = ['#52a8ff', '#bf7af0', '#3ecfb2', '#f5a524', '#f75f8f'] as const;
