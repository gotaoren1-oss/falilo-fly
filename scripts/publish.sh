#!/bin/sh
# מפרסם את תיקיית הנתונים לענף data כגרסה אחת, בלי להגדיל את ההיסטוריה
set -e
b="${2:-data}"; cd "$1"; rm -rf .git
# תקרת גודל: עדיף להיכשל בקול מאשר לנפח את המאגר
kb=$(du -sk . | cut -f1); [ "$kb" -lt 40000 ] || { echo "data folder is ${kb}KB, over the 40MB limit"; exit 1; }
 git init -q -b "$b"
git config user.name "skywatch-bot"; git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
git add -A; git commit -qm "$b $(date -u +%FT%TZ)"
git push -qf "https://x-access-token:${GITHUB_TOKEN}@github.com/${GITHUB_REPOSITORY}.git" "$b"
