import unittest

from checkout import can_add_item, uses_bulk_packing
from returns import can_return


class ShopTests(unittest.TestCase):
    def test_bulk_packing_threshold(self):
        # BR-01
        self.assertFalse(uses_bulk_packing(4))
        self.assertTrue(uses_bulk_packing(5))

    def test_item_availability(self):
        # BR-02
        self.assertFalse(can_add_item(0))
        self.assertTrue(can_add_item(1))

    def test_return_window_and_condition(self):
        # BR-03
        self.assertTrue(can_return(30, unopened=True))
        self.assertFalse(can_return(31, unopened=True))
        self.assertFalse(can_return(30, unopened=False))


if __name__ == "__main__":
    unittest.main()
