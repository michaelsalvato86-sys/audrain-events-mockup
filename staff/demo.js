/* Concours staff app - DEMO data (2026-10-29). Loaded ONLY with ?demo=1. Everything here is SAMPLE: teams, posts,
   people, shifts, chat and alerts are illustrative, built on the 2026 Week at a Glance. Gate codes are not real (the
   printed check-in codes live in the database, tix.gates.pin, and only leads see them). The live app never reads this. */
window.STAFF_DEMO = (function () {
  "use strict";
  var TEAMS = {
    ops:     {name:"Operations Desk", short:"Ops", c:"#DBAB1A", lead:"Ops Director", radio:"Ch 1", base:"opstent", size:4},
    gates:   {name:"Gates & Ticketing", short:"Gates", c:"#4a90d9", lead:"Gate Lead", radio:"Ch 2", base:"maingate", size:18},
    parking: {name:"Parking & Shuttle", short:"Parking", c:"#3fae6b", lead:"Parking Lead", radio:"Ch 3", base:"lotb", size:14},
    vip:     {name:"VIP & Hospitality", short:"VIP", c:"#b07ad6", lead:"Hospitality Lead", radio:"Ch 4", base:"lounge", size:12},
    field:   {name:"Show Field & Judging", short:"Field", c:"#e08a3c", lead:"Field Marshal", radio:"Ch 5", base:"field", size:16},
    guest:   {name:"Guest Services & Will Call", short:"Guest", c:"#e0533f", lead:"Guest Services Lead", radio:"Ch 6", base:"willcall", size:8},
    town:    {name:"Town Events & Seminars", short:"Town", c:"#3fb6b2", lead:"Town Events Lead", radio:"Ch 7", base:"casino", size:10}
  };
  var POSTS = {
    opstent:  {ll:[41.4772,-71.3385], sample:true, name:"Ops Tent", where:"Fort Adams, inside the main gate"},
    maingate: {ll:[41.47218,-71.33933], sample:true, name:"Main Gate", where:"Fort Adams entrance road"},
    vipgate:  {ll:[41.47574,-71.33767], sample:true, name:"VIP Gate", where:"Fort Adams, east lawn entrance"},
    lotb:     {ll:[41.47153,-71.34079], sample:true, name:"Lot B", where:"Fort Adams parking, reserved lots"},
    landing:  {ll:[41.479,-71.3412], sample:true, name:"Shuttle Landing", where:"Fort Adams harbor dock"},
    field:    {ll:[41.4778,-71.34], sample:true, name:"Show Field", where:"Fort Adams parade lawn"},
    lounge:   {ll:[41.47477,-71.33808], sample:true, name:"VIP Lounge", where:"Fort Adams, east lawn tent"},
    stage:    {ll:[41.4786,-71.3395], sample:true, name:"Awards Stage", where:"Fort Adams, north end of the field"},
    willcall: {ll:[41.482,-71.30823], name:"Will Call", where:"Audrain Automobile Museum, 222 Bellevue Ave", town:true},
    casino:   {ll:[41.48225,-71.30582], name:"Casino Theatre", where:"9 Freebody St", town:true},
    village:  {ll:[41.48277,-71.30832], name:"Motor Week Village", where:"International Tennis Hall of Fame, 194 Bellevue Ave", town:true},
    rough:    {ll:[41.45529,-71.3053], name:"Rough Point", where:"680 Bellevue Ave", town:true},
    ithf:     {ll:[41.48317,-71.30892], name:"Gala, Tennis Hall of Fame", where:"194 Bellevue Ave", town:true}
  };
  // Guest transport for the demo day (Sat Oct 3), from audrainconcours.com/parking-transportation.
  var GUEST = {
    lots: [{id:"demo-lot-1", name:"Fort Adams lot", ll:[41.47752,-71.33621], hours:"7:00 AM to 4:00 PM", status:"filling", capacity:900},
           {id:"demo-lot-2", name:"Easton's Beach lot", ll:[41.48869,-71.28994], hours:"8:00 AM to 4:00 PM", status:"open", capacity:600}],
    stops: [{name:"Newport Harbor Parking entrance", ll:[41.48808,-71.31683]},{name:"Easton's Beach", ll:[41.48869,-71.28994]},{name:"Audrain Museum", ll:[41.482,-71.30823]},{name:"Fort Adams", ll:[41.47577,-71.33876]}],
    loop: "Trolley 9:00 AM to 5:00 PM: Harbor Parking, Easton's Beach, Audrain Museum, Fort Adams",
    vehicles: [{vehicle_id:"demo-trolley-1", name:"Sample trolley 1", ll:[41.4851,-71.3101]}]
  };
  // Shifts per team per day: [day, start, end, post, task, event] (Eastern time)
  var SHIFTS = {
    gates: [
      ["2026-10-02","10:00","17:00","village","Scan Village entry; badge printing for website buyers","Motor Week Village"],
      ["2026-10-03","07:00","07:30","opstent","Briefing; collect scanners and radios",""],
      ["2026-10-03","07:30","12:00","maingate","Scan Cars & Coffee, then Supercar Concours entry","Supercar Concours"],
      ["2026-10-03","12:00","12:30","opstent","Break",""],
      ["2026-10-03","12:30","15:30","vipgate","VIP wristbands and re-entry","Supercar Concours"],
      ["2026-10-04","06:00","06:30","opstent","Briefing; scanner battery check",""],
      ["2026-10-04","06:30","12:00","maingate","Coffee at the Concours, then main gate scanning","Concours d'Elegance"],
      ["2026-10-04","12:30","16:00","maingate","Re-entry and exit count","Concours d'Elegance"]
    ],
    parking: [
      ["2026-10-03","06:30","11:00","lotb","Reserved lot scanning, direct overflow to Lot C","Supercar Concours"],
      ["2026-10-03","11:00","15:30","landing","Harbor shuttle boarding times","Supercar Concours"],
      ["2026-10-04","06:00","12:00","lotb","Reserved lot scanning","Concours d'Elegance"],
      ["2026-10-04","12:00","17:00","landing","Shuttle return wave and exit","Concours d'Elegance"]
    ],
    vip: [
      ["2026-10-02","10:30","16:30","rough","Greet and seat, The Gathering","The Gathering"],
      ["2026-10-03","18:00","23:59","ithf","Gala arrivals and seating","Casino Royale Gala"],
      ["2026-10-04","08:00","16:00","lounge","VIP lounge host","Concours d'Elegance"]
    ],
    field: [
      ["2026-10-03","06:00","10:00","field","Supercar placement by class","Supercar Concours"],
      ["2026-10-04","05:30","08:30","field","Entrant arrival and placement","Concours d'Elegance"],
      ["2026-10-04","08:30","14:00","field","Judging escorts","Concours d'Elegance"],
      ["2026-10-04","14:00","16:00","stage","Awards drive-up line","Concours d'Elegance"]
    ],
    guest: [
      ["2026-10-01","10:00","17:00","willcall","Will Call desk",""],
      ["2026-10-02","10:00","17:00","willcall","Will Call desk",""],
      ["2026-10-03","10:00","17:00","willcall","Will Call desk",""],
      ["2026-10-04","07:00","16:00","maingate","Lost and found, guest questions","Concours d'Elegance"]
    ],
    town: [
      ["2026-10-02","14:00","15:45","casino","Seminar door and scanning","Seminar: The Future of the Emory Outlaw"],
      ["2026-10-03","12:00","17:45","casino","Seminar doors: Style, 'Cars' at 20, Pegaso","Seminars"],
      ["2026-10-03","10:00","16:00","village","Village floor","Motor Week Village"]
    ],
    ops: [
      ["2026-10-03","05:30","18:00","opstent","Dispatch and radio net","Supercar Concours"],
      ["2026-10-04","05:00","18:00","opstent","Dispatch and radio net","Concours d'Elegance"]
    ]
  };
  var CHANNELS = {
    all:   {name:"All staff", note:"Leads post, everyone reads"},
    team:  {name:"My team", note:""},
    leads: {name:"Leads", note:"Team leads and Ops"},
    ops:   {name:"Ops Desk", note:"Direct line to dispatch"}
  };
  var SEED = {
    all: [
      {by:"Ops Director", team:"ops", t:"06:52", txt:"Gates open 07:30 for Cars & Coffee. Radios on, check in at your post."},
      {by:"Ops Director", team:"ops", t:"09:40", txt:"Weather holding. Rain plan not in effect."}
    ],
    team: [
      {by:"Gate Lead", team:"gates", t:"07:05", txt:"Main Gate: 4 scanners on lane 1-4, VIP lane on the right."},
      {by:"Staff B", team:"gates", t:"07:41", txt:"Lane 3 scanner reconnecting, using offline mode.", loc:false},
      {by:"Gate Lead", team:"gates", t:"07:44", txt:"Shared location: Main Gate, lane 3", loc:true}
    ],
    leads: [{by:"Parking Lead", team:"parking", t:"08:10", txt:"Lot B at 80%. Sending overflow to Lot C."}],
    ops: [{by:"Ops Desk", team:"ops", t:"08:15", txt:"Need anything at your post? Message here."}]
  };
  var ALERTS0 = [
    {id:1, lvl:"urgent", t:"10:12", to:"Gates", txt:"Main Gate line over 15 minutes. Two staff from VIP Gate move to Main Gate lanes 5 and 6 now.", ack:false},
    {id:2, lvl:"info", t:"09:55", to:"Your shift", txt:"Your next post: VIP Gate at 12:30. Leave Ops Tent break at 12:25.", ack:false},
    {id:3, lvl:"info", t:"09:30", to:"All staff", txt:"Bellevue Car Display starts 11:00. Expect traffic on Bellevue Ave until 13:30.", ack:true}
  ];
  // Demo gates: names only. The pin is a placeholder, never a real check-in code.
  var GATES = {
    MAIN:   {name:"Main Gate, Fort Adams", ev:"ACMW", pin:"DEMO"},
    VIP:    {name:"VIP Gate, Fort Adams", ev:"ACMW", pin:"DEMO"},
    TOWN:   {name:"Town event door", ev:"ACMW", pin:"DEMO"},
    MUSEUM: {name:"Museum entrance, 222 Bellevue Ave", ev:"AAM", pin:"DEMO"}
  };
  var INCIDENTS = [
    {id:"demo-i1", kind:"lost_found", status:"open", title:"Black leather wallet", item:"Black leather wallet, no ID", found_at_post:"maingate", created_at:"2026-10-03T09:40:00-04:00", reported_by_name:"Staff B"},
    {id:"demo-i2", kind:"guest", status:"assigned", title:"Guest needs a wheelchair at VIP Gate", details:"Arriving 10:30, party of 3", post:"vipgate", created_at:"2026-10-03T10:02:00-04:00", reported_by_name:"Gate Lead", assigned_to_name:"Guest Services Lead"}
  ];
  return {TEAMS:TEAMS, POSTS:POSTS, GUEST:GUEST, SHIFTS:SHIFTS, CHANNELS:CHANNELS, SEED:SEED, ALERTS0:ALERTS0, GATES:GATES, INCIDENTS:INCIDENTS,
    ROSTER_ROLES:["Lead","Deputy lead","Staff","Staff","Staff","Staff","Volunteer","Volunteer"],
    SAMPLE_NAMES:["Sample Lead","Sample Deputy","Staff A","Staff B","Staff C","Staff D","Volunteer A","Volunteer B"],
    NOW:"2026-10-03T10:15:00-04:00"};
})();
