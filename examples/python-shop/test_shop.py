import unittest

from checkout import can_ship, shipping_cents
from returns import can_return


class ShopTests(unittest.TestCase):
    def test_order_requires_captured_payment(self):
        # BR-01
        self.assertFalse(can_ship(False))
        self.assertTrue(can_ship(True))

    def test_shipping_is_free_above_fifty_dollars(self):
        # BR-02
        self.assertEqual(shipping_cents(5_000), 500)
        self.assertEqual(shipping_cents(5_001), 0)

    def test_return_window_includes_delivery_and_day_thirty(self):
        # BR-03
        self.assertFalse(can_return(-1))
        self.assertTrue(can_return(0))
        self.assertTrue(can_return(30))
        self.assertFalse(can_return(31))
