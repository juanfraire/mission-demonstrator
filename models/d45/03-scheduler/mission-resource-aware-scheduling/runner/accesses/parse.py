#!/usr/bin/env python3

from __future__ import annotations

import logging
import typing as t

import pandas as pd

import runner.util.csv
import runner.util.dataframe
import runner.util.dates

if t.TYPE_CHECKING:
    from runner.config.config import (
        AttitudeConfiguration,
        Configuration,
        ExperimentConfiguration,
    )


logger = logging.getLogger(__name__)


def parse_experiments(conf: Configuration) -> t.Dict[str, pd.DataFrame]:
    experiments: t.Dict[str, pd.DataFrame] = {
        exp.name: parse_experiment(conf, exp) for exp in conf.experiments.values()
    }
    return experiments


def parse_experiment(conf: Configuration, exp: ExperimentConfiguration) -> pd.DataFrame:
    df: pd.DataFrame = runner.util.csv.read(conf.paths["tables"] / exp.fname)
    df = runner.util.dataframe.convert_accesses_to_utc(df)

    attitude: AttitudeConfiguration = conf.attitudes[exp.attitude]
    crop_start: pd.Timestamp = runner.util.dates.utc_from_string(
        conf.schedule.start
    ) + pd.Timedelta(seconds=max(exp.warmup, attitude.slewing_to))
    crop_end: pd.Timestamp = runner.util.dates.utc_from_string(
        conf.schedule.end
    ) - pd.Timedelta(seconds=max(exp.cooldown, attitude.slewing_from))

    df = runner.util.dataframe.crop_table(df, crop_start, crop_end, is_sun=False)
    return df


def parse_sun(conf: Configuration) -> pd.DataFrame:
    df: pd.DataFrame = runner.util.csv.read(conf.paths["tables"] / conf.sun.fname)
    df = runner.util.dataframe.convert_accesses_to_utc(df)

    crop_start: pd.Timestamp = runner.util.dates.utc_from_string(conf.schedule.start)
    crop_end: pd.Timestamp = runner.util.dates.utc_from_string(conf.schedule.end)

    df = runner.util.dataframe.crop_table(df, crop_start, crop_end, is_sun=True)
    return df
