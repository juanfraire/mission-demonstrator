#!/usr/bin/env python3

from __future__ import annotations

import functools
import itertools
import logging
import sys
import typing as t
from timeit import default_timer as timer

import numpy as np
import pandas as pd
from tqdm import tqdm

from runner.util import dates

if t.TYPE_CHECKING:
    from pathlib import Path

    from runner.accesses.sun import ReadSun
    from runner.accesses.task import Task, TaskSet
    from runner.config.config import Configuration

logger = logging.getLogger(__name__)

BatSoC = tuple[int, int]
DPEntry = tuple[int, BatSoC, t.FrozenSet[int]]


class DPTable:
    """
    Core class of the project.

    Builds and stores the DP table and extracts the result from the table.
    """

    solution: t.Optional[t.List[DPEntry]] = None
    solution_set: t.Optional[t.FrozenSet[int]] = None

    startpoint: t.Optional[int] = None

    index_table: t.Optional[t.List[int]] = None

    dp_index_table: t.Optional[t.List[int]] = None

    # memory_usage = None

    def __init__(
        self,
        tasks: TaskSet,
        sun: ReadSun,
        conf: Configuration,
    ):
        num_timesteps: int = tasks.dp_size()

        self.conf: Configuration = conf
        self.max_capacity: BatSoC = (
            (
                int(conf.battery.capacity * conf.battery.c),
                int(conf.battery.capacity * (1 - conf.battery.c)),
            )
            if conf.battery.use_kibam
            else (conf.battery.capacity, 0)
        )
        self.min_capacity: BatSoC = (
            int(self.max_capacity[0] * conf.battery.safe_mode),
            int(self.max_capacity[1] * conf.battery.safe_mode),
        )
        self.end_capacity: BatSoC = (
            int(self.max_capacity[0] * conf.battery.rem_soc),
            int(self.max_capacity[1] * conf.battery.rem_soc),
        )
        self.start_capacity: BatSoC = (
            conf.battery.init_soc_a,
            conf.battery.init_soc_b,
        )
        self.tasks: TaskSet = tasks
        self.sun: ReadSun = sun

        # This list holds the DP-table
        self.setlist: t.List[t.Dict[BatSoC, t.Dict[t.FrozenSet[int], int]]] = [
            dict() for _ in range(num_timesteps)
        ]
        self.initialized: bool = False  # Is the DP-table initialized already?

        # Set up numpy array for memory usage
        self.memory_usage: np.ndarray = np.zeros((num_timesteps - 1, 5), dtype=int)
        self.memory_usage_time: np.ndarray = np.zeros((num_timesteps - 1, 1))

    # Check if attitudes of set S are consistent.
    # This involves a check whether a non-trivial attitude appears twice.
    def __is_valid_set(self, S: t.FrozenSet[int]) -> bool:
        attitude_of_first: t.Optional[int] = None
        check_consecutive: bool = False
        for i in S:
            attitude: int = self.tasks.tasks[i].attitude
            if attitude > 1:  # not attitude independent
                if attitude_of_first is None:
                    attitude_of_first = attitude
                else:
                    if self.tasks.tasks[i].ttype not in self.conf.schedule.slewless:
                        # because then we have found a second non-trivial attitude
                        return False
                    # If there are more than 2 slewless tasks, we have to check if they
                    # are consecutive.
                    check_consecutive = True
                    if attitude != attitude_of_first:
                        return False

        if check_consecutive:
            assert len(S) >= 2
            # filter slewless tasks
            SL = [i for i in S if self.tasks.tasks[i].attitude == attitude_of_first]
            # sort indices by their respective task's start times
            SL.sort(key=lambda i: self.tasks.tasks[i].start)

            SL_iter: t.Iterator[int] = iter(SL)
            prev: int = next(SL_iter)
            for i in SL_iter:
                # TODO is this on purpose always comparing to the first entry in SL
                if self.tasks.tasks[prev].stop != self.tasks.tasks[i].start:
                    return False

            # Alternative suggestion for the comment above:
            # for (i, j) in zip(SL[:-1], SL[1:]):
            #     if self.tasks.tasks[i].stop != self.tasks.tasks[j].start:
            #         return False

        return True  # If there was no inconsistency, everything is alright.

    def update(self, time: int, soc: BatSoC, S: t.FrozenSet[int], w: int) -> None:
        # Create new dictionary if soc isn't a key of the dictionary at position time?
        if soc not in self.setlist[time]:
            self.setlist[time][soc] = {}

        # Store weight if set S doesn't already exist.
        if S not in self.setlist[time][soc]:
            self.setlist[time][soc][S] = w

        # Update weight if the new weight is better than the old.
        if w > self.setlist[time][soc][S]:
            self.setlist[time][soc][S] = w

    # Check if task set S1 is compatible with task set S2.
    # t_val is the real time, not the index, on right hand side.
    def __is_compatible(
        self,
        S1: t.FrozenSet[int],
        S2: t.FrozenSet[int],
        t_val: int,
    ) -> bool:
        # True if all tasks are either the same or they do not overlap.
        new_tasks: t.FrozenSet[int] = S2 - S1

        # All new tasks start at t_val.
        if any(self.tasks.tasks[i].slew_start != t_val for i in new_tasks):
            return False

        # Check that no additional old tasks exist.
        # There should be no active tasks from S1 except for the spanning tasks.
        spanning_tasks: t.FrozenSet[int] = S1.intersection(S2)
        time = self.get_index(t_val)
        if spanning_tasks != S1.intersection(self.tasks.active(time)):
            return False

        # If there are no new tasks and the spanning ones were fine, everything is good.
        if not new_tasks:
            return True

        old_tasks: t.FrozenSet[int] = S1 - S2

        for i in old_tasks:
            task_i: Task = self.tasks.tasks[i]
            if task_i.attitude > 0 and task_i.slew_stop > t_val:
                # Sometimes, consecutive tasks do not need slewing.
                if task_i.ttype not in self.conf.schedule.slewless:
                    return False
                else:
                    # The attitude should match with that of new tasks.
                    # Checking one new task is sufficient.
                    old_attitude = task_i.attitude
                    for some_new_task in new_tasks:
                        break  # Retrieve random element without removing it.
                    new_attitude = self.tasks.tasks[some_new_task].attitude

                    if old_attitude != new_attitude:
                        return False

                    # Since there is at least one new task of same attitude that is
                    # slewless, the time step can only be the end of i before slewing
                    # back to default.
                    if task_i.stop != t_val:
                        return False
        return True

    # Remove all entries at time index t for which there is a provably better option
    # around.
    # This is the case if there is an entry with at least the same capacity and a
    # subset of tasks gets at least the same profit.
    # While this step is slow, it can save a lot of effort down the road.
    # We first ignore subset.

    # maximize c
    # maximize w
    # subsets better than super-sets

    # Better: better in all aspects.
    # Worse: worse in all aspects.
    # o/w: incomparable.

    @staticmethod
    def __is_better_eq(
        c1: BatSoC,
        S1: t.FrozenSet[int],
        w1: int,
        c2: BatSoC,
        S2: t.FrozenSet[int],
        w2: int,
    ) -> bool:
        return c1[0] >= c2[0] and c1[1] >= c2[1] and S1.issubset(S2) and w1 >= w2

    # Remove entry (no check if it exists!) and all sub-entries that get empty.
    def __recursive_delete(self, t: int, c: BatSoC, S: t.FrozenSet[int]) -> None:
        del self.setlist[t][c][S]
        if not self.setlist[t][c]:
            del self.setlist[t][c]

    def prune(self, time: int) -> None:
        """Prune entry for time step t of DP table.
        The entries of the DP table form a partial ordering and we only have to keep the
        top-most anti-chain.

        Args:
            Time index t
        """

        # All = self.tasks.active(time)

        # Sort capacities large to small.
        # Sort by a-value, then by b-value
        # TODO: rename capacities consistently to states_of_charge
        capacities: t.List[BatSoC] = list(self.setlist[time].keys())
        capacities.sort(reverse=True)

        # Dictionary storing entries that we will keep
        good: t.Dict[BatSoC, t.Dict[t.FrozenSet[int], int]] = {}

        for c in capacities:  # TODO: rename capacities to states_of_charge
            # Order sets by length to ensure that subsets art considered before
            # supersets.
            sets: t.List[t.FrozenSet[int]] = list(self.setlist[time][c].keys())
            sets.sort(key=len)
            for S in sets:
                w: int = self.setlist[time][c][S]

                # Now check if the "good" dictionary has a better element.
                # Due to the ordering, it does not have worse elements.
                has_better: bool = False

                for cg in good:
                    for Sg in good[cg]:
                        wg = good[cg][Sg]

                        if self.__is_better_eq(cg, Sg, wg, c, S, w):
                            self.__recursive_delete(time, c, S)
                            has_better = True
                            break

                    if has_better:
                        break

                # If no better entry found, add current one to good.
                if not has_better:
                    if c not in good:
                        good[c] = {}
                    if S not in good[c]:
                        good[c][S] = w

    def get_demand(self, S, t_val: int) -> int:
        """Compute total demand of task set S at time t_val.
        The demand depends on t_val because of slewing phases.

        Args:
            Set of tasks S
            Time t_val
        """
        # TODO: type of S
        demand: int = self.conf.power.background

        num_slewless = 0  # Count number of slew-less tasks to remove slewing energy.
        for i in S:
            demand += self.tasks.demand(i, t_val)
            if self.tasks.tasks[i].ttype in self.conf.schedule.slewless:
                num_slewless += 1
        # We assume that slewless tasks can only be in parallel if all but one are at
        # slewing phase,i.e., only one of these tasks can be effectively running.
        if num_slewless > 1:
            demand -= (num_slewless - 1) * self.conf.power.slewing

        return demand

    # one: nominal attitude. Returns first larger-than-one attitude or one if none.
    # t is the time index to be checked.
    def get_attitude(self, S, t_val: int) -> int:
        # TODO: type of S
        """Compute attitude at time t_val if set S of tasks is running.

        A task can only run on the satellite if the attitude of the satellite is
        correct.
        Therefore a set S of tasks determines the attitude. Due to the slewing, however,
        the attitude also depends on the point in time t_val.

        Args:
            set of tasks S
            time t_val
        """

        a: int = 1
        for i in S:
            # Check if i is slewing thus if i is active it is not slewing towards its
            # attitude.
            if self.tasks.tasks[i].start <= t_val:
                a = self.tasks.tasks[i].attitude
            if a > 1:
                return a
        return 1

    def init_table(self, capacity=None, task_set=frozenset({}), start=None) -> None:
        """Initialize the DP table.

        Without arguments, the computation starts at first entry of timelist in TaskSet
        object.
        The capacity is the start-capacity and there are no running tasks.

        Args:
            capacity: capacity at start.
            task_set: set of running tasks at start of computation.
            start: index in timelist-array of TaskSet object.
            The start parameter might be removed later on or the meaning may change:
            the actual time is more meaningful than the index in the array.
        """
        # TODO: Add types and move to constructor?
        if capacity is None:
            capacity = self.start_capacity

        # The start value should always be zero, but this might change.
        if start is None:
            start = 0

        # The start point has to be known by the methods that extracts the solution.
        self.startpoint = start

        # Determine active tasks at start
        S = self.tasks.active(start)

        # Check if given set is valid.
        if not task_set.issubset(S):
            logger.error("Trying to initialize table with unavailable task set.")
            sys.exit(2)
        if not self.__is_valid_set(task_set):
            logger.error("Trying to initialize table with invalid task set.")
            sys.exit(2)

        # We assume that the running tasks are given and compute only the weight of new
        # tasks.
        # We keep it generic to be able to quickly adapt if the specifications change.
        w: int = 0
        # for i1 in start_tasks:
        #    w = w + self.tasks.get_taskweight(i1)
        self.setlist[start][capacity] = {}  # initialise dictionary
        # fill dictionary with weight
        self.setlist[start][capacity][frozenset(task_set)] = w

        # After running the initialization, the table is initialized.
        self.initialized = True

    def num_entries(self, t: int) -> t.Tuple[int, int]:
        """Count number of DP-table entries for time step t.

        Args:
            Time index t
        """
        num_entries: int = 0
        num_bytes: int = sys.getsizeof(self.setlist[t])

        for c in self.setlist[t]:
            num_bytes += sys.getsizeof(self.setlist[t][c])
            num_entries += len(self.setlist[t][c])
            for S in self.setlist[t][c]:
                num_bytes += sys.getsizeof(self.setlist[t][c][S])

        return (num_entries, num_bytes)

    def battery_change(
        self, start: int, end: int, SoC: BatSoC, S: t.FrozenSet[int]
    ) -> BatSoC:
        """
        Combine list of battery changes, see analogous function in sun.

        Background: within the dp, time-steps are skipped. These have to be accounted
        for when computing the battery change.
        """

        last_SoC: BatSoC = SoC
        idx = self.get_index(start)

        while self.tasks.timelist[idx] < end:
            S1 = S.intersection(self.tasks.timeactive[idx])
            demand = self.get_demand(S1, self.tasks.timelist[idx])
            attitude = self.get_attitude(S1, self.tasks.timelist[idx])

            SoC_change = self.sun.battery_change(
                self.tasks.timelist[idx],
                self.tasks.timelist[idx + 1],
                last_SoC,
                self.min_capacity,
                self.max_capacity,
                demand,
                attitude,
            )

            if SoC_change[0] == -sys.maxsize:
                return (-sys.maxsize, -sys.maxsize)
            last_SoC = (last_SoC[0] + SoC_change[0], last_SoC[1] + SoC_change[1])
            idx += 1

        return (last_SoC[0] - SoC[0], last_SoC[1] - SoC[1])

    def __dp_index_to_timelist(self, t: int) -> int:
        """Convert index from dp_timelist to timelist"""
        return self.get_index(self.tasks.dp_timelist[t])

    def fill(self) -> None:
        """Fill DP table. This is the main procedure.
        The DP-table is a array containing nested dictionaries.
        After building the entries of a position in the array,
        a pruning step tries to remove as many entries as possible.
        """

        # self.tasks.generate_dp_timelist() # TODO: remove

        if not self.initialized:
            self.init_table()

        # Fractional step size
        assert self.startpoint is not None
        start_fill_time = timer()
        for progress, time in enumerate(
            tqdm(range(self.startpoint + 1, self.tasks.dp_size())), start=1
        ):
            S = self.tasks.active(self.__dp_index_to_timelist(time))
            for k in range(len(S) + 1):
                for S2 in (frozenset(x) for x in itertools.combinations(S, k)):
                    if self.__is_valid_set(S2):
                        # all capacities with non-empty set entry at previous time index
                        for c_previous in self.setlist[time - 1]:
                            for S1 in self.setlist[time - 1][c_previous]:
                                # t_val computed over and over again, move further up?
                                t_val = self.tasks.dp_timelist[time]
                                if self.__is_compatible(S1, S2, t_val):
                                    bat_upd: BatSoC = self.battery_change(
                                        self.tasks.dp_timelist[time - 1],
                                        self.tasks.dp_timelist[time],
                                        c_previous,
                                        S1,
                                    )
                                    new_c: BatSoC = (
                                        c_previous[0] + bat_upd[0],
                                        c_previous[1] + bat_upd[1],
                                    )
                                    if new_c > self.max_capacity:
                                        new_c = self.max_capacity
                                    if new_c >= self.min_capacity:
                                        new_tasks = S2 - S1
                                        # previous value
                                        w = self.setlist[time - 1][c_previous][S1]
                                        for i in new_tasks:
                                            w += self.tasks.tasks[i].weight
                                        self.update(time, new_c, S2, w)
            self.prune(time)
            self.memory_usage[progress - 1, 0] = self.tasks.dp_timelist[time]
            num_entries = self.num_entries(time)
            self.memory_usage[progress - 1, 1] = num_entries[0]  # entries for time step
            if progress - 1 != 0:  # sum of entries
                self.memory_usage[progress - 1, 2] = (
                    self.memory_usage[progress - 2, 2] + num_entries[0]
                )
            self.memory_usage[progress - 1, 3] = num_entries[
                1
            ]  # bytes used for time step
            if progress - 1 != 0:  # sum of entries
                self.memory_usage[progress - 1, 4] = (
                    self.memory_usage[progress - 2, 4] + num_entries[1]
                )

            self.memory_usage_time[progress - 1, 0] = timer() - start_fill_time

    def get_memory_usage(self) -> pd.DataFrame:
        memory_usage_table = pd.DataFrame(
            {
                "timestamp": self.memory_usage[:, 0],
                "num_entries": self.memory_usage[:, 1],
                "sum_of_entries": self.memory_usage[:, 2],
                "num_bytes": self.memory_usage[:, 3],
                "sum_of_bytes": self.memory_usage[:, 4],
                "elapsed_time_in_seconds": self.memory_usage_time[:, 0],
            }
        )
        return memory_usage_table

    def get_prefix(self, entry: DPEntry) -> t.List[DPEntry]:
        """Recursively compute solution via back-tracking.

        Args: # TODO: update
            time: index of setlist
            capacity: capacity entry
            taskset: set at that capacity
        """
        time, capacity, taskset = entry

        # Adapt recursion limit for large DP tables.
        # TODO: call one
        if sys.getrecursionlimit() < len(self.setlist) + 100:
            sys.setrecursionlimit(len(self.setlist) + 100)

        # Check if parameters are valid.
        if capacity not in self.setlist[time]:
            logger.error(
                "Error at reverse-computing of solution: no entry for capacity "
                f"{capacity} at time index {time}."
            )
            sys.exit(2)

        if taskset not in self.setlist[time][capacity]:
            logger.error(
                f"Error at reverse-computing of solution: no entry for set {taskset} "
                f"at time index {time}, capacity {capacity}."
            )
            sys.exit(2)

        # Weight that we should obtain with computed tasks selection.
        w_next: int = self.setlist[time][capacity][taskset]
        t_val: int = self.tasks.dp_timelist[time]

        # Main procedure.
        for cap in self.setlist[time - 1]:  # capacities that exist at index time-1
            for J in self.setlist[time - 1][cap]:  # J is a frozen set
                new_tasks = taskset - J  # Tasks added at time "time"
                # Weight obtained before adding new_tasks
                w_old = self.setlist[time - 1][cap][J]
                w_new = 0
                for task in new_tasks:  # Add weight of all new tasks
                    w_new = w_new + self.tasks.tasks[task].weight
                if w_next == w_old + w_new:
                    # Does the stored weight match the obtained weight?
                    # Check compatibility of task sets.
                    if self.__is_compatible(J, taskset, t_val):
                        # Check if capacity + change matches stored capacity.
                        bat_upd: BatSoC = self.battery_change(
                            self.tasks.dp_timelist[time - 1],
                            self.tasks.dp_timelist[time],
                            cap,
                            J,
                        )

                        if (cap[0] + bat_upd[0], cap[1] + bat_upd[1]) == capacity:
                            local_result: DPEntry = (time - 1, cap, J)
                            if local_result[0] == self.startpoint:  # base case
                                return [local_result]
                            else:  # recurse
                                return self.get_prefix(local_result) + [local_result]

        # If everything is alright, we compute and return a solution and never get here.
        logger.error(
            "Error computing solution backwards.\n"
            f"Time: {time}, Capacity: {capacity},\nTask set: {taskset}"
        )
        print(self.setlist)
        sys.exit(2)

    def result(self) -> t.Optional[t.FrozenSet[int]]:
        """Find best end entry and set up parameters for computation of solution.
        The key part is to call self.get_prefix(...).
        """

        try:
            # Adapt recursion depth for large DP tables.
            import resource

            soft_limit, hard_limit = resource.getrlimit(resource.RLIMIT_STACK)
            new_soft_limit = (
                resource.RLIM_INFINITY
                if hard_limit == resource.RLIM_INFINITY
                else hard_limit
            )
            if soft_limit < new_soft_limit:
                resource.setrlimit(
                    resource.RLIMIT_STACK, (new_soft_limit, hard_limit)
                )
        except ImportError:
            logger.info("Module 'resource' (unix only) not found.")
        except (OSError, ValueError) as exc:
            logger.info("Could not adjust process stack limit: %s", exc)

        max_val: int = 0
        solution: t.Optional[t.Tuple[int, BatSoC, t.FrozenSet[int]]] = None
        last: int = len(self.setlist) - 1
        capacity_list: t.List[BatSoC] = list(self.setlist[last].keys())
        capacity_list.sort(reverse=True)

        for c in capacity_list:
            # Ensure that computed solution has sufficient battery capacity when
            # finishing.
            if c >= self.end_capacity:
                for S in self.setlist[last][c]:
                    # <= and not < since o/w solution can be None.
                    if max_val <= self.setlist[last][c][S]:
                        max_val = self.setlist[last][c][S]
                        solution = (last, c, S)
        if solution is not None:
            full_solution: t.List[DPEntry] = self.get_prefix(solution) + [solution]
            # Extract task-set from solution.
            taskset: t.FrozenSet[int] = frozenset(
                task for tup in full_solution for task in tup[2]
            )
            self.solution = full_solution
            self.solution_set = taskset
            return taskset
        else:
            self.solution = None
            self.solution_set = None
            return None

    @functools.cached_property
    def result_val(self) -> int:
        """Value of result (without actual tasks)"""

        assert self.solution_set is not None
        tasks_solution = map(lambda idx: self.tasks.tasks[idx], self.solution_set)
        tasks_with_weight = filter(
            lambda task: task.ttype not in self.conf.schedule.weightless,
            tasks_solution,
        )
        result = functools.reduce(lambda x, y: x + y.weight, tasks_with_weight, 0)
        return result

    @functools.cached_property
    def inverted_result_val(self) -> int:
        """To be able to compare to the timed-automata model,
        we compute the minimum amount of not-realized weight.
        """
        tasks_with_weight = filter(
            lambda task: task.ttype not in self.conf.schedule.weightless,
            self.tasks.tasks,
        )
        all_values = functools.reduce(lambda x, y: x + y.weight, tasks_with_weight, 0)
        return all_values - self.result_val

    def current_tasks(self, time: int, S: t.FrozenSet[int]) -> t.FrozenSet[int]:
        """Compute set of tasks in solution S active at time index t.
        Args:
            Time index t
            Set of all solution tasks S
        """
        active_tasks: t.Set[int] = self.tasks.timeactive[time]

        return S.intersection(active_tasks)

    def __generate_index_table(self) -> None:
        self.index_table = []
        i = 0
        for t_val in range(self.tasks.timelist[0], self.tasks.timelist[-1] + 1):
            if i < len(self.tasks.timelist) - 1 and self.tasks.timelist[i + 1] <= t_val:
                i += 1
            self.index_table.append(i)

    def __generate_dp_index_table(self) -> None:
        self.dp_index_table = []
        i = 0
        for t_val in range(self.tasks.dp_timelist[0], self.tasks.dp_timelist[-1] + 1):
            if (
                i < len(self.tasks.dp_timelist) - 1
                and self.tasks.dp_timelist[i + 1] <= t_val
            ):
                i += 1
            self.dp_index_table.append(i)

    def get_index(self, t_val: int) -> int:
        """Compute index in DP-table before time t_val.

        Args:
            Time t_val

        Returns:
            If before table starts: -1
            O/w: Largest index before time t_val
        """

        if self.index_table is None:
            self.__generate_index_table()
        assert self.index_table is not None

        if t_val < self.tasks.timelist[0]:
            return -sys.maxsize  # TODO: or -1, check usage

        # Out of range -> last value
        if t_val > self.tasks.timelist[-1]:
            return self.index_table[-1]

        return self.index_table[t_val - self.tasks.timelist[0]]

    def get_dp_index(self, t_val: int) -> int:
        # TODO: unused?!
        """Compute index in DP-table before time t_val.

        Args:
            Time t_val

        Returns:
            If before table starts: -1
            O/w: Largest index before time t_val
        """

        if self.dp_index_table is None:
            self.__generate_dp_index_table()
        assert self.dp_index_table is not None

        if t_val < self.tasks.dp_timelist[0]:
            return -sys.maxsize  # TODO: or -1, check usage

        # Out of range -> last value
        if t_val > self.tasks.dp_timelist[-1]:
            return self.dp_index_table[-1]

        return self.dp_index_table[t_val - self.tasks.dp_timelist[0]]

    def get_load(self, t_val: int) -> int:
        """Compute load within computed solution at time t_val
        Args:
            Time t_val
        Returns:
            If no solution present: -inf
            O/w: total demand - charge at time t_val
        """
        if self.solution is None or self.solution_set is None:
            return -sys.maxsize

        t = self.get_index(t_val)
        S = self.current_tasks(t, self.solution_set)
        attitude = self.get_attitude(S, t_val)
        demand = self.get_demand(S, t_val)
        sun_on = self.sun.get_sun(t_val)
        charge_rate = self.conf.attitudes[attitude].solar_charge if sun_on else 0
        return demand - charge_rate

    def get_trace(self) -> t.Optional[pd.DataFrame]:
        """Computes a trace table."""

        """Generate matrix containing the trace of the result.
        Strategy:
            Go through time-list and create table with entries for each significant
            point in time.
            2nd pass, join intervals without change.

        Return: Pandas DataFrame containing the compressed trace.
        """

        load_trace: t.List[t.Tuple[int, int, int]] = []
        itertime = iter(self.tasks.timelist)
        itersun = iter(self.sun.timestamps)
        prev = next(itertime)
        next_sun = next(itersun, None)

        # Skip sun intervals before start of schedule
        while next_sun is not None and next_sun < prev:
            next_sun = next(itersun, None)

        for t_val in itertime:
            # Compute load within interval of prev. time to time t_val.
            load = self.get_load(prev)
            # Create splits for sun changes
            while next_sun is not None and next_sun < t_val:
                assert next_sun >= prev
                duration = next_sun - prev
                load_trace.append((duration, load, prev))
                prev = next_sun
                load = self.get_load(next_sun)
                next_sun = next(itersun, None)

            # Create new row of trace table for tasks changes
            duration = t_val - prev
            load_trace.append((duration, load, prev))

            # Keep track of previous time
            prev = t_val
        # Simplify trace.
        idx = 0
        if load_trace == []:
            return None
        simple_trace = [load_trace[0]]
        for row in load_trace[1:]:
            if row[1] == simple_trace[idx][1]:
                simple_trace[idx] = (
                    simple_trace[idx][0] + row[0],  # update duration
                    simple_trace[idx][1],
                    simple_trace[idx][2],
                )
            else:
                idx += 1
                simple_trace.append(row)

        # Add last step: prev is the last point in time (see for loop over itertime).
        simple_trace.append((0, self.get_load(prev), prev))
        trace = pd.DataFrame(simple_trace, columns=["duration", "load", "timestamp"])
        return trace

    def get_trace_soc(self) -> t.Optional[pd.DataFrame]:
        """Compute battery trace with State of Charge.

        Wrapper that reads the trace and generates output
        + computation of State of Charge based on given data.
        """

        trace = self.get_trace()
        if trace is None:
            return None

        entries: t.List[t.Tuple[int, int, int]] = []
        last_capacity: BatSoC = self.start_capacity
        bat = self.sun.battery
        for row in trace.itertuples(index=False):
            entries.append((row.timestamp, last_capacity[0], last_capacity[1]))
            last_capacity = bat.charge(last_capacity, -row.load, row.duration)

        soc_trace = pd.DataFrame(entries, columns=["timestamp", "soc", "soc_b"])
        return soc_trace

    def get_trace_load(self) -> t.Optional[pd.DataFrame]:
        """Compute battery trace with Load.

        Wrapper that reads the trace and generates the output.
        """

        trace = self.get_trace()
        if trace is None:
            return None

        load_trace = pd.DataFrame(
            dict(
                timestamp=trace["timestamp"],
                load=trace["load"].shift(periods=1, fill_value=0),
            )
        )
        return load_trace

    def get_tasklists(self) -> t.Optional[t.List[pd.DataFrame]]:
        """Generate array of Pandas DataFrames containing the task lists of the
        solution."""

        if self.solution_set is None:
            return None

        # Generate array of correct length that will hold the result.
        result: t.List[t.List[t.List[t.Union[int, str]]]] = []
        counter: t.List[int] = []

        for _ in self.conf.experiments:
            result.append([])
            counter.append(0)

        for i, task in enumerate(self.tasks.tasks):
            start_time = dates.string_from_timestamp(task.start)
            if task.ttype == 0:  # TODO hack: undo 8 min shift
                start_time = dates.string_from_timestamp(task.start + (8 * 60))
            end_time = dates.string_from_timestamp(task.stop)
            duration = task.stop - task.start
            task_type = task.ttype
            scheduled = "1" if i in self.solution_set else "0"
            counter[task_type] += 1
            result[task_type].append(
                [str(counter[task_type]), start_time, end_time, duration, scheduled]
            )

        result_frames: t.List[pd.DataFrame] = []
        for idx, _ in enumerate(self.conf.experiments):
            result_frames.append(
                pd.DataFrame(
                    result[idx],
                    columns=[
                        "Access",
                        "Start Time (UTCG)",
                        "Stop Time (UTCG)",
                        "Duration (sec)",
                        "Scheduled",
                    ],
                )
            )

        return result_frames

    def view(self, out_file: t.Optional[Path] = None) -> None:
        """Simple representation of the computed solution."""

        if self.solution_set is not None:
            logger.info(
                f"\nResult Value: {self.result_val}"
                f"\nInverted    : {self.inverted_result_val}"
                f"\nResult: {self.solution_set}"
            )

            for i in self.solution_set:
                print(f"{i:3d} {self.tasks.tasks[i]}")

            if out_file:
                with open(out_file, "a") as result:
                    result.write(
                        f"+ Result Value: {self.result_val}\n"
                        f"+ Inverted:     {self.inverted_result_val}\n\n"
                        f"+ Solution Set:\n  {set(self.solution_set)}\n\n"
                        "+ Full Solution:\n"
                    )
                    result.writelines(
                        f"  - {i:3d} - {self.tasks.tasks[i]}\n"
                        for i in self.solution_set
                    )
