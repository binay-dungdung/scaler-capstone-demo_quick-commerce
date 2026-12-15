import { describe, expect, it } from 'vitest';
import type { StoreDeliveryUpdate, StoreOrderUpdate } from '../api/types';
import { applyStoreEvent, columnOf, mergeDelivery, mergeOrder, nextStoreStatus, ordersIn, type Board } from './storeBoard';

function orderEvent(orderId: string, status: StoreOrderUpdate['status'], changes: number, placedAt = '2026-12-13T10:00:00Z'): StoreOrderUpdate {
  return {
    orderId,
    status,
    previousStatus: null,
    changedAt: placedAt,
    changes,
    paymentMethod: 'CASH_ON_DELIVERY',
    total: { amount: 122, currency: 'INR' },
    units: 3,
    placedAt,
    promisedBy: '2026-12-13T10:20:00Z',
  };
}

function deliveryEvent(orderId: string, status: StoreDeliveryUpdate['status'], version: number): StoreDeliveryUpdate {
  return {
    orderId,
    status,
    riderId: status === 'WAITING_FOR_RIDER' ? null : 'rider-1',
    packedAt: '2026-12-13T10:02:00Z',
    assignedAt: null,
    pickedUpAt: null,
    deliveredAt: null,
    version,
  };
}

describe('store board', () => {
  it('keeps the order with more status changes, whichever came first', () => {
    let board: Board = {};
    board = applyStoreEvent(board, 'order', orderEvent('a', 'PICKING', 2));
    board = mergeOrder(board, { ...board.a!, status: 'CONFIRMED', changes: 1 });

    expect(board.a?.status).toBe('PICKING');
  });

  it('keeps the delivery with the higher version and ignores deliveries of orders it does not show', () => {
    let board: Board = applyStoreEvent({}, 'order', orderEvent('a', 'PACKED', 3));
    board = applyStoreEvent(board, 'delivery', deliveryEvent('a', 'ASSIGNED', 1));
    board = applyStoreEvent(board, 'delivery', deliveryEvent('a', 'WAITING_FOR_RIDER', 0));
    board = applyStoreEvent(board, 'delivery', deliveryEvent('unknown', 'ASSIGNED', 1));

    expect(board.a?.delivery).toEqual({ status: 'ASSIGNED', riderId: 'rider-1', version: 1 });
    expect(board.unknown).toBeUndefined();
  });

  it('keeps the delivery when a newer order event comes', () => {
    let board: Board = applyStoreEvent({}, 'order', orderEvent('a', 'PACKED', 3));
    board = mergeDelivery(board, 'a', { status: 'PICKED_UP', riderId: 'rider-1', version: 2 });
    board = applyStoreEvent(board, 'order', orderEvent('a', 'OUT_FOR_DELIVERY', 4));

    expect(board.a?.delivery?.status).toBe('PICKED_UP');
    expect(columnOf(board.a!)).toBe('out');
  });

  it('puts orders in columns oldest first, and only the store moves them from new to packed', () => {
    let board: Board = {};
    board = applyStoreEvent(board, 'order', orderEvent('late', 'CONFIRMED', 1, '2026-12-13T10:05:00Z'));
    board = applyStoreEvent(board, 'order', orderEvent('early', 'CONFIRMED', 1, '2026-12-13T10:01:00Z'));
    board = applyStoreEvent(board, 'order', orderEvent('waiting', 'PAYMENT_PENDING', 1));

    expect(ordersIn(board, 'new').map((order) => order.orderId)).toEqual(['early', 'late']);
    expect(columnOf(board.waiting!)).toBeNull();
    expect(nextStoreStatus('CONFIRMED')).toBe('PICKING');
    expect(nextStoreStatus('PICKING')).toBe('PACKED');
    expect(nextStoreStatus('PACKED')).toBeNull();
  });
});
