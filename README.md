# Prescription validator

Checks a spectacle prescription (SPH, CYL, Axis and ADD for each eye, PD and the
prescription date) for implausible or badly written values, and explains each problem.
Web form at `/`, JSON API at `POST /api/validate`. No dependencies: Node.js 18 or newer.

> Checks plausibility and notation only. It is not a medical device and does not
> judge whether a prescription is clinically right for a patient.

## Run

```bash
npm start        # http://localhost:3100
npm test         # 21 tests: validation rules and the HTTP server
```

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `3100` | Port to listen on |
| `HOST` | `127.0.0.1` | `0.0.0.0` to accept connections from other machines |
| `ALLOWED_ORIGINS` | (none) | Comma-separated web origins allowed to call the API from a browser |
| `RATE_LIMIT` | `120` | Validation requests per minute per client address |

For use beyond one computer, put it behind HTTPS (a reverse proxy such as Caddy or nginx,
or a platform that provides TLS): prescriptions are health data.

## Rules

Hard limits (`LIMITS` in `validate.js`) reject a value; warning thresholds (`WARN_AT`)
accept it but ask for a second look.

| Field | Accepted | Warning |
|---|---|---|
| SPH | −20.00 to +20.00 D, 0.25 steps, sign required unless 0; `plano`/`PL` = 0 | beyond ±10.00 |
| CYL | −10.00 to +10.00 D, 0.25 steps, sign required unless 0 | beyond ±4.00; opposite signs in the two eyes |
| Axis | whole degrees 1–180; required with CYL, not allowed without; `090`, `x90`, `×90`, `90°` | |
| ADD | +0.50 to +4.00 D, 0.25 steps, optional, never negative; 0 = none | one eye only; eyes differ by more than 0.50 |
| PD | binocular 40–80 mm, per eye 20–40 mm, 0.5 mm steps; R + L must match binocular within 1 mm | |
| Date | `YYYY-MM-DD`, a real date, not in the future | older than 2 years |
| Both eyes | | spherical equivalents differ by more than 3.00 D |

Also accepted: typographic minus (`−`), decimal comma (`-1,25`), `DS`/`DC`/`D` suffixes, `.50`.

## API

`POST /api/validate` with `Content-Type: application/json`:

```json
{
  "right": { "sph": "-2.25", "cyl": "+0.75", "axis": "180", "add": "+2.00" },
  "left":  { "sph": "-2.00", "cyl": "+0.50", "axis": "175", "add": "+2.00" },
  "pd": { "right": "31.5", "left": "32" },
  "date": "2026-06-01"
}
```

Values may be strings or numbers. `pd` may also be a single number (binocular PD).

| Status | When |
|---|---|
| 200 | Valid. `prescription` holds each eye as written, in minus- and plus-cylinder form, its notation and spherical equivalent |
| 422 | Invalid. `errors` lists every problem |
| 400 | Body empty or not JSON |
| 413 / 415 / 405 / 429 | Body over 10 KB / not JSON content type / not POST / rate limited (`Retry-After` header) |

Every error and warning is `{ "path": "left.axis", "code": "axis_zero", "message": "..." }`:
`path` names the field, `code` is stable for programs, `message` is for people.

Error codes: `required`, `not_a_number`, `sign_missing`, `out_of_range`, `bad_step`,
`axis_not_whole`, `axis_zero`, `axis_required`, `axis_without_cyl`, `add_negative`,
`pd_mismatch`, `bad_date`, `date_future`, `not_an_object`, plus the request-level codes
`body_empty`, `invalid_json`, `body_too_large`, `unsupported_media_type`,
`method_not_allowed`, `rate_limited`, `not_found`, `server_error`.

Warning codes: `high_power`, `mixed_cyl_sign`, `anisometropia`, `add_one_eye`,
`add_difference`, `rx_old`.

Other endpoints: `GET /health` (status and version), `GET /api/limits` (the limits and
warning thresholds in force).
