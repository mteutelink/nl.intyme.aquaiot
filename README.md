# Agua IoT Pellet Stoves for Homey

Homey SDK 3 app for Nordic Fire 2.0. The standalone [Micronova library](https://github.com/mteutelink/micronova-agua-iot) handles the cloud protocol and selects the register map provided for each stove.

Pair a stove using the same account as the Nordic Fire 2.0 app. Homey adds controls and sensors when the stove advertises the corresponding registers. The app covers on/off, target temperature, room and flue temperatures, power level, front fan, status and alarms. It uses the cloud over HTTPS.

## Development

Install dependencies with `npm install`, validate with `homey app validate --level debug` and use `homey app install` from an authenticated Homey CLI. The initial hardware check is pairing and comparing readings with the Nordic Fire app before testing commands. Actual Ilvar 7 register coverage has yet to be verified.
