# FQMT Transcriber

An automated interview transcription and formatting tool built for the **Festember Quality Management Team (FQMT)** at NIT Trichy to streamline **Festember Zine** interviews.

It accepts raw interview recordings (`.mp4` video or `.mp3` audio) alongside an optional questions sheet (`.docx`), transcribes the conversation with speaker labels (`Interviewer` / `Interviewee`), maps answers directly under their corresponding questions, provides click-to-seek audio playback for inline editing, and exports a clean, pure-black **Times New Roman** Word document (`.docx`).

---

## Features

- **In-Browser Audio Compression:** Automatically extracts speech tracks from large `.mp4` videos or heavy audio files and compresses them to a lightweight **16 kHz mono MP3 (48 kbps)** directly inside the browser—no backend server or local FFmpeg setup needed.
- **Question Sheet Alignment:** Upload an interview questions `.docx` file and the AI automatically organizes responses under their exact question headings (or generates topic headings if no file is uploaded).
- **Speaker Diarization:** Distinguishes between **Interviewer** and **Interviewee** across Indian English and occasional Tamil terms.
- **Interactive Transcript Review:**
  - Click any **timestamp badge** (`01:24.500`) to jump the sticky audio player to that exact moment.
  - Click any **question header** or **transcript block** to edit text inline before exporting.
- **Executive `.docx` Export:** Generates a ready-to-submit Word document formatted in pure black **Times New Roman**, with numbered question headings (`Q1.`, `Q2.`), bold speaker labels, consecutive turns from the same speaker merged into single paragraphs, and all timestamps removed.

---

## Tech Stack

- **Frontend:** React, TypeScript, Vite, Tailwind CSS
- **AI Engine:** Google Gemini API (`@google/genai` — `gemini-3-flash-preview` / `gemini-2.5-flash`)
- **In-Browser Audio Pipeline:** Web Audio API (`AudioContext` / `OfflineAudioContext`) + `@breezystack/lamejs`
- **Document Processing:** `mammoth` (parses `.docx` question sheets) + `docx` & `file-saver` (generates `.docx` transcripts)

---

## Project Structure

```text
fqmt-transcriber/
├── components/
│   └── SegmentItem.tsx        # Editable question headers, timestamp seek buttons, and auto-resizing text blocks
├── services/
│   └── geminiService.ts       # Gemini API integration, structured JSON output, and friendly error mapping
├── utils/
│   ├── audioExtractor.ts      # Client-side MP4/audio to 16 kHz mono MP3 compressor with RAM cleanup
│   └── exporters.ts           # Pure black Times New Roman .docx generator with speaker turn merging
├── App.tsx                    # Main UI, upload/compression handlers, audio player sync, and state management
├── index.tsx                  # React root entry point
├── index.html                 # HTML entry point and styling setup
├── types.ts                   # TypeScript interfaces for segments and transcription state
├── vite.config.ts             # Vite bundler configuration and environment variable injection
├── tsconfig.json              # TypeScript compiler configuration
├── package.json               # Project dependencies and npm scripts
├── metadata.json              # App metadata
├── .env.example               # Safe environment variable template for contributors
├── .env.local                 # Local API key configuration (ignored by Git)
└── README.md                  # Project documentation

## Step-by-Step Local Setup

### Prerequisites
- **Node.js (v18 or higher):** Download and install from [nodejs.org](https://nodejs.org/).
- **Google Gemini API Key:** Get a free API key from [Google AI Studio](https://aistudio.google.com/apikey).

### 1. Clone the Repository
```bash
git clone [https://github.com/Raswanth01/fqmt-transcriber.git](https://github.com/Raswanth01/fqmt-transcriber.git)
cd fqmt-transcriber
```

### 2. Install Dependencies
```bash
npm install
```

### 3. Configure Environment Variables
Create a `.env.local` file in the project root from `.env.example` and add your Gemini API key:

**Mac / Linux / Git Bash:**
```bash
cp .env.example .env.local
```

**Windows PowerShell:**
```powershell
Copy-Item .env.example .env.local
```

Open `.env.local` and paste your key:
```env
GEMINI_API_KEY=your_actual_gemini_api_key_here
```

### 4. Start the Local Server
```bash
npm run dev
```

Open the local URL shown in your terminal (usually `http://localhost:3000` or `http://localhost:5173`) in your browser.