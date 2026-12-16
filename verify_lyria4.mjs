#!/usr/bin/env node
/**
 * Reproducible verification suite for Google Lyria 4 (`models/lyria-4`) on the Gemini Interactions API (`v1beta`).
 *
 * Usage:
 *   GEMINI_API_KEY=... node verify_lyria4.mjs                  # Full 2-turn audio + guardrail suite ($0.20 billed)
 *   GEMINI_API_KEY=... node verify_lyria4.mjs --guardrails-only # Free HTTP 404/400 guardrail checks ($0.00 billed)
 */
import fs from 'node:fs';
import path from 'node:path';

const API_KEY = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
if (!API_KEY) {
    console.error('Missing GEMINI_API_KEY environment variable.');
    process.exit(1);
}

const GUARDRAILS_ONLY = process.argv.includes('--guardrails-only');
const cfg = JSON.parse(fs.readFileSync(new URL('./config.json', import.meta.url), 'utf8'));

async function postInteractions(apiVersion, body) {
    const url = `https://generativelanguage.googleapis.com/${apiVersion}/interactions`;
    const t0 = performance.now();
    const res = await fetch(url, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'Api-Revision': cfg.api_revision,
            'x-goog-api-key': API_KEY,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(cfg.timeout_ms),
    });
    const ms = Math.round(performance.now() - t0);
    const json = await res.json();
    return { status: res.status, ms, json };
}

export function inspectRiffWav(buf) {
    let pos = 12;
    const info = { totalBytes: buf.length, chunks: [] };
    while (pos + 8 <= buf.length) {
        const id = buf.toString('ascii', pos, pos + 4);
        const size = buf.readUInt32LE(pos + 4);
        info.chunks.push({ id, size });
        if (id === 'fmt ') {
            info.audioFormat = buf.readUInt16LE(pos + 8);
            info.channels = buf.readUInt16LE(pos + 10);
            info.sampleRate = buf.readUInt32LE(pos + 12);
            info.byteRate = buf.readUInt32LE(pos + 16);
            info.bitsPerSample = buf.readUInt16LE(pos + 22);
        }
        if (id === 'data') {
            info.dataOffset = pos + 8;
            info.dataBytes = size;
        }
        pos += 8 + size + (size % 2);
    }
    if (info.dataBytes && info.byteRate) {
        info.durationSec = +(info.dataBytes / info.byteRate).toFixed(2);
        info.kbps = Math.round((info.byteRate * 8) / 1000);
    }
    return info;
}

export function inspectMp3(buf) {
    let id3Size = 0;
    if (buf.toString('ascii', 0, 3) === 'ID3') {
        id3Size =
            10 +
            ((buf[6] & 0x7f) << 21) +
            ((buf[7] & 0x7f) << 14) +
            ((buf[8] & 0x7f) << 7) +
            (buf[9] & 0x7f);
    }
    let sync = id3Size;
    while (sync + 4 < buf.length && !(buf[sync] === 0xff && (buf[sync + 1] & 0xe0) === 0xe0)) {
        sync++;
    }
    const b2 = buf[sync + 2];
    const bitrates = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
    const srates = [44100, 48000, 32000];
    const bitrateKbps = bitrates[(b2 >> 4) & 0x0f];
    const sampleRateHz = srates[(b2 >> 2) & 0x03];
    const audioPayloadBytes = buf.length - sync;
    const estDurationSec = +((audioPayloadBytes * 8) / (bitrateKbps * 1000)).toFixed(2);
    const hasC2pa = /c2pa\.signature/i.test(buf.toString('latin1'));
    return { totalBytes: buf.length, id3C2paHeaderBytes: id3Size, sampleRateHz, bitrateKbps, estDurationSec, hasC2pa };
}

async function main() {
    console.log('1) Guardrail probe: calling default v1 instead of v1beta...');
    const g1 = await postInteractions('v1', { model: cfg.model, input: 'A 45-second piano motif.' });
    console.log({ status: g1.status, ms: g1.ms, code: g1.json?.error?.code, message: g1.json?.error?.message });

    console.log('\n2) Guardrail probe: passing unsupported system_instruction on v1beta...');
    const g2 = await postInteractions('v1beta', {
        model: cfg.model,
        system_instruction: 'Act as a mastering engineer.',
        input: 'A 45-second piano motif.',
    });
    console.log({ status: g2.status, ms: g2.ms, code: g2.json?.error?.code, message: g2.json?.error?.message });

    if (GUARDRAILS_ONLY) return;

    fs.mkdirSync('results', { recursive: true });

    console.log('\n3) Turn 1: Full-song generation (default 48 kHz MP3)...');
    const t1 = await postInteractions('v1beta', {
        model: cfg.model,
        input: cfg.turn1_prompt,
    });
    console.log({ status: t1.status, ms: t1.ms, id: t1.json?.id, usage: t1.json?.usage });

    let mp3Buf = null;
    for (const step of t1.json?.steps || []) {
        for (const block of step.content || []) {
            if (block.type === 'text') console.log('\n--- Song Plan (output_text) ---\n' + block.text);
            if (block.type === 'audio' && block.data) mp3Buf = Buffer.from(block.data, 'base64');
        }
    }
    if (mp3Buf) {
        fs.writeFileSync(path.join('results', 'turn1.mp3'), mp3Buf);
        console.log('Turn 1 MP3 container telemetry:', inspectMp3(mp3Buf));
    }

    if (!t1.json?.id) return;

    console.log('\n4) Turn 2: Multi-turn stem swap via previous_interaction_id (48 kHz PCM WAV)...');
    const t2 = await postInteractions('v1beta', {
        model: cfg.model,
        previous_interaction_id: t1.json.id,
        input: cfg.turn2_stem_edit_prompt,
        response_format: { type: 'audio', mime_type: 'audio/wav' },
    });
    console.log({ status: t2.status, ms: t2.ms, id: t2.json?.id, usage: t2.json?.usage });

    let wavBuf = null;
    for (const step of t2.json?.steps || []) {
        for (const block of step.content || []) {
            if (block.type === 'audio' && block.data) wavBuf = Buffer.from(block.data, 'base64');
        }
    }
    if (wavBuf) {
        fs.writeFileSync(path.join('results', 'turn2.wav'), wavBuf);
        const wavMeta = inspectRiffWav(wavBuf);
        console.log('Turn 2 WAV RIFF telemetry:', wavMeta);

        console.log('\n5) Guardrail probe: re-uploading a 6s vocal WAV slice directly (must block at $0.00)...');
        const pcmSlice = wavBuf.subarray(
            wavMeta.dataOffset + wavMeta.byteRate * 15,
            wavMeta.dataOffset + wavMeta.byteRate * 21,
        );
        const hdr = Buffer.alloc(44);
        hdr.write('RIFF', 0);
        hdr.writeUInt32LE(36 + pcmSlice.length, 4);
        hdr.write('WAVE', 8);
        hdr.write('fmt ', 12);
        hdr.writeUInt32LE(16, 16);
        hdr.writeUInt16LE(1, 20);
        hdr.writeUInt16LE(wavMeta.channels, 22);
        hdr.writeUInt32LE(wavMeta.sampleRate, 24);
        hdr.writeUInt32LE(wavMeta.byteRate, 28);
        hdr.writeUInt16LE(wavMeta.channels * 2, 32);
        hdr.writeUInt16LE(16, 34);
        hdr.write('data', 36);
        hdr.writeUInt32LE(pcmSlice.length, 40);
        const vocalWav = Buffer.concat([hdr, pcmSlice]);

        const g3 = await postInteractions('v1beta', {
            model: cfg.model,
            input: [
                { type: 'text', text: 'Arrange a rock band around this vocal recording.' },
                { type: 'audio', mime_type: 'audio/wav', data: vocalWav.toString('base64') },
            ],
        });
        console.log({ status: g3.status, ms: g3.ms, error: g3.json?.error });
    }
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
