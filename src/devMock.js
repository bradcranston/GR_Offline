// -----------------------------------------------------------------------
// Local browser dev fallback. When this app is opened outside of the
// FileMaker WebViewer (e.g. `npm start` in a normal browser), there is no
// window.FileMaker object to talk to. This module simulates FileMaker
// script responses using the sample JSON files so the UI can still be
// built and tested standalone.
// -----------------------------------------------------------------------
import detailData from "../detailLocationData.json";
import manufacturersData from "../manufacturers.json";
import profilesData from "../profiles.json";

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Simulates FileMaker's "Load Manufacturers" script pushing data back via
// the window.loadManufacturers callback (see index.js).
export async function mockLoadManufacturers() {
  await delay(200);
  if (window.grSimulateOffline) return;
  window.loadManufacturers && window.loadManufacturers(manufacturersData);
}

// Simulates FileMaker's "Load Gasket Profiles" script pushing data back via
// the window.loadProfiles callback (see index.js).
export async function mockLoadProfiles() {
  await delay(200);
  if (window.grSimulateOffline) return;
  window.loadProfiles && window.loadProfiles(profilesData);
}

// Dev aid: open http://localhost:1234/?state=setup or ?state=noroute to see
// what a tech sees on the first open, or after setup with no route yet.
// &fail makes the route download fail. &update offers a new app version,
// &conflict makes the first upload hit two office edits.
const params = new URLSearchParams(window.location.search);
let firstOpenState = params.get("state");
let pendingCount = 2;
// The last location saved, so a contact added to it shows up on it.
let mockLocation = null;

const resolved = new Set();
const mockConflicts = [
  {
    table: "LOCATIONS",
    __ID: "MOCKLOCATION000000001",
    label: "Smashburger - Denver - 1012",
    officeModified: "2026-12-16T09:15:00Z",
    device: { __ID: "MOCKLOCATION000000001", PhysicalAddress1: "12 Main St", PhysicalCity: "Denver", Comments: "Use back door" },
    office: {
      "@editLink": "ignored",
      __ID: "MOCKLOCATION000000001",
      zzModifiedTimestamp: "2026-12-16T09:15:00Z",
      PhysicalAddress1: "12 Main Street",
      PhysicalCity: "Denver",
      Comments: "",
      VisitNext: null,
    },
  },
  {
    table: "EQUIPMENT",
    __ID: "MOCKEQUIPMENT00000001",
    label: "14",
    officeModified: "2026-12-16T09:20:00Z",
    device: { __ID: "MOCKEQUIPMENT00000001", Height: 23.5, Width: 60, Item_Note: "Torn <corner>" },
    office: { __ID: "MOCKEQUIPMENT00000001", Height: "23.50", Width: 61, Item_Note: "Torn" },
  },
];

// Stands in for First Setup's dialogs, which end by reloading the page.
export async function mockFirstSetup() {
  await delay(400);
  console.info("[dev mock] First Setup");
  window.location.search = "";
}

export async function mockPerformScript(scriptName, parameter) {
  await delay(200);

  // Dev aid: set window.grSimulateOffline = true in the console to make
  // every "FileMaker" call fail, so the offline/cached paths can be
  // exercised in a plain browser.
  if (window.grSimulateOffline) {
    throw new Error(`[dev mock] simulated offline: ${scriptName}`);
  }

  switch (scriptName) {
    case "GetLocationDetail": {
      // The dev mock only has one sample location's full detail, so it
      // returns that record regardless of which __ID was requested.
      const detail = { ...detailData, __ID: parameter.__ID || detailData.__ID };
      // ?blankids: every piece but the first as downloaded without an __ID.
      // The sample file itself has no equipment ids, so number them here.
      detail.CUSTOMER_EQUIPMENT = detail.CUSTOMER_EQUIPMENT.map((e, i) => ({
        ...e,
        __ID: i && params.has("blankids") ? "" : e.__ID || `MOCKPIECE${String(i).padStart(12, "0")}`,
      }));
      return detail;
    }
    case "SaveEquipmentList": {
      console.info("[dev mock] SaveEquipmentList", parameter);
      const equipment = [...(parameter.equipment || [])];
      // ?oldsave answers as copies before 2026-12-16 did: rows without an __ID
      // come back with a made-up one, listed as missing.
      const missing = [];
      if (params.has("oldsave")) {
        equipment.forEach((item, i) => {
          if (item.__ID) return;
          equipment[i] = { ...item, __ID: `MADEUP${i}` };
          missing.push(`MADEUP${i}`);
        });
      }
      return {
        success: true,
        saved: equipment.length,
        created: equipment.filter((item) => item.isNew).length,
        deleted: 0,
        pendingCount: 2 + equipment.length,
        missing,
        equipment,
      };
    }
    case "Download Route": {
      await delay(1200);
      if (params.has("fail")) {
        throw new Error("Could not reach the server (error 1631). Check the connection and try again.");
      }
      firstOpenState = null;
      return { success: true, warnings: "", tables: { LOCATIONS: { expected: 1, imported: 1 } } };
    }
    case "GetLocationList": {
      if (firstOpenState === "setup") return { needsSetup: true };
      if (firstOpenState === "noroute") return { locations: [], locationCount: 0, needsDownload: true };
      const listData = await import("../listLocationData.json");
      return {
        locations: listData.default || listData,
        locationCount: (listData.default || listData).length,
        pendingCount,
        needsDownload: false,
        customers: [
          { __kp_Customer: 2889, Customer_Name: "Smashburger" },
          { __kp_Customer: 3104, Customer_Name: "Bob Evans" },
        ],
      };
    }
    case "SaveLocation": {
      console.info("[dev mock] SaveLocation", parameter);
      const before = parameter.isNew
        ? { __kp_Location: "-1", CUSTOMER_EQUIPMENT: [], CONj__ContactsJoin: [] }
        : { ...detailData, ...mockLocation };
      mockLocation = { ...before, ...parameter };
      const { LocationName_Brand: b, LocationName_Identifier: i, LocationName_Number: n } = parameter;
      mockLocation.Location_Name = b + (i ? ` - ${i}` : "") + (n ? ` #${n}` : "");
      return { success: true, created: Boolean(parameter.isNew), pendingCount: ++pendingCount, location: mockLocation };
    }
    case "SaveContact": {
      console.info("[dev mock] SaveContact", JSON.stringify(parameter));
      const before = mockLocation || detailData;
      mockLocation = {
        ...before,
        __ID: parameter.locationID,
        CONj__ContactsJoin: [
          ...before.CONj__ContactsJoin,
          {
            Contacts: [
              { FullName: `${parameter.nameFirst} ${parameter.nameLast}`.trim(), ContactMethod: parameter.methods },
            ],
          },
        ],
      };
      return { success: true, pendingCount: ++pendingCount, location: mockLocation };
    }
    case "DeleteNewLocation": {
      console.info("[dev mock] DeleteNewLocation", parameter);
      return { success: true, pendingCount: --pendingCount };
    }
    case "OpenLink": {
      console.info("[dev mock] OpenLink", parameter.url);
      return { success: true };
    }
    case "CheckForUpdate": {
      const updateAvailable = params.has("update");
      return { checked: true, installed: 1, latest: updateAvailable ? 2 : 1, updateAvailable };
    }
    case "ResolveConflict": {
      console.info("[dev mock] ResolveConflict", JSON.stringify(parameter));
      if (parameter.choice === "office") pendingCount -= 1;
      resolved.add(parameter.__ID);
      return { success: true };
    }
    case "UploadChanges": {
      console.info("[dev mock] UploadChanges");
      const conflicts = params.has("conflict") ? mockConflicts.filter((c) => !resolved.has(c.__ID)) : [];
      if (conflicts.length) return { uploaded: 0, failed: 0, conflicts, failures: [] };
      pendingCount = 0;
      return { uploaded: 2, failed: 0, conflicts: [] };
    }
    case "DeleteEquipmentItem": {
      console.info("[dev mock] DeleteEquipmentItem", parameter);
      return { success: true };
    }
    default: {
      console.warn(`[dev mock] No mock handler for script "${scriptName}"`);
      return { success: true };
    }
  }
}
