#!/usr/bin/env bash
# Black-box acceptance run for docs/00 R1-R3, R5, R7, R8 and docs/01 A1-A8.
# Usage: tests/run_api.sh [port]   (port default 18155, must be free)
# Starts a temporary instance in $T (mktemp -d), never touches ./data or ./books.
set -u

PORT="${1:-18155}"
ROOT=$(cd "$(dirname "$0")/.." && pwd)
BIN=/tmp/hl-tester
T=$(mktemp -d "/tmp/hl-tester-$PORT.XXXXXX")
FIX="$T/fixtures"
B="http://127.0.0.1:$PORT"
J="$T/j1.jar"
J2="$T/j2.jar"
DB="$T/data/data.db"
SRV=""
PASS=0
FAIL=0
declare -a FAILS

stop_server() {
  if [ -n "$SRV" ]; then
    kill "$SRV" 2>/dev/null
    wait "$SRV" 2>/dev/null
    SRV=""
  fi
}

cleanup() {
  stop_server
  rm -rf "$T"
}
trap cleanup EXIT INT TERM

start_server() {
  pushd "$T" >/dev/null || return 1
  "$BIN" -addr "127.0.0.1:$PORT" >>server.log 2>&1 &
  SRV=$!
  popd >/dev/null || true
  for _ in $(seq 1 100); do
    if curl -s -o /dev/null "$B/api/books"; then return 0; fi
    sleep 0.1
  done
  echo "FATAL: server did not start"
  tail -20 "$T/server.log"
  return 1
}

ck() { # name expected actual
  local name=$1 exp=$2 act=$3
  if [ "$exp" = "$act" ]; then
    PASS=$((PASS + 1))
    printf 'PASS %-40s actual=[%s]\n' "$name" "$act"
  else
    FAIL=$((FAIL + 1))
    FAILS+=("$name expected=[$exp] actual=[$act]")
    printf 'FAIL %-40s expected=[%s] actual=[%s]\n' "$name" "$exp" "$act"
  fi
}

up() { # file; sets UP_STATUS UP_BODY UP_ID
  local out
  out=$(curl -s -w '\n%{http_code}' -b "$J" -F "file=@$1" "$B/api/books")
  UP_STATUS=${out##*$'\n'}
  UP_BODY=${out%$'\n'*}
  UP_ID=$(printf '%s' "$UP_BODY" | jq -r '.id // empty' 2>/dev/null || true)
  printf 'RAW upload %-14s status=%s body=%s\n' "$(basename "$1")" "$UP_STATUS" "$UP_BODY"
}

getj() { curl -s -b "$J" "$B$1"; }
metaenc() { getj "/api/books/$1/meta" | jq -r '.encoding'; }
metapara() { getj "/api/books/$1/meta" | jq -r '.para_mode'; }
metatotal() { getj "/api/books/$1/meta" | jq -r '.total'; }

walk() { # id outfile bytes -> "windows bad bytes total fffd"
  local id=$1 out=$2 bs=${3:-4096} S=0 bad=0 win=0 total r st next
  total=$(metatotal "$id")
  : >"$out"
  while :; do
    r=$(getj "/api/books/$id/text?start=$S&bytes=$bs")
    st=$(printf '%s' "$r" | jq -r '.start')
    next=$(printf '%s' "$r" | jq -r '.next')
    [ "$st" = "$S" ] || bad=$((bad + 1))
    printf '%s' "$r" | jq -j '.content' >>"$out"
    win=$((win + 1))
    [ "$next" = "$S" ] && break
    S=$next
    if [ "$win" -gt 3000 ]; then echo "WALK-LOOP-GUARD"; break; fi
  done
  echo "$win $bad $(wc -c <"$out") $total $(grep -c $'\xef\xbf\xbd' "$out" || true)"
}

echo "ENV temp=$T port=$PORT"
if ss -ltn | grep -q ":$PORT "; then
  echo "FATAL: port $PORT already in use"
  exit 1
fi
echo "--- build/fixtures"
(cd "$ROOT" && go build -o "$BIN" .) || { echo "FATAL build"; exit 1; }
python3 -I "$ROOT/tests/gen_fixtures.py" "$FIX" >/dev/null || { echo "FATAL fixtures"; exit 1; }
start_server || exit 1
printf 'RAW server-log: %s\n' "$(grep -h 'listen on' "$T/server.log" | tail -1)"

echo "--- auth"
reg=$(curl -s -w '\n%{http_code}' -H 'Content-Type: application/json' -d '{"username":"tester1","password":"pass123"}' "$B/api/auth/register")
ck register_201 201 "${reg##*$'\n'}"
lg=$(curl -s -o /dev/null -w '%{http_code}' -c "$J" -H 'Content-Type: application/json' -d '{"username":"tester1","password":"pass123"}' "$B/api/auth/login")
ck login_200 200 "$lg"

echo "--- uploads"
up "$FIX/u8.txt";       IDU=$UP_ID;       ck upload_u8_201 201 "$UP_STATUS"
up "$FIX/bom.txt";      IDBOM=$UP_ID
up "$FIX/u16le.txt";    ID16L=$UP_ID
up "$FIX/u16be.txt";    ID16B=$UP_ID
up "$FIX/crlf.txt";     IDCRLF=$UP_ID
up "$FIX/gb18030.txt";  IDGB=$UP_ID
up "$FIX/big5.txt";     IDB5=$UP_ID
up "$FIX/longline.txt"; IDLL=$UP_ID
up "$FIX/long.txt";     IDLONG=$UP_ID
up "$FIX/big.txt";      IDBIG=$UP_ID
up "$FIX/blank30.txt";  IDBLANK=$UP_ID
up "$FIX/line30.txt";   IDLINE=$UP_ID
up "$FIX/hardwrap.txt"; IDHW=$UP_ID
up "$FIX/poem.txt";     IDPOEM=$UP_ID

echo "--- R1 encodings"
ck enc_u8    UTF-8    "$(metaenc "$IDU")"
ck enc_bom   UTF-8    "$(metaenc "$IDBOM")"
ck enc_u16le UTF-16LE "$(metaenc "$ID16L")"
ck enc_u16be UTF-16BE "$(metaenc "$ID16B")"
ck enc_crlf  UTF-8    "$(metaenc "$IDCRLF")"
ck enc_gb    GB18030  "$(metaenc "$IDGB")"
ck enc_b5    Big5     "$(metaenc "$IDB5")"
TOTU8=$(metatotal "$IDU")
ck total_bom_eq_u8   "$TOTU8" "$(metatotal "$IDBOM")"
ck total_u16le_eq_u8 "$TOTU8" "$(metatotal "$ID16L")"
ck total_u16be_eq_u8 "$TOTU8" "$(metatotal "$ID16B")"
ck total_crlf_eq_u8  "$TOTU8" "$(metatotal "$IDCRLF")"
ck total_gb_eq_u8    "$TOTU8" "$(metatotal "$IDGB")"
printf 'RAW totals: u8=%s bom=%s u16le=%s u16be=%s crlf=%s gb=%s b5=%s\n' \
  "$TOTU8" "$(metatotal "$IDBOM")" "$(metatotal "$ID16L")" "$(metatotal "$ID16B")" \
  "$(metatotal "$IDCRLF")" "$(metatotal "$IDGB")" "$(metatotal "$IDB5")"
ck first_u8_heading "第一章 起点" "$(getj "/api/books/$IDU/text?start=0&bytes=4096" | jq -r '.content[0:6]')"
ck first_gb_heading "第一章 起点" "$(getj "/api/books/$IDGB/text?start=0&bytes=4096" | jq -r '.content[0:6]')"
ck first_b5_heading "第一章 起點" "$(getj "/api/books/$IDB5/text?start=0&bytes=4096" | jq -r '.content[0:8]')"
GBFILE="$T/gb.txt"; B5FILE="$T/b5.txt"
read -r GBW GBBAD GBBYTES GBTOT GBFFFD <<<"$(walk "$IDGB" "$GBFILE" 4096)"
read -r B5W B5BAD B5BYTES B5TOT B5FFFD <<<"$(walk "$IDB5" "$B5FILE" 4096)"
ck gb_windows_bad 0 "$GBBAD"
ck gb_bytes_eq_total "$GBTOT" "$GBBYTES"
ck gb_fffd 0 "$GBFFFD"
ck b5_windows_bad 0 "$B5BAD"
ck b5_bytes_eq_total "$B5TOT" "$B5BYTES"
ck b5_fffd 0 "$B5FFFD"
ck gb_para30 1 "$([ "$(grep -o '这是第一段文字' "$GBFILE" | wc -l)" -ge 30 ] && echo 1 || echo 0)"
ck b5_para30 1 "$([ "$(grep -o '這是第一段文字' "$B5FILE" | wc -l)" -ge 30 ] && echo 1 || echo 0)"
printf 'RAW gb walk windows=%s bad=%s bytes=%s total=%s fffd=%s paras=%s\n' "$GBW" "$GBBAD" "$GBBYTES" "$GBTOT" "$GBFFFD" "$(grep -o '这是第一段文字' "$GBFILE" | wc -l)"
printf 'RAW b5 walk windows=%s bad=%s bytes=%s total=%s fffd=%s paras=%s\n' "$B5W" "$B5BAD" "$B5BYTES" "$B5TOT" "$B5FFFD" "$(grep -o '這是第一段文字' "$B5FILE" | wc -l)"

echo "--- R1 paragraph modes"
ck para_blank30 "blank" "$(metapara "$IDBLANK")"
ck para_line30  "line"  "$(metapara "$IDLINE")"
ck para_hardwrap "blank" "$(metapara "$IDHW")"
ck para_poem    "line"  "$(metapara "$IDPOEM")"
ck para_longline "line" "$(metapara "$IDLL")"

echo "--- R2 window continuity"
U8FILE="$T/u8.txt"; LLFILE="$T/ll.txt"
read -r U8W U8BAD U8BYTES U8TOT U8FFFD <<<"$(walk "$IDU" "$U8FILE" 4096)"
read -r LLW LLBAD LLBYTES LLTOT LLFFFD <<<"$(walk "$IDLL" "$LLFILE" 4096)"
ck u8_windows_bad 0 "$U8BAD"
ck u8_concat_bytes_total "$U8TOT" "$U8BYTES"
ck u8_fffd 0 "$U8FFFD"
ck ll_windows_bad 0 "$LLBAD"
ck ll_concat_bytes_total "$LLTOT" "$LLBYTES"
ck ll_fffd 0 "$LLFFFD"
printf 'RAW u8 walk windows=%s bad=%s bytes=%s total=%s fffd=%s\n' "$U8W" "$U8BAD" "$U8BYTES" "$U8TOT" "$U8FFFD"
printf 'RAW longline walk windows=%s bad=%s bytes=%s total=%s fffd=%s\n' "$LLW" "$LLBAD" "$LLBYTES" "$LLTOT" "$LLFFFD"

echo "--- R2 far start / clamps"
BIGTOT=$(metatotal "$IDBIG")
printf 'RAW big total=%s\n' "$BIGTOT"
r=$(getj "/api/books/$IDBIG/text?start=928018&bytes=4096")
st=$(printf '%s' "$r" | jq -r '.start'); nx=$(printf '%s' "$r" | jq -r '.next'); ae=$(printf '%s' "$r" | jq -r '.at_end')
clen=$(printf '%s' "$r" | jq -j '.content' | wc -c)
ck far_start 928018 "$st"
ck far_len_eq_next_minus_start "$((nx - st))" "$clen"
ck far_at_end false "$ae"
printf 'RAW far: start=%s next=%s at_end=%s clen=%s total=%s\n' "$st" "$nx" "$ae" "$clen" "$(printf '%s' "$r" | jq -r '.total')"
r=$(getj "/api/books/$IDU/text?start=$TOTU8&bytes=4096")
ck atotal_start "$TOTU8" "$(printf '%s' "$r" | jq -r '.start')"
ck atotal_next "$TOTU8" "$(printf '%s' "$r" | jq -r '.next')"
ck atotal_content_len 0 "$(printf '%s' "$r" | jq -j '.content' | wc -c)"
ck atotal_at_end true "$(printf '%s' "$r" | jq -r '.at_end')"
printf 'RAW start=total: %s\n' "$r"
r=$(getj "/api/books/$IDU/text?start=-5&bytes=4096")
ck neg_start_clamped 0 "$(printf '%s' "$r" | jq -r '.start')"
printf 'RAW start=-5: start=%s next=%s\n' "$(printf '%s' "$r" | jq -r '.start')" "$(printf '%s' "$r" | jq -r '.next')"
r=$(getj "/api/books/$IDLL/text?start=0&bytes=0")
st=$(printf '%s' "$r" | jq -r '.start'); nx=$(printf '%s' "$r" | jq -r '.next'); clen=$((nx - st))
ck bytes0_start 0 "$st"
ck bytes0_clamped_to_1024 1 "$([ "$clen" -le 1024 ] && [ "$clen" -ge 1015 ] && echo 1 || echo 0)"
printf 'RAW bytes=0: start=%s next=%s content_len=%s\n' "$st" "$nx" "$clen"
ck nonint_start_400 400 "$(curl -s -o /dev/null -w '%{http_code}' -b "$J" "$B/api/books/$IDU/text?start=abc")"
ck nonint_bytes_400 400 "$(curl -s -o /dev/null -w '%{http_code}' -b "$J" "$B/api/books/$IDU/text?start=0&bytes=1.5")"

echo "--- R3 progress"
r=$(getj "/api/books/$IDLINE/progress")
printf 'RAW no-record progress: %s\n' "$r"
ck prog_norecord_status 200 "$(curl -s -o /dev/null -w '%{http_code}' -b "$J" "$B/api/books/$IDLINE/progress")"
ck prog_norecord_zero 1 "$(printf '%s' "$r" | jq '(.pos==0 and .ch==0 and .percent==0 and .updated_at=="") | if . then 1 else 0 end')"
pst=$(curl -s -o /dev/null -w '%{http_code}' -b "$J" -H 'Content-Type: application/json' -d '{"pos":1234,"ch":7}' "$B/api/books/$IDU/progress")
ck prog_post_204 204 "$pst"
r=$(getj "/api/books/$IDU/progress")
printf 'RAW GET progress: %s\n' "$r"
ck prog_pos 1234 "$(printf '%s' "$r" | jq -r '.pos')"
ck prog_ch 7 "$(printf '%s' "$r" | jq -r '.ch')"
exp=$(python3 -I -c 'import sys; print("%.10g" % round(int(sys.argv[1])*100/int(sys.argv[2]),1))' 1234 "$TOTU8")
ck prog_percent "$exp" "$(printf '%s' "$r" | jq -r '.percent')"
pst2=$(curl -s -o /dev/null -w '%{http_code}' -b "$J" -H 'Content-Type: application/json' -d '{"pos":1234,"ch":7}' "$B/api/books/$IDU/progress")
ck prog_duplicate_post_204 204 "$pst2"
ck prog_duplicate_unchanged 1234 "$(getj "/api/books/$IDU/progress" | jq -r '.pos')"
LINTOT=$(metatotal "$IDLINE")
pst3=$(curl -s -o /dev/null -w '%{http_code}' -b "$J" -H 'Content-Type: application/json' -d '{"pos":99999999,"ch":-3}' "$B/api/books/$IDLINE/progress")
ck prog_clamp_post_204 204 "$pst3"
r=$(getj "/api/books/$IDLINE/progress")
printf 'RAW clamp progress: %s (total=%s)\n' "$r" "$LINTOT"
ck prog_clamp_pos "$LINTOT" "$(printf '%s' "$r" | jq -r '.pos')"
ck prog_clamp_ch 0 "$(printf '%s' "$r" | jq -r '.ch')"
ck prog_clamp_pct 100 "$(printf '%s' "$r" | jq -r '.percent')"

echo "--- R3 books shelf join"
lb=$(getj /api/books)
printf 'RAW books count=%s sample=%s\n' "$(printf '%s' "$lb" | jq length)" "$(printf '%s' "$lb" | jq -c '.[0]|{id,encoding,progress,progress_pos}')"
ck shelf_has_fields 1 "$(printf '%s' "$lb" | jq '.[0] | (has("encoding") and has("progress") and has("progress_pos")) | if . then 1 else 0 end')"
ck shelf_u8_encoding UTF-8 "$(printf '%s' "$lb" | jq -r --argjson id "$IDU" '.[]|select(.id==$id)|.encoding')"
ck shelf_u8_progress_pos 1234 "$(printf '%s' "$lb" | jq -r --argjson id "$IDU" '.[]|select(.id==$id)|.progress_pos')"

echo "--- R3 user isolation"
reg2=$(curl -s -w '\n%{http_code}' -H 'Content-Type: application/json' -d '{"username":"tester2","password":"pass456"}' "$B/api/auth/register")
ck register2_201 201 "${reg2##*$'\n'}"
lg2=$(curl -s -o /dev/null -w '%{http_code}' -c "$J2" -H 'Content-Type: application/json' -d '{"username":"tester2","password":"pass456"}' "$B/api/auth/login")
ck login2_200 200 "$lg2"
for path in meta text progress; do
  ck "iso_other_${path}_404" 404 "$(curl -s -o /dev/null -w '%{http_code}' -b "$J2" "$B/api/books/$IDU/$path")"
done
ck iso_books_empty 0 "$(curl -s -b "$J2" "$B/api/books" | jq length)"
ck iso_post_other_progress_404 404 "$(curl -s -o /dev/null -w '%{http_code}' -b "$J2" -H 'Content-Type: application/json' -d '{"pos":1,"ch":0}' "$B/api/books/$IDU/progress")"

echo "--- R5 TOC"
r=$(getj "/api/books/$IDU/meta")
printf 'RAW toc u8: %s\n' "$(printf '%s' "$r" | jq -c '[.chapters[]|{title,pos}]')"
ck toc_u8_titles "第一章 起点|第二章 转折" "$(printf '%s' "$r" | jq -r '[.chapters[].title]|join("|")')"
p1=$(printf '%s' "$r" | jq -r '.chapters[0].pos'); p2=$(printf '%s' "$r" | jq -r '.chapters[1].pos')
ck toc_u8_p1_prefix true "$(getj "/api/books/$IDU/text?start=$p1&bytes=4096" | jq -r --arg t '第一章 起点' '.content|startswith($t)')"
ck toc_u8_p2_prefix true "$(getj "/api/books/$IDU/text?start=$p2&bytes=4096" | jq -r --arg t '第二章 转折' '.content|startswith($t)')"
r=$(getj "/api/books/$IDLONG/meta")
printf 'RAW toc long: %s\n' "$(printf '%s' "$r" | jq -c '[.chapters[]|{title,pos}]')"
ck toc_long_titles "第一章 长书|第二章 长转折" "$(printf '%s' "$r" | jq -r '[.chapters[].title]|join("|")')"
q1=$(printf '%s' "$r" | jq -r '.chapters[0].pos'); q2=$(printf '%s' "$r" | jq -r '.chapters[1].pos')
ck toc_long_p1_prefix true "$(getj "/api/books/$IDLONG/text?start=$q1&bytes=4096" | jq -r --arg t '第一章 长书' '.content|startswith($t)')"
ck toc_long_p2_prefix true "$(getj "/api/books/$IDLONG/text?start=$q2&bytes=4096" | jq -r --arg t '第二章 长转折' '.content|startswith($t)')"

echo "--- R7 TXT only"
r=$(curl -s -w '\n%{http_code}' -b "$J" -F "file=@$FIX/x.epub" "$B/api/books")
ck epub_upload_400 400 "${r##*$'\n'}"
ck epub_upload_msg "Only .txt allowed" "${r%$'\n'*}"
r=$(curl -s -w '\n%{http_code}' -b "$J" -F "file=@$FIX/x.pdf" "$B/api/books")
ck pdf_upload_400 400 "${r##*$'\n'}"
ck pdf_upload_msg "Only .txt allowed" "${r%$'\n'*}"
EID=$(python3 -I - "$DB" <<'PY'
import sqlite3, sys
db = sqlite3.connect(sys.argv[1])
uid = db.execute("SELECT id FROM users WHERE username='tester1'").fetchone()[0]
c = db.execute("INSERT INTO books(title,user_id,filepath,format,size,encoding,created_at) VALUES(?,?,?,?,?,?,CURRENT_TIMESTAMP)",
               ("old.epub", uid, "books/old.epub", ".epub", 1, ""))
db.commit()
print(c.lastrowid)
db.close()
PY
)
printf 'RAW legacy epub id=%s\n' "$EID"
r=$(curl -s -w '\n%{http_code}' -b "$J" "$B/api/books/$EID/meta")
ck epub_meta_415 415 "${r##*$'\n'}"
ck epub_meta_msg "EPUB 暂不支持在线阅读" "$(printf '%s' "${r%$'\n'*}" | jq -r '.error')"
printf 'RAW epub meta: %s\n' "${r//$'\n'/ }"
r=$(curl -s -w '\n%{http_code}' -b "$J" "$B/api/books/$EID/text")
ck epub_text_415 415 "${r##*$'\n'}"
ck epub_text_msg "EPUB 暂不支持在线阅读" "$(printf '%s' "${r%$'\n'*}" | jq -r '.error')"

echo "--- R8 status codes"
ck no_cookie_meta_401 401 "$(curl -s -o /dev/null -w '%{http_code}' "$B/api/books/$IDU/meta")"
ck missing_book_meta_404 404 "$(curl -s -o /dev/null -w '%{http_code}' -b "$J" "$B/api/books/999999/meta")"
ck missing_book_text_404 404 "$(curl -s -o /dev/null -w '%{http_code}' -b "$J" "$B/api/books/999999/text")"
ck bad_json_progress_400 400 "$(curl -s -o /dev/null -w '%{http_code}' -b "$J" -H 'Content-Type: application/json' -d 'x' "$B/api/books/$IDU/progress")"
ck put_text_405 405 "$(curl -s -o /dev/null -w '%{http_code}' -X PUT -b "$J" "$B/api/books/$IDU/text")"
ck invalid_id_400 400 "$(curl -s -o /dev/null -w '%{http_code}' -b "$J" "$B/api/books/abc/meta")"
MID=$(python3 -I - "$DB" <<'PY'
import sqlite3, sys
db = sqlite3.connect(sys.argv[1])
uid = db.execute("SELECT id FROM users WHERE username='tester1'").fetchone()[0]
c = db.execute("INSERT INTO books(title,user_id,filepath,format,size,encoding,created_at) VALUES(?,?,?,?,?,?,CURRENT_TIMESTAMP)",
               ("missing.txt", uid, "books/missing.txt", ".txt", 10, "UTF-8"))
db.commit()
print(c.lastrowid)
db.close()
PY
)
printf 'RAW missing-file txt id=%s\n' "$MID"
ck missing_txt_meta_404 404 "$(curl -s -o /dev/null -w '%{http_code}' -b "$J" "$B/api/books/$MID/meta")"
ck missing_txt_text_404 404 "$(curl -s -o /dev/null -w '%{http_code}' -b "$J" "$B/api/books/$MID/text")"

echo "--- empty / whitespace upload"
bc=$(getj /api/books | jq length); fc=$(find "$T/books" -type f | wc -l)
r=$(curl -s -w '\n%{http_code}' -b "$J" -F "file=@$FIX/empty.txt" "$B/api/books")
ck empty_upload_400 400 "${r##*$'\n'}"
ck empty_upload_msg "The file is empty or unreadable" "${r%$'\n'*}"
r=$(curl -s -w '\n%{http_code}' -b "$J" -F "file=@$FIX/blankonly.txt" "$B/api/books")
ck blank_upload_400 400 "${r##*$'\n'}"
ck blank_upload_msg "The file is empty or unreadable" "${r%$'\n'*}"
ck empty_books_count_unchanged "$bc" "$(getj /api/books | jq length)"
ck empty_files_count_unchanged "$fc" "$(find "$T/books" -type f | wc -l)"
printf 'RAW empty-upload counts: books before=%s after=%s files before=%s after=%s\n' "$bc" "$(getj /api/books | jq length)" "$fc" "$(find "$T/books" -type f | wc -l)"

echo "--- missing file field"
mf=$(curl -s -o /dev/null -w '%{http_code}' -b "$J" -F "other=value" "$B/api/books")
ck missing_file_field_400 400 "$mf"

echo "--- DELETE cascade"
curl -s -o /dev/null -b "$J" -H 'Content-Type: application/json' -d '{"pos":5,"ch":1}' "$B/api/books/$IDPOEM/progress"
FP=$(python3 -I - "$DB" "$IDPOEM" <<'PY'
import sqlite3, sys
db = sqlite3.connect(sys.argv[1])
row = db.execute("SELECT filepath FROM books WHERE id=?", (sys.argv[2],)).fetchone()
print(row[0] if row else "")
db.close()
PY
)
printf 'RAW delete book id=%s filepath=%s exists_before=%s\n' "$IDPOEM" "$FP" "$([ -e "$T/$FP" ] && echo 1 || echo 0)"
dels=$(curl -s -o /dev/null -w '%{http_code}' -X DELETE -b "$J" "$B/api/books/$IDPOEM")
ck delete_204 204 "$dels"
ck deleted_file_gone 0 "$([ -e "$T/$FP" ] && echo 1 || echo 0)"
ck deleted_meta_404 404 "$(curl -s -o /dev/null -w '%{http_code}' -b "$J" "$B/api/books/$IDPOEM/meta")"
ck deleted_progress_404 404 "$(curl -s -o /dev/null -w '%{http_code}' -b "$J" "$B/api/books/$IDPOEM/progress")"
DBC=$(python3 -I - "$DB" "$IDPOEM" <<'PY'
import sqlite3, sys
db = sqlite3.connect(sys.argv[1])
print(db.execute("SELECT COUNT(*) FROM books WHERE id=?", (sys.argv[2],)).fetchone()[0],
      db.execute("SELECT COUNT(*) FROM book_progress WHERE book_id=?", (sys.argv[2],)).fetchone()[0])
db.close()
PY
)
read -r dbc dpc <<<"$DBC"
ck deleted_db_row 0 "$dbc"
ck deleted_progress_cascade 0 "$dpc"
ck deleted_absent_from_shelf 0 "$(getj /api/books | jq --argjson id "$IDPOEM" '[.[]|select(.id==$id)]|length')"

echo "--- concurrency"
pids=()
for i in 0 1 2 3 4 5 6 7; do
  s=$((i * 3000))
  (curl -s -b "$J" -o "$T/c$i.json" -w '%{http_code}\n' "$B/api/books/$IDLL/text?start=$s&bytes=2000" >"$T/c$i.code") &
  pids+=($!)
done
wait "${pids[@]}"
ccodes=$(cat "$T"/c*.code | sort -u | tr '\n' ' ' | sed 's/ $//')
ck concurrent_text_codes "200" "$ccodes"
cbad=0
for i in 0 1 2 3 4 5 6 7; do
  s=$((i * 3000))
  got=$(jq -r '.start' "$T/c$i.json"); nx=$(jq -r '.next' "$T/c$i.json")
  cl=$(jq -j '.content' "$T/c$i.json" | wc -c)
  [ "$got" = "$s" ] || cbad=$((cbad + 1))
  [ "$cl" = "$((nx - got))" ] || cbad=$((cbad + 1))
done
ck concurrent_text_starts_and_len 0 "$cbad"
printf 'RAW concurrent text codes=%s bad=%s\n' "$ccodes" "$cbad"
pids=()
for p in 111 222 333 444; do
  (curl -s -o /dev/null -w '%{http_code}\n' -b "$J" -H 'Content-Type: application/json' -d "{\"pos\":$p,\"ch\":0}" "$B/api/books/$IDLL/progress" >"$T/p$p.code") &
  pids+=($!)
done
wait "${pids[@]}"
pcodes=$(cat "$T"/p*.code | sort -u | tr '\n' ' ' | sed 's/ $//')
ck concurrent_progress_codes "204" "$pcodes"
final=$(getj "/api/books/$IDLL/progress" | jq -r '.pos')
ck concurrent_progress_final_one_of 1 "$(case "$final" in 111|222|333|444) echo 1;; *) echo 0;; esac)"
printf 'RAW concurrent progress codes=%s final_pos=%s\n' "$pcodes" "$final"

echo "--- legacy /content"
r=$(getj "/api/books/$IDU/content?offset=0&length=4096")
printf 'RAW legacy content txt: %s\n' "$(printf '%s' "$r" | jq -c '{start,next,total,is_end,clen:(.content|utf8bytelength)}')"
ck legacy_text_has_keys 1 "$(printf '%s' "$r" | jq '(has("content") and has("is_end") and has("start") and has("next") and has("total"))|if . then 1 else 0 end')"
ck legacy_text_len_eq 1 "$(printf '%s' "$r" | jq '((.content|utf8bytelength)==(.next-.start))|if . then 1 else 0 end')"
ck legacy_epub_415 415 "$(curl -s -o /dev/null -w '%{http_code}' -b "$J" "$B/api/books/$EID/content")"

echo "--- auth logout"
lo=$(curl -s -o /dev/null -w '%{http_code}' -X POST -b "$J2" "$B/api/auth/logout")
ck logout_204 204 "$lo"
ck after_logout_401 401 "$(curl -s -o /dev/null -w '%{http_code}' -b "$J2" "$B/api/books/$IDU/meta")"

echo "--- restart persistence (same temp dir)"
BCOUNT=$(getj /api/books | jq length)
stop_server
start_server
ck restart_meta_total "$TOTU8" "$(metatotal "$IDU")"
rp=$(getj "/api/books/$IDU/progress")
printf 'RAW progress after restart: %s\n' "$rp"
ck restart_progress_pos 1234 "$(printf '%s' "$rp" | jq -r '.pos')"
ck restart_progress_ch 7 "$(printf '%s' "$rp" | jq -r '.ch')"
ck restart_books_count "$BCOUNT" "$(getj /api/books | jq length)"
ck restart_deleted_still_404 404 "$(curl -s -o /dev/null -w '%{http_code}' -b "$J" "$B/api/books/$IDPOEM/meta")"
ck restart_text_ok 1 "$(getj "/api/books/$IDU/text?start=0&bytes=4096" | jq '(.next>0 and (.content|length)>0)|if . then 1 else 0 end')"
printf 'RAW server restart log: %s\n' "$(grep -h 'listen on' "$T/server.log" | tail -1)"

echo
echo "SUMMARY pass=$PASS fail=$FAIL"
if [ "$FAIL" -gt 0 ]; then
  printf 'FAILED CHECKS:\n'
  printf ' - %s\n' "${FAILS[@]}"
  exit 1
fi
exit 0
