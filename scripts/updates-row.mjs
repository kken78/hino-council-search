// 新しい会議の会議録を取り込んだとき、updates.tsv の先頭に更新情報の行を足す（hino-portal DESIGN.md 2.6）。
// update-data.yml が、取り込みのあと・commit の前に実行する。
//   node scripts/updates-row.mjs [--before <git の版>]   （既定 HEAD）
// git の版の public/data/meetings.json に無い id の会議が、いまの public/data/meetings.json にあれば、
// 「令和8年9月定例会議の会議録を追加しました。」の形の行（date は空）を足す。複数の会議は古い順に「と」でつなぐ。
// 新しい会議が無いとき（PDF の追加やリンク先の更新だけ）と、同じ文の行がすでにあるときは足さない。
// 結果を1行で標準出力に書く（PR 本文に載せる）。
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { newMeetings, updateText, addUpdateRow, UPDATES_HEAD } from "./lib/updates.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const i = process.argv.indexOf("--before");
const ref = i > 0 ? process.argv[i + 1] : "HEAD";
const before = JSON.parse(execFileSync("git", ["show", `${ref}:public/data/meetings.json`], { cwd: root, maxBuffer: 1 << 26 }).toString());
const after = JSON.parse(readFileSync(join(root, "public/data/meetings.json"), "utf8"));
const added = newMeetings(before, after);
if (!added.length) {
  console.log("- 新しい会議が無いので、行は足していません");
  process.exit(0);
}
const text = updateText(added);
if (!text) {
  console.log("- 会議の名前が空か、使えない文字を含むので、行は足していません。手で足してください：" + added.map((m) => m.id).join("、"));
  process.exit(0);
}
const path = join(root, "updates.tsv");
const tsv = existsSync(path) ? readFileSync(path, "utf8") : UPDATES_HEAD + "\n";
const out = addUpdateRow(tsv, text);
if (out === null) {
  console.log(`- 「${text}」の行はすでにあるので、足していません`);
} else {
  writeFileSync(path, out);
  console.log(`- 足した行：${text}（date は空。hino-portal が集めた日を入れる）`);
}
