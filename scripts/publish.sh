#!/bin/sh
# מפרסם את תיקיית הנתונים לענף data כגרסה אחת, בלי להגדיל את ההיסטוריה
set -e
cd "$1"; rm -rf .git; git init -q -b data
git config user.name "skywatch-bot"; git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
git add -A; git commit -qm "data $(date -u +%FT%TZ)"
git push -qf "https://x-access-token:${GITHUB_TOKEN}@github.com/${GITHUB_REPOSITORY}.git" data
