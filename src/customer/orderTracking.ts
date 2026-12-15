import type {
  DeliveryStatus,
  DeliveryUpdate,
  OrderEndUpdate,
  OrderStatus,
  OrderUpdate,
  RiderLocationUpdate,
} from '../api/types';

/** What the customer's screen shows about one order, built from the events of its live stream. */
export interface OrderTracking {
  order: OrderUpdate | null;
  delivery: DeliveryUpdate | null;
  /** The rider's points since they picked the order up, oldest first. */
  riderTrail: RiderLocationUpdate[];
  /** Set by the end event: the order is DELIVERED or CANCELLED and the stream is over. */
  finalStatus: OrderStatus | null;
}

/** Enough points to draw the trail of a quick-commerce trip at one point every few seconds. */
export const MAX_TRAIL_POINTS = 500;

export const emptyTracking: OrderTracking = { order: null, delivery: null, riderTrail: [], finalStatus: null };

/**
 * Applies one stream event. On a reconnect the server starts again with a snapshot, so an event can repeat one the
 * screen already has: an order event counts only when its history is at least as long as the one shown, and a rider
 * point only when it is newer than the last.
 */
export function applyOrderEvent(state: OrderTracking, name: string, data: unknown): OrderTracking {
  switch (name) {
    case 'order': {
      const order = data as OrderUpdate;
      if (state.order !== null && order.history.length < state.order.history.length) {
        return state;
      }
      return { ...state, order };
    }
    case 'delivery': {
      const delivery = data as DeliveryUpdate;
      if (state.delivery !== null && deliveryRank(delivery.status) < deliveryRank(state.delivery.status)) {
        return state;
      }
      return { ...state, delivery };
    }
    case 'rider-location': {
      const point = data as RiderLocationUpdate;
      const last = state.riderTrail[state.riderTrail.length - 1];
      if (last !== undefined && Date.parse(point.recordedAt) <= Date.parse(last.recordedAt)) {
        return state;
      }
      return { ...state, riderTrail: [...state.riderTrail, point].slice(-MAX_TRAIL_POINTS) };
    }
    case 'end':
      return { ...state, finalStatus: (data as OrderEndUpdate).status };
    default:
      return state;
  }
}

function deliveryRank(status: DeliveryStatus): number {
  return ['WAITING_FOR_RIDER', 'ASSIGNED', 'PICKED_UP', 'DELIVERED'].indexOf(status);
}

export type StepState = 'done' | 'current' | 'upcoming' | 'skipped';

export interface Step {
  key: string;
  label: string;
  state: StepState;
  at: string | null;
}

/**
 * The steps the customer sees, from the order's history and its delivery. "Rider on the way" waits for the delivery's
 * pickup rather than the order's OUT_FOR_DELIVERY, since both change in one transaction but come on separate events.
 */
export function stepsOf(tracking: OrderTracking): Step[] {
  const order = tracking.order;
  const delivery = tracking.delivery;
  const changedAt = (status: OrderStatus) =>
    order?.history.find((change) => change.status === status)?.changedAt ?? null;
  const cancelled = order?.status === 'CANCELLED';

  const steps: Omit<Step, 'state'>[] = [
    { key: 'confirmed', label: 'Order confirmed', at: changedAt('CONFIRMED') },
    { key: 'picking', label: 'Store is packing it', at: changedAt('PICKING') },
    { key: 'packed', label: 'Packed', at: changedAt('PACKED') ?? delivery?.packedAt ?? null },
    { key: 'assigned', label: 'Rider assigned', at: delivery?.assignedAt ?? null },
    { key: 'on-the-way', label: 'Rider on the way', at: delivery?.pickedUpAt ?? changedAt('OUT_FOR_DELIVERY') },
    { key: 'delivered', label: 'Delivered', at: delivery?.deliveredAt ?? changedAt('DELIVERED') },
  ];
  const lastDone = steps.reduce((index, step, i) => (step.at !== null ? i : index), -1);
  return steps.map((step, i) => {
    if (i <= lastDone) {
      return { ...step, state: step.at === null ? 'skipped' : 'done' };
    }
    if (cancelled) {
      return { ...step, state: 'skipped' };
    }
    return { ...step, state: i === lastDone + 1 ? 'current' : 'upcoming' };
  });
}

/** A one-line summary for the top of the tracking card. */
export function headlineOf(tracking: OrderTracking): string {
  const order = tracking.order;
  if (order === null) {
    return 'Loading your order';
  }
  if (order.status === 'CANCELLED') {
    return 'Order cancelled';
  }
  if (order.status === 'DELIVERED' || tracking.delivery?.status === 'DELIVERED') {
    return 'Delivered. Enjoy!';
  }
  switch (tracking.delivery?.status) {
    case 'PICKED_UP':
      return 'Your rider is on the way';
    case 'ASSIGNED':
      return 'A rider is picking up your order';
    case 'WAITING_FOR_RIDER':
      return 'Packed, finding a rider';
    default:
      break;
  }
  switch (order.status) {
    case 'PAYMENT_PENDING':
      return 'Waiting for your payment';
    case 'CONFIRMED':
      return 'Order confirmed';
    case 'PICKING':
      return 'The store is packing your order';
    case 'PACKED':
      return 'Packed, finding a rider';
    default:
      return 'On its way';
  }
}
