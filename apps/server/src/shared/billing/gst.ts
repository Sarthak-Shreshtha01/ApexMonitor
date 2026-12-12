/**
 * GST on a price that already includes it (18 % on SaaS, SAC 998315). All amounts in paise.
 * Same state (buyer's state code = seller's) → CGST 9 % + SGST 9 %; otherwise IGST 18 %.
 * Without a buyer state the place of supply is the seller's (B2C, no address on record).
 * A seller without a GSTIN charges no GST: the whole amount is the value.
 */
export const GST_RATE_PERCENT = 18;

export interface GstSplit {
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalPaise: number;
}

export function splitInclusiveGst(
  totalPaise: number,
  sellerStateCode: string | undefined,
  buyerStateCode: string | null | undefined,
): GstSplit {
  if (!sellerStateCode) return { taxablePaise: totalPaise, cgstPaise: 0, sgstPaise: 0, igstPaise: 0, totalPaise };
  const taxablePaise = Math.round((totalPaise * 100) / (100 + GST_RATE_PERCENT));
  const tax = totalPaise - taxablePaise;
  const intraState = !buyerStateCode || buyerStateCode === sellerStateCode;
  if (!intraState) return { taxablePaise, cgstPaise: 0, sgstPaise: 0, igstPaise: tax, totalPaise };
  const cgstPaise = Math.floor(tax / 2);
  return { taxablePaise, cgstPaise, sgstPaise: tax - cgstPaise, igstPaise: 0, totalPaise };
}

/** Indian financial year (April–March) of a moment, in IST: "2026-27". */
export function financialYear(at: Date): string {
  const ist = new Date(at.getTime() + 330 * 60_000); // IST is UTC+5:30, no DST
  const y = ist.getUTCFullYear();
  const start = ist.getUTCMonth() >= 3 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

/** "AM/26-27/000042": at most 16 characters, as GST rules require. */
export function invoiceNumber(prefix: string, fy: string, n: number): string {
  return `${prefix}/${fy.slice(2)}/${String(n).padStart(6, '0')}`;
}
