#!/usr/bin/env python3

from __future__ import annotations

import logging
import typing as t

import matplotlib as mpl
import matplotlib.dates as md
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd

import runner.util.csv
import runner.util.dataframe
import runner.util.dates
from runner.config.config import SunConfiguration

if t.TYPE_CHECKING:
    from runner.config.config import (
        BatteryConfiguration,
        Configuration,
        ExperimentConfiguration,
    )

logger = logging.getLogger(__name__)

DATE_FORMAT: str = "%d.%m. %H:%M"

c_soc: str = "#86bbd8"
c_load: str = "#f26419"
c_scheduled: str = "#33658a"
c_skipped: str = "#7d7f7c"
c_sun: str = "#fdca40"


def __setup_matplotlib() -> None:
    rcParams = {
        "backend": "pdf",
        "font.size": 10,
        "font.family": "serif",
        "pdf.fonttype": 42,  # TrueType font instead of Type 3
        "mathtext.fontset": "cm",  # Computer Modern font in math mode
    }
    plt.style.use("ggplot")

    mpl.rcParams.update(rcParams)


def plot_schedule_battery(conf: Configuration) -> None:
    logger.info("Plotting schedule with battery trace.")

    __setup_matplotlib()

    fig: mpl.figure.Figure = plt.figure(figsize=[15, 7])
    fig.patch.set_facecolor("black")
    fig.patch.set_alpha(0)  # transparent background
    gs: mpl.gridspec.GridSpec = mpl.gridspec.GridSpec(3, 1, height_ratios=[2, 2, 3])
    pd.plotting.register_matplotlib_converters()

    # plot access windows
    ax_accesses: mpl.axis.Axis = plt.subplot(gs[0])
    plot_experiments(ax_accesses, conf)
    ax_accesses.invert_yaxis()

    # plot battery
    ax_soc = plt.subplot(gs[1])
    ax_load = plt.subplot(gs[2])
    plot_battery(ax_soc, ax_load, conf)

    xfmt = md.DateFormatter(DATE_FORMAT)
    ax_load.xaxis.set_major_formatter(xfmt)

    fig.autofmt_xdate()

    fig.savefig(
        conf.paths["output"] / "schedule.pdf",
        bbox_inches="tight",
        facecolor=fig.get_facecolor(),
    )
    plt.close(fig)  # close figure


def plot_experiments(ax: mpl.axis.Axis, conf: Configuration) -> None:
    """Plot the access windows."""
    experiments = conf.experiments
    sun = conf.sun

    yticklabels: t.List[str] = [""] * (len(experiments) + 1)
    for exp in conf.experiments.values():
        df_accesses = runner.util.csv.read(conf.paths["output"] / exp.fname)
        df_accesses = runner.util.dataframe.convert_accesses_to_utc(df_accesses)
        plot_access_windows(ax, exp, df_accesses, exp.idx)
        if exp.name.count("_") == 1:
            base, sub = exp.name.split("_")
            yticklabels[exp.idx] = fr"$\mathit{{{base}}}_{{{sub}}}$"
        else:
            yticklabels[exp.idx] = fr"$\mathit{{{exp.name}}}$"

    path_sun = conf.paths["output"] / sun.fname
    df_sun: pd.DataFrame = runner.util.csv.read(path_sun)
    df_sun = runner.util.dataframe.convert_accesses_to_utc(df_sun)
    plot_access_windows(ax, sun, df_sun, len(experiments))
    yticklabels[-1] = f"$\\mathit{{{sun.name}}}$"

    ax.set(
        xlim=[
            runner.util.dates.utc_from_string(conf.schedule.start),
            runner.util.dates.utc_from_string(conf.schedule.end),
        ],
        ylim=[-0.5, len(experiments) + 0.5],
        yticks=np.arange(0, len(experiments) + 1),
        yticklabels=yticklabels,
    )


def plot_access_windows(
    ax: mpl.axis.Axis,
    exp: t.Union[ExperimentConfiguration, SunConfiguration],
    df: pd.DataFrame,
    idx: int,
) -> None:
    """Plot the accesses belonging to one data frame."""

    if isinstance(exp, SunConfiguration):
        color = c_sun
    elif "Scheduled" in df.columns:
        color = np.array([c_skipped, c_scheduled])[df["Scheduled"]]
    else:
        color = c_skipped

    ax.hlines(
        np.full(shape=df.shape[0], fill_value=idx),
        df["Start Time (UTCG)"],
        df["Stop Time (UTCG)"],
        color=color,
        alpha=0.7,
        lw=10,
    )


def plot_battery(ax_soc: mpl.axis.Axis, ax_load: mpl.axis.Axis, conf: Configuration):
    path_soc = conf.paths["output"] / "battery_trace_soc.csv"
    df_soc: pd.DataFrame = runner.util.csv.read(path_soc)
    df_soc = runner.util.dataframe.convert_timestamp_to_utc(df_soc)

    path_load = conf.paths["output"] / "battery_trace_load.csv"
    df_load: pd.DataFrame = runner.util.csv.read(path_load)
    df_load = runner.util.dataframe.convert_timestamp_to_utc(df_load)

    utc_start = runner.util.dates.utc_from_string(conf.schedule.start)
    utc_end = runner.util.dates.utc_from_string(conf.schedule.end)

    soc = plot_soc(ax_soc, df_soc, utc_start, utc_end, conf.battery)
    load = plot_load(ax_load, df_load, utc_start, utc_end)

    return soc, load


def plot_soc(
    ax: mpl.axis.Axis,
    df: pd.DataFrame,
    start: pd.Timestamp,
    stop: pd.Timestamp,
    battery: BatteryConfiguration,
    column: str = "soc",
    lw: int = 1,
):
    if df.at[0, "soc_b"] == 0:  # LiBaM trace
        (soc,) = ax.plot(
            df["timestamp"],
            df[column] / battery.capacity,
            c=c_soc,
            lw=lw,
            label="State of Charge",
        )
        ax.legend(loc="upper right")
    else:  # KiBaM trace
        kib_cap = battery.capacity
        kib_c = battery.c
        (soc,) = ax.plot(  # available charge
            df["timestamp"],
            df[column] / (kib_cap * kib_c),
            c=c_soc,
            lw=lw,
            label="Available Charge",
        )

        ax.fill_between(  # bound charge
            df["timestamp"],
            df["soc_b"] / (kib_cap * (1 - kib_c)),
            color="#f26419",
            alpha=0.2,
            lw=0,
            label="Bound Charge",
        )
        ax.legend(loc="upper right")

    ax.set(
        xlim=[start, stop],
        ylim=[battery.safe_mode, 1],
        xticklabels=[],
    )
    return soc


def plot_load(
    ax: mpl.axis.Axis,
    df: pd.DataFrame,
    start: pd.Timestamp,
    stop: pd.Timestamp,
    column: str = "load",
    lw: int = 1,
):
    ax.axhline(c="#363737", lw=2, alpha=0.7)

    (load,) = ax.step(
        df["timestamp"], df[column], where="pre", c=c_load, lw=lw, label="Load"
    )
    ax.legend(loc="upper right")

    ax.set(xlim=[start, stop], xticklabels=[])
    return load
