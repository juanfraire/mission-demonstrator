# Resource-Aware Scheduling for GomX-4A

This repository contains a standalone Python implementation of a dynamic-programming scheduler for a GomX-4A satellite scenario. It is the software artifact documented in MISSION Deliverable D1.3, "Resource Aware Scheduling: Tool & Manual".

The tool selects a valuable subset of candidate mission activities over a finite planning horizon while checking operational constraints such as:

- access windows for payload, communication, and inter-satellite-link activities;
- attitude requirements and slewing time;
- background, activity, and slewing power demand;
- solar charging windows; and
- battery safety and end-of-horizon state-of-charge requirements.

The repository does not propagate orbits and does not compute access windows from TLEs or ephemerides. It schedules over precomputed CSV windows provided in `data/input/`.

## Repository Layout

```text
.
|-- main.py                         # CLI entry point
|-- pyproject.toml                  # Python package and dependency metadata
|-- uv.lock                         # Locked dependency set for uv users
|-- runner/
|   |-- accesses/                   # Input parsing and schedule export
|   |-- battery/                    # Linear and KiBaM battery models
|   |-- config/                     # Default TOML configuration and CLI parsing
|   |-- dp/                         # Dynamic-programming scheduler
|   |-- plot/                       # Schedule and battery plot generation
|   `-- util/                       # CSV, date, and dataframe helpers
`-- data/
    |-- input/                      # GomX-4A access and sun-window CSV files
    |-- output/                     # Generated schedules and traces
    `-- logs/                       # Runtime logs
```

## Requirements

- Python 3.13 or newer
- Either `uv` or a standard Python virtual environment

The main runtime dependencies are `matplotlib`, `numpy`, `pandas`, `toml`, and `tqdm`.

## Quick Start With uv

Install dependencies from the lock file and run the default GomX-4A scenario:

```bash
uv sync --locked
uv run main.py
```

The default run uses the 18-hour horizon configured in `runner/config/defaults.toml`:

```text
10 May 2021 00:57:38 UTC to 10 May 2021 18:57:38 UTC
```

On a typical laptop the dynamic-programming phase can take a few minutes.

## Quick Start Without uv

You can also use a normal Python environment:

```bash
python3 -m venv .venv
. .venv/bin/activate
pip install -e .
python main.py
```

If Matplotlib cannot write to its default cache location, set a local cache directory:

```bash
MPLCONFIGDIR=.matplotlib python main.py
```

## Command-Line Options

The tool reads defaults from `runner/config/defaults.toml`. A small set of values can be overridden from the command line:

```bash
python main.py \
  --start "10 May 2021 00:57:38" \
  --end "10 May 2021 18:57:38" \
  --tables data/input \
  --init-soc-a 119808000 \
  --init-soc-b 119808000 \
  --rem-soc 0.6
```

Available options:

| Option | Meaning |
| --- | --- |
| `--start` | Start of the scheduling horizon, formatted as `DD Mon YYYY HH:MM:SS`. |
| `--end` | End of the scheduling horizon, formatted as `DD Mon YYYY HH:MM:SS`. |
| `--tables` | Directory containing the input CSV access-window files. |
| `--init-soc-a` | Initial available battery charge in mJ. |
| `--init-soc-b` | Initial bound battery charge in mJ. |
| `--rem-soc` | Required remaining battery fraction at the end of the horizon. |

Other scenario parameters, including task definitions, attitudes, power demand, and battery constants, are currently edited in `runner/config/defaults.toml`.

## Input Data

Each scheduled activity type is configured in `runner/config/defaults.toml` under `[[experiments]]`. The `fname` field points to a CSV file in `data/input/`.

Experiment CSV files use the following columns:

```text
Access,Start Time (UTCG),Stop Time (UTCG),Duration (sec)
```

The sun-exposure CSV uses:

```text
Start Time (UTCG),Stop Time (UTCG),Duration (sec)
```

Timestamps are parsed as UTC. Experiment windows must fit completely inside the scheduling horizon after accounting for warm-up, cool-down, and slewing margins. Sun windows only need to overlap the horizon.

## Configuration

The default configuration file is `runner/config/defaults.toml`. Its main sections are:

- `[schedule]`: horizon, weightless task types, and task types that can be chained without slewing;
- `[paths]`: input, output, and log directories;
- `[battery]`: battery capacity, initial state, safety limits, and KiBaM parameters;
- `[power]`: background and slewing power demand;
- `[[experiments]]`: activity type definitions, input files, attitudes, power demand, and value rates;
- `[sun]`: solar exposure input file; and
- `[[attitudes]]`: attitude names, slewing times, and solar charge rates.

Activity value is currently represented as:

```text
activity value = cost_rate * activity duration
```

The scheduler maximizes the total value of the selected activities subject to the resource and compatibility constraints.

## Outputs

Running `main.py` writes outputs to `data/output/`:

| File | Description |
| --- | --- |
| `result.txt` | Runtime, objective value, selected task set, and solution details. |
| `schedule.pdf` | Plot of access windows, selected activities, sun exposure, battery state, and load. |
| `schedule.json` | Machine-readable schedule and battery/load prediction data. |
| `battery_trace_soc.csv` | Battery state-of-charge trace. |
| `battery_trace_load.csv` | Power/load trace. |
| `dp_trace.csv` | Dynamic-programming trace for the selected solution. |
| `memory-usage.csv` | Approximate DP table growth and memory usage over time. |
| `<input-file-name>.csv` | Per-activity output table, including the `scheduled` flag. |

Logs are written to `data/logs/debug.log` and `data/logs/error.log`.

## Reproducing the Reference Run

From a clean checkout:

```bash
uv sync --locked
uv run main.py
```

Expected high-level behavior:

- the DP run completes successfully;
- `data/output/result.txt` reports the runtime and objective value;
- `data/output/schedule.pdf` is regenerated; and
- `data/output/schedule.json` contains the selected activities and predicted resource traces.

The exact runtime depends on the machine. In the local run used while drafting the deliverable, the DP phase took approximately 208 seconds for the default 18-hour GomX-4A scenario.

## Continuous Integration

The GitLab CI job uses Python 3.13, installs `uv`, runs:

```bash
uv sync --locked
uv run main.py
```

and stores `data/logs/*` and `data/output/*` as job artifacts.

## Current Scope and Limitations

This is a standalone research and demonstration artifact. It no longer contains GomSpace interfaces and should not be interpreted as flight-operations software.

Known limitations:

- access and sun windows must be generated outside this tool;
- the default scenario is GomX-4A-specific;
- only a subset of configuration values can currently be changed from the command line;
- the objective is a weighted sum of scheduled activity durations;
- the model does not include onboard storage, downlink volume, stochastic access uncertainty, or an interactive UI; and
- some output formatting remains scenario-specific and should be generalized before adding non-GomX scenarios.

## Development

Install development dependencies with:

```bash
uv sync --locked --group dev
```

Run the linter with:

```bash
uv run ruff check .
```

There is currently no dedicated unit-test suite. The main regression check is to run the default scenario and inspect the generated output artifacts.

## License

License information should be added before public release.
