# Google Lyria 4 Gemini API Verification Suite

Reproducible Node.js (zero external dependencies, Node 20+) verification harness for **Google Lyria 4 (`models/lyria-4`)** on the Gemini Interactions API (`v1beta`).

Companion engineering teardown, FinOps analysis, and live audio demo:
- **English:** [Google Lyria 4 Explained: Plan-First Stem Editing, $0.10 API Traps, Flow Music & Suno vs. Udio](https://www.alekseialeinikov.com/en/blog/topics/ai/google-lyria-4-explained-stem-editing-api-pricing-vs-suno-udio)
- **Deutsch:** [Google Lyria 4 erklärt: Stem-Editing, 0,10-$-API-Fallen, Flow Music & Vergleich mit Suno / Udio](https://www.alekseialeinikov.com/de/blog/topics/ai/google-lyria-4-erklaert-stem-editing-api-preise-vs-suno-udio)
- **Live 48 kHz A/B Audio Demo (YouTube):** [Turn 1 (Synth Brass) vs. Turn 2 Surgical Electric Guitar Stem-Swap](https://www.youtube.com/watch?v=_XdqVpAVVdU)

## What It Verifies

1. **API Version & Parameter Guardrails (`$0.00` billed):**
   - Calling default `v1/interactions` returns `HTTP 404 not_found` (`v1beta` is mandatory).
   - Passing `system_instruction` returns `HTTP 400 invalid_request` (`Developer instruction is not enabled for this model`).
   - Uploading raw audio containing vocals returns `HTTP 400 prohibited_content` (`Uploads with vocals are not allowed`), confirming why vocal edits on the API must chain `previous_interaction_id`.
2. **Turn 1 — Structured Song Plan & 48 kHz MP3 Generation (`$0.10`):**
   - Measures wall-clock generation latency, inspects the Markdown song plan (`bpm`, `duration_secs`, timestamped sections), parses MPEG-1 Layer 3 frame headers (`48,000 Hz`, `192 kbps`), and detects embedded `ID3` + `c2pa.signature` provenance headers.
3. **Turn 2 — Multi-Turn Single-Stem Edit & 48 kHz 16-bit PCM WAV (`$0.10`):**
   - Chains `previous_interaction_id` to swap the chorus lead stem while locking drums, bass, tempo, and vocals; inspects `usage.total_thought_tokens` (`thought_signature` reasoning) and parses RIFF WAVE chunks (`fmt `, `data`, and the `14 KB` `C2PA` chunk).

## Quick Start

```bash
# Free guardrail checks only ($0.00 billed)
GEMINI_API_KEY="your-paid-tier-key" npm run guardrails

# Full 2-turn MP3 + WAV + C2PA + vocal-block verification ($0.20 billed)
GEMINI_API_KEY="your-paid-tier-key" npm run verify
```

Generated audio files are written locally to `results/` (gitignored).
