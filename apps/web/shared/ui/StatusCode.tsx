import { statusTone, TONE_TEXT_CLASS } from '@/shared/format/severity';

const DOT: Record<string, string> = {
  good: 'bg-success',
  warn: 'bg-warning',
  bad: 'bg-error',
  info: 'bg-primary',
  neutral: 'bg-muted',
};

/** An HTTP status with its colour: green 2xx, blue 3xx, amber 4xx, red 5xx. */
export function StatusCode({ code }: { code: number }) {
  const tone = statusTone(code);
  return (
    <span className={`inline-flex items-center gap-1.5 font-mono text-[13px] font-medium tabular-nums ${TONE_TEXT_CLASS[tone]}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${DOT[tone]}`} aria-hidden="true" />
      {code}
    </span>
  );
}
