import { describe, expect, it } from 'vitest';
import type { DeliveryUpdate, OrderUpdate } from '../api/types';
import { applyOrderEvent, emptyTracking, headlineOf, MAX_TRAIL_POINTS, stepsOf, type OrderTracking } from './orderTracking';

const ORDER = '2b9d4c61-7e0a-4f3b-9c1d-8e5f6a7b0c12';

function order(...statuses: OrderUpdate['status'][]): OrderUpdate {
  return {
    orderId: ORDER,
    status: statuses[statuses.length - 1]!,
    placedAt: '2026-12-13T10:00:00Z',
    promisedBy: '2026-12-13T10:20:00Z',
    history: statuses.map((status, i) => ({ status, changedAt: `2026-12-13T10:0${i}:00Z` })),
  };
}

function delivery(status: DeliveryUpdate['status']): DeliveryUpdate {
  return {
    orderId: ORDER,
    status,
    packedAt: '2026-12-13T10:02:00Z',
    assignedAt: status === 'WAITING_FOR_RIDER' ? null : '2026-12-13T10:03:00Z',
    pickedUpAt: status === 'PICKED_UP' || status === 'DELIVERED' ? '2026-12-13T10:05:00Z' : null,
    deliveredAt: status === 'DELIVERED' ? '2026-12-13T10:12:00Z' : null,
  };
}

function apply(...events: [string, unknown][]): OrderTracking {
  return events.reduce((state, [name, data]) => applyOrderEvent(state, name, data), emptyTracking);
}

describe('applyOrderEvent', () => {
  it('keeps the order with the longer history when a snapshot repeats an older one', () => {
    const state = apply(['order', order('CONFIRMED', 'PICKING')], ['order', order('CONFIRMED')]);

    expect(state.order?.status).toBe('PICKING');
  });

  it('never moves the delivery backwards', () => {
    const state = apply(['delivery', delivery('PICKED_UP')], ['delivery', delivery('ASSIGNED')]);

    expect(state.delivery?.status).toBe('PICKED_UP');
  });

  it('adds only newer rider points to the trail and keeps the last few hundred', () => {
    const point = (second: number) => ({
      latitude: 12.97,
      longitude: 77.64,
      recordedAt: new Date(Date.parse('2026-12-13T10:05:00Z') + second * 1000).toISOString(),
    });
    let state = apply(['rider-location', point(2)], ['rider-location', point(1)], ['rider-location', point(2)]);
    expect(state.riderTrail).toHaveLength(1);

    for (let second = 3; second < MAX_TRAIL_POINTS + 10; second++) {
      state = applyOrderEvent(state, 'rider-location', point(second));
    }
    expect(state.riderTrail).toHaveLength(MAX_TRAIL_POINTS);
    expect(state.riderTrail.at(-1)).toEqual(point(MAX_TRAIL_POINTS + 9));
  });

  it('marks the order finished on the end event and ignores unknown events', () => {
    const state = apply(['end', { status: 'DELIVERED' }], ['surprise', {}]);

    expect(state.finalStatus).toBe('DELIVERED');
  });
});

describe('stepsOf and headlineOf', () => {
  it('shows a confirmed order with packing as the next step', () => {
    const state = apply(['order', order('CONFIRMED')]);

    expect(stepsOf(state).map((step) => step.state)).toEqual(['done', 'current', 'upcoming', 'upcoming', 'upcoming', 'upcoming']);
    expect(headlineOf(state)).toBe('Order confirmed');
  });

  it('shows the rider on the way once the delivery is picked up', () => {
    const state = apply(
      ['order', order('CONFIRMED', 'PICKING', 'PACKED', 'OUT_FOR_DELIVERY')],
      ['delivery', delivery('PICKED_UP')],
    );

    expect(stepsOf(state).map((step) => step.state)).toEqual(['done', 'done', 'done', 'done', 'done', 'current']);
    expect(headlineOf(state)).toBe('Your rider is on the way');
  });

  it('crosses out the steps a cancelled order never reached', () => {
    const state = apply(['order', order('CONFIRMED', 'CANCELLED')]);

    expect(stepsOf(state).map((step) => step.state)).toEqual(['done', 'skipped', 'skipped', 'skipped', 'skipped', 'skipped']);
    expect(headlineOf(state)).toBe('Order cancelled');
  });

  it('says delivered once the delivery is delivered', () => {
    const state = apply(
      ['order', order('CONFIRMED', 'PICKING', 'PACKED', 'OUT_FOR_DELIVERY', 'DELIVERED')],
      ['delivery', delivery('DELIVERED')],
    );

    expect(stepsOf(state).every((step) => step.state === 'done')).toBe(true);
    expect(headlineOf(state)).toBe('Delivered. Enjoy!');
  });
});
