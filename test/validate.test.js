"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { validatePrescription, transpose, notation } = require("../validate");

const TODAY = "2026-12-18";
const check = (input) => validatePrescription(input, { today: TODAY });
const eyes = (right, left = { sph: "-1.00" }, extra = {}) => check({ right, left, ...extra });
const messages = (result) => result.errors.map((e) => e.message).join("\n");
const codes = (list) => list.map((e) => e.code);

test("accepts a normal prescription and describes it", () => {
  const result = eyes({ sph: "-2.25", cyl: "-0.75", axis: "90" }, { sph: "-2.00" });
  assert.equal(result.valid, true, messages(result));
  const { right, left } = result.prescription;
  assert.equal(right.notation, "−2.25 / −0.75 × 090");
  assert.equal(right.plusCylinder.notation, "−3.00 / +0.75 × 180");
  assert.equal(right.sphericalEquivalent, -2.625);
  assert.equal(left.notation, "−2.00 DS");
  assert.deepEqual([left.cyl, left.axis], [0, null]);
});

test("accepts the ways prescriptions are really written", () => {
  for (const right of [
    { sph: "plano" },
    { sph: "PL" },
    { sph: "+2.00DS" },
    { sph: "−1.50", cyl: "−0.50", axis: "45°" },
    { sph: "-1,25", cyl: "-0,75", axis: "x090" },
    { sph: "-.50", cyl: "-0.25DC", axis: "× 10" },
    { sph: -3.5, cyl: 1.25, axis: 180 }, // JSON numbers carry their own sign
  ]) {
    const result = eyes(right);
    assert.equal(result.valid, true, `${JSON.stringify(right)}: ${messages(result)}`);
  }
});

test("rejects a power without a sign, the classic transcription error", () => {
  const result = eyes({ sph: "2.25", cyl: "0.75", axis: "90" });
  assert.deepEqual(codes(result.errors), ["sign_missing", "sign_missing"]);
  assert.match(messages(result), /"2\.25" has no sign\. Write \+2\.25 or −2\.25/);
  assert.equal(eyes({ sph: "0" }).valid, true, "zero needs no sign");
});

test("rejects out-of-range values with the range in the message", () => {
  const result = eyes({ sph: "-25", cyl: "-12", axis: "200", add: "+5" });
  assert.deepEqual(codes(result.errors), ["out_of_range", "out_of_range", "out_of_range", "out_of_range"]);
  assert.match(messages(result), /SPH: −25\.00 D is outside the plausible range −20\.00 to \+20\.00/);
  assert.match(messages(result), /CYL: −12\.00 D is outside the plausible range −10\.00 to \+10\.00/);
  assert.match(messages(result), /Axis: 200° is out of range/);
  assert.match(messages(result), /ADD: \+5\.00 D is outside the plausible range \+0\.50 to \+4\.00/);
});

test("rejects values that are not quarter-dioptre steps and suggests neighbours", () => {
  assert.match(messages(eyes({ sph: "-1.30" })), /−1\.30 is not a 0\.25 D step\. Nearest valid values: −1\.50 or −1\.25/);
});

test("rejects text, decimal axis and axis 0", () => {
  assert.match(messages(eyes({ sph: "abc" })), /"abc" is not a valid power/);
  assert.deepEqual(codes(eyes({ sph: "-1", cyl: "-1", axis: "90.5" }).errors), ["axis_not_whole"]);
  assert.match(messages(eyes({ sph: "-1", cyl: "-1", axis: "0" })), /0° is written as 180°/);
});

test("checks that CYL and Axis go together", () => {
  assert.match(messages(eyes({ sph: "-1", cyl: "-1.00" })), /Axis: Required because CYL is −1\.00/);
  assert.match(messages(eyes({ sph: "-1", axis: "90" })), /90° was given but there is no cylinder/);
  assert.equal(eyes({ sph: "-1", cyl: "0" }).valid, true);
});

test("SPH is required for both eyes", () => {
  const result = check({ right: {}, left: { sph: "" } });
  assert.deepEqual(result.errors.map((e) => e.path), ["right.sph", "left.sph"]);
  assert.match(messages(result), /Right eye \(OD\) SPH: Required/);
});

test("ADD: positive, optional, 0 means none, and both eyes are compared", () => {
  assert.deepEqual(codes(eyes({ sph: "-1", add: "-2.00" }).errors), ["add_negative"]);
  assert.equal(eyes({ sph: "-1", add: "2.00" }, { sph: "-1", add: "+2.00" }).valid, true, "ADD needs no sign");
  assert.equal(eyes({ sph: "-1", add: "0" }).prescription.right.add, null);
  assert.deepEqual(codes(eyes({ sph: "-1", add: "+2.00" }).warnings), ["add_one_eye"]);
  assert.deepEqual(codes(eyes({ sph: "-1", add: "+1.00" }, { sph: "-1", add: "+2.50" }).warnings), ["add_difference"]);
  assert.equal(eyes({ sph: "-1", add: "+2" }, { sph: "-1", add: "+2" }).prescription.right.notation, "−1.00 DS Add +2.00");
});

test("PD: binocular, monocular, and the two must agree", () => {
  assert.deepEqual(eyes({ sph: "-1" }, undefined, { pd: "63" }).prescription.pd, { binocular: 63, right: null, left: null });
  assert.deepEqual(eyes({ sph: "-1" }, undefined, { pd: { right: "31.5", left: "32" } }).prescription.pd, { binocular: 63.5, right: 31.5, left: 32 });
  assert.equal(eyes({ sph: "-1" }, undefined, { pd: { binocular: 64, right: 31.5, left: 32 } }).valid, true, "within 1 mm");
  assert.deepEqual(codes(eyes({ sph: "-1" }, undefined, { pd: { binocular: 70, right: 31, left: 32 } }).errors), ["pd_mismatch"]);
  assert.deepEqual(codes(eyes({ sph: "-1" }, undefined, { pd: { right: 31 } }).errors), ["required"]);
  assert.deepEqual(codes(eyes({ sph: "-1" }, undefined, { pd: "95" }).errors), ["out_of_range"]);
  assert.deepEqual(codes(eyes({ sph: "-1" }, undefined, { pd: "63.3" }).errors), ["bad_step"]);
  assert.equal(eyes({ sph: "-1" }, undefined, { pd: { binocular: "", right: "", left: "" } }).prescription.pd, null, "empty form fields");
});

test("Date: real, not in the future, warns when old", () => {
  assert.equal(eyes({ sph: "-1" }, undefined, { date: "2026-03-14" }).valid, true);
  assert.deepEqual(codes(eyes({ sph: "-1" }, undefined, { date: "2026-02-30" }).errors), ["bad_date"]);
  assert.deepEqual(codes(eyes({ sph: "-1" }, undefined, { date: "14/03/2026" }).errors), ["bad_date"]);
  assert.deepEqual(codes(eyes({ sph: "-1" }, undefined, { date: "2027-01-01" }).errors), ["date_future"]);
  assert.deepEqual(codes(eyes({ sph: "-1" }, undefined, { date: "2024-12-17" }).warnings), ["rx_old"]);
  assert.deepEqual(eyes({ sph: "-1" }, undefined, { date: "2024-12-18" }).warnings, [], "exactly two years is still fine");
});

test("warns about values that are possible but worth a second look", () => {
  assert.deepEqual(codes(eyes({ sph: "-12.00" }, { sph: "-11.00" }).warnings), ["high_power", "high_power"]);
  assert.deepEqual(codes(eyes({ sph: "-1", cyl: "-5.00", axis: "90" }).warnings), ["high_power"]);
  assert.deepEqual(codes(eyes({ sph: "-1", cyl: "-1", axis: "90" }, { sph: "-1", cyl: "+1", axis: "90" }).warnings), ["mixed_cyl_sign"]);
  const aniso = eyes({ sph: "-6.00" }, { sph: "-1.00" });
  assert.equal(aniso.valid, true);
  assert.match(aniso.warnings[0].message, /differ by 5\.00 D/);
});

test("transposition between plus and minus cylinder", () => {
  assert.deepEqual(transpose({ sph: -2, cyl: -0.75, axis: 90 }), { sph: -2.75, cyl: 0.75, axis: 180 });
  assert.deepEqual(transpose({ sph: 1, cyl: 1.5, axis: 120 }), { sph: 2.5, cyl: -1.5, axis: 30 });
  assert.deepEqual(transpose({ sph: 1, cyl: 0, axis: null }), { sph: 1, cyl: 0, axis: null });
  assert.equal(notation({ sph: 0, cyl: -0.5, axis: 5, add: null }), "Plano / −0.50 × 005");
  assert.equal(notation({ sph: 0, cyl: 0, axis: null, add: null }), "Plano");
});

test("never throws on junk input", () => {
  const junk = [undefined, null, "", 42, [], "x", { right: [] }, { right: { sph: {} } }, { right: { sph: 1e308, axis: NaN } },
    { right: { sph: "-1" }, left: { sph: "-1" }, pd: [] }, { right: { sph: "-1" }, left: { sph: "-1" }, date: 20261218 }];
  for (const input of junk) {
    const result = check(input);
    assert.equal(result.valid, false, JSON.stringify(input));
    assert.ok(result.errors.length > 0);
    for (const error of result.errors) assert.equal(typeof error.message, "string");
  }
});
