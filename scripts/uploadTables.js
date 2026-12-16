// -----------------------------------------------------------------------
// The two tables a device sends back, and the fields it sends. Shared by
// UploadChanges (which sends them) and ResolveConflict (which writes the
// office's values over them). Regenerate both scripts if this changes.
// -----------------------------------------------------------------------

const S = require("./fmSteps");

const ADDRESS_FIELDS = [
  ...["Physical", "Bill", "Ship"].flatMap((g) =>
    ["Address1", "Address2", "City", "State", "Zip"].map((f) => g + f)
  ),
  "BillLocationName",
  "ShipLocationName",
];

const PASSES = [
  {
    label: "LOCATIONS",
    labelField: "Location_Name",
    to: "Locations",
    entity: "Locations",
    layout: { id: 5, name: "LocationsSync" },
    serverKey: "__kp_Location",
    allowDelete: false,
    text: [
      "LocationName_Brand",
      "LocationName_Identifier",
      "LocationName_Number",
      "Comments",
    ],
    // Left out when all are blank. Both files rebuild Location_Name whenever one of
    // these is written, so writing three blanks erases the name of a location that has
    // only a full name (confirmed in the sandbox, 2026-12-16).
    skipWhenAllBlank: ["LocationName_Brand", "LocationName_Identifier", "LocationName_Number"],
    number: ["VisitNext"],
    date: [],
    createOnlyNumbers: ["_kf_Customer"],
    // Not in the row itself: handed to a server script once the row is in. An office
    // address is a shared Address record plus a copy on the location, and only the
    // script keeps the two in step (generate-save-field-location.js). It answers with
    // the values the office ended up with, e.g. shipping from the customer.
    finish: {
      script: "Save Field Location",
      failed: "Saved, but the office could not finish it",
      flags: ["NoName", "NoNumber"],
      text: ADDRESS_FIELDS,
    },
  },
  {
    label: "EQUIPMENT",
    labelField: "Label_Number",
    to: "CUSTOMER_EQUIPMENT",
    entity: "CUSTOMER_EQUIPMENT", // OData addresses table occurrences; no TO is named CustomersEquipment (404, iPad 2026-10-15)
    layout: { id: 7, name: "EquipmentSync" },
    serverKey: "__kp_CustomerEquipment",
    allowDelete: true,
    parentKey: "_kf_Location",
    text: [
      "ProductType",
      "Manufacturer",
      "Refrigerator_Type",
      "Equipment_Location_Description",
      "Gasket_Profile",
      "Door",
      "DoorOption",
      "InvertedProfile",
      "NoMagnet",
      "Item_Note",
    ],
    number: [
      "Label_Number",
      "Height",
      "Width",
      "Qty",
      "gasketLinearSub_Ft",
      "Custom_Price",
      "f_backerRodNeeded",
      "f_fillerNeeded",
      "f_substitutePart",
      // _kf_Equipment is deliberately absent. Despite the _kf_ prefix it is
      // not a foreign key: it is a second auto-enter serial on this table
      // (server next value 823978, ten behind __kp_CustomerEquipment), a
      // leftover primary key that nothing reads and no relationship uses.
      // The server fills it on create. Sending it would push this device's
      // local serial into the server's field for no gain.
    ],
    date: ["Date_Gasket_Installed"],
    createOnlyNumbers: ["_kf_Location"],
    // Choices the server recalculates when the fields they depend on arrive, even in
    // the same request. Sent again once the row is in, one request per step, in order:
    //   Door               checked against the type's Product::sideOptions. On a create
    //                      the type isn't stored yet, so it fell to sideDefault.
    //   DoorOption, NoMagnet   reset or trimmed whenever Door changes.
    //   gasketLinearSub_Ft     recalculated from the sides and sizes. The typed footage
    //                      only counts for a substitute part; otherwise the server's
    //                      own figure is right.
    // Confirmed for Door, DoorOption and the footage in the sandbox, 2026-12-16.
    resend: [
      {
        fields: [["Door", "JSONString"]],
        when: (T) => `not IsEmpty ( ${T}::Door )`,
        failed: "Saved, but the door type was not",
      },
      {
        fields: [["DoorOption", "JSONString"], ["NoMagnet", "JSONString"]],
        when: (T) => `not IsEmpty ( ${T}::DoorOption ) or not IsEmpty ( ${T}::Door )`,
        failed: "Saved, but the door sides were not",
      },
      {
        fields: [["gasketLinearSub_Ft", "JSONNumber"]],
        when: (T) => `GetAsBoolean ( ${T}::f_substitutePart ) and not IsEmpty ( GetAsNumber ( ${T}::gasketLinearSub_Ft ) )`,
        failed: "Saved, but the substitute footage was not",
      },
    ],
  },
];

// One step per text field, with the cfg.skipWhenAllBlank ones inside an If.
function unlessAllBlank(cfg, read, step) {
  const guarded = cfg.skipWhenAllBlank || [];
  const rest = cfg.text.filter((f) => !guarded.includes(f)).map(step);
  if (!guarded.length) return rest;
  return [
    S.ifStep(`not IsEmpty ( ${guarded.map(read).join(" & ")} )`),
    ...guarded.map(step),
    S.endIf(),
    ...rest,
  ];
}

module.exports = { PASSES, ADDRESS_FIELDS, unlessAllBlank };
