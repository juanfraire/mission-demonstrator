#!/usr/bin/env python3

from __future__ import annotations

import json
import logging
import typing as t

import pandas as pd

import runner.util.csv
import runner.util.dataframe
import runner.util.dates

if t.TYPE_CHECKING:
    from runner.config.config import (
        Configuration,
        ExperimentConfiguration,
        SunConfiguration,
    )

logger = logging.getLogger(__name__)


def export_data(conf: Configuration):
    schedule = schedule_to_json(conf)
    soc, load = battery_prediction_to_json(conf)
    data = {
        "start": runner.util.dates.timestamp_from_string(conf.schedule.start),
        "end": runner.util.dates.timestamp_from_string(conf.schedule.end),
        "schedule": schedule,
        "prediction": {"soc": soc, "load": load},
    }
    with open(conf.paths["output"] / "schedule.json", "w") as json_out:
        json.dump(data, json_out)


def schedule_to_json(conf: Configuration):
    schedule = [
        {
            "name": exp.name,
            "accesses": accesses_to_json(conf, exp),
        }
        for exp in conf.experiments.values()
    ] + [
        {
            "name": conf.sun.name,
            "accesses": sun_to_json(conf, conf.sun),
        }
    ]
    return schedule


def accesses_to_json(conf: Configuration, exp: ExperimentConfiguration):
    df: pd.DataFrame = runner.util.csv.read(conf.paths["output"] / exp.fname)
    df = runner.util.dataframe.convert_accesses_to_timestamp(df)
    df = df.rename(columns={"Start Time (UTCG)": "start", "Stop Time (UTCG)": "stop"})
    df["scheduled"] = df["Scheduled"] == 1
    df = df[["start", "stop", "scheduled"]]
    accesses = df.to_dict("records")
    return accesses


def sun_to_json(conf: Configuration, sun: SunConfiguration):
    df: pd.DataFrame = runner.util.csv.read(conf.paths["output"] / sun.fname)
    df = runner.util.dataframe.convert_accesses_to_timestamp(df)
    df = df.rename(columns={"Start Time (UTCG)": "start", "Stop Time (UTCG)": "stop"})
    df = df[["start", "stop"]]
    accesses = df.to_dict("records")
    return accesses


def battery_prediction_to_json(conf: Configuration):
    df_soc: pd.DataFrame = runner.util.csv.read(
        conf.paths["output"] / "battery_trace_soc.csv"
    )
    df_soc = df_soc.rename(
        columns={"timestamp": "time", "soc": "value_a", "soc_b": "value_b"}
    )
    soc = df_soc.to_dict("records")

    df_load: pd.DataFrame = runner.util.csv.read(
        conf.paths["output"] / "battery_trace_load.csv"
    )
    df_load = df_load.rename(columns={"timestamp": "time", "load": "value"})

    load = df_load.to_dict("records")
    return soc, load


def __merge_isl_chunks(activationPeriods: list[dict[str, int]]) -> list[dict[str, int]]:
    newPeriods: list[dict[str, int]] = []

    if activationPeriods:
        last_end: int = activationPeriods[0]["start"]
        rows: list[dict[str, int]] = []

        for period in activationPeriods:
            if period["start"] == last_end:
                rows.append(period)
            else:
                newPeriods.append({"start": rows[0]["start"], "end": rows[-1]["end"]})
                rows = [period]
            last_end = period["end"]

        newPeriods.append({"start": rows[0]["start"], "end": rows[-1]["end"]})

    return newPeriods


def __merge_isl_chunks_df(df: pd.DataFrame) -> pd.DataFrame:
    records: list[dict[str, int]] = df.to_dict("records")
    new_records: list[dict[str, int]] = __merge_isl_chunks(records)
    new_df: pd.DataFrame = pd.DataFrame.from_records(new_records)
    return new_df
