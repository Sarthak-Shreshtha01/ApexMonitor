import type { Metadata } from 'next';
import { InvoiceView } from '@/features/billing/ui/InvoiceView';

export const metadata: Metadata = {
  title: 'Invoice',
  description: 'A printable invoice for one payment.',
};

// Invoice numbers contain slashes (AM/26-27/000001), so the route catches every segment.
// Route params are a Promise in this Next.js version.
export default async function InvoicePage({ params }: { params: Promise<{ number: string[] }> }) {
  const { number } = await params;
  return <InvoiceView number={number.map(decodeURIComponent).join('/')} />;
}
