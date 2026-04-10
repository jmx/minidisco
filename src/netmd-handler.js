'use strict';

/**
 * NetMD device handler.
 *
 * Wraps netmd-js to provide a simplified interface for connecting to a
 * NetMD device via WebUSB and transferring WAV tracks to it.
 */

const {
    openNewDevice,
    openPairedDevice,
    listContent,
    download,
    MDTrack,
    Wireformat,
} = require('netmd-js');

/**
 * Holds the active NetMDInterface connection, or null when disconnected.
 * @type {import('netmd-js').NetMDInterface|null}
 */
let activeInterface = null;

/**
 * The connected device name, or null.
 * @type {string|null}
 */
let deviceName = null;

/**
 * Attempts to open an already-paired NetMD device without user prompt.
 * Falls back to requestDevice() prompt if no paired device is available.
 *
 * @returns {Promise<{ name: string, disc: import('netmd-js').Disc|null }>}
 */
async function connect() {
    if (!navigator.usb) {
        throw new Error('WebUSB is not available in this environment');
    }

    // Try a previously paired device first (no prompt required)
    let iface = await openPairedDevice(navigator.usb);

    // No paired device – ask the user to select one
    if (!iface) {
        iface = await openNewDevice(navigator.usb);
    }

    if (!iface) {
        throw new Error('No NetMD device selected or connected');
    }

    activeInterface = iface;

    // Read the device name from the underlying USB device
    const usbDevice = iface.netMd.device;
    deviceName = usbDevice.productName || usbDevice.manufacturerName || 'NetMD Device';

    let disc = null;
    try {
        disc = await listContent(activeInterface);
    } catch (_) {
        // Disc may be absent or unreadable; continue anyway
    }

    return { name: deviceName, disc };
}

/**
 * Disconnects from the currently active NetMD device.
 *
 * @returns {Promise<void>}
 */
async function disconnect() {
    if (activeInterface) {
        try {
            await activeInterface.release();
        } catch (_) {
            // Ignore errors during release
        }
        activeInterface = null;
        deviceName = null;
    }
}

/**
 * Returns whether a device is currently connected.
 *
 * @returns {boolean}
 */
function isConnected() {
    return activeInterface !== null;
}

/**
 * Returns the connected device name, or null.
 *
 * @returns {string|null}
 */
function getDeviceName() {
    return deviceName;
}

/**
 * Refreshes disc information from the connected device.
 *
 * @returns {Promise<import('netmd-js').Disc|null>}
 */
async function getDisc() {
    if (!activeInterface) return null;
    try {
        return await listContent(activeInterface);
    } catch (_) {
        return null;
    }
}

/**
 * Transfers a single WAV track (as raw PCM data) to the connected NetMD device.
 *
 * The PCM audio must be 44100 Hz, 16-bit, stereo – the only format accepted by
 * the device in SP (PCM wireformat) mode.
 *
 * @param {string} title - Track title to write to disc
 * @param {ArrayBuffer} pcmData - Raw PCM audio data (no WAV header)
 * @param {(progress: { writtenBytes: number, totalBytes: number }) => void} [onProgress]
 * @returns {Promise<void>}
 */
async function transferTrack(title, pcmData, onProgress) {
    if (!activeInterface) {
        throw new Error('Not connected to a NetMD device');
    }

    // chunkSize 0 → library uses its internal default (1 MB)
    const track = new MDTrack(title, Wireformat.pcm, pcmData, 0);
    await download(activeInterface, track, onProgress);
}

module.exports = { connect, disconnect, isConnected, getDeviceName, getDisc, transferTrack };
