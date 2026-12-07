def uses_bulk_packing(quantity: int) -> bool:
    # BR-01: The threshold is inclusive.
    return quantity >= 5


def can_add_item(available: int) -> bool:
    # BR-02: At least one item must be available.
    return available > 0
