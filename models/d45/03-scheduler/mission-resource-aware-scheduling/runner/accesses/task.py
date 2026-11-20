#!/usr/bin/env python3

from __future__ import annotations

import logging
import sys
import typing as t
from dataclasses import dataclass

import pandas as pd

from ..util import dates

if t.TYPE_CHECKING:
    from ..config.config import (
        AttitudeConfiguration,
        Configuration,
        ExperimentConfiguration,
    )

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class Task:
    start: int  # The task's start timestamp.
    stop: int  # The task's end timestamp.
    ttype: int  # The task type (index) according to the configuration.
    weight: int  # The tasks total weight (cost) calculated as cost_rate * duration.
    task_demand: int  # The power consumption in *mW* when this task is running.
    slew_start: int  # The timestamp when slewing before this task starts.
    slew_stop: int  # The timestamp when slewing after this task ends.
    slew_demand: int  # The power consumption in *mW* during slewing.
    attitude: int  # The required attitude.
    duration: int  # The duration of the task in seconds (without slewing) calculated as stop - start.


class TaskSet:
    def __init__(self, conf: Configuration):
        self.conf: Configuration = conf
        self.tasks: t.List[Task] = []
        self.dp_timelist: t.List[int] = []

        start: int = dates.timestamp_from_string(self.conf.schedule.start)
        end: int = dates.timestamp_from_string(self.conf.schedule.end)
        assert end > start, "Horizon end must be after start time."
        self.timelist: t.List[int] = [start, end]
        self.timeactive: t.List[t.Set[int]] = [set(), set()]

    def __time_insert(self, time: int, a: int, b: int) -> int:
        n: int = b - a  # length n
        assert n > 0

        m: int = a + n // 2  # middle m
        if n == 1:
            return m if self.timelist[m] > time else m + 1
        elif self.timelist[m] > time:
            return self.__time_insert(time, a, m)  # continue search in [a, m)
        else:
            return self.__time_insert(time, m, b)  # continue search in [m, b)

    def __filter_active(self, S: t.Set[int], t: int) -> t.Set[int]:
        active_tasks = filter(
            lambda i: self.tasks[i].slew_start <= t and self.tasks[i].slew_stop > t, S
        )
        return set(active_tasks)

    def __add_active(self, pos: int, i: int) -> None:
        length: int = len(self.timeactive)
        assert length > 0
        assert pos > 0
        assert pos < length
        if pos == length:
            logger.error(
                f"Position out of bounds. Length of timeactive: {length} pos: {pos}"
            )
            sys.exit(2)

        S: t.Set[int] = self.timeactive[pos]
        S = S.union(self.timeactive[pos - 1])  # union with predecessor set.

        # Only keep those tasks that are active at start time.
        Tnew: t.Set[int] = self.__filter_active(S, self.tasks[i].slew_start)
        Tnew.add(i)  # i is active at slew start.
        self.timeactive.insert(pos, Tnew)

        # Update remaining
        next_pos: int = pos + 1
        while (
            next_pos < len(self.timelist)
            and self.tasks[i].slew_stop > self.timelist[next_pos]
        ):
            self.timeactive[next_pos].add(i)
            next_pos += 1
        # Handle ties (only for robustness - ties should be removed.)
        next_pos = pos - 1
        while next_pos >= 0 and self.timelist[pos] == self.timelist[next_pos]:
            self.timeactive[next_pos].add(i)
            next_pos -= 1

    # Add point w/o adding task.
    # The point should be the current last one of a task, since it updates sets right to left.
    def __add_active_end(self, pos: int) -> None:
        # no parameter i needed since i is not active at pos. Simply copy from neighbor.
        # Needed since tasks in between might be added.
        assert self.timeactive  # the list is not empty.
        assert pos > 0  # the end is after the start
        # find position with earlier time
        next_pos: int = pos - 1

        # Search for left-most point with same time stamp.
        # If reached at zero, stop searching.
        while self.timelist[next_pos] == self.timelist[pos] and next_pos > 0:
            next_pos -= 1
            # assert next_pos >= 0 # Implied by "and."
            # To be removed when verified that this is the right thing.
        S: t.Set[int] = self.timeactive[next_pos]
        # Filter tasks active at aimed-for position
        filtered_S: t.Set[int] = self.__filter_active(S, self.timelist[pos])
        self.timeactive.insert(pos, filtered_S)

    def add_tasks(self, experiments: t.Dict[str, pd.DataFrame]) -> None:
        for name, df in experiments.items():
            exp: ExperimentConfiguration = self.conf.experiments[name]
            self.__add_experiment(exp, df)

    def __add_experiment(self, exp: ExperimentConfiguration, df: pd.DataFrame) -> None:
        for row in df.itertuples():
            start: int = dates.timestamp_from_utc(row[2])
            stop: int = dates.timestamp_from_utc(row[3])
            attitude: AttitudeConfiguration = self.conf.attitudes[exp.attitude]

            task: Task = Task(
                start=start,
                stop=stop,
                ttype=exp.idx,
                weight=exp.cost_rate * (stop - start),
                task_demand=exp.power_demand,
                slew_start=start - max(attitude.slewing_to, exp.warmup),
                slew_stop=stop + max(attitude.slewing_from, exp.cooldown),
                slew_demand=self.conf.power.slewing,
                attitude=exp.attitude,
                duration=stop - start,
            )

            assert self.timelist[0] <= task.slew_start, (
                "Slewing before the experiment must start inside horizon: "
                f"{task.slew_start} < {self.timelist[0]}"
            )
            assert task.slew_stop <= self.timelist[-1], (
                "Slewing after the experiment must end inside horizon: "
                f"{self.timelist[-1]} < {task.slew_stop}"
            )

            # skip tasks that are inside safety bound of 35min after GS pass
            if task.slew_start < self.timelist[0] + 35 * 60:
                continue

            j: int = len(self.tasks)  # index of new item
            self.tasks.append(task)

            # all remaining entries concern the time list which is twice as long as T.
            k: int = len(self.timelist)

            # In current setup, each activation includes slewing.
            start_time: int = task.slew_start
            pos: int = self.__time_insert(start_time, 0, k)
            self.timelist.insert(pos, start_time)
            self.__add_active(pos, j)
            # remove duplicates
            # note that adding them previously also updated the sets of active tasks.
            if pos > 0 and self.timelist[pos] == self.timelist[pos - 1]:
                del self.timelist[pos]
                del self.timeactive[pos]

            other_times: t.Tuple[int, int, int] = (
                task.start,
                task.stop,
                task.slew_stop,
            )
            assert start_time <= other_times[0]
            assert other_times[0] <= other_times[1]
            assert other_times[1] <= other_times[2]

            # adding the end point
            removed_duplicates: int = 0
            for j in range(3):
                k += 1
                pos = self.__time_insert(other_times[j], 0, k - removed_duplicates)
                self.timelist.insert(pos, other_times[j])
                self.__add_active_end(pos)
                # Remove duplicates; note that adding them previously also updated the
                # sets of active tasks.
                if self.timelist[pos] == self.timelist[pos - 1]:
                    del self.timelist[pos]
                    del self.timeactive[pos]
                    removed_duplicates += 1

    def generate_dp_timelist(self) -> None:
        # initiate set with start and end of scheduling horizon
        dp_timelist: t.Set[int] = {self.timelist[0], self.timelist[-1]}
        # add all timestamps where tasks start slewing, ignore duplicates
        dp_timelist.update((task.slew_start for task in self.tasks))
        self.dp_timelist = sorted(dp_timelist)  # assign as sorted list

    def active(self, i: int) -> t.Set[int]:
        return self.timeactive[i]

    def size(self) -> int:
        return len(self.timelist)

    def dp_size(self) -> int:
        return len(self.dp_timelist)

    def get_taskweight(self, i: int) -> int:
        return self.tasks[i].weight

    def demand(self, i: int, time: int) -> int:
        task: Task = self.tasks[i]
        if time < task.slew_start:
            return 0  # before slewing, the demand is zero
        elif time < task.start:
            return task.slew_demand  # if not yet started, only pay for slewing
        elif time < task.stop:
            return task.task_demand  # during runtime, pay task's demand
        elif time < task.slew_stop:
            return task.slew_demand  # after task, only pay for slewing back
        else:
            return 0  # after slewing back, the demand is zero

    def view(self) -> None:
        print("\nList of tasks:")
        for idx, task in enumerate(self.tasks):
            print(f"- {idx:3d}: {task}")
        print("\nTimelist with active tasks:")
        for ts, tasks in zip(self.timelist, self.timeactive, strict=True):
            print(f"- {ts} ({dates.string_from_timestamp(ts, millis=False)}): {tasks}")
