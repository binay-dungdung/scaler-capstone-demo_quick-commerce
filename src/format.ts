import type { Money } from './api/types';

const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const time = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true });

export function formatMoney(value: Money): string {
  return value.currency === 'INR'
    ? money.format(value.amount)
    : new Intl.NumberFormat('en-IN', { style: 'currency', currency: value.currency }).format(value.amount);
}

/** The time of day in the browser's time zone, like "4:31 pm". */
export function formatTime(instant: string | null | undefined): string {
  return instant ? time.format(new Date(instant)) : '';
}

/** The order number people read out, as the order emails show it: the first 8 characters of the id. */
export function orderNumber(orderId: string): string {
  return orderId.slice(0, 8).toUpperCase();
}

export function formatDistance(meters: number): string {
  return meters < 1000 ? `${Math.round(meters / 10) * 10} m` : `${(meters / 1000).toFixed(1)} km`;
}

/** Minutes from now until the instant, never below 0. */
export function minutesUntil(instant: string, now: number = Date.now()): number {
  return Math.max(0, Math.ceil((Date.parse(instant) - now) / 60_000));
}

const labels: Record<string, string> = {
  PAYMENT_PENDING: 'Awaiting payment',
  CONFIRMED: 'Confirmed',
  PICKING: 'Picking',
  PACKED: 'Packed',
  OUT_FOR_DELIVERY: 'Out for delivery',
  DELIVERED: 'Delivered',
  CANCELLED: 'Cancelled',
  WAITING_FOR_RIDER: 'Waiting for a rider',
  ASSIGNED: 'Rider assigned',
  PICKED_UP: 'Picked up',
  OFF_DUTY: 'Off duty',
  AVAILABLE: 'Available',
  ON_DELIVERY: 'On a delivery',
  IN_STOCK: 'In stock',
  FEW_LEFT: 'Few left',
  OUT_OF_STOCK: 'Out of stock',
};

export function label(status: string): string {
  return labels[status] ?? status;
}
