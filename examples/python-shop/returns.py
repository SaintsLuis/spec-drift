def can_return(days_since_delivery: int) -> bool:
    # BR-03
    return 0 <= days_since_delivery <= 30
