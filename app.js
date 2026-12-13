/* Snow Code: block coding for the Kano Frozen 2 motion sensor.
 * Bluetooth protocol (UUIDs, LED format, sensor data, swipe detection) adapted from
 * github.com/cardonator/kano2_frozen (MIT licence). Block editor: Blockly (Apache 2.0). */
'use strict';

// ======================================================================
// Settings & saved progress
// ======================================================================
var SAVE_KEY = 'snowCode.v1';
var S = loadSave();
function loadSave() {
  var d = { sound: true, flipX: false, flipY: false, slow: false, done: { little: {}, big: {} }, ws: {} };
  try {
    var s = JSON.parse(localStorage.getItem(SAVE_KEY));
    if (s) { for (var k in s) d[k] = s[k]; }
  } catch (e) {}
  if (!d.done) d.done = { little: {}, big: {} };
  if (!d.done.little) d.done.little = {};
  if (!d.done.big) d.done.big = {};
  if (!d.ws) d.ws = {};
  return d;
}
function save() { try { localStorage.setItem(SAVE_KEY, JSON.stringify(S)); } catch (e) {} }

function $(id) { return document.getElementById(id); }
function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
var IS_IOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

// ======================================================================
// Colours & light state (9 LEDs: 0-7 ring clockwise from top, 8 = middle)
// ======================================================================
var RGB = {
  off: [0, 0, 0], red: [255, 0, 0], orange: [255, 110, 0], yellow: [255, 210, 0], green: [0, 220, 40],
  blue: [0, 70, 255], purple: [150, 0, 255], pink: [255, 50, 150], white: [255, 255, 255]
};
var CSS = {
  off: '#2a2d36', red: '#ff2b2b', orange: '#ff8a1f', yellow: '#ffd91f', green: '#2bea4f',
  blue: '#3b7bff', purple: '#a640ff', pink: '#ff5fb0', white: '#ffffff'
};
var COLOUR_NAMES = ['red', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'white'];
var SIDE_IDX = { top: [7, 0], right: [1, 2], bottom: [3, 4], left: [5, 6], middle: [8] };
var lights = [];
for (var li = 0; li < 9; li++) lights.push('off');

// ======================================================================
// Sound & speech
// ======================================================================
var actx = null, speechReady = false;
function unlockAudio() {
  try {
    if (!actx) { var AC = window.AudioContext || window.webkitAudioContext; if (AC) actx = new AC(); }
    if (actx && actx.state === 'suspended') actx.resume();
    if (!speechReady && window.speechSynthesis) {
      var u = new SpeechSynthesisUtterance(' '); u.volume = 0; window.speechSynthesis.speak(u); speechReady = true;
    }
  } catch (e) {}
}
document.addEventListener('touchend', unlockAudio, true);
document.addEventListener('mousedown', unlockAudio, true);

function tone(f, d, type, vol, when, slideTo) {
  if (!actx || !S.sound) return;
  var t = actx.currentTime + (when || 0);
  var o = actx.createOscillator(), g = actx.createGain();
  o.type = type || 'sine';
  o.frequency.setValueAtTime(f, t);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + d);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol || 0.2, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + d);
  o.connect(g); g.connect(actx.destination);
  o.start(t); o.stop(t + d + 0.05);
}
function drum() {
  if (!actx || !S.sound) return;
  var len = Math.floor(actx.sampleRate * 0.25), buf = actx.createBuffer(1, len, actx.sampleRate), d = buf.getChannelData(0);
  for (var i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
  var src = actx.createBufferSource(), g = actx.createGain();
  g.gain.value = 0.5; src.buffer = buf; src.connect(g); g.connect(actx.destination); src.start();
  tone(110, 0.25, 'sine', 0.4, 0, 50);
}
var SOUNDS = {
  chime: function () { tone(1047, 0.5, 'sine', 0.2); tone(1568, 0.6, 'sine', 0.12, 0.08); },
  ding: function () { tone(880, 0.8, 'triangle', 0.25); },
  boing: function () { tone(140, 0.45, 'square', 0.1, 0, 620); },
  pop: function () { tone(500, 0.09, 'sine', 0.35, 0, 1300); },
  magic: function () { [523, 659, 784, 1047, 1319].forEach(function (f, i) { tone(f, 0.3, 'sine', 0.14, i * 0.07); }); },
  drum: drum
};
function speak(text) {
  if (!S.sound || !window.speechSynthesis) return;
  try {
    window.speechSynthesis.cancel();
    var u = new SpeechSynthesisUtterance(String(text));
    u.lang = 'en-US'; u.rate = 0.95; u.pitch = 1.1;
    window.speechSynthesis.speak(u);
  } catch (e) {}
}

// ======================================================================
// Kano Frozen 2 sensor over Web Bluetooth
// ======================================================================
var SVC_IO = '11a70300-f691-4b93-a6f4-0968f5b648f8';
var CH_LEDS = '11a70301-f691-4b93-a6f4-0968f5b648f8';
var CH_BRIGHT = '11a70304-f691-4b93-a6f4-0968f5b648f8';
var SVC_SENS = '11a70200-f691-4b93-a6f4-0968f5b648f8';
var CH_SENS = '11a70201-f691-4b93-a6f4-0968f5b648f8';

var kano = { device: null, chLeds: null, connected: false, writing: false, dirty: false };

function hasBluetooth() { return !!(navigator.bluetooth && navigator.bluetooth.requestDevice); }

function btHelpText() {
  if (hasBluetooth()) return 'Turn the sensor on, then tap Connect and pick the “Kano-…” sensor.';
  if (IS_IOS) return '📱 On iPad or iPhone, open this page in the free <b>Bluefy</b> browser app (App Store). Safari can’t connect to Bluetooth toys.';
  return 'This browser can’t use Bluetooth. Try <b>Chrome</b> or <b>Edge</b>. On Linux, first turn on chrome://flags/#enable-web-bluetooth.';
}

async function connectSensor() {
  unlockAudio();
  if (!hasBluetooth()) { showSensorMsg('🔌 Bluetooth not available here'); return; }
  try {
    if (kano.device && !kano.connected) {
      try { await setupGatt(); return; } catch (e) { /* fall through to picker */ }
    }
    showSensorMsg('🔍 Looking for the sensor…');
    var dev = await navigator.bluetooth.requestDevice({
      filters: [{ namePrefix: 'Kano' }], optionalServices: [SVC_IO, SVC_SENS]
    });
    kano.device = dev;
    dev.addEventListener('gattserverdisconnected', onSensorLost);
    await setupGatt();
  } catch (e) {
    kano.connected = false;
    if (e && e.name === 'NotFoundError') showSensorMsg('🔌 No sensor picked. Tap Connect to try again.');
    else showSensorMsg('⚠️ Could not connect: ' + ((e && e.message) || e));
  }
}

async function setupGatt() {
  showSensorMsg('🔗 Connecting to ' + kano.device.name + '…');
  var server = await kano.device.gatt.connect();
  await sleep(600);
  var io = await server.getPrimaryService(SVC_IO);
  kano.chLeds = await io.getCharacteristic(CH_LEDS);
  var bright = await io.getCharacteristic(CH_BRIGHT);
  var sens = await (await server.getPrimaryService(SVC_SENS)).getCharacteristic(CH_SENS);
  sens.addEventListener('characteristicvaluechanged', onSensorData);
  await sens.startNotifications();
  try { await bright.writeValue(new Uint8Array([255])); } catch (e) {}
  kano.connected = true;
  showSensorMsg('✅ Sensor connected! Wave your hand over it.');
  SOUNDS.magic();
  sendLeds(true);
}

function onSensorLost() {
  kano.connected = false; kano.chLeds = null;
  showSensorMsg('🔌 Sensor disconnected. Tap Connect to reconnect.');
  handInput([0, 0, 0, 0], 'sensor');
}

function showSensorMsg(m) {
  $('sensorMsg').textContent = m;
  $('connectBtn').textContent = kano.connected ? '✅ Connected' : '🔗 Connect sensor';
}

function onSensorData(ev) {
  var dv = ev.target.value;
  if (!dv || dv.byteLength < 4) return;
  var b = [0, 0, 0, 0]; // N, E, S, W closeness 0..255 (sensor sends 0 = close, 255 = far)
  for (var i = 0; i < 4; i++) { var raw = dv.getUint8(i); b[i] = raw < 220 ? 255 - raw : 0; }
  var t;
  if (S.flipX) { t = b[1]; b[1] = b[3]; b[3] = t; }
  if (S.flipY) { t = b[0]; b[0] = b[2]; b[2] = t; }
  handInput(b, 'sensor');
}

// Send the 9 light colours to the real sensor (one write at a time, newest wins)
function sendLeds(force) {
  if (force) kano.dirty = true;
  if (!kano.connected || !kano.chLeds || kano.writing || !kano.dirty) return;
  kano.writing = true; kano.dirty = false;
  var p = new Uint8Array(19); p[0] = 1;
  for (var i = 0; i < 9; i++) {
    var idx = physicalIndex(i), c = RGB[lights[idx]] || RGB.off;
    var v = ((c[0] >> 3) << 11) | ((c[1] >> 2) << 5) | (c[2] >> 3);
    p[1 + i * 2] = (v >> 8) & 0xff; p[2 + i * 2] = v & 0xff;
  }
  function done() { kano.writing = false; sendLeds(false); }
  kano.chLeds.writeValue(p).then(done, done);
}
// Which on-screen light a physical LED shows (flip settings mirror the board)
function physicalIndex(phys) {
  var map = [0, 1, 2, 3, 4, 5, 6, 7, 8];
  if (S.flipX) map = [7, 6, 5, 4, 3, 2, 1, 0, 8];
  if (S.flipY) map = map.map(function (i) { return i === 8 ? 8 : [3, 2, 1, 0, 7, 6, 5, 4][i]; });
  return map[phys];
}

// ======================================================================
// Hand & swipe input (real sensor, on-screen sensor, arrow buttons, keyboard)
// ======================================================================
var hand = [0, 0, 0, 0], handNearNow = false;
var gest = { h: null, ht: 0, v: null, vt: 0 };
var NEAR = 60;

function handInput(b, src) {
  hand = b;
  var max = 0, zone = null;
  for (var i = 0; i < 4; i++) if (b[i] > max) { max = b[i]; if (max > 30) zone = i; }
  var near = max > NEAR;
  if (near && !handNearNow) { handNearNow = true; fireEvent('hand'); }
  else if (!near) handNearNow = false;
  updateGlow();
  if (zone === null) return;
  // Swipe detection: the hand passes from one side of the sensor to the opposite side
  var now = Date.now(), dir = null;
  if (zone === 1 || zone === 3) {
    if (gest.h !== null && gest.h !== zone && now - gest.ht < 1000) { dir = zone === 3 ? 'LEFT' : 'RIGHT'; gest.h = null; }
    else { gest.h = zone; gest.ht = now; }
  } else {
    if (gest.v !== null && gest.v !== zone && now - gest.vt < 1000) { dir = zone === 0 ? 'UP' : 'DOWN'; gest.v = null; }
    else { gest.v = zone; gest.vt = now; }
  }
  if (dir) fireSwipe(dir);
}

function fireSwipe(dir) {
  var btn = document.querySelector('.arrow[data-swipe="' + dir + '"]');
  if (btn) { btn.classList.add('press'); setTimeout(function () { btn.classList.remove('press'); }, 250); }
  fireEvent('swipe', dir);
}

// ======================================================================
// Blocks
// ======================================================================
var COLOUR_OPTS = [['🔴 red', 'red'], ['🟠 orange', 'orange'], ['🟡 yellow', 'yellow'], ['🟢 green', 'green'],
  ['🔵 blue', 'blue'], ['🟣 purple', 'purple'], ['💗 pink', 'pink'], ['⚪ white', 'white']];
var SIDE_OPTS = [['⬆ top', 'top'], ['➡ right', 'right'], ['⬇ bottom', 'bottom'], ['⬅ left', 'left'], ['⏺ middle', 'middle']];
var DIR_OPTS = [['⬅ left', 'LEFT'], ['➡ right', 'RIGHT'], ['⬆ up', 'UP'], ['⬇ down', 'DOWN']];
var HAND_OPTS = [['anywhere', 'any'], ['⬆ top', 'top'], ['➡ right', 'right'], ['⬇ bottom', 'bottom'], ['⬅ left', 'left']];
var SOUND_OPTS = [['✨ chime', 'chime'], ['🛎 ding', 'ding'], ['🦘 boing', 'boing'], ['💥 pop', 'pop'], ['🌟 magic', 'magic'], ['🥁 drum', 'drum']];
var HUE = { event: 45, light: 200, sound: 290, control: 120, sensor: 20 };

Blockly.defineBlocksWithJsonArray([
  { type: 'sm_when_run', message0: 'when ▶ Run is pressed', nextStatement: null, colour: HUE.event,
    tooltip: 'Code under this block starts when you press Run.' },
  { type: 'sm_when_swipe', message0: 'when I swipe %1', args0: [{ type: 'field_dropdown', name: 'DIR', options: DIR_OPTS }],
    nextStatement: null, colour: HUE.event, tooltip: 'Code under this block runs every time you swipe that way.' },
  { type: 'sm_when_hand', message0: 'when my hand comes close ✋', nextStatement: null, colour: HUE.event,
    tooltip: 'Code under this block runs when your hand comes near the sensor.' },
  { type: 'sm_light_all', message0: '💡 all lights %1', args0: [{ type: 'field_dropdown', name: 'C', options: COLOUR_OPTS }],
    previousStatement: null, nextStatement: null, colour: HUE.light, tooltip: 'Make every light the same colour.' },
  { type: 'sm_light_side', message0: '💡 light %1 %2', args0: [{ type: 'field_dropdown', name: 'S', options: SIDE_OPTS },
    { type: 'field_dropdown', name: 'C', options: COLOUR_OPTS }], previousStatement: null, nextStatement: null, colour: HUE.light,
    tooltip: 'Light up one side of the sensor.' },
  { type: 'sm_light_dot', message0: '💡 light dot number %1 %2', args0: [{ type: 'input_value', name: 'N', check: 'Number' },
    { type: 'field_dropdown', name: 'C', options: COLOUR_OPTS }], inputsInline: true, previousStatement: null, nextStatement: null,
    colour: HUE.light, tooltip: 'Dots 1 to 8 go around the ring, starting at the top. Dot 9 is the middle.' },
  { type: 'sm_light_random', message0: '💡 all lights random colour 🎲', previousStatement: null, nextStatement: null,
    colour: HUE.light, tooltip: 'Pick a surprise colour.' },
  { type: 'sm_lights_off', message0: '💡 lights off ⚫', previousStatement: null, nextStatement: null, colour: HUE.light },
  { type: 'sm_sound', message0: '🔔 play sound %1', args0: [{ type: 'field_dropdown', name: 'S', options: SOUND_OPTS }],
    previousStatement: null, nextStatement: null, colour: HUE.sound },
  { type: 'sm_say', message0: '🗣 say %1', args0: [{ type: 'input_value', name: 'T' }], inputsInline: true,
    previousStatement: null, nextStatement: null, colour: HUE.sound, tooltip: 'Say something out loud.' },
  { type: 'sm_wait', message0: '⏳ wait %1 seconds', args0: [{ type: 'input_value', name: 'N', check: 'Number' }],
    inputsInline: true, previousStatement: null, nextStatement: null, colour: HUE.control },
  { type: 'sm_forever', message0: '🔁 forever %1 %2', args0: [{ type: 'input_dummy' }, { type: 'input_statement', name: 'DO' }],
    previousStatement: null, colour: HUE.control, tooltip: 'Repeat the code inside again and again, forever.' },
  { type: 'sm_hand_near', message0: '✋ hand is near %1', args0: [{ type: 'field_dropdown', name: 'S', options: HAND_OPTS }],
    output: 'Boolean', colour: HUE.sensor },
  { type: 'sm_closeness', message0: '✋ closeness %1', args0: [{ type: 'field_dropdown', name: 'S', options: HAND_OPTS }],
    output: 'Number', colour: HUE.sensor, tooltip: '0 = no hand, 100 = touching close.' }
]);
// Kid-friendly loop colours
['controls_repeat_ext', 'controls_for'].forEach(function (t) {
  var init = Blockly.Blocks[t].init;
  Blockly.Blocks[t].init = function () { init.call(this); this.setColour(HUE.control); };
});

var G = javascript.javascriptGenerator, ORD = javascript.Order;
G.addReservedWords('api');
function q(s) { return "'" + s + "'"; }
G.forBlock.sm_light_all = function (b) { return 'await api.lightAll(' + q(b.getFieldValue('C')) + ');\n'; };
G.forBlock.sm_light_side = function (b) { return 'await api.lightSide(' + q(b.getFieldValue('S')) + ', ' + q(b.getFieldValue('C')) + ');\n'; };
G.forBlock.sm_light_dot = function (b, g) { return 'await api.lightDot(' + (g.valueToCode(b, 'N', ORD.NONE) || '1') + ', ' + q(b.getFieldValue('C')) + ');\n'; };
G.forBlock.sm_light_random = function () { return 'await api.lightRandom();\n'; };
G.forBlock.sm_lights_off = function () { return 'await api.lightsOff();\n'; };
G.forBlock.sm_sound = function (b) { return 'await api.sound(' + q(b.getFieldValue('S')) + ');\n'; };
G.forBlock.sm_say = function (b, g) { return 'await api.say(' + (g.valueToCode(b, 'T', ORD.NONE) || "''") + ');\n'; };
G.forBlock.sm_wait = function (b, g) { return 'await api.wait(' + (g.valueToCode(b, 'N', ORD.NONE) || '1') + ');\n'; };
G.forBlock.sm_forever = function (b, g) {
  var body = g.statementToCode(b, 'DO');
  var trap = g.INFINITE_LOOP_TRAP ? g.INDENT + 'await api.tick();\n' : '';
  return 'while (true) {\n' + trap + body + '}\n';
};
G.forBlock.sm_hand_near = function (b) { return ['api.handNear(' + q(b.getFieldValue('S')) + ')', ORD.FUNCTION_CALL]; };
G.forBlock.sm_closeness = function (b) { return ['api.closeness(' + q(b.getFieldValue('S')) + ')', ORD.FUNCTION_CALL]; };
['sm_when_run', 'sm_when_swipe', 'sm_when_hand'].forEach(function (t) { G.forBlock[t] = function () { return ''; }; });

var HATS = { sm_when_run: 1, sm_when_swipe: 1, sm_when_hand: 1 };

// Turn the workspace into a program. forRun = include highlighting & loop safety.
function buildCode(forRun) {
  G.STATEMENT_PREFIX = forRun ? 'await api.step(%1);\n' : null;
  G.INFINITE_LOOP_TRAP = forRun ? 'await api.tick();\n' : null;
  G.init(ws);
  var parts = [];
  ws.getTopBlocks(true).forEach(function (b) {
    if (!HATS[b.type] || !b.isEnabled()) return;
    var next = b.getNextBlock();
    var body = next ? G.blockToCode(next) : '';
    if (Array.isArray(body)) body = body[0];
    body = G.prefixLines(body, G.INDENT);
    var head;
    if (b.type === 'sm_when_run') head = 'api.onRun(';
    else if (b.type === 'sm_when_swipe') head = 'api.onSwipe(' + q(b.getFieldValue('DIR')) + ', ';
    else head = 'api.onHand(';
    parts.push(head + 'async function () {\n' + body + '});');
  });
  var code = G.finish(parts.join('\n\n'));
  G.STATEMENT_PREFIX = null; G.INFINITE_LOOP_TRAP = null;
  return code;
}

// ======================================================================
// Running code
// ======================================================================
var STOP = { stopped: true };
var AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
var rt = null;        // the running program
var trace = [];       // what the program did (used to check missions)

function setLights(arr, extra) {
  var changed = false;
  for (var i = 0; i < 9; i++) if (lights[i] !== arr[i]) { lights[i] = arr[i]; changed = true; }
  if (!changed) return;
  renderLights();
  sendLeds(true);
  record({ type: 'lights', s: lights.slice(), hand: handNearNow });
}

function record(e) {
  if (!rt || rt.stopped) return;
  trace.push(e);
  if (trace.length > 4000) trace.splice(0, 1000);
  checkMission(false);
}

function makeApi(r) {
  function alive() { if (r.stopped) throw STOP; }
  async function nap(ms) {
    var end = Date.now() + ms;
    for (;;) { alive(); var left = end - Date.now(); if (left <= 0) return; await sleep(Math.min(left, 50)); }
  }
  function colour(c) { return RGB[c] ? c : 'white'; }
  function sideList(s) { return s === 'any' ? [0, 1, 2, 3] : [{ top: 0, right: 1, bottom: 2, left: 3 }[s]]; }
  return {
    onRun: function (f) { r.run.push(f); },
    onSwipe: function (d, f) { (r.swipe[d] = r.swipe[d] || []).push(f); r.listens = true; },
    onHand: function (f) { r.hand.push(f); r.listens = true; },
    step: async function (id) {
      alive();
      if (ws) ws.highlightBlock(id);
      if (S.slow) await nap(500);
    },
    tick: async function () { alive(); await nap(25); },
    lightAll: async function (c) { alive(); setLights(lights.map(function () { return colour(c); })); },
    lightSide: async function (s, c) {
      alive(); var a = lights.slice(); (SIDE_IDX[s] || []).forEach(function (i) { a[i] = colour(c); }); setLights(a);
    },
    lightDot: async function (n, c) {
      alive(); n = Math.round(Number(n));
      if (!(n >= 1 && n <= 9)) { setStatus('Dot numbers go from 1 to 9 (you used ' + n + ')', 'err'); return; }
      var a = lights.slice(); a[n === 9 ? 8 : n - 1] = colour(c); setLights(a); record({ type: 'dot', n: n });
    },
    lightRandom: async function () {
      alive(); var c = COLOUR_NAMES[Math.floor(Math.random() * COLOUR_NAMES.length)];
      setLights(lights.map(function () { return c; }));
    },
    lightsOff: async function () { alive(); setLights(lights.map(function () { return 'off'; })); },
    sound: async function (s) { alive(); if (SOUNDS[s]) SOUNDS[s](); record({ type: 'sound', name: s }); },
    say: async function (t) {
      alive(); t = (t === undefined || t === null) ? '' : String(t);
      if (typeof t === 'string' && /^-?\d+\.\d{3,}/.test(t)) t = String(Math.round(Number(t) * 100) / 100);
      showBubble(t); speak(t); record({ type: 'say', text: t });
      await nap(500 + Math.min(4000, t.length * 75));
      hideBubble();
    },
    wait: async function (n) {
      n = Number(n); if (!(n >= 0)) n = 0; if (n > 60) n = 60;
      record({ type: 'wait', n: n }); await nap(n * 1000);
    },
    handNear: function (s) {
      var l = sideList(s), m = 0; l.forEach(function (i) { if (hand[i] > m) m = hand[i]; }); return m > NEAR;
    },
    closeness: function (s) {
      var l = sideList(s), m = 0; l.forEach(function (i) { if (hand[i] > m) m = hand[i]; }); return Math.round(m / 255 * 100);
    }
  };
}

function runProgram() {
  unlockAudio();
  stopProgram(true);
  var code;
  try { code = buildCode(true); } catch (e) { setStatus('Oops: ' + e.message, 'err'); return; }
  var hasHat = ws.getTopBlocks(false).some(function (b) { return HATS[b.type]; });
  if (!hasHat) { setStatus('Start with a yellow “when…” block! Your code goes under it.', 'err'); hintPulse(); return; }
  setLights(lights.map(function () { return 'off'; }));
  trace = [];
  var r = { stopped: false, run: [], swipe: {}, hand: [], busy: {}, active: 0, listens: false, won: false };
  rt = r;
  r.api = makeApi(r);
  try { new AsyncFunction('api', code)(r.api); } catch (e) { setStatus('Oops: ' + e.message, 'err'); rt = null; return; }
  $('runBtn').classList.add('running');
  r.run.forEach(function (f, i) { startHandler(r, 'run' + i, f); });
  afterHandler(r);
}

function startHandler(r, key, f) {
  if (r.stopped || r.busy[key]) return;
  r.busy[key] = true; r.active++;
  setStatus(r.listens ? '▶ Running… (swipe or wave too!)' : '▶ Running…');
  f().catch(function (e) {
    if (e !== STOP) { console.error(e); setStatus('Oops: ' + (e && e.message ? e.message : e), 'err'); }
  }).then(function () { r.busy[key] = false; r.active--; afterHandler(r); });
}

function afterHandler(r) {
  if (r !== rt || r.stopped || r.active > 0) return;
  if (ws) ws.highlightBlock(null);
  if (r.listens) {
    setStatus(kano.connected ? '👂 Listening… swipe or wave over the sensor!' : '👂 Listening… use the arrows or ✋ button!');
  } else {
    setStatus('✅ Done! Press ▶ Run to go again.');
    finishProgram();
  }
}

function finishProgram() {
  var r = rt;
  if (!r) return;
  checkMission(true);
  if (rt === r && !r.won) { r.stopped = true; rt = null; $('runBtn').classList.remove('running'); }
}

function stopProgram(quiet) {
  if (rt) { rt.stopped = true; rt = null; }
  $('runBtn').classList.remove('running');
  if (ws) ws.highlightBlock(null);
  hideBubble();
  if (window.speechSynthesis) try { window.speechSynthesis.cancel(); } catch (e) {}
  if (!quiet) setStatus('■ Stopped. Press ▶ Run to start again.');
}

function fireEvent(kind, dir) {
  var r = rt;
  if (!r || r.stopped) {
    if (kind === 'swipe' && $('code').classList.contains('hidden') === false && mission && missionUses('sm_when_swipe'))
      setStatus('Press ▶ Run first, then swipe!', 'err');
    return;
  }
  if (kind === 'swipe') {
    record({ type: 'swipe', dir: dir });
    (r.swipe[dir] || []).forEach(function (f, i) { startHandler(r, 'swipe' + dir + i, f); });
  } else if (kind === 'hand') {
    record({ type: 'hand' });
    r.hand.forEach(function (f, i) { startHandler(r, 'hand' + i, f); });
  }
}

// ======================================================================
// Missions
// ======================================================================
function allOf(s, c) { for (var i = 0; i < 9; i++) if (s[i] !== c) return false; return true; }
function anyOn(s) { return s.some(function (x) { return x !== 'off'; }); }
function onlySide(s, side) {
  var want = SIDE_IDX[side];
  for (var i = 0; i < 9; i++) { var lit = s[i] !== 'off'; if (lit !== (want.indexOf(i) >= 0)) return false; }
  return true;
}
function lightStates(tr) { return tr.filter(function (e) { return e.type === 'lights'; }); }
function seqPreds(tr, preds) {
  var i = 0;
  tr.forEach(function (e) { if (i < preds.length && e.type === 'lights' && preds[i](e.s)) i++; });
  return i === preds.length;
}
function seqAll(tr, cols) { return seqPreds(tr, cols.map(function (c) { return function (s) { return allOf(s, c); }; })); }
// Something happened (pred true) after swiping dir, before any other swipe
function afterSwipe(tr, dir, pred) {
  var last = null;
  for (var i = 0; i < tr.length; i++) {
    var e = tr[i];
    if (e.type === 'swipe') last = e.dir;
    else if (last === dir && pred(e)) return true;
  }
  return false;
}
function lightsAre(c) { return function (e) { return e.type === 'lights' && allOf(e.s, c); }; }
function blinks(tr) {
  var n = 0, prev = false;
  lightStates(tr).forEach(function (e) { var on = anyOn(e.s); if (on && !prev) n++; prev = on; });
  return n;
}
function has(type) { return ws.getAllBlocks(false).some(function (b) { return b.type === type && b.isEnabled(); }); }
function count(type) { return ws.getAllBlocks(false).filter(function (b) { return b.type === type && b.isEnabled(); }).length; }
function enabledBlocks() { return ws.getAllBlocks(false).filter(function (b) { return b.isEnabled(); }).length; }

// toolbox shortcuts
function num(n) { return { shadow: { type: 'math_number', fields: { NUM: n } } }; }
function txt(t) { return { shadow: { type: 'text', fields: { TEXT: t } } }; }
var TB = {
  run: { type: 'sm_when_run' }, swipe: { type: 'sm_when_swipe' }, hand: { type: 'sm_when_hand' },
  all: { type: 'sm_light_all' }, side: { type: 'sm_light_side' }, off: { type: 'sm_lights_off' },
  random: { type: 'sm_light_random' }, dot: { type: 'sm_light_dot', inputs: { N: num(1) } },
  sound: { type: 'sm_sound' }, say: { type: 'sm_say', inputs: { T: txt('Hello!') } },
  wait: { type: 'sm_wait', inputs: { N: num(1) } }, waitShort: { type: 'sm_wait', inputs: { N: num(0.3) } },
  repeat: { type: 'controls_repeat_ext', inputs: { TIMES: num(3) } }, forever: { type: 'sm_forever' },
  ifelse: { type: 'controls_if', extraState: { hasElse: true } }, if_: { type: 'controls_if' },
  near: { type: 'sm_hand_near' }, closeness: { type: 'sm_closeness' },
  forI: { type: 'controls_for', fields: { VAR: { name: 'i' } }, inputs: { FROM: num(1), TO: num(8), BY: num(1) } },
  getI: { type: 'variables_get', fields: { VAR: { name: 'i' } } },
  setCount: { type: 'variables_set', fields: { VAR: { name: 'count' } }, inputs: { VALUE: num(0) } },
  changeCount: { type: 'math_change', fields: { VAR: { name: 'count' } }, inputs: { DELTA: num(1) } },
  getCount: { type: 'variables_get', fields: { VAR: { name: 'count' } } },
  rand16: { type: 'math_random_int', inputs: { FROM: num(1), TO: num(6) } },
  number: { type: 'math_number' }, compare: { type: 'logic_compare' }
};

var IDEAS = {
  Sequence: '🧩 <b>Sequence:</b> code runs from top to bottom, one block at a time.',
  Waiting: '⏳ <b>Waiting:</b> computers are super fast! A wait block slows things down so you can see each step.',
  Events: '⚡ <b>Events:</b> a yellow “when…” block waits for something to happen, then runs the code under it.',
  Loops: '🔁 <b>Loops:</b> a loop repeats code, so you don’t have to copy the same blocks again and again.',
  'If / else': '🤔 <b>If / else:</b> lets your code make a choice. IF something is true do this, ELSE do that.',
  Variables: '📦 <b>Variables:</b> a variable is a box with a name that remembers a number for you.',
  Random: '🎲 <b>Random:</b> picks a surprise each time, like rolling a dice.',
  Counting: '🔢 <b>Counting loop:</b> repeats code and counts as it goes. <i>i</i> is 1, then 2, then 3…',
  Create: '🎨 <b>Create:</b> you know enough to invent your own thing!'
};
var CONCEPT_COL = { Sequence: '#3d8bfd', Waiting: '#2bb673', Events: '#e8a200', Loops: '#2bb673', 'If / else': '#5b67ca',
  Variables: '#d9534f', Random: '#a640ff', Counting: '#14a3a3', Create: '#ff6b9a' };

var MISSIONS = {
  little: [
    { id: 'L1', emo: '💙', title: 'Light it up!', concept: 'Sequence', start: [TB.run],
      text: 'Make ALL the lights blue. Drag the 💡 block under ▶ Run. Tap the colour to pick blue. Then press ▶ Run!',
      toolbox: [TB.all], hint: 'Snap the 💡 block under the yellow block, then tap “red” to change it to blue.',
      check: function (tr) { return tr.some(lightsAre('blue')); } },
    { id: 'L2', emo: '🟢', title: 'Two colours', concept: 'Waiting', start: [TB.run],
      text: 'Make the lights green… wait… then yellow!', toolbox: [TB.all, TB.wait],
      hint: 'Use three blocks: 💡 green, ⏳ wait, 💡 yellow.',
      check: function (tr) { return has('sm_wait') && seqAll(tr, ['green', 'yellow']); } },
    { id: 'L3', emo: '🚦', title: 'Traffic light', concept: 'Sequence', start: [TB.run],
      text: 'Make a traffic light: red, then yellow, then green. Wait in between!', toolbox: [TB.all, TB.wait],
      hint: '💡 red, ⏳ wait, 💡 yellow, ⏳ wait, 💡 green.',
      check: function (tr) { return count('sm_wait') >= 2 && seqAll(tr, ['red', 'yellow', 'green']); } },
    { id: 'L4', emo: '🔔', title: 'Ding dong!', concept: 'Sequence', start: [TB.run],
      text: 'Play a sound AND make the lights pink.', toolbox: [TB.all, TB.sound, TB.wait],
      hint: 'You need a 🔔 sound block and a 💡 block set to pink.',
      check: function (tr) { return tr.some(function (e) { return e.type === 'sound'; }) && tr.some(lightsAre('pink')); } },
    { id: 'L5', emo: '👈', title: 'Magic swipe', concept: 'Events', start: [],
      text: 'When you swipe LEFT, make the lights purple! Press ▶ Run, then swipe over the sensor or tap ⬅.',
      toolbox: [TB.swipe, TB.all, TB.sound], hint: 'Use the yellow “when I swipe left” block and put 💡 purple under it.',
      check: function (tr) { return afterSwipe(tr, 'LEFT', lightsAre('purple')); } },
    { id: 'L6', emo: '↔️', title: 'Left and right', concept: 'Events', start: [],
      text: 'Swipe LEFT → blue. Swipe RIGHT → red. You need TWO yellow blocks!', toolbox: [TB.swipe, TB.all, TB.sound],
      hint: 'Drag out two “when I swipe” blocks. Change one to right.',
      check: function (tr) { return afterSwipe(tr, 'LEFT', lightsAre('blue')) && afterSwipe(tr, 'RIGHT', lightsAre('red')); } },
    { id: 'L7', emo: '✨', title: 'Blink blink', concept: 'Loops', start: [TB.run],
      text: 'Make the lights blink 3 times! Put these inside 🔁 repeat: lights on, wait, lights off, wait.',
      toolbox: [TB.repeat, TB.all, TB.off, TB.wait],
      hint: 'Inside the repeat: 💡 colour, ⏳ wait, 💡 off, ⏳ wait.',
      check: function (tr) { return has('controls_repeat_ext') && blinks(tr) >= 3; } },
    { id: 'L8', emo: '🪩', title: 'Disco forever', concept: 'Loops', start: [TB.run],
      text: 'Make a disco! Use 🔁 forever to keep changing colours. Use at least 2 colours. Press ■ to stop it.',
      toolbox: [TB.forever, TB.all, TB.random, TB.wait, TB.sound],
      hint: 'Inside forever: 💡 a colour, ⏳ wait, 💡 another colour, ⏳ wait.',
      check: function (tr) {
        var cols = {}; lightStates(tr).forEach(function (e) { if (allOf(e.s, e.s[0]) && e.s[0] !== 'off') cols[e.s[0]] = 1; });
        return has('sm_forever') && Object.keys(cols).length >= 2 && lightStates(tr).length >= 4;
      } },
    { id: 'L9', emo: '👋', title: 'Hello hand', concept: 'Events', start: [],
      text: 'When your hand comes close, say hello and light up! Press ▶ Run, then wave over the sensor or hold ✋.',
      toolbox: [TB.hand, TB.say, TB.all, TB.sound], hint: 'Use the yellow “when my hand comes close” block, then 🗣 say and 💡.',
      check: function (tr) {
        var seen = false, said = false, lit = false;
        tr.forEach(function (e) { if (e.type === 'hand') seen = true; else if (seen && e.type === 'say') said = true; else if (seen && e.type === 'lights' && anyOn(e.s)) lit = true; });
        return said && lit;
      } },
    { id: 'L10', emo: '🎨', title: 'Your own show', concept: 'Create', start: [TB.run],
      text: 'Make ANYTHING you like! Use at least 6 blocks, then press ▶ Run.',
      toolbox: [TB.swipe, TB.hand, TB.all, TB.side, TB.random, TB.off, TB.sound, TB.say, TB.wait, TB.repeat, TB.forever],
      hint: 'Try mixing colours, sounds, waits and a loop!',
      check: function (tr, done) { return enabledBlocks() >= 6 && tr.length >= 2 && (done || tr.length >= 6); } }
  ],
  big: [
    { id: 'B1', emo: '👋', title: 'Hello, coder', concept: 'Sequence', start: [],
      text: 'When ▶ Run is pressed, make all the lights green AND say “Hello!”.', toolbox: [TB.run, TB.all, TB.say, TB.sound],
      hint: 'Start with the yellow “when ▶ Run is pressed” block. Snap 💡 and 🗣 under it.',
      check: function (tr) { return tr.some(lightsAre('green')) && tr.some(function (e) { return e.type === 'say'; }); } },
    { id: 'B2', emo: '🚦', title: 'Timed traffic light', concept: 'Waiting', start: [],
      text: 'Red for 2 seconds, yellow for 1 second, then green. Change the numbers in the ⏳ blocks.',
      toolbox: [TB.run, TB.all, TB.wait], hint: '💡 red, ⏳ 2, 💡 yellow, ⏳ 1, 💡 green.',
      check: function (tr) {
        return seqAll(tr, ['red', 'yellow', 'green']) &&
          tr.some(function (e) { return e.type === 'wait' && e.n === 2; }) && tr.some(function (e) { return e.type === 'wait' && e.n === 1; });
      } },
    { id: 'B3', emo: '🎮', title: 'Remote control', concept: 'Events', start: [],
      text: 'Make every swipe do something: left = blue, right = red, up = green, down = lights off. Press ▶ Run and test all 4!',
      toolbox: [TB.swipe, TB.all, TB.off, TB.sound], hint: 'You need four “when I swipe” blocks, one for each direction.',
      check: function (tr) {
        return afterSwipe(tr, 'LEFT', lightsAre('blue')) && afterSwipe(tr, 'RIGHT', lightsAre('red')) &&
          afterSwipe(tr, 'UP', lightsAre('green')) && afterSwipe(tr, 'DOWN', lightsAre('off'));
      } },
    { id: 'B4', emo: '🌀', title: 'Spin around', concept: 'Sequence', start: [],
      text: 'Light ONE side at a time going clockwise: top, right, bottom, left. Turn the lights off before each new side.',
      toolbox: [TB.run, TB.side, TB.off, TB.waitShort], hint: 'Repeat this 4 times: 💡 off, 💡 light a side, ⏳ wait 0.3.',
      check: function (tr) {
        return seqPreds(tr, ['top', 'right', 'bottom', 'left'].map(function (sd) { return function (s) { return onlySide(s, sd); }; }));
      } },
    { id: 'B5', emo: '🔁', title: 'Spin 3 times', concept: 'Loops', start: [],
      text: 'Copying blocks is boring! Put your spin inside 🔁 repeat so it spins 3 times.',
      toolbox: [TB.run, TB.repeat, TB.side, TB.off, TB.waitShort], hint: 'Put the whole spin (all 4 sides) inside one repeat 3 block.',
      check: function (tr) {
        var p = []; for (var k = 0; k < 3; k++) ['top', 'right', 'bottom', 'left'].forEach(function (sd) { p.push(function (s) { return onlySide(s, sd); }); });
        return has('controls_repeat_ext') && seqPreds(tr, p);
      } },
    { id: 'B6', emo: '🔢', title: 'Count the dots', concept: 'Counting', start: [],
      text: 'Fill the ring one dot at a time. Use “count with i from 1 to 8” and put the orange <i>i</i> block into “light dot number”.',
      toolbox: [TB.run, TB.forI, TB.dot, TB.getI, TB.waitShort, TB.off],
      hint: 'Inside the count loop: 💡 light dot number (i), then ⏳ wait. Drag the orange “i” into the dot number slot.',
      check: function (tr) {
        var seen = {}; tr.forEach(function (e) { if (e.type === 'dot') seen[e.n] = 1; });
        for (var k = 1; k <= 8; k++) if (!seen[k]) return false;
        return has('controls_for') && has('variables_get');
      } },
    { id: 'B7', emo: '🤔', title: 'Hand detector', concept: 'If / else', start: [],
      text: 'Forever: IF hand is near → green, ELSE → red. Press ▶ Run, then move your hand over and away (or hold ✋).',
      toolbox: [TB.run, TB.forever, TB.ifelse, TB.near, TB.all, TB.waitShort],
      hint: 'Put the “if / else” inside forever. Drag “✋ hand is near” into the IF slot.',
      check: function (tr) {
        var g = lightStates(tr).some(function (e) { return e.hand && allOf(e.s, 'green'); });
        var r = lightStates(tr).some(function (e) { return !e.hand && allOf(e.s, 'red'); });
        return has('controls_if') && has('sm_hand_near') && g && r;
      } },
    { id: 'B8', emo: '📦', title: 'Swipe counter', concept: 'Variables', start: [],
      text: 'Make a counter! When ▶ Run: set count to 0. When you swipe right: change count by 1, then say count. Swipe a few times!',
      toolbox: [TB.run, TB.swipe, TB.setCount, TB.changeCount, TB.say, TB.getCount, TB.sound],
      hint: 'Under “when I swipe right”: “change count by 1”, then 🗣 say, with the orange “count” block in the say slot.',
      check: function (tr) {
        var said = {}; tr.forEach(function (e) { if (e.type === 'say') said[e.text] = 1; });
        return has('variables_set') && has('math_change') && said['1'] && said['2'];
      } },
    { id: 'B9', emo: '🎲', title: 'Magic dice', concept: 'Random', start: [],
      text: 'When you swipe UP: say a random number from 1 to 6 and make the lights a random colour.',
      toolbox: [TB.swipe, TB.rand16, TB.say, TB.random, TB.sound],
      hint: 'Put the “random integer from 1 to 6” block into the 🗣 say slot.',
      check: function (tr) {
        return has('math_random_int') && afterSwipe(tr, 'UP', function (e) { return e.type === 'say' && /^[1-6]$/.test(e.text); });
      } },
    { id: 'B10', emo: '🏆', title: 'Reaction game', concept: 'Create', start: [],
      text: 'Invent a game! Idea: wait a random time, turn the lights green, then swipe as fast as you can to score a point. Use a variable, random and a swipe event.',
      toolbox: null, hint: 'Try: when Run → set score to 0, wait (random 1–5), 💡 green. When swipe → change score by 1, say score.',
      check: function (tr, done) {
        return (has('variables_set') || has('math_change')) && has('math_random_int') && has('sm_when_swipe') &&
          tr.some(function (e) { return e.type === 'swipe'; }) && (done || tr.length >= 4);
      } }
  ]
};

function fullToolbox(track) {
  var cats = [
    { kind: 'category', name: 'Events', colour: HUE.event, contents: blocks([TB.run, TB.swipe, TB.hand]) },
    { kind: 'category', name: 'Lights', colour: HUE.light, contents: blocks(track === 'big' ? [TB.all, TB.side, TB.dot, TB.random, TB.off] : [TB.all, TB.side, TB.random, TB.off]) },
    { kind: 'category', name: 'Sound', colour: HUE.sound, contents: blocks([TB.sound, TB.say]) },
    { kind: 'category', name: 'Control', colour: HUE.control, contents: blocks(track === 'big' ? [TB.wait, TB.repeat, TB.forever, TB.if_, TB.ifelse, TB.forI] : [TB.wait, TB.repeat, TB.forever]) },
    { kind: 'category', name: 'Sensor', colour: HUE.sensor, contents: blocks(track === 'big' ? [TB.near, TB.closeness] : [TB.near]) }
  ];
  if (track === 'big') {
    cats.push({ kind: 'category', name: 'Logic', colour: 210, contents: blocks([TB.compare, { type: 'logic_operation' }, { type: 'logic_negate' }, { type: 'logic_boolean' }]) });
    cats.push({ kind: 'category', name: 'Maths', colour: 230, contents: blocks([TB.number, { type: 'math_arithmetic' }, TB.rand16, { type: 'text' }]) });
    cats.push({ kind: 'category', name: 'Variables', colour: 330, custom: 'VARIABLE' });
  } else {
    cats[2].contents = blocks([TB.sound, TB.say]);
    cats[2 + 1].contents = blocks([TB.wait, TB.repeat, TB.forever, TB.ifelse]);
  }
  return { kind: 'categoryToolbox', contents: cats };
}
function blocks(list) { return list.map(function (b) { var o = JSON.parse(JSON.stringify(b)); o.kind = 'block'; return o; }); }

// ======================================================================
// Screens
// ======================================================================
var track = 'little', mission = null, ws = null;

function show(id) {
  ['home', 'map', 'code'].forEach(function (s) { $(s).classList.toggle('hidden', s !== id); });
  if (id !== 'code') { stopProgram(true); setLights(lights.map(function () { return 'off'; })); }
}

function renderHome() {
  ['little', 'big'].forEach(function (t) {
    var n = Object.keys(S.done[t]).length;
    $(t === 'little' ? 'starsLittle' : 'starsBig').textContent = '⭐ ' + n + ' / ' + MISSIONS[t].length;
  });
  $('soundBtn').textContent = S.sound ? '🔊 Sound on' : '🔇 Sound off';
  $('btHelp').innerHTML = btHelpText();
  showSensorMsg(kano.connected ? '✅ Sensor connected!' : '🔌 Sensor not connected');
  show('home');
}

function renderMap() {
  var list = MISSIONS[track], tiles = $('tiles');
  tiles.innerHTML = '';
  $('mapTitle').textContent = track === 'little' ? '🐣 Little Coder missions' : '🚀 Big Coder missions';
  $('mapStars').textContent = '⭐ ' + Object.keys(S.done[track]).length + ' / ' + list.length;
  list.forEach(function (m, i) {
    var unlocked = i === 0 || S.done[track][list[i - 1].id] || S.done[track][m.id];
    var b = document.createElement('button');
    b.className = 'tile' + (unlocked ? '' : ' locked');
    b.innerHTML = (S.done[track][m.id] ? '<div class="done">⭐</div>' : '') +
      '<div class="n">' + (i + 1) + '</div><div class="e">' + (unlocked ? m.emo : '🔒') + '</div>' +
      '<div class="t">' + m.title + '</div><div class="c" style="background:' + CONCEPT_COL[m.concept] + '">' + m.concept + '</div>';
    b.onclick = function () {
      if (!unlocked) { toast('Finish mission ' + i + ' first!'); return; }
      openMission(m);
    };
    tiles.appendChild(b);
  });
  var f = document.createElement('button');
  f.className = 'tile free';
  f.innerHTML = '<div class="n">anytime</div><div class="e">🛝</div><div class="t">Free Code</div><div class="c" style="background:#555">Play</div>';
  f.onclick = function () { openMission(null); };
  tiles.appendChild(f);
  show('map');
}

function missionUses(type) {
  if (!mission) return true;
  var tb = mission.toolbox || [];
  return !mission.toolbox || tb.some(function (b) { return b.type === type; }) || (mission.start || []).some(function (b) { return b.type === type; });
}

function openMission(m) {
  mission = m;
  show('code');
  var key = (m ? m.id : 'free-' + track);
  $('barTitle').textContent = m ? (MISSIONS[track].indexOf(m) + 1) + '. ' + m.title : '🛝 Free Code';
  $('mTitle').textContent = m ? m.emo + ' ' + m.title : '🛝 Free Code';
  $('mText').innerHTML = m ? m.text : 'Build anything! Your code is saved automatically. Every block is in the menu on the left.';
  var idea = m && IDEAS[m.concept];
  $('mIdea').innerHTML = idea || '';
  $('mIdea').classList.toggle('hidden', !idea);
  $('mHint').classList.add('hidden');
  $('hintBtn').classList.toggle('hidden', !m);
  $('showCodeBtn').classList.toggle('hidden', track !== 'big');
  $('slowBtn').classList.toggle('on', !!S.slow);
  setStatus('Press ▶ Run to start your code');

  if (ws) { ws.dispose(); ws = null; }
  var tb = (m && m.toolbox) ? { kind: 'flyoutToolbox', contents: blocks(m.toolbox) } : fullToolbox(track);
  ws = Blockly.inject('blockly', {
    toolbox: tb, renderer: 'zelos', trashcan: true, media: 'lib/media/', sounds: true,
    zoom: { controls: true, wheel: false, pinch: true, startScale: track === 'little' ? 0.85 : 0.72, maxScale: 2, minScale: 0.4 },
    move: { scrollbars: true, drag: true, wheel: true }
  });
  ws.addChangeListener(Blockly.Events.disableOrphans);
  // load saved code, or the starting blocks
  var saved = S.ws[key];
  if (saved) { try { Blockly.serialization.workspaces.load(saved, ws); } catch (e) { saved = null; } }
  if (!saved) {
    var start = m ? m.start : [TB.run];
    start.forEach(function (b, i) {
      var blk = Blockly.serialization.blocks.append(JSON.parse(JSON.stringify(b)), ws);
      blk.moveBy(40, 40 + i * 120);
    });
  }
  ws.addChangeListener(function (e) {
    if (e.isUiEvent) return;
    S.ws[key] = Blockly.serialization.workspaces.save(ws); save();
  });
  setTimeout(function () { Blockly.svgResize(ws); }, 50);
  if (m && track === 'little') setTimeout(function () { speak(stripHtml(m.text)); }, 400);
}

function stripHtml(h) { var d = document.createElement('div'); d.innerHTML = h; return d.textContent; }

function setStatus(t, kind) {
  var el = $('status'); el.textContent = t; el.className = kind || '';
}
function hintPulse() { if (mission) { $('mHint').innerHTML = '💡 ' + mission.hint; $('mHint').classList.remove('hidden'); } }

function checkMission(done) {
  if (!mission || !rt || rt.won) return;
  var ok = false;
  try { ok = mission.check(trace, done); } catch (e) { ok = false; }
  if (ok) { rt.won = true; winMission(); }
  else if (done) {
    setStatus('Almost! Look at the mission again, or tap 💡 for a hint.', 'err');
  }
}

function winMission() {
  var m = mission, r = rt, first = !S.done[track][m.id];
  S.done[track][m.id] = true; save();
  setStatus('⭐ Mission complete!', 'ok');
  SOUNDS.magic();
  setTimeout(function () {
    if (mission !== m || rt !== r) return; // they already moved on or pressed Run again
    stopProgram(true);
    rainbowLights();
    var list = MISSIONS[track], idx = list.indexOf(m), next = list[idx + 1];
    speak(track === 'little' ? 'Great job! You did it!' : 'Mission complete!');
    openModal('<div class="star">⭐</div><h2>Mission complete!</h2><p>' + (IDEAS[m.concept] || '') + '</p>' +
      (first ? '' : '<p style="font-size:15px;color:#777">(You already had this star.)</p>') +
      '<div class="row">' +
      '<button class="big blue" id="mStay">Keep playing</button>' +
      (next ? '<button class="big" id="mNext">Next mission ▶</button>' : '<button class="big" id="mNext">All done! 🏆</button>') + '</div>');
    $('mStay').onclick = closeModal;
    $('mNext').onclick = function () { closeModal(); if (next) openMission(next); else renderMap(); };
  }, 900);
}

async function rainbowLights() {
  for (var k = 0; k < 16; k++) {
    var a = []; for (var i = 0; i < 8; i++) a.push(COLOUR_NAMES[(i + k) % 7]); a.push('white');
    lights = a; renderLights(); sendLeds(true);
    await sleep(110);
  }
  lights = lights.map(function () { return 'off'; }); renderLights(); sendLeds(true);
}

function openModal(html) { $('modalBox').innerHTML = html; $('modal').classList.remove('hidden'); }
function closeModal() { $('modal').classList.add('hidden'); }
function toast(t) {
  openModal('<p style="font-size:22px;font-weight:800">' + t + '</p><button class="big" id="tOk">OK</button>');
  $('tOk').onclick = closeModal;
}

// ======================================================================
// On-screen sensor
// ======================================================================
var ledEls = [];
(function buildVirtualSensor() {
  var vs = $('vs');
  ['top', 'right', 'bottom', 'left'].forEach(function (s) {
    var g = document.createElement('div'); g.className = 'glow'; g.id = 'glow-' + s;
    var st = g.style;
    if (s === 'top') { st.left = '10%'; st.right = '10%'; st.top = '-6px'; st.height = '30%'; }
    if (s === 'bottom') { st.left = '10%'; st.right = '10%'; st.bottom = '-6px'; st.height = '30%'; }
    if (s === 'left') { st.top = '10%'; st.bottom = '10%'; st.left = '-6px'; st.width = '30%'; }
    if (s === 'right') { st.top = '10%'; st.bottom = '10%'; st.right = '-6px'; st.width = '30%'; }
    st.background = 'radial-gradient(closest-side, rgba(180,230,255,.75), rgba(180,230,255,0))';
    vs.appendChild(g);
  });
  for (var i = 0; i < 9; i++) {
    var d = document.createElement('div'); d.className = 'led' + (i === 8 ? ' c' : '');
    if (i < 8) {
      var ang = (-67.5 + 45 * i) * Math.PI / 180;
      d.style.left = (50 + 36 * Math.cos(ang)) + '%'; d.style.top = (50 + 36 * Math.sin(ang)) + '%';
    } else { d.style.left = '50%'; d.style.top = '50%'; }
    vs.appendChild(d); ledEls.push(d);
  }
})();

function renderLights() {
  for (var i = 0; i < 9; i++) {
    var c = lights[i], el = ledEls[i];
    el.style.background = CSS[c] || CSS.off;
    el.style.boxShadow = c === 'off' ? 'inset 0 0 0 2px #3a3e4a' : '0 0 14px 4px ' + CSS[c];
  }
}
function updateGlow() {
  ['top', 'right', 'bottom', 'left'].forEach(function (s, i) { $('glow-' + s).style.opacity = (hand[i] / 255).toFixed(2); });
}

// Drag a finger across the on-screen sensor = a hand moving over the real one
(function virtualHand() {
  var vs = $('vs'), down = false;
  function feed(x, y) {
    var r = vs.getBoundingClientRect();
    var nx = ((x - r.left) / r.width) * 2 - 1, ny = ((y - r.top) / r.height) * 2 - 1;
    function c(v) { return Math.max(0, Math.min(1, v)); }
    var base = 70;
    handInput([base + c(-ny) * 185, base + c(nx) * 185, base + c(ny) * 185, base + c(-nx) * 185].map(Math.round), 'touch');
  }
  function end() { if (down) { down = false; handInput([0, 0, 0, 0], 'touch'); } }
  vs.addEventListener('touchstart', function (e) { e.preventDefault(); down = true; feed(e.touches[0].clientX, e.touches[0].clientY); }, { passive: false });
  vs.addEventListener('touchmove', function (e) { e.preventDefault(); if (down) feed(e.touches[0].clientX, e.touches[0].clientY); }, { passive: false });
  vs.addEventListener('touchend', end); vs.addEventListener('touchcancel', end);
  vs.addEventListener('mousedown', function (e) { down = true; feed(e.clientX, e.clientY); });
  window.addEventListener('mousemove', function (e) { if (down) feed(e.clientX, e.clientY); });
  window.addEventListener('mouseup', end);

  var hb = $('handBtn');
  function hOn(e) { e.preventDefault(); hb.classList.add('press'); handInput([200, 200, 200, 200], 'touch'); }
  function hOff() { if (hb.classList.contains('press')) { hb.classList.remove('press'); handInput([0, 0, 0, 0], 'touch'); } }
  hb.addEventListener('touchstart', hOn, { passive: false }); hb.addEventListener('touchend', hOff);
  hb.addEventListener('mousedown', hOn); window.addEventListener('mouseup', hOff);
})();

document.querySelectorAll('.arrow[data-swipe]').forEach(function (b) {
  b.addEventListener('click', function () { fireSwipe(b.getAttribute('data-swipe')); });
});
document.addEventListener('keydown', function (e) {
  if ($('code').classList.contains('hidden')) return;
  if (document.activeElement && /INPUT|TEXTAREA/.test(document.activeElement.tagName)) return;
  if (document.querySelector('.blocklyWidgetDiv input, .blocklyHtmlInput')) return;
  var m = { ArrowLeft: 'LEFT', ArrowRight: 'RIGHT', ArrowUp: 'UP', ArrowDown: 'DOWN' }[e.key];
  if (m) { e.preventDefault(); fireSwipe(m); }
});

// ======================================================================
// Sensor check (settings)
// ======================================================================
var checkTimer = null;
function openSensorCheck() {
  openModal('<h2>🛠 Sensor check</h2>' +
    '<p style="font-size:16px">Wave your hand over the sensor. The bars show how close it is on each side.</p>' +
    '<div class="bars"><div id="bN"><span>top</span></div><div id="bE"><span>right</span></div><div id="bS"><span>bottom</span></div><div id="bW"><span>left</span></div></div>' +
    '<p style="margin-top:30px">Last swipe: <b id="lastSwipe">-</b></p>' +
    '<p style="font-size:15px">If swipes come out backwards, tick these:</p>' +
    '<label class="chk"><input type="checkbox" id="fx"> Flip left / right</label>' +
    '<label class="chk"><input type="checkbox" id="fy"> Flip up / down</label>' +
    '<div class="row"><button class="big blue" id="ledTest">🌈 Test lights</button><button class="big" id="ckDone">Done</button></div>');
  $('fx').checked = !!S.flipX; $('fy').checked = !!S.flipY;
  $('fx').onchange = function () { S.flipX = this.checked; save(); };
  $('fy').onchange = function () { S.flipY = this.checked; save(); };
  $('ledTest').onclick = rainbowLights;
  $('ckDone').onclick = function () { clearInterval(checkTimer); closeModal(); };
  clearInterval(checkTimer);
  checkTimer = setInterval(function () {
    if (!$('bN')) { clearInterval(checkTimer); return; }
    ['bN', 'bE', 'bS', 'bW'].forEach(function (id, i) { $(id).style.height = Math.max(4, hand[i] / 255 * 120) + 'px'; });
  }, 60);
}
var _fireSwipe = fireSwipe;
fireSwipe = function (dir) { var el = $('lastSwipe'); if (el) el.textContent = dir; _fireSwipe(dir); };

// ======================================================================
// Wire up buttons
// ======================================================================
$('connectBtn').onclick = connectSensor;
$('soundBtn').onclick = function () { S.sound = !S.sound; save(); renderHome(); };
$('settingsBtn').onclick = openSensorCheck;
document.querySelectorAll('.track').forEach(function (b) {
  b.onclick = function () { unlockAudio(); track = b.getAttribute('data-track'); renderMap(); };
});
$('mapBack').onclick = renderHome;
$('codeBack').onclick = function () { if (ws) { ws.dispose(); ws = null; } renderMap(); };
$('runBtn').onclick = runProgram;
$('stopBtn').onclick = function () { stopProgram(false); };
$('slowBtn').onclick = function () { S.slow = !S.slow; save(); this.classList.toggle('on', S.slow); toastStatus(S.slow ? '🐢 Slow motion on: watch each block light up!' : '🐇 Normal speed'); };
$('readBtn').onclick = function () { unlockAudio(); var t = mission ? mission.text : $('mText').textContent; speak(stripHtml(t)); };
$('hintBtn').onclick = function () { hintPulse(); if (track === 'little' && mission) speak(mission.hint); };
$('showCodeBtn').onclick = function () {
  var code;
  try { code = buildCode(false).replace(/api\./g, '').trim(); } catch (e) { code = '// ' + e.message; }
  if (!code) code = '// Snap some blocks under a yellow "when…" block first!';
  openModal('<h2>&lt;/&gt; Your real code</h2><p style="font-size:15px">This is JavaScript, a real programming language. Your blocks turn into this!</p>' +
    '<div id="codeView"></div><div class="row" style="margin-top:12px"><button class="big" id="cvOk">Cool!</button></div>');
  $('codeView').textContent = code;
  $('cvOk').onclick = closeModal;
};
$('modal').addEventListener('click', function (e) { if (e.target === $('modal')) { clearInterval(checkTimer); closeModal(); } });
function toastStatus(t) { setStatus(t); }
window.addEventListener('resize', function () { if (ws) Blockly.svgResize(ws); });

function showBubble(t) { var b = $('bubble'); b.textContent = '💬 ' + t; b.classList.remove('hidden'); }
function hideBubble() { $('bubble').classList.add('hidden'); }

renderLights();
renderHome();
