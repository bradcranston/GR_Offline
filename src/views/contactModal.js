import { showAlert } from "./dialog.js";
import { openSheet } from "./sheet.js";
import { makeUuid } from "../utils.js";

// The office's contact types and phone labels.
const ROLES = ["Billing", "Shipping", "Quoting"];
const PHONE_LABELS = ["Mobile", "Direct", "Office", "Home", "Fax"];

// 555-123-4567 x89, the way the office stores numbers.
export function formatPhone(raw) {
  let digits = String(raw || "").replace(/\D/g, "");
  if (digits.startsWith("1")) digits = digits.slice(1);
  if (digits.length < 10) return "";
  const ext = digits.slice(10);
  return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6, 10)}${ext ? ` x${ext}` : ""}`;
}

export function openContactModal({ onSave }) {
  openSheet({
    title: "Add Contact",
    body: `
      <div class="form-grid">
        <label>First name *<input type="text" name="nameFirst" autocomplete="off" /></label>
        <label>Last name<input type="text" name="nameLast" autocomplete="off" /></label>
        <label class="span-2">Title<input type="text" name="title" placeholder="e.g. Kitchen Manager" autocomplete="off" /></label>
        <label>Phone<input type="tel" name="phone" placeholder="555-123-4567" autocomplete="off" /></label>
        <label>Phone type
          <select name="phoneLabel">${PHONE_LABELS.map((l) => `<option>${l}</option>`).join("")}</select>
        </label>
        <label class="span-2">Email<input type="text" inputmode="email" name="email" placeholder="name@example.com"
          autocapitalize="off" autocorrect="off" autocomplete="off" /></label>
      </div>
      <div class="checkbox-row">
        ${ROLES.map(
          (r) => `<label class="checkbox-label"><input type="checkbox" name="role" value="${r}" />${r}</label>`
        ).join("")}
      </div>`,
    onSubmit: (form, close) => {
      const get = (n) => form.elements[n].value.trim();
      const phone = formatPhone(get("phone"));
      const email = get("email").toLowerCase();
      const problems = [];
      if (!get("nameFirst")) problems.push("A first name is needed.");
      if (get("phone") && !phone) problems.push("The phone number needs 10 digits, with the area code.");
      if (email && !/^[^\s@,;<>()"]+@[^\s@,;<>()"]+\.[^\s@,;<>()".]+$/.test(email)) problems.push("The email address isn't valid.");
      if (!phone && !email) problems.push("Enter a phone number or an email address.");
      if (problems.length) {
        showAlert(problems.join("\n"), { title: "Check the contact" });
        return;
      }
      const methods = [];
      if (email) methods.push({ __ID: makeUuid(), Label: "Email", Type: "E-mail", Data: email });
      if (phone) methods.push({ __ID: makeUuid(), Label: get("phoneLabel"), Type: "Phone", Data: phone });
      close();
      onSave({
        __ID: makeUuid(),
        joinID: makeUuid(),
        nameFirst: get("nameFirst"),
        nameLast: get("nameLast"),
        title: get("title"),
        type: [...form.querySelectorAll('[name="role"]:checked')].map((b) => b.value).join("\r"),
        methods,
      });
    },
  });
}
