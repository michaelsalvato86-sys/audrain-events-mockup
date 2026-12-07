Vendored libraries for the staff app (no CDN at runtime; pre-cached by staff/sw.js). Kept inside staff/ so the native
concours-staff build, which copies only staff/ (plus shared/pass.js and vendor/noble-ed25519), has them too.
Each folder keeps the upstream licence. Files are copied unchanged from the npm tarballs (2026-10-29).

| Folder | Package | Version | Licence |
|---|---|---|---|
| leaflet/ | leaflet (dist/leaflet.js, dist/leaflet.css - the css is for the admin posts editor, added 2026-10-29) | 1.9.4 | BSD-2-Clause |
| jsqr/ | jsqr (dist/jsQR.js) | 1.4.0 | Apache-2.0 (no NOTICE file upstream) |
| qrcode-generator/ | qrcode-generator (Kazuhiko Arase) | 1.4.4 | MIT (same copy as ../../vendor/) |
| supabase-js/ | @supabase/supabase-js (dist/umd) | 2.45.4 | MIT (same copy as ../../vendor/) |
