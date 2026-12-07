# Agua IoT Pellet Stoves for Homey

Homey SDK 3 app for Nordic Fire 2.0. The standalone [Micronova library](https://github.com/mteutelink/micronova-agua-iot) handles the cloud protocol and selects the register map provided for each stove.

Pair a stove using the same account as the Nordic Fire 2.0 app. Homey adds controls and sensors when the stove advertises the corresponding registers. The app covers on/off, target temperature, room and flue temperatures, power level, front fan, status and alarms. Bluetooth is the default. Nordic Fire cloud access over HTTPS is available in the device settings.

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
by model. Changes are detected on polling, roughly once per minute.

### Bluetooth op Homey Pro (experimenteel)

Koppel de kachel eerst zoals gebruikelijk met het Nordic Fire-account. Voor nieuwe kachels probeert Homey standaard Bluetooth. Bij het eerste gebruik haalt Homey de apparaatidentiteit, beveiligingscode en registerkaart via internet op. Voor een bestaande kachel die op cloud staat, kies je **Verbinding → Bluetooth (lokaal)** in de geavanceerde apparaatinstellingen. Bij handmatig omschakelen controleert Homey eerst of lokaal uitlezen lukt. Houd de Homey Pro binnen Bluetooth-bereik van de Navel-module.

Homey bewaart de verbindingsgegevens per apparaat. Bij gebruik van Bluetooth gaan ook de bedieningsopdrachten lokaal, inclusief na een herstart. Bij verbindingsverlies probeert Homey bij de volgende peiling opnieuw te lezen. Kies **Nordic Fire-cloud** om terug te schakelen. De compatibiliteit met de firmware van de Ilvar 7 moet op de kachel worden getest.

Protocolreferentie: [Micronova BLE](https://github.com/vincentwolsink/home_assistant_micronova_agua_iot/blob/master/docs/BLUETOOTH.md).
