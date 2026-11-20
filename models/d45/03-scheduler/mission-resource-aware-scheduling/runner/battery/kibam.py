#!/usr/bin/env python3

from __future__ import annotations

import typing as t
from math import exp


class Depletion(Exception):
    """Exception used to indicate battery depletion."""

    def __init__(self, depletion: float, soc_a: float):
        self.depletion = depletion
        self.soc_a = soc_a

    def __str__(self):
        return (
            f"KiBaM depleted. SoC fell below threshold: {self.soc_a} < {self.depletion}"
        )


class FunctionalKiBaM(object):
    @classmethod
    def functional_kibam(
        cls,
        capacity: float,
        depletion: float = 0,
        p: float = 0.01,
        c: float = 0.5,
    ) -> t.Callable[[float, float, float, float, bool], t.Tuple[float, float]]:
        max_a: float = c * capacity
        max_b: float = (1 - c) * capacity

        calculate_q = cls.__calculate_q(p, c)
        calculate_r = cls.__calculate_r(p, c)
        calculate_s = cls.__calculate_s(p, c)

        search = cls.__search(max_a, calculate_q, calculate_r, calculate_s)
        calculate_b_sufficient = cls.__calculate_b_sufficient(p, c, max_b)
        under_approx_load = cls.__under_approx_load(max_a)
        sufficient_compensate_diffusion = cls.__sufficient_compensate_diffusion(
            p, c, capacity
        )

        def update(
            soc_a: float,
            soc_b: float,
            time: float,
            load: float,
            exact_hit_max: bool = True,
        ) -> t.Tuple[float, float]:
            q_a, q_b = calculate_q(time)
            r_a, r_b = calculate_r(time)
            s_a, s_b = calculate_s(time)

            if soc_a == max_a and sufficient_compensate_diffusion(load, soc_b):
                b_new = calculate_b_sufficient(soc_b, q_b, r_b, s_b, time)
                return (soc_a, b_new)
            else:
                a_new = cls.__calculate_a(soc_a, soc_b, q_a, r_a, s_a, load)
                if a_new > max_a:  # limited capacity
                    if exact_hit_max:
                        _, upper = search(soc_a, soc_b, load, time)

                        q_a, q_b = calculate_q(upper)
                        r_a, r_b = calculate_r(upper)
                        s_a, s_b = calculate_s(upper)

                        load_approx = under_approx_load(soc_a, soc_b, q_a, r_a, s_a)

                        b_tmp = cls.__calculate_b(
                            soc_a, soc_b, q_b, r_b, s_b, load_approx
                        )

                        _, q_b = calculate_q(time - upper)
                        _, r_b = calculate_r(time - upper)
                        _, s_b = calculate_s(time - upper)

                        b_new = calculate_b_sufficient(
                            b_tmp, q_b, r_b, s_b, time - upper
                        )
                        return (max_a, b_new)
                    else:
                        load_approx = under_approx_load(soc_a, soc_b, q_a, r_a, s_a)
                        b_new = cls.__calculate_b(
                            soc_a, soc_b, q_b, r_b, s_b, load_approx
                        )
                        return (max_a, b_new)
                else:
                    b_new = cls.__calculate_b(soc_a, soc_b, q_b, r_b, s_b, load)

                    if a_new < depletion:  # only location where depletion could occur
                        raise Depletion(depletion, a_new)

                    return (a_new, b_new)

        return update

    @classmethod
    def __search(
        cls,
        max_a: float,
        calculate_q: t.Callable[[float], t.Tuple[float, float]],
        calculate_r: t.Callable[[float], t.Tuple[float, float]],
        calculate_s: t.Callable[[float], t.Tuple[float, float]],
    ) -> t.Callable[..., t.Tuple[float, float]]:
        def _search(
            soc_a: float, soc_b: float, load: float, time: float, eps: float = 1e-10
        ) -> t.Tuple[float, float]:
            upper: float = time
            lower: float = 0

            while upper - lower > eps:  # not reached desired precision
                t: float = (upper - lower) / 2  # do binary search

                q_a, _ = calculate_q(lower + t)
                r_a, _ = calculate_r(lower + t)
                s_a, _ = calculate_s(lower + t)

                a1: float = cls.__calculate_a(soc_a, soc_b, q_a, r_a, s_a, load)

                if a1 > max_a:  # limited capacity
                    upper -= t
                else:
                    lower += t
            return lower, upper

        return _search

    @staticmethod
    def __calculate_a(
        soc_a: float, soc_b: float, q_a: float, r_a: float, s_a: float, load: float
    ) -> float:
        a1: float = q_a * soc_a + r_a * soc_b + s_a * load
        return a1

    @staticmethod
    def __calculate_b(
        soc_a: float, soc_b: float, q_b: float, r_b: float, s_b: float, load: float
    ) -> float:
        b1: float = q_b * soc_a + r_b * soc_b + s_b * load
        return b1

    @staticmethod
    def __calculate_b_sufficient(
        p: float, c: float, max_b: float
    ) -> t.Callable[[float, float, float, float, float], float]:
        k: float = p / (c * (1 - c))

        def _calculate_b_sufficient(
            soc_b: float, q_b: float, r_b: float, s_b: float, time: float
        ) -> float:
            # independent from load
            e: float = exp(-c * k * time)
            b1: float = e * soc_b + (1 - e) * max_b
            return b1

        return _calculate_b_sufficient

    @staticmethod
    def __calculate_q(p: float, c: float) -> t.Callable[[float], t.Tuple[float, float]]:
        k: float = p / (c * (1 - c))

        def _calculate_q(time: float) -> t.Tuple[float, float]:
            q_a: float = (1 - c) * exp(-k * time) + c
            q_b: float = 1 - q_a
            return q_a, q_b

        return _calculate_q

    @staticmethod
    def __calculate_r(p: float, c: float) -> t.Callable[[float], t.Tuple[float, float]]:
        k: float = p / (c * (1 - c))

        def _calculate_r(time: float) -> t.Tuple[float, float]:
            r_a: float = -c * exp(-k * time) + c
            r_b: float = 1 - r_a
            return r_a, r_b

        return _calculate_r

    @staticmethod
    def __calculate_s(p: float, c: float) -> t.Callable[[float], t.Tuple[float, float]]:
        k: float = p / (c * (1 - c))

        def _calculate_s(time: float) -> t.Tuple[float, float]:
            s_a: float = ((1 - c) * (exp(-k * time) - 1)) / k - time * c
            s_b: float = -time - s_a
            return s_a, s_b

        return _calculate_s

    @staticmethod
    def __under_approx_load(
        max_a: float,
    ) -> t.Callable[[float, float, float, float, float], float]:
        def _under_approx_load(
            soc_a: float, soc_b: float, q_a: float, r_a: float, s_a: float
        ) -> float:
            i_approx: float = -(q_a / s_a) * soc_a - (r_a / s_a) * soc_b + max_a / s_a
            return i_approx

        return _under_approx_load

    @staticmethod
    def __sufficient_compensate_diffusion(
        p: float, c: float, capacity: float
    ) -> t.Callable[[float, float], bool]:
        def _sufficient_compensate_diffusion(load: float, soc_b: float) -> bool:
            diff: float = p * (soc_b / (1 - c) - capacity)
            return load <= diff

        return _sufficient_compensate_diffusion
