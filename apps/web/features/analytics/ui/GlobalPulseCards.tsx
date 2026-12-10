type GlobalPulseCardsProps = {
  pageViews: number;
  uniqueVisitors: number;
  uniqueSessions: number;
};

const formatCompact = (value: number) =>
  Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(value);

/** Headline RUM counts for the timeframe. Every value comes straight from /rum/overview. */
export function GlobalPulseCards({ pageViews, uniqueVisitors, uniqueSessions }: GlobalPulseCardsProps) {
  const pagesPerSession = uniqueSessions > 0 ? (pageViews / uniqueSessions).toFixed(1) : '0';

  const cards = [
    { label: 'Page Views', value: formatCompact(pageViews) },
    { label: 'Sessions', value: formatCompact(uniqueSessions) },
    { label: 'Unique Visitors', value: formatCompact(uniqueVisitors) },
    { label: 'Pages per Session', value: pagesPerSession },
  ];

  return (
    <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 sm:gap-6">
      {cards.map((card) => (
        <div key={card.label} className="bg-[#131313] p-4 sm:p-6 border border-[#242424]">
          <span className="block mb-4 text-[10px] uppercase tracking-[0.2em] text-zinc-400 font-bold">{card.label}</span>
          <span className="text-4xl font-mono font-bold text-white tracking-tighter">{card.value}</span>
        </div>
      ))}
    </section>
  );
}
