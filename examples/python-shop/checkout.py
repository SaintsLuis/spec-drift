def can_ship(payment_captured: bool) -> bool:
    # BR-01
    return payment_captured


def shipping_cents(subtotal_cents: int) -> int:
    # BR-02
    return 0 if subtotal_cents > 5_000 else 500
