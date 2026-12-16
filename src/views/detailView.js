import { escapeHtml } from "../utils.js";

// Contacts arrive nested as CONj__ContactsJoin[].Contacts[]; flatten for display.
export function getContacts(location) {
  const groups = location.CONj__ContactsJoin || [];
  const contacts = [];
  groups.forEach((group) => {
    (group.Contacts || []).forEach((contact) => contacts.push(contact));
  });
  return contacts;
}

function contactName(contact) {
  return (
    contact.FullName ||
    [contact.FirstName, contact.LastName].filter(Boolean).join(" ") ||
    "Contact"
  );
}

function renderInfoRow(label, value) {
  if (!value) return "";
  return `<div class="info-row"><span class="info-label">${escapeHtml(
    label
  )}</span><span class="info-value">${escapeHtml(value)}</span></div>`;
}

// What tapping a contact's number or address opens; "" when it is neither.
function methodLink(m) {
  const data = String(m.Data || "").trim();
  if (data.includes("@")) return /^\S+@\S+$/.test(data) ? `mailto:${data}` : "";
  const [main, ext] = data.split(/\s*(?:x|ext\.?)\s*/i);
  const digits = main.replace(/[^\d+]/g, "");
  if (digits.replace(/\D/g, "").length < 7) return "";
  // Commas pause before the extension is dialled.
  return `tel:${digits}${ext && /^\d+$/.test(ext) ? `,,${ext}` : ""}`;
}

function renderMethod(m) {
  const label = m.Label && !/^select/i.test(m.Label) ? m.Label : m.Type || "";
  const url = methodLink(m);
  const isEmail = url.startsWith("mailto:");
  if (!url) return `<span class="contact-method">${escapeHtml(label)}: ${escapeHtml(m.Data)}</span>`;
  return `<button type="button" class="contact-link" data-url="${escapeHtml(url)}"
    aria-label="${isEmail ? "Email" : "Call"} ${escapeHtml(m.Data)}">
    <span aria-hidden="true">${isEmail ? "&#9993;" : "&#9742;"}</span>
    <span class="contact-link-label">${escapeHtml(label)}</span>${escapeHtml(m.Data)}</button>`;
}

// One labelled address: Location, Bill To or Ship To.
function renderAddress(title, name, location, key, emptyText) {
  const lines = [
    name,
    location[`${key}Address1`],
    location[`${key}Address2`],
    [location[`${key}City`], [location[`${key}State`], location[`${key}Zip`]].filter(Boolean).join(" ")]
      .filter(Boolean)
      .join(", "),
  ].filter(Boolean);
  return `<div class="address-card">
    <h3>${title}</h3>
    ${
      lines.length
        ? lines.map((l) => `<p>${escapeHtml(l)}</p>`).join("")
        : `<p class="address-empty">${emptyText}</p>`
    }
  </div>`;
}

// The office stores 1 for exempt and leaves it 0 or blank otherwise.
function yesNo(value) {
  return Number(value) ? "Yes" : "No";
}

// Every word typed must appear somewhere in the piece.
function matchesSearch(item, query) {
  const text = [
    item.Label_Number,
    item.Equipment_Location_Description,
    item.ProductType,
    item.Refrigerator_Type,
    item.Manufacturer,
    item.Gasket_Profile,
    item.Door,
    item.Item_Note,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .every((word) => text.includes(word));
}

// Kept while the tech stays on one location, because saving a piece redraws it.
let search = { locationId: null, query: "" };

export function renderLocationDetail(
  root,
  location,
  {
    onBack,
    onAddEquipment,
    onEditEquipment,
    onDeleteEquipment,
    onSync,
    onEditLocation,
    onDeleteLocation,
    onAddContact,
    onOpenLink,
    contactsOpen,
    hasUnsyncedChanges,
  } = {}
) {
  const equipment = location.CUSTOMER_EQUIPMENT || [];
  const contacts = getContacts(location);
  const locationName = location.Location_Name || location.BillLocationName || "Location";

  // Negative until the office has it (SaveLocation); only then can it be deleted here.
  const notUploaded = Number(location.__kp_Location) < 0;

  root.innerHTML = `
    <header class="app-bar app-bar-detail">
      <button class="icon-btn back-btn" id="backBtn" aria-label="Back to locations">&#8249;</button>
      <h1 class="app-bar-title">${escapeHtml(locationName)}</h1>
      <button class="icon-btn" id="editLocationBtn" aria-label="Edit location">&#9998;</button>
      ${
        hasUnsyncedChanges
          ? `<button class="btn btn-sync-pending" id="syncBtn">Retry Save</button>`
          : ""
      }
    </header>

    ${
      notUploaded
        ? `<section class="not-uploaded">
             <span>New location &mdash; not uploaded yet</span>
             <button class="btn btn-danger btn-small" id="deleteLocationBtn">Delete Location</button>
           </section>`
        : ""
    }

    <section class="address-cards">
      ${renderAddress("Location", "", location, "Physical", "No address yet")}
      ${renderAddress("Bill To", location.BillLocationName, location, "Bill", "No billing address")}
      ${renderAddress(
        "Ship To",
        location.ShipLocationName,
        location,
        "Ship",
        notUploaded ? "The customer's shipping address, added when this is uploaded" : "No shipping address"
      )}
    </section>

    <details class="info-section">
      <summary>Location Details</summary>
      <div class="info-grid">
        ${renderInfoRow("Last Order", location.LastOrder)}
        ${renderInfoRow("Last Visit", location.VisitLast)}
        ${renderInfoRow("Next Visit", location.VisitNextDate)}
        ${renderInfoRow("Next Visit (weeks)", location.VisitNext)}
        ${renderInfoRow("Pricing Level", location.Pricing_Level)}
        ${renderInfoRow("Tax Exempt", yesNo(location.TaxExempt))}
        ${renderInfoRow("Comments", location.Comments)}
      </div>
    </details>

    <details class="info-section" ${contactsOpen ? "open" : ""}>
      <summary>Contacts (${contacts.length})</summary>
      <ul class="contact-list">
        ${contacts
          .map((contact) => {
            const methods = (contact.ContactMethod || []).filter((m) => m.Data).map(renderMethod).join("");
            return `
            <li class="contact-item">
              <span class="contact-name">${escapeHtml(contactName(contact))}</span>
              ${methods ? `<span class="contact-methods">${methods}</span>` : ""}
            </li>`;
          })
          .join("")}
      </ul>
      <button class="btn btn-secondary add-contact-btn" id="addContactBtn">+ Add Contact</button>
    </details>

    <section class="equipment-section">
      <div class="section-header">
        <h2>Equipment List (${equipment.length})</h2>
        <input type="search" id="equipmentSearch" class="search-input equipment-search"
          placeholder="Search equipment..." aria-label="Search equipment" autocomplete="off" />
        <button class="btn btn-primary" id="addEquipmentBtn">+ Add Equipment</button>
      </div>
      <ul class="equipment-list" id="equipmentListEl"></ul>
      <p class="empty-state" id="equipmentEmptyState" hidden></p>
    </section>
  `;

  const listEl = root.querySelector("#equipmentListEl");
  const emptyEl = root.querySelector("#equipmentEmptyState");

  const searchEl = root.querySelector("#equipmentSearch");
  if (search.locationId !== location.__ID) search = { locationId: location.__ID, query: "" };
  searchEl.value = search.query;
  searchEl.hidden = !equipment.length;

  // data-index is the piece's place in the full list, not in the filtered one.
  function draw() {
    const query = search.query.trim();
    const shown = equipment
      .map((item, index) => ({ item, index }))
      .filter(({ item }) => !query || matchesSearch(item, query));
    emptyEl.hidden = shown.length > 0;
    emptyEl.textContent = equipment.length
      ? "No equipment matches your search."
      : 'No equipment items yet. Tap "Add Equipment" to create one.';
    listEl.hidden = !shown.length;
    listEl.innerHTML = shown
      .map(({ item, index }) => {
        const title =
          item.Equipment_Location_Description || item.ProductType || "Equipment";
        const sub = [item.Manufacturer, item.ProductType, item.Gasket_Profile ? `Gasket ${item.Gasket_Profile}` : null]
          .filter(Boolean)
          .join(" · ");
        return `
        <li class="equipment-item" data-index="${index}">
          <div class="equipment-main">
            <span class="equipment-label">#${escapeHtml(item.Label_Number || index + 1)}</span>
            <div class="equipment-detail">
              <span class="equipment-title">${escapeHtml(title)}</span>
              <span class="equipment-sub">${escapeHtml(sub)}</span>
            </div>
          </div>
          <div class="equipment-actions">
            <button class="icon-btn edit-btn" data-index="${index}" aria-label="Edit equipment">&#9998;</button>
            <button class="icon-btn delete-btn" data-index="${index}" aria-label="Delete equipment">&#128465;</button>
          </div>
        </li>`;
      })
      .join("");
  }
  draw();
  searchEl.addEventListener("input", () => {
    search.query = searchEl.value;
    draw();
  });

  root.querySelector("#backBtn").addEventListener("click", () => {
    search = { locationId: null, query: "" };
    onBack && onBack();
  });
  const syncBtn = root.querySelector("#syncBtn");
  if (syncBtn) syncBtn.addEventListener("click", () => onSync && onSync());
  root
    .querySelector("#editLocationBtn")
    .addEventListener("click", () => onEditLocation && onEditLocation());
  const deleteLocationBtn = root.querySelector("#deleteLocationBtn");
  if (deleteLocationBtn)
    deleteLocationBtn.addEventListener("click", () => onDeleteLocation && onDeleteLocation());
  root.querySelector("#addContactBtn").addEventListener("click", () => onAddContact && onAddContact());
  root.querySelectorAll(".contact-link").forEach((btn) =>
    btn.addEventListener("click", () => onOpenLink && onOpenLink(btn.dataset.url))
  );
  root
    .querySelector("#addEquipmentBtn")
    .addEventListener("click", () => {
      // A new piece that doesn't match the search would look as if it wasn't saved.
      search.query = "";
      searchEl.value = "";
      draw();
      onAddEquipment && onAddEquipment();
    });

  listEl.addEventListener("click", (e) => {
    const editBtn = e.target.closest(".edit-btn");
    const deleteBtn = e.target.closest(".delete-btn");
    if (editBtn) {
      onEditEquipment && onEditEquipment(Number(editBtn.dataset.index));
      return;
    }
    if (deleteBtn) {
      onDeleteEquipment && onDeleteEquipment(Number(deleteBtn.dataset.index));
      return;
    }
    const item = e.target.closest(".equipment-item");
    if (item) {
      onEditEquipment && onEditEquipment(Number(item.dataset.index));
    }
  });
}
