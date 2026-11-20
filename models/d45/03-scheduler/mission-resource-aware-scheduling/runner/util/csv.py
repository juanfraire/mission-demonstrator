#!/usr/bin/env python3

import pathlib
import typing as t

import pandas as pd


def read(fname: t.Union[str, pathlib.Path], **kwargs) -> pd.DataFrame:
    """Parse `csv` data files.

    Args:
        fname: The input file name.
        **kwargs: Arguments passed to the :py:meth:`pandas.read_csv` call.

    Returns:
        The parsed data frame.

    """
    return pd.read_csv(fname, **kwargs)


def export(df: pd.DataFrame, fname: t.Union[str, pathlib.Path], **kwargs) -> None:
    """Export data frames to `csv`.

    Args:
        df: The data frame to export.
        fname: The output file name.
        **kwargs: Arguments passed to the :py:meth:`pandas.DataFrame.to_csv` call.

    """
    df.to_csv(path_or_buf=fname, index=False, float_format="%.3f", **kwargs)
