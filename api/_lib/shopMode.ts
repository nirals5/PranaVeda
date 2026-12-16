// The shop's mode (KAN-68). SHOP_MODE=reserve is the Christmas reservations
// mode (shopReserve.ts): the website takes reservations, checkout is refused,
// and the apps get no products. Anything else is the normal shop.
//   SHOP_RESERVE_UNTIL  the last day to reserve (YYYY-MM-DD, Pacific time)

export const reserveMode = () => (process.env.SHOP_MODE ?? '').trim().toLowerCase() === 'reserve';

export const reserveUntil = (): string | null => {
  const value = (process.env.SHOP_RESERVE_UNTIL ?? '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
};

// Open until the end of the last day in California.
export function reservationsOpen(now: Date, until: string | null): boolean {
  if (!until) return true;
  const pacificDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  return pacificDay <= until;
}
