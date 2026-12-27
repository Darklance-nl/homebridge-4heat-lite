'use strict';
// Extra sensoren van de 4HEAT-module (standaard uit). Registernummers volgens rukru/homebridge-4heat; eigen implementatie.
// scale 'point': waarde in stappen volgens het aantal decimalen dat het statusblok meldt. 'percent': deel van min-max. 'raw': kale waarde.
const EXTRA_SENSORS = [
  { key: 'flameLight', reg: 'fffd', name: 'Vlamlicht', service: 'LightSensor', char: 'CurrentAmbientLightLevel', scale: 'raw' },
  { key: 'airFlow', reg: 'ffed', name: 'Luchtstroom', service: 'LightSensor', char: 'CurrentAmbientLightLevel', scale: 'raw' },
  { key: 'roomTemp', reg: 'fff7', name: 'Kamertemperatuur kachel', service: 'TemperatureSensor', char: 'CurrentTemperature', scale: 'point' },
  { key: 'externalTemp', reg: 'fff6', name: 'Buitentemperatuur kachel', service: 'TemperatureSensor', char: 'CurrentTemperature', scale: 'point' },
  { key: 'boilerTemp', reg: 'fffc', name: 'Ketelwater', service: 'TemperatureSensor', char: 'CurrentTemperature', scale: 'point' },
  { key: 'dhwTemp', reg: 'ffe2', name: 'Tapwater', service: 'TemperatureSensor', char: 'CurrentTemperature', scale: 'point' },
  { key: 'bufferTemp', reg: 'fffa', name: 'Buffervat', service: 'TemperatureSensor', char: 'CurrentTemperature', scale: 'point' },
  { key: 'flowTemp', reg: 'ffe4', name: 'Aanvoer', service: 'TemperatureSensor', char: 'CurrentTemperature', scale: 'point' },
  { key: 'waterPressure', reg: 'fffb', name: 'Waterdruk', service: 'HumiditySensor', char: 'CurrentRelativeHumidity', scale: 'percent' },
];
const LIMITS = { TemperatureSensor: [-50, 1000], HumiditySensor: [0, 100], LightSensor: [0.0001, 100000] };

const s16 = (h, i) => { const v = parseInt(h.substr(i * 2, 4), 16); return v > 32767 ? v - 65536 : v; };

/** Rekent een registerrecord (12 <reg> <waarde> <min> <max> ...) om naar een HomeKit-waarde, of null als dat niet kan. */
function convert(def, rec, decimals) {
  if (!rec || rec.length < 18) return null;
  const [value, min, max] = [s16(rec, 3), s16(rec, 5), s16(rec, 7)];
  let v = value;
  if (def.scale === 'point') v = value / 10 ** decimals;
  if (def.scale === 'percent') {
    if (max <= min) return null;
    v = Math.round(((value - min) / (max - min)) * 100);
  }
  const [lo, hi] = LIMITS[def.service];
  return Math.min(hi, Math.max(lo, v));
}

/** Leest per aanroep hooguit één sensor, om de beurt: de module is traag en raakt overbelast van veel verzoeken. */
class ExtraSensors {
  constructor(platform, lite, pollInterval, sensorAcc) {
    this.log = platform.log;
    this.hap = platform.api.hap;
    this.lite = lite;
    this.sensorAcc = sensorAcc;
    const wanted = platform.config.sensors || {};
    this.active = [];
    for (const def of EXTRA_SENSORS) {
      const known = platform.hasAccessory(`sensor-${def.key}`);
      if (wanted[def.key] === true) {
        const item = { def, value: null, at: 0, misses: 0 };
        this.active.push(item);
        if (known) this.attach(item);
      } else if (known) platform.removeAccessory(`sensor-${def.key}`);
    }
    this.next = 0;
    this.maxAge = Math.max(30 * 60 * 1000, 3 * this.active.length * pollInterval);
  }

  attach(item) {
    const { Service, Characteristic } = this.hap;
    const { def } = item;
    const acc = this.sensorAcc(`sensor-${def.key}`, def.name);
    const sv = acc.getService(Service[def.service]) || acc.addService(Service[def.service], def.name);
    const [minValue, maxValue] = LIMITS[def.service];
    item.ch = sv.getCharacteristic(Characteristic[def.char]);
    item.ch.setProps({ minValue, maxValue }).onGet(() => {
      if (!this.fresh(item)) throw new this.hap.HapStatusError(-70402); // onbekend of te oud: "Geen reactie"
      return item.value;
    });
    item.sv = sv;
  }

  fresh(item) { return item.value !== null && Date.now() - item.at < this.maxAge; }

  async pollNext() {
    if (!this.active.length) return;
    const item = this.active[this.next % this.active.length];
    const { def } = item;
    let r;
    try { r = await this.lite.readRegister(def.reg); } catch (e) { this.log.debug(`${def.name}: ${e.message}`); r = { busy: true }; }
    this.next = (this.next + 1) % this.active.length;
    if (r.busy) return; // zegt niets over de sensor: volgende ronde opnieuw
    const value = convert(def, r.record, this.lite.decimals);
    if (value !== null) {
      item.value = value; item.at = Date.now(); item.misses = 0;
      if (!item.sv) { this.attach(item); this.log.info(`Sensor gevonden: ${def.name} (${value})`); }
      item.sv.updateCharacteristic(this.hap.Characteristic[def.char], value);
      return;
    }
    if (item.at) return;
    item.misses += 1;
    if (item.misses >= 3) { // nooit een waarde gehad: deze kachel heeft de sensor waarschijnlijk niet
      this.active.splice(this.active.indexOf(item), 1);
      this.next = this.active.length ? this.next % this.active.length : 0;
      this.log.warn(`Sensor ${def.name} (register ${def.reg}) geeft geen waarde op deze kachel en wordt niet meer gelezen.`);
    }
  }
}

module.exports = { EXTRA_SENSORS, ExtraSensors, convert };
