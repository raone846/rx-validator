"use strict";
const form = document.getElementById("rx");
const result = document.getElementById("result");
const inputs = [...form.querySelectorAll("input")];

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

function signed(value) {
  return `${value > 0 ? "+" : value < 0 ? "−" : ""}${Math.abs(value).toFixed(2)}`;
}

// Show the ranges the server enforces, read from the server itself.
fetch("/api/limits")
  .then((response) => response.json())
  .then(({ limits: l }) => {
    document.getElementById("limits").textContent =
      `SPH ${signed(l.sph.min)} to ${signed(l.sph.max)} D and CYL ${signed(l.cyl.min)} to ${signed(l.cyl.max)} D, in 0.25 steps, with a + or − sign. ` +
      `Axis ${l.axis.min}–${l.axis.max}°, required with CYL. ADD ${signed(l.add.min)} to ${signed(l.add.max)} D. ` +
      `PD ${l.pdBinocular.min}–${l.pdBinocular.max} mm (or ${l.pdMonocular.min}–${l.pdMonocular.max} mm per eye).`;
  })
  .catch(() => {});

document.querySelector('input[name="date"]').max = new Date().toLocaleDateString("en-CA");

function readForm() {
  const body = { right: {}, left: {}, pd: {} };
  for (const input of inputs) {
    const [group, field] = input.name.split(".");
    if (field) body[group][field] = input.value;
    else body[group] = input.value;
  }
  return body;
}

function clearMarks() {
  for (const input of inputs) {
    input.classList.remove("bad", "warn");
    input.removeAttribute("aria-invalid");
    const note = input.parentElement.querySelector("small");
    note.textContent = "";
    note.className = "";
  }
}

/** Puts a message under the field it belongs to. Errors win over warnings. */
function mark(path, message, kind) {
  const input = form.querySelector(`[name="${CSS.escape(path)}"]`);
  if (!input || input.classList.contains("bad")) return;
  input.classList.remove("warn");
  input.classList.add(kind);
  if (kind === "bad") input.setAttribute("aria-invalid", "true");
  const note = input.parentElement.querySelector("small");
  note.className = kind;
  note.textContent = message.replace(/^[^:]*: /, ""); // the field is already obvious from where it sits
}

function listItems(entries) {
  return entries
    .map((entry) => {
      const target = form.querySelector(`[name="${CSS.escape(entry.path || "")}"]`);
      return target
        ? `<li><button type="button" data-focus="${escapeHtml(entry.path)}">${escapeHtml(entry.message)}</button></li>`
        : `<li>${escapeHtml(entry.message)}</li>`;
    })
    .join("");
}

function summaryText(rx) {
  const lines = [`Right (OD): ${rx.right.notation}`, `Left (OS): ${rx.left.notation}`];
  if (rx.pd) lines.push(`PD: ${rx.pd.binocular} mm${rx.pd.right ? ` (R ${rx.pd.right} / L ${rx.pd.left})` : ""}`);
  if (rx.date) lines.push(`Date: ${rx.date}`);
  return lines.join("\n");
}

function showResult(data) {
  clearMarks();
  const errors = data.errors || [];
  const warnings = data.warnings || [];
  for (const error of errors) mark(error.path, error.message, "bad");
  for (const warning of warnings) mark(warning.path, warning.message, "warn");

  const warningList = warnings.length ? `<ul class="warnings">${listItems(warnings)}</ul>` : "";
  result.hidden = false;
  if (data.valid) {
    const rx = data.prescription;
    const row = (label, eye) =>
      `<tr><th scope="row">${label}</th><td>${escapeHtml(eye.notation)}</td><td>${escapeHtml(eye.minusCylinder.notation)}</td>` +
      `<td>${escapeHtml(eye.plusCylinder.notation)}</td><td>${escapeHtml(signed(eye.sphericalEquivalent))}</td></tr>`;
    const extras = [];
    if (rx.pd) extras.push(`PD ${rx.pd.binocular} mm${rx.pd.right ? ` (R ${rx.pd.right} / L ${rx.pd.left})` : ""}`);
    if (rx.date) extras.push(`Dated ${rx.date}`);
    result.className = "ok";
    result.innerHTML =
      `<h2>Valid prescription${warnings.length ? `, with ${warnings.length} warning${warnings.length === 1 ? "" : "s"}` : ""}</h2>` +
      `<table class="summary"><thead><tr><th></th><th>As written</th><th>Minus cylinder</th><th>Plus cylinder</th><th>Sph. equivalent</th></tr></thead>` +
      `<tbody>${row("Right (OD)", rx.right)}${row("Left (OS)", rx.left)}</tbody></table>` +
      (extras.length ? `<p>${escapeHtml(extras.join(" · "))}</p>` : "") +
      warningList +
      `<div class="actions"><button type="button" id="copy">Copy summary</button><button type="button" id="print">Print</button></div>`;
    document.getElementById("copy").addEventListener("click", async (event) => {
      try {
        await navigator.clipboard.writeText(summaryText(rx));
        event.target.textContent = "Copied";
      } catch {
        event.target.textContent = "Copy failed";
      }
    });
    document.getElementById("print").addEventListener("click", () => window.print());
  } else {
    result.className = "fail";
    result.innerHTML =
      `<h2>Rejected: ${errors.length} problem${errors.length === 1 ? "" : "s"}</h2><ul>${listItems(errors)}</ul>` +
      (warnings.length ? `<p>Also worth checking:</p>${warningList}` : "");
  }
}

// Clicking a message jumps to its field.
result.addEventListener("click", (event) => {
  const path = event.target.closest("[data-focus]")?.dataset.focus;
  if (path) form.querySelector(`[name="${CSS.escape(path)}"]`)?.focus();
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    const response = await fetch("/api/validate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(readForm()),
    });
    showResult(await response.json());
  } catch (error) {
    result.hidden = false;
    result.className = "fail";
    result.innerHTML = `<h2>Could not reach the server</h2><p>${escapeHtml(error.message)}</p>`;
  } finally {
    button.disabled = false;
  }
});

document.getElementById("example").addEventListener("click", () => {
  const values = {
    "right.sph": "-2.25", "right.cyl": "-0.75", "right.axis": "090", "right.add": "+2.00",
    "left.sph": "-2.00", "left.cyl": "-0.50", "left.axis": "85", "left.add": "+2.00",
    "pd.binocular": "63", "pd.right": "", "pd.left": "", date: new Date().toLocaleDateString("en-CA"),
  };
  for (const [name, value] of Object.entries(values)) form.querySelector(`[name="${name}"]`).value = value;
});

form.addEventListener("reset", () => {
  clearMarks();
  result.hidden = true;
});

document.getElementById("sendRaw").addEventListener("click", async () => {
  const out = document.getElementById("rawOut");
  try {
    const response = await fetch("/api/validate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: document.getElementById("raw").value,
    });
    out.textContent = `HTTP ${response.status}\n${await response.text()}`;
  } catch (error) {
    out.textContent = `Request failed: ${error.message}`;
  }
});
