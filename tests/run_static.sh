#!/usr/bin/env bash
# Static/build acceptance checks: docs/01 A8 + build/vet/test + compose config.
# Usage: tests/run_static.sh
set -u
ROOT=$(cd "$(dirname "$0")/.." && pwd)
cd "$ROOT" || exit 1
PASS=0
FAIL=0
declare -a FAILS
ck() {
  local name=$1 exp=$2 act=$3
  if [ "$exp" = "$act" ]; then
    PASS=$((PASS + 1))
    printf 'PASS %-42s actual=[%s]\n' "$name" "$act"
  else
    FAIL=$((FAIL + 1))
    FAILS+=("$name expected=[$exp] actual=[$act]")
    printf 'FAIL %-42s expected=[%s] actual=[%s]\n' "$name" "$exp" "$act"
  fi
}

echo "--- go build/vet/test"
go build ./...; ck go_build 0 $?
go vet ./...; ck go_vet 0 $?
testout=$(go test ./... -count=1 2>&1); rc=$?
printf 'RAW go test:\n%s\n' "$testout"
ck go_test 0 "$rc"
printf 'RAW go test failure lines: %s\n' "$(printf '%s\n' "$testout" | grep -E 'FAIL|panic' | tr '\n' ' ')"
targeted=$(go test ./internal/reader -run 'TestDecode|TestNormalize|TestRange|TestDetectParaMode' -v -count=1 2>&1); rc=$?
printf 'RAW targeted tests:\n%s\n' "$targeted"
ck targeted_tests 0 "$rc"
ck targeted_all_pass 0 "$(printf '%s\n' "$targeted" | grep -c -- '--- FAIL' || true)"

echo "--- frontend file sizes"
for f in templates/reader/api.js templates/reader/buffer.js templates/reader/layout.js \
         templates/reader/ui.js templates/reader/main.js templates/shelf.js \
         templates/reader.css templates/reader-ui.css; do
  n=$(wc -l <"$f")
  ck "lines_$f" 1 "$([ "$n" -le 200 ] && echo 1 || echo 0)"
  printf 'RAW wc -l %-28s %s\n' "$f" "$n"
done
n=$(wc -l < templates/books.html)
ck lines_books_html_le230 1 "$([ "$n" -le 230 ] && echo 1 || echo 0)"
printf 'RAW wc -l books.html %s\n' "$n"

echo "--- node --check"
for f in templates/shelf.js templates/reader/*.js; do
  node --check "$f" 2>/dev/null
  ck "node_check_$f" 0 $?
done

echo "--- greps (R4/R6/R7 static)"
ck grep_page_default 1 "$(grep -c "|| 'page'" templates/reader/main.js)"
ck grep_MAX_SCROLL_PARAS_ge1 1 "$([ "$(grep -c MAX_SCROLL_PARAS templates/reader/main.js)" -ge 1 ] && echo 1 || echo 0)"
printf 'RAW MAX_SCROLL_PARAS=%s\n' "$(grep -c MAX_SCROLL_PARAS templates/reader/main.js)"
keys=$(grep -ho "hl_rd_[a-z]*" templates/reader/*.js | sort -u | tr '\n' ' ' | sed 's/ $//')
ck localStorage_keys "hl_rd_font hl_rd_leading hl_rd_width" "$keys"
ck grep_relayout_ge1 1 "$([ "$(grep -c relayout templates/reader/layout.js)" -ge 1 ] && echo 1 || echo 0)"
printf 'RAW relayout=%s\n' "$(grep -c relayout templates/reader/layout.js)"
ck grep_reduced_motion_ge1 1 "$([ "$(grep -c prefers-reduced-motion templates/reader-ui.css)" -ge 1 ] && echo 1 || echo 0)"
printf 'RAW prefers-reduced-motion=%s\n' "$(grep -c prefers-reduced-motion templates/reader-ui.css)"
hits=$(grep -rn '/content\|CHUNK' templates/ | wc -l)
ck no_legacy_content_or_chunk 0 "$hits"
printf 'RAW /content|CHUNK hits=%s\n' "$hits"
inline=$(grep -c '<script>' templates/books.html)
ck books_inline_script_count 1 "$inline"
ck books_inline_only_theme 1 "$(sed -n '7,9p' templates/books.html | grep -c 'hl_theme')"
printf 'RAW inline scripts=%s\n' "$inline"

echo "--- app.css increment"
diffn=$(git diff --numstat -- templates/app.css | awk '{print $1+$2}')
ck app_css_increment_le120 1 "$([ "${diffn:-0}" -le 120 ] && echo 1 || echo 0)"
printf 'RAW app.css changed lines=%s\n' "${diffn:-0}"

echo "--- docker compose config (render only)"
cfgj=$(docker compose config --format json 2>/dev/null); rc=$?
ck compose_config_rc 0 "$rc"
printf 'RAW compose config json keys: %s\n' "$(printf '%s' "$cfgj" | jq -c '{ports:.services["homelab-blog"].ports,volumes:.services["homelab-blog"].volumes,networks:.networks}' 2>/dev/null)"
ck compose_host_ip "100.64.0.1" "$(printf '%s' "$cfgj" | jq -r '.services["homelab-blog"].ports[0].host_ip')"
ck compose_target "8087" "$(printf '%s' "$cfgj" | jq -r '.services["homelab-blog"].ports[0].target')"
ck compose_published "8087" "$(printf '%s' "$cfgj" | jq -r '.services["homelab-blog"].ports[0].published')"
ck compose_vol_data "/home/lonelyhorse/VibeCoding/homelab-reader/data:/app/data" \
  "$(printf '%s' "$cfgj" | jq -r '.services["homelab-blog"].volumes[]|select(.target=="/app/data")|.source+":"+.target')"
ck compose_vol_books "/home/lonelyhorse/VibeCoding/homelab-reader/books:/app/books" \
  "$(printf '%s' "$cfgj" | jq -r '.services["homelab-blog"].volumes[]|select(.target=="/app/books")|.source+":"+.target')"
ck compose_network_default 1 "$(printf '%s' "$cfgj" | jq '((.networks|keys)==["default"])|if . then 1 else 0 end')"
ck compose_no_extra_networks 0 "$(printf '%s' "$cfgj" | jq '(.services["homelab-blog"].networks|length)-1')"

echo
echo "SUMMARY pass=$PASS fail=$FAIL"
if [ "$FAIL" -gt 0 ]; then
  printf 'FAILED CHECKS:\n'
  printf ' - %s\n' "${FAILS[@]}"
  exit 1
fi
exit 0
