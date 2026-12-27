# homebridge 4heat lite

Homebridge plugin and small CLI/web app for pellet stoves with a **Tiemme 4HEAT Lite** WiFi module (also sold as PinKEY / WiKEY). It talks to the module **locally over TCP (port 80)**, so no cloud and no account are needed. The older 4HEAT module (SEL/SEC protocol) is supported as a secondary option.

> **Status: beta.** Tested on a **Dielle Borea Hybrid** with a 4HEAT Lite module. The protocol was reverse-engineered by others (see [Credits](#credits)), and this plugin has only been verified on that one stove. Pellet stoves are heating appliances: read [Safety](#safety) before using automations.

## Screenshot

<img src="docs/homekit-thermostat.png" alt="The stove as a thermostat in the Apple Home app" width="300">

The stove as a thermostat in the Apple Home app: current room temperature, target temperature and an off/heat switch.

## Which stoves use this module?

4HEAT is not a stove brand but a **control unit and WiFi module made by [TiEmme elettronica](https://www.tiemme.com)** (Italy). Many pellet stove makers build it in or sell it as an accessory, often under their own name or app. The module itself is sold as *4HEAT*, *4HEAT Lite*, *PinKEY* or *WiKEY*, and works with TiEmme control boards such as NG01, NG21, MB100, MB250 and SY100/SY400.

Brands that users report with a 4HEAT / TiEmme controller:

- **Dielle** (Grecale, Scirocco, hydro stoves with a WiKEY module and the Dielle app)
- **Moretti Design** (e.g. Aqua Vision)
- **Oranier** (4HEAT is sold under the Oranier name)
- **Bronpi** (4HEAT app described in the Trebol manual)
- **Milkuz**
- **Burnit** (Advant-Novation, NG01 board)

This list comes from user reports in the community threads linked under [Credits](#credits), not from testing. **This plugin has only been tested on a Dielle Borea Hybrid with a 4HEAT Lite module.** Other brands and board types may use different registers (the target temperature register already differs between stoves), so please open an issue with the output of `node app.js probe` and `node app.js scan` if yours behaves differently. Reports of brands that work, or don't, are very welcome.

## What works

Verified on a Dielle Borea Hybrid with a 4HEAT Lite module:

| Feature | Status |
| --- | --- |
| Read state (off, ignition, run, extinguishing, ...) | works |
| Read error code | works |
| Room temperature | works |
| Read target temperature | works (register `120069` on the tested stove) |
| Power on | works |
| Power off | works |
| Set target temperature | works (register `120069`) |
| Exhaust temperature sensor | reads register `12ffff` (whole °C) when status byte 4 is `0` |

Not implemented: power level (1-6) control, schedules.

## HomeKit accessories

- **Thermostat**: off/heat, current room temperature, target temperature (10-30 °C in 0.5 steps by default), fault status
- **Temperature sensor "Rookgas"**: exhaust gas temperature (optional, own tile)
- **Contact sensors "Kachel storing" and "Pellets op"** (each its own tile): open (alarm) when the stove reports an error or is blocked, and for the error codes in `pelletErrors` (default `3`, "Er03", which usually means the pellets ran out). Use them for push notifications and automations in the Home app.

### Extra sensors (optional, off by default)

| Option in `sensors` | Register | Shown in HomeKit as |
| --- | --- | --- |
| `flameLight` | `fffd` | Light sensor "Vlamlicht" (raw value) |
| `airFlow` | `ffed` | Light sensor "Luchtstroom" (raw value) |
| `roomTemp` | `fff7` | Temperature sensor |
| `externalTemp` | `fff6` | Temperature sensor |
| `boilerTemp`, `dhwTemp`, `bufferTemp`, `flowTemp` | `fffc`, `ffe2`, `fffa`, `ffe4` | Temperature sensors, for stoves with a water circuit |
| `waterPressure` | `fffb` | Humidity sensor, 0-100% of the range (HomeKit has no pressure sensor) |

**Not verified on a real stove yet**: the register numbers come from [rukru/homebridge-4heat](https://github.com/rukru/homebridge-4heat) and only work with `protocol: lite`. To protect the module, the plugin reads **one** extra sensor per poll, in turn: with 4 sensors and a 60 second interval each value is refreshed every 4 minutes. A tile appears only after the stove returned a value; a sensor that never does is skipped until the next restart. A sensor that has not been updated for 30 minutes or more shows "No Response".

```json
"sensors": { "flameLight": true, "airFlow": true }
```

The stove's error is also written to the Homebridge log, e.g. `Storing van de kachel: Er03 (...), mogelijk pellets op`.

**Starting is refused while the stove is blocked.** When you switch the thermostat to heat while the stove reports an error or a blocked state, the plugin does not send the start command: Home shows the accessory as "not allowed in the current state" and the log explains why. Fix the cause on the stove (refill pellets, clean the burn pot) and unblock it there; this plugin never resets a block. Turning the stove off is always possible. Disable with `blockStartOnFault: false`.

## Installation

### Homebridge UI / npm

Search for `homebridge-4heat-lite` under **Plugins** in the Homebridge UI, or install it from npm:

```bash
sudo npm install -g homebridge-4heat-lite
```

### Homebridge in Docker

The official image prunes anything in `node_modules` that is not listed in `/homebridge/package.json`, so copying the folder in is not enough. Register it as a local dependency:

```bash
git clone https://github.com/Darklance-nl/homebridge-4heat-lite.git /path/to/homebridge/local-plugins/homebridge-4heat-lite
docker exec homebridge sh -c 'export PATH=/opt/homebridge/bin:$PATH; cd /homebridge && npm install --save ./local-plugins/homebridge-4heat-lite'
docker restart homebridge
```

## Configuration

```json
{
  "platform": "FourHeatLite",
  "name": "Pelletkachel",
  "host": "192.168.1.47",
  "protocol": "lite",
  "_bridge": {
    "name": "Stove bridge",
    "username": "0E:4F:48:45:41:54",
    "port": 35419
  }
}
```

| Option | Default | Description |
| --- | --- | --- |
| `host` | - | IP address of the module (give it a DHCP reservation) |
| `port` | `80` | TCP port |
| `protocol` | `lite` | `lite` (4HEAT Lite, 2WC) or `sel` (older 4HEAT) |
| `pollInterval` | `60` | Seconds between polls, minimum 30 |
| `minTemp` / `maxTemp` | `10` / `30` | Target temperature range |
| `exhaustSensor` | `true` | Expose exhaust temperature as a sensor |
| `faultSensors` | `true` | Expose the "Kachel storing" and "Pellets op" contact sensors |
| `pelletErrors` | `[3]` | Error codes that mean "out of pellets" |
| `blockStartOnFault` | `true` | Refuse the start command while the stove reports an error or block |
| `staleAfterMinutes` | `0` | Show "No Response" in HomeKit after this many minutes without an answer from the module (`0` = never, keep showing the last value) |
| `sensors` | all off | Extra sensors, see [above](#extra-sensors-optional-off-by-default) |
| `debug` | `false` | Log every poll (state, temperatures and the raw status block) at info level |

**Run it as a child bridge** (`_bridge`, as above). HomeKit allows at most 150 accessories per bridge, and the module is slow, so it should not share a bridge with other plugins.

## Quirks of the module

- If the module stops accepting connections (`ECONNREFUSED`), the plugin backs off (up to 4x the poll interval) and keeps showing the last known value (set `staleAfterMinutes` to show "No Response" after that many minutes instead). The module usually recovers by itself; power-cycling the stove (when it is off and cooled down) always does.
- It rejects requests that come too close together (`["ERR","1","4"]`) and sometimes answers `["ERR","1","5"]` when busy. The plugin waits between requests and retries.
- Do **not** run the CLI/web app while Homebridge is running: concurrent clients make the module refuse both.
- JSON must be compact. Spaces make the module answer `["ERR","1","1"]`.
- A reply to `0310` is sometimes the status block, and sometimes a dump of stored registers. The plugin handles both.
- The target temperature register differs between stoves: `12005a` in some documentation, `120069` on the stove this was tested on. Override with the `TARGET_REG_HEX` environment variable if yours differs (run `node app.js scan` to look for a record with the layout `value, 0x0064, 0x0190`).
- Never send `["CF7","0"]` to the older module; reports say it can brick it. This project never does.

## Standalone CLI and web app

No dependencies, just Node 18+:

```bash
export FOURHEAT_HOST=192.168.1.47
node app.js probe     # raw replies to a few read-only commands
node app.js status
node app.js on
node app.js off
node app.js set 21
node app.js scan      # read-only register scan, takes ~30 s
node app.js serve     # web UI on http://localhost:8080 (no authentication: LAN only!)
```

Environment: `FOURHEAT_HOST`, `FOURHEAT_PORT`, `WEB_PORT`, `PROTO` (`lite`|`sel`), `TARGET_REG_HEX`, `GAP_MS` (pause between requests, default 2500).

## Protocol notes (4HEAT Lite, "2WC")

- Plain JSON arrays over a TCP socket to port 80, no HTTP.
- Status: `["2WC","1","0310"]` returns 19 bytes: header `0x10`, error, flag, ?, exhaust °C, state, error code on the display, ..., room temperature at bytes 10-11 (0.1 °C).
- Error: seen with E03 on the display: byte 1 was `0x20` and byte 6 was `3`. The plugin uses byte 6, and byte 1 only when the stove is blocked (state 8 or 9). Otherwise byte 1 is a flag: `0x20` stays set after the error is gone, and `0x01` was seen during a normal check-up.
- Exhaust temperature: byte 4 stays `0` on some stoves; register `12ffff` (bytes 3-4, whole °C) is used instead.
- Read a stored register: `["2WC","1","03<register>"]`.
- Power: `["2WC","1","0504000000"]` (on), `["2WC","1","0505000000"]` (off).
- Target: `["2WC","1","05<register><value><min><max>0001000100"]`, values in 0.1 °C as 16-bit hex.
- Schedule: `["CCG","0"]` (read only here).

## Safety

> **Continue only if you know what you are doing. The maintainers are not responsible for any damage.**

This software starts and stops a **combustion appliance**. It is experimental, based on a reverse-engineered protocol, and provided as is, without warranty of any kind (see [LICENSE](LICENSE)). You use it entirely at your own risk: the maintainers and contributors accept no liability for fire, carbon monoxide, property damage, injury, a damaged stove or module, or voided warranties or insurance.

Before you use it:

- **Check that remote start is allowed.** Some stoves, installers, insurers and local regulations do not allow unattended or remote ignition. Read your stove's manual and follow it.
- **Never rely on this plugin for safety.** It only sends the same commands as the official app. Keep the stove's own safety systems, thermostats, pressure switches and door switches intact, and never bypass or reconfigure them.
- **Have working smoke and carbon monoxide detectors** near the stove and in the sleeping areas, and keep the chimney, flue and ash pan maintained as the manufacturer requires.
- **Test with the stove in view.** Try power on, power off and a target change while you are standing next to it, and check that the display on the stove agrees with what HomeKit shows.
- **Be careful with automations.** In HomeKit, anyone with access to your home, Siri on any device, and every automation can start the stove. Avoid automations that start it when nobody is home or when you are asleep, and think about what happens when the stove has no pellets, the hopper is empty, the door is open or the room is not ventilated.
- **Treat the status as informational.** The state shown in HomeKit can lag up to a minute behind the stove (poll interval) and can be wrong if the module does not answer. A "fault" status in HomeKit only means the plugin saw an error code or could not reach the module.
- **Errors need you.** If the stove blocks or reports an error, go to the stove and fix the cause. This plugin does not reset or unblock the stove.
- **Don't poke the module.** It is fragile. Don't poll it faster than every 30 seconds, don't run the CLI while Homebridge is running, and never send unknown commands. Some commands can lock up the module; the older 4HEAT module can be bricked by `["CF7","0"]`, which this project never sends.
- **Other stoves may behave differently.** The plugin is only tested on a Dielle Borea Hybrid with a 4HEAT Lite module. Registers and command meanings differ between stoves, so a command that works on one can do something unexpected on another.
- **Not affiliated.** This project is not affiliated with or endorsed by TiEmme elettronica, Dielle or any stove manufacturer. Product names are used only to describe compatibility.

If you are not comfortable with any of the above, don't use the on/off control, or use the plugin read-only (the status and temperatures are safe to read).

## Development

```bash
npm test
```

Issues with output of `node app.js probe` and `scan` for other stove models are very welcome.

## Credits

The protocol knowledge comes from other people's reverse-engineering work. This project reuses no code from them:

- [pafernanr/homeassistant-4heatlite](https://github.com/pafernanr/homeassistant-4heatlite) and [gonzague/homeassistant-4heatlite](https://github.com/gonzague/homeassistant-4heatlite): 4HEAT Lite 2WC protocol
- [rukru/homebridge-4heat](https://github.com/rukru/homebridge-4heat): register numbers of the extra sensors. That plugin regulates the boiler water temperature and also supports schedules; have a look at it if you have a hydro stove
- [Tiemme 4Heat Stove WiFi Controller](https://community.home-assistant.io/t/tiemme-4heat-stove-wifi-controller/374040) (Home Assistant community): the older SEL/SEC protocol
- [leoshusar/4heat-esphome](https://github.com/leoshusar/4heat-esphome): register documentation for the serial protocol

Not affiliated with Tiemme elettronica.

## License

MIT
