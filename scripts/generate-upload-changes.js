// -----------------------------------------------------------------------
// Generates the "UploadChanges" FileMaker script as pasteable XML.
// -----------------------------------------------------------------------
//   node ./scripts/generate-upload-changes
//
// The return trip. Sends every row flagged f_pendingSync = 1 to the server
// over OData, in two passes:
//
//   1. Locations  -- create / update
//   2. Equipment  -- create / update / delete
//
// Locations go first because equipment hangs off them. A location created
// in the field carries a negative __kp_Location (the offline file's own
// serial counts down from -1, so it can never collide with a server key).
// When the server accepts the create it assigns the real key; this script
// writes that back and repoints the location's equipment at it *before*
// the equipment pass runs, so equipment never reaches the server pointing
// at a key the server has never heard of.
//
// Requires the _ODataAuth custom function (returns the base64 of
// "account:password" for a scoped OData account).
//
// Structure note: FileMaker scripts have no `continue`. Every stage of a
// row therefore runs under `If ( IsEmpty ( $err ) and not $skip )`, and
// the loop index advances in exactly one place. An earlier draft advanced
// it in several branches and let a conflicting row fall through into the
// send step; don't reintroduce either.
// -----------------------------------------------------------------------

// The HTTP pieces are shared with UploadContacts (generate-contacts.js).

const fs = require("fs");
const path = require("path");
const S = require("./fmSteps");

const HOST = "https://gr.cranstonhost.com/fmi/odata/v4/";
const WEBVIEWER = "web";

const { PASSES, unlessAllBlank } = require("./uploadTables");
const { httpCall } = require("./odataCall");

const OK = `IsEmpty ( $err ) and not $skip`;

// Entity(n) means FileMaker's internal record id, NOT the primary key. The two
// match on Locations but not on CUSTOMER_EQUIPMENT: (379887) returned key 378667,
// another customer's equipment (sandbox, 2026-12-16). Never build an address from
// __kp_*; take it from the lookup's own @odata.id.
const recordIdFrom = (path) =>
  `Let ( [ u = JSONGetElement ( $response ; "${path}" ) ; p = Position ( u ; "(" ; Length ( u ) ; -1 ) ] ; If ( p > 0 and Right ( u ; 1 ) = ")" ; Filter ( Middle ( u ; p + 1 ; 99 ) ; "0123456789" ) ; "" ) )`;
const RECORD_ID_CALC = recordIdFrom("value[0]['@odata.id']");

function reportFailure(cfg, err) {
  const T = cfg.to;
  return [
    S.setVar("$failed", "$failed + 1"),
    S.comment("Say why -- the count alone left the tech (and us) guessing."),
    S.setVar(
      "$failures",
      `JSONSetElement ( $failures ; "[" & ValueCount ( JSONListKeys ( $failures ; "" ) ) & "]" ; JSONSetElement ( "{}" ; [ "table" ; "${cfg.label}" ; JSONString ] ; [ "__ID" ; ${T}::__ID ; JSONString ] ; [ "label" ; ${T}::${cfg.labelField} ; JSONString ] ; [ "error" ; ${err} ; JSONString ] ) ; JSONObject )`
    ),
  ];
}

// Sends the fields the server recalculates again, in cfg.resend's order, once the row is
// in. Leaves $err empty (the row did arrive) and any problem in $resendErr. $response
// then holds the latest reply, which is what the timestamp step below reads.
function resendSteps(cfg) {
  if (!cfg.resend) return [];
  const T = cfg.to;
  const any = cfg.resend.map((r) => `( ${r.when(T)} )`).join(" or ");
  return [
    S.comment(""),
    S.banner(`${cfg.label}: SEND AGAIN WHAT THE SERVER RECALCULATES`),
    S.comment("The server resets these when the fields they depend on arrive, even in the"),
    S.comment("same request. Sent by themselves, the tech's values are what stay."),
    S.ifStep(`$action = "create" and ( ${any} )`),
    S.setVar("$recordID", recordIdFrom("['@odata.id']")),
    S.ifStep(`IsEmpty ( $recordID )`),
    ...httpCall(
      "GET",
      false,
      `$base & "${cfg.entity}?$filter=__ID eq '" & ${T}::__ID & "'&$select=${cfg.serverKey}"`,
      "Saved, but not completely"
    ),
    S.ifStep(`IsEmpty ( $err ) and IsEmpty ( JSONGetElement ( $response ; "value[1]" ) )`),
    S.setVar("$recordID", RECORD_ID_CALC),
    S.endIf(),
    S.ifStep(`IsEmpty ( $err ) and IsEmpty ( $recordID )`),
    S.setVar("$err", `"Saved, but not completely: the server did not say where the record is."`),
    S.endIf(),
    S.endIf(),
    S.endIf(),
    ...cfg.resend.flatMap(({ fields, when, failed }) => [
      S.ifStep(`IsEmpty ( $err ) and ( ${when(T)} )`),
      S.setVar(
        "$body",
        `JSONSetElement ( "{}" ; ${fields
          .map(([f, type]) => `[ "${f}" ; ${type === "JSONNumber" ? `GetAsNumber ( ${T}::${f} )` : `${T}::${f}`} ; ${type} ]`)
          .join(" ; ")} )`
      ),
      ...httpCall("PATCH", true, `$base & "${cfg.entity}(" & $recordID & ")"`, failed),
      S.endIf(),
    ]),
    S.setVar("$resendErr", "$err"),
    S.setVar("$err", `""`),
  ];
}

// Hands a location's addresses and name choices to the server script, then copies back
// what the office ended up with. Like the resend: a failure leaves the row queued as an
// update, with the reason in $resendErr.
function finishSteps(cfg) {
  if (!cfg.finish) return [];
  const T = cfg.to;
  const { script, failed, flags, text } = cfg.finish;
  return [
    S.comment(""),
    S.banner(`${cfg.label}: LET THE OFFICE FINISH IT`),
    S.setVar(
      "$body",
      `JSONSetElement ( "{}" ; "scriptParameterValue" ; JSONSetElement ( $extra ; "__ID" ; ${T}::__ID ; JSONString ) ; JSONString )`
    ),
    ...httpCall("POST", true, `$base & "Script.${script}"`, failed),
    S.ifStep(`IsEmpty ( $err )`),
    S.setVar("$done", `JSONGetElement ( $response ; "scriptResult.resultParameter" )`),
    S.ifStep(`JSONGetElement ( $done ; "ok" ) ≠ 1`),
    S.setVar(
      "$err",
      `"${failed}: " & Let ( m = JSONGetElement ( $done ; "error" ) ; If ( IsEmpty ( m ) or Left ( m ; 1 ) = "?" ; "no answer." ; m ) )`
    ),
    S.elseStep(),
    ...[...flags, ...text].map((f) =>
      S.setFieldByName(`"${T}::${f}"`, `JSONGetElement ( $done ; "location.${f}" )`)
    ),
    S.endIf(),
    S.endIf(),
    S.setVar("$resendErr", "$err"),
    S.setVar("$err", `""`),
  ];
}

function pass(cfg) {
  const later = Boolean(cfg.resend || cfg.finish); // more to send once the row is in
  const T = cfg.to;
  const steps = [
    S.comment(""),
    S.banner(`${cfg.label} PASS`),
    S.setVar(
      "$pending",
      `ExecuteSQL ( "select \\"__ID\\" from \\"${T}\\" where \\"f_pendingSync\\" = 1" ; "" ; "" )`
    ),
    S.setVar("$i", "0"),
    S.loop(),
    S.setVar("$i", "$i + 1"),
    S.setVar("$rowID", `GetValue ( $pending ; $i )`),
    S.exitLoopIf(`IsEmpty ( $rowID )`),
    S.setVar("$skip", "False"),
    S.setVar("$err", `""`),
    S.setVar("$isConflict", "False"),
    S.setVar("$recordID", `""`),
    ...(later ? [S.setVar("$resendErr", `""`)] : []),
    S.setVar("$serverModified", `""`),
    S.comment(""),
    S.comment("Layout is set every iteration: a location create switches to"),
    S.comment("EquipmentSync to repoint children, and the next row must not inherit that."),
    S.goToLayout(cfg.layout.id, cfg.layout.name),
    S.findBy(T, "__ID", "$rowID"),
    S.ifStep(`Get ( LastError ) ≠ 0`),
    S.comment("Row vanished between the query and the find -- nothing to send."),
    S.setVar("$skip", "True"),
    S.endIf(),
    S.ifStep(OK),
    S.setVar("$action", `${T}::z_syncAction`),
    S.endIf(),
  ];

  if (cfg.parentKey) {
    steps.push(
      S.comment(""),
      S.comment("Equipment under a location that hasn't reached the server yet still"),
      S.comment("points at a negative local key. Sending it would orphan it on the server."),
      S.ifStep(`${OK} and $action ≠ "delete" and GetAsNumber ( ${T}::${cfg.parentKey} ) < 0`),
      S.setVar("$err", `"Its location hasn't been uploaded yet -- it will go on the next upload."`),
      S.endIf()
    );
  }

  steps.push(
    S.comment(""),
    S.banner(`${cfg.label}: FIND THE SERVER'S RECORD`),
    S.comment("The device knows a row by __ID; OData addresses it by FileMaker's internal"),
    S.comment("record id, which is not __kp_*: using the key updates another record."),
    S.comment("The same GET returns zzModifiedTimestamp for the conflict check."),
    S.ifStep(`${OK} and $action ≠ "create"`),
    ...httpCall(
      "GET",
      false,
      `$base & "${cfg.entity}?$filter=__ID eq '" & ${T}::__ID & "'&$select=${cfg.serverKey},zzModifiedTimestamp"`,
      "Lookup failed"
    ),
    S.ifStep(`IsEmpty ( $err )`),
    S.setVar("$recordID", RECORD_ID_CALC),
    S.setVar(
      "$serverModified",
      S.isoTimestamp(`JSONGetElement ( $response ; "value[0]zzModifiedTimestamp" )`)
    ),
    S.ifStep(`not IsEmpty ( JSONGetElement ( $response ; "value[1]" ) )`),
    S.comment("Guessing could change or delete the wrong one."),
    S.setVar("$err", `"More than one office record has this ID. Nothing was sent -- tell the office."`),
    S.elseStep(),
    S.ifStep(`not IsEmpty ( JSONGetElement ( $response ; "value[0]" ) )`),
    S.ifStep(`IsEmpty ( $recordID )`),
    S.setVar("$err", `"The server did not say where this record is. Nothing was sent."`),
    S.endIf(),
    S.elseStep(),
    ...(cfg.allowDelete
      ? [
          S.ifStep(`$action = "delete"`),
          S.comment("Already gone on the server. The local tombstone can go too."),
          S.elseStep(),
          S.setVar("$err", `"This record no longer exists on the server."`),
          S.endIf(),
        ]
      : [S.setVar("$err", `"This record no longer exists on the server."`)]),
    S.endIf(),
    S.endIf(),
    S.endIf(),
    S.endIf(),
    S.comment(""),
    S.banner(`${cfg.label}: BUILD THE BODY`),
    S.ifStep(`${OK} and $action ≠ "delete"`),
    S.setVar("$body", `JSONSetElement ( "{}" ; [ "__ID" ; ${T}::__ID ; JSONString ] )`),
    S.ifStep(`$action = "create"`),
    ...cfg.createOnlyNumbers.map((f) =>
      S.setVar("$body", `JSONSetElement ( $body ; [ "${f}" ; ${T}::${f} ; JSONNumber ] )`)
    ),
    S.endIf(),
    S.comment("Text is sent even when empty, so clearing a note propagates."),
    ...unlessAllBlank(
      cfg,
      (f) => `${T}::${f}`,
      (f) => S.setVar("$body", `JSONSetElement ( $body ; [ "${f}" ; ${T}::${f} ; JSONString ] )`)
    ),
    S.comment("Empty numbers are omitted: 0 would be a wrong measurement, not a blank one."),
    S.comment("GetAsNumber: a number field can hold typed text (\"23 1/2\"), which the"),
    S.comment("server rejects as 400 Incompatible types."),
    ...cfg.number.flatMap((f) => [
      S.ifStep(`not IsEmpty ( GetAsNumber ( ${T}::${f} ) )`),
      S.setVar("$body", `JSONSetElement ( $body ; [ "${f}" ; GetAsNumber ( ${T}::${f} ) ; JSONNumber ] )`),
      S.endIf(),
    ]),
    S.comment("Only a real date: a date field holding anything else formatted as"),
    S.comment("\"?-0-0\" and the server refused the whole row (400, iPad 2026-10-15)."),
    ...cfg.date.flatMap((f) => [
      S.ifStep(`not IsEmpty ( ${T}::${f} ) and IsValid ( ${T}::${f} ) and GetAsNumber ( Year ( ${T}::${f} ) ) > 0`),
      S.setVar(
        "$body",
        `JSONSetElement ( $body ; [ "${f}" ; ChangeDate_FM_to_JSON ( ${T}::${f} ) ; JSONString ] )`
      ),
      S.endIf(),
    ]),
    ...(cfg.finish
      ? [
          S.setVar(
            "$extra",
            `JSONSetElement ( "{}" ; ${[
              ...cfg.finish.flags.map((f) => `[ "${f}" ; GetAsBoolean ( ${T}::${f} ) ; JSONNumber ]`),
              ...cfg.finish.text.map((f) => `[ "${f}" ; ${T}::${f} ; JSONString ]`),
            ].join(" ; ")} )`
          ),
        ]
      : []),
    S.endIf(),
    S.comment(""),
    S.banner(`${cfg.label}: CONFLICT CHECK`),
    S.comment("z_serverModTimestamp is the server's timestamp as of download. If it has"),
    S.comment("moved, the office edited this row too. Send nothing; fetch the office's"),
    S.comment("values so the tech can compare the two and choose (ResolveConflict)."),
    S.ifStep(
      `${OK} and $action = "update" and not IsEmpty ( $serverModified ) and not IsEmpty ( ${T}::z_serverModTimestamp ) and GetAsNumber ( $serverModified ) ≠ GetAsNumber ( ${T}::z_serverModTimestamp )`
    ),
    ...httpCall(
      "GET",
      false,
      `$base & "${cfg.entity}?$filter=__ID eq '" & ${T}::__ID & "'&$select=${["__ID", "zzModifiedTimestamp", ...cfg.text, ...cfg.number, ...cfg.date, ...(cfg.finish ? [...cfg.finish.flags, ...cfg.finish.text] : [])].join(",")}"`,
      "Could not read the office's version"
    ),
    S.ifStep(`IsEmpty ( $err )`),
    S.setVar("$isConflict", "True"),
    S.setVar("$err", `"Changed in the office since this device downloaded it. Not uploaded."`),
    S.setVar(
      "$conflicts",
      `JSONSetElement ( $conflicts ; "[" & ValueCount ( JSONListKeys ( $conflicts ; "" ) ) & "]" ; JSONSetElement ( "{}" ; [ "table" ; "${cfg.label}" ; JSONString ] ; [ "__ID" ; ${T}::__ID ; JSONString ] ; [ "label" ; ${T}::${cfg.labelField} ; JSONString ] ; [ "officeModified" ; JSONGetElement ( $response ; "value[0]zzModifiedTimestamp" ) ; JSONString ] ; [ "device" ; ${
        cfg.finish ? `Left ( $body ; Length ( $body ) - 1 ) & "," & Middle ( $extra ; 2 ; Length ( $extra ) )` : "$body"
      } ; JSONObject ] ; [ "office" ; JSONGetElement ( $response ; "value[0]" ) ; JSONObject ] ) ; JSONObject )`
    ),
    S.endIf(),
    S.endIf(),
    S.comment(""),
    S.banner(`${cfg.label}: SEND`),
    S.ifStep(`${OK} and $action = "create"`),
    ...httpCall("POST", true, `$base & "${cfg.entity}"`, "Create failed"),
    S.endIf(),
    S.ifStep(`${OK} and $action = "update"`),
    ...httpCall("PATCH", true, `$base & "${cfg.entity}(" & $recordID & ")"`, "Update failed"),
    S.endIf()
  );

  if (cfg.allowDelete) {
    steps.push(
      S.ifStep(`${OK} and $action = "delete" and not IsEmpty ( $recordID )`),
      ...httpCall("DELETE", false, `$base & "${cfg.entity}(" & $recordID & ")"`, "Delete failed"),
      S.endIf()
    );
  }

  steps.push(
    S.comment(""),
    S.banner(`${cfg.label}: RECORD THE OUTCOME`),
    S.ifStep(`not $skip`),
    S.ifStep(`IsEmpty ( $err )`)
  );

  if (cfg.allowDelete) {
    steps.push(
      S.ifStep(`$action = "delete"`),
      S.comment("The server has it (or never did). Remove the local tombstone."),
      S.deleteRecord(),
      S.elseStep()
    );
  }

  steps.push(
    S.ifStep(`$action = "create"`),
    S.setVar("$newKey", `JSONGetElement ( $response ; "${cfg.serverKey}" )`),
    S.ifStep(`not IsEmpty ( $newKey ) and $newKey ≠ "?"`),
    S.setVar("$oldKey", `${T}::${cfg.serverKey}`),
    S.setFieldByName(`"${T}::${cfg.serverKey}"`, "$newKey"),
    S.endIf(),
    S.endIf(),
    ...resendSteps(cfg),
    ...finishSteps(cfg),
    S.comment("Remember the server's timestamp for this upload. Without it the next edit"),
    S.comment("to this row would look like a conflict with our own change. If the reply"),
    S.comment("doesn't carry it, read it back; blank (no check) if even that fails."),
    S.setVar("$newStamp", S.isoTimestamp(`JSONGetElement ( $response ; "zzModifiedTimestamp" )`)),
    S.ifStep(`IsEmpty ( $newStamp )`),
    ...httpCall(
      "GET",
      false,
      `$base & "${cfg.entity}?$filter=__ID eq '" & ${T}::__ID & "'&$select=zzModifiedTimestamp"`,
      "Read back failed"
    ),
    S.ifStep(`IsEmpty ( $err )`),
    S.setVar("$newStamp", S.isoTimestamp(`JSONGetElement ( $response ; "value[0]zzModifiedTimestamp" )`)),
    S.endIf(),
    S.endIf(),
    S.setFieldByName(`"${T}::z_serverModTimestamp"`, "$newStamp"),
    ...(later
      ? [
          S.comment("If only the later part failed the row is on the server: stay queued as an"),
          S.comment("update, so a retry can never create it twice."),
          S.setFieldByName(`"${T}::f_pendingSync"`, `If ( IsEmpty ( $resendErr ) ; 0 ; 1 )`),
          S.setFieldByName(`"${T}::z_syncAction"`, `If ( IsEmpty ( $resendErr ) ; "" ; "update" )`),
          S.setFieldByName(`"${T}::z_syncError"`, "$resendErr"),
        ]
      : [
          S.setFieldByName(`"${T}::f_pendingSync"`, "0"),
          S.setFieldByName(`"${T}::z_syncAction"`, `""`),
          S.setFieldByName(`"${T}::z_syncError"`, `""`),
        ]),
    S.commit()
  );

  if (cfg.label === "LOCATIONS") {
    steps.push(
      S.comment(""),
      S.comment("A location created in the field had a negative local key. Its equipment"),
      S.comment("still points at that key -- repoint it at the real one now, before the"),
      S.comment("equipment pass sends any of it."),
      S.ifStep(`$action = "create" and not IsEmpty ( $newKey ) and $newKey ≠ "?" and GetAsNumber ( $oldKey ) < 0`),
      S.setVar(
        "$kids",
        `ExecuteSQL ( "select \\"__ID\\" from \\"CUSTOMER_EQUIPMENT\\" where \\"_kf_Location\\" = ?" ; "" ; "" ; $oldKey )`
      ),
      S.goToLayout(7, "EquipmentSync"),
      S.setVar("$k", "0"),
      S.loop(),
      S.setVar("$k", "$k + 1"),
      S.setVar("$kidID", `GetValue ( $kids ; $k )`),
      S.exitLoopIf(`IsEmpty ( $kidID )`),
      S.findBy("CUSTOMER_EQUIPMENT", "__ID", "$kidID"),
      S.ifStep(`Get ( LastError ) = 0`),
      S.setFieldByName(`"CUSTOMER_EQUIPMENT::_kf_Location"`, "$newKey"),
      S.commit(),
      S.endIf(),
      S.endLoop(),
      S.endIf()
    );
  }

  if (cfg.allowDelete) steps.push(S.endIf()); // closes the delete / else
  steps.push(
    ...(later
      ? [
          S.ifStep(`IsEmpty ( $resendErr )`),
          S.setVar("$uploaded", "$uploaded + 1"),
          S.elseStep(),
          ...reportFailure(cfg, "$resendErr"),
          S.endIf(),
        ]
      : [S.setVar("$uploaded", "$uploaded + 1")]),
    S.elseStep(),
    S.setFieldByName(`"${T}::z_syncError"`, "$err"),
    S.commit(),
    S.ifStep(`not $isConflict`),
    ...reportFailure(cfg, "$err"),
    S.endIf(),
    S.endIf(),
    S.endIf(),
    S.endLoop()
  );
  return steps;
}

function build() {
  const steps = [
    S.comment("Description: Uploads pending location and equipment edits to the server."),
    S.comment("#################### #"),
    S.comment("Generated by scripts/generate-upload-changes.js -- edit that, not this."),
    S.comment("#################### #"),
    S.comment(""),
    S.banner("PARAMS"),
    S.setVar("$callbackName", `JSONGetElement ( Get ( ScriptParameter ) ; "callbackName" )`),
    S.setVar("$promiseID", `JSONGetElement ( Get ( ScriptParameter ) ; "promiseID" )`),
    S.setVar("$webviewer", `"${WEBVIEWER}"`),
    S.comment(""),
    S.banner("INITIALIZE"),
    S.setErrorCapture(true),
    S.comment("Work in a card so the Home layout and its web viewer never unload."),
    S.workWindow(PASSES[0].layout),
    S.allowUserAbort(false),
    S.setVar("$uploaded", "0"),
    S.setVar("$failed", "0"),
    S.setVar("$conflicts", `"[]"`),
    S.setVar("$failures", `"[]"`),
    S.setVar("$database", `Case ( inSandbox ; "GSR_Gaskets Rock_Sandbox" ; "GSR_Gaskets Rock" )`),
    S.setVar("$base", `${JSON.stringify(HOST)} & $database & "/"`),
    S.comment(""),
    S.banner("CREDENTIALS GUARD"),
    S.comment("Held as record data in the Credential table so it stays out of DDR"),
    S.comment("exports. A copy distributed without it should say so, not 401."),
    S.ifStep(`IsEmpty ( _ODataAuth ( ) )`),
    S.setVar(
      "$result",
      `JSONSetElement ( "{}" ; [ "error" ; "This copy has no server credentials. Nothing was uploaded -- ask the office for a configured copy." ; JSONString ] )`
    ),
    ...S.callBack(),
    S.exitScript("$result"),
    S.endIf(),
    S.comment(""),
    S.banner("ENVIRONMENT GUARD"),
    S.comment("inSandbox reflects the filename now; the data came down under the filename"),
    S.comment("then. Rename or duplicate a file holding pending edits and they would post"),
    S.comment("to the other database. Refuse rather than guess."),
    S.setVar("$downloadedFrom", `ExecuteSQL ( "select \\"DatabaseUUID\\" from \\"Sync_Settings\\"" ; "" ; "" )`),
    S.ifStep(`not IsEmpty ( $downloadedFrom ) and $downloadedFrom ≠ $database`),
    S.setVar(
      "$result",
      `JSONSetElement ( "{}" ; [ "error" ; "This device downloaded from " & $downloadedFrom & " but is now pointed at " & $database & ". Nothing was uploaded." ; JSONString ] )`
    ),
    ...S.callBack(),
    S.exitScript("$result"),
    S.endIf(),
    ...pass(PASSES[0]),
    ...pass(PASSES[1]),
    S.comment(""),
    S.banner("CONTACTS PASS"),
    S.comment("After the locations, so a new location's contacts can follow it at once."),
    S.performScriptWithParam("UploadContacts", `JSONSetElement ( "{}" ; "base" ; $base ; JSONString )`),
    S.setVar("$contacts", "Get ( ScriptResult )"),
    S.setVar("$uploaded", `$uploaded + GetAsNumber ( JSONGetElement ( $contacts ; "uploaded" ) )`),
    S.setVar("$failed", `$failed + GetAsNumber ( JSONGetElement ( $contacts ; "failed" ) )`),
    S.setVar(
      "$failures",
      `Let ( [ a = $failures ; b = JSONGetElement ( $contacts ; "failures" ) ] ; Case ( IsEmpty ( b ) or Left ( b ; 1 ) ≠ "[" or b = "[]" ; a ; a = "[]" ; b ; Left ( a ; Length ( a ) - 1 ) & "," & Middle ( b ; 2 ; Length ( b ) ) ) )`
    ),
    S.comment(""),
    S.banner("REPORT BACK"),
    S.setVar(
      "$result",
      `JSONSetElement ( "{}" ; [ "uploaded" ; $uploaded ; JSONNumber ] ; [ "failed" ; $failed ; JSONNumber ] ; [ "conflicts" ; $conflicts ; JSONArray ] ; [ "failures" ; $failures ; JSONArray ] )`
    ),
    ...S.callBack(),
    S.exitScript("$result"),
  ];
  return S.wrap(steps, { scriptName: "UploadChanges" });
}

const xml = build();
const outPath = path.join(__dirname, "..", "fmscripts", "UploadChanges.xml");
fs.writeFileSync(outPath, xml);
console.log(`\x1b[32mWrote ${path.relative(process.cwd(), outPath)}\x1b[0m`);

if (process.platform === "darwin") {
  const { spawn, exec } = require("child_process");
  const proc = spawn("pbcopy");
  proc.stdin.write(xml);
  proc.stdin.end();
  proc.on("close", () => {
    exec("osascript -e 'set the clipboard to (do shell script \"pbpaste\" as «class XMSC»)'", (error) => {
      if (error) return console.error(error);
      console.log("\x1b[32mCopied as a whole FileMaker script -- paste into the offline file's scripts list (rename the old one first).\x1b[0m");
    });
  });
}
