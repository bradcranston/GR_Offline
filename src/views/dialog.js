import { escapeHtml } from "../utils.js";

// In-app replacements for alert() and confirm(). In FileMaker Go the native
// ones are titled with the page's file name ("widget.html"), which means
// nothing to a tech. These carry a real title and the app's styling.
//
//   await showAlert("3 changes uploaded.", { title: "Upload complete" });
//   if (await showConfirm("Remove this?", { okLabel: "Remove", danger: true })) ...

// bodyHtml: extra markup under the message, already escaped by the caller.
// noDefault: a real choice -- Enter must not pick one of the answers.
function openDialog({ title, message, buttons, bodyHtml = "", noDefault = false }) {
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.className = "dialog-overlay";
    overlay.innerHTML = `
      <div class="dialog" role="alertdialog" aria-modal="true" aria-labelledby="dialogTitle">
        <h2 class="dialog-title" id="dialogTitle">${escapeHtml(title)}</h2>
        <p class="dialog-message">${escapeHtml(message)}</p>
        ${bodyHtml}
        <div class="dialog-buttons">
          ${buttons
            .map(
              (b, i) =>
                `<button type="button" class="btn ${b.className}" data-index="${i}">${escapeHtml(
                  b.label
                )}</button>`
            )
            .join("")}
        </div>
      </div>
    `;

    function finish(value) {
      document.removeEventListener("keydown", onKeydown, true);
      overlay.remove();
      resolve(value);
    }

    // Escape picks the cancel button (the first), Enter the default (the last).
    function onKeydown(e) {
      if (e.key === "Escape") {
        e.stopPropagation();
        finish(buttons[0].value);
      } else if (e.key === "Enter" && !noDefault) {
        e.preventDefault();
        e.stopPropagation();
        finish(buttons[buttons.length - 1].value);
      }
    }

    overlay.addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-index]");
      if (btn) finish(buttons[Number(btn.dataset.index)].value);
    });
    document.addEventListener("keydown", onKeydown, true);
    document.body.appendChild(overlay);
    overlay
      .querySelector(`.dialog-buttons button:${noDefault ? "first" : "last"}-child`)
      .focus();
  });
}

export function showAlert(message, { title = "Gaskets Rock" } = {}) {
  return openDialog({
    title,
    message,
    buttons: [{ label: "OK", className: "btn-primary", value: undefined }],
  });
}

export function showConfirm(
  message,
  { title = "Are you sure?", okLabel = "OK", cancelLabel = "Cancel", danger = false } = {}
) {
  return openDialog({
    title,
    message,
    buttons: [
      { label: cancelLabel, className: "btn-secondary", value: false },
      { label: okLabel, className: danger ? "btn-danger" : "btn-primary", value: true },
    ],
  });
}

// One record changed both here and in the office. rows: [{ label, mine, office }].
// Resolves "mine", "office", or null to decide later.
export function showConflict({ title, message, rows }) {
  const cell = (v) => (v === "" ? `<span class="conflict-blank">blank</span>` : escapeHtml(v));
  return openDialog({
    title,
    message,
    noDefault: true,
    bodyHtml: `
      <table class="conflict-table">
        <thead><tr><th></th><th>This iPad</th><th>Office</th></tr></thead>
        <tbody>${rows
          .map(
            (r) =>
              `<tr><th scope="row">${escapeHtml(r.label)}</th><td>${cell(r.mine)}</td><td>${cell(r.office)}</td></tr>`
          )
          .join("")}</tbody>
      </table>`,
    buttons: [
      { label: "Decide later", className: "btn-secondary", value: null },
      { label: "Use office version", className: "btn-secondary", value: "office" },
      { label: "Keep mine", className: "btn-primary", value: "mine" },
    ],
  });
}
