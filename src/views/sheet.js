import { escapeHtml } from "../utils.js";

// A form in a sheet over the page: title, close button, Cancel and Save. Nothing
// gets the focus on opening, because the iPad keyboard would cover the form.
//   body      markup inside the <form>, already escaped
//   onSubmit  (form, close) -- call close() once the values are accepted
export function openSheet({ title, body, saveLabel = "Save", onSubmit, onCancel }) {
  const overlay = document.createElement("div");
  overlay.className = "modal-overlay";
  overlay.innerHTML = `
    <div class="modal-sheet" role="dialog" aria-modal="true" aria-label="${escapeHtml(title)}">
      <header class="modal-header">
        <h2>${escapeHtml(title)}</h2>
        <button type="button" class="icon-btn" data-cancel aria-label="Close">&#10005;</button>
      </header>
      <form class="equipment-form">
        ${body}
        <footer class="modal-footer">
          <button type="button" class="btn btn-secondary" data-cancel>Cancel</button>
          <button type="submit" class="btn btn-primary">${escapeHtml(saveLabel)}</button>
        </footer>
      </form>
    </div>
  `;
  document.body.appendChild(overlay);

  function close() {
    overlay.remove();
    document.removeEventListener("keydown", onKeydown);
  }
  function cancel() {
    close();
    onCancel && onCancel();
  }
  function onKeydown(e) {
    if (e.key === "Escape") cancel();
  }
  document.addEventListener("keydown", onKeydown);
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay || e.target.closest("[data-cancel]")) cancel();
  });

  const form = overlay.querySelector("form");
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    onSubmit(form, close);
  });
  return form;
}
