#!/usr/bin/env node
'use strict';
const http = require('http');
const { FourHeat, STATE_NAMES } = require('./fourheat');
const { Lite, STATES, ERRORS } = require('./lite');

const HOST = process.env.FOURHEAT_HOST || '192.168.1.47';
const PORT = parseInt(process.env.FOURHEAT_PORT || '80', 10);
const WEB_PORT = parseInt(process.env.WEB_PORT || '8080', 10);
const TEMP_REG = process.env.TEMP_REG || '30017';
const TARGET_REG = process.env.TARGET_REG || '20180';
const dev = new FourHeat({ host: HOST, port: PORT });

function summarize(regs) {
  const v = (id) => (regs[id] ? regs[id].value : null);
  const code = v('30001');
  return {
    statusCode: code,
    status: STATE_NAMES[code] || (code === null ? null : 'Onbekend'),
    error: v('30002'),
    exhaust: v('30005'),
    temperature: v(TEMP_REG),
    target: v(TARGET_REG),
    registers: Object.fromEntries(Object.entries(regs).map(([k, r]) => [`${r.type}${k}`, r.value])),
  };
}

// Kies automatisch Lite (2WC) of de oudere SEL/SEC-module.
let _proto;
async function proto() {
  if (_proto) return _proto;
  const want = process.env.PROTO || 'lite'; // jouw module is een Lite; PROTO=sel voor de oudere
  if (want === 'lite') return (_proto = new Lite(dev));
  if (want === 'sel') return (_proto = dev);
  let r = ''; try { r = await dev.send('["2WC","1","0310"]'); } catch (_) {}
  if (!Lite.detect(r)) return (_proto = dev);
  _proto = new Lite(dev); _proto.ingest(r);
  return _proto;
}
async function getStatus() {
  const p = await proto();
  if (!(p instanceof Lite)) return summarize(await dev.status());
  const s = await p.status();
  return { protocol: 'lite', statusCode: s.state, status: STATES[s.state] || 'Onbekend', on: s.on,
    error: s.error, errorText: ERRORS[s.error] || null, exhaust: s.exhaust, temperature: s.room, target: s.target, setpoints: s.setpoints,
    raw: [s.raw, s.rawTarget] };
}

async function cli(args) {
  const [cmd, arg] = args;
  switch (cmd) {
    case 'probe': { // laat ruwe antwoorden zien: alleen leesopdrachten
      for (const p of ['["2WC","1","0310"]', '["2WC","1","0312005a"]', '["SEL","0"]']) {
        console.log('>>', p);
        try { console.log('<<', JSON.stringify(await dev.send(p))); } catch (e) { console.log('!!', e.message); }
      }
      return;
    }
    case 'scan': { // alleen leesopdrachten, met pauze ertussen
      const list = ['["2WC","1","0310"]', '["2WC","1","0312fff7"]', '["2WC","1","0312ffe0"]', '["2WC","1","0312ffe8"]', '["2WC","1","03120069"]', '["2WC","1","030e01ed"]', '["2WC","1","030e016c"]', '["2WC","1","0312ffff"]', '["2WC","1","030c81"]'];
      for (const p of list) {
        if (p !== list[0]) await new Promise((r) => setTimeout(r, 4000));
        process.stdout.write(`>> ${p}\n`);
        try { console.log('<<', JSON.stringify(await dev.send(p))); } catch (e) { console.log('!!', e.message); }
      }
      return;
    }
    case 'status': console.log(JSON.stringify(await getStatus(), null, 2)); return;
    case 'on': console.log(await (await proto()).powerOn()); return;
    case 'off': console.log(await (await proto()).powerOff()); return;
    case 'set': {
      const n = Number(arg);
      if (!(n >= 10 && n <= 80)) throw new Error('Gebruik: set <10-80>');
      const p = await proto();
      console.log(p instanceof Lite ? await p.setTarget(n) : await p.setTarget(n, TARGET_REG)); return;
    }
    case 'raw': console.log(await dev.send(arg)); return;
    case 'serve': return serve();
    default:
      console.log(`Gebruik: node app.js <probe|scan|status|on|off|set N|raw '["SEL","0"]'|serve>
Env: FOURHEAT_HOST (${HOST}) FOURHEAT_PORT (${PORT}) WEB_PORT (${WEB_PORT}) TEMP_REG TARGET_REG`);
  }
}

const PAGE = `<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1">
<title>4Heat</title><style>body{font:18px system-ui;max-width:420px;margin:2em auto;padding:0 1em}
.big{font-size:3em;font-weight:600}button{font:inherit;padding:.6em 1em;margin:.2em}pre{font-size:12px;overflow:auto}</style>
<h1 id=st>…</h1><div class=big id=t>–</div><div>Rookgas: <span id=ex>–</span> °C · Doel: <span id=tg>–</span> °C</div>
<p><button onclick="act('on')">Aan</button><button onclick="act('off')">Uit</button>
<button onclick="setT(-1)">−</button><button onclick="setT(1)">+</button></p><div id=msg></div><pre id=raw></pre>
<script>let cur=60;
async function load(){try{const r=await(await fetch('api/status')).json();if(r.error&&!r.registers&&!r.raw)throw r;
st.textContent=r.status+(r.error?' (fout '+r.error+')':'');t.textContent=r.temperature+' °C';ex.textContent=r.exhaust;tg.textContent=r.target;cur=r.target||cur;raw.textContent=JSON.stringify(r.registers||r.raw);msg.textContent=''}catch(e){msg.textContent='Niet bereikbaar'}}
async function act(a,q=''){await fetch('api/'+a+q,{method:'POST'});setTimeout(load,2500)}
function setT(d){cur+=d;tg.textContent=cur;clearTimeout(window.h);window.h=setTimeout(()=>act('target','?value='+cur),800)}
load();setInterval(load,15000)</script>`;

function serve() {
  http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x');
    const json = (c, o) => { res.writeHead(c, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    try {
      if (req.method === 'GET' && u.pathname === '/') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end(PAGE); }
      if (req.method === 'GET' && u.pathname === '/api/status') return json(200, await getStatus());
      if (req.method === 'POST' && u.pathname === '/api/on') { await (await proto()).powerOn(); return json(200, { ok: true }); }
      if (req.method === 'POST' && u.pathname === '/api/off') { await (await proto()).powerOff(); return json(200, { ok: true }); }
      if (req.method === 'POST' && u.pathname === '/api/target') {
        const n = Number(u.searchParams.get('value'));
        if (!(n >= 10 && n <= 80)) return json(400, { error: 'value 10-80' });
        { const p = await proto(); await (p instanceof Lite ? p.setTarget(n) : p.setTarget(n, TARGET_REG)); } return json(200, { ok: true });
      }
      json(404, { error: 'not found' });
    } catch (e) { json(502, { error: e.message }); }
  }).listen(WEB_PORT, () => console.log(`4Heat web op http://0.0.0.0:${WEB_PORT} (geen login: alleen op je LAN!) -> ${HOST}:${PORT}`));
}

cli(process.argv.slice(2)).catch((e) => { console.error('Fout:', e.message); process.exit(1); });
