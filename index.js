'use strict';
const { FourHeat, STATE_NAMES, OFF_STATES: SEL_OFF, HEATING_STATES: SEL_HEAT, BLOCK_STATES } = require('./fourheat');
const { Lite, STATES: LITE_NAMES, ERRORS: LITE_ERRORS } = require('./lite');
const { ExtraSensors } = require('./sensors');

// Lite (2WC): statuscodes volgens docs van pafernanr/homeassistant-4heatlite
const LITE_OFF = new Set([0, 7]);
const LITE_HEAT = new Set([1, 2, 3, 4, 5, 6, 10, 13, 30, 31, 32, 33, 34]);

const PLUGIN = 'homebridge-4heat-lite';
const PLATFORM = 'FourHeatLite';

module.exports = (api) => api.registerPlatform(PLATFORM, FourHeatPlatform);

class FourHeatPlatform {
  constructor(log, config, api) {
    this.log = log;
    this.config = config || {};
    this.api = api;
    this.accessories = [];
    if (!this.config.host) {
      log.error('Geen "host" ingesteld (bv. 192.168.1.47).');
      return;
    }
    api.on('didFinishLaunching', () => this.setup());
  }

  configureAccessory(acc) { this.accessories.push(acc); }

  // Losse accessoires voor sensoren: Woning toont die altijd als eigen tegel, extra services aan een bestaand accessoire vaak niet.
  getAccessory(key, name) {
    const uuid = this.api.hap.uuid.generate(`4heat-${this.config.host}-${key}`);
    let a = this.accessories.find((x) => x.UUID === uuid);
    if (!a) {
      a = new this.api.platformAccessory(name, uuid);
      this.api.registerPlatformAccessories(PLUGIN, PLATFORM, [a]);
      this.accessories.push(a);
    }
    return a;
  }

  sensorUuid(key) { return this.api.hap.uuid.generate(`4heat-${this.config.host}-${key}`); }
  hasAccessory(key) { return this.accessories.some((x) => x.UUID === this.sensorUuid(key)); }
  removeAccessory(key) {
    const a = this.accessories.find((x) => x.UUID === this.sensorUuid(key));
    if (!a) return;
    this.api.unregisterPlatformAccessories(PLUGIN, PLATFORM, [a]);
    this.accessories.splice(this.accessories.indexOf(a), 1);
  }

  setup() {
    const { hap } = this.api;
    const c = this.config;
    const name = c.name || 'Pelletkachel';
    const uuid = hap.uuid.generate(`4heat-${c.host}`);
    let acc = this.accessories.find((a) => a.UUID === uuid);
    if (!acc) {
      acc = new this.api.platformAccessory(name, uuid);
      this.api.registerPlatformAccessories(PLUGIN, PLATFORM, [acc]);
    }
    new FourHeatAccessory(this, acc);
  }
}

class FourHeatAccessory {
  constructor(platform, acc) {
    this.log = platform.log;
    this.api = platform.api;
    const { Service, Characteristic } = this.api.hap;
    this.S = Service; this.C = Characteristic;
    const c = platform.config;
    this.cfg = {
      debug: c.debug === true,
      protocol: c.protocol === 'sel' ? 'sel' : 'lite',
      pollInterval: Math.max(30, c.pollInterval || 60) * 1000,
      tempReg: String(c.temperatureRegister || '30017').replace(/^[A-Z]/, ''),
      targetReg: String(c.targetRegister || '20180').replace(/^[A-Z]/, ''),
      min: c.minTemp ?? (c.protocol === 'sel' ? 30 : 10),
      max: c.maxTemp ?? (c.protocol === 'sel' ? 80 : 30),
      exhaust: c.exhaustSensor !== false,
      staleMinutes: Number(c.staleAfterMinutes) || 0, // 0 = nooit 'Geen reactie' tonen, altijd laatste waarde
      faultSensors: c.faultSensors !== false,
      blockStart: c.blockStartOnFault !== false,
      pelletErrors: Array.isArray(c.pelletErrors) ? c.pelletErrors.map(Number) : [3],
    };
    this.dev = new FourHeat({ host: c.host, port: c.port || 80, log: this.log });
    this.lite = this.cfg.protocol === 'lite' ? new Lite(this.dev, { exhaust: this.cfg.exhaust }) : null;
    this.OFF = this.lite ? LITE_OFF : SEL_OFF;
    this.HEAT = this.lite ? LITE_HEAT : SEL_HEAT;
    this.NAMES = this.lite ? LITE_NAMES : STATE_NAMES;
    this.state = { code: 0, temp: 20, target: 60, error: 0, exhaust: 0, ok: false };

    acc.getService(Service.AccessoryInformation)
      .setCharacteristic(Characteristic.Manufacturer, 'Tiemme')
      .setCharacteristic(Characteristic.Model, '4Heat Lite')
      .setCharacteristic(Characteristic.SerialNumber, c.host);

    this.th = acc.getService(Service.Thermostat) || acc.addService(Service.Thermostat, acc.displayName);
    const th = this.th;
    th.getCharacteristic(Characteristic.TargetHeatingCoolingState)
      .setProps({ validValues: [0, 1] })
      .onGet(() => this.state.code !== undefined && this.OFF.has(this.state.code) ? 0 : 1)
      .onSet((v) => this.setPower(v === 1));
    th.getCharacteristic(Characteristic.CurrentHeatingCoolingState)
      .setProps({ validValues: [0, 1] })
      .onGet(() => (this.HEAT.has(this.state.code) ? 1 : 0));
    th.getCharacteristic(Characteristic.CurrentTemperature)
      .setProps({ minValue: -20, maxValue: 150, minStep: 0.1 })
      .onGet(() => this.fresh(this.state.temp));
    th.getCharacteristic(Characteristic.TargetTemperature)
      .setProps({ minValue: this.cfg.min, maxValue: this.cfg.max, minStep: this.lite ? 0.5 : 1 })
      .onGet(() => this.fresh(this.clamp(this.state.target)))
      .onSet((v) => this.setTarget(v));
    th.getCharacteristic(Characteristic.TemperatureDisplayUnits).updateValue(0);
    th.getCharacteristic(Characteristic.StatusFault)
      || th.addOptionalCharacteristic(Characteristic.StatusFault);
    th.getCharacteristic(Characteristic.StatusFault).onGet(() => (this.faulted() ? 1 : 0));

    // Oude versies hingen de sensoren als extra service aan dit accessoire: opruimen.
    for (const old of [...(acc.services || [])]) {
      if (['exhaust', 'fault', 'pellets'].includes(old.subtype) || old.displayName === 'Rookgas') acc.removeService(old);
    }
    const sensorAcc = (key, name) => {
      const a = platform.getAccessory(key, name);
      a.getService(Service.AccessoryInformation)
        .setCharacteristic(Characteristic.Manufacturer, 'Tiemme')
        .setCharacteristic(Characteristic.Model, '4Heat Lite')
        .setCharacteristic(Characteristic.SerialNumber, `${c.host}-${key}`);
      return a;
    };

    if (this.cfg.exhaust) {
      const a = sensorAcc('exhaust', 'Rookgas');
      this.ex = a.getService(Service.TemperatureSensor) || a.addService(Service.TemperatureSensor, 'Rookgas');
      this.ex.getCharacteristic(Characteristic.CurrentTemperature)
        .setProps({ minValue: -20, maxValue: 1000 })
        .onGet(() => {
          if (this.state.exhaust === null) throw new this.api.hap.HapStatusError(-70402); // onbekend, geen valse 0
          return this.fresh(this.state.exhaust);
        });
    }

    if (this.cfg.faultSensors) {
      // Contact 'niet gesloten' = alarm: dan geeft Woning een melding en kun je er automations op zetten.
      const mkSensor = (name, key, fn) => {
        const a = sensorAcc(key, name);
        const sv = a.getService(Service.ContactSensor) || a.addService(Service.ContactSensor, name);
        sv.getCharacteristic(Characteristic.ContactSensorState).onGet(() => { this.fresh(0); return fn() ? 1 : 0; });
        return sv;
      };
      this.faultSvc = mkSensor('Kachel storing', 'fault', () => this.stoveFault());
      this.pelletSvc = mkSensor('Pellets op', 'pellets', () => this.pelletsEmpty());
    }

    if (this.lite) this.extra = new ExtraSensors(platform, this.lite, this.cfg.pollInterval, sensorAcc);
    else if (Object.values(c.sensors || {}).includes(true)) this.log.warn('Extra sensoren werken alleen met de 4HEAT Lite-module.');

    this.failures = 0;
    this.loop();
    this.api.on('shutdown', () => clearTimeout(this.timer));
  }

  // Poll-lus met backoff: als de module niet reageert, wacht langer (max 10x) zodat hij kan herstellen.
  async loop() {
    await this.poll();
    if (this.extra && this.state.ok) await this.extra.pollNext();
    const factor = Math.min(2 ** this.failures, 4);
    this.timer = setTimeout(() => this.loop(), this.cfg.pollInterval * factor);
  }

  stoveFault() { return this.state.ok && (BLOCK_STATES.has(this.state.code) || this.state.error > 0); }
  pelletsEmpty() { return this.state.ok && this.cfg.pelletErrors.includes(this.state.error); }
  errorText(code) {
    const name = `Er${String(code).padStart(2, '0')}`;
    const txt = LITE_ERRORS[code] ? ` (${LITE_ERRORS[code]})` : '';
    const hint = this.cfg.pelletErrors.includes(code) ? ', mogelijk pellets op' : '';
    return `${name}${txt}${hint}`;
  }

  clamp(v) { return Math.min(this.cfg.max, Math.max(this.cfg.min, v)); }
  faulted() { return BLOCK_STATES.has(this.state.code) || this.state.error > 0 || !this.state.ok; }
  fresh(v) {
    const m = this.cfg.staleMinutes;
    const stale = m > 0 && this.state.lastOk && Date.now() - this.state.lastOk > Math.max(m * 60 * 1000, 3 * this.cfg.pollInterval);
    if (stale || (!this.state.ok && !this.state.seen)) { // toon 'Geen reactie' i.p.v. een oude waarde
      throw new this.api.hap.HapStatusError(-70402); // SERVICE_COMMUNICATION_FAILURE
    }
    return v;
  }

  async poll() {
    try {
      const s = this.state;
      if (this.lite) {
        const r = await this.lite.status();
        s.code = r.state; s.error = r.error; s.exhaust = r.exhaust; s.temp = r.room;
        if (r.target !== null) s.target = r.target;
        if (this.cfg.debug) this.log.info(`poll: state=${r.state} room=${r.room} target=${r.target} exhaust=${r.exhaust} raw=${String(r.raw).slice(0, 120)}`);
      } else {
        const r = await this.dev.status();
        const v = (id, d) => (r[id] ? r[id].value : d);
        s.code = v('30001', s.code);
        s.error = v('30002', 0);
        s.exhaust = v('30005', s.exhaust);
        const t = r[this.cfg.tempReg];
        if (t) s.temp = t.value;
        const tg = r[this.cfg.targetReg];
        if (tg) s.target = tg.value;
      }
      if (!s.ok) this.log.info('Verbonden met 4Heat.');
      s.ok = s.seen = true;
      s.lastOk = Date.now();
      this.failures = 0;
      this.log.debug(`Status ${s.code} (${this.NAMES[s.code] || '?'}) temp=${s.temp} doel=${s.target} fout=${s.error}`);
      this.push();
    } catch (e) {
      if (this.state.ok) this.log.warn(`4Heat niet bereikbaar: ${e.message}`);
      else this.log.debug(`4Heat poll mislukt: ${e.message}`);
      this.state.ok = false;
      this.failures = Math.min(this.failures + 1, 4);
      this.th.updateCharacteristic(this.C.StatusFault, 1);
    }
  }

  push() {
    const { C, th, state: s } = this;
    th.updateCharacteristic(C.CurrentTemperature, s.temp);
    th.updateCharacteristic(C.TargetTemperature, this.clamp(s.target));
    th.updateCharacteristic(C.TargetHeatingCoolingState, this.OFF.has(s.code) ? 0 : 1);
    th.updateCharacteristic(C.CurrentHeatingCoolingState, this.HEAT.has(s.code) ? 1 : 0);
    th.updateCharacteristic(C.StatusFault, this.faulted() ? 1 : 0);
    if (s.error !== (s.lastError ?? 0)) {
      if (s.error > 0) this.log.warn(`Storing van de kachel: ${this.errorText(s.error)}`);
      else this.log.info('Storing van de kachel is weg.');
      s.lastError = s.error;
    }
    if (this.faultSvc) {
      this.faultSvc.updateCharacteristic(C.ContactSensorState, this.stoveFault() ? 1 : 0);
      this.pelletSvc.updateCharacteristic(C.ContactSensorState, this.pelletsEmpty() ? 1 : 0);
    }
    if (this.ex && s.exhaust !== null) this.ex.updateCharacteristic(C.CurrentTemperature, s.exhaust);
  }

  // Kort: Woning breekt een opdracht af als het antwoord te lang duurt.
  async refreshFault() {
    if (!this.lite) return this.poll();
    try {
      const d = await this.lite.quickStatus();
      this.state.code = d.state; this.state.error = d.error;
    } catch (e) {
      this.log.warn(`Status controleren mislukt: ${e.message}`);
      throw new this.api.hap.HapStatusError(-70402); // onbekende status: niet aanzetten
    }
  }

  async setPower(on) {
    if (on && this.cfg.blockStart) {
      await this.refreshFault(); // verse status: een melding van een minuut geleden kan verouderd zijn
      if (this.stoveFault()) {
        this.log.warn(`Aanzetten geweigerd: kachel meldt storing ${this.errorText(this.state.error)} (status ${this.NAMES[this.state.code] || this.state.code}). Los de oorzaak op en ontgrendel de kachel zelf.`);
        setTimeout(() => this.push(), 1000);
        throw new this.api.hap.HapStatusError(this.api.hap.HAPStatus?.NOT_ALLOWED_IN_CURRENT_STATE ?? -70412);
      }
    }
    this.log.info(`Kachel ${on ? 'aan' : 'uit'}`);
    try {
      const d = this.lite || this.dev;
      await (on ? d.powerOn() : d.powerOff());
    } catch (e) {
      this.log.error(`Schakelen mislukt: ${e.message}`);
      throw new this.api.hap.HapStatusError(-70402);
    }
    setTimeout(() => this.poll(), 8000);
  }

  async setTarget(v) {
    this.log.info(`Doeltemperatuur ${v}°C`);
    try {
      if (this.lite) await this.lite.setTarget(this.clamp(v));
      else await this.dev.setTarget(this.clamp(v), this.cfg.targetReg);
      this.state.target = v;
    } catch (e) {
      this.log.error(`Instellen mislukt: ${e.message}`);
      throw new this.api.hap.HapStatusError(-70402);
    }
  }
}
