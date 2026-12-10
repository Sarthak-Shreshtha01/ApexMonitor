/**
 * Who runs this ApexMonitor instance, for the legal pages. Set at build time
 * (`NEXT_PUBLIC_OPERATOR_NAME`, `NEXT_PUBLIC_OPERATOR_CONTACT`); see docs/reference/configuration.md.
 */
export const OPERATOR = {
  name: process.env.NEXT_PUBLIC_OPERATOR_NAME || 'its operator',
  contact: process.env.NEXT_PUBLIC_OPERATOR_CONTACT || '',
  configured: Boolean(process.env.NEXT_PUBLIC_OPERATOR_NAME && process.env.NEXT_PUBLIC_OPERATOR_CONTACT),
};

/** Bump when the text changes. */
export const LEGAL_UPDATED = '11 December 2026';
