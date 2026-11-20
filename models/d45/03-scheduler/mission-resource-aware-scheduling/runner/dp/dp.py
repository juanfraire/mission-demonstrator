#!/usr/bin/env python3

from __future__ import annotations

import logging
import sys
import typing as t
from timeit import default_timer as timer

import runner.accesses.parse
import runner.accesses.sun
import runner.accesses.task
import runner.dp.table

if t.TYPE_CHECKING:
    from runner.config.config import Configuration

logger = logging.getLogger(__name__)


def run_dp_scheduling(conf: Configuration) -> int:
    logger.info("Initialising application.")
    logger.debug(conf)

    sun = runner.accesses.sun.ReadSun(conf)

    experiments = runner.accesses.parse.parse_experiments(conf)

    tasks = runner.accesses.task.TaskSet(conf)
    tasks.add_tasks(experiments)
    # tasks.view()

    logger.info("Running DP.")

    tasks.generate_dp_timelist()
    dp: runner.dp.table.DPTable = runner.dp.table.DPTable(tasks, sun, conf)
    dp.init_table()
    start_time: float = timer()  # measure running time - start
    dp.fill()
    end_time: float = timer()  # measure running time - end
    logger.info(f"Running time: {end_time - start_time:.3f} sec.")
    with open(conf.paths["output"] / "result.txt", "w") as result:
        result.write(
            "Analysis Results\n================\n\n"
            f"+ Time: {end_time - start_time:.3f} s\n\n"
        )

    # write memory usage to file
    memory_usage = dp.get_memory_usage()
    memory_usage_file = conf.paths["output"] / "memory-usage.csv"
    if memory_usage is not None:
        memory_usage.to_csv(memory_usage_file, index=False)

    dp.result()
    dp.view(conf.paths["output"] / "result.txt")

    logger.info("Creating csv-files containing the result.")

    # regular trace
    if (trace := dp.get_trace()) is not None:
        trace.to_csv(conf.paths["output"] / "dp_trace.csv", index=False)

    # battery trace with soc values
    if (trace := dp.get_trace_soc()) is not None:
        trace.to_csv(conf.paths["output"] / "battery_trace_soc.csv", index=False)

    # battery trace with load values
    if (trace := dp.get_trace_load()) is not None:
        trace.to_csv(conf.paths["output"] / "battery_trace_load.csv", index=False)

    # Use input file names to generate output for task types.
    tasklists = dp.get_tasklists()
    if tasklists is None:
        logger.error("No task list created.")
        sys.exit(1)
    for exp in conf.experiments.values():
        file_name = conf.paths["output"] / exp.fname
        tasklists[exp.idx].to_csv(file_name, index=False)

    # Write sun file restricted to time window into output directory.
    sun.get_sun_intervals()
    return dp.result_val
