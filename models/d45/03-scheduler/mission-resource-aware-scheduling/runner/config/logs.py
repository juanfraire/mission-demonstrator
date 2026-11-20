#!/usr/bin/env python3

from __future__ import annotations

import logging
import typing as t

if t.TYPE_CHECKING:
    from runner.config.config import Configuration


def setup_logger(conf: Configuration):
    # create logger
    logger = logging.getLogger("runner")
    logger.setLevel(logging.DEBUG)

    # create formatter
    formatter = logging.Formatter(
        "%(asctime)s - %(name)s - %(levelname)s - %(message)s"
    )

    # create console handler and set level to INFO
    console_handler = logging.StreamHandler()
    console_handler.setLevel(logging.INFO)
    console_handler.setFormatter(formatter)

    # create file handler and set level to DEBUG
    debug_handler = logging.FileHandler(
        conf.paths["logs"] / "debug.log", encoding="utf8"
    )
    debug_handler.setLevel(logging.DEBUG)
    debug_handler.setFormatter(formatter)

    # create file handler and set level to ERROR
    error_handler = logging.FileHandler(
        conf.paths["logs"] / "error.log", encoding="utf8"
    )
    error_handler.setLevel(logging.ERROR)
    error_handler.setFormatter(formatter)

    # add ch to logger
    logger.addHandler(console_handler)
    logger.addHandler(debug_handler)
    logger.addHandler(error_handler)
