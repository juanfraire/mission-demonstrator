#!/usr/bin/env python3

from __future__ import annotations

import functools
import logging
import sys
import typing as t

import runner.util.csv
import runner.util.dataframe

from ..battery import battery
from ..util import dates
from . import parse

if t.TYPE_CHECKING:
    from pandas import DataFrame

    from runner.config.config import Configuration

logger = logging.getLogger(__name__)


class ReadSun:
    def __init__(self, conf: Configuration) -> None:
        self.df_sun: DataFrame = parse.parse_sun(conf)

        ts_from_utc = dates.timestamp_from_utc
        self.timestamps: t.List[int] = [0]
        self.timestamps.extend(
            (
                time
                for row in self.df_sun.itertuples()
                for time in (ts_from_utc(row[1]), ts_from_utc(row[2]))
            )
        )
        self.timestamps.append(sys.maxsize)
        assert sorted(self.timestamps) == self.timestamps, (
            "Inconsistent time stamps in sun exposure data."
        )

        self.conf: Configuration = conf
        self.battery: battery.Battery = battery.Battery(conf.battery)

    def __find_smaller_ab(self, time: int, a: int, b: int) -> int:
        assert a <= b, f"Illegal interval indices [{a}, {b})"

        if a == b:
            return a if time >= self.timestamps[a] else a - 1

        mid: int = a + ((b - a) // 2) + 1

        return (
            self.__find_smaller_ab(time, mid, b)
            if time >= self.timestamps[mid]
            else self.__find_smaller_ab(time, a, mid - 1)
        )

    def __find_smaller(self, time: int) -> int:
        return self.__find_smaller_ab(time, 0, len(self.timestamps) - 1)

    @functools.cache
    def get_sun(self, time: int) -> bool:
        # Is the satellite exposed to sunlight at a given time?
        return bool(self.__find_smaller(time) % 2)

    def get_sun_intervals(self) -> None:
        df_sun = runner.util.dataframe.convert_accesses_to_str(self.df_sun)
        runner.util.csv.export(df_sun, self.conf.paths["output"] / self.conf.sun.fname)

    # Check if during a given time interval, there is a point in time with too low charge.
    # Second value: change of battery charge.
    # capacity: current battery capacity; min and max of battery.
    # demand: how much used in 1/1000 of second.
    def battery_change(
        self,
        start: int,
        end: int,
        capacity: t.Tuple[int, int],
        min_capacity: t.Tuple[int, int],
        max_capacity: t.Tuple[int, int],
        demand: int,
        attitude: int,
    ) -> t.Tuple[int, int]:
        first_index: int = self.__find_smaller(start)
        # Less efficient but more robust than direct modulo computation.
        startval: bool = self.get_sun(start)

        # The charge rate if exposed to sunlight.
        charge_rate: int = self.conf.attitudes[attitude].solar_charge
        next_index: int = first_index + 1

        # Check if exposed to sun and determine change rate accordingly
        change_rate: int = -demand + (charge_rate if startval else 0)

        # Check charge rate of net charge
        if -change_rate > self.conf.battery.max_load:
            return (-sys.maxsize, -sys.maxsize)

        # Special case: start to first sun-change relies on stopping evaluation before or if true.
        timespan: int = (
            end - start
            if next_index >= len(self.timestamps) or end <= self.timestamps[next_index]
            else self.timestamps[next_index] - start
        )

        new_capacity = self.battery.charge(capacity, change_rate, timespan)

        # check feasibility
        if new_capacity[0] < min_capacity[0] or new_capacity[1] < min_capacity[1]:
            return (-sys.maxsize, -sys.maxsize)

        # Check time periods between sun-changes or end
        while next_index < len(self.timestamps) and end >= self.timestamps[next_index]:
            current_index = next_index
            next_index = next_index + 1
            sun_val = self.get_sun(self.timestamps[current_index])

            change_rate = -demand + (charge_rate if sun_val else 0)

            # Check charge rate of net charge
            if -change_rate > self.conf.battery.max_load:
                return (-sys.maxsize, -sys.maxsize)

            # Relies on stopping evaluation before or if true.
            timespan = (
                end - self.timestamps[current_index]
                if (
                    next_index >= len(self.timestamps)
                    or end <= self.timestamps[next_index]
                )
                else self.timestamps[next_index] - self.timestamps[current_index]
            )

            new_capacity = self.battery.charge(new_capacity, change_rate, timespan)
            if new_capacity[0] < min_capacity[0] or new_capacity[1] < min_capacity[1]:
                return (-sys.maxsize, -sys.maxsize)

        return (int(new_capacity[0] - capacity[0]), int(new_capacity[1] - capacity[1]))
