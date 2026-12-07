def can_return(days_since_delivery: int, unopened: bool) -> bool:
    # BR-03: Day 30 is included, but opened items are not eligible.
    return unopened and 0 <= days_since_delivery <= 30
