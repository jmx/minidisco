'use strict';

const fs = require('fs');
const path = require('path');

const SUPPORTED_EXTENSIONS = ['.wav'];
const ALL_AUDIO_EXTENSIONS = ['.wav', '.mp3', '.flac', '.aac', '.ogg', '.m4a'];

/**
 * Scans a directory for audio files and returns them sorted by name.
 * Only WAV files are fully supported for transfer; other formats are
 * included in the list but flagged as unsupported.
 *
 * @param {string} folderPath - Absolute path to the folder to scan
 * @returns {{ filePath: string, fileName: string, supported: boolean }[]}
 */
function scanFolder(folderPath) {
    let entries;
    try {
        entries = fs.readdirSync(folderPath);
    } catch (err) {
        throw new Error(`Cannot read folder: ${err.message}`);
    }

    return entries
        .filter(name => {
            const ext = path.extname(name).toLowerCase();
            return ALL_AUDIO_EXTENSIONS.includes(ext);
        })
        .sort()
        .map(name => {
            const ext = path.extname(name).toLowerCase();
            return {
                filePath: path.join(folderPath, name),
                fileName: name,
                supported: SUPPORTED_EXTENSIONS.includes(ext),
            };
        });
}

/**
 * WAV header structure constants.
 */
const WAV_PCM_FORMAT = 1;
const WAV_HEADER_MIN = 44;

/**
 * Parses a WAV file and returns metadata plus the raw PCM audio data.
 * Requires 44100 Hz, 16-bit stereo PCM (SP-mode compatible).
 *
 * @param {string} filePath
 * @returns {{ title: string, sampleRate: number, channels: number, bitsPerSample: number, pcmData: ArrayBuffer, durationSecs: number }}
 */
function readWavFile(filePath) {
    const buffer = fs.readFileSync(filePath);

    if (buffer.length < WAV_HEADER_MIN) {
        throw new Error(`File too small to be a WAV: ${filePath}`);
    }

    const riff = buffer.toString('ascii', 0, 4);
    const wave = buffer.toString('ascii', 8, 12);
    if (riff !== 'RIFF' || wave !== 'WAVE') {
        throw new Error(`Not a valid WAV file: ${filePath}`);
    }

    // Locate 'fmt ' chunk
    let fmtOffset = 12;
    while (fmtOffset + 8 <= buffer.length) {
        const chunkId = buffer.toString('ascii', fmtOffset, fmtOffset + 4);
        const chunkSize = buffer.readUInt32LE(fmtOffset + 4);
        if (chunkId === 'fmt ') {
            break;
        }
        fmtOffset += 8 + chunkSize;
    }

    if (fmtOffset + 24 > buffer.length) {
        throw new Error(`WAV fmt chunk not found: ${filePath}`);
    }

    const audioFormat = buffer.readUInt16LE(fmtOffset + 8);
    const channels = buffer.readUInt16LE(fmtOffset + 10);
    const sampleRate = buffer.readUInt32LE(fmtOffset + 12);
    const bitsPerSample = buffer.readUInt16LE(fmtOffset + 22);
    const fmtChunkSize = buffer.readUInt32LE(fmtOffset + 4);

    if (audioFormat !== WAV_PCM_FORMAT) {
        throw new Error(`Unsupported WAV format ${audioFormat} (only PCM/1 is supported)`);
    }

    // Locate 'data' chunk
    let dataOffset = fmtOffset + 8 + fmtChunkSize;
    while (dataOffset + 8 <= buffer.length) {
        const chunkId = buffer.toString('ascii', dataOffset, dataOffset + 4);
        const chunkSize = buffer.readUInt32LE(dataOffset + 4);
        if (chunkId === 'data') {
            dataOffset += 8; // skip chunk header
            const pcmBuffer = buffer.slice(dataOffset, dataOffset + chunkSize);
            // Copy into a plain ArrayBuffer
            const ab = pcmBuffer.buffer.slice(
                pcmBuffer.byteOffset,
                pcmBuffer.byteOffset + pcmBuffer.byteLength
            );

            const byteRate = sampleRate * channels * (bitsPerSample / 8);
            const durationSecs = byteRate > 0 ? chunkSize / byteRate : 0;

            return {
                title: path.basename(filePath, path.extname(filePath)),
                sampleRate,
                channels,
                bitsPerSample,
                pcmData: ab,
                durationSecs,
            };
        }
        dataOffset += 8 + chunkSize;
    }

    throw new Error(`WAV data chunk not found: ${filePath}`);
}

/**
 * Formats a duration in seconds as MM:SS.
 *
 * @param {number} secs
 * @returns {string}
 */
function formatDuration(secs) {
    const m = Math.floor(secs / 60);
    const s = Math.floor(secs % 60);
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/**
 * Returns the file extension (without dot, uppercase) for display.
 *
 * @param {string} fileName
 * @returns {string}
 */
function fileExt(fileName) {
    return path.extname(fileName).replace('.', '').toUpperCase();
}

module.exports = { scanFolder, readWavFile, formatDuration, fileExt, SUPPORTED_EXTENSIONS };
