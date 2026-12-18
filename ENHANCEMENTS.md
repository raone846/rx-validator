# Prescription validator: enhancement report (version 1 → 2)

Version 1 checked six values: SPH, CYL and Axis for each eye. It ran, rejected bad input
with specific messages and survived empty or broken requests. Version 2 aims at real use:
the rest of a real prescription, the way prescriptions are actually written and copied,
output a lab or shop can use, and a server that is safe to run for other people.

## Summary

| Area | Version 1 | Version 2 |
|---|---|---|
| Fields | SPH, CYL, Axis per eye | + ADD per eye, PD (binocular or per eye), prescription date |
| Ambiguous input | `2.25` accepted as +2.25 | Rejected: a power without a sign must say + or − |
| Notations accepted | `-2.25`, `plano`, `90°` | + `PL`, `−`, decimal comma, `DS`/`DC`, `.50`, `090`, `x90`, `×90` |
| Unusual values | Only a large SPH difference between eyes | 6 warnings, each with a code |
| Output | Parsed numbers | Standard notation, minus- and plus-cylinder forms, spherical equivalent |
| Error format | `{ eye, field, message }` | `{ path, code, message }`, warnings in the same shape |
| Server | Form + API, body size limit | + security headers, JSON-only, rate limit, timeouts, CORS, health check, logs without patient data |
| Form | One list of errors | Message under each field, click a message to jump to its field, copy and print |
| Tests | 9, rules only | 21, rules and HTTP server |

## 1. Validation: the rest of a real prescription

**ADD (reading addition).** Prescriptions for bifocals and progressives carry an ADD for
each eye. Accepted from +0.50 to +4.00 D in 0.25 steps. It is optional, and 0 means "no
ADD". A negative ADD is rejected (`add_negative`): ADD is always positive. It needs no sign,
because that is how it is written.

**PD (pupillary distance).** A shop needs the PD to centre the lenses. It can be given as
one binocular value (40–80 mm) or per eye (20–40 mm each), to the half millimetre. If both
are given, right + left must match the binocular PD within 1 mm (`pd_mismatch`). If only one
eye's PD is given, the other is required.

**Prescription date.** `YYYY-MM-DD`; it must be a real calendar date (2026-02-30 is
rejected) and not in the future. A prescription older than two years is accepted with an
`rx_old` warning, since most are valid for one to two years.

## 2. Validation: catching transcription mistakes

Most bad prescriptions in practice are copying errors, not impossible numbers. These
checks target the common ones.

- **Missing sign (error `sign_missing`).** "2.25" could be +2.25 or −2.25, the difference
  between glasses for long and short sight. Version 1 silently read it as +2.25. Version 2
  rejects any non-zero SPH or CYL typed without a sign. Numbers sent as JSON numbers are
  exempt, because a number carries its own sign.
- **Mixed cylinder notation (warning `mixed_cyl_sign`).** Optometrists usually write CYL
  as negative, ophthalmologists as positive. CYL with opposite signs in the two eyes often
  means two conventions were mixed while copying.
- **Axis 0 (error `axis_zero`).** It is written as 180 on a prescription.
- **High powers (warning `high_power`).** SPH beyond ±10.00 or CYL beyond ±4.00 is
  possible but rare, so a slipped digit is worth ruling out.
- **Difference between eyes (warning `anisometropia`).** Now compares the spherical
  equivalent (SPH + CYL/2) rather than SPH alone, which reflects the actual power difference.
- **ADD differences (warnings `add_one_eye`, `add_difference`).** The two eyes almost
  always have the same ADD.

Warnings never reject a prescription; they ask for a second look at the source.

## 3. Accepting how people really write

Version 2 accepts, and normalises:

- `PL`, `plano`, `∞` for zero sphere
- the typographic minus `−` and dashes `–` `—` (common when copying from documents)
- a decimal comma, `-1,25`
- the suffixes `DS`, `DC` and `D`, as in `+2.00DS`
- a leading decimal point, `-.50`
- axis as `090`, `x90`, `×90` or `90°`
- PD with `mm`

## 4. Output a lab or shop can use

A valid result now includes, for each eye:

- **standard notation**, e.g. `−2.25 / +0.75 × 180 Add +2.00`, `+1.00 DS`, `Plano`
- **minus-cylinder and plus-cylinder forms** (transposition). The same lens can be written
  either way, and labs usually work in one. For example, −2.25 / +0.75 × 180 becomes
  −1.50 / −0.75 × 090.
- **spherical equivalent**, the single power closest to the prescription

It also includes the PD, filled in as a binocular total when only per-eye values were
given, and the date. The form shows this as a table, with "Copy summary" and "Print" buttons.

## 5. API changes

Every error and warning is now `{ "path", "code", "message" }`:

- `path` names the field (`right.axis`, `pd.binocular`, `date`), so a client can highlight it
- `code` is a stable identifier for programs (`sign_missing`, `out_of_range`, …)
- `message` is the human explanation, as before

**Breaking change:** version 1 returned `eye` and `field` instead of `path`, and warnings
as plain strings. Any client written against version 1 needs updating. Request-level
errors (empty body, bad JSON and so on) use the same shape, so clients handle one format.

New endpoints:

- `GET /health` returns status and version, for monitoring
- `GET /api/limits` returns the limits and warning thresholds. The form reads its hint text
  from here, so the page can never disagree with the server.

## 6. Server hardening

- **Security headers on every response.** These are a Content-Security-Policy allowing
  only the site's own scripts, `X-Frame-Options: DENY` against clickjacking, `nosniff`, and
  `Referrer-Policy: no-referrer`. To make the policy strict, the page's inline CSS and
  JavaScript moved into `style.css` and `app.js`.
- **No caching of results** (`Cache-Control: no-store`): prescriptions are health data.
- **Logs without patient data.** Each request logs method, path, status and time, never
  the body.
- **JSON only.** Other content types get 415 with an explanation.
- **Rate limit.** 120 validations per minute per client address by default; beyond that, 429 with
  `Retry-After`.
- **Timeouts.** Stalled or very slow clients are cut off after 10 seconds.
- **Fixed file list.** Only `/`, `/app.js` and `/style.css` are served; nothing in a URL is
  used as a file path.
- **Local only by default.** It listens on 127.0.0.1 unless `HOST` says otherwise.
- **CORS** is off unless origins are listed in `ALLOWED_ORIGINS`, so another website (say,
  an online shop) can call the API only if you allow it.
- **Clean shutdown** on Ctrl+C.

## 7. The form

- Each problem appears under its own field: red for errors, amber for warnings. Fields
  are marked `aria-invalid` for screen readers.
- Clicking a message in the summary jumps to its field.
- The date field is a date picker that does not offer future dates.
- "Fill a valid example" now fills a full progressive prescription with PD and date.
- The raw-JSON box remains for sending any input, broken or empty, straight to the API.
- A note states that this is a plausibility check, not a medical device.

## 8. Testing

21 automated tests (`npm test`), up from 9:

- **14 for the rules**, covering every error and warning code, every accepted notation,
  transposition and notation output, boundary cases (a date exactly two years old, PD
  totals 1 mm apart), and 11 kinds of junk input that must never crash the validator.
- **7 for the server**, which start it on a spare port and send real HTTP requests:
  security headers, the file list, health and limits, 200 and 422 responses, every bad
  request type (empty, broken JSON, 20 KB body, wrong content type, wrong method, unknown
  path) with the server still answering afterwards, CORS allowed and refused, and the
  rate limit.

The running server was also checked by hand with a realistic progressive prescription, one
with five copying mistakes, and an unusual but valid one.

## 9. Bugs found and fixed along the way

- **Spherical equivalent rounded unevenly for negative prescriptions.** JavaScript's
  `Math.round` rounds a value ending in .5 up towards positive infinity, so +2.625 became
  +2.63 but −2.625 became −2.62. A test caught it. The spherical equivalent is now reported
  exactly (quarter steps give at most three decimals), and the shared rounding helper rounds
  half away from zero.
- **(Version 1) Oversized requests got no reply.** The server cut the connection instead
  of answering. It now reads and discards the rest of the request, then replies 413.

## 10. Limits and possible next steps

- **Not a clinical judgment.** It checks plausibility and notation, not whether a
  prescription suits a patient. The limits and thresholds are reasonable defaults, not
  standards; review `LIMITS` and `WARN_AT` in `validate.js` against your own practice.
- **Prism is not supported.** Prism prescriptions (power plus base direction) would be the
  next field to add.
- **Contact lens prescriptions are out of scope.** They also need base curve, diameter and
  brand.
- **No accounts, storage or audit trail.** Nothing is saved. Real use with patient records
  would add authentication and a record of who validated what.
- **HTTPS must come from in front of it.** Put it behind a reverse proxy or a hosting
  platform that provides TLS before it serves anyone over a network.
- **The rate limit is per process and in memory.** With several server instances, it would
  need a shared store.
- **Only one language.** Messages are in English.
