import "./style.css";
import {
  performScript,
  startFirstSetup,
  openAppUpdate,
  reloadScreens,
  whenFileMakerReady,
  requestManufacturers,
  requestProfiles,
} from "./fmBridge.js";
import { state, saveDraft, loadDraft, clearDraft, hasDraft, hasAnyDraft } from "./store.js";
import * as cache from "./cache.js";
import { renderLocationList } from "./views/listView.js";
import { renderLocationDetail, getContacts } from "./views/detailView.js";
import {
  openEquipmentModal,
  refreshManufacturerOptions,
  refreshProfileOptions,
} from "./views/equipmentModal.js";
import { openLocationModal } from "./views/locationModal.js";
import { openContactModal } from "./views/contactModal.js";
import { makeUuid, normalizeFmJson, escapeHtml } from "./utils.js";
import { conflictRows } from "./conflicts.js";
import { showAlert, showConfirm, showConflict } from "./views/dialog.js";

const root = document.getElementById("app");

// Network scripts. The server alone may spend 5 minutes preparing a route, and
// an upload makes two requests per changed row.
const ROUTE_TIMEOUT_MS = 15 * 60 * 1000;
const UPLOAD_TIMEOUT_MS = 10 * 60 * 1000;

// Guards against a slow FileMaker response landing after the tech has
// already navigated somewhere else.
let pendingDetailId = null;

// -----------------------------------------------------------------------
// View rendering
// -----------------------------------------------------------------------
function showLoading(message) {
  root.innerHTML = `<p class="loading-state">${message}</p>`;
}

// Any boot failure the tech can act on. A blank screen or a permanent
// spinner tells them nothing; this at least names the thing to check.
function showBootError(headline, detail) {
  state.view = "bootError";
  root.innerHTML = `
    <header class="app-bar"><h1>Gaskets Rock</h1></header>
    <div class="setup-state">
      <p class="setup-headline">${escapeHtml(headline)}</p>
      <p>${escapeHtml(detail)}</p>
      <button class="btn btn-primary" id="retryBtn">Try again</button>
    </div>
  `;
  root.querySelector("#retryBtn").addEventListener("click", () => location.reload());
}

// The copy was opened directly and belongs to nobody yet (signed in as Guest).
// First Setup asks for the account, downloads the route and reloads this page.
function showNeedsSetup() {
  state.view = "needsSetup";
  // Anything cached here came from an earlier copy on this iPad.
  cache.clearCache();
  root.innerHTML = `
    <header class="app-bar"><h1>Gaskets Rock</h1></header>
    <div class="setup-state">
      <p class="setup-headline">Set up this iPad</p>
      <p>Enter your Gaskets Rock account name and choose a password for this
      iPad. Your locations download next, and then work offline.</p>
      <p>You need a connection for this step.</p>
      <button class="btn btn-primary" id="setupBtn">Set Up This iPad</button>
    </div>
  `;
  root.querySelector("#setupBtn").addEventListener("click", () => {
    startFirstSetup().catch((err) => {
      console.error(err);
      showAlert(err && err.message ? err.message : "Please try again.", { title: "Couldn't start setup" });
    });
  });
}

// An empty list because the route was never downloaded is a completely
// different situation from an empty list because the search matched nothing.
function showNeedsDownload() {
  state.view = "needsDownload";
  root.innerHTML = `
    <header class="app-bar"><h1>Gaskets Rock</h1></header>
    <div class="setup-state">
      <p class="setup-headline">No locations on this iPad yet</p>
      <p>Download your locations while you have a connection. Once they finish,
      they work offline.</p>
      <button class="btn btn-primary" id="downloadBtn">Download Locations</button>
    </div>
  `;
  root.querySelector("#downloadBtn").addEventListener("click", handleDownloadRoute);
}

function showList(locations, { savedAt = null, stale = false } = {}) {
  state.view = "list";
  pendingDetailId = null;
  state.locationList = Array.isArray(locations) ? normalizeFmJson(locations) : [];
  state.listSavedAt = savedAt !== null ? savedAt : state.listSavedAt;
  state.listIsStale = stale;
  state.currentLocation = null;
  renderLocationList(root, state.locationList, {
    onSelect: handleSelectLocation,
    onUpload: handleUpload,
    onDownloadRoute: handleDownloadRoute,
    onNewLocation: handleNewLocation,
    onUpdateApp: handleUpdateApp,
    updateAvailable: state.updateAvailable,
    pendingCount: state.pendingCount,
    cachedAt: state.listSavedAt,
    stale: state.listIsStale,
  });
}

function showDetail(rawLocation) {
  state.view = "detail";
  const location = normalizeFmJson(rawLocation);
  const draft = loadDraft(location.__ID);
  state.currentLocation = draft
    ? { ...location, CUSTOMER_EQUIPMENT: draft }
    : { ...location };
  renderDetail();
}

function renderDetail() {
  renderLocationDetail(root, state.currentLocation, {
    onBack: handleBack,
    onAddEquipment: handleAddEquipment,
    onEditEquipment: handleEditEquipment,
    onDeleteEquipment: handleDeleteEquipment,
    onSync: handleSync,
    onEditLocation: handleEditLocation,
    onDeleteLocation: handleDeleteLocation,
    onAddContact: handleAddContact,
    onOpenLink: handleOpenLink,
    contactsOpen: state.contactsOpenFor === state.currentLocation.__ID,
    hasUnsyncedChanges: hasDraft(state.currentLocation.__ID),
  });
}

// -----------------------------------------------------------------------
// Event handlers
// -----------------------------------------------------------------------
// The FileMaker file holds the location records locally (see "Initial
// Download"), so this is a local query -- it works with no connectivity
// and there is no cached copy to fall back to.
async function handleSelectLocation(id) {
  pendingDetailId = id;
  showLoading("Loading location&hellip;");
  try {
    const location = await performScript("GetLocationDetail", { __ID: id });
    if (pendingDetailId !== id) return;
    if (!location || typeof location !== "object" || !Object.keys(location).length) {
      throw new Error("FileMaker returned no data for this location.");
    }
    showDetail(location);
  } catch (err) {
    if (pendingDetailId !== id) return;
    console.error(err);
    showList(state.locationList, { stale: state.listIsStale });
    showAlert("This location couldn't be opened. Please try again.", { title: "Couldn't open location" });
  }
}

// Saving is local and always works; getting those rows to the server is a
// separate, explicit action so a tech can see when it happened and what
// the office pushed back on.
async function handleUpload() {
  const uploadBtn = () => root.querySelector("#uploadBtn");
  const btn = uploadBtn();
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Uploading\u2026";
  }
  let conflicts = [];
  try {
    const result = await performScript("UploadChanges", {}, { timeoutMs: UPLOAD_TIMEOUT_MS });
    // The credential and environment guards answer { error } -- without this
    // they read as "Nothing to upload".
    if (result && result.error) throw new Error(result.error);
    const uploaded = (result && result.uploaded) || 0;
    const failed = (result && result.failed) || 0;
    const failures = (result && result.failures) || [];
    conflicts = (result && result.conflicts) || [];

    if (!uploaded && !failed && !conflicts.length) {
      await showAlert("Everything on this iPad is already on the server.", { title: "Nothing to upload" });
    } else {
      const lines = [`${uploaded} change${uploaded === 1 ? "" : "s"} uploaded.`];
      if (failed) {
        lines.push(
          `${failed} could not be sent and will stay queued for the next upload:`,
          ...failures.map((f) => `  \u2022 ${f.label || f.__ID}: ${f.error}`)
        );
      }
      if (conflicts.length) {
        lines.push(
          "",
          `${conflicts.length} item${
            conflicts.length === 1 ? " was" : "s were"
          } also changed in the office. Next, choose which version to keep.`
        );
      }
      await showAlert(lines.join("\n"), {
        title: failed ? "Upload finished with problems" : conflicts.length ? "Also changed in the office" : "Upload complete",
      });
    }
  } catch (err) {
    console.error(err);
    await showAlert(
      "Your changes are still saved on this iPad and will upload next time." +
        (err && err.message ? "\n\n" + err.message : ""),
      { title: "Upload failed" }
    );
  }
  const sendAgain = conflicts.length ? await resolveConflicts(conflicts) : false;
  const after = uploadBtn();
  if (after) {
    after.disabled = false;
    after.textContent = "Upload";
  }
  await refreshListQuietly();
  // "Keep mine" means send it, so don't make the tech tap Upload again.
  if (sendAgain) await handleUpload();
}

// Asks about each conflict in turn. Returns true if any answer left something to
// send. "Decide later" leaves the row queued: the next upload asks again.
async function resolveConflicts(conflicts) {
  let keptMine = false;
  let postponed = 0;
  for (const conflict of conflicts) {
    const rows = conflictRows(conflict);
    // The same values on both sides: nothing to ask, just stop queueing it.
    const choice = rows.length
      ? await showConflict({
          title: conflict.label || (conflict.table === "LOCATIONS" ? "Location" : "Equipment"),
          message: `This ${
            conflict.table === "LOCATIONS" ? "location" : "equipment"
          } was changed on this iPad and in the office. Which version should be kept?`,
          rows,
        })
      : "office";
    if (!choice) {
      postponed += 1;
      continue;
    }
    try {
      await performScript("ResolveConflict", {
        table: conflict.table,
        __ID: conflict.__ID,
        choice,
        officeModified: conflict.officeModified,
        office: conflict.office,
      });
      if (choice === "mine") keptMine = true;
    } catch (err) {
      console.error(err);
      await showAlert(err && err.message ? err.message : "Please try again.", { title: "Choice not saved" });
    }
  }
  // Sending again now would only ask about the postponed ones a second time.
  if (postponed && keptMine) {
    await showAlert("Tap Upload to send the versions you kept.", { title: "Choices saved" });
  }
  return keptMine && !postponed;
}

// Looks for a newer copy of the app in the background. Offline, or if the check
// fails, nothing is shown.
async function checkForUpdate() {
  try {
    const res = await performScript("CheckForUpdate", {});
    if (!res || !res.checked) return;
    const changed = state.updateAvailable !== Boolean(res.updateAvailable);
    state.updateAvailable = Boolean(res.updateAvailable);
    // Not while the tech is typing a search: redrawing would clear it.
    const search = root.querySelector("#locationSearch");
    if (changed && state.view === "list" && !(search && search.value)) {
      showList(state.locationList, { stale: state.listIsStale });
    }
  } catch (err) {
    console.error(err);
  }
}

// The new copy replaces this file and everything in it, so nothing may be
// waiting here: not edits queued for upload, nor edits that failed to save.
async function handleUpdateApp() {
  if (state.pendingCount > 0) {
    showAlert("Upload your changes first, then update the app.", { title: "Changes not uploaded yet" });
    return;
  }
  if (hasAnyDraft()) {
    showAlert(
      "Some equipment edits on this iPad were never saved. Open that location, tap Retry Save, then upload before updating.",
      { title: "Unsaved edits" }
    );
    return;
  }
  const ok = await showConfirm(
    "This app closes and the office file opens. Sign in there and tap Download Offline App.\n\n" +
      "The new copy then asks for your password and downloads your locations. You need a connection.",
    { title: "Update the app?", okLabel: "Update" }
  );
  if (ok) openAppUpdate();
}

// After an upload the badge must drop to what is really still waiting --
// otherwise Update Locations keeps refusing. Leaves the screen alone if the tech
// has opened a location meanwhile.
async function refreshListQuietly() {
  try {
    const res = await performScript("GetLocationList", {});
    if (!res || !Array.isArray(res.locations)) return;
    state.pendingCount = res.pendingCount || 0;
    cache.saveLocationList(res.locations);
    if (state.view === "list") showList(res.locations, { savedAt: Date.now(), stale: false });
  } catch (err) {
    console.error(err);
  }
}

// The other half of syncing: replaces what is on the iPad with the office's
// current copy. Import Route refuses while edits are waiting, so nothing unsent
// can be lost; checking here first saves the tech a trip to the server.
async function handleDownloadRoute() {
  if (state.pendingCount > 0) {
    showAlert("Upload your changes first, then update your locations.", { title: "Changes not uploaded yet" });
    return;
  }
  const hadList = state.locationList.length > 0;
  showLoading("Downloading your locations&hellip;<br />This can take a minute or two. Keep the app open.");
  try {
    const result = await performScript("Download Route", {}, { timeoutMs: ROUTE_TIMEOUT_MS });
    if (!result || !result.success) throw new Error("The download didn't finish.");
    await bootFromFileMaker({ refreshReference: true });
    if (result.screensNote) console.warn(result.screensNote);
    if (result.warnings) {
      await showAlert(
        "Some of your locations may be missing. Try Update Locations again, and tell the office if this keeps happening.\n\n" +
          result.warnings,
        { title: "Locations downloaded with problems" }
      );
    } else if (state.view === "needsDownload") {
      await showAlert("The server has no active locations for your account. Ask the office to check your assigned locations.", {
        title: "No locations to show",
      });
    }
    // Last, because it reloads this page.
    if (result.screensUpdated) reloadScreens();
  } catch (err) {
    console.error(err);
    if (hadList) showList(state.locationList, { stale: state.listIsStale });
    else showNeedsDownload();
    showAlert(err && err.message ? err.message : "Please try again.", { title: "Locations not downloaded" });
  }
}

// Location edits take the same route as equipment: commit locally, always,
// and leave the network to the explicit Upload step.
async function saveLocation(payload, { isNew }) {
  try {
    const res = await performScript("SaveLocation", payload);
    if (res && res.error) throw new Error(res.error);
    const saved = (res && res.location) || null;
    if (!saved) throw new Error("FileMaker didn't return the saved location.");

    // Keep the list in step so the tech sees the new name without a reload.
    const fresh = normalizeFmJson(saved);
    const i = state.locationList.findIndex((l) => l.__ID === fresh.__ID);
    const listRow = {
      __ID: fresh.__ID,
      Location_Name: fresh.Location_Name,
      PhysicalAddress1: fresh.PhysicalAddress1,
      PhysicalState: fresh.PhysicalState,
      PhysicalZip: fresh.PhysicalZip,
      c_StatusDisplay: fresh.c_StatusDisplay || "Active",
    };
    if (i >= 0) state.locationList[i] = { ...state.locationList[i], ...listRow };
    else state.locationList = [listRow, ...state.locationList];
    cache.saveLocationList(state.locationList);
    state.pendingCount = typeof res.pendingCount === "number" ? res.pendingCount : state.pendingCount + 1;

    showDetail(fresh);
  } catch (err) {
    console.error(err);
    showAlert(err && err.message ? err.message : "Please try again.", {
      title: isNew ? "Location not created" : "Location not saved",
    });
  }
}

function handleEditLocation() {
  const current = state.currentLocation;
  openLocationModal(root, {
    location: current,
    isNew: false,
    onSave: (values) => saveLocation({ ...values, __ID: current.__ID }, { isNew: false }),
  });
}

function handleNewLocation() {
  openLocationModal(root, {
    isNew: true,
    onSave: (values) =>
      // Identity is minted here, before the row has ever reached FileMaker,
      // for the same reason equipment does it: so a retry can't duplicate it.
      saveLocation({ ...values, __ID: makeUuid(), isNew: true }, { isNew: true }),
  });
}

// Only for a location the office has never seen; DeleteNewLocation checks again.
async function handleDeleteLocation() {
  const { __ID, Location_Name, CUSTOMER_EQUIPMENT = [] } = state.currentLocation;
  const contacts = getContacts(state.currentLocation).length;
  const also = [
    CUSTOMER_EQUIPMENT.length && `${CUSTOMER_EQUIPMENT.length} equipment item${CUSTOMER_EQUIPMENT.length === 1 ? "" : "s"}`,
    contacts && `${contacts} contact${contacts === 1 ? "" : "s"}`,
  ].filter(Boolean);
  const ok = await showConfirm(
    `"${Location_Name || "This location"}" was never uploaded, so it will be gone for good` +
      (also.length ? `, along with its ${also.join(" and ")}.` : "."),
    { title: "Delete this location?", okLabel: "Delete", danger: true }
  );
  if (!ok) return;
  try {
    const res = await performScript("DeleteNewLocation", { __ID });
    if (res && res.error) throw new Error(res.error);
    clearDraft(__ID);
    state.locationList = state.locationList.filter((l) => l.__ID !== __ID);
    cache.saveLocationList(state.locationList);
    if (res && typeof res.pendingCount === "number") state.pendingCount = res.pendingCount;
    handleBack();
  } catch (err) {
    console.error(err);
    showAlert(err && err.message ? err.message : "Please try again.", { title: "Location not deleted" });
  }
}

function handleAddContact() {
  const locationID = state.currentLocation.__ID;
  openContactModal({
    onSave: async (contact) => {
      const name = [contact.nameFirst, contact.nameLast].filter(Boolean).join(" ");
      const same = getContacts(state.currentLocation).some(
        (c) => String(c.FullName || "").trim().toLowerCase() === name.toLowerCase()
      );
      if (
        same &&
        !(await showConfirm(`This location already has a contact named ${name}.`, {
          title: "Add another?",
          okLabel: "Add",
        }))
      ) {
        return;
      }
      try {
        const res = await performScript("SaveContact", { ...contact, locationID });
        if (res && res.error) throw new Error(res.error);
        if (!res || !res.location) throw new Error("FileMaker didn't return the saved contact.");
        if (typeof res.pendingCount === "number") state.pendingCount = res.pendingCount;
        if (!state.currentLocation || state.currentLocation.__ID !== locationID) return;
        state.contactsOpenFor = locationID;
        showDetail(res.location);
      } catch (err) {
        console.error(err);
        showAlert(err && err.message ? err.message : "Please try again.", { title: "Contact not saved" });
      }
    },
  });
}

// FileMaker opens the phone or mail app. A plain link would try to load inside
// the web viewer, in place of this page.
function handleOpenLink(url) {
  performScript("OpenLink", { url }).catch((err) => {
    console.error(err);
    showAlert(err && err.message ? err.message : "Please try again.", { title: "Couldn't open that" });
  });
}

function handleBack() {
  state.contactsOpenFor = null;
  pendingDetailId = null;
  showList(state.locationList, { stale: state.listIsStale });
}

function handleAddEquipment() {
  openEquipmentModal(root, {
    onSave: (newItem) => {
      // Assign identity here, not on save to FileMaker -- the row must be
      // identifiable while it is still only a local draft. isNew is what lets
      // SaveEquipmentList create it; an unmatched row without it is reported
      // as missing instead, the same rule SaveLocation applies.
      newItem.__ID = makeUuid();
      newItem.isNew = true;
      state.currentLocation.CUSTOMER_EQUIPMENT = [
        ...(state.currentLocation.CUSTOMER_EQUIPMENT || []),
        newItem,
      ];
      persistDraftAndRender();
    },
  });
}

function handleEditEquipment(index) {
  const item = state.currentLocation.CUSTOMER_EQUIPMENT[index];
  if (needsFreshDownload(item)) return;
  openEquipmentModal(root, {
    item,
    onSave: (updatedItem) => {
      // SaveEquipmentList writes and queues only rows flagged isChanged (or
      // isNew); the rest of the list is sent so it can tell what was removed.
      updatedItem.isChanged = true;
      state.currentLocation.CUSTOMER_EQUIPMENT[index] = updatedItem;
      persistDraftAndRender();
    },
  });
}

// Equipment the office had no __ID for when the route was downloaded can't be
// matched on save or upload. Build Route Export gives it one, so the next
// download clears this up.
function needsFreshDownload(item) {
  if (item.__ID) return false;
  showAlert(
    "This piece was downloaded without its office ID, so changes to it can't be saved yet. " +
      "Upload any waiting changes, then tap Update Locations and you can edit it.",
    { title: "Update your locations first" }
  );
  return true;
}

async function handleDeleteEquipment(index) {
  const item = state.currentLocation.CUSTOMER_EQUIPMENT[index];
  if (needsFreshDownload(item)) return;
  const label = item.Equipment_Location_Description || item.Label_Number || "this item";
  const ok = await showConfirm(`Remove "${label}" from the equipment list?`, {
    title: "Remove equipment?",
    okLabel: "Remove",
    danger: true,
  });
  if (!ok) return;
  state.currentLocation.CUSTOMER_EQUIPMENT.splice(index, 1);
  persistDraftAndRender();
}

// One tap: the modal's Save (or a delete) writes straight to FileMaker. The
// draft is kept first so a failed save isn't lost -- the header then offers
// Retry Save.
function persistDraftAndRender() {
  saveDraft(state.currentLocation.__ID, state.currentLocation.CUSTOMER_EQUIPMENT);
  renderDetail();
  handleSync();
}

// A second edit while a save is in flight is folded into one more save
// afterwards, rather than two scripts racing on the same rows.
let saving = false;
let saveAgain = false;

async function handleSync() {
  if (saving) {
    saveAgain = true;
    return;
  }
  const locationId = state.currentLocation.__ID;
  if (!hasDraft(locationId)) return;
  saving = true;
  const sent = state.currentLocation.CUSTOMER_EQUIPMENT;
  try {
    const result = await performScript("SaveEquipmentList", {
      __ID: locationId,
      equipment: sent,
    });
    if (result && result.error) throw new Error(result.error);
    if (result && typeof result.pendingCount === "number") {
      state.pendingCount = result.pendingCount;
    }
    // Edited again while this save ran, or moved to another location: the
    // screen holds newer data than this result. Keep it (and its draft) and
    // let the follow-up save, or the next open, settle it.
    if (saveAgain || !state.currentLocation || state.currentLocation.__ID !== locationId) return;
    const missing = (result && result.missing) || [];
    let lost = 0; // edits that had nowhere to go
    if (result && result.equipment) {
      // Saved rows are no longer new or changed, and rows FileMaker reported missing
      // aren't on this device any more -- drop them rather than carry them. The
      // answer lists the rows in the order sent. One sent without an __ID is
      // still on the device and is kept as it was: copies older than 2026-12-16
      // answer with a made-up id and call it missing.
      state.currentLocation.CUSTOMER_EQUIPMENT = result.equipment
        .map((item, i) => {
          const before = sent[i] || {};
          const { isNew, isChanged, ...saved } = item;
          if (!before.__ID && !before.isNew && !before.isChanged) return { ...saved, __ID: "" };
          if (!missing.includes(item.__ID)) return saved;
          if (before.isChanged) lost += 1;
          return null;
        })
        .filter(Boolean);
    }
    clearDraft(locationId);
    renderDetail();
    if (lost) {
      showAlert(
        `${lost} item(s) were not saved because they're no longer on this iPad -- ` +
          "most likely removed in the office. Tap Update Locations to see the current list.",
        { title: "Some items not saved" }
      );
    }
  } catch (err) {
    console.error(err);
    showAlert(
      "Your edits are kept in the app -- tap Retry Save to try again." +
        (err && err.message ? "\n\n" + err.message : ""),
      { title: "Couldn't save" }
    );
  } finally {
    saving = false;
    if (saveAgain) {
      saveAgain = false;
      handleSync();
    }
  }
}

// -----------------------------------------------------------------------
// FileMaker-callable entry points.
// FileMaker calls these directly (e.g. via "Perform JavaScript in Web
// Viewer") passing the JSON data as the parameter, either as a JSON string
// or as an already-parsed object. Everything pushed in is written through
// to the offline cache.
// -----------------------------------------------------------------------
function parsePayload(data) {
  return normalizeFmJson(typeof data === "string" ? JSON.parse(data) : data);
}

window.loadLocationList = function (data) {
  const parsed = parsePayload(data);
  cache.saveLocationList(parsed);
  showList(parsed, { savedAt: Date.now(), stale: false });
};

window.loadLocationDetail = function (data) {
  const parsed = parsePayload(data);
  pendingDetailId = parsed && parsed.__ID ? parsed.__ID : null;
  showDetail(parsed);
};

window.loadManufacturers = function (data) {
  const parsed = parsePayload(data);
  state.manufacturerList = Array.isArray(parsed) ? parsed : [];
  cache.saveManufacturers(state.manufacturerList);
  refreshManufacturerOptions();
};

window.loadProfiles = function (data) {
  const parsed = parsePayload(data);
  state.profileList = Array.isArray(parsed) ? parsed : [];
  cache.saveProfiles(state.profileList);
  refreshProfileOptions();
};

window.showAppError = function (message) {
  showAlert(message || "An error occurred.", { title: "Something went wrong" });
};

// Diagnostics for support: `grCache.info()` / `grCache.clear()` from the
// WebViewer console or a FileMaker "Perform JavaScript" step.
window.grCache = {
  info: cache.cacheInfo,
  clear: () => {
    cache.clearCache();
    location.reload();
  },
};

// -----------------------------------------------------------------------
// Boot
// -----------------------------------------------------------------------
// Render from the device cache immediately so the app is usable before
// (or entirely without) a FileMaker round-trip. FileMaker's own push then
// overwrites what's on screen with fresh data when it arrives.
// -----------------------------------------------------------------------
function hydrateFromCache() {
  const manufacturers = cache.loadManufacturers();
  if (manufacturers) state.manufacturerList = manufacturers.data;

  const profiles = cache.loadProfiles();
  if (profiles) state.profileList = profiles.data;

  const list = cache.loadLocationList();
  if (!list) return false;
  showList(list.data, { savedAt: list.savedAt, stale: true });
  return true;
}

const hydrated = hydrateFromCache();

// Parcel substitutes this at build time; the dev-only sample import below
// is dropped from a production bundle rather than shipped as a chunk the
// deployed page can never fetch.
const IS_DEV = process.env.NODE_ENV !== "production";

// Ask FileMaker for the list as soon as we can. A pull cannot race the web
// viewer's load the way a timed push can -- we only ask once we exist. The
// cached copy is what the tech looks at meanwhile.
async function bootFromFileMaker({ refreshReference = false } = {}) {
  if (!hydrated && !refreshReference) showLoading("Loading locations&hellip;");
  try {
    const res = await performScript("GetLocationList", {});
    if (res && res.error) throw new Error(res.error);
    if (res && res.needsSetup) {
      showNeedsSetup();
      return;
    }
    if (res && res.needsDownload) {
      state.locationList = [];
      showNeedsDownload();
      return;
    }
    const locations = (res && res.locations) || [];
    state.pendingCount = (res && res.pendingCount) || 0;
    state.customers = (res && res.customers) || [];
    cache.saveLocationList(locations);
    showList(locations, { savedAt: Date.now(), stale: false });
    // Pull the reference lists up front rather than on first modal open, so
    // the equipment form still works once the tech goes offline. Only now: before
    // setup or the first download there are none to read.
    if (refreshReference || !state.manufacturerList.length) requestManufacturers();
    if (refreshReference || !state.profileList.length) requestProfiles();
    checkForUpdate();
  } catch (err) {
    console.error(err);
    if (hydrated) {
      // The cached list is already on screen; leave it and say it's stale.
      state.listIsStale = true;
      showList(state.locationList, { stale: true });
      return;
    }
    showBootError(
      "Couldn't load your locations.",
      err && err.message ? err.message : "FileMaker didn't respond."
    );
  }
}

(async function boot() {
  if (!hydrated) showLoading("Starting up&hellip;");

  // window.FileMaker appears a moment after this script first runs, so this
  // waits for it rather than deciding on the spot that we are in a browser.
  const ready = await whenFileMakerReady();

  if (ready) {
    bootFromFileMaker();
    return;
  }

  if (IS_DEV) {
    if (window.grSimulateOffline && hydrated) {
      console.info("[dev] simulating offline -- serving cached data only");
      return;
    }
    // Plain browser: the same boot, answered by devMock.js.
    bootFromFileMaker();
    return;
  }

  // Deployed, but FileMaker never showed up.
  showBootError(
    "This copy of the app can't talk to FileMaker.",
    'Open the web viewer\'s setup and enable "Allow JavaScript to perform FileMaker scripts", then reopen the file.'
  );
})();
