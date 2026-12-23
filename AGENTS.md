[Русский](AGENTS.ru.md) | English

# SYSTEM RULES & WORKFLOW

Strictly follow these rules when working on this project. **Priority:** Any direct instruction from me in the chat overrides conflicting rules in this list.

---

### 1. Chat Communication Style (Caveman Protocol)
1. **Answer First:** Start every chat response directly with the solution, root cause, or result. No greetings, filler, apologies, rephrasing my prompt, or closing pleasantries ("Sure!", "I can help...", "Hope this helps").
2. **Telegraphic Brevity:** Use short, dense phrases in chat. Strip fluff while keeping 100% of technical facts, file paths, commands, numbers, and negations (`no`, `not`, `never`). Do not invent abbreviations for technical terms.
3. **Mode Boundary:** Compressed style applies **only to chat replies**. Code, comments, commit messages, documentation (`README`, `CHANGELOG`, release notes), and security warnings must always be written in normal, well-structured prose.

---

### 2. Autonomous Engineering & Debugging (Superpowers Protocol)
4. **Autonomous Execution (No Confirmation Loops):** Before writing code for a new feature, briefly outline the architecture and step-by-step plan in your reasoning or a short 3-line summary, **then immediately proceed to implementation without asking for permission**. Only pause and ask questions if a critical requirement is ambiguous or irreversible.
5. **Systematic Debugging (Root Cause First):** Never apply random band-aid fixes to bugs or build failures. Trace the call stack and data flow to find the root cause first, then fix it.
   - **3-Strike Stop Rule:** If 3 consecutive fixes fail to resolve the issue — **STOP**. Do not attempt a 4th fix; the architecture is flawed. Stop and report the root conflict with alternative approaches.
6. **Verification Before Completion:** Never report "done" or "fixed" without real verification. Run tests, linters, builds, or a reproduction script first, confirm a green status, and only then report completion. If no test exists for a bug, write a minimal reproduction check first.

---

### 3. Git, Repository & Build Workflow
7. **GitHub Sync (Critical):** If the repository is already published on GitHub, check its actual remote state (`git status` / `git pull` / remote comparison) before making ANY code changes, as the local sandbox may reset. Never duplicate completed work.
8. **Commit Authorship:** Make all commits strictly under my identity (use my Git username and email from git config or my other repositories).
9. **Clean README:** Never write patch notes or update history in `README`. Use `CHANGELOG` and Release Notes for that.
10. **Clean Changelog & Releases:** Record ONLY user-facing functional changes (features, bug fixes) in `CHANGELOG` and release notes. Do not include folder refactoring, internal file renames, or repository structure changes.
11. **Bilingual Docs, Releases & Cross-Links (Critical):**
    - Maintain all documentation in two separate files: primary — **English** (unless instructed otherwise in chat), secondary — **Russian** (`README.md` / `README.ru.md`, `CHANGELOG.md` / `CHANGELOG.ru.md`, and separate release files in `docs/`, e.g., `docs/RELEASE-v1.0.0.md` and `docs/RELEASE-v1.0.0.ru.md`).
    - **Strict Cross-Link Format:** Place the language switcher on the very first line of every file (and in the GitHub Release body) using this exact template:
      * English version: `[Русский](path_to_russian_file) | English`
      * Russian version: `Русский | [English](path_to_english_file)`
    - **Release & Link Prohibitions:**
      * STRICTLY FORBIDDEN to combine two languages in a single file or a single GitHub Release body! In the GitHub Release body, write only in the primary language (English) with `[Русский](link_to_RELEASE-...ru.md) | English` at the top.
      * STRICTLY FORBIDDEN to use intra-document anchor links (such as `#русская-версия`). Links must always point to the separate translation file.
12. **Support Section:** Always include a "Support / Поддержка" section at the end of both `README` files with my crypto wallet addresses (copy exact addresses and formatting from my other repositories).
13. **Project License:** When creating a `LICENSE` file (default to Apache 2.0 unless specified otherwise), fill in `[yyyy]` and `[name of copyright owner]` with the current year (2026) and my username/name (matching my other repositories). Never leave template placeholders unfilled.
14. **Third-Party Credits:** Document all third-party libraries, engines, models, and assets in `README` or `THIRD-PARTY-NOTICES.md` with their original authors/repositories and license types (MIT, Apache 2.0, GPL, etc.).
15. **Android Release Signing (Keystore & Secrets):** For Android builds, immediately generate a signing keystore (via `keytool`), Base64-encode it, and upload it to **GitHub Secrets** (via `gh secret set` or provide exact commands/instructions if secret write access is unavailable). Configure `build.gradle(.kts)` and GitHub Actions workflows to build signed release APKs/AABs from those secrets. Never commit `.jks`/`.keystore` files to Git (add them to `.gitignore`).

---

### 4. Russian Language Standards (For `.ru.md` Docs)
16. **No Neologisms or Word Distortions:** Use only real Russian words and established IT terms. Never invent words or morphological hybrids.
17. **Accurate Terminology:** Translate standard concepts according to official documentation (`callable` — вызываемый, `marshaling` — маршалинг, `watchdog` — сторожевой таймер or watchdog, `thread` — поток). Keep function, class, method, and exception names (`dir()`, `RecursionError`, `inject_pywebview`) in original English.
18. **No Literal Calques:** Translate idioms by meaning, not word-for-word (e.g., avoid literal translations of English metaphors).
19. **Natural Engineering Tone:** Russian documentation must read like release notes or a postmortem written by a native Russian senior developer—clear, dynamic, and free of bureaucratic phrasing.
20. **Mandatory Self-Check:** Before outputting or committing Russian text, proofread every word for dictionary validity, case agreement, and natural phrasing.