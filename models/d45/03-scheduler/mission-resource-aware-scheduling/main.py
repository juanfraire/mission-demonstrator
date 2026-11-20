#!/usr/bin/env python3

from __future__ import annotations

import logging

import runner.accesses.export
import runner.config.config
import runner.config.logs as logs
import runner.dp.dp
import runner.plot.schedule

logger = logging.getLogger(__name__)


def main() -> None:
    conf, _ = runner.config.config.parse_config()
    logs.setup_logger(conf)

    runner.dp.dp.run_dp_scheduling(conf)
    runner.plot.schedule.plot_schedule_battery(conf)
    runner.accesses.export.export_data(conf)


if __name__ == "__main__":
    main()
