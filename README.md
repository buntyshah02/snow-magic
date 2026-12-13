# ❄️ Snow Code

A block-coding playground for the **Kano Frozen 2 motion sensor**. Kids snap code blocks together and the sensor responds: its lights change, it plays sounds, and it reacts to swipes and hand waves.

**Play:** https://buntyshah02.github.io/snow-magic/

- **Little Coder** (ages 5–6): 10 missions covering sequence, waiting, events and loops. Instructions are read aloud.
- **Big Coder** (ages 7+): 10 missions covering events, loops, counting loops, if/else, variables and random numbers, plus a "see the real code" (JavaScript) view.
- **Free Code**: build anything. Your code is saved in the browser.

Works without the sensor too: use the on-screen sensor, arrow buttons and ✋ button.

## Connecting the sensor

The page uses Web Bluetooth:
- **iPad / iPhone:** open the page in the free **Bluefy** browser (Safari doesn't support Web Bluetooth).
- **Android / Windows / Mac:** Chrome or Edge.
- **Linux:** Chrome or Chromium, after enabling `chrome://flags/#enable-web-bluetooth`.

## Credits

- Sensor Bluetooth protocol from [cardonator/kano2_frozen](https://github.com/cardonator/kano2_frozen) (MIT licence).
- Block editor: [Blockly](https://github.com/RaspberryPiFoundation/blockly) v12.5.1 (Apache License 2.0), included in `lib/`.

Not affiliated with Kano or Disney.
