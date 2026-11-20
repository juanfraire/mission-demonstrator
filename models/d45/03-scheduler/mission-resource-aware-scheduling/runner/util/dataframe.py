#!/usr/bin/env python3

import typing as t

import numpy as np
import pandas as pd

from . import dates

COL_START = "Start Time (UTCG)"
COL_STOP = "Stop Time (UTCG)"
COL_DURATION = "Duration (sec)"


def convert_accesses_to_utc(df: pd.DataFrame) -> pd.DataFrame:
    """Convert date strings to :py:class:`pandas.Timestamp` objects.

    Args:
        df: The data frame containing the accesses.

    Returns:
        A modified copy of the data frame.

    """
    return apply_functions_to_df(df, [COL_START, COL_STOP], dates.utc_from_string)


def convert_accesses_to_str(df: pd.DataFrame) -> pd.DataFrame:
    """Convert :py:class:`pandas.Timestamp` objects to date strings.

    Args:
        df: The data frame containing the accesses.

    Returns:
        A modified copy of the data frame.

    """
    return apply_functions_to_df(df, [COL_START, COL_STOP], dates.string_from_utc)


def convert_accesses_to_iso(df: pd.DataFrame) -> pd.DataFrame:
    """Convert date strings to ISO 8601 format.

    Args:
        df: The data frame containing the accesses.

    Returns:
        A modified copy of the data frame.

    """
    return apply_functions_to_df(df, [COL_START, COL_STOP], dates.iso_from_string)


def convert_accesses_to_timestamp(df: pd.DataFrame) -> pd.DataFrame:
    """Convert date strings to to unix timestamps.

    Args:
        df: The data frame containing the accesses.

    Returns:
        A modified copy of the data frame.

    """
    return apply_functions_to_df(df, [COL_START, COL_STOP], dates.timestamp_from_string)


def convert_timestamp_to_utc(
    df: pd.DataFrame, columns: t.Iterable[str] = ("timestamp",)
) -> pd.DataFrame:
    """Convert unix timestamps to :py:class:`pandas.Timestamp` objects.

    Args:
        df: The data frame containing telemetry.
        columns: The iterable of column names to be converted.

    Returns:
        A modified copy of the data frame.

    """
    return apply_functions_to_df(df, columns, dates.utc_from_timestamp)


def apply_functions_to_df(
    df: pd.DataFrame, columns: t.Iterable[str], func: t.Callable[[t.Any], t.Any]
) -> pd.DataFrame:
    """Apply a function to given columns in data frame.

    Args:
        df: The data frame.
        columns: The iterable of column names.
        func: The function to apply.

    Returns:
        A modified copy of the data frame.

    """
    df_res: pd.DataFrame = df.copy()
    for col_label in columns:
        df_res[col_label] = df[col_label].apply(func)
    return df_res


def crop_table(
    df: pd.DataFrame,
    start: pd.Timestamp,
    stop: pd.Timestamp,
    is_sun: bool = False,
) -> pd.DataFrame:
    # update duration, i.e. remove fractional part / milliseconds
    df[COL_DURATION] = (df[COL_STOP] - df[COL_START]).apply(lambda x: x.total_seconds())

    if is_sun:
        # for insolaton: take all windows that overlap with the scheduling horizon
        mask = (df[COL_STOP] > start) & (df[COL_START] < stop)
    else:
        # for experiments: only take windows that fall completely within the scheduling
        # horizon
        mask = (df[COL_START] >= start) & (df[COL_STOP] <= stop)
        df["Scheduled"] = np.zeros(mask.shape[0], dtype=int)

    return df.loc[mask]
