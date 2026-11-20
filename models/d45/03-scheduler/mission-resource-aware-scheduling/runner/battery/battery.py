#!/usr/bin/env python3

from __future__ import annotations

import logging
import sys
import typing as t

import runner.battery.kibam

if t.TYPE_CHECKING:
    from runner.config.config import BatteryConfiguration
    from runner.dp.table import BatSoC

logger = logging.getLogger(__name__)


class Battery:
    def __init__(self, bat_conf: BatteryConfiguration):
        self.capacity: int = bat_conf.capacity  # mJ
        # self.max_load: int = bat_conf.max_load  # mJ/s

        self.kibam_update = runner.battery.kibam.FunctionalKiBaM.functional_kibam(
            capacity=self.capacity,
            depletion=self.capacity * bat_conf.c * bat_conf.safe_mode,
            p=bat_conf.p,
            c=bat_conf.c,
        )

        # the charge function to use
        self.charge = self.kibam_charge if bat_conf.use_kibam else self.linear_charge

    # battery charging behavior.
    # currently most simple linear battery model.
    def linear_charge(self, charge: BatSoC, rate: int, time: int) -> BatSoC:
        """Linear battery model.

        We only modify the first a-part of the charge and ignore the b-part.

        Args:
            charge: current charge
            rate: charge/discharge per second
            time: duration
        """

        new_val = (min(self.capacity, charge[0] + rate * time), charge[1])
        return new_val

    def kibam_charge(self, charge: BatSoC, rate: int, time: int) -> BatSoC:
        """Kinetic battery model.

        Args:
            charge: current charge
            rate: charge/discharge per second
            time: duration
        """
        try:
            # inverted rate interpretation (discharge vs charge)
            new_soc: t.Tuple[float, float] = self.kibam_update(
                charge[0], charge[1], time, -rate, True
            )
        except runner.battery.kibam.Depletion:
            return (-sys.maxsize, -sys.maxsize)  # Ensure that this option is discarded.

        return int(new_soc[0]), int(new_soc[1])
