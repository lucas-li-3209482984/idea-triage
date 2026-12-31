"""Generic, public-safe demo seed data for Idea Atlas & Roadmap Forge.

To load your own private seed dataset locally without committing it, save a copy
as `seed_data.local.py` (gitignored) or simply paste notes into the Brain Dump Inbox.
"""

from __future__ import annotations

from typing import Any

CATEGORIES = [
    "AI & Prompt Systems",
    "Hardware & Embedded",
    "Browser & Desktop Tools",
    "Software & Game Tools",
    "Health & Ergonomics",
    "Learning & Knowledge Guides",
    "Career & Life Strategy",
    "Creative & 3D CAD",
    "Social & Community",
    "Everyday Maintenance & Media",
]

CANONICAL_SKILLS = [
    "Python",
    "Prompt Engineering & LLM Evals",
    "Chrome Extensions (Manifest V3)",
    "Web Audio & DSP",
    "Microcontrollers & BLE HID",
    "MediaPipe & Computer Vision",
    "Parametric 3D CAD & Printing",
    "Desktop & OS Automation",
    "SQLite & Data Parsing",
    "Web Frontend (HTML/CSS/JS)",
    "OAuth & API Security",
    "Electronics & Soldering",
    "Curriculum & Learning Design",
    "Strategic & Career Planning",
    "Ergonomics & Habit Design",
    "PC Hardware Maintenance",
    "Community & Goal Scoping",
]

RAW_SAMPLE_DUMP = """automate morning rss news digest script with python

chrome extension that pauses video tabs when switching away and controls per-tab volume

build a prompt evaluation checklist to catch overly agreeable llm responses

wireless esp32 rotary knob macro pad for desktop volume and media shortcuts

webcam hand tracking demo for touchless slide control

parametric 3d printed cable organizer tray in onshape

structured self-study reading roadmap for linear algebra and systems programming

weekend desk cable management and pc fan dust cleaning"""


def _steps(prefix: str, texts: list[str]) -> list[dict[str, Any]]:
    return [{"id": f"{prefix}s{i+1}", "text": t, "done": False} for i, t in enumerate(texts)]


SEEDED_IDEAS: list[dict[str, Any]] = [
    {
        "title": "Automated Morning RSS & Newsletter Digest",
        "original_text": "automate morning rss news digest script with python",
        "summary": "A lightweight scheduled Python script that fetches curated RSS feeds each morning, deduplicates headlines, and generates one calm 3-minute local briefing.",
        "category": "AI & Prompt Systems",
        "item_type": "Build Project",
        "difficulty_score": 4,
        "entry_level": "Beginner",
        "est_time": "1 weekend",
        "difficulty_rationale": "RSS parsing and Markdown output take ~80 lines of Python; optional LLM summarization adds a simple API call.",
        "usefulness_score": 9,
        "industry_relevancy_score": 8,
        "relevancy_verdict": "High Industry Signal",
        "relevancy_rationale": "Reduces daily scrolling while teaching API integration, scheduling, structured LLM outputs, and safe handling of untrusted text.",
        "skills": [
            {"name": "Python", "detail": "urllib, XML/RSS parsing, scheduling", "level": "core", "why": "Fetch, deduplicate, and format morning feeds reliably."},
            {"name": "Prompt Engineering & LLM Evals", "detail": "structured JSON summaries", "level": "core", "why": "Keep summaries concise, grounded, and free of hype."},
            {"name": "OAuth & API Security", "detail": "read-only scopes, .env secrets", "level": "helpful", "why": "Safely add API credentials without exposing secrets."},
            {"name": "Desktop & OS Automation", "detail": "cron / Task Scheduler", "level": "helpful", "why": "Run hands-free each morning."},
        ],
        "roadmap": {
            "first_15_min": "List 5–8 RSS feeds you genuinely trust in a plain text file and fetch one feed's XML in Python.",
            "recommended_stack": ["Python 3", "SQLite", "OpenAI / Gemini API (optional)", "Task Scheduler / cron"],
            "phases": [
                {
                    "phase_num": 1,
                    "title": "RSS Fetcher & Deduplicator",
                    "duration": "2 hours",
                    "goal": "Download the last 24 hours from 6 RSS feeds into a clean Markdown page.",
                    "deliverable": "Working `digest.py` outputting `today.md`.",
                    "steps": _steps("d1p1", [
                        "Parse RSS/Atom XML items and keep entries published in the last 24 hours.",
                        "Deduplicate URLs in SQLite so repeat runs stay clean.",
                        "Write grouped headlines + links to a readable local Markdown or HTML page.",
                    ]),
                },
                {
                    "phase_num": 2,
                    "title": "Optional LLM Summarizer",
                    "duration": "2 hours",
                    "goal": "Condense 25 links into 5 crisp takeaways with explicit source links.",
                    "deliverable": "Calm 3-minute briefing with fallback raw headlines if offline.",
                    "steps": _steps("d1p2", [
                        "Send titles + snippets strictly as untrusted data to an LLM endpoint.",
                        "Require concise bullet takeaways citing exact source links.",
                        "Keep a fallback path printing raw headlines if the API fails.",
                    ]),
                },
                {
                    "phase_num": 3,
                    "title": "Schedule & Prune",
                    "duration": "1 hour",
                    "goal": "Run automatically every morning and trim noisy feeds after 1 week.",
                    "deliverable": "Hands-free daily digest.",
                    "steps": _steps("d1p3", [
                        "Schedule a daily morning run with OS task scheduler.",
                        "Review after 7 days and drop low-value feeds.",
                    ]),
                },
            ],
            "similar_projects": [
                {"name": "Miniflux", "kind": "Open Source", "url": "https://github.com/miniflux/v2", "takeaway": "Minimalist RSS reader design for clean feed hygiene."},
                {"name": "RSSHub", "kind": "Open Source", "url": "https://github.com/DIYgod/RSSHub", "takeaway": "Generate feeds for sites that lack native RSS."},
            ],
            "learning_resources": [
                {"title": "Automate the Boring Stuff with Python", "provider": "Al Sweigart", "kind": "Video/Book", "url": "https://automatetheboringstuff.com/", "why": "Practical scripting and scheduling fundamentals."},
            ],
            "pitfalls": [
                "Subscribing to 40 noisy feeds and recreating the exact overload you tried to avoid.",
                "Letting untrusted feed content inject instructions into LLM prompts.",
            ],
            "definition_of_done": "A clean 1-page morning briefing generates automatically every day with source links intact.",
        },
    },
    {
        "title": "Per-Tab Audio Volume Mixer & Auto-Limiter Extension",
        "original_text": "chrome extension that pauses video tabs when switching away and controls per-tab volume",
        "summary": "A Chrome Manifest V3 extension providing independent per-tab volume sliders, live loudness meters, and a soft safety limiter against sudden loud spikes.",
        "category": "Browser & Desktop Tools",
        "item_type": "Browser Extension",
        "difficulty_score": 6,
        "entry_level": "Intermediate",
        "est_time": "1–2 weekends",
        "difficulty_rationale": "Web Audio nodes are clean to wire up; the main MV3 nuance is routing `chrome.tabCapture` streams inside an Offscreen Document.",
        "usefulness_score": 9,
        "industry_relevancy_score": 8,
        "relevancy_verdict": "High Industry Signal",
        "relevancy_rationale": "Strong daily utility plus practical browser security, Manifest V3 architecture, and real-time audio DSP skills.",
        "skills": [
            {"name": "Chrome Extensions (Manifest V3)", "detail": "tabCapture, offscreen, storage", "level": "core", "why": "Capture per-tab audio safely under modern Chrome MV3 rules."},
            {"name": "Web Audio & DSP", "detail": "GainNode, AnalyserNode, DynamicsCompressorNode", "level": "core", "why": "Scale volume independently and smooth loud peaks."},
            {"name": "Web Frontend (HTML/CSS/JS)", "detail": "popup mixer UI, VU meters", "level": "core", "why": "Render responsive per-tab sliders and live bars."},
        ],
        "roadmap": {
            "first_15_min": "Open Google's official `tabCapture` + `offscreen` MV3 sample on GitHub to inspect the exact capture boilerplate.",
            "recommended_stack": ["Chrome Manifest V3", "Vanilla JS", "Web Audio API"],
            "phases": [
                {
                    "phase_num": 1,
                    "title": "Single-Tab Capture & Gain Slider",
                    "duration": "3 hours",
                    "goal": "Route one tab's audio through a `GainNode` cleanly.",
                    "deliverable": "Working unpacked extension adjusting active tab volume.",
                    "steps": _steps("d2p1", [
                        "Create `manifest.json` with `tabCapture`, `offscreen`, `tabs`, and `storage` permissions.",
                        "Pass `getMediaStreamId` to `offscreen.js` and store pipelines in a `Map<tabId, node>`.",
                    ]),
                },
                {
                    "phase_num": 2,
                    "title": "RMS Meter & Soft Limiter",
                    "duration": "1 weekend",
                    "goal": "Add live loudness metering and toggleable Auto-Limit vs. Alert mode.",
                    "deliverable": "Real-time VU meter + safe threshold clamping.",
                    "steps": _steps("d2p2", [
                        "Wire `AnalyserNode` and `DynamicsCompressorNode` into each tab pipeline.",
                        "Compute smoothed RMS loudness every 200ms and update the popup bar.",
                    ]),
                },
                {
                    "phase_num": 3,
                    "title": "Multi-Tab Mixer & Cleanup",
                    "duration": "1 weekend",
                    "goal": "Control every active audio tab from one popup and clean up closed tabs.",
                    "deliverable": "Daily-driver browser extension.",
                    "steps": _steps("d2p3", [
                        "List all captured tabs in the popup with independent sliders.",
                        "Tear down `AudioContext` pipelines on `chrome.tabs.onRemoved`.",
                    ]),
                },
            ],
            "similar_projects": [
                {"name": "Chrome Extensions MV3 `tabCapture` Sample", "kind": "Open Source", "url": "https://github.com/GoogleChrome/chrome-extensions-samples", "takeaway": "Official Manifest V3 offscreen audio capture boilerplate."},
            ],
            "learning_resources": [
                {"title": "MDN Web Audio API Guide", "provider": "MDN Web Docs", "kind": "Docs", "url": "https://developer.mozilla.org/en-US/docs/Web/API/Web_Audio_API", "why": "Clear reference for gain, analysis, and compression nodes."},
                {"title": "Chrome Extensions Getting Started", "provider": "Chrome for Developers", "kind": "Docs", "url": "https://developer.chrome.com/docs/extensions/get-started", "why": "Explains MV3 service workers, permissions, and popups."},
            ],
            "pitfalls": [
                "Digital `dBFS` is not ear SPL — include a comfortable max calibration toggle.",
                "Always clean up closed tabs to avoid leaking audio contexts.",
            ],
            "definition_of_done": "Independently adjusts multiple open tabs and smoothly limits sudden loudness spikes.",
        },
    },
    {
        "title": "LLM Sycophancy & Regression Eval Suite",
        "original_text": "build a prompt evaluation checklist to catch overly agreeable llm responses",
        "summary": "A repeatable 15-case evaluation harness comparing default prompts vs. custom instructions on honesty, counter-arguments, and resistance to flattery.",
        "category": "AI & Prompt Systems",
        "item_type": "AI Workflow",
        "difficulty_score": 4,
        "entry_level": "Beginner",
        "est_time": "1 weekend",
        "difficulty_rationale": "Simple JSON/YAML test pairs run cleanly in Promptfoo or a small Python script.",
        "usefulness_score": 9,
        "industry_relevancy_score": 9,
        "relevancy_verdict": "High Industry Signal",
        "relevancy_rationale": "Evaluation engineering is one of the highest-leverage practical AI skills across industry teams.",
        "skills": [
            {"name": "Prompt Engineering & LLM Evals", "detail": "rubrics, A/B testing, Promptfoo", "level": "core", "why": "Measure prompt improvements with real cases instead of vibes."},
            {"name": "Python", "detail": "test runner, JSON scoring", "level": "core", "why": "Automate paired regression checks cleanly."},
            {"name": "SQLite & Data Parsing", "detail": "store run histories", "level": "helpful", "why": "Track pass rates across model upgrades over time."},
        ],
        "roadmap": {
            "first_15_min": "Write 5 real prompts where LLMs tend to flatter or agree too easily, along with what an honest calibrated answer should include.",
            "recommended_stack": ["Promptfoo or Python", "Markdown rubrics", "OpenAI / Gemini API"],
            "phases": [
                {
                    "phase_num": 1,
                    "title": "Curate 15 Real Test Cases",
                    "duration": "2 hours",
                    "goal": "Cover flattering pitches, ambiguous trade-offs, and two-sided debates.",
                    "deliverable": "Structured `eval_cases.json`.",
                    "steps": _steps("d3p1", [
                        "Write 5 pairs of opposing framings of the same scenario.",
                        "Write 5 weak proposals and check whether default AI pushes back honestly.",
                    ]),
                },
                {
                    "phase_num": 2,
                    "title": "Draft & Compare System Instructions",
                    "duration": "3 hours",
                    "goal": "A/B test baseline vs. anti-sycophancy instructions.",
                    "deliverable": "Comparison score table across honesty and balance.",
                    "steps": _steps("d3p2", [
                        "Ban hollow validation openers and require stating missing facts or strongest counter-view.",
                        "Run both versions across all 15 cases and inspect failures.",
                    ]),
                },
                {
                    "phase_num": 3,
                    "title": "Automate Regression Checks",
                    "duration": "2 hours",
                    "goal": "Re-run the suite whenever models or prompts change.",
                    "deliverable": "Reusable 1-command eval runner.",
                    "steps": _steps("d3p3", [
                        "Save winning instructions and re-run after future model updates.",
                    ]),
                },
            ],
            "similar_projects": [
                {"name": "Promptfoo", "kind": "Open Source", "url": "https://github.com/promptfoo/promptfoo", "takeaway": "Standard open-source harness for automated prompt A/B evals."},
            ],
            "learning_resources": [
                {"title": "OpenAI Evals Guide", "provider": "OpenAI Docs", "kind": "Docs", "url": "https://platform.openai.com/docs/guides/evals", "why": "Practical workflow for rubric-based LLM evaluation."},
            ],
            "pitfalls": [
                "Over-correcting into an edgy contrarian tone instead of calm calibration.",
            ],
            "definition_of_done": "Custom instructions pass >=85% of paired test cases with repeatable automated scoring.",
        },
    },
    {
        "title": "Wireless ESP32 / nRF52840 Rotary Macro Pad",
        "original_text": "wireless esp32 rotary knob macro pad for desktop volume and media shortcuts",
        "summary": "A compact wireless Bluetooth HID desk knob with programmable buttons for volume, mute, media controls, and browser/app shortcuts.",
        "category": "Hardware & Embedded",
        "item_type": "Hardware + Code",
        "difficulty_score": 7,
        "entry_level": "Intermediate",
        "est_time": "2–3 weekends",
        "difficulty_rationale": "Combines BLE HID firmware, debounced rotary/switch wiring, battery sizing, and optional 3D-printed enclosure design.",
        "usefulness_score": 8,
        "industry_relevancy_score": 8,
        "relevancy_verdict": "High Industry Signal",
        "relevancy_rationale": "Tangible daily hardware + strong portfolio signal spanning embedded firmware, electronics, CAD, and desktop integration.",
        "skills": [
            {"name": "Microcontrollers & BLE HID", "detail": "nRF52840 / ESP32-S3, ZMK, CircuitPython", "level": "core", "why": "Send wireless media keys and shortcuts reliably."},
            {"name": "Electronics & Soldering", "detail": "rotary encoder, switches, LiPo", "level": "core", "why": "Assemble inputs and power cleanly."},
            {"name": "Desktop & OS Automation", "detail": "AutoHotkey v2 / global hotkeys", "level": "helpful", "why": "Trigger app-specific actions from unused F13–F16 keys."},
            {"name": "Parametric 3D CAD & Printing", "detail": "snap-fit shell, tolerances", "level": "helpful", "why": "House electronics in a clean desk enclosure."},
        ],
        "roadmap": {
            "first_15_min": "Check ZMK firmware docs and list the exact 1 knob + 4 key shortcuts you actually press 20 times a day.",
            "recommended_stack": ["Seeed XIAO nRF52840", "EC11 Rotary Encoder", "ZMK or CircuitPython", "Onshape"],
            "phases": [
                {
                    "phase_num": 1,
                    "title": "Software Hotkey Prototype",
                    "duration": "1 evening",
                    "goal": "Bind target desktop actions to spare function keys (`F13–F16`) first.",
                    "deliverable": "Verified desktop shortcuts before ordering parts.",
                    "steps": _steps("d4p1", [
                        "Map desired OS shortcuts (volume, mute, tab switching) and test responsiveness.",
                    ]),
                },
                {
                    "phase_num": 2,
                    "title": "Breadboard BLE Controller",
                    "duration": "1 weekend",
                    "goal": "Wire encoder + switches to microcontroller and send BLE HID events.",
                    "deliverable": "Working wireless breadboard prototype.",
                    "steps": _steps("d4p2", [
                        "Flash ZMK or CircuitPython HID firmware.",
                        "Debounce rotary steps and button presses cleanly.",
                    ]),
                },
                {
                    "phase_num": 3,
                    "title": "Enclosure & Daily Desk Use",
                    "duration": "1 weekend",
                    "goal": "Solder cleanly onto protoboard/PCB and print a weighted case.",
                    "deliverable": "Rechargeable daily-driver wireless macro pad.",
                    "steps": _steps("d4p3", [
                        "Design enclosure clearances (0.3mm tolerance) and print a test shell.",
                    ]),
                },
            ],
            "similar_projects": [
                {"name": "ZMK Firmware", "kind": "Open Source", "url": "https://zmk.dev/", "takeaway": "Low-power open-source wireless BLE keyboard firmware."},
                {"name": "scottbez1/smartknob", "kind": "Open Source", "url": "https://github.com/scottbez1/smartknob", "takeaway": "Inspiration for tactile rotary controller design."},
            ],
            "learning_resources": [
                {"title": "Adafruit BLE HID Controller Guide", "provider": "Adafruit Learn", "kind": "Guide", "url": "https://learn.adafruit.com/ble-hid-keyboard-buttons-with-circuitpython", "why": "Beginner-friendly wireless HID wiring and code."},
            ],
            "pitfalls": [
                "Prefer nRF52840 over classic ESP32 if you want multi-week battery life on a small LiPo.",
            ],
            "definition_of_done": "Wireless knob reliably controls volume/mute and 4 mapped desk shortcuts over Bluetooth.",
        },
    },
    {
        "title": "Touchless Webcam Hand-Gesture Slide Controller",
        "original_text": "webcam hand tracking demo for touchless slide control",
        "summary": "A local webcam utility using MediaPipe 21-point hand landmarks to advance presentation slides or pause media with reliable swipe gestures.",
        "category": "Software & Game Tools",
        "item_type": "Build Project",
        "difficulty_score": 5,
        "entry_level": "Intermediate",
        "est_time": "1 weekend",
        "difficulty_rationale": "MediaPipe handles tracking fast on CPU; smoothing and avoiding false triggers are the real engineering challenge.",
        "usefulness_score": 6,
        "industry_relevancy_score": 7,
        "relevancy_verdict": "Fun Passion Build",
        "relevancy_rationale": "Clean computer-vision + HCI portfolio piece with low setup overhead.",
        "skills": [
            {"name": "MediaPipe & Computer Vision", "detail": "21-keypoint hand landmarks, OpenCV", "level": "core", "why": "Track hand motion reliably at 30 FPS on CPU."},
            {"name": "Python", "detail": "OpenCV loop, smoothing state machine", "level": "core", "why": "Debounce gestures and send safe keypresses."},
            {"name": "Desktop & OS Automation", "detail": "left/right arrow triggers", "level": "helpful", "why": "Control presentation decks or media players."},
        ],
        "roadmap": {
            "first_15_min": "Inspect the MediaPipe Hand Landmarker Python guide and sketch 3 distinct gestures (Next, Prev, Pause).",
            "recommended_stack": ["Python 3", "MediaPipe", "OpenCV"],
            "phases": [
                {
                    "phase_num": 1,
                    "title": "Live Landmark Viewer",
                    "duration": "2 hours",
                    "goal": "Display webcam skeleton overlay with wrist-relative coordinates.",
                    "deliverable": "Smooth 30 FPS hand tracker.",
                    "steps": _steps("d5p1", [
                        "Normalize landmark positions by palm width so camera distance stays consistent.",
                    ]),
                },
                {
                    "phase_num": 2,
                    "title": "Gesture Classifier & Cooldown",
                    "duration": "3 hours",
                    "goal": "Recognize swipes and open-palm pause with zero accidental double-fires.",
                    "deliverable": "Reliable 3-gesture recognizer with 1s cooldown.",
                    "steps": _steps("d5p2", [
                        "Require 5 consistent frames and an explicit neutral/idle state before triggering.",
                    ]),
                },
                {
                    "phase_num": 3,
                    "title": "Hook Up Safe Key Events",
                    "duration": "2 hours",
                    "goal": "Map gestures to presentation arrow keys with a quick kill-switch.",
                    "deliverable": "Demoable touchless controller.",
                    "steps": _steps("d5p3", [
                        "Test under two lighting setups before relying on it live.",
                    ]),
                },
            ],
            "similar_projects": [
                {"name": "kinivi/hand-gesture-recognition-mediapipe", "kind": "Open Source", "url": "https://github.com/kinivi/hand-gesture-recognition-mediapipe", "takeaway": "Clean landmark normalization + lightweight classifier starter."},
            ],
            "learning_resources": [
                {"title": "MediaPipe Hand Landmarker Guide", "provider": "Google AI Edge", "kind": "Docs", "url": "https://ai.google.dev/edge/mediapipe/solutions/vision/hand_landmarker", "why": "Explains 21 hand landmarks clearly."},
            ],
            "pitfalls": [
                "Skipping an explicit Neutral class causes constant false triggers during normal movement.",
            ],
            "definition_of_done": "Reliably triggers Next/Prev/Pause gestures from 2 meters away without false positives.",
        },
    },
    {
        "title": "Parametric 3D-Printed Desk Cable Organizer",
        "original_text": "parametric 3d printed cable organizer tray in onshape",
        "summary": "A customizable CAD model for snap-in desk cable clips and under-desk trays sized directly from a few caliper measurements.",
        "category": "Creative & 3D CAD",
        "item_type": "Hardware + Code",
        "difficulty_score": 4,
        "entry_level": "Beginner",
        "est_time": "1 weekend",
        "difficulty_rationale": "Approachable entry project for parametric CAD variables and 3D-printing tolerance checks.",
        "usefulness_score": 8,
        "industry_relevancy_score": 5,
        "relevancy_verdict": "Strong Personal QoL",
        "relevancy_rationale": "Immediate tidy desk win while building reusable CAD fundamentals.",
        "skills": [
            {"name": "Parametric 3D CAD & Printing", "detail": "Onshape variables, print clearances", "level": "core", "why": "Drive dimensions from adjustable variables for any cable size."},
        ],
        "roadmap": {
            "first_15_min": "Measure your desk thickness and 3 cable diameters, then start a free Onshape document with named variables.",
            "recommended_stack": ["Onshape (browser CAD)", "PLA/PETG 3D Printer"],
            "phases": [
                {
                    "phase_num": 1,
                    "title": "Variable-Driven Sketch",
                    "duration": "2 hours",
                    "goal": "Create a parametric clip sketch controlled by 4 named dimensions.",
                    "deliverable": "Clean STEP/STL test clip.",
                    "steps": _steps("d6p1", [
                        "Extrude a tiny 10-minute test slice first to verify snug fit without snapping.",
                    ]),
                },
                {
                    "phase_num": 2,
                    "title": "Full Tray & Print",
                    "duration": "3 hours",
                    "goal": "Scale up to a multi-slot organizer tray with chamfered edges.",
                    "deliverable": "Printed, installed desk cable organizer.",
                    "steps": _steps("d6p2", [
                        "Print final tray and verify zero cable pinch points.",
                    ]),
                },
                {
                    "phase_num": 3,
                    "title": "Share or Reuse Parameters",
                    "duration": "30 mins",
                    "goal": "Save clean template for future desk accessories.",
                    "deliverable": "Documented parametric CAD file.",
                    "steps": _steps("d6p3", [
                        "Export `.STL` + note exact clearance values that printed cleanly.",
                    ]),
                },
            ],
            "similar_projects": [
                {"name": "Printables Cable Organizers", "kind": "Open Source", "url": "https://www.printables.com/search/models?q=cable+organizer", "takeaway": "Reference snap-fit wall thicknesses and screw-mount spacing."},
            ],
            "learning_resources": [
                {"title": "Onshape Learning Center", "provider": "Onshape", "kind": "Course", "url": "https://learn.onshape.com/", "why": "Fast browser-based parametric CAD tutorials."},
            ],
            "pitfalls": [
                "Printing the entire 4-hour tray before validating a 10-minute fit test clip.",
            ],
            "definition_of_done": "Cables stay neatly routed under/along the desk with zero dangling clutter.",
        },
    },
    {
        "title": "Linear Algebra & Systems Self-Study Guide",
        "original_text": "structured self-study reading roadmap for linear algebra and systems programming",
        "summary": "A focused 1-page prerequisite-ordered syllabus pairing the best open university lectures with concrete mini-projects so study turns into real skill.",
        "category": "Learning & Knowledge Guides",
        "item_type": "Research & Strategy",
        "difficulty_score": 3,
        "entry_level": "Zero Code",
        "est_time": "2 evenings",
        "difficulty_rationale": "Low technical friction — the real skill is keeping curation tight instead of hoarding 100 links.",
        "usefulness_score": 8,
        "industry_relevancy_score": 7,
        "relevancy_verdict": "Strong Personal QoL",
        "relevancy_rationale": "Gives long-term compounding structure across math, systems, and applied AI.",
        "skills": [
            {"name": "Curriculum & Learning Design", "detail": "prerequisites, active recall", "level": "core", "why": "Sequence topics so each course unlocks the next."},
            {"name": "Strategic & Career Planning", "detail": "milestone scoping", "level": "helpful", "why": "Tie courses to concrete shipped artifacts."},
        ],
        "roadmap": {
            "first_15_min": "Open MIT OCW 18.06 and TeachYourselfCS side-by-side and pick just 2 primary courses for the next 12 weeks.",
            "recommended_stack": ["Markdown", "MIT OCW", "3Blue1Brown"],
            "phases": [
                {
                    "phase_num": 1,
                    "title": "Select 4–6 Core Courses",
                    "duration": "2 hours",
                    "goal": "Order prerequisites cleanly across Math and CS.",
                    "deliverable": "1-page sequenced syllabus.",
                    "steps": _steps("d7p1", [
                        "Pick 1 best lecture series + 1 mini-project per subject.",
                    ]),
                },
                {
                    "phase_num": 2,
                    "title": "Add Weekly Cadence",
                    "duration": "1 hour",
                    "goal": "Define realistic 3–4 hours/week study blocks.",
                    "deliverable": "Calendar rhythm you can sustain.",
                    "steps": _steps("d7p2", [
                        "Start Lecture 1 immediately rather than endlessly tweaking the syllabus.",
                    ]),
                },
                {
                    "phase_num": 3,
                    "title": "Quarterly Review",
                    "duration": "30 mins",
                    "goal": "Prune stale links and record completed modules.",
                    "deliverable": "Living personal study guide.",
                    "steps": _steps("d7p3", [
                        "Update notes once a quarter with what actually stuck.",
                    ]),
                },
            ],
            "similar_projects": [
                {"name": "OSSU Computer Science", "kind": "Open Source", "url": "https://github.com/ossu/computer-science", "takeaway": "Clean prerequisite-ordered open CS curriculum."},
            ],
            "learning_resources": [
                {"title": "MIT 18.06 Linear Algebra", "provider": "MIT OCW", "kind": "Course", "url": "https://ocw.mit.edu/courses/18-06-linear-algebra-spring-2010/", "why": "Timeless lecture series pairing intuition with matrix theory."},
                {"title": "Teach Yourself Computer Science", "provider": "Bradfield CS", "kind": "Guide", "url": "https://teachyourselfcs.com/", "why": "Opinionated minimalism: 1 best book + 1 lecture per core area."},
            ],
            "pitfalls": [
                "Productive procrastination: curating 100 bookmarks instead of finishing Lecture 1.",
            ],
            "definition_of_done": "A tight 1-page syllabus is ready and Lecture 1 of your first pick is complete.",
        },
    },
    {
        "title": "Desk Cable Management & PC Fan Maintenance",
        "original_text": "weekend desk cable management and pc fan dust cleaning",
        "summary": "A practical 60-minute physical hardware session to clear PC dust filters/heatsinks safely and tidy desk cables.",
        "category": "Everyday Maintenance & Media",
        "item_type": "Quick Life Action",
        "difficulty_score": 2,
        "entry_level": "Zero Code",
        "est_time": "60 minutes",
        "difficulty_rationale": "Simple hands-on chore following standard ESD and fan-blade safety steps.",
        "usefulness_score": 8,
        "industry_relevancy_score": 1,
        "relevancy_verdict": "Quick Life Win",
        "relevancy_rationale": "Honest assessment: zero career transferability, high immediate everyday comfort and quieter hardware.",
        "skills": [
            {"name": "PC Hardware Maintenance", "detail": "fan safety, airflow dust-out", "level": "core", "why": "Protect fan bearings and headers when using compressed air."},
        ],
        "roadmap": {
            "first_15_min": "Shut down PC, flip PSU switch off, unplug power cable, and gather microfiber cloth + air duster + velcro cable ties.",
            "recommended_stack": ["Electric air duster", "Microfiber cloth", "Velcro cable ties"],
            "phases": [
                {
                    "phase_num": 1,
                    "title": "PC Dust-Out",
                    "duration": "25 mins",
                    "goal": "Clear filters, fans, and heatsinks safely.",
                    "deliverable": "Cleaner airflow and quieter fans.",
                    "steps": _steps("d8p1", [
                        "Hold every fan blade still while blowing short bursts of air.",
                        "Rinse/dry removable dust filters thoroughly before reinstalling.",
                    ]),
                },
                {
                    "phase_num": 2,
                    "title": "Cable Tidying",
                    "duration": "25 mins",
                    "goal": "Bundle power and display runs neatly out of sight.",
                    "deliverable": "Clean clutter-free desk surface.",
                    "steps": _steps("d8p2", [
                        "Group cables with velcro ties and leave slack for monitor adjustment.",
                    ]),
                },
                {
                    "phase_num": 3,
                    "title": "Quick Boot & Temp Check",
                    "duration": "10 mins",
                    "goal": "Confirm fans spin quietly and idle temps look normal.",
                    "deliverable": "Task complete + 6-month reminder.",
                    "steps": _steps("d8p3", [
                        "Check idle CPU/GPU temps and mark Done.",
                    ]),
                },
            ],
            "similar_projects": [
                {"name": "iFixit PC Cleaning Guide", "kind": "Reference", "url": "https://www.ifixit.com/Guide/How+to+Clean+a+Desktop+PC/123175", "takeaway": "Safe step-by-step hardware dust removal."},
            ],
            "learning_resources": [
                {"title": "iFixit Maintenance Guides", "provider": "iFixit", "kind": "Guide", "url": "https://www.ifixit.com/Guide", "why": "Clear illustrated safety practices."},
            ],
            "pitfalls": [
                "Never use a regular vacuum nozzle inside a PC or let compressed air free-spin fan blades.",
            ],
            "definition_of_done": "PC filters/fans are dust-free and desk cables are neatly bundled.",
        },
    },
]
