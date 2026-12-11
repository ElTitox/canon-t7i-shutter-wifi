# Canon T7i Shutter Wi-Fi

Read the shutter count and camera details of a **Canon EOS Rebel T7i** from a computer over Wi-Fi. The reader uses PTP/IP and runs in Node.js without third-party packages.

Tested on Windows with a Rebel T7i running firmware 1.1.0. The reader also recognizes the EOS 800D and Kiss X9i, the regional names for the same model.

## 1. Download the reader

1. Install [Node.js](https://nodejs.org/en/download), version 22 or later.
2. Select **Code → Download ZIP** on this page, or [download the ZIP directly](https://github.com/ElTitox/canon-t7i-shutter-wifi/archive/refs/heads/main.zip). Extract it to a folder you can write to.
3. On Windows, open the extracted folder in File Explorer, right-click a blank area and choose **Open in Terminal**. Run `node --version` to check that Node.js is available.

If you use Git, you can clone the repository instead.

```sh
git clone https://github.com/ElTitox/canon-t7i-shutter-wifi.git
cd canon-t7i-shutter-wifi
```

## 2. Connect the camera to Wi-Fi

The **EOS Utility desktop app is optional**. The reader connects directly from Node.js using the camera mode named **Remote control (EOS Utility)**.

1. On the camera, enable Wi-Fi in **Wireless communication settings → Wi-Fi settings**.
2. Select **Wi-Fi function → Remote control (EOS Utility) → Register a device for connection**. Use the camera's network selection to join the same Wi-Fi network as the computer. Leave the camera on the screen that tells you to start the pairing software. [Canon Wi-Fi manual, remote control setup](https://gdlp01.c-wss.com/gds/4/0300026124/01/eos-rebelt7i-800d-wff-im-en.pdf#page=78) · [Connecting through a router](https://gdlp01.c-wss.com/gds/4/0300026124/01/eos-rebelt7i-800d-wff-im-en.pdf#page=109)
3. Find the camera's IPv4 address in the router's connected-device list. If you use Canon EOS Utility to look up the address, its **Pairing over Wi-Fi/LAN** list shows the IP while the camera is waiting to pair. Close the desktop app afterward to free the connection for the reader.

## 3. Run the reader

From the project folder, run the command with your camera's IPv4 address in place of the example.

```sh
node t7i-wifi.cjs 192.0.2.10
```

On the first run, confirm **T7i Shutter Wi-Fi** on the camera if prompted. Look for the **Shutter count** line in the terminal. To read it again later, activate the saved connection on the camera and run the same command. The reader reuses the pairing ID it stores locally in the ignored `.ptpip-client-id` file. Keep that file if you want to reuse the same pairing.

The report shows the camera serial number, firmware, owner and nickname, battery, camera clock, lens, aperture, image quality, and SD card status, capacity, free bytes, access and shots remaining. A field marked **Not reported** was unavailable in the Wi-Fi session. For a zoom lens, the focal range from its model name is shown separately from the current focal length. The maximum and minimum aperture are the bounds of the choices the camera reports. **Card access** reflects the camera-reported read/write state.

The last line, **Fecha de comprobacion**, uses the computer's local calendar date. **Camera date and time** reflects the camera's own clock.

If the reader times out or the camera rejects the connection, check the IP and confirm that EOS Utility is closed. Select either the reader's saved connection or **Register a device for connection** on the camera, then retry.

## 4. Verify the reading

1. Record the first shutter count.
2. Disconnect the Wi-Fi session if it prevents shooting. Take exactly three single photos through the optical viewfinder.
3. Turn the camera off with its power switch, wait a few seconds, then turn it back on. Reactivate the camera's saved Wi-Fi connection.
4. Run the same command and compare the values. The second count should be three higher. In the Windows hardware test, the increase appeared after cycling the camera's power, and a repeat read returned the same value.

## How it works

The reader opens the PTP/IP command and event channels, checks the camera model and starts a session. The standard PTP shutter-count property returned `OperationNotSupported` on the tested T7i, so the reader uses the read-only counter query documented by `openshuttercounter`. It uses the same empirical two-byte decoding rule. Values above 65,535 and other reply formats remain unverified.

The script connects directly to the camera at the address you supply. The report appears in the local terminal. The examples and test data are synthetic.

## Run the tests

```sh
node --test
```

## Credits and license

- Maxime Visonneau documented Canon's counter query, message framing and reply decoding. This project adapts that work to Wi-Fi and preserves the upstream MIT notice. [openshuttercounter](https://github.com/mvisonneau/openshuttercounter) · [Canon protocol notes](https://github.com/mvisonneau/openshuttercounter/blob/main/docs/PROTOCOL.md)
- Julian Schroden documented Canon pairing and the PTP/IP command and event channels. [Pairing and Initializing a PTP/IP Connection with a Canon EOS Camera](https://julianschroden.com/post/2023-05-10-pairing-and-initializing-a-ptp-ip-connection-with-a-canon-eos-camera/)
- The libgphoto2 contributors documented the Canon EOS metadata property IDs, event records, and PTP storage fields used by the report. [libgphoto2 PTP definitions](https://github.com/gphoto/libgphoto2/blob/master/camlibs/ptp2/ptp.h) · [Event and storage formats](https://github.com/gphoto/libgphoto2/blob/master/camlibs/ptp2/ptp-pack.c)

Released under the [MIT License](LICENSE).
