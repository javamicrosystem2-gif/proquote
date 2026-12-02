#!/usr/bin/env bash
# رفع أصول إصدار GitHub مع إعادة محاولة تلقائية (الشبكة تنقطع عابراً — أخطاء DNS/إرسال)
# الاستخدام: bash shoot/release-upload.sh <tag e.g. 9.22.0> <release_id> <token_file>
# يرفع من dist/: ProQuote-Setup-<tag>.exe ثم .blockmap ثم latest.yml
VER="$1"; REL="$2"; TOK="$(cat "$3")"; DIST="dist"
if [ -z "$VER" ] || [ -z "$REL" ] || [ -z "$TOK" ]; then echo "usage: release-upload.sh <ver> <release_id> <token_file>"; exit 2; fi
upload() { # name, content-type
  local name="$1" ctype="$2" code a
  [ -f "$DIST/$name" ] || { echo "MISSING $name"; return 1; }
  for a in 1 2 3 4 5 6 7 8; do
    code=$(curl -s -o ".up_$name.json" -w "%{http_code}" --max-time 900 -X POST \
      -H "Authorization: Bearer $TOK" -H "Content-Type: $ctype" \
      --data-binary @"$DIST/$name" \
      "https://uploads.github.com/repos/javamicrosystem2-gif/proquote/releases/$REL/assets?name=$name")
    if [ "$code" = "201" ]; then echo "OK $name (attempt $a)"; return 0; fi
    if [ "$code" = "422" ]; then echo "EXISTS $name (attempt $a) — 422"; return 0; fi
    echo "retry $name: attempt $a code=$code"; sleep $((a * 5))
  done
  echo "FAILED $name"; return 1
}
upload "ProQuote-Setup-$VER.exe" "application/octet-stream"
upload "ProQuote-Setup-$VER.exe.blockmap" "application/octet-stream"
upload "latest.yml" "text/yaml"
echo "UPLOAD_SEQUENCE_DONE"
