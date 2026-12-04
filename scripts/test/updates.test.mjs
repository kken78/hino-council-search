// 更新情報の行（scripts/lib/updates.mjs）の回帰テスト。
// 実行: npm test（node --test）。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { newMeetings, meetingLabel, updateText, addUpdateRow } from "../lib/updates.mjs";

const m = (id, name, date) => ({ id, name, date, pdfs: [] });
const HEAD = "date\ttext\turl\n";
const OLD = "2026-11-07\t令和8年6月定例会議と令和8年7月臨時会議の会議録を追加しました。\t\n";

test("newMeetings：前に無い id の会議だけを、古い順に返す（PDF の追加だけの会議は含めない）", () => {
  const before = [m("0000009022", "令和8年6月定例会議", "2026-06-01")];
  const after = [m("0000009100", "令和8年9月定例会議", "2026-09-01"), m("0000009090", "令和8年8月臨時会議", "2026-08-05"),
    { ...before[0], pdfs: [{}, {}] }];
  assert.deepEqual(newMeetings(before, after).map((x) => x.id), ["0000009090", "0000009100"]);
  assert.deepEqual(newMeetings(after, after), []);
});

test("updateText：会議の名前（画面と同じ字）を「と」でつなぐ", () => {
  assert.equal(updateText([m("1", "令和8年9月定例会議", "2026-09-01")]), "令和8年9月定例会議の会議録を追加しました。");
  assert.equal(updateText([m("1", "令和8年8月臨時会議"), m("2", "令和8年9月定例会議")]),
    "令和8年8月臨時会議と令和8年9月定例会議の会議録を追加しました。");
  assert.equal(meetingLabel(m("1", "平成29年第1回（3月）定例会会議録")), "平成29年第1回（3月）定例会");
  assert.equal(updateText([]), null);
  assert.equal(updateText([m("1", "")]), null);
  assert.equal(updateText([m("1", "令和8年<b>9月")]), null);
});

test("updateText：いまの meetings.json の会議の名前から作れる", () => {
  const meetings = JSON.parse(readFileSync(new URL("../../public/data/meetings.json", import.meta.url), "utf8"));
  const two = newMeetings([], meetings).filter((x) => x.id === "0000009022" || x.id === "0000009023");
  assert.equal(updateText(two), "令和8年6月定例会議と令和8年7月臨時会議の会議録を追加しました。");
});

test("addUpdateRow：見出し行のすぐ下に date を空にして足す。同じ文の行があれば足さない", () => {
  const t = "令和8年9月定例会議の会議録を追加しました。";
  assert.equal(addUpdateRow(HEAD + OLD, t), HEAD + `\t${t}\t\n` + OLD);
  assert.equal(addUpdateRow(HEAD, t), HEAD + `\t${t}\t\n`);
  assert.equal(addUpdateRow(HEAD + `\t${t}\t\n`, t), null);
  assert.equal(addUpdateRow(HEAD + OLD, "令和8年6月定例会議と令和8年7月臨時会議の会議録を追加しました。"), null);
  assert.throws(() => addUpdateRow("date,text,url\n", t));
});
