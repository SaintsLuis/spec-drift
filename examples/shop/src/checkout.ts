export interface Order { subtotal: number; paid: boolean; codes: string[] }

// BR-01: never ship an unpaid order
export function canShip(order: Order): boolean {
  return order.paid;
}

// BR-02: free shipping over the threshold
export function shippingCost(order: Order): number {
  return order.subtotal > 50 ? 0 : 5;
}

// BR-03: one discount code per order
export function applyCodes(order: Order): string[] {
  if (order.codes.length > 1) throw new Error('Discount codes cannot be combined');
  return order.codes;
}
