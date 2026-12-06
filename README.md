# homebridge-4heat-lite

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

Implemented from the community documentation, **not yet verified** on hardware:

| Feature | Status |
| --- | --- |
| Exhaust temperature sensor | reads `0` while the stove is off; unverified while burning |

Not implemented: power level (1-6) control, schedules.

## HomeKit accessories

- **Thermostat**: off/heat, current room temperature, target temperature (10-30 °C in 0.5 steps by default), fault status
- **Temperature sensor**: exhaust gas temperature (optional)

## Installation

### Homebridge UI / npm

Not published to npm yet. Install from GitHub:

```bash
sudo npm install -g github:Darklance-nl/homebridge-4heat-lite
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

**Run it as a child bridge** (`_bridge`, as above). HomeKit allows at most 150 accessories per bridge, and the module is slow, so it should not share a bridge with other plugins.

## Quirks of the module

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
- Status: `["2WC","1","0310"]` returns 19 bytes: header `0x10`, error, flag, ?, exhaust °C, state, ..., room temperature at bytes 10-11 (0.1 °C).
- Read a stored register: `["2WC","1","03<register>"]`.
- Power: `["2WC","1","0504000000"]` (on), `["2WC","1","0505000000"]` (off).
- Target: `["2WC","1","05<register><value><min><max>0001000100"]`, values in 0.1 °C as 16-bit hex.
- Schedule: `["CCG","0"]` (read only here).

## Safety

This software starts and stops a combustion appliance. It is provided as is, without warranty. Do not use it for unattended starts unless your stove, installation and local rules allow that, and keep the stove's own safety systems intact. Test with the stove in view.

## Development

```bash
npm test
```

Issues with output of `node app.js probe` and `scan` for other stove models are very welcome.

## Credits

The protocol knowledge comes from other people's reverse-engineering work. This project reuses no code from them:

- [pafernanr/homeassistant-4heatlite](https://github.com/pafernanr/homeassistant-4heatlite) and [gonzague/homeassistant-4heatlite](https://github.com/gonzague/homeassistant-4heatlite): 4HEAT Lite 2WC protocol
- [Tiemme 4Heat Stove WiFi Controller](https://community.home-assistant.io/t/tiemme-4heat-stove-wifi-controller/374040) (Home Assistant community): the older SEL/SEC protocol
- [leoshusar/4heat-esphome](https://github.com/leoshusar/4heat-esphome): register documentation for the serial protocol

Not affiliated with Tiemme elettronica.

## License

MIT
