'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { ROUTES } from '@/shared/routes/routes';
import { BUTTON, PageContainer } from '@/shared/ui/Page';
import { Invoice, billingService, formatRupees } from '../api/billing.service';

const day = (iso: string) =>
  new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' });

function Party({ heading, p }: { heading: string; p: Invoice['seller'] | Invoice['buyer'] }) {
  return (
    <div>
      <p className="text-xs uppercase tracking-wide text-secondary">{heading}</p>
      <p className="mt-1 font-medium text-on-surface">{p.name}</p>
      {'email' in p && p.email ? <p className="text-sm text-secondary">{p.email}</p> : null}
      {p.address ? <p className="text-sm text-secondary whitespace-pre-line">{p.address}</p> : null}
      {p.gstin ? <p className="text-sm text-secondary">GSTIN {p.gstin}</p> : null}
      {p.stateCode ? <p className="text-sm text-secondary">State code {p.stateCode}</p> : null}
    </div>
  );
}

/** An issued invoice, as stored (it never changes). Print it, or save it as PDF from the print dialog. */
export function InvoiceView({ number }: { number: string }) {
  const q = useQuery({ queryKey: ['billing', 'invoice', number], queryFn: () => billingService.invoice(number) });

  if (q.isLoading) return <PageContainer>Loading…</PageContainer>;
  if (q.isError || !q.data) {
    return (
      <PageContainer>
        <p className="text-sm text-error">This invoice doesn&apos;t exist or isn&apos;t yours.</p>
        <Link href={ROUTES.dashboard.billing} className="text-sm text-primary hover:underline">
          Back to billing
        </Link>
      </PageContainer>
    );
  }
  const inv = q.data;
  const rows: Array<[string, number]> = [['Taxable value', inv.taxablePaise]];
  if (inv.cgstPaise) rows.push(['CGST 9%', inv.cgstPaise]);
  if (inv.sgstPaise) rows.push(['SGST 9%', inv.sgstPaise]);
  if (inv.igstPaise) rows.push(['IGST 18%', inv.igstPaise]);

  return (
    <PageContainer className="max-w-3xl">
      <div className="flex items-center justify-between print:hidden">
        <Link href={ROUTES.dashboard.billing} className="text-sm text-primary hover:underline">
          ← Billing
        </Link>
        <button type="button" className={BUTTON.secondary} onClick={() => window.print()}>
          Print or save as PDF
        </button>
      </div>

      <article
        aria-label={`Invoice ${inv.number}`}
        className="rounded-xl border border-outline-variant bg-surface p-6 sm:p-8 space-y-8 print:border-0 print:p-0"
      >
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold text-on-surface">{inv.taxInvoice ? 'Tax invoice' : 'Invoice'}</h1>
            <p className="mt-1 font-mono text-sm text-secondary">{inv.number}</p>
          </div>
          <div className="text-right text-sm text-secondary">
            <p>Issued {day(inv.issuedAt)}</p>
            <p>Paid</p>
          </div>
        </header>

        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
          <Party heading="From" p={inv.seller} />
          <Party heading="Billed to" p={inv.buyer} />
        </div>

        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-outline-variant text-left text-xs text-secondary">
              <th className="py-2 font-medium">Description</th>
              <th className="py-2 text-right font-medium">Amount</th>
            </tr>
          </thead>
          <tbody>
            <tr className="border-b border-outline-variant/50">
              <td className="py-3">
                <p className="text-on-surface">{inv.description}</p>
                <p className="text-xs text-secondary">
                  {day(inv.periodStart)} – {day(inv.periodEnd)}
                </p>
              </td>
              <td className="py-3 text-right tabular-nums">{formatRupees(inv.taxablePaise)}</td>
            </tr>
            {rows.slice(1).map(([label, paise]) => (
              <tr key={label}>
                <td className="py-1 text-right text-secondary">{label}</td>
                <td className="py-1 text-right tabular-nums">{formatRupees(paise)}</td>
              </tr>
            ))}
            <tr className="border-t border-outline-variant">
              <td className="py-2 text-right font-semibold text-on-surface">Total paid</td>
              <td className="py-2 text-right font-semibold tabular-nums text-on-surface">{formatRupees(inv.totalPaise)}</td>
            </tr>
          </tbody>
        </table>

        <p className="text-xs text-secondary">
          {inv.taxInvoice
            ? 'Prices include GST at 18% (SAC 998315). Supply is not subject to reverse charge.'
            : 'The seller is not registered under GST; no GST is charged.'}
        </p>
      </article>
    </PageContainer>
  );
}
