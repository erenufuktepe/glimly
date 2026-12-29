# Configuration: `glimly.yaml`

All settings live in one file, `config/glimly.yaml` under the Glimly folder (on the Pi: `~/glimly/config/glimly.yaml`).
`setup.sh` writes a starter file once and never overwrites it.

- Most changes show on the screen within a minute of saving, and so do photos added to or deleted from the
  share. An event changed in your calendar app takes up to 6 minutes (calendars are fetched every 5), a new
  headline up to 31 (feeds every 30). `updates` and `version` apply at the next update (03:00).
- After changing `schedule`, `display`, `share` or `location.timezone`, re-run `./setup.sh` so the Pi's timers,
  screen, shares and clock follow.
- If a save is invalid, the screen keeps the last good settings and shows a "Config error" note. After a restart
  with an invalid file there are no last good settings, so fix it before rebooting.
- Unknown keys are ignored with a warning in the log, so an older release still starts on a newer file.
- A key with no value counts as left out.
- Keep calendar and feed links private: anyone who has one can read that calendar.

## Full example

```yaml
location:
  latitude: 41.88
  longitude: -87.63
  timezone: America/Chicago
  country: US

units: fahrenheit

calendars:
  - name: Family
    url: 'https://calendar.example.com/private-feed.ics'
    color: '#e07a5f'
  - name: Birthdays
    url: 'https://calendar.example.com/birthdays.ics'
    color: '#f2cc8f'
    birthdays: true
    ages: true

holidays:
  countries: [US]
  region: US-IL

headlines:
  feeds:
    - 'https://news.example.com/rss.xml'
  count: 5

schedule:
  morning: '06:30'
  day: '09:00'
  evening: '17:00'
  windDown: '21:30'
  off: '23:00'
  weekend:
    morning: '08:00'

updates: auto
version: stable

display:
  output: auto
  mode: 2560x1440

share:
  guest: false
  configShare: false
```

## `location` (required)

Where the frame hangs: weather, sunrise and sunset come from here.

| Key                  | Type                | Default  | Example           | What it does                                   |
| -------------------- | ------------------- | -------- | ----------------- | ---------------------------------------------- |
| `location`           | section             | required |                   |                                                |
| `location.latitude`  | number, -90 to 90   | required | `41.88`           | Degrees north (negative is south).             |
| `location.longitude` | number, -180 to 180 | required | `-87.63`          | Degrees east (negative is west).               |
| `location.timezone`  | IANA time zone      | required | `America/Chicago` | `setup.sh` sets the Pi's clock to it.          |
| `location.country`   | 2 capital letters   | required | `US`              | `US` turns on National Weather Service alerts. |

## `units`

| Key     | Type                      | Default      | Example   | What it does            |
| ------- | ------------------------- | ------------ | --------- | ----------------------- |
| `units` | `fahrenheit` or `celsius` | `fahrenheit` | `celsius` | Temperatures on screen. |

## `calendars`

A list of calendars. Recurring events are supported.

| Key                     | Type                                    | Default  | Example                                    | What it does                                                    |
| ----------------------- | --------------------------------------- | -------- | ------------------------------------------ | --------------------------------------------------------------- |
| `calendars`             | list                                    | `[]`     | see above                                  | Fetched every 5 minutes.                                        |
| `calendars[].name`      | text                                    | required | `Family`                                   | The calendar's name.                                            |
| `calendars[].url`       | `https`, `http`, `webcal` or `file` URL | required | `"webcal://calendar.example.com/feed.ics"` | The calendar's private iCal (`.ics`) link.                      |
| `calendars[].color`     | `"#rrggbb"`                             | required | `"#e07a5f"`                                | Its colour on screen. Keep the quotes: `#` starts a comment.    |
| `calendars[].birthdays` | `true` or `false`                       | `false`  | `true`                                     | Show its events as birthdays.                                   |
| `calendars[].ages`      | `true` or `false`                       | `false`  | `true`                                     | With `birthdays`, show the age when the event has a birth year. |

A `file` link is read inside the container, where the config folder is `/data/config`: for
`~/glimly/config/home.ics` write `file:///data/config/home.ics`.

## `holidays`

| Key                  | Type                   | Default     | Example | What it does                                     |
| -------------------- | ---------------------- | ----------- | ------- | ------------------------------------------------ |
| `holidays`           | section                | no holidays |         | Public holidays, from date.nager.at.             |
| `holidays.countries` | list of 2-letter codes | `[]`        | `[US]`  | Countries whose holidays to show.                |
| `holidays.region`    | text                   | none        | `US-IL` | Also show this state or province's own holidays. |

## `headlines`

Leave the section out for no headlines.

| Key               | Type                  | Default | Example                                | What it does                                 |
| ----------------- | --------------------- | ------- | -------------------------------------- | -------------------------------------------- |
| `headlines`       | section               | none    |                                        | News headlines.                              |
| `headlines.feeds` | list of URLs          | `[]`    | `["https://news.example.com/rss.xml"]` | RSS or Atom feeds, fetched every 30 minutes. |
| `headlines.count` | whole number, 1 to 10 | `5`     | `3`                                    | How many headlines to show.                  |

## `schedule` (required)

When each screen starts, as quoted 24-hour times. A screen lasts until the next one starts. Leave out a screen you
do not want, but give at least one weekday time. `off` turns the display off until the next start; without it the
display stays on.

The Pi also reboots 10 minutes before the display turns on.

| Key                         | Type      | Default             | Example   | What it does                              |
| --------------------------- | --------- | ------------------- | --------- | ----------------------------------------- |
| `schedule`                  | section   | required            |           |                                           |
| `schedule.morning`          | `"HH:MM"` | none                | `"06:30"` | Start of the Morning screen.              |
| `schedule.day`              | `"HH:MM"` | none                | `"09:00"` | Start of the Day screen.                  |
| `schedule.evening`          | `"HH:MM"` | none                | `"17:00"` | Start of the Evening screen.              |
| `schedule.windDown`         | `"HH:MM"` | none                | `"21:30"` | Start of the wind-down screen.            |
| `schedule.off`              | `"HH:MM"` | none                | `"23:00"` | Display off.                              |
| `schedule.weekend`          | section   | same as weekdays    |           | Times that differ on Saturday and Sunday. |
| `schedule.weekend.morning`  | `"HH:MM"` | `schedule.morning`  | `"08:00"` | Weekend Morning screen.                   |
| `schedule.weekend.day`      | `"HH:MM"` | `schedule.day`      | `"10:00"` | Weekend Day screen.                       |
| `schedule.weekend.evening`  | `"HH:MM"` | `schedule.evening`  | `"18:00"` | Weekend Evening screen.                   |
| `schedule.weekend.windDown` | `"HH:MM"` | `schedule.windDown` | `"22:30"` | Weekend wind-down screen.                 |
| `schedule.weekend.off`      | `"HH:MM"` | `schedule.off`      | `"23:30"` | Weekend display off.                      |

## `updates` and `version`

See [Updates and rollback](install.md#updates-and-rollback).

| Key       | Type               | Default  | Example  | What it does                                                                      |
| --------- | ------------------ | -------- | -------- | --------------------------------------------------------------------------------- |
| `updates` | `auto` or `manual` | `auto`   | `manual` | `auto`: the nightly update installs the release `version` names. `manual`: never. |
| `version` | image tag          | `stable` | `1.2.0`  | `stable` follows releases, `1.2.0` pins one, `edge` follows development.          |

## `display`

See `wlr-randr` on the Pi for the names and sizes it offers.

| Key              | Type                                    | Default          | Example     | What it does                                                                                                                                                                                                                                   |
| ---------------- | --------------------------------------- | ---------------- | ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `display`        | section                                 | the values below |             |                                                                                                                                                                                                                                                |
| `display.output` | `auto`, or letters, digits, `.` `_` `-` | `auto`           | `HDMI-A-2`  | The video output. `auto` uses the connected monitor, looked up each time the screen turns on or the kiosk starts, so either HDMI port works and moving the cable needs no new setup. Name one (`wlr-randr` lists them) only with two monitors. |
| `display.mode`   | `WIDTHxHEIGHT`                          | `2560x1440`      | `1920x1080` | Screen resolution; photos are resized to it.                                                                                                                                                                                                   |

## `share`

The network share. See [Photos over the network](install.md#photos-over-the-network).

| Key                 | Type              | Default          | Example | What it does                                                            |
| ------------------- | ----------------- | ---------------- | ------- | ----------------------------------------------------------------------- |
| `share`             | section           | the values below |         |                                                                         |
| `share.guest`       | `true` or `false` | `false`          | `true`  | Anyone on your network may open and change `photos` without a password. |
| `share.configShare` | `true` or `false` | `false`          | `true`  | Add a `config` share with this file, for the `glimly` login only.       |
