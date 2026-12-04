// The storyline project: a hobby weather-station club cleans its sensor readings and forecasts tomorrow's temperature.
// Variants (`CLEAN_PY.buggyConversion`, …) are what scripted edits, bots and later the tool simulators use.

export const README = `# Weather Cleaner

Cleans raw readings from the club's weather stations and forecasts tomorrow's temperature.

## Setup

\`\`\`bash
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
\`\`\`

## Clean the data

\`\`\`bash
python src/clean.py --input data/raw_readings.csv --output data/clean_readings.csv
\`\`\`
`

export const REQUIREMENTS = `pandas
`

export const GITIGNORE = `# Secrets and environments
.env
.venv/
venv/

# Python caches
__pycache__/
*.pyc
.pytest_cache/

# Generated output
outputs/
`

/** A fake secret that must never be committed. */
export const DOT_ENV = `WEATHER_API_KEY=demo-4f9a-not-a-real-key
`

export const RAW_READINGS = `station_id,timestamp,temperature,unit,humidity
ST01,2026-03-01 06:00,4.2,C,81
ST01,2026-03-01 12:00,9.8,C,64
ST01,2026-03-01 18:00,,C,70
ST02,2026-03-01 06:00,39.6,F,85
ST02,2026-03-01 12:00,48.2,F,60
ST02,2026-03-01 12:00,48.2,F,60
ST02,2026-03-01 18:00,44.1,F,
ST03,2026-03-01 06:00,3.1,C,88
ST03,2026-03-01 12:00,8.4,C,71
ST03,2026-03-01 18:00,6.0,C,77
`

/** Two extra readings for a `data:` commit. */
export const RAW_READINGS_MORE = `${RAW_READINGS}ST01,2026-03-02 06:00,3.7,C,84
ST02,2026-03-02 06:00,38.3,F,88
`

const cleanPy = (conversion: string) => `import argparse

import pandas as pd


def load_readings(path):
    """Load raw sensor readings and check the expected columns are there."""
    df = pd.read_csv(path)
    expected = {"station_id", "timestamp", "temperature", "unit", "humidity"}
    missing = expected - set(df.columns)
    if missing:
        raise ValueError(f"Missing columns: {missing}")
    return df


def to_celsius(value, unit):
    """Convert a temperature to degrees Celsius."""
    if unit == "F":
        return ${conversion}
    if unit == "C":
        return value
    raise ValueError(f"Unknown unit: {unit}")


def is_plausible(temp_c):
    """Readings outside -60..60 °C are sensor errors."""
    return -60 <= temp_c <= 60


def fill_missing(df):
    """Fill gaps with the station's average value."""
    for column in ["temperature", "humidity"]:
        df[column] = df.groupby("station_id")[column].transform(
            lambda s: s.fillna(s.mean())
        )
    return df


def drop_duplicates(df):
    """Remove readings that were recorded twice."""
    return df.drop_duplicates(subset=["station_id", "timestamp"])


def main():
    parser = argparse.ArgumentParser(description="Clean raw weather readings.")
    parser.add_argument("--input", default="data/raw_readings.csv")
    parser.add_argument("--output", default="data/clean_readings.csv")
    args = parser.parse_args()

    df = load_readings(args.input)
    df["temperature"] = [
        to_celsius(v, u) for v, u in zip(df["temperature"], df["unit"])
    ]
    df["unit"] = "C"
    df = drop_duplicates(fill_missing(df))
    df.to_csv(args.output, index=False)


if __name__ == "__main__":
    main()
`

export const CLEAN_PY = {
  good: cleanPy('(value - 32) * 5 / 9'),
  /** The bug students hunt for in "History detective": multiplies by 9/5 instead of 5/9. */
  buggyConversion: cleanPy('(value - 32) * 9 / 5'),
}

/** Only the loading function: the first step of the script, committed early in Chapter 1. */
export const CLEAN_PY_LOAD_ONLY = `import pandas as pd


def load_readings(path):
    """Load raw sensor readings and check the expected columns are there."""
    df = pd.read_csv(path)
    expected = {"station_id", "timestamp", "temperature", "unit", "humidity"}
    missing = expected - set(df.columns)
    if missing:
        raise ValueError(f"Missing columns: {missing}")
    return df
`

export const FORECAST_PY = `import argparse

import pandas as pd


def moving_average(values, window=3):
    """Average of the last \`window\` values, rounded to one decimal."""
    if not values:
        raise ValueError("No values to average")
    recent = values[-window:]
    return round(sum(recent) / len(recent), 1)


def predict_tomorrow(df, station, window=3):
    """Forecast tomorrow's temperature as the moving average of the last readings."""
    readings = df[df["station_id"] == station]["temperature"]
    if readings.empty:
        raise ValueError(f"No readings for station {station}")
    return moving_average(list(readings), window)


def main():
    parser = argparse.ArgumentParser(description="Forecast tomorrow's temperature.")
    parser.add_argument("--data", default="data/clean_readings.csv")
    parser.add_argument("--station", required=True)
    args = parser.parse_args()

    df = pd.read_csv(args.data)
    print(f"Tomorrow at {args.station}: {predict_tomorrow(df, args.station)} °C")


if __name__ == "__main__":
    main()
`

/** The first tests (Chapter 3). With the buggy conversion, the Fahrenheit test fails. */
export const TEST_CLEAN_PY = `import pytest

from src.clean import is_plausible, to_celsius


def test_celsius_stays_celsius():
    assert to_celsius(21.5, "C") == 21.5


def test_boiling_point_in_fahrenheit():
    assert to_celsius(212, "F") == pytest.approx(100)


def test_room_temperature_is_plausible():
    assert is_plausible(21)
`

export const REQUIREMENTS_DEV = `pandas
pytest
pytest-cov
ruff
`

/** The course's ruff configuration. */
export const PYPROJECT = `[tool.ruff]
line-length = 88

[tool.ruff.lint]
# Enable specific rule sets by their code
select = ["E", "F", "I", "T20"]

[tool.ruff.format]
quote-style = "double"
`

/** clean.py as it looks after a hurried weekend: lint and formatting problems (Chapter 3). */
export const CLEAN_PY_MESSY = `import pandas as pd
import os
import argparse


def load_readings(path):
    '''Load raw sensor readings and check the expected columns are there.'''
    df = pd.read_csv(path)
    expected = {'station_id', 'timestamp', 'temperature', 'unit', 'humidity'}
    missing = expected - set(df.columns)
    if missing:
        raise ValueError(f"Missing columns: {missing}")
    return df

def to_celsius(value,unit):
    """Convert a temperature to degrees Celsius."""
    if unit=='F':
        return (value-32)*5/9
    if unit == 'C':
        return value
    raise ValueError(f"Unknown unit: {unit}")


def is_plausible(temp_c):
    """Readings outside -60..60 °C are sensor errors."""
    return -60 <= temp_c <= 60


def fill_missing(df):
    """Fill gaps with the station's average value."""
    for column in ['temperature', 'humidity']:
        df[column] = df.groupby('station_id')[column].transform(lambda s: s.fillna(s.mean()))
    return df


def drop_duplicates(df):
    """Remove readings that were recorded twice."""
    return df.drop_duplicates(subset=['station_id', 'timestamp'])


def main():
    print("Cleaning readings...")
    debug_rows = 0
    parser = argparse.ArgumentParser(description='Clean raw weather readings.')
    parser.add_argument('--input', default='data/raw_readings.csv')
    parser.add_argument('--output', default='data/clean_readings.csv')
    args = parser.parse_args()

    df = load_readings(args.input)
    df['temperature'] = [to_celsius(v, u) for v, u in zip(df['temperature'], df['unit'])]
    df['unit'] = 'C'
    df = drop_duplicates(fill_missing(df))
    df.to_csv(args.output, index=False)


if __name__ == '__main__':
    main()
`

/** The project as students first get it: files on disk, no repository yet. Paths relative to the project folder. */
export const STARTER_FILES: Record<string, string> = {
  'README.md': README,
  'requirements.txt': REQUIREMENTS,
  '.env': DOT_ENV,
  'data/raw_readings.csv': RAW_READINGS,
  'src/clean.py': CLEAN_PY_LOAD_ONLY,
}

export const PROJECT_DIR = 'weather-cleaner'

/** Prefixes project-relative paths with the project folder, for `createMachine({ files })`. */
export const inProject = (files: Record<string, string>) =>
  Object.fromEntries(Object.entries(files).map(([p, c]) => [`${PROJECT_DIR}/${p}`, c]))
