#!/usr/bin/env python3

from __future__ import annotations

import argparse
import json
import pathlib
import typing as t
from dataclasses import dataclass

import toml


def parse_config() -> tuple[Configuration, argparse.Namespace]:
    config_toml = _get_defaults()
    args = _parse_arguments(config_toml)
    conf = Configuration(config_toml)
    return conf, args


class Configuration:
    def __init__(self, conf: t.MutableMapping[str, t.Any]):
        self.schedule = ScheduleConfiguration(
            start=conf["schedule"]["start"],
            end=conf["schedule"]["end"],
            weightless=conf["schedule"]["weightless"],
            slewless=conf["schedule"]["slewless"],
        )

        # convert paths to absolute paths
        root = pathlib.Path(__file__).parent.parent.parent
        self.paths: t.Dict[str, pathlib.Path] = {
            k: root / v for k, v in conf["paths"].items()
        }
        self.paths["root"] = root

        self.battery: BatteryConfiguration = BatteryConfiguration(
            use_kibam=conf["battery"]["use_kibam"],
            capacity=conf["battery"]["capacity"],
            init_soc_a=conf["battery"]["init_soc_a"],
            init_soc_b=conf["battery"]["init_soc_b"],
            max_load=conf["battery"]["max_load"],
            rem_soc=conf["battery"]["rem_soc"],
            safe_mode=conf["battery"]["safe_mode"],
            c=conf["battery"]["c"],
            p=conf["battery"]["p"],
        )

        self.power: PowerConfiguration = PowerConfiguration(
            background=conf["power"]["power_background"],
            slewing=conf["power"]["power_slewing"],
        )

        self.experiments: t.Dict[str, ExperimentConfiguration] = (
            self.__parse_experiment_config(conf["experiments"])
        )

        self.sun: SunConfiguration = SunConfiguration(
            name=conf["sun"]["name"], fname=conf["sun"]["fname"]
        )

        self.attitudes: t.List[AttitudeConfiguration] = [
            AttitudeConfiguration(
                idx=attitude["idx"],
                name=attitude["name"],
                slewing_to=attitude["slewing_to"],
                slewing_from=attitude["slewing_from"],
                solar_charge=attitude["solar_charge"],
            )
            for attitude in conf["attitudes"]
        ]

    def __dump(self):
        data = {
            "schedule": str(self.schedule),
            "paths": {k: str(v) for k, v in self.paths.items()},
            "battery": str(self.battery),
            "power": str(self.power),
            "experiments": {k: str(v) for k, v in self.experiments.items()},
            "suns": str(self.sun),
            "attitudes": [str(v) for v in self.attitudes],
        }
        return data

    @staticmethod
    def __parse_experiment_config(
        experiments: t.List[t.Dict[str, t.Any]],
    ) -> t.Dict[str, ExperimentConfiguration]:
        return {
            exp["name"]: ExperimentConfiguration(
                idx=exp["idx"],
                name=exp["name"],
                fname=exp["fname"],
                attitude=exp["attitude"],
                warmup=exp["warmup"],
                cooldown=exp["cooldown"],
                power_demand=exp["power_demand"],
                cost_rate=exp["cost_rate"],
            )
            for exp in experiments
        }

    def __str__(self) -> str:
        return json.dumps(self.__dump())


@dataclass(frozen=True, repr=True)
class BatteryConfiguration:
    use_kibam: bool
    max_load: int
    capacity: int
    init_soc_a: int
    init_soc_b: int
    rem_soc: float
    safe_mode: float
    c: float
    p: float


@dataclass(frozen=True, repr=True)
class ScheduleConfiguration:
    start: str
    end: str
    weightless: t.List[int]
    slewless: t.List[int]


@dataclass(frozen=True, repr=True)
class ExperimentConfiguration:
    idx: int
    name: str
    fname: str
    attitude: int
    warmup: int
    cooldown: int
    power_demand: int
    cost_rate: int


@dataclass(frozen=True, repr=True)
class SunConfiguration:
    name: str
    fname: str


@dataclass(frozen=True, repr=True)
class AttitudeConfiguration:
    idx: int
    name: str
    slewing_to: int
    slewing_from: int
    solar_charge: int


@dataclass(frozen=True, repr=True)
class PowerConfiguration:
    background: int
    slewing: int


def _get_defaults() -> t.MutableMapping[str, t.Any]:
    config_path = pathlib.Path(__file__).parent / "defaults.toml"
    config_toml = toml.load(config_path)
    return config_toml


def _parse_arguments(conf: t.MutableMapping[str, t.Any]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        prog="DP Runner",
        description="GomX-4 DP Scheduling Runner",
    )
    parser.add_argument("--version", action="version", version="%(prog)s 0.0.1")

    _add_dp_arguments(parser, conf)

    args = parser.parse_args()
    return args


def _add_dp_arguments(
    parser: argparse.ArgumentParser, conf: t.MutableMapping[str, t.Any]
) -> None:
    parser.add_argument(
        "--start",
        type=str,
        default=conf["schedule"]["start"],
        action=_update_config("schedule", conf),
        help="start time of scheduling horizon",
    )

    parser.add_argument(
        "--end",
        type=str,
        default=conf["schedule"]["end"],
        action=_update_config("schedule", conf),
        help="end time of scheduling horizon",
    )

    parser.add_argument(
        "--init-soc-a",
        type=int,
        default=conf["battery"]["init_soc_a"],
        action=_update_config("battery", conf),
        help="initial available state of charge in mJ",
    )

    parser.add_argument(
        "--init-soc-b",
        type=int,
        default=conf["battery"]["init_soc_b"],
        action=_update_config("battery", conf),
        help="initial bound state of charge in mJ",
    )

    parser.add_argument(
        "--rem-soc",
        type=float,
        default=conf["battery"]["rem_soc"],
        action=_update_config("battery", conf),
        help="percentage of charge that needs to remain after the schedule is finished",
    )

    parser.add_argument(
        "--tables",
        type=str,
        default=conf["paths"]["tables"],
        action=_update_config("paths", conf),
        help="location of input tables",
    )


def _update_config(group: str, conf: t.MutableMapping[str, t.Any]):
    class UpdateConfig(argparse.Action):
        def __call__(self, parser, namespace, values, option_string=None) -> None:
            conf[group][self.dest] = values

    return UpdateConfig
