# Agua IoT Pellet Stoves for Homey

Homey SDK 3 app for Nordic Fire 2.0. The standalone [Micronova library](https://github.com/mteutelink/micronova-agua-iot) handles the cloud protocol and selects the register map provided for each stove.

Pair a stove using the same account as the Nordic Fire 2.0 app. Homey adds controls and sensors when the stove advertises the corresponding registers. The app covers on/off, target temperature, room and flue temperatures, power level, front fan, status and alarms. Nordic Fire cloud is the default. Automatic mode tries Bluetooth first and falls back to cloud.

## Development

Install dependencies with `npm install`, validate with `homey app validate --level debug` and use `homey app install` from an authenticated Homey CLI. The initial hardware check is pairing and comparing readings with the Nordic Fire app before testing commands. Actual Ilvar 7 register coverage has yet to be verified.

## Model-specific functions in Flows

Use **Set a stove function** for settings supplied by your stove, including timers,
weekly programs, fan modes and other supported controls. The chooser shows the
register name and its values. Use a numeric value or, when available, its option
label. Alarm reset requires an explicit option label. Combustion adjustments
remain available for inspection, with no write action.

Use **A stove value changed** or **A stove value matches** to monitor measurements,
status, pellet reserve, alarms and service counters. Supported primary measurements
also appear on the device. Register availability, units, limits and controls vary
by model. Changes are detected on polling, every 10 seconds by default. Change the polling interval (10–3600 seconds) in the advanced device settings.

### Bluetooth op Homey Pro (experimenteel)

Koppel de kachel eerst zoals gebruikelijk met het Nordic Fire-account. Voor nieuwe kachels is **Nordic Fire-cloud** de standaard. Kies **Automatisch (Bluetooth eerst)** om Bluetooth met cloud als terugval te gebruiken. Bij het eerste gebruik haalt Homey de apparaatidentiteit, beveiligingscode en registerkaart via internet op. Lukt lokaal uitlezen niet, dan schakelt Homey over op cloud en probeert het Bluetooth bij de volgende peiling opnieuw. Open **Geavanceerde instellingen → Verbinding** om voor een bestaande kachel Automatisch te kiezen of handmatig Bluetooth of cloud vast te zetten.

Homey bewaart de verbindingsgegevens per apparaat. Bedieningsopdrachten gebruiken de verbinding van de laatste geslaagde uitlezing. Een mislukte opdracht wordt niet via de andere verbinding herhaald. De compatibiliteit met de firmware van de Ilvar 7 moet op de kachel worden getest.

Protocolreferentie: [Micronova BLE](https://github.com/vincentwolsink/home_assistant_micronova_agua_iot/blob/master/docs/BLUETOOTH.md).

## Source layout

Edit the app manifest in `.homeycompose/app.json`, with driver, Flow and widget declarations in their Compose files. Homey Compose regenerates the root `app.json` during `homey app validate --level debug`.

Edit dashboard markup, styles and browser code in `widget-src/stove-overview`. Run `npm run build` to regenerate the widget HTML, or `npm run format` to format and rebuild it. Run `npm run format:check` to check formatting and declaration spacing.

The Micronova library handles the stove protocol. The Homey app adapts Homey's Bluetooth API and manages device settings, polling, capabilities, Flows and the widget.
