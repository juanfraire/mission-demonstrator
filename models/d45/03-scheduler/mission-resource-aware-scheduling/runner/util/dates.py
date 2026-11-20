#!/usr/bin/env python3

import typing as t

import numpy as np
import pandas as pd


def utc_from_timestamp(
    timestamp: t.Union[int, pd.Series]
) -> t.Union[pd.Timestamp, pd.Series]:
    """Parse unix timestamp(s) to Pandas Timestamps.

    Args:
        timestamp: Unix timestamp(s) in seconds.

    Note:
        Do not use :py:meth:`pandas.Timestamp.fromtimestamp` because it uses local
        time zone.

    Returns:
        The parsed Timestamp object(s).

    """
    return pd.to_datetime(timestamp, unit="s", utc=True)


def timestamp_from_utc(
    date: t.Union[pd.Timestamp, pd.Series]
) -> t.Union[int, pd.Series]:
    """Convert date(s) to unix timestamps.

    Args:
        date: The Pandas Timestamp date(s).

    Returns:
        The unix timestamp(s) in seconds.

    """
    if isinstance(date, pd.Series):
        return (date.astype(np.int64) / 1e9).astype(np.uint64)
    else:
        return int(date.timestamp())


def utc_from_string(
    date_string: t.Union[str, pd.Series]
) -> t.Union[pd.Timestamp, pd.Series]:
    """Parse date string(s) to Pandas Timestamps.

    Args:
        date_string: Date string(s) in the format ``%d %b %Y %H:%M:%S``.

    Example:
        A valid input string is ``12 Mar 2018 07:00:00``.

    Returns:
        The parsed Timestamp object(s).

    """
    return pd.to_datetime(
        date_string, format="%d %b %Y %H:%M:%S", exact=False, utc=True
    )


def string_from_utc(
    date: t.Union[pd.Timestamp, pd.DatetimeIndex], millis: bool = True
) -> str:
    """Convert date(s) to string representation.

    Args:
        date: The Pandas Timestamp date(s).
        millis: Flag indicating whether to output milliseconds (3 digits).

    Returns:
        The formatted string representation(s) including three digits of milliseconds.

    """
    if millis:
        return str(date.strftime("%d %b %Y %H:%M:%S.%f"))[:-3]
    else:
        return str(date.strftime("%d %b %Y %H:%M:%S"))


def iso_from_utc(date: pd.Timestamp) -> str:
    """Convert date to ISO 8601 string format.

    Args:
        date: The Pandas Timestamp date.

    Returns:
        The formatted string representation in ISO 8601 format.

    """
    assert date.tzname() == "UTC"
    return date.strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"


def iso_from_string(date_string: str) -> str:
    """Convert date string to ISO 8601 string format.

    Args:
        date_string: Date string(s) in the format ``%d %b %Y %H:%M:%S``.

    Returns:
        The formatted string representation in ISO 8601 format.

    """
    return iso_from_utc(utc_from_string(date_string))


def timestamp_from_string(date_string: str) -> int:
    """Parse date string to unix timestamp.

    Args:
        date_string: Date string(s) in the format ``%d %b %Y %H:%M:%S``.

    Example:
        A valid input string is ``12 Mar 2018 07:00:00``.

    Returns:
        The unix timestamp(s) in seconds.

    """
    return timestamp_from_utc(utc_from_string(date_string))


def string_from_timestamp(timestamp: int, millis: bool = True) -> str:
    """Convert unix timestamp to string representation.

    Args:
        timestamp: Unix timestamp in seconds.
        millis: Flag indicating whether to output milliseconds (3 digits).

    Returns:
        The formatted string representation(s) including three digits of milliseconds.

    """
    return string_from_utc(utc_from_timestamp(timestamp), millis)
