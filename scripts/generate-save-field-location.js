// -----------------------------------------------------------------------
// Generates "Save Field Location" -- runs in the GSR data file, on the server.
// -----------------------------------------------------------------------
//   node ./scripts/generate-save-field-location
//
// UploadChanges calls it over OData right after a location's row is in, with
//   { __ID, NoName, NoNumber, Physical*, Bill*, Ship* }
// Answers { ok, location: { the same fields as the office now has them } } or
// { ok: false, error }.
//
// Does what New Location and MCP_W06 do in the office and a plain OData POST
// does not: the users who may see it, No Name / No Number, the customer's
// location count, and the Address record behind each address.
//
// An Address record can serve several locations, so a changed address never
// edits one: it links a matching record of this location, or a new one. An
// address that did not change is left alone, and a blank never replaces one.
//
// Safe to run twice. NoName and NoNumber are blank only until the first run,
// which is how the customer's count is raised once.
// -----------------------------------------------------------------------

const S = require("./fmSteps");
const write = require("./writeScripts");
const { ADDRESS_FIELDS } = require("./uploadTables");

const LOC = { id: 358, name: "MCP_Locations" };
const ADDRESS = { id: 207, name: "Address" };
const GROUPS = ["Physical", "Bill", "Ship"];

const set = (f, calc) => S.setFieldByName(`"Locations::${f}"`, calc);
const sent = (f) => `Trim ( JSONGetElement ( $p ; "${f}" ) )`;
const fail = (messageCalc) =>
  S.exitScript(`JSONSetElement ( "{}" ; [ "ok" ; False ; JSONBoolean ] ; [ "error" ; ${messageCalc} ; JSONString ] )`);
// One line per address, compared exactly: a tech's correction of capitals counts.
const key = (parts) => parts.map((v) => `Trim ( ${v} )`).join(' & "|" & ');
const part = (f) => `Trim ( JSONGetElement ( $p ; $g & "${f}" ) )`;
const field = (f) => `"Locations::" & $g & "${f}"`;
const groupSet = (f, calc) => S.setFieldByName(field(f), calc);

const groups = [
  S.comment(""),
  S.banner("LOCATION, BILLING AND SHIPPING ADDRESS, ONE AT A TIME"),
  S.setVar("$n", "0"),
  S.loop(),
  S.setVar("$n", "$n + 1"),
  S.setVar("$g", `GetValue ( "${GROUPS.join("¶")}" ; $n )`),
  S.exitLoopIf("IsEmpty ( $g )"),
  S.setVar("$a1", part("Address1")),
  S.setVar("$a2", part("Address2")),
  S.setVar("$city", part("City")),
  S.setVar("$state", `Upper ( ${part("State")} )`),
  S.setVar("$zipSent", part("Zip")),
  S.comment("43015-1234 is stored as 43015 and 1234."),
  S.setVar("$split", `Length ( $zipSent ) = 10 and Middle ( $zipSent ; 6 ; 1 ) = "-"`),
  S.setVar("$zip", `If ( $split ; Left ( $zipSent ; 5 ) ; $zipSent )`),
  S.setVar("$new", key(["$a1", "$a2", "$city", "$state", "$zip"])),
  S.setVar("$now", key(["Address1", "Address2", "City", "State", "Zip"].map((f) => `GetField ( ${field(f)} )`))),
  S.setVar("$linked", `GetField ( "Locations::Address" & $g & "_ID" )`),
  S.ifStep(`$new ≠ "||||" and ( not Exact ( $new ; $now ) or ( $first and IsEmpty ( $linked ) ) )`),
  groupSet("Address1", "$a1"),
  groupSet("Address2", "$a2"),
  groupSet("City", "$city"),
  groupSet("State", "$state"),
  groupSet("Zip", "$zip"),
  groupSet("Zip_plusFour", `If ( $split ; Right ( $zipSent ; 4 ) ; "" )`),
  S.comment("Already a record of this location, or made a moment ago for another group?"),
  S.setVar(
    "$addrId",
    `While ( [ i = 0 ; n = ValueCount ( $known ) ; o = "" ] ; i < n and IsEmpty ( o ) ; [ i = i + 1 ; v = Substitute ( GetValue ( $known ; i ) ; Char ( 31 ) ; ¶ ) ; o = If ( Exact ( ${key(
      [2, 3, 4, 5].map((n) => `GetValue ( v ; ${n} )`).concat("GetValue ( v ; 6 )")
    )} ; ${key(["$a1", "$a2", "$city", "$state", "$zipSent"])} ) ; GetValue ( v ; 1 ) ; "" ) ] ; o )`
  ),
  S.ifStep("IsEmpty ( $addrId )"),
  S.commit(),
  S.revertTransactionIf("Get ( LastError ) ≠ 0", `"the " & $g & " address was not accepted"`),
  S.goToLayout(ADDRESS.id, ADDRESS.name),
  S.newRecord(),
  S.revertTransactionIf("Get ( LastError ) ≠ 0", `"an address record could not be added"`),
  ...[
    ["Location_ID", "$key"],
    ["Address", "$a1"],
    ["Address2", "$a2"],
    ["City", "$city"],
    ["State", "$state"],
    ["PostalCode", "$zipSent"],
    ["Country", `If ( Length ( Filter ( $zip ; "0123456789" ) ) = 5 ; "USA" ; "" )`],
  ].map(([f, v]) => S.setFieldByName(`"Address::${f}"`, v)),
  S.setVar("$addrId", "Address::_ID"),
  S.commit(),
  S.revertTransactionIf("Get ( LastError ) ≠ 0 or IsEmpty ( $addrId )", `"an address record could not be saved"`),
  S.setVar(
    "$known",
    `List ( $known ; Substitute ( List ( $addrId ; $a1 & " " ; $a2 & " " ; $city & " " ; $state & " " ; $zipSent ) ; ¶ ; Char ( 31 ) ) )`
  ),
  S.goToLayout(LOC.id, LOC.name),
  S.revertTransactionIf("Locations::__ID ≠ $id", `"the location could not be reopened"`),
  S.endIf(),
  S.setFieldByName(`"Locations::Address" & $g & "_ID"`, "$addrId"),
  S.endIf(),
  S.endLoop(),
];

const steps = [
  S.comment("Description: Finishes a location sent from an iPad: who can see it, its name"),
  S.comment("choices, and its location, billing and shipping addresses."),
  S.comment("#################### #"),
  S.comment("Generated by GR_Offline/scripts/generate-save-field-location.js -- edit that."),
  S.comment("Called over OData by UploadChanges in the offline file."),
  S.comment("#################### #"),
  S.comment(""),
  S.setErrorCapture(true),
  S.allowUserAbort(false),
  S.setVar("$p", "Get ( ScriptParameter )"),
  S.setVar("$id", `JSONGetElement ( $p ; "__ID" )`),
  S.ifStep(`IsEmpty ( $id ) or Left ( $id ; 1 ) = "?"`),
  fail(`"no location was named."`),
  S.endIf(),
  S.goToLayout(LOC.id, LOC.name),
  S.ifStep(`Get ( LayoutTableName ) ≠ "Locations"`),
  fail(`"the office file has no MCP_Locations layout."`),
  S.endIf(),
  S.enterFindMode(),
  S.setFieldByName(`"Locations::__ID"`, `"==" & $id`),
  S.performFindCurrent(),
  S.ifStep("Get ( LastError ) ≠ 0 or Get ( FoundCount ) ≠ 1"),
  fail(`"the office does not have exactly one location with this ID."`),
  S.endIf(),
  S.setVar("$key", "Locations::__kp_Location"),
  S.comment("The app's own new location, seen here for the first time."),
  S.setVar(
    "$first",
    "IsEmpty ( Locations::NoName ) and IsEmpty ( Locations::NoNumber ) and Locations::zzCreatedAcct = Get ( AccountName )"
  ),
  S.setVar(
    "$known",
    `Let ( r = ExecuteSQL ( "select \\"_ID\\", \\"Address\\" || ' ', \\"Address2\\" || ' ', \\"City\\" || ' ', \\"State\\" || ' ', \\"PostalCode\\" from \\"Address\\" where \\"Location_ID\\" = ?" ; Char ( 31 ) ; Char ( 30 ) ; GetAsText ( $key ) ) ; If ( Left ( r ; 1 ) = "?" ; "" ; Substitute ( r ; [ ¶ ; " " ] ; [ Char ( 30 ) ; ¶ ] ) ) )`
  ),
  S.comment(""),
  S.setVar("$done", "0"),
  S.openTransaction(),
  S.ifStep("IsEmpty ( Locations::UserJSON )"),
  set("UserJSON", "Locations.Customers::UserJSON"),
  S.endIf(),
  ...["NoName", "NoNumber"].flatMap((f) => [
    S.ifStep(`$first or GetAsBoolean ( Locations::${f} ) ≠ GetAsBoolean ( JSONGetElement ( $p ; "${f}" ) )`),
    set(f, `GetAsBoolean ( JSONGetElement ( $p ; "${f}" ) )`),
    S.endIf(),
  ]),
  ...["BillLocationName", "ShipLocationName"].flatMap((f) => [
    S.setVar("$name", sent(f)),
    S.ifStep(`not IsEmpty ( $name ) and not Exact ( $name ; Locations::${f} )`),
    set(f, "$name"),
    S.endIf(),
  ]),
  ...groups,
  S.comment(""),
  S.commit(),
  S.revertTransactionIf("Get ( LastError ) ≠ 0", `"the location was not accepted"`),
  S.setVar("$done", "1"),
  S.commitTransaction(),
  S.setVar("$e", "Get ( LastError )"),
  S.setVar("$detail", "Get ( LastErrorDetail )"),
  S.ifStep("$done ≠ 1 or $e ≠ 0"),
  fail(`If ( IsEmpty ( $detail ) ; "it could not be saved" ; $detail ) & " (error " & $e & ")."`),
  S.endIf(),
  S.comment(""),
  S.comment("The customer's location counter, as New Location does. Outside the transaction:"),
  S.comment("a customer record open elsewhere must not cost the location."),
  S.ifStep("$first"),
  S.setFieldByName(`"Locations.Customers::LocationCount"`, "Locations.Customers::LocationCount + 1"),
  S.commit(),
  S.endIf(),
  S.setVar(
    "$location",
    `JSONSetElement ( "{}" ; ${[
      ...["NoName", "NoNumber"].map((f) => `[ "${f}" ; GetAsBoolean ( Locations::${f} ) ; JSONNumber ]`),
      ...ADDRESS_FIELDS.map((f) => `[ "${f}" ; Locations::${f} ; JSONString ]`),
    ].join(" ; ")} )`
  ),
  S.exitScript(`JSONSetElement ( "{}" ; [ "ok" ; True ; JSONBoolean ] ; [ "location" ; $location ; JSONObject ] )`),
];

write([["SaveFieldLocation.xml", S.wrap(steps, { scriptName: "Save Field Location" })]]);
