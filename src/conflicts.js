// Turns an upload conflict into the rows a tech compares: only the fields where
// this iPad and the office differ, with the labels used on the forms.

const LABELS = {
  LocationName_Brand: "Brand name",
  LocationName_Identifier: "Location name",
  LocationName_Number: "Location number",
  NoName: "No name",
  NoNumber: "No number",
  PhysicalAddress1: "Address",
  PhysicalAddress2: "Address 2",
  PhysicalCity: "City",
  PhysicalState: "State",
  PhysicalZip: "ZIP",
  BillLocationName: "Bill to",
  BillAddress1: "Billing address",
  BillAddress2: "Billing address 2",
  BillCity: "Billing city",
  BillState: "Billing state",
  BillZip: "Billing ZIP",
  ShipLocationName: "Ship to",
  ShipAddress1: "Shipping address",
  ShipAddress2: "Shipping address 2",
  ShipCity: "Shipping city",
  ShipState: "Shipping state",
  ShipZip: "Shipping ZIP",
  VisitNext: "Next visit",
  ProductType: "Product type",
  Refrigerator_Type: "Refrigerator type",
  Equipment_Location_Description: "Equipment location",
  Gasket_Profile: "Profile",
  DoorOption: "Door option",
  InvertedProfile: "Inverted profile",
  NoMagnet: "No magnet",
  Item_Note: "Note",
  Label_Number: "Label number",
  gasketLinearSub_Ft: "Linear feet",
  Custom_Price: "Custom price",
  f_backerRodNeeded: "Backer rod needed",
  f_fillerNeeded: "Filler needed",
  f_substitutePart: "Special order",
  Date_Gasket_Installed: "Date installed",
};

// Not fields a tech edits or would recognise.
const HIDDEN = new Set(["__ID", "zzModifiedTimestamp"]);

// FileMaker may store line breaks as CR, and 23.50 and 23.5 are the same size.
function normal(v) {
  if (v === null || v === undefined || v === "?") return "";
  return String(v).replace(/\r\n?/g, "\n").trim();
}

// Yes/no fields, stored as 1 and 0.
const isFlag = (field) => field.startsWith("f_") || field === "NoName" || field === "NoNumber";

const isOn = (v) => Number(normal(v)) > 0;

// A flag reads as Yes/No to a tech, not 1/0.
const shown = (field, v) => (isFlag(field) ? (isOn(v) ? "Yes" : "No") : normal(v));

// Numbers only for number fields: "01234" and "1234" are different zips.
function same(field, a, b) {
  // Yes/no flags: the iPad sends 0 where the office has blank. Both mean no.
  if (isFlag(field)) return isOn(a) === isOn(b);
  if (normal(a) === normal(b)) return true;
  const numeric = typeof a === "number" || typeof b === "number";
  return numeric && normal(a) !== "" && normal(b) !== "" && Number(a) === Number(b);
}

export function conflictRows({ device = {}, office = {} }) {
  // The office object lists every field the iPad sends; OData adds "@..." keys.
  return Object.keys(office)
    .filter((f) => !HIDDEN.has(f) && !f.startsWith("@"))
    .filter((f) => !same(f, device[f], office[f]))
    .map((f) => ({ label: LABELS[f] || f, mine: shown(f, device[f]), office: shown(f, office[f]) }));
}
