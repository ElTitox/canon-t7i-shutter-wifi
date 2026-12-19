# Canon T7i Shutter Wi-Fi

Shutter Wi-Fi is a free, open-source desktop tool for photographers who want to check the shutter count and camera details of a **Canon EOS Rebel T7i** over Wi-Fi. The project began as a Node.js reader and now includes a lightweight native desktop application built with Tauri and Rust.

## Download for Windows

**[Download Shutter Wi-Fi v0.2.0-beta (Windows x64, portable EXE)](https://github.com/ElTitox/canon-t7i-shutter-wifi/releases/download/v0.2.0-beta/Shutter-Wi-Fi.exe)**

Open the downloaded executable to start the application. It uses the Windows WebView2 runtime and requires no Node.js or Rust installation for everyday use. If WebView2 is missing, install the [Microsoft WebView2 Runtime](https://developer.microsoft.com/en-us/microsoft-edge/webview2/).

See the [release notes](https://github.com/ElTitox/canon-t7i-shutter-wifi/releases/tag/v0.2.0-beta) for the file checksum and beta details. The native Windows x64 build is currently verified with an EOS Rebel T7i. macOS and Linux builds are planned for testing.

## Features

- Automatic Canon camera discovery over your local Wi-Fi network (SSDP/UPnP), with manual IPv4 entry available.
- Shutter count, serial number, firmware, owner and nickname, battery level, and camera date and time.
- Attached lens, aperture, image quality, SD card capacity and free space, and remaining shots when available.
- Local check history with a chart and changes between readings of the same camera body.
- TXT and printable A4 PDF reports, including SHA-256 file checksums for PDF exports.

## Quick start

1. Connect your computer and camera to the same Wi-Fi network. Disconnect any USB cable from the camera.
2. On the camera, go to **Menu → Wireless communication settings → Wi-Fi settings → Wi-Fi → Enable**.
3. Press the camera's **Wi-Fi** button and select **Remote control (EOS Utility)**. Choose **Register a device for connection**, or use the saved Shutter Wi-Fi connection if you have paired before.
4. For a new connection, select your Wi-Fi network, enter its password and choose **Auto setting** for the IP address. Leave the camera on the screen asking you to start the pairing software.
5. Open Shutter Wi-Fi. The app searches for Canon cameras automatically. Select **Search again** if you started the app before enabling the camera's Wi-Fi.
6. Select the detected camera and click **Connect & check**. Confirm **T7i Shutter Wi-Fi** on the camera if prompted, then save the connection in the camera when requested.

The EOS Utility menu on the camera enables its Wi-Fi remote-control mode. Canon's EOS Utility software on your computer is optional. Close EOS Utility if it is already connected to the camera.

If the camera is missing from the results, make sure both devices are on the same local network and that network access for Shutter Wi-Fi is permitted. Windows may display a firewall prompt the first time discovery runs. Use **Enter IP manually** if automatic discovery is unavailable, following either of the [manual IP methods](#3-choose-how-to-find-the-cameras-ip).

## History, reports and privacy

**Check history** records successful readings on your computer and calculates changes between checks of the same camera body. It identifies a body using a one-way hash of its serial number when available.

To save an inspection report, select **Report & export** and choose TXT or PDF. Both formats include the camera details and date checked. Owner and nickname fields are optional in the PDF. Reports are saved in Downloads, and PDF exports include a matching `.pdf.sha256` checksum file.

To verify the exported PDF's file integrity in PowerShell, run:

```powershell
Get-FileHash -Algorithm SHA256 -LiteralPath 'your-report.pdf'
```

Compare the result with the accompanying `.pdf.sha256` file. The printed report fingerprint identifies its data. The file checksum verifies the PDF contents.

The app stores its pairing identifier and history locally in its application data directory. The camera report can contain identifying information, including the body serial number. Review it before sharing. The project does not upload camera details or inspection reports to an online service.

## Build from source

### Native application (Tauri + Rust)

Install [Node.js](https://nodejs.org/en/download) and the [Tauri development prerequisites](https://v2.tauri.app/start/prerequisites/) for your operating system. On Windows, these include Rust and the Microsoft C++ build tools and Windows SDK.

```sh
git clone https://github.com/ElTitox/canon-t7i-shutter-wifi.git
cd canon-t7i-shutter-wifi
npm ci
npm run native:build
```

The default Windows build output is `src-tauri/target/release/shutter-wifi.exe`. On the first native launch, pairing credentials and check history are imported locally from the Electron preview when the corresponding native files are absent. Each desktop variant maintains its own local history after initialization.

### Electron development preview

The Electron version is also available for development and testing of the original JavaScript reader.

```sh
npm ci
npm start
```

On Windows, **Launch Shutter Wi-Fi.vbs** opens the Electron version after its dependencies have been installed.

## Camera compatibility

| Camera family | Status | Evidence |
| --- | --- | --- |
| **EOS Rebel T7i / EOS 800D / EOS Kiss X9i** | ✅ **Verified** | Tested over Wi-Fi on Windows with a Rebel T7i running firmware 1.1.0. The reader recognizes all three regional names. [Canon Camera Museum](https://global.canon/en/c-museum/product/dslr853.html) |
| **EOS 77D / EOS 9000D** | ⬜ Awaiting verification | A DIGIC 7 DSLR from the same generation as the T7i. [Canon Camera Museum](https://global.canon/en/c-museum/product/dslr852.html) |
| **EOS Rebel SL2 / EOS 200D / EOS Kiss X9** | ⬜ Awaiting verification | Another DIGIC 7 DSLR with built-in Wi-Fi. [Canon Camera Museum](https://global.canon/en/c-museum/product/dslr865.html) |
| **EOS 6D Mark II** | ⬜ Awaiting verification | A full-frame DIGIC 7 DSLR with built-in Wi-Fi. [Canon Camera Museum](https://global.canon/en/c-museum/product/dslr866.html) |
| **EOS 80D** | ⬜ Awaiting verification | A candidate for checking whether this reader works on a DIGIC 6 body. [DIRE Studio Wi-Fi compatibility](https://www.direstudio.com/shuttercount/tech-specs/) |
| **EOS 5D Mark IV** | ⬜ Awaiting verification | `openshuttercounter` verified the counter query on this body over USB. Wi-Fi remains to be tested with this reader. [openshuttercounter](https://github.com/mvisonneau/openshuttercounter) |

The current release accepts the T7i camera family. The other rows are candidates for community testing. [DIRE Studio lists Wi-Fi shutter count support for these candidates in its own software](https://www.direstudio.com/shuttercount/tech-specs/), which gives us a starting point.

To move a model to **✅ Verified**, share a reproducible test of this reader over Wi-Fi with the model, firmware, operating system, and results. A useful check is to record the count, take a known number of photos, and confirm that the count increases by that number after reconnecting. [Contributing](#contributing)

## Command-line reader (advanced)

The original Node.js reader remains available with the manual connection workflow below.

### 1. Download the reader

1. Install [Node.js](https://nodejs.org/en/download), version 22 or later.
2. Select **Code → Download ZIP** on this page, or [download the ZIP directly](https://github.com/ElTitox/canon-t7i-shutter-wifi/archive/refs/heads/main.zip). Extract it to a folder you can write to.
3. On Windows, open the extracted folder in File Explorer, right-click a blank area and choose **Open in Terminal**. Run `node --version` to check that Node.js is available.

If you use Git, you can clone the repository instead.

```sh
git clone https://github.com/ElTitox/canon-t7i-shutter-wifi.git
cd canon-t7i-shutter-wifi
```

### 2. Put the camera in Wi-Fi pairing mode

Follow these camera steps for either method.

1. Connect your Windows PC to your home Wi-Fi. If a USB cable is attached to the camera, unplug it so the wireless menu is available.
2. On the T7i, go to **Menu → Wireless communication settings → Wi-Fi settings → Wi-Fi → Enable**. If the camera asks for a nickname, accept the default or enter one. [Canon's Wi-Fi setup instructions](https://gdlp01.c-wss.com/gds/4/0300026124/01/eos-rebelt7i-800d-wff-im-en.pdf#page=12)
3. Press the camera's **Wi-Fi** button, select the computer icon for **Remote control (EOS Utility)**, then choose **Register a device for connection**. If connection history appears first, use the left or right arrow to return to the list of Wi-Fi functions.
4. Choose **Switch network**, select the same Wi-Fi network as the PC, enter its password, then choose **Auto setting** on the IP address screen. Leave the camera on the screen asking you to start the pairing software. That screen is where the reader can pair with the camera. [Canon's router setup instructions](https://gdlp01.c-wss.com/gds/4/0300026124/01/eos-rebelt7i-800d-wff-im-en.pdf#page=118)

### 3. Choose how to find the camera's IP

| Method | Choose it if… |
| --- | --- |
| [A. EOS Utility](#method-a-using-eos-utility) | You already have Canon's desktop app or prefer to see the IP in a window. |
| [B. MAC address and `arp -a`](#method-b-using-the-mac-address-and-arp) | You want to use the camera menu and Windows Command Prompt. EOS Utility is optional. |

#### Method A using EOS Utility

1. If you need the app, download **EOS Utility** from the **Software & Drivers** section of [Canon's Rebel T7i support page](https://www.usa.canon.com/support/p/eos-rebel-t7i). Choose your Windows version and install the Canon utility.
2. In the Windows Start menu, open **EOS Utility** and select **Pairing over Wi-Fi/LAN**. If EOS Utility already has the camera open, disconnect that session on the camera, return to **Register a device for connection**, and reopen the pairing list.
3. Copy the **IP address** from the row for your camera. If several cameras appear, match the last six hexadecimal digits of the MAC address shown on the T7i's pairing screen.
4. Close the pairing window and quit EOS Utility after copying the address. Leave the camera waiting so that **T7i Shutter Wi-Fi** can pair with it. [Canon's pairing guide](https://support.usa.canon.com/kb/s/article/ART167525)
5. Continue to [Run the reader](#4-run-the-reader).

#### Method B using the MAC address and ARP

1. On the camera, open **Menu → Wireless communication settings → Wi-Fi settings → MAC address** and note all six pairs of characters. You can also press **INFO** from the list of Wi-Fi functions to open **View info**. Return to the waiting screen from [step 2](#2-put-the-camera-in-wi-fi-pairing-mode) afterward. [Canon's MAC address screen](https://gdlp01.c-wss.com/gds/4/0300026124/01/eos-rebelt7i-800d-wff-im-en.pdf#page=135)
2. On the PC, open the Start menu, type **cmd**, and open **Command Prompt**. Run this command.

   ```cmd
   arp -a
   ```

3. Find the camera's MAC in the **Physical Address** column. Windows uses hyphens where the camera may use colons. For example, `02:11:22:33:44:55` matches `02-11-22-33-44-55`. Copy the **Internet Address** from the same row. In this example, it would be `192.0.2.10`.

   ```text
   Internet Address      Physical Address      Type
   192.0.2.10            02-11-22-33-44-55     dynamic
   ```

   If Windows shows several **Interface** sections, use the one for your Wi-Fi adapter. Run `ipconfig` to find the PC's Wi-Fi IPv4 address, then match it to the **Interface** heading in the ARP output.

4. If the camera is missing, wait a few seconds with it on the pairing screen and try `arp -a` again. ARP shows addresses already learned by the PC, so a camera can be on Wi-Fi and still be absent from the list. Open your router's app or admin page and look under **Connected devices**, **Clients**, or **DHCP leases**. Match the same MAC there to find the IP. On many home networks, the router's admin address is the **Default Gateway** shown under Wi-Fi in `ipconfig`. If you use a guest network, move both devices to the main network so they can reach each other. [Microsoft's ARP command reference](https://learn.microsoft.com/en-us/windows-server/administration/windows-commands/arp)
5. Keep the camera on the pairing screen and continue to [Run the reader](#4-run-the-reader).

### 4. Run the reader

1. Open the downloaded project folder in File Explorer, right-click a blank area and select **Open in Terminal**.
2. Run the following command, replacing `192.0.2.10` with the camera's IPv4 address from your chosen method.

   ```powershell
   node t7i-wifi.cjs 192.0.2.10
   ```

3. On the first run, select **OK** on the camera if it asks to connect to **T7i Shutter Wi-Fi**. Look for **Shutter count** in the terminal.

For later readings, select the saved connection on the camera and run the command again. If the router assigns a different IP, look it up again using either method. Keep the ignored `.ptpip-client-id` file in the same project folder to reuse the pairing.

The report shows the camera serial number, firmware, owner and nickname, battery, camera clock, lens, aperture, image quality, and SD card status, capacity, free space, access and shots remaining. **Capacity** and **Free space** show decimal GB followed by the exact byte count. A field marked **Not reported** was unavailable in the Wi-Fi session. For a zoom lens, the focal range from its model name is shown separately from the current focal length. The maximum and minimum aperture are the bounds of the choices the camera reports. **Card access** reflects the camera-reported read/write state.

The last line, **Date checked**, uses the computer's local calendar date. **Camera date and time** reflects the camera's own clock.

In an interactive terminal, the reader then asks **Save this report to Downloads? [Y/N]**. Enter **Y** or **y** to save the same report as a text file in your Downloads folder and see its full path. Enter **N** or **n** to finish without saving. The filename uses the local date and time, for example `t7i-report-2026-01-02_123456.txt`. The report can contain a camera serial number and owner or nickname details. Git ignores generated reports if you move one into the project folder.

If the reader times out or the camera rejects the connection, check the IP and confirm that EOS Utility is closed. Select either the reader's saved connection or **Register a device for connection** on the camera, then retry.

### 5. Verify the reading

1. Record the first shutter count.
2. Disconnect the Wi-Fi session if it prevents shooting. Take exactly three single photos through the optical viewfinder.
3. Turn the camera off with its power switch, wait a few seconds, then turn it back on. Reactivate the camera's saved Wi-Fi connection.
4. Run the same command and compare the values. The second count should be three higher. In the Windows hardware test, the increase appeared after cycling the camera's power, and a repeat read returned the same value.

## How it works

The reader opens the PTP/IP command and event channels, checks the camera model and starts a session. The standard PTP shutter-count property returned `OperationNotSupported` on the tested T7i, so the reader uses the read-only counter query documented by `openshuttercounter`. It uses the same empirical two-byte decoding rule. Values above 65,535 and other reply formats remain unverified.

The native desktop app discovers the camera using SSDP/UPnP and runs the PTP/IP reader in Rust. The original CLI uses the supplied IPv4 address. The examples and test data are synthetic.

This beta focuses on Wi-Fi inspection of the Rebel T7i family. USB support, additional camera models, photo transfer and higher-count monitor decoding require further development or verification.

## Run the tests

```sh
npm test
cargo test --manifest-path native-core/Cargo.toml
```

## Contributing

Contributions are welcome. If you have a [candidate camera](#camera-compatibility) or want to propose another model, we'd love your help getting the reader to work with it. Compatibility reports, documentation improvements, code, and tests all help.

[Open an issue](https://github.com/ElTitox/canon-t7i-shutter-wifi/issues/new) with the camera model, firmware version, connection method, and what happened. If you share terminal output, redact local IP and MAC addresses, Wi-Fi details, camera serial numbers, and owner or nickname details. For code or documentation changes, [open a pull request](https://github.com/ElTitox/canon-t7i-shutter-wifi/pulls).

## Credits and license

- Maxime Visonneau documented Canon's counter query, message framing and reply decoding. This project adapts that work to Wi-Fi and preserves the upstream MIT notice. [openshuttercounter](https://github.com/mvisonneau/openshuttercounter) · [Canon protocol notes](https://github.com/mvisonneau/openshuttercounter/blob/main/docs/PROTOCOL.md)
- Julian Schroden documented Canon pairing and the PTP/IP command and event channels. [Pairing and Initializing a PTP/IP Connection with a Canon EOS Camera](https://julianschroden.com/post/2023-05-10-pairing-and-initializing-a-ptp-ip-connection-with-a-canon-eos-camera/)
- The libgphoto2 contributors documented the Canon EOS metadata property IDs, event records, and PTP storage fields used by the report. [libgphoto2 PTP definitions](https://github.com/gphoto/libgphoto2/blob/master/camlibs/ptp2/ptp.h) · [Event and storage formats](https://github.com/gphoto/libgphoto2/blob/master/camlibs/ptp2/ptp-pack.c)
- The native desktop application uses [Tauri](https://tauri.app/) and [pdf-lib](https://pdf-lib.js.org/), the [pdf-lib fontkit fork](https://github.com/Hopding/fontkit), and [Noto Sans](https://fonts.google.com/noto/specimen/Noto+Sans) for local PDF generation. Their licenses are included with the bundled frontend assets.

Released under the [MIT License](LICENSE).
