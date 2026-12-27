/* SR Database — encrypted read-only well snapshot viewer & PWA.
 * Decrypts snapshot.enc 100% locally in the browser (PBKDF2-SHA256 + AES-256-GCM).
 * Zero plaintext data is ever sent to a server or stored in caches.
 */
(function () {
  'use strict';

  // ------------------------------------------------------------------ config
  const SNAPSHOT_URL = 'snapshot.enc';
  const META_URL = 'meta.json';
  const PW_SESSION_KEY = 'sr_snapshot_pw';
  const DAILY_PAGE = 40;
  const LIST_LIMIT = 500;

  const DAILY_TYPES = [
    { key: 'su', label: 'SU Activities', short: 'SU', cls: 't-su' },
    { key: 'ts', label: 'Troubleshooting', short: 'TS', cls: 't-ts' },
    { key: 'rig', label: 'Rig Activities', short: 'Rig', cls: 't-rig' },
    { key: 'ws', label: 'Workshop', short: 'WS', cls: 't-ws' },
    { key: 'waiting', label: 'Waiting Run', short: 'Waiting', cls: 't-waiting' },
  ];
  const DAILY_META = Object.fromEntries(DAILY_TYPES.map((t) => [t.key, t]));

  const TABS = [
    { key: 'overview', label: 'Overview' },
    { key: 'runs', label: 'Runs & Equipment' },
    { key: 'surface', label: 'Surface' },
    { key: 'daily', label: 'Daily Activities' },
  ];

  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

  // ------------------------------------------------------------------ element refs
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  const brandBtn = $('#brandBtn');
  const lockView = $('#lockView');
  const unlockForm = $('#unlockForm');
  const passInput = $('#passInput');
  const togglePwBtn = $('#togglePw');
  const rememberChk = $('#rememberChk');
  const unlockBtn = $('#unlockBtn');
  const lockMsg = $('#lockMsg');
  const lockMeta = $('#lockMeta');
  const lockInstallWrap = $('#lockInstallWrap');
  const lockInstallBtn = $('#lockInstallBtn');
  const installBtn = $('#installBtn');
  const installModal = $('#installModal');
  const installSteps = $('#installSteps');
  const closeInstallModal = $('#closeInstallModal');
  const offlineLabel = $('#offlineLabel');
  const appView = $('#appView');
  const mobileNav = $('#mobileNav');
  const topMeta = $('#topMeta');
  const lockBtn = $('#lockBtn');
  const wellSearch = $('#wellSearch');
  const clearSearchBtn = $('#clearSearchBtn');
  const dirFilters = $('#dirFilters');
  const areaFilter = $('#areaFilter');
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
    fleetStats: null,
    selected: null,
    selectedName: null,
    tab: 'overview',
    runFilter: 'all',
    search: '',
    dirFilter: 'all',
    area: '',
    dailyFilter: 'all',
    dailyQuery: '',
    dailyLimit: DAILY_PAGE,
    dailyCache: new Map(),
    deferredInstall: null,
  };

  // ------------------------------------------------------------------ labels
  const LABELS = {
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
    pressure_dropped_from: 'Pressure From (psi)', pressure_dropped_to: 'Pressure To (psi)',
    within_minutes: 'Within (min)', norm_readings_from: 'Norm From (MSV)', norm_readings_to: 'Norm To (MSV)',
    norm_status: 'Norm Status', pulled_sand_screen: 'Pulled Sand Screen', pulled_dhp_test: 'Pulled DHP Test',
    msv_test: 'MSV P/T Performed', msv_test_result: 'MSV P/T Result', psn_ring_test: 'PSN Ring Test',
    tac_unset_trial: 'TAC Unset Trial', tac_unset_reason1: 'TAC Unset Reason 1',
    tac_unset_reason2: 'TAC Unset Reason 2', tac_unset_reason3: 'TAC Unset Reason 3',
    tac_status: 'TAC Status', tac_unset_method: 'TAC Unset Method', pulled_tac_status: 'Pulled TAC Status',
    well_failure_reason: 'Well Failure Reason', pump_failure_type: 'Pump Failure Type',
    tbg_failure_type: 'TBG Failure Type', defected_tbg_no: 'Defected TBG No.',
    tbg_failure_depth: 'TBG Failure Depth', rod_failure_type: 'Rod Failure Type',
    parted_rod_no_from_surface: 'Parted Rod No. (Surface)', parted_rod_size: 'Parted Rod Size',
    parted_rod_grade: 'Parted Rod Grade', part_depth: 'Part Depth (ft)', well_speed: 'Well Speed (SPM)',
    sl: 'Stroke Length', wc: 'Water Cut (%)', cl_ppm: 'Cl (ppm)', temperature_f: 'Temperature (°F)', h2s_ppm: 'H2S (ppm)',
    rod_rotator_status: 'Rod Rotator', kth_slips_status: 'KTH Slips',
    polished_rod_status: 'Polished Rod', supervisor: 'Supervisor', foreman: 'Foreman',
    // rod string
    rig_name: 'Rig Name', rod_rih_rig_block: 'Rod RIH T.Block WT (lbs)', job_type: 'Job Type',
    rod_rotator: 'Rod Rotator', changed1: 'Changed 1', changed2: 'Changed 2', changed3: 'Changed 3',
    polished_rod_start_date: 'Polished Rod Start', rods_failure_date: 'Rods Failure Date',
    instead_of_kbars1: 'Instead of KBars 1', instead_of_kbars2: 'Instead of KBars 2',
    instead_of_kbars3: 'Instead of KBars 3', instead_of_kbars4: 'Instead of KBars 4',
    interval_no: 'Interval', item_type: 'Item Type', item_no: 'Qty / No.', item_length: 'Length (ft)',
    item_size: 'Size', item_cond: 'Condition', item_descrip: 'Description', item_depth: 'Depth (ft)',
    completion_type: 'Completion Type',
    bottom_rods_no: 'Bottom Rods', bottom_rods_status: 'Bottom Status',
    bottom_rods_start_date: 'Bottom Start', bottom_rods_lifetime: 'Bottom Life',
    top_rods_no: 'Top Rods', top_rods_status: 'Top Status',
    top_rods_start_date: 'Top Start', top_rods_lifetime: 'Top Life',
    middle_rods_no: 'Middle Rods', middle_rods_status: 'Middle Status',
    middle_rods_start_date: 'Middle Start', middle_rods_lifetime: 'Middle Life',
    // wear
    pitting: 'Pitting', rod_type: 'Rod Type', rod_grade: 'Rod Grade', no_of_rods: 'No. of Rods',
    from_rod: 'From Rod', to_rod: 'To Rod', from_depth: 'From Depth (ft)', to_depth: 'To Depth (ft)',
    coupling: 'Coupling', shoulder: 'Shoulder', neck: 'Neck', body: 'Body',
    guides: 'Guides', wear_rate: 'Wear Rate',
    // tubing
    rih_tbg_rig: 'RIH TBG Rig', tbg_rih_rig_block: 'T.Block WT (lbs)', orkb: 'ORKB (ft)',
    tac_depth: 'TAC Depth (ORKB)', sn_depth: 'SN Depth (ORKB)', top_perf_depth: 'Top Perf (ft)',
    bot_perf_depth: 'Bottom Perf (ft)', pbtd: 'PBTD (ft)', wleg_depth: 'WLEG Depth (ft)',
    bullplug_depth: 'Bull Plug Depth', nipple_depth: 'Nipple Depth', hall_phl_hyd_pkr_depth: 'HYD PKR Depth',
    kth_flange_size: 'KTH Flange Size', kth_flange_type: 'KTH Flange Type',
    distance_under_collar_x: '(x) Under Collar (in)', tbg_stretch: 'TBG Stretch (in)',
    tac_overpull: 'TAC OverPull (lbs)', weight_indicator_start: 'Wt Indicator Start (lbs)',
    weight_indicator_end: 'Wt Indicator End (lbs)', tbg_start_date: 'TBG Start Date',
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
    sv_ball_cond: 'SV Ball', sv_seat_cond: 'SV Seat', sv_ballseat_test: 'SV Test',
    sv_ballseat_comment: 'SV Comment', dsv_ball_cond: 'DSV Ball',
    dsv_seat_cond: 'DSV Seat', dsv_ballseat_test: 'DSV Test',
    dsv_ballseat_comment: 'DSV Comment', tv_ball_cond: 'TV Ball',
    tv_seat_cond: 'TV Seat', tv_ballseat_test: 'TV Test',
    tv_ballseat_comment: 'TV Comment', dtv_ball_cond: 'DTV Ball',
    dtv_seat_cond: 'DTV Seat', dtv_ballseat_test: 'DTV Test',
    dtv_ballseat_comment: 'DTV Comment',
    // teardown photos
    part_name: 'Part', condition: 'Condition', original_name: 'File', size_bytes: 'Size (bytes)',
    // surface
    UnitID: 'Unit ID', UnitSize: 'Unit Size', FirstWellSet: 'First Well Set',
    FirstTimeSet: 'First Time Set', SoldTo: 'Sold To', IsSold: 'Sold?', Area: 'Area',
    MovedToThisLocation: 'Moved Here', PMDays: 'PM Interval (days)', LastPMDone: 'Last PM Done',
    OilCheckDays: 'Oil Check (days)', CommentsHistory: 'Comments History', LastUpdated: 'Last Updated',
    UnitSN: 'Unit S/N', MotorSN: 'Motor S/N', WellName: 'Well Name',
    move_date: 'Date', unit_id: 'Unit ID', from_location: 'From', to_location: 'To',
    action_mode: 'Action', displaced_unit_id: 'Displaced Unit', SheetGroup: 'Sheet Group',
    RunningMode: 'Running Mode', UnitManufacturer: 'Unit Manufacturer', StrokeLength: 'Stroke Length (in)',
    DefectedSLHoles: 'Defected SL Holes', DefectedSLPositions: 'Defected SL Positions', SPM: 'SPM',
    PumpSize: 'Pump Size', MotorHP: 'Motor HP', MotorManufacturer: 'Motor Manufacturer',
    MotorVBeltsLastChangeDate: 'V-Belts Changed', VBeltsLifetimeMonths: 'V-Belts Life (mo)',
    CW_RLead_LLag_Type: 'CW R-Lead / L-Lag Type', CW_RLead_LLag_Pos: 'CW R-Lead / L-Lag Pos.',
    CW_LLead_RLag_Type: 'CW L-Lead / R-Lag Type', CW_LLead_RLag_Pos: 'CW L-Lead / R-Lag Pos.',
    KTHFlangeSize: 'KTH Flange Size', StuffingBoxSize: 'Stuffing Box Size',
    StuffingBoxManufacturer: 'Stuffing Box Manf.', PressSwitch: 'Pressure Switch',
    VibSwitch: 'Vibration Switch', RodRotator: 'Rod Rotator', RodRotatorManufacturer: 'Rod Rotator Manf.',
    PolishedRodLubricator: 'Polished Rod Lubricator', BPRValve: 'BPR Valve', Power: 'Power',
    DisconnectPanelFuse: 'Disconnect Fuse', LOTOLockNo: 'LOTO Lock No.',
    SAMControllerStatus: 'SAM Controller', ControlPanelType: 'Control Panel Type',
    ControlPanelStatus: 'Control Panel Status', GroundWireStatus: 'Ground Wire',
    FLType: 'FL Type', GratingStatus: 'Grating', RemainingDays: 'Remaining Days',
    LastCardDate: 'Last Card Date', WellNameWritten: 'Well Name Written',
    LastRodSection: 'Last Rod Section', RodGrade: 'Rod Grade', Cond: 'Condition',
    SNDepth: 'SN Depth', TopPerfDepth: 'Top Perf Depth', EndOfEnteringDepth: 'End of Entering Depth',
    LastSurveyDate: 'Last Survey Date', NeedBalance: 'Need Balance',
    AmpUpDownStroke: 'Amp Up/Down', AmpDownUpStroke: 'Amp Down/Up',
    GearBoxLoadingExisting: 'GB Loading (Existing)', GearBoxLoadingInBalance: 'GB Loading (Balanced)',
    ReqCW_RLead_LLag_Type: 'Req. CW R-Lead Type', ReqCW_RLead_LLag_Pos: 'Req. CW R-Lead Pos.',
    ReqCW_LLead_RLag_Type: 'Req. CW L-Lead Type', ReqCW_LLead_RLag_Pos: 'Req. CW L-Lead Pos.',
    CrankSleeve: 'Crank Sleeve', ExistingWell: 'Existing Well', LastOilCheck: 'Last Oil Check',
    LastPMComment: 'Last PM Comment',
    StuffingBoxSizeType: 'Stuffing Box Size / Type', RodRotatorYN: 'Rod Rotator', BPRYN: 'BPR',
    OperationType: 'Operation Type', Priority: 'Priority', Description: 'Description',
    RequestedParams: 'Requested Parameters', CreatedBy: 'Created By', CreatedAt: 'Created At',
    UpdatedAt: 'Updated At', ClosedBy: 'Closed By', ClosedAt: 'Closed At', CloseNotes: 'Close Notes',
    detail_issue: 'Detail / Issue', action_taken: 'Action Taken',
    // daily
    description: 'Description', summary: 'Summary', job: 'Job', job_category: 'Category',
    sub_category: 'Sub-category', action_remark: 'Action / Remark', motor_sn: 'Motor S/N',
    su_sn: 'SU S/N', motherboard_sn: 'Motherboard S/N', crew_member: 'Crew',
    technician: 'Technician', cond: 'Condition', manf: 'Manufacturer', manf_sn: 'Manf. / S/N',
    ws_item: 'Item', est_gain_bopd: 'Est. Gain (BOPD)', last_run_date: 'Last Run Date',
    target_run_date: 'Target Run Date', wo_operation: 'W/O Operation', spm: 'SPM',
    activity_date: 'Activity Date', waiting_on: 'Waiting On', oil_gain: 'Oil Gain',
    rig_name: 'Rig', item_size: 'Item Size',
  };

  const LONG_KEYS = new Set([
    'notes', 'note', 'comments', 'general_comments', 'general_notes', 'comments_notes',
    'wear_comments', 'description', 'summary', 'action_remark', 'Notes', 'CommentsHistory',
    'tac_unset_reason1', 'tac_unset_reason2', 'tac_unset_reason3', 'well_failure_reason', 'job',
    'LastPMComment', 'Description', 'CloseNotes', 'detail_issue', 'action_taken',
  ]);

  const WORKOVER_GROUPS = [
    ['Timing & Rig', ['sd_date', 'wo_date', 'well_lifetime', 'well_status', 'wo_reason', 'rig_name_rods', 'rig_name_tbg', 'supervisor', 'foreman']],
    ['Weights & Overpull', ['tblock_wt_rod', 'tblock_wt_tbg', 'cal_rod_string_wt', 'matched', 'cal_over_pull', 'act_over_pull', 'pump_unset', 'back_off']],
    ['Operating Conditions', ['well_speed', 'sl', 'wc', 'cl_ppm', 'temperature_f', 'h2s_ppm', 'scale_presence', 'rod_rotator_status', 'kth_slips_status', 'polished_rod_status']],
    ['Pressure & Integrity Tests', ['first_pt_result', 'pressure_dropped_from', 'pressure_dropped_to', 'within_minutes', 'msv_test', 'msv_test_result', 'psn_ring_test', 'norm_readings_from', 'norm_readings_to', 'norm_status', 'pulled_sand_screen', 'pulled_dhp_test']],
    ['TAC & Failure Analysis', ['tac_status', 'pulled_tac_status', 'tac_unset_trial', 'tac_unset_method', 'tac_unset_reason1', 'tac_unset_reason2', 'tac_unset_reason3', 'well_failure_reason', 'pump_failure_type', 'tbg_failure_type', 'defected_tbg_no', 'tbg_failure_depth', 'rod_failure_type', 'parted_rod_no_from_surface', 'parted_rod_size', 'parted_rod_grade', 'part_depth']],
    ['Comments & Notes', ['wear_comments', 'general_notes', 'general_comments', 'comments', 'notes']],
  ];

  const TUBING_GROUPS = [
    ['Key Depths', ['orkb', 'sn_depth', 'tac_depth', 'top_perf_depth', 'bot_perf_depth', 'pbtd', 'wleg_depth', 'bullplug_depth', 'nipple_depth', 'hall_phl_hyd_pkr_depth']],
    ['Rig, Flange & Tension', ['rih_tbg_rig', 'tbg_rih_rig_block', 'completion_type', 'kth_flange_size', 'kth_flange_type', 'distance_under_collar_x', 'tbg_stretch', 'tac_overpull', 'weight_indicator_start', 'weight_indicator_end']],
    ['Lifecycle', ['tbg_start_date', 'tbg_failure_date', 'tbg_lifetime']],
  ];

  const PUMP_GROUPS = [
    ['Pump Identity', ['pump_sn', 'pump_designation', 'vendor', 'pump_size', 'pump_type', 'pump_cond', 'pump_length', 'barrel_length', 'extension']],
    ['Valves & Trim', ['sv', 'dsv', 'tv', 'dtv', 'open_plunger', 'plug_seat', 'plunger_clearance']],
    ['Lifecycle', ['start_date', 'failure_date', 'pump_lifetime']],
  ];

  const SURFACE_UNIT_GROUPS = [
    ['Operating Parameters', ['Status', 'RunningMode', 'Area', 'UnitSize', 'UnitManufacturer', 'UnitSN', 'StrokeLength', 'SPM', 'PumpSize', 'DefectedSLHoles', 'DefectedSLPositions', 'RemainingDays']],
    ['Motor & Drive', ['MotorManufacturer', 'MotorSN', 'MotorHP', 'Power', 'MotorVBeltsLastChangeDate', 'VBeltsLifetimeMonths', 'CrankSleeve']],
    ['Counterweights & Balance', ['NeedBalance', 'CW_RLead_LLag_Type', 'CW_RLead_LLag_Pos', 'CW_LLead_RLag_Type', 'CW_LLead_RLag_Pos', 'ReqCW_RLead_LLag_Type', 'ReqCW_RLead_LLag_Pos', 'ReqCW_LLead_RLag_Type', 'ReqCW_LLead_RLag_Pos', 'AmpUpDownStroke', 'AmpDownUpStroke', 'GearBoxLoadingExisting', 'GearBoxLoadingInBalance']],
    ['Wellhead & Controls', ['KTHFlangeSize', 'StuffingBoxSize', 'StuffingBoxManufacturer', 'RodRotator', 'RodRotatorManufacturer', 'PolishedRodLubricator', 'BPRValve', 'PressSwitch', 'VibSwitch', 'SAMControllerStatus', 'ControlPanelType', 'ControlPanelStatus', 'GroundWireStatus', 'DisconnectPanelFuse', 'LOTOLockNo', 'FLType', 'GratingStatus']],
    ['Survey & Last Card', ['LastCardDate', 'LastSurveyDate', 'LastRodSection', 'RodGrade', 'Cond', 'SNDepth', 'TopPerfDepth', 'EndOfEnteringDepth', 'WellNameWritten', 'LastUpdated']],
    ['Notes', ['Notes']],
  ];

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
    ['coup_pseat', 'Coupling / Plug Seat'], ['plunger', 'Plunger'], ['vrod', 'Valve Rod'],
    ['vrodbushing', 'Valve Rod Bushing'], ['vrodnut', 'Valve Rod Bushing Nut'],
    ['oplunger', 'Open Plunger Cage'], ['tv', 'TV Closed Cage'], ['dtv', 'DTV Closed Cage'],
    ['tvpseat', 'TV Plug Seat'], ['hdownbush', 'Bushing'], ['mandrel', 'Mandrel'],
    ['sleeve', 'Sleeve'], ['hdownring', 'Seating Ring'],
  ];

  // ------------------------------------------------------------------ helpers
  function humanize(key) {
    const s = String(key).replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim();
    return s.charAt(0).toUpperCase() + s.slice(1);
  }
  function labelFor(key) {
    return LABELS[key] || humanize(key);
  }
  function esc(value) {
    return String(value).replace(/[&<>"']/g, (c) => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
    ));
  }
  function highlightText(text, query) {
    const raw = String(text === null || text === undefined ? '' : text);
    const q = (query || '').trim();
    if (!q) return esc(raw);
    const escapedQ = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(escapedQ, 'ig');
    let out = '';
    let last = 0;
    let m;
    while ((m = re.exec(raw)) !== null) {
      if (m[0].length === 0) break;
      out += esc(raw.slice(last, m.index)) + '<mark>' + esc(m[0]) + '</mark>';
      last = m.index + m[0].length;
    }
    return out + esc(raw.slice(last));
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
  function isNumericCol(rows, col) {
    let seen = 0;
    let nums = 0;
    for (const r of rows) {
      const v = r[col];
      if (v === null || v === undefined || v === '' || v === '-') continue;
      seen++;
      if (typeof v === 'number' || /^-?\d+(?:\.\d+)?$/.test(String(v).trim())) nums++;
    }
    return seen > 0 && nums / seen >= 0.7;
  }
  function statusClass(val) {
    const s = String(val || '').trim().toUpperCase();
    if (!s || s === '-' || s === '—') return 'st-muted';
    if (s === 'RUN' || s === 'ACTIVE' || s === 'GOOD' || s === 'OK' || s === 'HOLD' || s === 'A' || s === 'NORMAL' || s === 'NEW') return 'st-ok';
    if (s.includes('SI/WO') || s.includes('SLIGHT') || s.includes('WARN') || s.includes('INTERMITTENT') || s.includes('FAIR') || s.includes('WORN') || s === 'HIGH WC') return 'st-warn';
    if (s.includes('FAIL') || s.includes('DEFECT') || s.includes('JUNK') || s.includes('LEAK') || s.includes('CRACK') || s.includes('PART') || s.includes('BAD') || s.includes('STUCK') || s === 'SEVERE') return 'st-bad';
    if (s.startsWith('SI') || s === 'IDLE') return 'st-warn';
    return '';
  }
  function fmtVal(v, colorize) {
    if (v === null || v === undefined || v === '') return '<span class="muted">—</span>';
    if (typeof v === 'object') return esc(JSON.stringify(v));
    const txt = esc(String(v));
    if (colorize) {
      const cls = statusClass(v);
      if (cls && cls !== 'st-muted') return '<span class="st-text ' + cls + '">' + txt + '</span>';
    }
    return txt;
  }
  function monthLabel(dateStr) {
    const m = String(dateStr || '').match(/^(\d{4})-(\d{2})/);
    if (!m) return 'Undated';
    const idx = parseInt(m[2], 10) - 1;
    return (MONTHS[idx] || m[2]) + ' ' + m[1];
  }
  function hasValue(v) {
    return v !== null && v !== undefined && String(v).trim() !== '';
  }

  // ------------------------------------------------------------------ rendering primitives
  function kvGrid(obj, colorKeys) {
    const entries = Object.entries(obj || {}).filter(([, v]) => hasValue(v));
    if (!entries.length) return '';
    return '<div class="kv">' + entries.map(([k, v]) => {
      const s = (v !== null && typeof v === 'object') ? JSON.stringify(v) : String(v);
      const long = LONG_KEYS.has(k) || s.length > 85;
      const isNum = typeof v === 'number' || (s.length <= 24 && /^-?\d+(?:\.\d+)?$/.test(s.trim()));
      const shouldColor = colorKeys && colorKeys.has(k);
      return '<div class="kv-item' + (long ? ' kv-long' : '') + '">' +
        '<div class="kv-label">' + esc(labelFor(k)) + '</div>' +
        '<div class="kv-value' + (isNum ? ' num' : '') + '">' + fmtVal(v, shouldColor) + '</div></div>';
    }).join('') + '</div>';
  }

  function groupedKv(obj, groups, colorKeys) {
    if (!obj || typeof obj !== 'object') return '';
    const used = new Set();
    let html = '';
    groups.forEach(([title, keys]) => {
      const subset = {};
      keys.forEach((k) => {
        if (k in obj && hasValue(obj[k])) {
          subset[k] = obj[k];
          used.add(k);
        }
      });
      if (Object.keys(subset).length) {
        html += '<div class="group-block"><div class="group-title">' + esc(title) + '</div>' +
          kvGrid(subset, colorKeys) + '</div>';
      }
    });
    const rest = {};
    Object.keys(obj).forEach((k) => {
      if (!used.has(k) && hasValue(obj[k])) rest[k] = obj[k];
    });
    if (Object.keys(rest).length) {
      html += '<div class="group-block"><div class="group-title">' + (html ? 'Additional Details' : 'Details') + '</div>' +
        kvGrid(rest, colorKeys) + '</div>';
    }
    return html;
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
    const numCols = new Set(cols.filter((c) => isNumericCol(rows, c)));
    return '<div class="table-wrap"><table class="dt"><thead><tr>' +
      cols.map((c) => '<th' + (numCols.has(c) ? ' class="num-col"' : '') + '>' + esc(labelFor(c)) + '</th>').join('') +
      '</tr></thead><tbody>' +
      rows.map((r) => '<tr>' + cols.map((c) => {
        const cls = numCols.has(c) ? ' class="num-col"' : '';
        const colorize = c.includes('cond') || c.includes('status') || c === 'coupling' || c === 'wear_rate';
        return '<td' + cls + '>' + (c in r ? fmtVal(r[c], colorize) : '<span class="muted">—</span>') + '</td>';
      }).join('') + '</tr>').join('') +
      '</tbody></table></div>';
  }

  function tableBlock(rows, preferred) {
    if (!rows || !rows.length) return '';
    return '<div class="tbl-block"><div class="table-count">' + rows.length + ' row' + (rows.length > 1 ? 's' : '') + '</div>' +
      dataTable(rows, preferred) + '</div>';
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
      throw new Error('This browser cannot decompress the snapshot. Please open it in a recent Chrome, Edge, or Safari.');
    }
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    const buf = await new Response(stream).arrayBuffer();
    return new Uint8Array(buf);
  }

  async function decryptEnvelope(env, passphrase) {
    if (!window.crypto || !window.crypto.subtle) {
      throw new Error('Browser encryption is not available here. Open the app over HTTPS or localhost.');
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
      throw new Error('Could not load the snapshot. Connect once online to cache it for offline use.');
    }
    if (!resp.ok) throw new Error('Could not load the snapshot (HTTP ' + resp.status + ').');
    try {
      return await resp.json();
    } catch (e) {
      throw new Error('The snapshot file could not be read.');
    }
  }

  // ------------------------------------------------------------------ PWA install & offline
  function isStandalone() {
    return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  }
  function isIOS() {
    return /iphone|ipad|ipod/i.test(window.navigator.userAgent || '');
  }
  function isAndroid() {
    return /android/i.test(window.navigator.userAgent || '');
  }
  function updateInstallUI() {
    const installed = isStandalone();
    if (installed) {
      installBtn.hidden = true;
      lockInstallWrap.hidden = true;
      return;
    }
    const show = Boolean(state.deferredInstall) || isIOS() || isAndroid();
    installBtn.hidden = !show;
    lockInstallWrap.hidden = !show;
  }
  function openInstallGuide() {
    let steps = [];
    if (isIOS()) {
      steps = [
        'Open this page in <strong>Safari</strong> on your iPhone or iPad.',
        'Tap the <strong>Share</strong> button (square with arrow pointing up) at the bottom of Safari.',
        'Scroll down and tap <strong>Add to Home Screen</strong>, then confirm <strong>Add</strong>.',
      ];
    } else if (isAndroid()) {
      steps = [
        'Tap the <strong>menu icon</strong> (three dots) in Chrome or Edge.',
        'Select <strong>Install app</strong> or <strong>Add to Home screen</strong>.',
        'Confirm to place the <strong>SR Database</strong> icon on your home screen.',
      ];
    } else {
      steps = [
        'Open the browser menu or click the install icon in the address bar.',
        'Choose <strong>Install SR Database</strong> to run it in its own app window.',
      ];
    }
    installSteps.innerHTML = steps.map((txt, i) => (
      '<div class="install-step"><span class="step-num">' + (i + 1) + '</span><span>' + txt + '</span></div>'
    )).join('');
    installModal.hidden = false;
  }
  async function handleInstallClick() {
    if (state.deferredInstall) {
      state.deferredInstall.prompt();
      try {
        const choice = await state.deferredInstall.userChoice;
        if (choice && choice.outcome === 'accepted') state.deferredInstall = null;
      } catch (e) { /* ignored */ }
      updateInstallUI();
      return;
    }
    openInstallGuide();
  }
  function updateOfflineStatus() {
    const el = offlineLabel || $('#offlineLabel');
    if (el) el.hidden = navigator.onLine !== false;
  }

  async function checkForSnapshotUpdate() {
    if (navigator.onLine === false) return;
    try {
      const prev = state.meta && state.meta.generated_at;
      const resp = await fetch(META_URL, { cache: 'no-store' });
      if (!resp.ok) return;
      const latest = await resp.json();
      state.meta = latest;
      renderLockMeta();
      // If a newer snapshot arrived while online, silently warm the offline cache
      if (prev && latest && latest.generated_at && latest.generated_at !== prev) {
        fetch(SNAPSHOT_URL, { cache: 'no-store' }).catch(() => { /* retry next time online */ });
      }
    } catch (e) { /* offline — keep using cached encrypted snapshot */ }
  }

  // ------------------------------------------------------------------ lock screen
  function renderLockMeta() {
    const g = state.meta && state.meta.generated_at;
    const w = state.meta && state.meta.wells;
    const parts = [];
    if (g) parts.push('Snapshot updated <strong>' + esc(g) + '</strong>');
    if (w) parts.push(Number(w).toLocaleString() + ' wells');
    lockMeta.innerHTML = parts.length ? parts.join(' · ') : 'Decryption runs strictly on your device';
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
    unlockBtn.textContent = busy ? 'Decrypting…' : 'Unlock Snapshot';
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
      onUnlocked(data, pw);
    } catch (err) {
      if (fromSession) sessionStorage.removeItem(PW_SESSION_KEY);
      if (err && err.code === 'BAD_PASSPHRASE' && !fromSession) passInput.select();
      showLockMsg((err && err.message) || 'Could not unlock the snapshot.');
    } finally {
      setUnlocking(false);
    }
  }

  function buildFleetStats(wells, meta) {
    const areas = new Map();
    const statuses = new Map();
    let withRuns = 0;
    let totalRuns = 0;
    let withSurface = 0;
    let activeRun = 0;
    let siWo = 0;
    let dailyTotal = 0;

    wells.forEach((w) => {
      if (w.runs && w.runs.length) { withRuns++; totalRuns += w.runs.length; }
      if (w._hasSurface) withSurface++;
      if (w._area) areas.set(w._area, (areas.get(w._area) || 0) + 1);
      if (w._status) {
        statuses.set(w._status, (statuses.get(w._status) || 0) + 1);
        const st = w._status.toUpperCase();
        if (st === 'RUN') activeRun++;
        else if (st.includes('SI/WO')) siWo++;
      }
      dailyTotal += w._dailyCount || 0;
    });

    const sortedAreas = Array.from(areas.entries()).sort((a, b) => b[1] - a[1]);
    const sortedStatuses = Array.from(statuses.entries()).sort((a, b) => b[1] - a[1]);

    return {
      totalWells: wells.length,
      mainWells: (meta.counts && meta.counts.wells) || wells.length,
      withRuns,
      totalRuns,
      withSurface,
      activeRun,
      siWo,
      dailyTotal,
      areas: sortedAreas,
      statuses: sortedStatuses,
      generatedAt: meta.generated_at || '',
    };
  }

  function onUnlocked(data, pw) {
    state.envelope = null;
    state.data = data;
    state.dailyCache = new Map();

    const wells = data.wells.slice().sort((a, b) => cmpNames(a.name, b.name));
    wells.forEach((w) => {
      w._norm = normWell(w.name);
      const wu = (w.surface && w.surface.well_unit) || null;
      const unit = (w.surface && w.surface.unit) || null;
      w._area = (wu && wu.Area) || (unit && unit.Area) || '';
      w._status = (wu && wu.Status) || (unit && unit.Status) || '';
      w._unitId = (wu && wu.UnitSN) || (unit && unit.UnitID) || '';
      w._unitSize = (wu && wu.UnitSize) || (unit && unit.UnitSize) || '';
      w._hasSurface = Boolean(w.surface && Object.keys(w.surface).length);
      w._hay = [w.name, w._norm, w._area, w._status, w._unitId, w._unitSize].join(' ').toLowerCase();
      let n = 0;
      let latest = '';
      if (w.daily) {
        Object.values(w.daily).forEach((arr) => {
          if (!Array.isArray(arr)) return;
          n += arr.length;
          for (let i = 0; i < arr.length; i++) {
            const d = arr[i] && arr[i].report_date;
            if (d && d > latest) latest = d;
          }
        });
      }
      w._dailyCount = n;
      w._latestDaily = latest;
    });

    state.wells = wells;
    state.byName = new Map(wells.map((w) => [w.name, w]));
    state.fleetStats = buildFleetStats(wells, data.meta || {});
    state.selected = null;
    state.selectedName = null;
    state.search = '';
    state.dirFilter = 'all';
    state.area = '';
    wellSearch.value = '';
    clearSearchBtn.hidden = true;

    // Populate Area dropdown
    areaFilter.innerHTML = '<option value="">All areas</option>' +
      state.fleetStats.areas.map(([name, cnt]) => (
        '<option value="' + esc(name) + '">' + esc(name) + ' (' + cnt + ')</option>'
      )).join('');

    if (rememberChk.checked) {
      try { sessionStorage.setItem(PW_SESSION_KEY, pw); } catch (e) { /* private mode */ }
    } else {
      sessionStorage.removeItem(PW_SESSION_KEY);
    }
    passInput.value = '';

    const fs = state.fleetStats;
    topMeta.innerHTML = 'Updated <strong>' + esc(fs.generatedAt) + '</strong> · ' +
      fs.totalWells.toLocaleString() + ' wells · ' +
      fs.dailyTotal.toLocaleString() + ' daily logs';

    lockBtn.hidden = false;
    lockView.hidden = true;
    appView.hidden = false;
    appView.classList.remove('mobile-detail');
    mobileNav.hidden = true;

    syncDirFilterBtns();
    renderFleetOverview();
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
    state.fleetStats = null;
    state.dailyCache = new Map();
    state.selected = null;
    state.selectedName = null;
    state.dailyFilter = 'all';
    state.dailyQuery = '';
    state.dailyLimit = DAILY_PAGE;
    state.search = '';
    state.dirFilter = 'all';
    state.area = '';
    wellList.innerHTML = '';
    detailEl.innerHTML = '';
    detailEl.hidden = true;
    emptyEl.innerHTML = '';
    emptyEl.hidden = false;
    wellCount.textContent = '';
    wellSearch.value = '';
    topMeta.innerHTML = '';
    lockBtn.hidden = true;
    mobileNav.hidden = true;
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

  // ------------------------------------------------------------------ fleet overview (empty state)
  function renderFleetOverview() {
    const fs = state.fleetStats;
    if (!fs) return;
    const maxArea = fs.areas.length ? fs.areas[0][1] : 1;

    const areasHtml = fs.areas.slice(0, 8).map(([area, count]) => {
      const pct = Math.max(4, Math.round((count / maxArea) * 100));
      return '<button type="button" class="area-bar-btn" data-action="pick-area" data-area="' + esc(area) + '">' +
        '<span class="area-bar-name">' + esc(area) + '</span>' +
        '<span class="area-bar-track"><span class="area-bar-fill" style="width:' + pct + '%"></span></span>' +
        '<span class="area-bar-count">' + count + '</span></button>';
    }).join('');

    const statusHtml = fs.statuses.map(([st, count]) => {
      const cls = statusClass(st);
      return '<div class="status-row">' +
        '<span class="st-text ' + cls + '">' + esc(st) + '</span>' +
        '<span class="status-row-count">' + count.toLocaleString() + '</span></div>';
    }).join('');

    emptyEl.innerHTML =
      '<div class="fleet-hero">' +
        '<h1>Well Snapshot Overview</h1>' +
        '<p>Select any well from the directory on the left to inspect its downhole runs, rod string, wear profile, tubing depths, pump inspection, surface unit, and daily logs.</p>' +
      '</div>' +
      '<div class="kpi-strip">' +
        '<div class="kpi-card"><div class="kpi-label">Total Wells</div><div class="kpi-value">' + fs.totalWells.toLocaleString() + '</div><div class="kpi-sub">' + fs.mainWells.toLocaleString() + ' main · ' + (fs.totalWells - fs.mainWells).toLocaleString() + ' activity-only</div></div>' +
        '<div class="kpi-card"><div class="kpi-label">Wells with Runs</div><div class="kpi-value">' + fs.withRuns.toLocaleString() + '</div><div class="kpi-sub">' + fs.totalRuns.toLocaleString() + ' recorded runs</div></div>' +
        '<div class="kpi-card"><div class="kpi-label">Surface Units</div><div class="kpi-value">' + fs.withSurface.toLocaleString() + '</div><div class="kpi-sub">' + fs.activeRun + ' RUN · ' + fs.siWo + ' SI/WO</div></div>' +
        '<div class="kpi-card"><div class="kpi-label">Daily Records</div><div class="kpi-value">' + fs.dailyTotal.toLocaleString() + '</div><div class="kpi-sub">Updated ' + esc(fs.generatedAt) + '</div></div>' +
      '</div>' +
      '<div class="fleet-grid">' +
        '<div class="panel-card"><div class="card-head"><h2>Wells by Area</h2><span class="card-sub">Click to filter</span></div><div class="area-bars">' + (areasHtml || '<div class="muted">No area data</div>') + '</div></div>' +
        '<div class="panel-card"><div class="card-head"><h2>Surface Unit Status</h2><span class="card-sub">' + fs.withSurface + ' tracked</span></div><div class="status-list">' + (statusHtml || '<div class="muted">No status data</div>') + '</div></div>' +
      '</div>';
  }

  // ------------------------------------------------------------------ well list & filters
  function syncDirFilterBtns() {
    $$('[data-action="dir-filter"]', dirFilters).forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.filter === state.dirFilter);
    });
    areaFilter.value = state.area;
  }

  function renderWellList() {
    const q = state.search.trim();
    const ql = q.toLowerCase();
    const nq = normWell(q);
    const f = state.dirFilter;
    const area = state.area;

    let items = state.wells;
    if (f !== 'all' || area) {
      items = items.filter((w) => {
        if (area && w._area !== area) return false;
        if (f === 'runs' && !(w.runs && w.runs.length)) return false;
        if (f === 'surface' && !w._hasSurface) return false;
        if (f === 'run-status' && w._status.toUpperCase() !== 'RUN') return false;
        if (f === 'siwo' && !w._status.toUpperCase().includes('SI/WO')) return false;
        return true;
      });
    }

    if (q) {
      const scored = [];
      for (const w of items) {
        const nl = w.name.toLowerCase();
        let rank = -1;
        if (nl === ql || (nq && w._norm === nq)) rank = 0;
        else if (nl.startsWith(ql) || (nq && w._norm.startsWith(nq))) rank = 1;
        else if (nl.includes(ql) || (nq && w._norm.includes(nq))) rank = 2;
        else if (w._hay.includes(ql)) rank = 3;
        if (rank >= 0) scored.push([rank, w]);
      }
      scored.sort((a, b) => (a[0] - b[0]) || cmpNames(a[1].name, b[1].name));
      items = scored.map((x) => x[1]);
    }

    state.filtered = items;
    const filtered = Boolean(q || f !== 'all' || area);
    wellCount.textContent = filtered
      ? (items.length.toLocaleString() + ' of ' + state.wells.length.toLocaleString())
      : (state.wells.length.toLocaleString() + ' wells');

    if (!items.length) {
      wellList.innerHTML = '<div class="no-results">No wells match your current search or filter.</div>';
      return;
    }

    const shown = items.slice(0, LIST_LIMIT);
    let html = shown.map((w) => {
      const bits = [];
      if (w._area) bits.push(w._area);
      if (w.runs && w.runs.length) bits.push(w.runs.length + ' run' + (w.runs.length > 1 ? 's' : ''));
      if (w._dailyCount) bits.push(w._dailyCount + ' daily');
      if (!bits.length) bits.push(w.kind === 'extra' ? 'Activity only' : 'Profile');
      const active = w.name === state.selectedName ? ' active' : '';
      const stCls = statusClass(w._status);
      const rightLabel = w._status
        ? '<span class="st-text ' + stCls + '">' + esc(w._status) + '</span>'
        : (w.kind === 'extra' ? '<span class="muted">Activity</span>' : '');
      return '<button type="button" role="option" class="well-item' + active + '" data-action="well" data-name="' + esc(w.name) + '">' +
        '<span class="well-item-main">' +
          '<span class="wname">' + esc(w.name) + '</span>' +
          '<span class="wsub">' + esc(bits.join(' · ')) + '</span>' +
        '</span>' +
        '<span class="well-item-right">' + rightLabel +
          '<svg class="w-chev" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"></path></svg>' +
        '</span></button>';
    }).join('');
    if (items.length > LIST_LIMIT) {
      html += '<div class="no-results">Showing first ' + LIST_LIMIT + ' wells. Type to narrow further.</div>';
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

  function resetDailyState() {
    state.dailyFilter = 'all';
    state.dailyQuery = '';
    state.dailyLimit = DAILY_PAGE;
  }

  function syncMobileNav() {
    if (!state.selected) {
      mobileNav.hidden = true;
      return;
    }
    mobileNav.hidden = false;
    $$('.mnav-btn', mobileNav).forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.mnav === state.tab);
    });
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
      mobileNav.hidden = true;
      document.title = 'SR Database — Well Snapshot';
      markActive();
      return;
    }
    const well = state.byName.get(route.name);
    const valid = ['overview', 'runs', 'surface', 'daily'];
    const tab = valid.includes(route.tab) ? route.tab : 'overview';
    const changed = state.selectedName !== well.name;
    state.selected = well;
    state.selectedName = well.name;
    if (changed) {
      resetDailyState();
      state.runFilter = 'all';
    }
    state.tab = tab;
    if (!route.tab) {
      history.replaceState(null, '', '#/well/' + encodeURIComponent(well.name) + '/' + tab);
    }
    appView.classList.add('mobile-detail');
    emptyEl.hidden = true;
    detailEl.hidden = false;
    document.title = well.name + ' — SR Database';
    renderDetail(well);
    syncMobileNav();
    contentEl.scrollTop = 0;
    markActive();
  }

  function selectWellByName(name) {
    const target = '#/well/' + encodeURIComponent(name) + '/overview';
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
    syncMobileNav();
    renderTabPanel();
    contentEl.scrollTop = 0;
  }

  // ------------------------------------------------------------------ daily data cache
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

  // ------------------------------------------------------------------ detail shell
  function renderDetail(well) {
    const runs = well.runs || [];
    const dcache = dailyRecords(well);
    const metaParts = [];
    if (well._status) metaParts.push('<span class="st-text ' + statusClass(well._status) + '">' + esc(well._status) + '</span>');
    if (well._area) metaParts.push('Area ' + esc(well._area));
    if (well.kind === 'extra') metaParts.push('Activity-only record');
    metaParts.push(runs.length + ' run' + (runs.length !== 1 ? 's' : ''));
    metaParts.push(dcache.all.length.toLocaleString() + ' daily log' + (dcache.all.length !== 1 ? 's' : ''));
    if (well.created) metaParts.push('Added ' + esc(String(well.created).slice(0, 10)));

    const tabsHtml = TABS.map((t) => {
      const active = t.key === state.tab ? ' active' : '';
      let n = '';
      if (t.key === 'runs') n = '<span class="tab-n">' + runs.length + '</span>';
      else if (t.key === 'daily') n = '<span class="tab-n">' + dcache.all.length + '</span>';
      return '<button type="button" class="tab' + active + '" role="tab" data-action="tab" data-tab="' + t.key + '">' +
        esc(t.label) + n + '</button>';
    }).join('');

    detailEl.innerHTML =
      '<div class="detail-wrap">' +
        '<button type="button" class="btn btn-outline btn-sm back-btn" data-action="back">' +
          '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"></path></svg>' +
          'All Wells</button>' +
        '<div class="detail-head">' +
          '<div class="detail-title-row"><h1 class="detail-title">' + esc(well.name) + '</h1></div>' +
          '<div class="detail-meta-line">' + metaParts.join('<span class="meta-sep" aria-hidden="true">·</span>') + '</div>' +
          (well.notes ? '<div class="detail-notes"><strong>Notes:</strong> ' + esc(well.notes) + '</div>' : '') +
        '</div>' +
        '<div class="tabs" role="tablist">' + tabsHtml + '</div>' +
        '<div id="tabPanel"></div>' +
        '<div class="readonly-note">Read-only snapshot updated ' + esc((state.data && state.data.meta && state.data.meta.generated_at) || '') +
        ' · decrypted locally on this device</div>' +
      '</div>';

    renderTabPanel();
  }

  function renderTabPanel() {
    const panel = document.getElementById('tabPanel');
    const well = state.selected;
    if (!panel || !well) return;
    if (state.tab === 'overview') {
      panel.innerHTML = renderOverview(well);
    } else if (state.tab === 'runs') {
      panel.innerHTML = renderRuns(well);
    } else if (state.tab === 'surface') {
      panel.innerHTML = renderSurface(well);
    } else {
      panel.innerHTML = renderDailyPanel(well);
      renderDailyList();
    }
  }

  function getSortedRuns(well) {
    const runs = Array.isArray(well && well.runs) ? well.runs.slice() : [];
    runs.sort((a, b) => String((b && b.date) || '').localeCompare(String((a && a.date) || '')));
    return runs;
  }

  // ------------------------------------------------------------------ overview tab
  function renderOverview(well) {
    const runs = getSortedRuns(well);
    const latestRun = runs[0] || null;
    const wu = (well.surface && well.surface.well_unit) || null;
    const unit = (well.surface && well.surface.unit) || null;
    const dcache = dailyRecords(well);

    // 4-card KPI strip
    const stVal = well._status || (well.kind === 'extra' ? 'Activity only' : 'No unit');
    const stSub = well._area ? ('Area ' + well._area) : (wu && wu.RunningMode ? wu.RunningMode : '—');
    const stCls = statusClass(well._status);

    const runVal = latestRun ? (latestRun.date || 'No date') : 'No runs';
    const woLife = latestRun && latestRun.workover && latestRun.workover.well_lifetime;
    const runSub = latestRun
      ? ('Running Equipment' + (woLife ? ' · ' + woLife : ''))
      : 'No run history';

    const unitSize = (wu && wu.UnitSize) || (unit && unit.UnitSize) || '';
    const unitVal = unitSize || (latestRun && latestRun.pump && latestRun.pump.pump_size ? latestRun.pump.pump_size + ' Pump' : '—');
    const unitBits = [];
    if (wu && wu.StrokeLength) unitBits.push(wu.StrokeLength + '" SL');
    if (wu && wu.SPM) unitBits.push(wu.SPM + ' SPM');
    if (!unitBits.length && latestRun && latestRun.pump && latestRun.pump.pump_designation) unitBits.push(latestRun.pump.pump_designation);
    const unitSub = unitBits.join(' · ') || 'No operating speed';

    const dailyVal = dcache.all.length.toLocaleString();
    const dailySub = well._latestDaily ? ('Latest: ' + well._latestDaily) : 'No daily entries';

    let html = '<div class="kpi-strip">' +
      '<div class="kpi-card"><div class="kpi-label">Well Status</div><div class="kpi-value sm ' + stCls + '">' + esc(stVal) + '</div><div class="kpi-sub">' + esc(stSub) + '</div></div>' +
      '<div class="kpi-card' + (latestRun ? ' kpi-running' : '') + '"><div class="kpi-label">Running Equipment Date</div><div class="kpi-value sm mono">' + esc(runVal) + '</div><div class="kpi-sub">' + esc(runSub) + '</div></div>' +
      '<div class="kpi-card"><div class="kpi-label">Surface Unit / Pump</div><div class="kpi-value sm">' + esc(unitVal) + '</div><div class="kpi-sub">' + esc(unitSub) + '</div></div>' +
      '<div class="kpi-card"><div class="kpi-label">Daily Records</div><div class="kpi-value">' + esc(dailyVal) + '</div><div class="kpi-sub">' + esc(dailySub) + '</div></div>' +
    '</div>';

    // Two-column key summary (Pump → Tubing → Workover)
    const cards = [];
    if (latestRun) {
      const pmp = latestRun.pump || {};
      const tbg = latestRun.tubing || {};
      const wo = latestRun.workover || {};
      const summaryObj = {
        pump_size: pmp.pump_size,
        pump_designation: pmp.pump_designation,
        pump_sn: pmp.pump_sn,
        vendor: pmp.vendor,
        sn_depth: tbg.sn_depth,
        tac_depth: tbg.tac_depth,
        top_perf_depth: tbg.top_perf_depth,
        pbtd: tbg.pbtd,
        run_date: latestRun.date,
        well_lifetime: wo.well_lifetime,
        wo_reason: wo.wo_reason,
        well_failure_reason: wo.well_failure_reason,
        pump_failure_type: wo.pump_failure_type,
        wc: wo.wc,
        sl: wo.sl,
      };
      cards.push(
        '<div class="panel-card">' +
          '<div class="card-head"><h2>Running Equipment Summary</h2><button type="button" class="link-btn" data-action="tab" data-tab="runs">Open runs →</button></div>' +
          kvGrid(summaryObj, new Set(['well_status', 'pump_cond'])) +
        '</div>'
      );
    }

    if (wu || unit) {
      const sObj = {
        UnitID: (unit && unit.UnitID) || (wu && wu.UnitSN),
        UnitSize: (wu && wu.UnitSize) || (unit && unit.UnitSize),
        UnitManufacturer: wu && wu.UnitManufacturer,
        Status: (wu && wu.Status) || (unit && unit.Status),
        RunningMode: wu && wu.RunningMode,
        StrokeLength: wu && wu.StrokeLength,
        SPM: wu && wu.SPM,
        MotorHP: wu && wu.MotorHP,
        MotorSN: (wu && wu.MotorSN) || (unit && unit.MotorSN),
        LastCardDate: wu && wu.LastCardDate,
        LastSurveyDate: wu && wu.LastSurveyDate,
        LastPMDone: unit && unit.LastPMDone,
        RemainingDays: wu && wu.RemainingDays,
        NeedBalance: wu && wu.NeedBalance,
      };
      cards.push(
        '<div class="panel-card">' +
          '<div class="card-head"><h2>Surface Unit Snapshot</h2><button type="button" class="link-btn" data-action="tab" data-tab="surface">Open surface →</button></div>' +
          kvGrid(sObj, new Set(['Status', 'NeedBalance'])) +
        '</div>'
      );
    }

    if (cards.length) {
      html += '<div class="' + (cards.length === 2 ? 'grid-2 ov-gap' : 'stack ov-gap') + '">' + cards.join('') + '</div>';
    }

    if (dcache.all.length) {
      const recent = dcache.all.slice(0, 3);
      html += '<div class="panel-card">' +
        '<div class="card-head"><h2>Recent Daily Activity</h2><button type="button" class="link-btn" data-action="tab" data-tab="daily">View all ' + dcache.all.length + ' →</button></div>' +
        '<div class="day-list day-list-flush">' + recent.map((r) => dailyCard(r, '')).join('') + '</div>' +
      '</div>';
    } else if (!cards.length) {
      html += emptyPanel('No runs, surface unit, or daily activity records exist for this well.');
    }

    return html;
  }

  // ------------------------------------------------------------------ runs tab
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
      if (hasValue(cond) || hasValue(defect) || hasValue(fail)) {
        partRows.push([name, cond, defect, fail]);
      }
    });
    const extraRe = /^(sv|dsv|tv|dtv)_(ball_cond|seat_cond|ballseat_test|ballseat_comment)$/;
    Object.keys(insp).forEach((k) => {
      if (partKeys.has(k)) return;
      if (extraRe.test(k)) { extras[k] = insp[k]; return; }
      scalar[k] = insp[k];
    });
    let html = kvGrid(scalar, new Set(['pump_inspection_cond']));
    if (partRows.length) {
      html += '<div class="group-block"><div class="group-title">Part Conditions</div>' +
        '<div class="table-wrap"><table class="dt"><thead><tr><th>Pump Part</th><th>Condition</th><th>Defect</th><th>Apparent Failure</th></tr></thead><tbody>' +
        partRows.map((r) => '<tr><td><strong>' + esc(r[0]) + '</strong></td><td>' + fmtVal(r[1], true) + '</td><td>' + fmtVal(r[2], true) + '</td><td>' + fmtVal(r[3]) + '</td></tr>').join('') +
        '</tbody></table></div></div>';
    }
    if (Object.keys(extras).length) {
      const colorSet = new Set(Object.keys(extras).filter((k) => k.endsWith('_cond') || k.endsWith('_test')));
      html += '<div class="group-block"><div class="group-title">Valve Ball / Seat Tests</div>' + kvGrid(extras, colorSet) + '</div>';
    }
    return html;
  }

  function renderRunSectionCard(key, title, inner, sub) {
    return '<div class="run-sec sec-' + key + '">' +
      '<div class="run-sec-head">' +
        '<h3 class="sec-head eq-' + key + '">' + esc(title) +
          (sub ? ' <span class="sec-sub">' + esc(sub) + '</span>' : '') +
        '</h3>' +
      '</div>' +
      '<div class="run-sec-body">' + inner + '</div>' +
    '</div>';
  }

  function renderRun(run, idx) {
    const f = state.runFilter;
    const isCurrent = idx === 0;
    const themeCls = isCurrent ? 'run-theme-current' : ('run-theme-' + (((idx - 1) % 5) + 1));

    const parts = [];
    if (run.pump || run.pump_intake) parts.push('<span class="eq-pump">Pump</span>');
    if (run.rod || run.rod_items) parts.push('<span class="eq-rods">Rods</span>');
    if (run.tubing || run.tubing_items) parts.push('<span class="eq-tubing">Tubing</span>');
    if (run.workover) parts.push('<span class="eq-workover">Workover</span>');
    if (run.wear || run.wear_intervals) parts.push('<span class="eq-wear">Wear</span>');
    if (run.pump_inspection) parts.push('<span class="eq-inspection">Inspection</span>');
    if (run.teardown_photos && run.teardown_photos.length) parts.push('<span class="muted">Photos</span>');

    const metaParts = [];
    if (run.workover && run.workover.wo_reason) metaParts.push(esc(run.workover.wo_reason));
    if (run.workover && run.workover.well_lifetime) metaParts.push('Life: ' + esc(run.workover.well_lifetime));
    const metaHtml = metaParts.concat(parts).join(' <span class="meta-sep" aria-hidden="true">·</span> ');

    const showSec = (key) => (f === 'all' || f === key);
    let body = '';
    if (run.notes) body += '<div class="run-notes"><strong>Run notes:</strong> ' + esc(run.notes) + '</div>';

    // Priority order: Pump → Rods → Tubing → Workover → Wear → Inspection
    if ((run.pump || run.pump_intake) && showSec('pump')) {
      body += renderRunSectionCard(
        'pump',
        'Pump',
        groupedKv(run.pump, PUMP_GROUPS, new Set(['pump_cond'])) + tableBlock(run.pump_intake, PUMP_INTAKE_COLS)
      );
    }
    if ((run.rod || run.rod_items) && showSec('rods')) {
      body += renderRunSectionCard(
        'rods',
        'Rod String',
        kvGrid(run.rod) + tableBlock(run.rod_items, ROD_ITEM_COLS)
      );
    }
    if ((run.tubing || run.tubing_items) && showSec('tubing')) {
      body += renderRunSectionCard(
        'tubing',
        'Tubing String',
        groupedKv(run.tubing, TUBING_GROUPS) + tableBlock(run.tubing_items, TUBING_COLS)
      );
    }
    if (run.workover && showSec('workover')) {
      body += renderRunSectionCard(
        'workover',
        'Workover',
        groupedKv(run.workover, WORKOVER_GROUPS, new Set(['well_status', 'first_pt_result', 'msv_test_result', 'norm_status', 'matched', 'pump_unset', 'back_off']))
      );
    }
    if ((run.wear || run.wear_intervals) && showSec('wear')) {
      body += renderRunSectionCard(
        'wear',
        'Wear Inspection',
        kvGrid(run.wear) + tableBlock(run.wear_intervals, WEAR_COLS)
      );
    }
    if (run.pump_inspection && showSec('inspection')) {
      body += renderRunSectionCard(
        'inspection',
        'Pump Teardown Inspection',
        inspectionHtml(run.pump_inspection)
      );
    }
    if (run.teardown_photos && run.teardown_photos.length && showSec('inspection')) {
      body += renderRunSectionCard(
        'inspection',
        'Teardown Photos',
        tableBlock(run.teardown_photos, PHOTO_COLS),
        'metadata only'
      );
    }
    if (!body) {
      body = '<div class="muted" style="padding:10px 0">' +
        (f === 'all' ? 'No equipment details recorded for this run.' : 'No ' + esc(f) + ' section recorded in this run.') +
      '</div>';
    }

    return '<details class="run ' + themeCls + '"' + (isCurrent || f !== 'all' ? ' open' : '') + '>' +
      '<summary>' +
        '<div class="run-sum-left">' +
          '<div class="run-date-row">' +
            '<span class="run-date">Run · ' + esc(run.date || 'No date') + '</span>' +
            (isCurrent ? '<span class="run-current-tag">Running Equipment</span>' : '') +
          '</div>' +
          '<span class="run-meta-line">' + metaHtml + '</span>' +
        '</div>' +
        '<span class="run-chev" aria-hidden="true">▼</span>' +
      '</summary>' +
      '<div class="run-body">' + body + '</div></details>';
  }

  function renderRuns(well) {
    const runs = getSortedRuns(well);
    if (!runs.length) {
      return emptyPanel('No runs, workover, rod string, tubing, pump, or teardown records for this well.');
    }
    const secButtons = [
      ['all', 'All sections'],
      ['pump', 'Pump'],
      ['rods', 'Rods'],
      ['tubing', 'Tubing'],
      ['workover', 'Workover'],
      ['wear', 'Wear'],
      ['inspection', 'Inspection'],
    ];
    const subnav = '<div class="run-subnav" role="group" aria-label="Filter run sections">' +
      secButtons.map(([key, label]) => (
        '<button type="button" class="seg-btn' + (state.runFilter === key ? ' active eq-act-' + key : '') + '" data-action="run-filter" data-filter="' + key + '">' + esc(label) + '</button>'
      )).join('') + '</div>';

    const toolbar = '<div class="runs-toolbar">' +
      '<span class="runs-toolbar-info">' + runs.length + ' run' + (runs.length !== 1 ? 's' : '') + ' · <span class="run-legend-current">Green = Running Equipment</span></span>' +
      (runs.length > 1
        ? '<div class="runs-toolbar-btns"><button type="button" class="btn btn-outline btn-sm" data-action="expand-runs">Expand all</button><button type="button" class="btn btn-outline btn-sm" data-action="collapse-runs">Collapse all</button></div>'
        : '') +
    '</div>';

    return subnav + toolbar + runs.map((run, idx) => renderRun(run, idx)).join('');
  }

  // ------------------------------------------------------------------ surface tab
  function renderSurface(well) {
    const s = well.surface;
    if (!s || !Object.keys(s).length) {
      return emptyPanel('No surface unit, movements, or RIW data recorded for this well.');
    }
    const left = [];
    const right = [];
    if (s.well_unit) {
      left.push(
        '<div class="panel-card"><div class="card-head"><h2>Surface Unit on Well</h2></div>' +
          groupedKv(s.well_unit, SURFACE_UNIT_GROUPS, new Set(['Status', 'NeedBalance', 'Cond', 'SAMControllerStatus', 'ControlPanelStatus', 'GroundWireStatus'])) +
        '</div>'
      );
    }
    if (s.unit) {
      right.push(
        '<div class="panel-card"><div class="card-head"><h2>Unit Asset Record</h2></div>' +
          kvGrid(s.unit, new Set(['Status', 'IsSold'])) +
        '</div>'
      );
    }
    if (s.movements && s.movements.length) {
      right.push(
        '<div class="panel-card"><div class="card-head"><h2>Unit Movements</h2><span class="card-sub">' + s.movements.length + ' record' + (s.movements.length !== 1 ? 's' : '') + '</span></div>' +
          dataTable(s.movements, MOVEMENT_COLS) +
        '</div>'
      );
    }
    if (s.riw && s.riw.length) {
      right.push(
        '<div class="panel-card"><div class="card-head"><h2>RIW Rods</h2><span class="card-sub">' + s.riw.length + ' record' + (s.riw.length !== 1 ? 's' : '') + '</span></div>' +
          dataTable(s.riw, RIW_COLS) +
        '</div>'
      );
    }
    if (s.waiting_ops && s.waiting_ops.length) {
      right.push(
        '<div class="panel-card"><div class="card-head"><h2>Waiting Operations</h2><span class="card-sub">' + s.waiting_ops.length + '</span></div>' +
          s.waiting_ops.map((o) => '<div class="group-block">' + kvGrid(o) + '</div>').join('') +
        '</div>'
      );
    }
    if (left.length && right.length) {
      return '<div class="grid-2"><div class="stack">' + left.join('') + '</div><div class="stack">' + right.join('') + '</div></div>';
    }
    return '<div class="stack">' + left.concat(right).join('') + '</div>';
  }

  // ------------------------------------------------------------------ daily tab
  function renderDailyPanel(well) {
    const cache = dailyRecords(well);
    if (!cache.all.length) {
      return emptyPanel('No daily activity records for this well.');
    }
    const chips = ['<button type="button" class="seg-btn' + (state.dailyFilter === 'all' ? ' active' : '') +
      '" data-action="daily-chip" data-filter="all">All (' + cache.all.length + ')</button>'];
    DAILY_TYPES.forEach((t) => {
      const n = cache.counts[t.key] || 0;
      if (!n) return;
      chips.push('<button type="button" class="seg-btn' + (state.dailyFilter === t.key ? ' active' : '') +
        '" data-action="daily-chip" data-filter="' + t.key + '">' + esc(t.short) + ' (' + n + ')</button>');
    });
    return '<div class="daily-toolbar">' +
        '<div class="daily-chips" role="group" aria-label="Filter activity type">' + chips.join('') + '</div>' +
        '<div class="daily-search"><input id="dailySearch" type="search" placeholder="Search logs (e.g. pump, BPR, leak)…" autocomplete="off" value="' + esc(state.dailyQuery) + '"></div>' +
      '</div><div id="dailyList"></div>';
  }

  function dailyCard(rec, query) {
    const meta = DAILY_META[rec._type] || { label: rec._type, cls: '' };
    const main = rec.description || rec.summary || '';
    const cat = [rec.job_category, rec.sub_category].filter(Boolean).join(' / ');
    const fields = Object.entries(rec).filter(([k, v]) => (
      k !== '_type' && k !== '_hay' && k !== 'report_date' &&
      k !== 'description' && k !== 'summary' &&
      k !== 'job_category' && k !== 'sub_category' && hasValue(v)
    ));
    let html = '<article class="day-card ' + meta.cls + '">' +
      '<div class="day-top">' +
        '<span class="day-date">' + esc(rec.report_date || '—') + '</span>' +
        '<span class="meta-sep" aria-hidden="true">·</span>' +
        '<span class="day-type">' + esc(meta.label) + '</span>' +
        (cat ? '<span class="meta-sep" aria-hidden="true">·</span><span class="day-cat">' + highlightText(cat, query) + '</span>' : '') +
      '</div>';
    if (main) html += '<div class="day-desc">' + highlightText(main, query) + '</div>';
    if (fields.length) {
      html += '<div class="day-fields">' + fields.map(([k, v]) => {
        const raw = (v !== null && typeof v === 'object') ? JSON.stringify(v) : String(v);
        const long = LONG_KEYS.has(k) || raw.length > 85;
        return '<span class="df' + (long ? ' df-long' : '') + '"><b>' + esc(labelFor(k)) + ':</b> ' + highlightText(raw, query) + '</span>';
      }).join('') + '</div>';
    }
    return html + '</article>';
  }

  function renderDailyList() {
    const well = state.selected;
    const listEl = document.getElementById('dailyList');
    if (!well || !listEl) return;
    const cache = dailyRecords(well);
    const q = state.dailyQuery.trim();
    const ql = q.toLowerCase();
    const type = state.dailyFilter;
    const filtered = cache.all.filter((rec) => (
      (type === 'all' || rec._type === type) && (!ql || rec._hay.indexOf(ql) !== -1)
    ));
    if (!filtered.length) {
      listEl.innerHTML = '<div class="panel-empty">No daily records match your search or filter.</div>';
      return;
    }
    const shown = filtered.slice(0, state.dailyLimit);
    let html = (q || type !== 'all')
      ? '<div class="result-note">Showing ' + shown.length + ' of ' + filtered.length.toLocaleString() + ' matching record' + (filtered.length !== 1 ? 's' : '') + '</div>'
      : '';

    // Group chronologically by Month Year
    let curMonth = null;
    shown.forEach((rec) => {
      const m = monthLabel(rec.report_date);
      if (m !== curMonth) {
        if (curMonth !== null) html += '</div>';
        curMonth = m;
        html += '<div class="month-head">' + esc(m) + '</div><div class="day-list">';
      }
      html += dailyCard(rec, q);
    });
    if (curMonth !== null) html += '</div>';

    if (filtered.length > shown.length) {
      const remaining = filtered.length - shown.length;
      html += '<button type="button" class="btn btn-outline load-more" data-action="daily-more">Show ' +
        Math.min(DAILY_PAGE, remaining) + ' more (' + remaining.toLocaleString() + ' remaining)</button>';
    }
    listEl.innerHTML = html;
  }

  // ------------------------------------------------------------------ events
  const onDailySearch = debounce(function (value) {
    state.dailyQuery = value;
    state.dailyLimit = DAILY_PAGE;
    renderDailyList();
  }, 150);

  brandBtn.addEventListener('click', function () {
    if (state.data) clearSelection();
  });

  wellSearch.addEventListener('input', function () {
    state.search = wellSearch.value;
    clearSearchBtn.hidden = !state.search;
    renderWellList();
  });

  clearSearchBtn.addEventListener('click', function () {
    state.search = '';
    wellSearch.value = '';
    clearSearchBtn.hidden = true;
    renderWellList();
    wellSearch.focus();
  });

  dirFilters.addEventListener('click', function (e) {
    const btn = e.target.closest('[data-action="dir-filter"]');
    if (!btn) return;
    state.dirFilter = btn.dataset.filter;
    syncDirFilterBtns();
    renderWellList();
  });

  areaFilter.addEventListener('change', function () {
    state.area = areaFilter.value;
    renderWellList();
  });

  wellList.addEventListener('click', function (e) {
    const btn = e.target.closest('[data-action="well"]');
    if (btn) selectWellByName(btn.dataset.name);
  });

  emptyEl.addEventListener('click', function (e) {
    const btn = e.target.closest('[data-action="pick-area"]');
    if (!btn) return;
    state.area = btn.dataset.area;
    state.dirFilter = 'all';
    syncDirFilterBtns();
    renderWellList();
  });

  detailEl.addEventListener('click', function (e) {
    const el = e.target.closest('[data-action]');
    if (!el) return;
    const action = el.dataset.action;
    if (action === 'back') {
      clearSelection();
    } else if (action === 'tab') {
      setTab(el.dataset.tab);
    } else if (action === 'run-filter') {
      state.runFilter = el.dataset.filter;
      renderTabPanel();
    } else if (action === 'expand-runs') {
      $$('details.run', detailEl).forEach((d) => { d.open = true; });
    } else if (action === 'collapse-runs') {
      $$('details.run', detailEl).forEach((d) => { d.open = false; });
    } else if (action === 'daily-chip') {
      state.dailyFilter = el.dataset.filter;
      state.dailyLimit = DAILY_PAGE;
      $$('[data-action="daily-chip"]', detailEl).forEach((c) => c.classList.toggle('active', c.dataset.filter === state.dailyFilter));
      renderDailyList();
    } else if (action === 'daily-more') {
      state.dailyLimit += DAILY_PAGE;
      renderDailyList();
    }
  });

  detailEl.addEventListener('input', function (e) {
    if (e.target && e.target.id === 'dailySearch') onDailySearch(e.target.value);
  });

  mobileNav.addEventListener('click', function (e) {
    const btn = e.target.closest('[data-mnav]');
    if (!btn) return;
    const target = btn.dataset.mnav;
    if (target === 'wells') {
      clearSelection();
    } else {
      setTab(target);
    }
  });

  lockBtn.addEventListener('click', lock);
  installBtn.addEventListener('click', handleInstallClick);
  lockInstallBtn.addEventListener('click', handleInstallClick);
  closeInstallModal.addEventListener('click', function () { installModal.hidden = true; });
  installModal.addEventListener('click', function (e) {
    if (e.target === installModal) installModal.hidden = true;
  });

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
  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    state.deferredInstall = e;
    updateInstallUI();
  });
  window.addEventListener('appinstalled', function () {
    state.deferredInstall = null;
    updateInstallUI();
  });
  window.addEventListener('online', function () {
    updateOfflineStatus();
    checkForSnapshotUpdate();
  });
  window.addEventListener('offline', updateOfflineStatus);

  // ------------------------------------------------------------------ init
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    navigator.serviceWorker.register('sw.js', { scope: './' }).catch(() => { /* ignore registration error */ });
  }
  updateInstallUI();
  updateOfflineStatus();
  renderLockMeta();
  loadMeta();

  if (!window.crypto || !window.crypto.subtle) {
    showLockMsg('Browser encryption is not available. Open this app over HTTPS or localhost.');
  }
  let savedPw = null;
  try { savedPw = sessionStorage.getItem(PW_SESSION_KEY); } catch (e) { savedPw = null; }
  if (savedPw) {
    doUnlock(savedPw, true);
  } else {
    passInput.focus();
  }
})();
