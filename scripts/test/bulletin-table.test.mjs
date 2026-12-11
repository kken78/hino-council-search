// 議会だよりの問いと台帳の問いの対応の表（scripts/lib/bulletin-table.mjs）のテスト。
// 実行: npm test（node --test）。小さな台帳・区切り・議会だよりの問いを作って確かめる。
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseLedger, COLUMNS } from "../lib/ledger.mjs";
import { parseBulletinTable, checkBulletinTable, checkBulletinTableAgainst, applyBulletinTable, draftBulletinRows, bulletinKey, bulletinTableTsv, BULLETIN_TABLE_COLUMNS } from "../lib/bulletin-table.mjs";

const D = "0000000001_20260101_";
const sid = (i) => D + String(i).padStart(4, "0");
const FROM = sid(10);
const ledgerTsv = (rows) => [COLUMNS.join("\t"), ...rows.map((r) => COLUMNS.map((c) => r[c] ?? "").join("\t"))].join("\n") + "\n";
const lrow = (o) => ({ from: FROM, member: "杉浦和人", date: "2026-01-01", style: "分割", style_src: "declared", items: "", conf: "中", note: "", ...o });
const LEDGER = parseLedger(ledgerTsv([
  lrow({ n: "1", title: "道路の整備", title_src: "bulletin", start: sid(10) + ":2", turns: `${sid(10)}:q` }),
  lrow({ n: "2", title: "町営バス南比良線", title_src: "bulletin", start: sid(14) + ":3", turns: `${sid(14)}:q` }),
  lrow({ n: "3", title: "通告の件名", title_src: "notice", start: sid(18) + ":1", turns: `${sid(18)}:q` }),
]));
const table = (rows) => parseBulletinTable(bulletinTableTsv(rows));
const T = [
  { issue: 26, member: "杉浦 和人", q_num: 1, from: FROM, n: 1, note: "" },
  { issue: 26, member: "杉浦 和人", q_num: 2, from: FROM, n: 2, note: "題の字が違うが同じ問い" },
];
// 議会だよりの問い。第2問は題を紙面の字に直したので、台帳の題と字が合わない
const Q = [
  { issue: 26, member: "杉浦 和人", q_num: 1, title: "道路の整備", theme: "道路", _mid: "0000000001" },
  { issue: 26, member: "杉浦 和人", q_num: 2, title: "町営バス南比線", theme: "交通", _mid: "0000000001" },
];
const qByKey = new Map(Q.map((q) => [bulletinKey(q.issue, q.member, q.q_num), q]));

test("表の検査：台帳の問いがあり、title_src が bulletin の問いが全部表にあれば問題なし", () => {
  assert.deepEqual(checkBulletinTable(table(T), LEDGER), []);
  assert.throws(() => parseBulletinTable("issue\tmember\n"), /見出し/);
  assert.equal(BULLETIN_TABLE_COLUMNS.join(","), "issue,member,q_num,from,n,note");
});

test("表の検査：台帳に無い問い、重複、title_src が bulletin でない問い、表に無い bulletin の問いを止める", () => {
  const kinds = (rows) => checkBulletinTable(table(rows), LEDGER).map((e) => e.kind).sort();
  assert.deepEqual(kinds([T[0]]), ["表に無い"]);
  assert.deepEqual(kinds([...T, { ...T[1], q_num: 3 }]), ["重複"]);
  assert.deepEqual(kinds([T[0], { ...T[1], n: 4 }]), ["台帳に無い", "表に無い"]);
  assert.deepEqual(kinds([...T, { ...T[1], q_num: 3, n: 3 }]), ["題の出どころ"]);
  assert.deepEqual(kinds([T[0], { ...T[1], member: "別の人" }]), ["議員名"]);
  assert.deepEqual(kinds([T[0], { ...T[1], q_num: "x" }]), ["数", "表に無い"]);
});

test("議会だよりとの照合：問いが無い・会議が違うものを止める", () => {
  assert.deepEqual(checkBulletinTableAgainst(table(T), qByKey, () => "0000000001"), []);
  assert.deepEqual(checkBulletinTableAgainst(table([{ ...T[0], q_num: 9 }]), qByKey, () => "0000000001").map((e) => e.kind), ["議会だよりに無い"]);
  assert.deepEqual(checkBulletinTableAgainst(table(T), qByKey, () => "0000000002").map((e) => e.kind), ["会議が違う", "会議が違う"]);
  assert.deepEqual(checkBulletinTableAgainst(table(T), qByKey, () => undefined).map((e) => e.kind), ["区切りが無い", "区切りが無い"]);
});

test("結び付け：題の字が合わなくても、表の対応で theme・issue と位置を付ける。前に足したものは外す", () => {
  const seg = {
    from: FROM,
    topics: [{ n: 1, title: "道路の整備", src: "bulletin", theme: "古い分類", issue: 1 }, { n: 2, title: "町営バス南比良線", src: "bulletin" }, { n: 3, title: "通告の件名", src: "notice" }],
    questions: [{ n: 1, start: [0, 2] }, { n: 2, start: [4, 3] }, { n: 3, start: [8, 1] }],
  };
  const qa = applyBulletinTable(seg, table([...T].reverse()), qByKey);
  assert.deepEqual(qa, [[1, 0], [2, 4]]);
  assert.deepEqual(seg.topics, [
    { n: 1, title: "道路の整備", src: "bulletin", theme: "道路", issue: 26 },
    { n: 2, title: "町営バス南比良線", src: "bulletin", theme: "交通", issue: 26 },
    { n: 3, title: "通告の件名", src: "notice" },
  ]);
});

test("案：表に無い問いだけを、題の字の一致で案にする。合わなければ n を空にする", () => {
  const rows = LEDGER.byFrom.get(FROM);
  const seg = { from: FROM };
  const none = draftBulletinRows(seg, Q, rows, new Set());
  assert.deepEqual(none.map((r) => [r.q_num, r.n]), [[1, 1], [2, ""]]);
  assert.match(none[1].note, /題の字の合う台帳の問いが無い/);
  const inTable = new Set([bulletinKey(26, "杉浦和人", 1)]);
  assert.deepEqual(draftBulletinRows(seg, Q, rows, inTable).map((r) => r.q_num), [2]);
});
