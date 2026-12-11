// bulletin-table.mjs — 議会だよりの問いと、一般質問の台帳の問いの対応の表（data/ippan-bulletin.tsv）。
//   1行＝議会だよりの1つの問い（号 issue・議員 member・問番号 q_num）と、台帳の1つの問い（区切りの from・問番号 n）の対応。
//   人が確認したもので、議会だよりの分類（theme）と問いの位置（qalign）を台帳の問いに付けるときの正とする
//   （README「data/ippan-bulletin.tsv」。2026-12-12 の決定 A-8）。題の字では結ばない。
//   題の字の一致は、表に無い問いの案を作るとき（link-bulletin.mjs --draft）にだけ使う。案は表に書かない。
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { parseTsv, LEDGER_DIR } from "./ledger.mjs";
import { buildNormStr } from "./normalize.mjs";

export const BULLETIN_TABLE_FILE = "ippan-bulletin.tsv";
// 列（この順で書く）
export const BULLETIN_TABLE_COLUMNS = ["issue", "member", "q_num", "from", "n", "note"];
export const BULLETIN_DRAFT_NOTE = "題の字の一致による案。人が確認して表に足す";
export const BULLETIN_DRAFT_NOTE_NONE = "題の字の合う台帳の問いが無い。人が会議録で n を決める";

const nm = (s) => buildNormStr(s || "");
// 議会だよりの問いのキー（号・正規化した議員名・問番号）
export const bulletinKey = (issue, member, qNum) => `${Number(issue)}|${nm(member)}|${Number(qNum)}`;
const isPosInt = (v) => /^[1-9][0-9]*$/.test(String(v));

export function parseBulletinTable(text) {
  return parseTsv(text, BULLETIN_TABLE_COLUMNS, BULLETIN_TABLE_FILE).map((r) => ({ ...r, _raw: { issue: r.issue, q_num: r.q_num, n: r.n }, issue: Number(r.issue), q_num: Number(r.q_num), n: Number(r.n) }));
}

// 表が無ければ空（フォーク先など）
export function readBulletinTable(dir = LEDGER_DIR) {
  const p = join(dir, BULLETIN_TABLE_FILE);
  return parseBulletinTable(existsSync(p) ? readFileSync(p, "utf8") : BULLETIN_TABLE_COLUMNS.join("\t") + "\n");
}

// 表を台帳に照らす検査（議会だよりのデータは使わない。check-ledger.mjs が使う）。
//   ledger は readLedger() の返り値。返り値は [{ kind, msg }]
export function checkBulletinTable(rows, ledger) {
  const errors = [];
  const err = (kind, msg) => errors.push({ kind, msg });
  const byKey = new Map(), byQ = new Map();
  const ledgerRow = (from, n) => (ledger.byFrom.get(from) || []).find((r) => r.n === n);
  for (const r of rows) {
    const at = `${BULLETIN_TABLE_FILE} ${r._line}行目（第${r._raw.issue}号 ${r.member} 第${r._raw.q_num}問）`;
    if (!isPosInt(r._raw.issue) || !isPosInt(r._raw.q_num) || !isPosInt(r._raw.n)) { err("数", `${at}：issue・q_num・n は1以上の整数です（${r._raw.issue}・${r._raw.q_num}・${r._raw.n}）`); continue; }
    const k = bulletinKey(r.issue, r.member, r.q_num);
    if (byKey.has(k)) err("重複", `${at}：同じ議会だよりの問いが ${byKey.get(k)._line}行目にもあります`);
    else byKey.set(k, r);
    const q = r.from + ":" + r.n;
    if (byQ.has(q)) err("重複", `${at}：台帳の同じ問い ${r.from} 第${r.n}問が ${byQ.get(q)._line}行目にもあります`);
    else byQ.set(q, r);
    const lr = ledgerRow(r.from, r.n);
    if (!lr) { err("台帳に無い", `${at}：台帳（data/ippan.tsv）に ${r.from} 第${r.n}問がありません`); continue; }
    if (nm(lr.member) !== nm(r.member)) err("議員名", `${at}：台帳の議員名 ${lr.member} と違います`);
    if (lr.title_src !== "bulletin") err("題の出どころ", `${at}：台帳の ${r.from} 第${r.n}問の title_src が bulletin ではありません（${lr.title_src || "空"}）`);
  }
  // 台帳で題を議会だよりから取った問い（title_src=bulletin）は、表に対応がある
  for (const lr of ledger.rows) {
    if (lr.title_src === "bulletin" && !byQ.has(lr.from + ":" + lr.n)) err("表に無い", `${lr.from} 第${lr.n}問（${lr.member}「${lr.title}」）：title_src が bulletin なのに ${BULLETIN_TABLE_FILE} に対応がありません`);
  }
  return errors;
}

// 表を議会だよりのデータに照らす検査（link-bulletin.mjs が使う）。
//   qByKey：bulletinKey → 議会だよりの問い（_mid に会議ID を足したもの。会議ID が分からなければ null）
//   midOfFrom：区切りの from → 会議ID
export function checkBulletinTableAgainst(rows, qByKey, midOfFrom) {
  const errors = [];
  for (const r of rows) {
    const at = `${BULLETIN_TABLE_FILE} ${r._line}行目（第${r.issue}号 ${r.member} 第${r.q_num}問 → ${r.from} 第${r.n}問）`;
    const q = qByKey.get(bulletinKey(r.issue, r.member, r.q_num));
    if (!q) { errors.push({ kind: "議会だよりに無い", msg: `${at}：議会だよりのデータにこの問いがありません` }); continue; }
    const mid = midOfFrom(r.from);
    if (!mid) errors.push({ kind: "区切りが無い", msg: `${at}：proceedings.json に一般質問の区切り ${r.from} がありません` });
    else if (q._mid !== mid) errors.push({ kind: "会議が違う", msg: `${at}：議会だよりの号の会議（${q._mid || "不明"}）と区切りの会議（${mid}）が違います` });
  }
  return errors;
}

// 台帳のある区切り1つに、表の行（その区切りの分）で議会だよりの分類・号と位置を付ける。
//   seg.topics は台帳から作ったもの（前に足した theme・issue は外してから足す）。返り値は qalign（[[問番号, 相対位置], …]。問番号の順）
export function applyBulletinTable(seg, tableRows, qByKey) {
  seg.topics = (seg.topics || []).map(({ theme, issue, ...t }) => t);
  const qa = [];
  for (const r of [...tableRows].sort((a, b) => a.q_num - b.q_num)) {
    const q = qByKey.get(bulletinKey(r.issue, r.member, r.q_num));
    if (!q) continue; // checkBulletinTableAgainst が止める
    const t = seg.topics.find((x) => x.n === r.n);
    if (t) {
      if (q.theme) t.theme = q.theme;
      t.issue = q.issue;
    }
    const qn = (seg.questions || []).find((x) => x.n === r.n);
    if (qn && qn.start) qa.push([q.q_num, qn.start[0]]);
  }
  return qa;
}

// 表に無い議会だよりの問いについて、表の行の案を作る（題の字の一致。合わなければ n を空にする）。
//   qs：この区切りに当たる議会だよりの問い。ledgerRows：この区切りの台帳の行。inTable：bulletinKey の集合
export function draftBulletinRows(seg, qs, ledgerRows, inTable) {
  const sqT = (x) => String(x || "").normalize("NFKC").replace(/[\s　]/g, "");
  const out = [];
  for (const q of [...qs].sort((a, b) => a.q_num - b.q_num)) {
    if (inTable.has(bulletinKey(q.issue, q.member, q.q_num))) continue;
    const hit = ledgerRows.find((r) => sqT(r.title) === sqT(q.title));
    out.push({ issue: q.issue, member: q.member, q_num: q.q_num, from: seg.from, n: hit ? hit.n : "", note: (hit ? BULLETIN_DRAFT_NOTE : BULLETIN_DRAFT_NOTE_NONE) + `（議会だよりの題「${q.title}」）` });
  }
  return out;
}

export function bulletinTableTsv(rows) {
  const clean = (v) => String(v ?? "").replace(/[\t\r\n]/g, " ");
  return [BULLETIN_TABLE_COLUMNS.join("\t"), ...rows.map((r) => BULLETIN_TABLE_COLUMNS.map((c) => clean(r[c])).join("\t"))].join("\n") + "\n";
}
