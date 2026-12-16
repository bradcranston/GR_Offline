import { showAlert } from "./dialog.js";
import { openSheet } from "./sheet.js";
import { escapeHtml } from "../utils.js";
import { state } from "../store.js";

// Which fields a tech may change is dictated by the schema, not preference:
//
//   Location_Name is auto-entered from Brand / Identifier / Number, so the
//   form edits those three. Writing Location_Name directly gets overwritten.
//   The rules match the office's New Location card: a location name and a
//   number are required unless No Name or No Number is on.
//
//   VisitNextDate is auto-entered from VisitLast + VisitNext, so the tech
//   sets the interval in weeks and the date follows.
//
//   Pricing_ID is a lookup from the customer; it would save and then revert.
const ADDRESS_PARTS = [
  { part: "Address1", label: "Address", span: true },
  { part: "Address2", label: "Address 2", span: true },
  { part: "City", label: "City" },
  { part: "State", label: "State", maxlength: 2 },
  { part: "Zip", label: "ZIP" },
];

const GROUPS = [
  { key: "Physical", title: "Location Address", note: "Where the equipment is." },
  { key: "Bill", title: "Billing", note: "Where the invoice goes.", nameField: "BillLocationName", nameLabel: "Bill to" },
  { key: "Ship", title: "Shipping", note: "Where the gaskets are sent.", nameField: "ShipLocationName", nameLabel: "Ship to" },
];

const text = (v) => String(v === null || v === undefined ? "" : v).trim();
const isBlank = (data, key) => ADDRESS_PARTS.every(({ part }) => !text(data[key + part]));

function customerOptions(selected) {
  return (state.customers || [])
    .slice()
    .sort((a, b) => String(a.Customer_Name || "").localeCompare(String(b.Customer_Name || "")))
    .map((c) => {
      const key = c.__kp_Customer;
      return `<option value="${escapeHtml(key)}" ${
        String(key) === String(selected) ? "selected" : ""
      }>${escapeHtml(c.Customer_Name || key)}</option>`;
    })
    .join("");
}

function customerField(data) {
  return `<label class="span-2">Customer
    ${
      (state.customers || []).length
        ? `<select name="_kf_Customer" required>
             <option value="">Select...</option>
             ${customerOptions(data._kf_Customer)}
           </select>`
        : `<input type="text" name="_kf_Customer" inputmode="numeric" placeholder="Customer number" value="" />
           <span class="field-note">No customer list on this device yet &mdash;
           tap Update Locations while connected to get names.</span>`
    }
  </label>`;
}

// A required field with the office's "No Name" / "No Number" button beside it.
function optOutField({ name, label, hint, flag, flagLabel, value, off }) {
  return `<div class="opt-out">
    <label>${label} *
      <input type="text" name="${name}" value="${escapeHtml(value)}" placeholder="${escapeHtml(hint)}" />
    </label>
    <button type="button" class="btn btn-secondary opt-out-btn" data-flag="${flag}" data-field="${name}"
      aria-pressed="${off}">${flagLabel}</button>
  </div>`;
}

function addressGroup(group, data, isNew) {
  const { key, title, note, nameField, nameLabel } = group;
  const choice = !isNew
    ? ""
    : key === "Bill"
    ? "Same as the location address"
    : key === "Ship"
    ? "Use the customer's shipping address"
    : "";
  const copy = !isNew && key !== "Physical";
  return `<fieldset class="address-group" data-group="${key}">
    <legend>${title}</legend>
    <div class="address-head">
      <span class="field-note">${note}</span>
      ${
        choice
          ? `<label class="checkbox-label"><input type="checkbox" class="switch" data-default="${key}" checked />${choice}</label>`
          : ""
      }
      ${copy ? `<button type="button" class="btn btn-secondary btn-small" data-copy="${key}">Copy location address</button>` : ""}
    </div>
    <div class="form-grid" data-fields="${key}" ${choice ? "hidden" : ""}>
      ${
        nameField
          ? `<label class="span-2">${nameLabel}
               <input type="text" name="${nameField}" value="${escapeHtml(text(data[nameField]))}" /></label>`
          : ""
      }
      ${ADDRESS_PARTS.map(
        (f) => `<label class="${f.span ? "span-2" : ""}">${f.label}
          <input type="text" name="${key}${f.part}" value="${escapeHtml(text(data[key + f.part]))}" ${
          f.maxlength ? `maxlength="${f.maxlength}" autocapitalize="characters"` : ""
        } /></label>`
      ).join("")}
    </div>
  </fieldset>`;
}

export function openLocationModal(container, { location, isNew, onSave, onCancel } = {}) {
  const data = location || {};
  const identifier = text(data.LocationName_Identifier);
  const number = text(data.LocationName_Number);
  // Older office records have only the full name, with none of its three parts.
  // The name is left alone unless the tech starts filling the parts in.
  const onlyFullName =
    !isNew && !text(data.LocationName_Brand) && !identifier && !number ? text(data.Location_Name) : "";

  const form = openSheet({
    title: isNew ? "New Location" : "Edit Location",
    onCancel,
    body: `
      <div class="form-grid">
        ${isNew ? customerField(data) : ""}
        <label class="span-2">Brand Name *
          <input type="text" name="LocationName_Brand" value="${escapeHtml(text(data.LocationName_Brand))}"
            placeholder="e.g. Longhorn Steakhouse" />
        </label>
        ${optOutField({
          name: "LocationName_Identifier",
          label: "Location Name",
          hint: "e.g. Sunset Valley",
          flag: "NoName",
          flagLabel: "No Name",
          value: identifier,
          off: !isNew && !onlyFullName && !identifier,
        })}
        ${optOutField({
          name: "LocationName_Number",
          label: "Location Number",
          hint: "e.g. 5423",
          flag: "NoNumber",
          flagLabel: "No Number",
          value: number,
          off: !isNew && !onlyFullName && !number,
        })}
        <p class="span-2 name-preview">Full name: <strong data-preview></strong></p>
      </div>
      ${GROUPS.map((g) => addressGroup(g, data, isNew)).join("")}
      <div class="form-grid form-grid-after">
        <label>Visit every (weeks)
          <input type="number" step="1" min="0" inputmode="numeric" name="VisitNext" value="${escapeHtml(text(data.VisitNext))}" />
        </label>
        <label class="span-2">Comments
          <textarea name="Comments" rows="2">${escapeHtml(text(data.Comments).replace(/\r\n?/g, "\n"))}</textarea>
        </label>
      </div>
      <p class="field-note">Pricing is set in the office.</p>`,
    onSubmit: submit,
  });

  const field = (name) => form.elements[name];
  const value = (name) => text(field(name) && field(name).value);
  const flagOn = (flag) => form.querySelector(`[data-flag="${flag}"]`).getAttribute("aria-pressed") === "true";

  // How FileMaker will build Location_Name.
  function fullName() {
    const id = value("LocationName_Identifier");
    const num = value("LocationName_Number");
    return value("LocationName_Brand") + (id ? ` - ${id}` : "") + (num ? ` #${num}` : "");
  }
  const keepName = () =>
    Boolean(onlyFullName) && !fullName() && !flagOn("NoName") && !flagOn("NoNumber");
  const preview = () => {
    form.querySelector("[data-preview]").textContent = fullName() || onlyFullName || "—";
  };

  function applyFlag(btn) {
    const on = btn.getAttribute("aria-pressed") === "true";
    const input = field(btn.dataset.field);
    if (on) input.value = "";
    input.disabled = on;
  }
  form.querySelectorAll("[data-flag]").forEach((btn) => {
    applyFlag(btn);
    btn.addEventListener("click", () => {
      btn.setAttribute("aria-pressed", String(btn.getAttribute("aria-pressed") !== "true"));
      applyFlag(btn);
      preview();
    });
  });
  form.querySelectorAll("[data-default]").forEach((box) =>
    box.addEventListener("change", () => {
      form.querySelector(`[data-fields="${box.dataset.default}"]`).hidden = box.checked;
    })
  );
  function copyPhysical(key) {
    ADDRESS_PARTS.forEach(({ part }) => {
      field(key + part).value = value("Physical" + part);
    });
  }
  form.querySelectorAll("[data-copy]").forEach((btn) =>
    btn.addEventListener("click", () => copyPhysical(btn.dataset.copy))
  );
  form.addEventListener("input", preview);
  preview();

  function submit(_, close) {
    const missing = [];
    if (isNew && !value("_kf_Customer")) missing.push("Customer");
    if (!keepName()) {
      if (!value("LocationName_Brand")) missing.push("Brand Name");
      if (!value("LocationName_Identifier") && !flagOn("NoName")) missing.push("Location Name (or tap No Name)");
      if (!value("LocationName_Number") && !flagOn("NoNumber")) missing.push("Location Number (or tap No Number)");
    }
    if (missing.length) {
      showAlert(missing.map((m) => `• ${m}`).join("\n"), { title: "Still needed" });
      return;
    }

    const useDefault = (key) => {
      const box = form.querySelector(`[data-default="${key}"]`);
      return Boolean(box && box.checked);
    };
    if (useDefault("Bill")) {
      copyPhysical("Bill");
      field("BillLocationName").value = fullName();
    }
    // Left blank, the office fills shipping in from the customer.
    if (useDefault("Ship")) {
      ["ShipLocationName", ...ADDRESS_PARTS.map((f) => "Ship" + f.part)].forEach((n) => {
        field(n).value = "";
      });
    }

    const result = { NoName: flagOn("NoName") ? 1 : 0, NoNumber: flagOn("NoNumber") ? 1 : 0 };
    [...form.elements].forEach((el) => {
      if (el.name) result[el.name] = text(el.value);
    });
    if (keepName()) {
      ["LocationName_Brand", "LocationName_Identifier", "LocationName_Number", "NoName", "NoNumber"].forEach(
        (n) => delete result[n]
      );
    }
    GROUPS.forEach(({ key }) => {
      result[key + "State"] = result[key + "State"].toUpperCase();
    });

    // The office never takes a blank over an address it has.
    const cleared = GROUPS.find(({ key }) => !isBlank(data, key) && isBlank(result, key));
    if (cleared) {
      showAlert(
        `The ${cleared.title.toLowerCase().replace(" address", "")} address can be changed here but not removed. Ask the office to remove it.`,
        { title: "Address needed" }
      );
      return;
    }
    close();
    onSave && onSave(result);
  }
}
