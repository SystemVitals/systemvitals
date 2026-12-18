import { nextCronFire } from './cron';

export interface NextExpectedInput {
  schedule?: string | null;
  tz?: string | null;
  periodSeconds?: number | null;
  lastEventAt?: Date | null;
}

/** When the next ping is due: the next cron fire, or last event plus period. */
export function nextExpectedAt(check: NextExpectedInput): Date | null {
  const anchor = check.lastEventAt ?? null;
  if (check.schedule) {
    return nextCronFire(
      check.schedule,
      check.tz ?? 'UTC',
      anchor ?? new Date(),
    );
  }
  if (check.periodSeconds != null && anchor) {
    return new Date(anchor.getTime() + check.periodSeconds * 1000);
  }
  return null;
}
