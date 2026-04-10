'use strict';

const { scanFolder, readWavFile, formatDuration, fileExt } = require('./audio-utils');
const netmd = require('./netmd-handler');

// ── State ────────────────────────────────────────────────────────────────────
let files = [];          // [{ filePath, fileName, supported }]
let isTransferring = false;

// ── DOM references ────────────────────────────────────────────────────────────
const lcdDevice  = document.getElementById('lcd-device');
const lcdDisc    = document.getElementById('lcd-disc');
const lcdTracks  = document.getElementById('lcd-tracks');
const lcdLeft    = document.getElementById('lcd-left');
const trackBody  = document.getElementById('track-body');
const progressFill = document.getElementById('progress-bar-fill');
const statusLine  = document.getElementById('status-line');
const btnFolder   = document.getElementById('btn-folder');
const btnConnect  = document.getElementById('btn-connect');
const btnTransfer = document.getElementById('btn-transfer');
const folderInput = document.getElementById('folder-input');

// ── Window controls ───────────────────────────────────────────────────────────
document.getElementById('btn-close').addEventListener('click', () => {
    const win = nw.Window.get();
    win.close();
});

document.getElementById('btn-min').addEventListener('click', () => {
    const win = nw.Window.get();
    win.minimize();
});

// ── Folder selection ──────────────────────────────────────────────────────────
btnFolder.addEventListener('click', () => {
    if (isTransferring) return;
    folderInput.click();
});

folderInput.addEventListener('change', () => {
    if (!folderInput.files || folderInput.files.length === 0) return;
    // nwdirectory gives us File objects; extract the folder path from the first file
    const firstFile = folderInput.files[0];
    // nw.js augments File with a .path property containing the full filesystem path
    const anyFile = /** @type {any} */ (firstFile);
    if (!anyFile.path) {
        setStatus('Cannot determine folder path');
        return;
    }

    const path = require('path');
    const folderPath = path.dirname(anyFile.path);
    loadFolder(folderPath);
    // Reset input so the same folder can be re-selected
    folderInput.value = '';
});

function loadFolder(folderPath) {
    try {
        files = scanFolder(folderPath);
    } catch (err) {
        setStatus(`Error: ${err.message}`);
        return;
    }

    renderTrackList();

    if (files.length === 0) {
        setStatus('No audio files found in folder');
    } else {
        const supported = files.filter(f => f.supported).length;
        setStatus(`${files.length} file(s) found  (${supported} WAV ready)`);
    }

    updateTransferButton();
}

// ── Track list rendering ──────────────────────────────────────────────────────
function renderTrackList() {
    trackBody.replaceChildren();

    if (files.length === 0) {
        const tr = document.createElement('tr');
        const td = document.createElement('td');
        td.colSpan = 4;
        td.className = 'empty-list-msg';
        td.textContent = 'SELECT A FOLDER TO LOAD TRACKS';
        tr.appendChild(td);
        trackBody.appendChild(tr);
        return;
    }

    files.forEach((f, i) => {
        const tr = document.createElement('tr');
        tr.dataset.index = i;

        const ext = fileExt(f.fileName);
        const nameWithoutExt = f.fileName.replace(/\.[^.]+$/, '');
        const dur = getDurationLabel(f);

        const tdNum    = document.createElement('td');
        const tdStatus = document.createElement('td');
        const tdTitle  = document.createElement('td');
        const tdDur    = document.createElement('td');

        tdNum.textContent = String(i + 1);

        tdStatus.className = 'status-cell';
        tdTitle.title = f.fileName;
        tdTitle.textContent = nameWithoutExt;
        tdDur.textContent = dur;

        if (!f.supported) {
            tr.classList.add('error');
            tdStatus.title = `${ext} not supported`;
            tdStatus.textContent = '!';
        } else {
            tdStatus.id = `status-${i}`;
            tdStatus.textContent = ' ';
        }

        tr.appendChild(tdNum);
        tr.appendChild(tdStatus);
        tr.appendChild(tdTitle);
        tr.appendChild(tdDur);
        trackBody.appendChild(tr);
    });
}

function getDurationLabel(f) {
    if (!f.supported) return fileExt(f.fileName);
    try {
        const wav = readWavFile(f.filePath);
        return formatDuration(wav.durationSecs);
    } catch (_) {
        return '--:--';
    }
}

function setTrackStatus(index, symbol) {
    const cell = document.getElementById(`status-${index}`);
    if (cell) cell.textContent = symbol;
}

// ── Device connection ─────────────────────────────────────────────────────────
btnConnect.addEventListener('click', async () => {
    if (isTransferring) return;

    if (netmd.isConnected()) {
        await netmd.disconnect();
        updateLcdDevice(null, null);
        btnConnect.textContent = 'CONNECT';
        btnConnect.classList.remove('active');
        setStatus('Disconnected');
        updateTransferButton();
        return;
    }

    btnConnect.disabled = true;
    setStatus('Connecting…');

    try {
        const { name, disc } = await netmd.connect();
        updateLcdDevice(name, disc);
        btnConnect.textContent = 'DISCONNECT';
        btnConnect.classList.add('active');
        setStatus('Connected: ' + name);
    } catch (err) {
        setStatus(`Connect failed: ${err.message}`);
        updateLcdDevice(null, null);
    } finally {
        btnConnect.disabled = false;
        updateTransferButton();
    }
});

function updateLcdDevice(name, disc) {
    if (!name) {
        lcdDevice.textContent = 'NOT CONNECTED';
        lcdDisc.textContent = '--';
        lcdTracks.textContent = '-';
        lcdLeft.textContent = '--%';
        return;
    }

    lcdDevice.textContent = name.toUpperCase().slice(0, 22);
    lcdDisc.textContent = (disc && disc.title ? disc.title.toUpperCase() : 'UNTITLED').slice(0, 22);

    if (disc) {
        lcdTracks.textContent = String(disc.trackCount || 0);
        const leftPct = disc.total > 0 ? Math.round((disc.left / disc.total) * 100) : 0;
        lcdLeft.textContent = `${leftPct}%`;
    } else {
        lcdTracks.textContent = '?';
        lcdLeft.textContent = '?%';
    }
}

// ── Transfer ──────────────────────────────────────────────────────────────────
btnTransfer.addEventListener('click', async () => {
    if (isTransferring || !netmd.isConnected()) return;

    const wavFiles = files.filter(f => f.supported);
    if (wavFiles.length === 0) {
        setStatus('No WAV files to transfer');
        return;
    }

    isTransferring = true;
    btnFolder.disabled = true;
    btnConnect.disabled = true;
    btnTransfer.disabled = true;
    setProgress(0);

    let transferred = 0;

    for (let i = 0; i < wavFiles.length; i++) {
        const f = wavFiles[i];
        const globalIndex = files.indexOf(f);

        setStatus(`[${i + 1}/${wavFiles.length}] Reading ${f.fileName}…`);
        setTrackStatus(globalIndex, '▶');

        let wav;
        try {
            wav = readWavFile(f.filePath);
        } catch (err) {
            setStatus(`Read error: ${err.message}`);
            setTrackStatus(globalIndex, '✗');
            continue;
        }

        if (wav.sampleRate !== 44100 || wav.channels !== 2 || wav.bitsPerSample !== 16) {
            setStatus(`Skip ${f.fileName}: must be 44100Hz 16-bit stereo`);
            setTrackStatus(globalIndex, '!');
            continue;
        }

        setStatus(`[${i + 1}/${wavFiles.length}] Sending ${f.fileName}…`);

        try {
            await netmd.transferTrack(wav.title, wav.pcmData, (progress) => {
                const trackPct = progress.totalBytes > 0
                    ? progress.writtenBytes / progress.totalBytes
                    : 0;
                // Overall progress: completed tracks + current track fraction
                const overall = ((i + trackPct) / wavFiles.length) * 100;
                setProgress(overall);
                setStatus(
                    `[${i + 1}/${wavFiles.length}] ${Math.round(trackPct * 100)}% — ${f.fileName}`
                );
            });

            setTrackStatus(globalIndex, '✓');
            transferred++;
        } catch (err) {
            setStatus(`Transfer error: ${err.message}`);
            setTrackStatus(globalIndex, '✗');
            // Continue with next track rather than aborting the whole transfer
        }
    }

    setProgress(100);
    setStatus(`Done. ${transferred}/${wavFiles.length} track(s) transferred.`);

    // Refresh disc info
    try {
        const disc = await netmd.getDisc();
        updateLcdDevice(netmd.getDeviceName(), disc);
    } catch (_) { /* ignore */ }

    isTransferring = false;
    btnFolder.disabled = false;
    btnConnect.disabled = false;
    updateTransferButton();
});

// ── Helpers ───────────────────────────────────────────────────────────────────
function setStatus(msg) {
    statusLine.textContent = msg;
}

function setProgress(pct) {
    progressFill.style.width = `${Math.min(100, Math.max(0, pct))}%`;
}

function updateTransferButton() {
    const hasWavFiles = files.some(f => f.supported);
    btnTransfer.disabled = !netmd.isConnected() || !hasWavFiles || isTransferring;
}
