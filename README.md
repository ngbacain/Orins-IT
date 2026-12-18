# Orins IT

Portal Summary Board dan modul operasional IT. Panduan pemasangan dan pembaruan server ada di [ops-app/README.md](ops-app/README.md).

## Panduan kerja

- AGENTS.md              Aturan umum (bahasa, gaya kerja, pemilihan skill). Taruh di root proyek.
- .agents/skills/        47 skill: 11 milik Anda + 36 konversi dari Anthropic.
- gpt-instructions/      Teks Instructions per skill untuk Custom GPT (maks 8000 karakter).

Codex / agen coding: salin AGENTS.md dan folder .agents ke root proyek.
Custom GPT: tempel gpt-instructions/<nama>.txt, upload SKILL.md (dan file .md di folder skill itu) ke Knowledge, aktifkan Code Interpreter.
