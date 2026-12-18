"use strict";
// Validation rules for a spectacle prescription: SPH, CYL, Axis and ADD for each eye,
// pupillary distance (PD) and the prescription date.
// Pure function, no I/O, so it can be tested on its own (see test/validate.test.js).
// Not a medical device: it catches implausible and badly written values, it does not
// judge whether a prescription is clinically right for a patient.

// Hard limits: values outside these are rejected. Judgment calls; adjust them here.
const LIMITS = {
  sph: { min: -20, max: 20 }, // dioptres
  cyl: { min: -10, max: 10 }, // dioptres; plus- and minus-cylinder notation both accepted
  axis: { min: 1, max: 180 }, // degrees
  add: { min: 0.5, max: 4 }, // dioptres, reading addition for bifocals / progressives
  pdBinocular: { min: 40, max: 80 }, // mm, both eyes
  pdMonocular: { min: 20, max: 40 }, // mm, one eye (centre of nose to pupil)
};
const POWER_STEP = 0.25; // lenses are made in quarter-dioptre steps
const PD_STEP = 0.5; // PD is measured to the half millimetre
const PD_TOLERANCE = 1; // mm: right + left PD may differ this much from the binocular PD

// Possible but unusual: accepted, with a warning to double-check the source.
const WARN_AT = {
  highSph: 10, // |SPH| above this
  highCyl: 4, // |CYL| above this
  anisometropia: 3, // spherical equivalent difference between eyes
  addDifference: 0.5, // ADD difference between eyes
  rxAgeYears: 2, // most prescriptions are valid for 1–2 years
};

const EYES = { right: "Right eye (OD)", left: "Left eye (OS)" };
const POWER_LABELS = { sph: "SPH", cyl: "CYL", add: "ADD" };

// Optional sign, then "2", "2.25", "12.5" or ".50".
const POWER_PATTERN = /^[+-]?(\d{1,2}(\.\d{1,2})?|\.\d{1,2})$/;
const MM_PATTERN = /^\d{2}(\.\d)?$/;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

// ---------- formatting ----------

function round2(value) {
  // Half away from zero, so -2.625 and +2.625 round alike (Math.round alone gives -2.62 but +2.63).
  return Math.sign(value) * Math.round(Math.abs(value) * 100) / 100 || 0; // "|| 0" turns -0 into 0
}

/** Signed dioptres with a real minus sign: +1.50, −2.25, 0.00. */
function formatPower(value) {
  return `${value > 0 ? "+" : value < 0 ? "−" : ""}${Math.abs(value).toFixed(2)}`;
}

function formatAxis(axis) {
  return String(axis).padStart(3, "0");
}

/** Standard notation, e.g. "−2.25 / −0.75 × 090 Add +2.00", "+1.00 DS", "Plano". */
function notation({ sph, cyl, axis, add }) {
  const sphere = sph === 0 ? "Plano" : formatPower(sph);
  const main = cyl ? `${sphere} / ${formatPower(cyl)} × ${formatAxis(axis)}` : sph === 0 ? "Plano" : `${sphere} DS`;
  return add ? `${main} Add ${formatPower(add)}` : main;
}

/** The same lens written with the opposite cylinder sign. */
function transpose({ sph, cyl, axis }) {
  if (!cyl) return { sph, cyl: 0, axis: null };
  return { sph: round2(sph + cyl), cyl: round2(-cyl), axis: axis > 90 ? axis - 90 : axis + 90 };
}

function show(raw) {
  const text = String(raw);
  return text.length > 20 ? `${text.slice(0, 20)}…` : text;
}

function describeType(raw) {
  return Array.isArray(raw) ? "a list" : raw === null ? "null" : typeof raw;
}

// ---------- parsing single values ----------

function isEmpty(value) {
  return value === undefined || value === null || (typeof value === "string" && value.trim() === "");
}

function fail(code, message) {
  return { error: { code, message } };
}

/** Accepts the ways people type numbers: spaces, typographic minus, decimal comma. */
function normalizeText(raw) {
  let text = raw.trim().replace(/\s+/g, "").replace(/[−–—]/g, "-");
  if (/^[+-]?\d*,\d+$/.test(text)) text = text.replace(",", ".");
  return text;
}

/** SPH, CYL or ADD. Returns { value } (null when empty) or { error }. */
function parsePower(raw, field) {
  if (isEmpty(raw)) return { value: null };
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) return fail("not_a_number", "Must be a finite number.");
    return checkPower(round2(raw), field); // a JSON number carries its sign unambiguously
  }
  if (typeof raw !== "string") {
    return fail("not_a_number", `Must be a number such as -2.25, not ${describeType(raw)}.`);
  }
  let text = normalizeText(raw);
  if (field === "sph" && /^(pl|plano|∞|infinity)$/i.test(text)) return { value: 0 };
  text = text.replace(/(ds|dc|d)$/i, ""); // "+2.00DS", "-0.75DC", "1.50D"
  if (!POWER_PATTERN.test(text)) {
    return fail(
      "not_a_number",
      `"${show(raw)}" is not a valid power. Write it like -2.25 or +1.50${field === "sph" ? ' (or "plano")' : ""}.`,
    );
  }
  const value = Number(text);
  if (value !== 0 && field !== "add" && !/^[+-]/.test(text)) {
    const size = Math.abs(value).toFixed(2);
    return fail(
      "sign_missing",
      `"${show(raw)}" has no sign. Write +${size} or −${size}: an unsigned power is ambiguous and a common transcription error.`,
    );
  }
  return checkPower(value, field);
}

function checkPower(value, field) {
  if (field === "add") {
    if (value < 0) return fail("add_negative", `ADD is always positive (got ${formatPower(value)}). Enter it as ${formatPower(-value)}.`);
    if (value === 0) return { value: null }; // ADD 0 means no reading addition
  }
  const { min, max } = LIMITS[field];
  if (value < min || value > max) {
    return fail("out_of_range", `${formatPower(value)} D is outside the plausible range ${formatPower(min)} to ${formatPower(max)} D.`);
  }
  const steps = value / POWER_STEP;
  if (Math.abs(steps - Math.round(steps)) > 1e-9) {
    const lower = Math.floor(steps) * POWER_STEP;
    return fail(
      "bad_step",
      `${formatPower(value)} is not a 0.25 D step. Nearest valid values: ${formatPower(lower)} or ${formatPower(lower + POWER_STEP)}.`,
    );
  }
  return { value: round2(value) };
}

/** Axis in whole degrees; accepts "90", "090", "x90", "×90", "90°". */
function parseAxis(raw) {
  if (isEmpty(raw)) return { value: null };
  let value;
  if (typeof raw === "number") {
    if (!Number.isInteger(raw)) return fail("axis_not_whole", `${show(raw)} is not allowed: Axis is a whole number of degrees from 1 to 180.`);
    value = raw;
  } else if (typeof raw === "string") {
    const text = raw.trim().replace(/^[x×]\s*/i, "").replace(/\s*°$/, "");
    if (!/^\d{1,3}$/.test(text)) {
      return /^[+-]?\d*[.,]\d+$/.test(text) || text.startsWith("-")
        ? fail("axis_not_whole", `"${show(raw)}" is not allowed: Axis is a whole number of degrees from 1 to 180.`)
        : fail("not_a_number", `"${show(raw)}" is not a number. Axis is a whole number of degrees from 1 to 180.`);
    }
    value = Number(text);
  } else {
    return fail("not_a_number", `Must be a whole number of degrees from 1 to 180, not ${describeType(raw)}.`);
  }
  if (value === 0) return fail("axis_zero", "0° is written as 180° on a prescription.");
  if (value < LIMITS.axis.min || value > LIMITS.axis.max) return fail("out_of_range", `${value}° is out of range. Axis runs from 1° to 180°.`);
  return { value };
}

/** A PD in millimetres, to the half millimetre. */
function parseMillimetres(raw, limits) {
  if (isEmpty(raw)) return { value: null };
  let text;
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) return fail("not_a_number", "Must be a finite number of millimetres.");
    text = String(raw);
  } else if (typeof raw === "string") {
    text = normalizeText(raw).replace(/mm$/i, "");
  } else {
    return fail("not_a_number", `Must be a number of millimetres such as 63, not ${describeType(raw)}.`);
  }
  if (!MM_PATTERN.test(text)) return fail("not_a_number", `"${show(raw)}" is not a valid PD. Write millimetres like 63 or 31.5.`);
  const value = Number(text);
  if (value < limits.min || value > limits.max) {
    return fail("out_of_range", `${value} mm is outside the plausible range ${limits.min}–${limits.max} mm.`);
  }
  if (Math.abs(value / PD_STEP - Math.round(value / PD_STEP)) > 1e-9) {
    return fail("bad_step", `${value} mm: PD is measured to the half millimetre (e.g. 31.5).`);
  }
  return { value };
}

/** "YYYY-MM-DD", a real calendar date, not in the future. */
function parseDate(raw, today) {
  if (isEmpty(raw)) return { value: null };
  const match = typeof raw === "string" ? DATE_PATTERN.exec(raw.trim()) : null;
  if (!match) return fail("bad_date", `"${show(raw)}" is not a date. Use YYYY-MM-DD, e.g. 2026-03-14.`);
  const [, y, m, d] = match.map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) {
    return fail("bad_date", `${raw.trim()} is not a real calendar date.`);
  }
  const text = raw.trim();
  if (text > today) return fail("date_future", `${text} is in the future (today is ${today}).`);
  return { value: text };
}

// ---------- the whole prescription ----------

function asObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function localToday() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function validateEye(eyeInput, eye, errors, warnings) {
  const input = asObject(eyeInput);
  const label = (field) => `${EYES[eye]} ${field === "axis" ? "Axis" : POWER_LABELS[field]}`;
  const addError = (field, { code, message }) => errors.push({ path: `${eye}.${field}`, code, message: `${label(field)}: ${message}` });
  const addWarning = (field, code, message) => warnings.push({ path: `${eye}.${field}`, code, message: `${label(field)}: ${message}` });

  const sph = parsePower(input.sph, "sph");
  const cyl = parsePower(input.cyl, "cyl");
  const axis = parseAxis(input.axis);
  const add = parsePower(input.add, "add");
  for (const [field, result] of Object.entries({ sph, cyl, axis, add })) {
    if (result.error) addError(field, result.error);
  }

  if (!sph.error && sph.value === null) {
    addError("sph", { code: "required", message: 'Required. Enter 0 or "plano" if this eye needs no spherical correction.' });
  }
  const hasCylinder = !cyl.error && cyl.value !== null && cyl.value !== 0;
  if (hasCylinder && !axis.error && axis.value === null) {
    addError("axis", { code: "axis_required", message: `Required because CYL is ${formatPower(cyl.value)}. Enter the axis (1–180°).` });
  }
  if (!cyl.error && !hasCylinder && !axis.error && axis.value !== null) {
    addError("axis", {
      code: "axis_without_cyl",
      message: `${axis.value}° was given but there is no cylinder. Remove the axis, or enter the CYL it belongs to.`,
    });
  }

  if (sph.value !== null && !sph.error && Math.abs(sph.value) > WARN_AT.highSph) {
    addWarning("sph", "high_power", `${formatPower(sph.value)} D is a high power. Possible, but check it was copied correctly.`);
  }
  if (hasCylinder && Math.abs(cyl.value) > WARN_AT.highCyl) {
    addWarning("cyl", "high_power", `${formatPower(cyl.value)} D is a high cylinder. Possible, but check it was copied correctly.`);
  }

  return {
    sph: sph.value,
    cyl: hasCylinder ? cyl.value : 0,
    axis: hasCylinder ? axis.value : null,
    add: add.error ? null : add.value,
  };
}

function validatePd(raw, errors) {
  if (isEmpty(raw)) return null;
  const isSingle = typeof raw === "number" || typeof raw === "string";
  if (!isSingle && (raw === null || typeof raw !== "object" || Array.isArray(raw))) {
    errors.push({ path: "pd", code: "not_a_number", message: `PD: Must be a number of millimetres or { binocular, right, left }, not ${describeType(raw)}.` });
    return null;
  }
  const input = isSingle ? { binocular: raw } : raw;
  const parts = {
    binocular: parseMillimetres(input.binocular, LIMITS.pdBinocular),
    right: parseMillimetres(input.right, LIMITS.pdMonocular),
    left: parseMillimetres(input.left, LIMITS.pdMonocular),
  };
  const names = { binocular: "PD", right: "Right eye (OD) PD", left: "Left eye (OS) PD" };
  for (const [part, result] of Object.entries(parts)) {
    if (result.error) errors.push({ path: `pd.${part}`, code: result.error.code, message: `${names[part]}: ${result.error.message}` });
  }
  if (Object.values(parts).some((result) => result.error)) return null;

  const binocular = parts.binocular.value;
  const right = parts.right.value;
  const left = parts.left.value;
  if ((right === null) !== (left === null)) {
    const missing = right === null ? "right" : "left";
    errors.push({ path: `pd.${missing}`, code: "required", message: `${names[missing]}: Required when the other eye's PD is given.` });
    return null;
  }
  if (binocular !== null && right !== null && Math.abs(right + left - binocular) > PD_TOLERANCE) {
    errors.push({
      path: "pd.binocular",
      code: "pd_mismatch",
      message: `PD: Right ${right} + left ${left} = ${right + left} mm, but the binocular PD is ${binocular} mm. They should match within ${PD_TOLERANCE} mm.`,
    });
    return null;
  }
  if (binocular === null && right === null) return null;
  return { binocular: binocular ?? right + left, right, left };
}

/**
 * Validates
 *   { right: { sph, cyl, axis, add }, left: { ... }, pd?, date? }
 * where pd is a number (binocular) or { binocular?, right?, left? }, and date is "YYYY-MM-DD".
 * Never throws: any input, including undefined, gives a result.
 * options.today ("YYYY-MM-DD") fixes the date for tests.
 */
function validatePrescription(input, options = {}) {
  const errors = [];
  const warnings = [];
  const today = options.today || localToday();
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    errors.push({ path: "", code: "not_an_object", message: 'The prescription must be an object with "right" and "left" eyes.' });
    input = {};
  }

  const right = validateEye(input.right, "right", errors, warnings);
  const left = validateEye(input.left, "left", errors, warnings);
  const pd = validatePd(input.pd, errors);
  const date = parseDate(input.date, today);
  if (date.error) errors.push({ path: "date", code: date.error.code, message: `Prescription date: ${date.error.message}` });

  // Checks across both eyes, only where both values are valid.
  if (right.cyl && left.cyl && Math.sign(right.cyl) !== Math.sign(left.cyl)) {
    warnings.push({
      path: "cyl",
      code: "mixed_cyl_sign",
      message: `CYL is ${formatPower(right.cyl)} in the right eye but ${formatPower(left.cyl)} in the left. Prescriptions use one sign convention; this often means plus- and minus-cylinder notation were mixed while copying.`,
    });
  }
  if (right.sph !== null && left.sph !== null) {
    const difference = Math.abs(right.sph + right.cyl / 2 - (left.sph + left.cyl / 2));
    if (difference > WARN_AT.anisometropia) {
      warnings.push({
        path: "sph",
        code: "anisometropia",
        message: `The eyes differ by ${difference.toFixed(2)} D (spherical equivalent). Possible, but unusual: check it was copied correctly.`,
      });
    }
  }
  if ((right.add === null) !== (left.add === null) && !errors.some((e) => e.path.endsWith(".add"))) {
    warnings.push({ path: "add", code: "add_one_eye", message: "ADD is given for one eye only. Usually both eyes have an ADD; check the source." });
  } else if (right.add !== null && left.add !== null && Math.abs(right.add - left.add) > WARN_AT.addDifference) {
    warnings.push({
      path: "add",
      code: "add_difference",
      message: `ADD is ${formatPower(right.add)} right and ${formatPower(left.add)} left. The two are usually equal; check the source.`,
    });
  }
  if (date.value) {
    const [y, m, d] = date.value.split("-");
    if (`${Number(y) + WARN_AT.rxAgeYears}-${m}-${d}` < today) {
      warnings.push({
        path: "date",
        code: "rx_old",
        message: `Prescription date: Issued ${date.value}, more than ${WARN_AT.rxAgeYears} years ago. It may have expired; an up-to-date eye test is advisable.`,
      });
    }
  }

  if (errors.length > 0) return { valid: false, errors, warnings };

  return {
    valid: true,
    errors,
    warnings,
    prescription: { right: describeEye(right), left: describeEye(left), pd, date: date.value },
  };
}

/** The eye as written, plus the same lens in minus- and plus-cylinder form (labs often need one). */
function describeEye(eye) {
  const asWritten = { sph: eye.sph, cyl: eye.cyl, axis: eye.axis };
  const form = (lens) => ({ ...lens, add: eye.add, notation: notation({ ...lens, add: eye.add }) });
  return {
    ...asWritten,
    add: eye.add,
    sphericalEquivalent: eye.sph + eye.cyl / 2, // exact: quarter steps give at most 3 decimals
    notation: notation(eye),
    minusCylinder: form(eye.cyl > 0 ? transpose(eye) : asWritten),
    plusCylinder: form(eye.cyl < 0 ? transpose(eye) : asWritten),
  };
}

module.exports = { validatePrescription, transpose, notation, LIMITS, WARN_AT };
