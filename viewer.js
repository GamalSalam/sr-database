/* SR Database — encrypted read-only well snapshot viewer.
 * Runs 100% in the browser: downloads snapshot.enc, derives the key from the
 * shared passphrase (PBKDF2-SHA256), decrypts (AES-256-GCM) and gunzips the
 * JSON payload locally. Nothing is ever sent anywhere.
 */
(function () {
  'use strict';

  // ------------------------------------------------------------------ config
  const SNAPSHOT_URL = 'snapshot.enc';
  const META_URL = 'meta.json';
  const PW_SESSION_KEY = 'sr_snapshot_pw';
  const DAILY_PAGE = 40;
  const LIST_LIMIT = 400;

  const DAILY_TYPES = [
    { key: 'su', label: 'SU Activities', short: 'SU', cls: 't-su' },
    { key: 'ts', label: 'Troubleshooting', short: 'TS', cls: 't-ts' },
    { key: 'rig', label: 'Rig Activities', short: 'Rig', cls: 't-rig' },
    { key: 'ws', label: 'Workshop', short: 'WS', cls: 't-ws' },
    { key: 'waiting', label: 'Waiting Run', short: 'Waiting', cls: 't-waiting' },
  ];
  const DAILY_META = Object.fromEntries(DAILY_TYPES.map((t) => [t.key, t]));

  // ------------------------------------------------------------------ element refs
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  const lockView = $('#lockView');
  const unlockForm = $('#unlockForm');
  const passInput = $('#passInput');
  const togglePwBtn = $('#togglePw');
  const rememberChk = $('#rememberChk');
  const unlockBtn = $('#unlockBtn');
  const lockMsg = $('#lockMsg');
  const lockMeta = $('#lockMeta');
  const appView = $('#appView');
  const topMeta = $('#topMeta');
  const lockBtn = $('#lockBtn');
  const wellSearch = $('#wellSearch');
  const wellCount = $('#wellCount');
  const wellList = $('#wellList');
  const contentEl = $('#content');
  const emptyEl = $('#emptyState');
  const detailEl = $('#detail');

  // ------------------------------------------------------------------ state
  const state = {
    meta: null,
    envelope: null,
    data: null,
    wells: [],
    filtered: [],
    byName: new Map(),
    selected: null,
    selectedName: null,
    tab: 'runs',
    search: '',
    dailyFilter: 'all',
    dailyQuery: '',
    dailyLimit: DAILY_PAGE,
    dailyCache: new Map(),
  };

  // ------------------------------------------------------------------ labels
  const LABELS = {
    // generic
    report_date: 'Date', run_date: 'Run Date', created_at: 'Created', well_name: 'Well Name',
    notes: 'Notes', note: 'Note', comments: 'Comments', general_comments: 'General Comments',
    general_notes: 'General Notes', comments_notes: 'Comments / Notes', area: 'Area',
    status: 'Status', well_status: 'Well Status', well_type: 'Well Type', created: 'Added',
    // workover
    sd_date: 'S/D Date', wo_date: 'Workover (Rig) Date', well_lifetime: 'Well Lifetime',
    rig_name_rods: 'Rig Name (Rods)', tblock_wt_rod: 'Rods T.Block WT (lbs)',
    rig_name_tbg: 'Rig Name (TBG)', tblock_wt_tbg: 'TBG T.Block WT (lbs)',
    cal_rod_string_wt: 'Calc. Normal WT (lbs)', matched: 'Matched?',
    cal_over_pull: 'Calc. OverPull (lbs)', act_over_pull: 'Act. OverPull (lbs)',
    pump_unset: 'Pump Unset?', back_off: 'Back-Off?', wear_comments: 'Wear Comments',
    scale_presence: 'Scale Presence', wo_reason: 'W/O Reason', first_pt_result: '1st P/T Result',
    pressure_dropped_from: 'Pressure Dropped From (psi)', pressure_dropped_to: 'Pressure Dropped To (psi)',
    within_minutes: 'Within (min)', norm_readings_from: 'Norm From (MSV)', norm_readings_to: 'Norm To (MSV)',
    norm_status: 'Norm Status', pulled_sand_screen: 'Pulled Sand Screen', pulled_dhp_test: 'Pulled DHP Test',
    msv_test: 'Performed MSV P/T?', msv_test_result: 'MSV P/T Result', psn_ring_test: 'PSN Ring Test',
    tac_unset_trial: 'Performed TAC Unset?', tac_unset_reason1: 'TAC Unset Reason 1',
    tac_unset_reason2: 'TAC Unset Reason 2', tac_unset_reason3: 'TAC Unset Reason 3',
    tac_status: 'TAC Status', tac_unset_method: 'TAC Unset Method', pulled_tac_status: 'Pulled TAC Status',
    well_failure_reason: 'Well Failure Reason', pump_failure_type: 'Pump Failure Type',
    tbg_failure_type: 'TBG Failure Type', defected_tbg_no: 'Defected TBG No.',
    tbg_failure_depth: 'TBG Failure Depth', rod_failure_type: 'Rod Failure Type',
    parted_rod_no_from_surface: 'Parted Rod No. (from surface)', parted_rod_size: 'Parted Rod Size',
    parted_rod_grade: 'Parted Rod Grade', part_depth: 'Part Depth', well_speed: 'Well Speed',
    sl: 'S/L', wc: 'W.C.', cl_ppm: 'Cl (ppm)', temperature_f: 'Temperature (°F)', h2s_ppm: 'H2S (ppm)',
    rod_rotator_status: 'Rod Rotator Status', kth_slips_status: 'KTH Slips Status',
    polished_rod_status: 'Polished Rod Status', supervisor: 'Supervisor', foreman: 'Foreman',
    // rod string
    rig_name: 'Rig Name', rod_rih_rig_block: 'Rod RIH Rig T.Block WT (lbs)', job_type: 'Job Type',
    rod_rotator: 'Rod Rotator', changed1: 'Changed 1', changed2: 'Changed 2', changed3: 'Changed 3',
    polished_rod_start_date: 'Polished Rod Start Date', rods_failure_date: 'Rods Failure Date',
    instead_of_kbars1: 'Instead of KBars 1', instead_of_kbars2: 'Instead of KBars 2',
    instead_of_kbars3: 'Instead of KBars 3', instead_of_kbars4: 'Instead of KBars 4',
    interval_no: 'Interval', item_type: 'Item Type', item_no: 'Item No.', item_length: 'Length (ft)',
    item_size: 'Size', item_cond: 'Condition', item_descrip: 'Description', item_depth: 'Depth (ft)',
    completion_type: 'Completion Type',
    bottom_rods_no: 'Bottom Rods No.', bottom_rods_status: 'Bottom Rods Status',
    bottom_rods_start_date: 'Bottom Rods Start Date', bottom_rods_lifetime: 'Bottom Rods Lifetime',
    top_rods_no: 'Top Rods No.', top_rods_status: 'Top Rods Status',
    top_rods_start_date: 'Top Rods Start Date', top_rods_lifetime: 'Top Rods Lifetime',
    middle_rods_no: 'Middle Rods No.', middle_rods_status: 'Middle Rods Status',
    middle_rods_start_date: 'Middle Rods Start Date', middle_rods_lifetime: 'Middle Rods Lifetime',
    // wear
    pitting: 'Pitting', rod_type: 'Rod Type', rod_grade: 'Rod Grade', no_of_rods: 'No. of Rods',
    from_rod: 'From Rod', to_rod: 'To Rod', from_depth: 'From Depth (ft)', to_depth: 'To Depth (ft)',
    coupling: 'Coupling Wear', shoulder: 'Shoulder Wear', neck: 'Neck Wear', body: 'Body Wear',
    guides: 'Guides Wear', wear_rate: 'Wear Rate',
    // tubing
    rih_tbg_rig: 'RIH TBG Rig', tbg_rih_rig_block: 'T.Block WT (lbs)', orkb: 'ORKB (ft)',
    tac_depth: 'TAC Depth (ORKB)', sn_depth: 'SN Depth (ORKB)', top_perf_depth: 'Top Perf Depth',
    bot_perf_depth: 'Bottom Perf Depth', pbtd: 'PBTD', wleg_depth: 'WLEG Depth',
    bullplug_depth: 'B.PLUG Depth', nipple_depth: 'Nipple Depth', hall_phl_hyd_pkr_depth: 'HYD PKR Depth',
    kth_flange_size: 'KTH Flange Size', kth_flange_type: 'KTH Flange Type',
    distance_under_collar_x: '(x) Under Collar (in)', tbg_stretch: 'TBG Stretch (in)',
    tac_overpull: 'TAC OverPull (lbs)', weight_indicator_start: 'Weight Indicator Start (lbs)',
    weight_indicator_end: 'Weight Indicator End (lbs)', tbg_start_date: 'TBG Start Date',
    tbg_failure_date: 'TBG Failure Date', tbg_lifetime: 'TBG Lifetime',
    // pump
    pump_sn: 'Pump S/N', pump_designation: 'API Designation', vendor: 'Vendor', pump_size: 'Pump Size',
    pump_type: 'Pump Type', extension: 'Extension', barrel_length: 'Barrel Length (ft)', sv: 'SV',
    dsv: 'DSV', tv: 'TV', dtv: 'DTV', open_plunger: 'Open Plunger', plug_seat: 'Plug Seat',
    plunger_clearance: 'Plunger Clearance', pump_cond: 'Pump Condition', start_date: 'Start Date',
    failure_date: 'Failure Date', pump_lifetime: 'Pump Lifetime', pump_length: 'Pump Length (ft)',
    // pump inspection
    pump_report_date: 'Report Date', pump_inspection_cond: 'Inspection Condition',
    location_on_pc: 'Pictures Link / Folder', prepared_by: 'Prepared By', inspect_by: 'Inspected By',
    sv_ball_cond: 'SV Ball Cond.', sv_seat_cond: 'SV Seat Cond.', sv_ballseat_test: 'SV Ball/Seat Test',
    sv_ballseat_comment: 'SV Ball/Seat Comment', dsv_ball_cond: 'DSV Ball Cond.',
    dsv_seat_cond: 'DSV Seat Cond.', dsv_ballseat_test: 'DSV Ball/Seat Test',
    dsv_ballseat_comment: 'DSV Ball/Seat Comment', tv_ball_cond: 'TV Ball Cond.',
    tv_seat_cond: 'TV Seat Cond.', tv_ballseat_test: 'TV Ball/Seat Test',
    tv_ballseat_comment: 'TV Ball/Seat Comment', dtv_ball_cond: 'DTV Ball Cond.',
    dtv_seat_cond: 'DTV Seat Cond.', dtv_ballseat_test: 'DTV Ball/Seat Test',
    dtv_ballseat_comment: 'DTV Ball/Seat Comment',
    // teardown photos
    part_name: 'Part', condition: 'Condition', original_name: 'File', size_bytes: 'Size (bytes)',
    // surface
    UnitID: 'Unit ID', UnitSize: 'Unit Size', FirstWellSet: 'First Well Set',
    FirstTimeSet: 'First Time Set', SoldTo: 'Sold To', IsSold: 'Sold?', Area: 'Area',
    MovedToThisLocation: 'Moved To This Location', PMDays: 'PM Days', LastPMDone: 'Last PM Done',
    OilCheckDays: 'Oil Check Days', CommentsHistory: 'Comments History', LastUpdated: 'Last Updated',
    UnitSN: 'Unit S/N', MotorSN: 'Motor S/N', WellName: 'Well Name',
    move_date: 'Date', unit_id: 'Unit ID', from_location: 'From', to_location: 'To',
    action_mode: 'Action', displaced_unit_id: 'Displaced Unit', SheetGroup: 'Sheet Group',
    RunningMode: 'Running Mode', UnitManufacturer: 'Unit Manufacturer', StrokeLength: 'Stroke Length (in)',
    DefectedSLHoles: 'Defected SL Holes', DefectedSLPositions: 'Defected SL Positions', SPM: 'SPM',
    PumpSize: 'Pump Size', MotorHP: 'Motor HP', MotorManufacturer: 'Motor Manufacturer',
    MotorVBeltsLastChangeDate: 'Motor V-Belts Last Change', VBeltsLifetimeMonths: 'V-Belts Lifetime (months)',
    CW_RLead_LLag_Type: 'CW: R-Lead / L-Lag Type', CW_RLead_LLag_Pos: 'CW: R-Lead / L-Lag Pos.',
    CW_LLead_RLag_Type: 'CW: L-Lead / R-Lag Type', CW_LLead_RLag_Pos: 'CW: L-Lead / R-Lag Pos.',
    KTHFlangeSize: 'KTH Flange Size', StuffingBoxSize: 'Stuffing Box Size',
    StuffingBoxManufacturer: 'Stuffing Box Manufacturer', PressSwitch: 'Pressure Switch',
    VibSwitch: 'Vibration Switch', RodRotatorManufacturer: 'Rod Rotator Manufacturer',
    PolishedRodLubricator: 'Polished Rod Lubricator', BPRValve: 'BPR Valve', Power: 'Power',
    DisconnectPanelFuse: 'Disconnect Panel Fuse', LOTOLockNo: 'LOTO Lock No.',
    SAMControllerStatus: 'SAM Controller Status', ControlPanelType: 'Control Panel Type',
    ControlPanelStatus: 'Control Panel Status', GroundWireStatus: 'Ground Wire Status',
    FLType: 'FL Type', GratingStatus: 'Grating Status', RemainingDays: 'Remaining Days',
    LastCardDate: 'Last Card Date', WellNameWritten: 'Well Name Written',
    LastRodSection: 'Last Rod Section', RodGrade: 'Rod Grade', Cond: 'Condition',
    SNDepth: 'SN Depth', TopPerfDepth: 'Top Perf Depth', EndOfEnteringDepth: 'End of Entering Depth',
    LastSurveyDate: 'Last Survey Date', NeedBalance: 'Need Balance',
    AmpUpDownStroke: 'Amp Up/Down Stroke', AmpDownUpStroke: 'Amp Down/Up Stroke',
    GearBoxLoadingExisting: 'Gear Box Loading (Existing)', GearBoxLoadingInBalance: 'Gear Box Loading (In Balance)',
    ReqCW_RLead_LLag_Type: 'Required CW: R-Lead / L-Lag Type', ReqCW_RLead_LLag_Pos: 'Required CW: R-Lead / L-Lag Pos.',
    ReqCW_LLead_RLag_Type: 'Required CW: L-Lead / R-Lag Type', ReqCW_LLead_RLag_Pos: 'Required CW: L-Lead / R-Lag Pos.',
    CrankSleeve: 'Crank Sleeve', ExistingWell: 'Existing Well', LastOilCheck: 'Last Oil Check',
    LastPMComment: 'Last PM Comment',
    StuffingBoxSizeType: 'Stuffing Box Size / Type', RodRotatorYN: 'Rod Rotator (Y/N)', BPRYN: 'BPR (Y/N)',
    OperationType: 'Operation Type', Priority: 'Priority', Description: 'Description',
    RequestedParams: 'Requested Parameters', CreatedBy: 'Created By', CreatedAt: 'Created At',
    UpdatedAt: 'Updated At', ClosedBy: 'Closed By', ClosedAt: 'Closed At', CloseNotes: 'Close Notes',
    detail_issue: 'Detail / Issue', action_taken: 'Action Taken',
    // daily
    description: 'Description', summary: 'Summary', job: 'Job', job_category: 'Job Category',
    sub_category: 'Sub Category', action_remark: 'Action / Remark', motor_sn: 'Motor S/N',
    su_sn: 'SU S/N', motherboard_sn: 'Motherboard S/N', crew_member: 'Crew Member',
    technician: 'Technician', cond: 'Condition', manf: 'Manufacturer', manf_sn: 'Manf. / S/N',
    ws_item: 'Workshop Item', est_gain_bopd: 'Est. Gain (BOPD)', last_run_date: 'Last Run Date',
    target_run_date: 'Target Run Date', wo_operation: 'W/O Operation', spm: 'SPM',
    activity_date: 'Activity Date', waiting_on: 'Waiting On', oil_gain: 'Oil Gain',
  };

  const LONG_KEYS = new Set([
    'notes', 'note', 'comments', 'general_comments', 'general_notes', 'comments_notes',
    'wear_comments', 'description', 'summary', 'action_remark', 'Notes', 'CommentsHistory',
    'tac_unset_reason1', 'tac_unset_reason2', 'tac_unset_reason3', 'well_failure_reason', 'job',
  ]);

  function humanize(key) {
    const s = String(key).replace(/_/g, ' ').trim();
    return s.charAt(0).toUpperCase() + s.slice(1);
  }
  function labelFor(key) {
    return LABELS[key] || humanize(key);
  }

  // table column preferences
  const ROD_ITEM_COLS = [
    'interval_no', 'item_type', 'item_no', 'item_length', 'item_size', 'item_cond', 'notes',
    'bottom_rods_no', 'bottom_rods_status', 'bottom_rods_start_date', 'bottom_rods_lifetime',
    'top_rods_no', 'top_rods_status', 'top_rods_start_date', 'top_rods_lifetime',
    'middle_rods_no', 'middle_rods_status', 'middle_rods_start_date', 'middle_rods_lifetime',
  ];
  const WEAR_COLS = [
    'interval_no', 'rod_type', 'rod_grade', 'no_of_rods', 'from_rod', 'to_rod', 'from_depth',
    'to_depth', 'coupling', 'shoulder', 'neck', 'body', 'guides', 'wear_rate',
  ];
  const TUBING_COLS = [
    'interval_no', 'item_type', 'item_no', 'item_length', 'item_size', 'item_descrip',
    'item_cond', 'item_depth', 'completion_type',
  ];
  const PUMP_INTAKE_COLS = ['interval_no', 'item_type', 'item_no', 'item_length', 'item_size', 'item_cond'];
  const PHOTO_COLS = ['part_name', 'condition', 'note', 'original_name', 'size_bytes', 'created_at'];
  const MOVEMENT_COLS = ['move_date', 'unit_id', 'from_location', 'to_location', 'action_mode', 'displaced_unit_id'];
  const RIW_COLS = ['WellName', 'Area', 'StuffingBoxSizeType', 'RodRotatorYN', 'BPRYN', 'Notes', 'SheetGroup'];

  const INSPECTION_PARTS = [
    ['barrel', 'Barrel (Heavy wall)'], ['rodguide', 'Valve Rod Guide'],
    ['barrelconnector', 'Barrel Conn. / Conv. Kit'], ['topext', 'Top Extension'],
    ['botext', 'Bottom Extension'], ['sv', 'SV Closed Cage'], ['dsv', 'DSV Closed Cage'],
    ['plunger', 'Plunger'], ['vrod', 'Valve Rod'], ['vrodbushing', 'Valve Rod Bushing'],
    ['vrodnut', 'Valve Rod Bushing Nut'], ['oplunger', 'Open Plunger Cage'],
    ['tv', 'TV Closed Cage'], ['dtv', 'DTV Closed Cage'], ['tvpseat', 'TV Plug Seat'],
    ['hdownbush', 'Bushing'], ['mandrel', 'Mandrel'], ['sleeve', 'Sleeve'], ['hdownring', 'Seating Ring'],
  ];

  // ------------------------------------------------------------------ helpers
  function esc(value) {
    return String(value).replace(/[&<>"']/g, (c) => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
    ));
  }
  function fmtVal(v) {
    if (v === null || v === undefined) return '<span class="muted">—</span>';
    if (typeof v === 'object') return esc(JSON.stringify(v));
    return esc(String(v));
  }
  function normWell(name) {
    return String(name || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  }
  function cmpNames(a, b) {
    return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
  }
  function debounce(fn, ms) {
    let t = null;
    return function () {
      const args = arguments;
      clearTimeout(t);
      t = setTimeout(() => fn.apply(null, args), ms);
    };
  }

  function kvGrid(obj) {
    const entries = Object.entries(obj || {});
    if (!entries.length) return '';
    return '<div class="kv">' + entries.map(([k, v]) => {
      const s = (v !== null && typeof v === 'object') ? JSON.stringify(v) : String(v);
      const long = LONG_KEYS.has(k) || s.length > 90;
      return '<div class="kv-item' + (long ? ' kv-long' : '') + '">' +
        '<div class="kv-label">' + esc(labelFor(k)) + '</div>' +
        '<div class="kv-value' + (typeof v === 'number' ? ' num' : '') + '">' + fmtVal(v) + '</div></div>';
    }).join('') + '</div>';
  }

  function dataTable(rows, preferred) {
    if (!rows || !rows.length) return '';
    const seen = new Set();
    const cols = [];
    (preferred || []).forEach((c) => {
      if (rows.some((r) => c in r)) { cols.push(c); seen.add(c); }
    });
    rows.forEach((r) => Object.keys(r).forEach((k) => {
      if (!seen.has(k)) { seen.add(k); cols.push(k); }
    }));
    return '<div class="table-wrap"><table class="dt"><thead><tr>' +
      cols.map((c) => '<th>' + esc(labelFor(c)) + '</th>').join('') +
      '</tr></thead><tbody>' +
      rows.map((r) => '<tr>' + cols.map((c) => '<td>' + (c in r ? fmtVal(r[c]) : '<span class="muted">—</span>') + '</td>').join('') + '</tr>').join('') +
      '</tbody></table></div>';
  }

  function tableBlock(rows, preferred) {
    if (!rows || !rows.length) return '';
    return '<div class="tbl-block"><div class="table-count">' + rows.length + ' row' + (rows.length > 1 ? 's' : '') + '</div>' +
      dataTable(rows, preferred) + '</div>';
  }

  function sec(title, html, sub) {
    if (!html) return '';
    return '<div class="sec"><h2 class="sec-head">' + esc(title) +
      (sub ? ' <span class="sec-sub">' + esc(sub) + '</span>' : '') + '</h2>' + html + '</div>';
  }
  function subcard(titleHtml, inner) {
    return '<div class="subcard"><h3>' + titleHtml + '</h3>' + inner + '</div>';
  }
  function emptyPanel(text) {
    return '<div class="panel-empty">' + esc(text) + '</div>';
  }

  // ------------------------------------------------------------------ crypto
  function b64ToBytes(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  async function gunzip(bytes) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('This browser cannot decompress the snapshot. Please open it in a recent Chrome, Edge, Firefox or Safari.');
    }
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    const buf = await new Response(stream).arrayBuffer();
    return new Uint8Array(buf);
  }

  async function decryptEnvelope(env, passphrase) {
    if (!window.crypto || !window.crypto.subtle) {
      throw new Error('Browser encryption is not available here. Open the site over HTTPS (or localhost), not as a local file.');
    }
    if (!env || env.format !== 'sr-well-snapshot-v1' || !env.kdf || !env.cipher || !env.payload) {
      throw new Error('The snapshot file has an unexpected format.');
    }
    const enc = new TextEncoder();
    const salt = b64ToBytes(env.kdf.salt);
    const iv = b64ToBytes(env.cipher.iv);
    const ct = b64ToBytes(env.payload);

    const keyMaterial = await crypto.subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
    const key = await crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt: salt, iterations: env.kdf.iterations, hash: 'SHA-256' },
      keyMaterial,
      { name: 'AES-GCM', length: 256 },
      false,
      ['decrypt']
    );
    let gz;
    try {
      gz = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv }, key, ct));
    } catch (e) {
      const err = new Error('Incorrect passphrase. Please check it and try again.');
      err.code = 'BAD_PASSPHRASE';
      throw err;
    }
    const jsonBytes = await gunzip(gz);
    return JSON.parse(new TextDecoder('utf-8').decode(jsonBytes));
  }

  async function fetchEnvelope() {
    let resp;
    try {
      resp = await fetch(SNAPSHOT_URL, { cache: 'no-store' });
    } catch (e) {
      throw new Error('Could not download the snapshot. Check your internet connection and try again.');
    }
    if (!resp.ok) throw new Error('Could not load the snapshot (HTTP ' + resp.status + ').');
    try {
      return await resp.json();
    } catch (e) {
      throw new Error('The snapshot file could not be read.');
    }
  }

  // ------------------------------------------------------------------ lock screen
  function renderLockMeta() {
    const g = state.meta && state.meta.generated_at;
    lockMeta.innerHTML = (g ? 'Snapshot generated: <strong>' + esc(g) + '</strong><br>' : '') +
      'AES-256-GCM encrypted · decryption happens only on your device';
  }
  async function loadMeta() {
    try {
      const resp = await fetch(META_URL, { cache: 'no-store' });
      if (!resp.ok) return;
      state.meta = await resp.json();
      renderLockMeta();
    } catch (e) { /* non-critical */ }
  }

  function showLockMsg(msg) {
    if (!msg) { lockMsg.hidden = true; lockMsg.textContent = ''; return; }
    lockMsg.textContent = msg;
    lockMsg.hidden = false;
  }
  function setUnlocking(busy) {
    unlockBtn.disabled = busy;
    unlockBtn.textContent = busy ? 'Decrypting…' : 'Unlock';
    togglePwBtn.disabled = busy;
  }

  async function doUnlock(passphrase, fromSession) {
    const pw = (passphrase || '').trim();
    if (!pw) return;
    showLockMsg('');
    setUnlocking(true);
    try {
      const env = state.envelope || await fetchEnvelope();
      state.envelope = env;
      const data = await decryptEnvelope(env, pw);
      if (!data || !Array.isArray(data.wells)) throw new Error('The snapshot content is not valid.');
      onUnlocked(data, pw, fromSession);
    } catch (err) {
      if (fromSession) sessionStorage.removeItem(PW_SESSION_KEY);
      if (err && err.code === 'BAD_PASSPHRASE' && !fromSession) passInput.select();
      showLockMsg((err && err.message) || 'Could not unlock the snapshot.');
    } finally {
      setUnlocking(false);
    }
  }

  function onUnlocked(data, pw, fromSession) {
    state.envelope = null; // free the encrypted copy; decrypted data is in memory
    state.data = data;
    state.dailyCache = new Map();

    const wells = data.wells.slice().sort((a, b) => cmpNames(a.name, b.name));
    wells.forEach((w) => {
      w._norm = normWell(w.name);
      let n = 0;
      if (w.daily) Object.values(w.daily).forEach((arr) => { n += arr.length; });
      w._dailyCount = n;
    });
    state.wells = wells;
    state.byName = new Map(wells.map((w) => [w.name, w]));
    state.selected = null;
    state.selectedName = null;
    state.search = '';
    wellSearch.value = '';

    const remember = rememberChk.checked;
    if (remember) {
      try { sessionStorage.setItem(PW_SESSION_KEY, pw); } catch (e) { /* private mode */ }
    } else {
      sessionStorage.removeItem(PW_SESSION_KEY);
    }
    passInput.value = '';

    const meta = data.meta || {};
    const c = meta.counts || {};
    const dailyTotal = (c.daily_su || 0) + (c.daily_ts || 0) + (c.daily_rig || 0) + (c.daily_ws || 0) + (c.daily_waiting || 0);
    topMeta.innerHTML = 'Updated <strong>' + esc(meta.generated_at || '') + '</strong>' +
      '<span class="meta-long"> · ' + (c.wells || 0) + ' wells</span>' +
      '<span class="meta-daily"> · ' + dailyTotal.toLocaleString() + ' daily records</span>';
    document.title = 'SR Database — Well Snapshot';
    lockBtn.hidden = false;

    lockView.hidden = true;
    appView.hidden = false;
    appView.classList.remove('mobile-detail');

    renderWellList();
    applyHash();
  }

  function lock() {
    sessionStorage.removeItem(PW_SESSION_KEY);
    state.data = null;
    state.envelope = null;
    state.wells = [];
    state.filtered = [];
    state.byName = new Map();
    state.dailyCache = new Map();
    state.selected = null;
    state.selectedName = null;
    state.dailyFilter = 'all';
    state.dailyQuery = '';
    state.dailyLimit = DAILY_PAGE;
    state.search = '';
    wellList.innerHTML = '';
    detailEl.innerHTML = '';
    detailEl.hidden = true;
    emptyEl.hidden = false;
    wellCount.textContent = '';
    wellSearch.value = '';
    topMeta.innerHTML = '';
    lockBtn.hidden = true;
    appView.hidden = true;
    appView.classList.remove('mobile-detail');
    history.replaceState(null, '', location.pathname + location.search);
    document.title = 'SR Database — Read-only Well Snapshot';
    passInput.value = '';
    lockView.hidden = false;
    showLockMsg('');
    renderLockMeta();
    passInput.focus();
  }

  // ------------------------------------------------------------------ well list
  function renderWellList() {
    const q = state.search.trim();
    const ql = q.toLowerCase();
    const nq = normWell(q);
    let items = state.wells;
    if (q) {
      const scored = [];
      for (const w of state.wells) {
        const nl = w.name.toLowerCase();
        let rank = -1;
        if (nl === ql || (nq && w._norm === nq)) rank = 0;
        else if (nl.startsWith(ql) || (nq && w._norm.startsWith(nq))) rank = 1;
        else if (nl.includes(ql) || (nq && w._norm.includes(nq))) rank = 2;
        if (rank >= 0) scored.push([rank, w]);
      }
      scored.sort((a, b) => (a[0] - b[0]) || cmpNames(a[1].name, b[1].name));
      items = scored.map((x) => x[1]);
    }
    state.filtered = items;
    wellCount.textContent = q ? (items.length + ' of ' + state.wells.length + ' wells') : (state.wells.length + ' wells');

    if (!items.length) {
      wellList.innerHTML = '<div class="no-results">No wells match “' + esc(q) + '”.</div>';
      return;
    }
    const shown = items.slice(0, LIST_LIMIT);
    let html = shown.map((w) => {
      const bits = [];
      if (w.runs && w.runs.length) bits.push(w.runs.length + ' run' + (w.runs.length > 1 ? 's' : ''));
      if (w._dailyCount) bits.push(w._dailyCount + ' daily');
      if (!bits.length && w.surface) bits.push('surface');
      const active = w.name === state.selectedName ? ' active' : '';
      return '<button type="button" class="well-item' + active + '" data-action="well" data-name="' + esc(w.name) + '">' +
        '<span class="wname">' + esc(w.name) + (w.kind === 'extra' ? '<span class="wtag">activity</span>' : '') + '</span>' +
        '<span class="wmeta">' + esc(bits.join(' · ')) + '</span></button>';
    }).join('');
    if (items.length > LIST_LIMIT) {
      html += '<div class="no-results">Showing the first ' + LIST_LIMIT + '. Keep typing to narrow the list.</div>';
    }
    wellList.innerHTML = html;
  }

  function markActive() {
    $$('.well-item', wellList).forEach((el) => {
      el.classList.toggle('active', el.dataset.name === state.selectedName);
    });
  }

  // ------------------------------------------------------------------ routing
  function parseHash() {
    const m = (location.hash || '').match(/^#\/well\/([^/]+)(?:\/([a-z]+))?/);
    if (!m) return null;
    let name;
    try { name = decodeURIComponent(m[1]); } catch (e) { return null; }
    return { name: name, tab: m[2] || '' };
  }

  function defaultTab(well) {
    if (well.runs && well.runs.length) return 'runs';
    if (well.surface) return 'surface';
    if (well._dailyCount) return 'daily';
    return 'runs';
  }

  function resetDailyState() {
    state.dailyFilter = 'all';
    state.dailyQuery = '';
    state.dailyLimit = DAILY_PAGE;
  }

  function applyHash() {
    if (!state.data) return;
    const route = parseHash();
    if (!route || !state.byName.has(route.name)) {
      state.selected = null;
      state.selectedName = null;
      appView.classList.remove('mobile-detail');
      detailEl.hidden = true;
      detailEl.innerHTML = '';
      emptyEl.hidden = false;
      markActive();
      return;
    }
    const well = state.byName.get(route.name);
    const valid = ['runs', 'surface', 'daily'];
    const tab = valid.includes(route.tab) ? route.tab : defaultTab(well);
    const changed = state.selectedName !== well.name;
    state.selected = well;
    state.selectedName = well.name;
    if (changed) resetDailyState();
    state.tab = tab;
    if (!route.tab) {
      history.replaceState(null, '', '#/well/' + encodeURIComponent(well.name) + '/' + tab);
    }
    appView.classList.add('mobile-detail');
    emptyEl.hidden = true;
    detailEl.hidden = false;
    renderDetail(well);
    contentEl.scrollTop = 0;
    markActive();
  }

  function selectWellByName(name) {
    const target = '#/well/' + encodeURIComponent(name);
    if (location.hash === target) applyHash();
    else location.hash = target;
  }

  function clearSelection() {
    history.replaceState(null, '', location.pathname + location.search);
    applyHash();
  }

  function setTab(tab) {
    if (!state.selected) return;
    state.tab = tab;
    history.replaceState(null, '', '#/well/' + encodeURIComponent(state.selected.name) + '/' + tab);
    $$('.tab', detailEl).forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    renderTabPanel();
    contentEl.scrollTop = 0;
  }

  // ------------------------------------------------------------------ daily
  function dailyRecords(well) {
    let cache = state.dailyCache.get(well.name);
    if (cache) return cache;
    const all = [];
    const daily = well.daily || {};
    DAILY_TYPES.forEach((t) => {
      const arr = daily[t.key];
      if (!Array.isArray(arr)) return;
      arr.forEach((rec) => {
        const item = Object.assign({}, rec, { _type: t.key });
        item._hay = Object.values(rec).map((v) => (v === null || v === undefined) ? '' : String(v)).join(' ').toLowerCase();
        all.push(item);
      });
    });
    all.sort((a, b) => String(b.report_date || '').localeCompare(String(a.report_date || '')));
    cache = { all: all, counts: {} };
    DAILY_TYPES.forEach((t) => {
      cache.counts[t.key] = (daily[t.key] || []).length;
    });
    state.dailyCache.set(well.name, cache);
    return cache;
  }

  // ------------------------------------------------------------------ detail
  function renderDetail(well) {
    const runs = well.runs || [];
    const dcache = dailyRecords(well);
    const pills = [];
    if (well.kind === 'extra') pills.push('<span class="pill amber">Activity-only name</span>');
    if (runs.length) {
      pills.push('<span class="pill blue">' + runs.length + ' run' + (runs.length > 1 ? 's' : '') + '</span>');
      pills.push('<span class="pill">Latest run: ' + esc(runs[0].date || '—') + '</span>');
    } else {
      pills.push('<span class="pill">No runs</span>');
    }
    if (dcache.all.length) pills.push('<span class="pill teal">' + dcache.all.length + ' daily record' + (dcache.all.length > 1 ? 's' : '') + '</span>');
    if (well.surface) {
      const wu = well.surface.well_unit || {};
      const bits = [wu.UnitSize, wu.Status].filter(Boolean);
      pills.push('<span class="pill purple">' + (bits.length ? 'Unit ' + esc(bits.join(' · ')) : 'Surface data') + '</span>');
    }
    if (well.created) pills.push('<span class="pill">Added: ' + esc(String(well.created).slice(0, 10)) + '</span>');

    const tabs = [
      { key: 'runs', label: 'Runs & Equipment', n: runs.length },
      { key: 'surface', label: 'Surface', n: null },
      { key: 'daily', label: 'Daily Activities', n: dcache.all.length },
    ];
    const tabsHtml = tabs.map((t) => {
      const active = t.key === state.tab ? ' active' : '';
      return '<button type="button" class="tab' + active + '" role="tab" data-action="tab" data-tab="' + t.key + '">' +
        esc(t.label) + (t.n !== null ? '<span class="tab-n">' + t.n + '</span>' : '') + '</button>';
    }).join('');

    detailEl.innerHTML =
      '<button type="button" class="btn btn-ghost btn-sm back-btn" data-action="back">← Wells</button>' +
      '<div class="detail-head">' +
        '<div class="detail-title-row"><h1 class="detail-title">' + esc(well.name) + '</h1>' + pills.join('') + '</div>' +
        (well.notes ? '<div class="detail-notes"><b>Notes:</b> ' + esc(well.notes) + '</div>' : '') +
      '</div>' +
      '<div class="tabs" role="tablist">' + tabsHtml + '</div>' +
      '<div id="tabPanel"></div>' +
      '<div class="readonly-note">Read-only snapshot generated ' + esc((state.data && state.data.meta && state.data.meta.generated_at) || '') +
      ' · data decrypted locally in your browser</div>';

    renderTabPanel();
  }

  function renderTabPanel() {
    const panel = document.getElementById('tabPanel');
    const well = state.selected;
    if (!panel || !well) return;
    if (state.tab === 'runs') {
      panel.innerHTML = renderRuns(well);
    } else if (state.tab === 'surface') {
      panel.innerHTML = renderSurface(well);
    } else {
      panel.innerHTML = renderDailyPanel(well);
      renderDailyList();
    }
  }

  // ------------------------------------------------------------------ runs
  function inspectionHtml(insp) {
    if (!insp) return '';
    const scalar = {};
    const partRows = [];
    const extras = {};
    const partKeys = new Set();
    INSPECTION_PARTS.forEach(([p, name]) => {
      const cond = insp[p + '_cond'];
      const defect = insp[p + '_defect'];
      const fail = insp[p + '_apparent_failure'];
      partKeys.add(p + '_cond'); partKeys.add(p + '_defect'); partKeys.add(p + '_apparent_failure');
      if (cond !== undefined || defect !== undefined || fail !== undefined) {
        partRows.push([name, cond, defect, fail]);
      }
    });
    const extraRe = /^(sv|dsv|tv|dtv)_(ball_cond|seat_cond|ballseat_test|ballseat_comment)$/;
    Object.keys(insp).forEach((k) => {
      if (partKeys.has(k)) return;
      if (extraRe.test(k)) { extras[k] = insp[k]; return; }
      scalar[k] = insp[k];
    });
    let html = kvGrid(scalar);
    if (partRows.length) {
      html += '<div class="sec-head sub-head">Part Conditions</div>' +
        '<div class="table-wrap"><table class="dt"><thead><tr><th>Pump Part</th><th>Cond.</th><th>Defect</th><th>Apparent Failure</th></tr></thead><tbody>' +
        partRows.map((r) => '<tr><td>' + esc(r[0]) + '</td><td>' + fmtVal(r[1]) + '</td><td>' + fmtVal(r[2]) + '</td><td>' + fmtVal(r[3]) + '</td></tr>').join('') +
        '</tbody></table></div>';
    }
    if (Object.keys(extras).length) {
      html += '<div class="sec-head sub-head">Valve Ball / Seat Tests</div>' + kvGrid(extras);
    }
    return html;
  }

  function renderRun(run, idx) {
    const badges = [];
    if (run.workover) badges.push('<span class="pill amber">Workover</span>');
    if (run.rod || run.rod_items) badges.push('<span class="pill blue">Rods</span>');
    if (run.wear || run.wear_intervals) badges.push('<span class="pill purple">Wear</span>');
    if (run.tubing || run.tubing_items) badges.push('<span class="pill teal">Tubing</span>');
    if (run.pump || run.pump_intake) badges.push('<span class="pill green">Pump</span>');
    if (run.pump_inspection) badges.push('<span class="pill red">Inspection</span>');
    if (run.teardown_photos && run.teardown_photos.length) badges.push('<span class="pill">Teardown photos</span>');

    let body = '';
    if (run.notes) body += '<div class="run-notes"><b>Run notes:</b> ' + esc(run.notes) + '</div>';
    if (run.workover) body += sec('Workover', kvGrid(run.workover));
    if (run.rod || run.rod_items) {
      body += sec('Rod String', kvGrid(run.rod) + tableBlock(run.rod_items, ROD_ITEM_COLS));
    }
    if (run.wear || run.wear_intervals) {
      body += sec('Wear', kvGrid(run.wear) + tableBlock(run.wear_intervals, WEAR_COLS));
    }
    if (run.tubing || run.tubing_items) {
      body += sec('Tubing String', kvGrid(run.tubing) + tableBlock(run.tubing_items, TUBING_COLS));
    }
    if (run.pump || run.pump_intake) {
      body += sec('Pump', kvGrid(run.pump) + tableBlock(run.pump_intake, PUMP_INTAKE_COLS));
    }
    if (run.pump_inspection) {
      body += sec('Pump Teardown Inspection', inspectionHtml(run.pump_inspection));
    }
    if (run.teardown_photos && run.teardown_photos.length) {
      body += sec('Pump Teardown Photos', tableBlock(run.teardown_photos, PHOTO_COLS) +
        '<div class="table-count">Photo records only — image files are not included in this snapshot.</div>');
    }
    if (!body) body = '<div class="panel-empty">No equipment details recorded for this run.</div>';

    return '<details class="run"' + (idx === 0 ? ' open' : '') + '>' +
      '<summary><span class="run-date">Run: ' + esc(run.date || 'No date') + '</span>' + badges.join('') +
      '<span class="run-chev">▼</span></summary>' +
      '<div class="run-body">' + body + '</div></details>';
  }

  function renderRuns(well) {
    const runs = well.runs || [];
    if (!runs.length) {
      return emptyPanel('No runs, workover, rod string, tubing, pump or teardown records for this well.' +
        (well._dailyCount ? ' See the Daily Activities tab.' : ''));
    }
    return runs.map((run, idx) => renderRun(run, idx)).join('');
  }

  // ------------------------------------------------------------------ surface
  function renderSurface(well) {
    const s = well.surface;
    if (!s || !Object.keys(s).length) {
      return emptyPanel('No surface unit or RIW data recorded for this well.');
    }
    const left = [];
    const right = [];
    if (s.well_unit) left.push(subcard('Surface Unit on Well', kvGrid(s.well_unit)));
    if (s.unit) left.push(subcard('Unit Details', kvGrid(s.unit)));
    if (s.movements && s.movements.length) {
      right.push(subcard('Unit Movements <span class="pill">' + s.movements.length + '</span>', dataTable(s.movements, MOVEMENT_COLS)));
    }
    if (s.riw && s.riw.length) {
      right.push(subcard('RIW Rods <span class="pill">' + s.riw.length + '</span>', dataTable(s.riw, RIW_COLS)));
    }
    if (s.waiting_ops && s.waiting_ops.length) {
      right.push(subcard('Waiting Operations <span class="pill">' + s.waiting_ops.length + '</span>',
        s.waiting_ops.map((o) => '<div class="wait-card">' + kvGrid(o) + '</div>').join('')));
    }
    let html = '';
    if (left.length) html += '<div class="grid-col">' + left.join('') + '</div>';
    if (right.length) html += '<div class="grid-col">' + right.join('') + '</div>';
    return '<div class="grid-2">' + html + '</div>';
  }

  // ------------------------------------------------------------------ daily UI
  function renderDailyPanel(well) {
    const cache = dailyRecords(well);
    if (!cache.all.length) {
      return emptyPanel('No daily activity records for this well.');
    }
    const chips = ['<button type="button" class="chip' + (state.dailyFilter === 'all' ? ' active' : '') +
      '" data-action="daily-chip" data-filter="all">All<span class="n">' + cache.all.length + '</span></button>'];
    DAILY_TYPES.forEach((t) => {
      const n = cache.counts[t.key] || 0;
      if (!n) return;
      chips.push('<button type="button" class="chip' + (state.dailyFilter === t.key ? ' active' : '') +
        '" data-action="daily-chip" data-filter="' + t.key + '">' + esc(t.short) + '<span class="n">' + n + '</span></button>');
    });
    return '<div class="daily-toolbar">' + chips.join('') +
      '<div class="daily-search"><input id="dailySearch" type="search" placeholder="Search this well’s daily records…" autocomplete="off" value="' + esc(state.dailyQuery) + '"></div>' +
      '</div><div id="dailyList"></div>';
  }

  function dailyCard(rec) {
    const meta = DAILY_META[rec._type] || { label: rec._type, cls: '' };
    const main = rec.description || rec.summary || '';
    const fields = Object.entries(rec).filter(([k]) => (
      k !== '_type' && k !== '_hay' && k !== 'report_date' && k !== 'description' && k !== 'summary'
    ));
    let html = '<div class="day-card ' + meta.cls + '">' +
      '<div class="day-top"><span class="day-date">' + esc(rec.report_date || '—') + '</span>' +
      '<span class="day-type">' + esc(meta.label) + '</span></div>';
    if (main) html += '<div class="day-desc">' + esc(main) + '</div>';
    if (fields.length) {
      html += '<div class="day-fields">' + fields.map(([k, v]) => {
        const s = (v !== null && typeof v === 'object') ? JSON.stringify(v) : String(v);
        const long = LONG_KEYS.has(k) || s.length > 90;
        return '<span class="df' + (long ? ' df-long' : '') + '"><b>' + esc(labelFor(k)) + ':</b> ' + fmtVal(v) + '</span>';
      }).join('') + '</div>';
    }
    return html + '</div>';
  }

  function renderDailyList() {
    const well = state.selected;
    const listEl = document.getElementById('dailyList');
    if (!well || !listEl) return;
    const cache = dailyRecords(well);
    const q = state.dailyQuery.trim().toLowerCase();
    const type = state.dailyFilter;
    const filtered = cache.all.filter((rec) => (
      (type === 'all' || rec._type === type) && (!q || rec._hay.indexOf(q) !== -1)
    ));
    if (!filtered.length) {
      listEl.innerHTML = '<div class="panel-empty">No daily records match your filter.</div>';
      return;
    }
    const shown = filtered.slice(0, state.dailyLimit);
    let html = (q || type !== 'all')
      ? '<div class="result-note">Showing ' + shown.length + ' of ' + filtered.length + ' matching record' + (filtered.length > 1 ? 's' : '') + '</div>'
      : '';
    html += shown.map(dailyCard).join('');
    if (filtered.length > shown.length) {
      const remaining = filtered.length - shown.length;
      html += '<button type="button" class="btn btn-ghost load-more" data-action="daily-more">Show ' +
        Math.min(DAILY_PAGE, remaining) + ' more (' + remaining + ' remaining)</button>';
    }
    listEl.innerHTML = html;
  }

  // ------------------------------------------------------------------ events
  const onDailySearch = debounce(function (value) {
    state.dailyQuery = value;
    state.dailyLimit = DAILY_PAGE;
    renderDailyList();
  }, 160);

  wellSearch.addEventListener('input', function () {
    state.search = wellSearch.value;
    renderWellList();
  });

  wellList.addEventListener('click', function (e) {
    const btn = e.target.closest('[data-action="well"]');
    if (btn) selectWellByName(btn.dataset.name);
  });

  detailEl.addEventListener('click', function (e) {
    const el = e.target.closest('[data-action]');
    if (!el) return;
    const action = el.dataset.action;
    if (action === 'back') {
      clearSelection();
    } else if (action === 'tab') {
      setTab(el.dataset.tab);
    } else if (action === 'daily-chip') {
      state.dailyFilter = el.dataset.filter;
      state.dailyLimit = DAILY_PAGE;
      $$('.chip', detailEl).forEach((c) => c.classList.toggle('active', c.dataset.filter === state.dailyFilter));
      renderDailyList();
    } else if (action === 'daily-more') {
      state.dailyLimit += DAILY_PAGE;
      renderDailyList();
    }
  });

  detailEl.addEventListener('input', function (e) {
    if (e.target && e.target.id === 'dailySearch') onDailySearch(e.target.value);
  });

  lockBtn.addEventListener('click', lock);

  togglePwBtn.addEventListener('click', function () {
    const show = passInput.type === 'password';
    passInput.type = show ? 'text' : 'password';
    togglePwBtn.textContent = show ? 'Hide' : 'Show';
    passInput.focus();
  });

  unlockForm.addEventListener('submit', function (e) {
    e.preventDefault();
    doUnlock(passInput.value, false);
  });

  window.addEventListener('hashchange', function () {
    if (state.data) applyHash();
  });

  // ------------------------------------------------------------------ init
  renderLockMeta();
  loadMeta();
  if (!window.crypto || !window.crypto.subtle) {
    showLockMsg('Browser encryption is not available. Open this page over HTTPS (or localhost), not as a file.');
  }
  let savedPw = null;
  try { savedPw = sessionStorage.getItem(PW_SESSION_KEY); } catch (e) { savedPw = null; }
  if (savedPw) {
    doUnlock(savedPw, true);
  } else {
    passInput.focus();
  }
})();
