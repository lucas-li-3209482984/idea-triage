# Idea Atlas & Roadmap Forge

Turn any messy, typo-filled personal brain dump into **cleanly categorized, honestly scored, step-by-step project roadmaps** — complete with specific technical skills, real public/open-source reference projects, MIT OCW / official courses, and checkable phase milestones.

## Run It (1 Click)

- **Windows:** Double-click `start.bat`
- **Or via terminal:**
  ```powershell
  python server.py
  ```
Then open `http://127.0.0.1:8762`.

Works **immediately offline** with zero installs and zero API keys required (pre-loaded with 8 generic demo ideas so you can explore the full workflow right away — dump your own notes into **Brain Dump Inbox** anytime!).

## Adding Your OpenAI (GPT) or Google Gemini API Key (Optional, 20 Seconds)

1. Open **AI API & Export** in the left sidebar.
2. Paste your **OpenAI API key** (`sk-...`) or **Google Gemini API key** (`AIza...`) and click **Save**.
3. Click **Test Connection** to verify live latency.

Your key is stored locally in `.env.local` (gitignored), masked in the UI, and **never** included in JSON/Markdown exports or audit logs.

## What You Get For Every Idea

1. **Difficulty Score (1–10) + Entry Level + Est. Time + Specific Technical Skills** (Core vs. Helpful, and *why* each skill is needed).
2. **Honest Usefulness (1–10) & Industry Relevancy (1–10)** — intentionally **anti-sycophantic** (quick errands/leisure items get honest low industry scores rather than fake startup hype).
3. **Deep Multi-Phase Roadmap:**
   - Green **Do This First (15-Minute Starter)** box so you never stare at a blank screen.
   - **3 Sequential Phases** with persistent interactive checkboxes + concrete Deliverables.
   - **Similar Public & Open-Source Projects** (real repos/tools to study before reinventing wheels).
   - **Courses, MIT Guides & Official Docs**.
   - **Recommended Stack / Hardware Parts**, **Common Pitfalls**, and **Definition of Done**.
4. **4 Ways to Explore:** Category Lanes, Roadmap Cards, **Interactive 2×2 Sweet-Spot Matrix**, and Sortable Comparison Table — plus a **Skill Leverage Map** showing which single skills unlock the most projects at once!

## Run Automated Tests

```powershell
python -m unittest discover -s tests -v
```
